/**
 * A small finished world, so the first thing a new user sees is the idea
 * working: borders that move, a queen who travels, events that light up.
 * Positions are derived from the generated coastline, so everything sits on land.
 */
import { pointInPoly } from './geo.ts'
import { genTerrain, rng } from './terrain.ts'
import type { Doc, Ent, World } from './types.ts'

const W = 1600
const H = 1000
const SEED = 20261208

export function demoWorld(id: string): World {
  const shapes = genTerrain(SEED, W, H)
  const land = shapes.find((s) => s.kind === 'land')!.points
  const rnd = rng(SEED)
  const xs = land.map((p) => p[0])
  const ys = land.map((p) => p[1])
  const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }

  /** The land point nearest to a spot given as a fraction of the continent's bounding box. */
  const at = (fx: number, fy: number): [number, number] => {
    const tx = box.x + box.w * fx
    const ty = box.y + box.h * fy
    for (let r = 0; r < 600; r += 6) {
      for (let a = 0; a < 16; a++) {
        const p = [tx + Math.cos((a / 16) * Math.PI * 2) * r, ty + Math.sin((a / 16) * Math.PI * 2) * r]
        if (pointInPoly(p, land)) return [Math.round(p[0]), Math.round(p[1])]
      }
    }
    return [Math.round(tx), Math.round(ty)]
  }
  const blob = ([cx, cy]: number[], rx: number, ry: number, n = 14) => {
    const q = rnd() * 6
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2
      const k = 1 + 0.18 * Math.sin(3 * a + q) + 0.1 * Math.sin(5 * a + q * 2)
      return [Math.round(cx + Math.cos(a) * rx * k), Math.round(cy + Math.sin(a) * ry * k)]
    })
  }

  const docs: Doc[] = []
  const ents: Ent[] = shapes.map((s, i) => ({ id: `t${i}`, type: 'terrain', kind: s.kind, points: s.points, start: 0, end: 800 }))
  const page = (id: string, title: string, year: number, body: string) => (docs.push({ id, title, year, body }), id)

  const aster = at(0.42, 0.45)
  const vell = at(0.7, 0.62)
  const north = at(0.3, 0.16)

  ents.push(
    {
      id: 'f-aster', type: 'faction', name: '아스테르 왕국', color: '#c7745c', start: 0, end: 420,
      docId: page('d-aster', '아스테르 왕국', 0, ASTER),
      keys: [
        { year: 0, points: blob(aster, 150, 110) },
        { year: 300, points: blob([aster[0] + 120, aster[1] + 40], 380, 260) },
        { year: 420, points: blob([aster[0] + 60, aster[1]], 300, 210) },
      ],
    },
    {
      id: 'f-republic', type: 'faction', name: '아스테르 공화국', color: '#5f9fb3', start: 420, end: 800,
      docId: page('d-republic', '아스테르 공화국', 420, REPUBLIC),
      keys: [
        { year: 420, points: blob(aster, 260, 190) },
        { year: 800, points: blob([aster[0] + 40, aster[1] + 20], 330, 230) },
      ],
    },
    {
      id: 'f-vell', type: 'faction', name: '벨 공국', color: '#c9a24a', start: 120, end: 800, parentId: 'f-aster',
      points: blob(vell, 170, 120), docId: page('d-vell', '벨 공국', 120, VELL),
    },
    {
      id: 'f-north', type: 'faction', name: '북방 씨족 연합', color: '#86a65b', start: 0, end: 800,
      docId: page('d-north', '북방 씨족 연합', 0, NORTH),
      keys: [
        { year: 0, points: blob(north, 300, 150) },
        { year: 300, points: blob([north[0] - 40, north[1] - 30], 210, 110) },
        { year: 600, points: blob(north, 320, 160) },
      ],
    }
  )

  const place = (id: string, name: string, kind: string, p: number[], start: number, end: number, fac: string | undefined, year: number, body: string) =>
    ents.push({ id, type: 'place', name, kind, x: p[0], y: p[1], start, end, factionId: fac, docId: page(`d-${id}`, name, year, body) })

  const capital = at(0.44, 0.47)
  const pass = at(0.6, 0.52)
  const harbor = at(0.78, 0.74)
  const hold = at(0.32, 0.2)
  const ruin = at(0.22, 0.6)
  place('p-capital', '아스테리온', 'city', capital, 0, 800, 'f-aster', 0, CAPITAL)
  place('p-pass', '벨 고개', 'fort', pass, 90, 800, undefined, 310, PASS)
  place('p-harbor', '소금항', 'port', harbor, 140, 800, 'f-vell', 140, HARBOR)
  place('p-hold', '흰서리 성채', 'fort', hold, 0, 800, 'f-north', 0, HOLD)
  place('p-ruin', '첫 등대의 폐허', 'ruin', ruin, 0, 800, undefined, 0, RUIN)

  ents.push(
    { id: 'r1', type: 'route', from: 'p-capital', to: 'p-pass', start: 90, end: 800 },
    { id: 'r2', type: 'route', from: 'p-pass', to: 'p-harbor', start: 140, end: 800 },
    { id: 'r3', type: 'route', from: 'p-capital', to: 'p-hold', start: 0, end: 800 },
    {
      id: 'c-iserin', type: 'person', name: '여왕 이세린', start: 280, end: 352, docId: page('d-iserin', '여왕 이세린', 280, ISERIN),
      keys: [
        { year: 280, x: capital[0], y: capital[1] },
        { year: 308, x: pass[0], y: pass[1] },
        { year: 330, x: capital[0], y: capital[1] },
      ],
    },
    {
      id: 'c-dohun', type: 'person', name: '항해사 도윤 하르', start: 530, end: 598, docId: page('d-dohun', '도윤 하르', 530, DOHUN),
      keys: [
        { year: 530, x: harbor[0], y: harbor[1] },
        { year: 560, x: Math.min(W - 40, harbor[0] + 260), y: Math.min(H - 40, harbor[1] + 120) },
      ],
    },
    { id: 'e-battle', type: 'event', name: '벨 고개 전투', start: 310, end: 310, x: pass[0], y: pass[1] - 4, docId: page('d-battle', '벨 고개 전투', 310, BATTLE) },
    { id: 'e-fire', type: 'event', name: '왕관의 화재', start: 420, end: 420, x: capital[0], y: capital[1] - 4, docId: page('d-fire', '왕관의 화재', 420, FIRE) },
    { id: 'e-route', type: 'event', name: '동쪽 항로 개척', start: 560, end: 560, x: harbor[0], y: harbor[1] - 4, docId: page('d-route', '동쪽 항로 개척', 560, SEAROUTE) }
  )

  return {
    id, name: '잿빛 바다 연대기', blurb: '한 왕국이 일어나 불타고, 공화국이 되어 바다로 나아가는 800년.',
    from: 0, to: 800, year: 310, w: W, h: H, ents, docs, updatedAt: Date.now(),
  }
}

const ASTER = `> 별의 이름을 딴, 바다를 등진 왕국.

## 개요
대륙 중앙의 평야를 차지한 왕국. 수도는 [[아스테리온]]이다. 3세기에 걸쳐 동쪽으로 넓어졌고, 그 정점은 [[여왕 이세린]]의 치세였다.

## 역사
- **건국 (0년)** 강가의 일곱 마을이 하나의 왕관 아래 모였다.
- **동진 (90–300년)** [[벨 고개]]를 넘어 동쪽 해안까지 닿았다. [[벨 공국]]이 봉신이 되었다.
- **몰락 (420년)** [[왕관의 화재]]로 왕가가 끊겼고, 그 자리에 [[아스테르 공화국]]이 섰다.`

const REPUBLIC = `> 왕관이 타버린 자리에 의회가 앉았다.

## 개요
[[왕관의 화재]] 이후 상인 길드와 지방 영주들이 세운 공화국. 내륙 확장 대신 바다로 눈을 돌렸다.

## 주요 사건
- [[동쪽 항로 개척]] (560년)
- [[소금항]]을 통한 교역으로 국고가 회복되었다.`

const VELL = `> 고개를 지키는 자가 동쪽을 지킨다.

## 개요
[[벨 고개]] 너머 동쪽 해안의 공국. 120년에 성립해 [[아스테르 왕국]]의 봉신이 되었다. 왕국이 무너진 뒤에도 살아남았다.

## 경제
- [[소금항]]의 소금과 청어
- 고개 통행세`

const NORTH = `> 겨울은 길고, 씨족의 기억은 더 길다.

## 개요
북쪽 고원의 씨족들이 맺은 느슨한 동맹. 중심은 [[흰서리 성채]]다.

## 역사
300년 무렵 [[아스테르 왕국]]의 압박으로 영역이 크게 줄었으나, 왕국이 무너진 뒤 600년까지 옛 땅을 되찾았다.`

const CAPITAL = `> 일곱 다리의 도시.

## 개요
[[아스테르 왕국]]의 수도이자 뒤에는 [[아스테르 공화국]]의 수도. 강의 하구에 놓인 일곱 다리로 유명하다.

## 장소
- 별탑 궁전 (420년 [[왕관의 화재]]로 소실)
- 의회당 (430년 완공)`

const PASS = `> 동쪽으로 가는 유일한 길.

## 개요
중앙 평야와 동쪽 해안을 잇는 산길. 90년에 요새가 세워졌다.

## 역사
310년 [[벨 고개 전투]]가 이곳에서 벌어졌다.`

const HARBOR = `> 바다가 쓴맛을 내는 곳.

## 개요
[[벨 공국]]의 항구. 소금 증발지와 청어 시장이 있다. [[도윤 하르]]가 이곳에서 출항했다.`

const HOLD = `> 눈이 녹지 않는 성벽.

## 개요
[[북방 씨족 연합]]의 회합지. 씨족장들은 해마다 동지에 이곳에 모인다.`

const RUIN = `> 누가 세웠는지 아무도 모르는 등대.

## 개요
서쪽 해안의 폐허. [[아스테르 왕국]] 건국 이전부터 있었다. 등대의 불빛이 다시 켜졌다는 소문이 몇 세기마다 돈다.`

const ISERIN = `> "고개를 넘는 자가 왕국을 넘는다."

## 생애
- **280년** [[아스테리온]]에서 태어났다.
- **308년** 몸소 군을 이끌고 [[벨 고개]]로 향했다.
- **310년** [[벨 고개 전투]]에서 [[북방 씨족 연합]]을 물리쳤다.
- **330년** 수도로 돌아와 법전을 편찬했다.

## 유산
그녀의 치세에 [[아스테르 왕국]]의 영토가 가장 넓었다.`

const DOHUN = `> 지도의 끝은 바다의 시작일 뿐이다.

## 생애
[[소금항]]의 어부 집안 출신의 항해사. 560년 [[동쪽 항로 개척]]을 이끌었다.`

const BATTLE = `> 눈 속에서 끝난 사흘의 전투.

## 개요
310년 [[여왕 이세린]]이 이끈 왕국군이 [[벨 고개]]에서 [[북방 씨족 연합]]의 남하를 막은 전투.

## 결과
- 북방 씨족은 고원으로 물러났다.
- [[벨 공국]]에 대한 왕국의 지배가 굳어졌다.`

const FIRE = `> 별탑이 무너지던 밤.

## 개요
420년 [[아스테리온]]의 별탑 궁전이 불탔다. 왕과 후계자들이 모두 죽었다.

## 결과
[[아스테르 왕국]]이 끝나고 [[아스테르 공화국]]이 섰다. 방화인지 사고인지는 아직도 논쟁거리다.`

const SEAROUTE = `> 해 뜨는 쪽에도 해안이 있었다.

## 개요
560년 [[도윤 하르]]가 [[소금항]]에서 출항해 동쪽 바다 건너의 섬들에 닿은 항해. [[아스테르 공화국]]의 해상 교역이 이때 시작되었다.`
