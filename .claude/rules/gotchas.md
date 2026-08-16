# Gotchas already paid for

1. **Gemini structured output drops optional fields.** The model returned
   `updateDoc` proposals with no body — an Accept button that did nothing. Prompt
   instructions alone did not fix it. The fix: make `body` REQUIRED in
   `functions/index.js SCHEMA.required`, plus a server-side guard that discards
   bodyless document proposals. Any proposal field the model must always supply
   goes in `required`.

2. **`firebase deploy` needs `functions/node_modules` locally.** The CLI parses
   triggers by requiring your source on your machine. Without `npm install` inside
   `functions/`, deploy fails with "Cannot find module
   'firebase-functions/v2/https'". `gcloud functions deploy` does not need this.

3. **Function runtime options must live in the CODE, not just gcloud flags.**
   `onRequest({memory, cpu, concurrency, maxInstances, ...})` in `index.js` is
   authoritative for `firebase deploy`. Values set only via gcloud get silently
   reverted to SDK defaults by a later `firebase deploy`.

4. **Gen2 deploy needed an IAM grant.** First deploy failed with actAs denied on
   `550763061280-compute@developer.gserviceaccount.com`. Granted
   `roles/iam.serviceAccountUser` on that SA to the deploying user, and
   `roles/secretmanager.secretAccessor` on `GEMINI_API_KEY` to that SA (Editor does
   NOT include secret access). Both are in place; a new deployer identity may need
   the first again.

5. **Model repetition.** Gemini sometimes emitted the same proposal six times. The
   function dedupes proposals by content before returning, capped at 6.

6. **Subcollections do not cascade on delete.** `destroyWorld()` clears both `docs`
   and `comments` explicitly. A third subcollection must be added there or it
   orphans.

7. **Firestore has no array-of-arrays type.** `Ent.points` is `number[][]` in
   memory, so writing it raw is rejected with "Nested arrays are not supported"
   and the whole batch is lost. Geometry crosses the wire as an SVG-style
   `"x,y x,y"` string: `entToWire`/`entFromWire` in `store.ts` encode and decode
   it at the persistence boundary, including inside `keys`. Any new field holding
   a nested array needs the same treatment. This silently broke polygon
   persistence until it was found — batch assembly now happens inside `flush()`'s
   try block so a future unrepresentable value surfaces as an error instead of
   throwing out of a timer.

8. **Never convert screen to map coordinates from the bounding box.** The SVG
   letterboxes its viewBox (`preserveAspectRatio` defaults to `xMidYMid meet`),
   so proportional arithmetic drifts by the empty band above the map — enough to
   miss the mountain a user clicked. `MapView toWorld()` uses
   `getScreenCTM().inverse()`, and panning divides by `getScreenCTM().a`.

7. **Firestore free quota covers one database per project.** See invariant 9.

## Deploy notes

`firebase login` must be valid. An expired CLI token shows as "Failed to list
Firebase projects" with a 401 in `firebase-debug.log`; fix with
`firebase login --reauth`.

Deploying the function with gcloud works and needs no Firebase CLI:

```
gcloud functions deploy ai --gen2 --region=asia-northeast3 \
  --runtime=nodejs22 --source=functions --entry-point=ai \
  --trigger-http --allow-unauthenticated \
  --set-secrets=GEMINI_API_KEY=GEMINI_API_KEY:latest \
  --memory=512Mi --cpu=1 --concurrency=8 --max-instances=3 \
  --project=woobin-1295
```

An Artifact Registry cleanup policy (delete images older than 1 day) is set for
asia-northeast3 so old container images don't accrue storage cost. Deploying the
function to a NEW region means setting it again there:
`firebase functions:artifacts:setpolicy --location <region> --force`
