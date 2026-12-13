import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from '../core/base64';
import type { Surface } from '../data/challenge';
import { digest, physicsInputs } from './fingerprint';
import { DMath } from './math/detMath';
import { decodeInputs } from './race/ghostCodec';
import fixture from './race/lapFixture.json';
import soloGoldenJson from './race/soloGolden.json';
import { SOLO_GOLDEN_CASES, replaySoloGolden, soloGoldenEndDiff, type SoloGoldenFile } from './race/soloGoldenCases';
import type { SoloRun } from './race/soloRun';
import { replayLog } from './race/soloReplay';
import { soloStart, startSoloRun, type SoloKey } from './race/soloStart';
import type { AssistLevel } from './vehicle/assistLevels';
import { SIM_VERSION } from './version';
import { REGEN_ENGINE_GOLDEN, REGEN_LAP_FIXTURE, regenRefusal, staleBaseline } from './versionGuard';

/**
 * 엔진 간 결정론: 온라인 기록판의 서버(Node·V8)가 선수의 조작 기록을 다시 달려 브라우저에서 낸 것과 비트까지 같은 랩을 내는지.
 * 같은 이 파일을 unit 프로젝트(Node)와 engines 프로젝트(크로미움 = 크롬·엣지의 V8 · WebKit = 사파리의 JavaScriptCore ·
 * 파이어폭스 = SpiderMonkey)에서 돌려, Node가 만든 기준 파일(determinism.golden.json)과 견준다. 엣지는 크롬과 같은 엔진이라
 * 크로미움이 함께 확인한다(설계 1절).
 *  (a) DMath — 함수마다 고정 표본(경계·특수값·넓은 크기·무작위)의 출력 비트. 다르면 처음 다른 입력을 알린다(sincos는 sin·cos와 같은지).
 *  (b) 물리 입력 — 차 12종 calibrate · 트랙 표본 배열·시작 자리 · 노면 접지 · 보조 묶음 · 상수(지문과 같은 부분, 트랙은 배열마다).
 *  (c) 키보드 한 바퀴 고정본(race/lapFixture.json)을 서버 검증과 같은 길(soloStart → replayLog)로 다시 달린 랩·끝 상태 전부.
 *      1초마다 상태 지문을 남겨 다르면 처음 갈린 때를 알린다.
 *  (d) 기록 도전 기준값(race/soloGolden.json — 도심·보조 단계·평지 미끄러짐 등 30초 경우들)을 같은 길로 다시 달린 끝 상태.
 *      기준은 soloGolden.json에 Node가 적어 둔 끝 상태 그대로(여기 따로 두지 않는다).
 * 기준 파일은 Node에서 UPDATE_ENGINE_GOLDEN=1일 때만 쓴다(브라우저에는 fs가 없다 — JSON을 가져와 견주기만). 다른 기준 파일처럼
 * 물리가 바뀌었는데(같은 표본·같은 고정본의 결과가 달라짐) SIM_VERSION이 그대로면 다시 만들기를 거절한다.
 * Node에서 다르면 시뮬레이션·DMath·고정본이 바뀐 것이고, 브라우저에서만 다르면 그 엔진에서 결과가 갈린 것이다(결정론이 깨졌다).
 */

const IS_NODE = typeof process !== 'undefined' && typeof process.versions?.node === 'string';
const UPDATE = IS_NODE && process.env.UPDATE_ENGINE_GOLDEN === '1';
const GOLDEN_URL = new URL('./determinism.golden.json', import.meta.url);
/** 없을 때도 모듈을 읽을 수 있게 glob으로(처음 만들 때). */
const golden = Object.values(import.meta.glob('./determinism.golden.json', { eager: true, import: 'default' }))[0] as Golden | undefined;
/** 1초(120틱)마다 상태 지문. */
const CHECK_EVERY = 120;

interface Checkpoint {
  tick: number;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  /** 판 상태 전부의 지문 앞 16자. */
  state: string;
}

interface Golden {
  /** 만든 때의 SIM_VERSION. */
  sim: number;
  /** 부분마다의 지문: dmath:<함수> · dmath:inputs · car:<id> · track:<id> · surfaceGrip · assists · constants · lap. */
  parts: Record<string, string>;
  /** 트랙 부분의 배열·값마다 지문 앞 16자(track:<id>/samples/px …) — 트랙이 다르면 어느 배열인지. */
  trackDetail: Record<string, string>;
  /** 함수마다 표본 출력(float64 리틀 엔디언 바이트의 base64, NaN은 한 모양). */
  dmath: Record<string, string>;
  /** 다시 달린 고정본(race/lapFixture.json 전체)의 지문 — 고정본을 새로 만든 것과 물리가 바뀐 것을 가른다. */
  fixture: string;
  lap: { lapMs: number | undefined; ticks: number; end: Omit<Checkpoint, 'tick'> & { nitro: number }; checkpoints: Checkpoint[] };
}

const soloGolden = soloGoldenJson as SoloGoldenFile;

// ── (a) DMath 표본 ──────────────────────────────────────────────────────────

const word = new DataView(new ArrayBuffer(8));
function fromWords(hi: number, lo: number): number {
  word.setUint32(0, hi >>> 0);
  word.setUint32(4, lo >>> 0);
  return word.getFloat64(0);
}
/** x(유한, 0 아님)에서 크기를 k ulp 옮긴 값(부호 그대로). */
function ulpStep(x: number, k: number): number {
  word.setFloat64(0, Math.abs(x));
  word.setBigUint64(0, word.getBigUint64(0) + BigInt(k));
  const m = word.getFloat64(0);
  return x < 0 ? -m : m;
}
/** x와 양쪽 ulp 이웃(±1, ±2). */
const around = (x: number): number[] => [-2, -1, 0, 1, 2].map((k) => ulpStep(x, k));
const signed = (xs: readonly number[]): number[] => xs.flatMap((x) => [x, -x]);

/** 시드 고정 xorshift32(정수 연산뿐 — 어느 엔진에서나 같은 수열). */
function rng(seed: number): { int: () => number; uniform: (lo: number, hi: number) => number; wide: (e0: number, e1: number) => number } {
  let s = seed | 0;
  const next = (): number => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return s >>> 0;
  };
  const u = (): number => next() / 4294967296;
  return {
    int: next,
    uniform: (lo, hi) => lo + (hi - lo) * u(),
    // 2^e0 ~ 2^e1 크기(지수를 고르게), 부호도 무작위
    wide: (e0, e1) => {
      const e = e0 + (next() % (e1 - e0 + 1));
      const hi = ((1023 + e) << 20) | (next() & 0xfffff) | (next() & 1 ? 0x80000000 : 0);
      return fromWords(hi, next());
    },
  };
}
const many = <T>(n: number, f: () => T): T[] => Array.from({ length: n }, f);

const SPECIAL = [0, -0, Infinity, -Infinity, NaN, Number.MIN_VALUE, -Number.MIN_VALUE, 2.2250738585072014e-308, Number.MAX_VALUE, -Number.MAX_VALUE];

type Unary = { fn: (x: number) => number; inputs: number[] };
type Binary = { fn: (x: number, y: number) => number; inputs: [number, number][] };
type Ternary = { fn: (x: number, y: number, z: number) => number; inputs: [number, number, number][] };
type Case = Unary | Binary | Ternary;

function dmathCases(): Record<string, Case> {
  const r = rng(0x5eed1234);
  const trig = [
    ...SPECIAL,
    ...signed([1e-300, 1, 2, 3, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e9, 1e15, 1e20, 1e100, 1e300]),
    // 줄이지 않는 경계(2^-26 · 2^-27·√2 · π/4 근처 KERNEL_MAX) · π/2 배수 바로 옆(상쇄 — 줄이기 둘째·셋째 단계) · 2^20·π/2(큰 값 경로)
    ...signed([1.4901161193847656e-8, 1.0536709282860102e-8, 0.7853984832763672, Math.PI / 4, 1647099.3291652855].flatMap(around)),
    ...signed(Array.from({ length: 24 }, (_, k) => (k + 1) * (Math.PI / 2)).flatMap((x) => [ulpStep(x, -1), x, ulpStep(x, 1)])),
    ...signed([64, 1024, 65536, 1048576].map((n) => n * (Math.PI / 2))),
    ...many(150, () => r.uniform(-8, 8)),
    ...many(80, () => r.uniform(-200, 200)),
    ...many(150, () => r.wide(-30, 40)),
  ];
  const atanIn = [
    ...SPECIAL,
    ...signed([7.450580596923828e-9, 0.4375, 0.6875, 1.1875, 2.4375, 7.378697629483821e19].flatMap(around)),
    ...signed([0.3, 1, 1.5, 3, 1e10, 1e300]),
    ...many(150, () => r.uniform(-5, 5)),
    ...many(150, () => r.wide(-40, 70)),
  ];
  const edges = [0, -0, 1, -1, Infinity, -Infinity, NaN, Number.MIN_VALUE, 1e300, -1e-300];
  const atan2In: [number, number][] = [
    ...edges.flatMap((y) => edges.map((x): [number, number] => [y, x])),
    ...signed([1e-30, 1e30, 3, 0.25]).map((y): [number, number] => [y, 1]), // x = 1 지름길
    [1e30, 1e-30], [1e-30, -1e30], [-1, -1e-20], [1e-20, -1], [5e-324, -1], [-1e300, 1e-300], // 지수 차 60 넘음
    ...many(200, (): [number, number] => [r.uniform(-50, 50), r.uniform(-50, 50)]),
    ...many(100, (): [number, number] => [r.wide(-30, 30), r.wide(-30, 30)]),
  ];
  const acosIn = [
    ...SPECIAL,
    ...[1, -1].flatMap((x) => [ulpStep(x, -2), ulpStep(x, -1), x, ulpStep(x, 1)]),
    ...signed([0.5, 6.938900521352129e-18].flatMap(around)),
    ...signed([0.9, 0.3, 1e-10]),
    ...many(300, () => r.uniform(-1, 1)),
  ];
  const expIn = [
    ...SPECIAL,
    // 넘침·0 경계 · |x| > ln2/2 · |x| < 1.5·ln2 · 2^-28 · 결과가 비정규(k < −1021)·2^1024 쪽
    ...[709.782712893384, -745.1332191019411].flatMap(around),
    ...signed([0.3465735912322998, 1.0397205352783203, 3.725290298461914e-9].flatMap(around)),
    ...signed([1, 2, 0.5, 10, 100]),
    -708.4, -708.3964185322641, -720, -740, -744.4, 709, 709.7,
    ...many(200, () => r.uniform(-20, 20)),
    ...many(100, () => r.uniform(-745, 710)),
    ...many(80, () => r.wide(-40, 9)),
  ];
  const logIn = [
    ...SPECIAL,
    -1, 2, 0.5, 10, 0.1, Math.E,
    // 1 바로 옆(±2^-20 안 지름길) · √2/2·√2(줄이기 경계) · 비정규
    ...[1, 1 + 2 ** -20, 1 - 2 ** -20, Math.SQRT2, Math.SQRT1_2, 2.2250738585072014e-308].flatMap(around),
    ...many(20, () => fromWords(r.int() & 0xfffff, r.int())), // 비정규
    ...many(200, () => Math.abs(r.wide(-1022, 1023))),
    ...many(100, () => r.uniform(0, 10)),
  ];
  const powX = [...many(40, () => r.uniform(0, 50)), 0.5, 2, 10, 1e-10, 1e10];
  const powY = [0, 1, -1, 0.5, 0.25, 1.5, 2, 2.4, 3, -1.2, 10, -10];
  const powIn: [number, number][] = [
    ...powX.flatMap((x) => powY.map((y): [number, number] => [x, y])),
    ...many(100, (): [number, number] => [Math.abs(r.wide(-20, 20)), r.uniform(-5, 5)]),
    [0, 2], [0, -2], [-0, 3], [1, NaN], [NaN, 0], [NaN, 2], [2, NaN], [Infinity, 2], [Infinity, -2], [2, Infinity],
    [-2, 3], [-2, 2], [-2, 0.5], [-0.5, -3], [-3, -2], [-1.5, 7],
  ];
  const hypot2In: [number, number][] = [
    [3, 4], [0, 0], [-0, 0], [-0, -0], [1e200, 1e200], [1e-200, 1e-200], [NaN, 1], [Infinity, 1], [5e-324, 0],
    ...many(100, (): [number, number] => [r.uniform(-100, 100), r.uniform(-100, 100)]),
    ...many(50, (): [number, number] => [r.wide(-30, 30), r.wide(-30, 30)]),
  ];
  const hypot3In: [number, number, number][] = [
    [2, 3, 6], [0, 0, 0], [-0, -0, -0], [1e200, 1, 1e200], [NaN, 0, 1],
    ...many(100, (): [number, number, number] => [r.uniform(-100, 100), r.uniform(-100, 100), r.uniform(-100, 100)]),
  ];
  return {
    sin: { fn: DMath.sin, inputs: trig },
    cos: { fn: DMath.cos, inputs: trig },
    tan: { fn: DMath.tan, inputs: trig },
    atan: { fn: DMath.atan, inputs: atanIn },
    atan2: { fn: DMath.atan2, inputs: atan2In },
    acos: { fn: DMath.acos, inputs: acosIn },
    exp: { fn: DMath.exp, inputs: expIn },
    log: { fn: DMath.log, inputs: logIn },
    pow: { fn: DMath.pow, inputs: powIn },
    hypot2: { fn: DMath.hypot2, inputs: hypot2In },
    hypot3: { fn: DMath.hypot3, inputs: hypot3In },
  };
}

function evaluate(c: Case): number[] {
  return (c.inputs as (number | number[])[]).map((x) => (Array.isArray(x) ? (c.fn as (...a: number[]) => number)(...x) : (c.fn as (x: number) => number)(x)));
}

/** 출력 → float64 리틀 엔디언 바이트(NaN은 한 모양 — NaN 비트는 엔진이 고를 수 있다). */
function outputBytes(out: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(out.length * 8);
  const d = new DataView(bytes.buffer);
  out.forEach((v, i) => {
    if (Number.isNaN(v)) d.setUint32(i * 8 + 4, 0x7ff80000, true);
    else d.setFloat64(i * 8, v, true);
  });
  return bytes;
}

const show = (x: number): string => (Object.is(x, -0) ? '-0' : String(x));
function bitsOf(x: number): string {
  if (Number.isNaN(x)) return 'NaN';
  word.setFloat64(0, x);
  return `0x${word.getBigUint64(0).toString(16).padStart(16, '0')}`;
}

// ── (b) 물리 입력 ───────────────────────────────────────────────────────────

const short = (v: unknown): string => digest(v).slice(0, 16);

/** 트랙 부분을 배열·값마다 나눈 지문(track:<id>/samples/<필드>, track:<id>/<startS·grid·nitro>). */
function trackDetailOf(inputs: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, v] of Object.entries(inputs)) {
    if (!name.startsWith('track:')) continue;
    const t = v as { samples: Record<string, unknown> } & Record<string, unknown>;
    for (const [k, x] of Object.entries(t.samples)) out[`${name}/samples/${k}`] = short(x);
    for (const [k, x] of Object.entries(t)) if (k !== 'samples') out[`${name}/${k}`] = short(x);
  }
  return out;
}

// ── (c) 고정본 다시 달리기 ──────────────────────────────────────────────────

const FIXTURE_KEY: SoloKey = { trackId: fixture.trackId, carId: fixture.carId, surface: fixture.surface as Surface, assists: fixture.assists as AssistLevel };

/** 판 상태 전부(차 — 바뀌지 않는 params 빼고 · 진행 · 드리프트 점수 · 10m 표지 · 벽 접촉 · 틱 · 랩). */
function runState(run: SoloRun): unknown {
  const { params: _params, ...vehicle } = run.vehicle;
  return { vehicle, progress: run.progress, drift: run.drift, marks: run.marks, contact: run.contact, ticks: run.ticks, lapMs: run.lapMs };
}

function replayFixture(): Golden['lap'] {
  const checkpoints: Checkpoint[] = [];
  const log = decodeInputs(fromBase64(fixture.inputs));
  const run = replayLog(startSoloRun(soloStart(FIXTURE_KEY)), log, (r) => {
    if (r.ticks % CHECK_EVERY !== 0) return;
    const v = r.vehicle;
    checkpoints.push({ tick: r.ticks, x: v.x, z: v.z, yaw: v.yaw, speed: v.speed, state: short(runState(r)) });
  });
  const v = run.vehicle;
  return { lapMs: run.lapMs, ticks: run.ticks, end: { x: v.x, z: v.z, yaw: v.yaw, speed: v.speed, nitro: v.nitro, state: digest(runState(run)) }, checkpoints };
}

// ── 기준 만들기 ─────────────────────────────────────────────────────────────

function compute(): Golden {
  const parts: Record<string, string> = {};
  const dmath: Record<string, string> = {};
  const cases = dmathCases();
  parts['dmath:inputs'] = digest(Object.entries(cases).map(([name, c]) => [name, c.inputs]));
  for (const [name, c] of Object.entries(cases)) {
    const bytes = outputBytes(evaluate(c));
    parts[`dmath:${name}`] = digest(bytes);
    dmath[name] = toBase64(bytes);
  }
  const inputs = physicsInputs();
  for (const [name, v] of Object.entries(inputs)) parts[name] = digest(v);
  const lap = replayFixture();
  parts.lap = digest(lap);
  return { sim: SIM_VERSION, parts, trackDetail: trackDetailOf(inputs), dmath, fixture: digest(fixture), lap };
}

/**
 * 저장된 기준과 견줘 물리가 바뀐 부분(regenRefusal에 넘긴다): 같은 표본인데 DMath 출력이 다름 · 물리 입력 부분이 다르거나 생기거나 없어짐 ·
 * 같은 고정본인데 다시 달린 결과가 다름. 표본이나 고정본만 새로 만든 것은 물리 변화가 아니다.
 */
function physicsChanges(saved: Golden, now: Golden): string[] {
  const names = new Set([...Object.keys(saved.parts), ...Object.keys(now.parts)]);
  return [...names]
    .filter((k) => saved.parts[k] !== now.parts[k])
    .filter((k) => {
      if (k === 'dmath:inputs') return false;
      if (k.startsWith('dmath:')) return saved.parts['dmath:inputs'] === now.parts['dmath:inputs'];
      if (k === 'lap') return saved.fixture === now.fixture;
      return true;
    })
    .sort();
}

/** Node에서만: fs는 변수 이름으로 가져와 브라우저 번들이 node:fs를 풀지 않게 한다. */
async function writeGolden(g: Golden): Promise<void> {
  const fsName = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsName)) as typeof import('node:fs');
  fs.writeFileSync(GOLDEN_URL, `${JSON.stringify(g, null, 2)}\n`);
}

const WHERE = IS_NODE
  ? `Node(기준을 만드는 엔진)에서 다르다 — 시뮬레이션·DMath·고정본이 바뀌었다. 물리가 바뀌었으면 SIM_VERSION을 올리고 다시 만들고(versionGuard REGEN_BASELINES), 표본만 바꿨으면: ${REGEN_ENGINE_GOLDEN}`
  : '이 브라우저 엔진에서만 다르다 — 엔진마다 결과가 갈린다(결정론이 깨졌다). 남은 엔진 의존 연산(Math 초월 함수·Float32 변환·정렬 비교 함수 등)을 찾는다';

describe('엔진 간 결정론(Node 기준과 비트까지 같은가)', () => {
  if (UPDATE) {
    it('determinism.golden.json을 다시 쓴다(Node에서만) — 고정본이 지금 물리로 만든 것이어야 한다', { timeout: 60_000 }, async () => {
      if (fixture.sim !== SIM_VERSION) throw new Error(`고정본이 옛 물리(SIM_VERSION ${fixture.sim})다 — 먼저: ${REGEN_LAP_FIXTURE}`);
      const g = compute();
      if (g.lap.lapMs !== fixture.lapMs) throw new Error(`고정본을 다시 달린 랩(${g.lap.lapMs})이 고정본(${fixture.lapMs})과 다르다 — 먼저: ${REGEN_LAP_FIXTURE}`);
      const refusal = regenRefusal({ savedSim: golden?.sim, sim: SIM_VERSION, changed: golden ? physicsChanges(golden, g) : [] });
      if (refusal) throw new Error(refusal);
      await writeGolden(g);
    });
    return;
  }

  const now = (() => {
    let cached: { cases: Record<string, Case>; inputs: Record<string, unknown> } | undefined;
    return () => (cached ??= { cases: dmathCases(), inputs: physicsInputs() });
  })();

  it('기준 파일이 있고 지금 SIM_VERSION으로 만든 것이다', () => {
    expect(golden, `determinism.golden.json이 없다 — Node에서 만든다: ${REGEN_ENGINE_GOLDEN}`).toBeDefined();
    const problem = staleBaseline({ savedSim: golden!.sim, sim: SIM_VERSION, changed: [] });
    if (problem) throw new Error(problem);
  });

  it('(a) DMath — 함수마다 표본 출력이 비트까지 같다', () => {
    const g = golden!;
    const { cases } = now();
    expect(digest(Object.entries(cases).map(([name, c]) => [name, c.inputs])), `표본 입력부터 다르다(xorshift·ulp 이웃 만들기) — ${WHERE}`).toBe(g.parts['dmath:inputs']);
    const problems: string[] = [];
    for (const [name, c] of Object.entries(cases)) {
      const out = evaluate(c);
      const bytes = outputBytes(out);
      if (digest(bytes) === g.parts[`dmath:${name}`]) continue;
      const want = new DataView(fromBase64(g.dmath[name]!).buffer);
      const got = new DataView(bytes.buffer);
      const diff: number[] = [];
      for (let i = 0; i < out.length; i++) {
        if (got.getUint32(i * 8, true) !== want.getUint32(i * 8, true) || got.getUint32(i * 8 + 4, true) !== want.getUint32(i * 8 + 4, true)) diff.push(i);
      }
      const i = diff[0]!;
      const x = c.inputs[i]!;
      const w = want.getFloat64(i * 8, true);
      problems.push(
        `DMath.${name}: 표본 ${out.length}개 중 ${diff.length}개 다름 — 처음: ${name}(${Array.isArray(x) ? x.map(show).join(', ') : show(x)}) ` +
          `기대 ${show(w)} (${bitsOf(w)}) · 실제 ${show(out[i]!)} (${bitsOf(out[i]!)})`,
      );
    }
    // sincos는 sin·cos와 비트까지 같아야 한다(sin·cos는 위에서 기준과 견줬다 — 따로 저장하지 않는다)
    const out = { sin: 0, cos: 0 };
    const odd = cases.sin!.inputs.find((x) => {
      DMath.sincos(x as number, out);
      return bitsOf(out.sin) !== bitsOf(DMath.sin(x as number)) || bitsOf(out.cos) !== bitsOf(DMath.cos(x as number));
    });
    if (odd !== undefined) problems.push(`DMath.sincos(${show(odd as number)})가 sin·cos와 다르다`);
    if (problems.length > 0) throw new Error(`${problems.join('\n')}\n${WHERE}`);
  });

  it('(b) 물리 입력 — 차 12종 보정값 · 트랙 표본·시작 자리 · 노면 접지 · 보조 묶음 · 상수가 비트까지 같다', { timeout: 60_000 }, () => {
    const g = golden!;
    const { inputs } = now();
    const problems: string[] = [];
    for (const [name, v] of Object.entries(inputs)) if (digest(v) !== g.parts[name]) problems.push(name);
    const missing = Object.keys(g.parts).filter((k) => !k.startsWith('dmath:') && k !== 'lap' && !(k in inputs));
    const detail = trackDetailOf(inputs);
    const fields = Object.keys({ ...detail, ...g.trackDetail }).filter((k) => detail[k] !== g.trackDetail[k]);
    if (problems.length > 0 || missing.length > 0 || fields.length > 0) {
      throw new Error(`다른 부분: ${problems.join(', ') || '없음'}${missing.length ? ` · 없어진 부분: ${missing.join(', ')}` : ''}${fields.length ? ` · 트랙 배열: ${fields.join(', ')}` : ''}\n${WHERE}`);
    }
  });

  it('(c) 키보드 한 바퀴 고정본을 다시 달린 랩·끝 상태가 비트까지 같다', { timeout: 60_000 }, () => {
    const g = golden!;
    const lap = replayFixture();
    if (digest(lap) === g.parts.lap) return;
    const first = g.lap.checkpoints.findIndex((c, k) => lap.checkpoints[k]?.state !== c.state);
    let where = '1초마다 남긴 상태는 같다 — 마지막 1초 안에서 갈렸다';
    if (first >= 0) {
      const want = g.lap.checkpoints[first]!;
      const got = lap.checkpoints[first];
      const keys = ['x', 'z', 'yaw', 'speed'] as const;
      const moved = got ? keys.filter((k) => !Object.is(got[k], want[k])).map((k) => `${k} ${want[k]} → ${got[k]}`) : ['(그때 이미 끝남)'];
      where = `처음 갈린 때: ${want.tick}틱(${want.tick / 120}초) 이전 1초 안 — ${moved.join(', ') || '위치·방향·속도는 같고 다른 상태가 다르다'}`;
    }
    throw new Error(`랩 ${g.lap.lapMs} → ${lap.lapMs} · 틱 ${g.lap.ticks} → ${lap.ticks} · 끝 x ${g.lap.end.x} → ${lap.end.x}\n${where}\n${WHERE}`);
  });

  it('(d) 기록 도전 기준값(race/soloGolden.json) 경우마다 저장된 조작을 다시 달린 끝 상태가 비트까지 같다', { timeout: 60_000 }, () => {
    const problems: string[] = [];
    for (const c of SOLO_GOLDEN_CASES) {
      const g = soloGolden.cases[c.key];
      if (!g) {
        problems.push(`${c.key}: soloGolden.json에 없다`);
        continue;
      }
      const diff = soloGoldenEndDiff(g.end, replaySoloGolden(c, g.inputs));
      if (diff.length > 0) problems.push(`${c.key}: ${diff.join(', ')}`);
    }
    if (problems.length > 0) throw new Error(`${problems.join('\n')}\n${WHERE}`);
  });
});
