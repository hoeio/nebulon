const { onRequest } = require('firebase-functions/v2/https')
const { defineSecret } = require('firebase-functions/params')
const admin = require('firebase-admin')
const { GoogleGenAI } = require('@google/genai')

const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY')

// Explicit projectId: verifyIdToken checks the token audience against it, and
// we don't want that to depend on which deploy path set which env var.
admin.initializeApp({ projectId: 'woobin-1295' })

const MODEL = 'gemini-2.5-flash'
const MAX_CONTEXT_CHARS = 30000
const PER_USER_PER_HOUR = 60
// Hard spend ceiling: 100 calls/user/day is ~$0.40/user/day worst case, so a
// single abusive account can cost at most ~$12/month instead of ~$173.
const PER_USER_PER_DAY = 100

// Burst guard only — per-instance memory, so it resets on cold start. That's
// acceptable because the daily cap below is the one that bounds spend.
const hits = new Map()
function overBurstLimit(uid) {
  const hour = Math.floor(Date.now() / 3600000)
  const key = `${uid}:${hour}`
  const n = (hits.get(key) || 0) + 1
  hits.set(key, n)
  if (hits.size > 5000) hits.clear()
  return n > PER_USER_PER_HOUR
}

/**
 * Durable daily cap. A transaction, not a bare increment: this is the only
 * thing standing between one script and an unbounded Gemini bill, so the
 * read-then-write must not interleave. Returns false when the user is over.
 */
async function claimDailyCall(uid) {
  const day = new Date().toISOString().slice(0, 10) // UTC
  const ref = admin.firestore().collection('aiUsage').doc(`${uid}_${day}`)
  try {
    return await admin.firestore().runTransaction(async (t) => {
      const snap = await t.get(ref)
      const n = (snap.exists ? snap.data().count || 0 : 0) + 1
      if (n > PER_USER_PER_DAY) return false
      t.set(
        ref,
        {
          uid,
          day,
          count: n,
          // TTL policy on this field reaps the counter a week later.
          expiresAt: new Date(Date.now() + 7 * 86400_000),
        },
        { merge: true }
      )
      return true
    })
  } catch (e) {
    // Fail CLOSED: if we can't account for the call, don't make it.
    console.error('daily cap check failed', e)
    return false
  }
}

const SYSTEM = `You are the Nebulon Co-creator: a collaborator for fictional worldbuilding.

You have read access to the world's wiki, map and timeline, supplied below as JSON.

HARD RULE: you never change anything yourself. When the user asks for a change,
you answer in prose AND emit "proposals" — machine-applicable operations the user
will explicitly Accept or Reject. Never claim a change is done; it is only proposed.

Guidance:
- Stay consistent with established facts. If you contradict one, say so plainly.
- Every wiki document needs a "year" so it can sit on the timeline. Infer a sensible
  year from context when the user does not give one.
- Prefer few, substantial proposals over many trivial ones. Max 6 per reply.
- Never emit the same proposal twice. One operation per distinct change.
- A marker placed on the map already has an empty wiki document; fill that one in
  with updateDoc rather than creating a second document for the same place. The
  same is true of characters and events.
- The map holds places (createMarker), people (createCharacter) and moments
  (createEvent). Use the one that fits: a person is not a city. An event needs the
  "year" it happened; a character's "year" is when they enter the story.
- Write document bodies in Markdown, in the same language the user writes to you in.
- If the user only asks a question, return an empty proposals array.

CRITICAL: a createDoc or updateDoc proposal MUST carry the complete "body" text —
the whole document after your change, in Markdown, never a fragment and never
empty. A document proposal without a body is useless to the user and is a failure
on your part. Write the prose in the "body" field, not in "reply".`

// Gemini's schema enum is upper-case ('OBJECT', not 'object').
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING', description: 'Prose answer to the user.' },
    proposals: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          op: {
            type: 'STRING',
            enum: [
              'createDoc',
              'updateDoc',
              'deleteDoc',
              'createMarker',
              'createCharacter',
              'createEvent',
            ],
          },
          reason: { type: 'STRING', description: 'One line: why this change.' },
          docId: { type: 'STRING', description: 'Target document id, for updateDoc/deleteDoc.' },
          title: { type: 'STRING' },
          body: {
            type: 'STRING',
            description:
              'For createDoc/updateDoc: the COMPLETE Markdown document after the change. ' +
              'Empty string for deleteDoc and the create* map operations.',
          },
          year: { type: 'INTEGER' },
          name: {
            type: 'STRING',
            description: 'Name, for createMarker / createCharacter / createEvent.',
          },
          x: { type: 'INTEGER', description: 'Map x, 0-2000.' },
          y: { type: 'INTEGER', description: 'Map y, 0-1200.' },
        },
        // body is required so the model can't skip it on document ops; it sends
        // "" for marker/delete ops, which we ignore.
        required: ['op', 'reason', 'body'],
      },
    },
  },
  required: ['reply', 'proposals'],
}

// The visitor guide document is deliberately withheld from the model (spec 4.2).
function buildContext(world, docs) {
  const visible = (docs || []).filter((d) => !d.guide)
  const ctx = {
    world: { name: world?.name, blurb: world?.blurb, timeRange: [world?.tMin, world?.tMax] },
    map: (world?.ents || []).map((e) => ({
      id: e.id,
      type: e.type,
      kind: e.kind,
      name: e.name,
      at: e.x != null ? [e.x, e.y] : undefined,
      lifespan: [e.start, e.end],
      parentId: e.parentId,
      from: e.from,
      to: e.to,
    })),
    wiki: visible.map((d) => ({
      id: d.id,
      title: d.title,
      year: d.year,
      empty: !!d.empty,
      body: String(d.body || '').slice(0, 2000),
    })),
  }
  let json = JSON.stringify(ctx)
  if (json.length > MAX_CONTEXT_CHARS) {
    // Drop bodies before dropping documents: titles+years keep the timeline coherent.
    ctx.wiki = ctx.wiki.map((d) => ({ ...d, body: String(d.body).slice(0, 300) }))
    json = JSON.stringify(ctx)
  }
  return json.slice(0, MAX_CONTEXT_CHARS)
}

exports.ai = onRequest(
  {
    region: 'asia-northeast3',
    secrets: [GEMINI_API_KEY],
    cors: true,
    // These must mirror what's deployed, or a `firebase deploy` silently
    // downgrades the function to the SDK defaults.
    memory: '512MiB',
    cpu: 1,
    concurrency: 8, // one instance serves 8 requests that are just awaiting Gemini
    timeoutSeconds: 120,
    minInstances: 0, // scale to zero: no idle cost
    maxInstances: 3, // cost guard: caps concurrent billable instances
  },
  async (req, res) => {
    if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })

    const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '')
    if (!m) return res.status(401).json({ error: 'sign in required' })
    let uid
    try {
      uid = (await admin.auth().verifyIdToken(m[1])).uid
    } catch {
      return res.status(401).json({ error: 'bad token' })
    }
    if (overBurstLimit(uid)) {
      return res.status(429).json({ error: `slow down — max ${PER_USER_PER_HOUR} AI calls per hour` })
    }

    const { world, docs, messages } = req.body || {}
    if (!Array.isArray(messages) || !messages.length) {
      return res.status(400).json({ error: 'messages required' })
    }

    // Claimed after validation so malformed requests don't burn a user's quota.
    if (!(await claimDailyCall(uid))) {
      return res
        .status(429)
        .json({ error: `daily AI limit reached (${PER_USER_PER_DAY} calls) — resets at 00:00 UTC` })
    }

    const contents = [
      { role: 'user', parts: [{ text: `WORLD CONTEXT (read-only):\n${buildContext(world, docs)}` }] },
      { role: 'model', parts: [{ text: 'Context loaded. Ready.' }] },
      ...messages.slice(-12).map((x) => ({
        role: x.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(x.text || '').slice(0, 8000) }],
      })),
    ]

    try {
      const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY.value() })
      const r = await ai.models.generateContent({
        model: MODEL,
        contents,
        config: {
          systemInstruction: SYSTEM,
          responseMimeType: 'application/json',
          responseSchema: SCHEMA,
          temperature: 0.9,
          // ponytail: thinking off keeps this ~3x cheaper per call. Raise the
          // budget here if proposal quality is the thing users complain about.
          thinkingConfig: { thinkingBudget: 0 },
        },
      })
      const out = JSON.parse(r.text)
      // The model sometimes repeats an identical proposal several times; one
      // Accept button per distinct change is what the user actually needs.
      const seen = new Set()
      const proposals = (out.proposals || []).filter((p) => {
        // A document proposal with no body would apply as a no-op — never show
        // the user an Accept button that does nothing.
        if ((p.op === 'createDoc' || p.op === 'updateDoc') && !String(p.body || '').trim()) {
          console.warn('dropped bodyless proposal', p.op, p.title)
          return false
        }
        const k = JSON.stringify([p.op, p.docId, p.title, p.body, p.year, p.name, p.x, p.y])
        return seen.has(k) ? false : (seen.add(k), true)
      })
      res.json({ reply: out.reply || '', proposals: proposals.slice(0, 6) })
    } catch (e) {
      console.error('gemini failed', e)
      res.status(502).json({ error: 'AI unavailable: ' + (e.message || 'unknown') })
    }
  }
)
