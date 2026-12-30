import { CARS } from '../../../data/cars';
import { resolveConditions, type TimeOfDay, type Weather } from '../../../data/conditions';
import { TRACKS, isChallengeTrack } from '../../../data/tracks';
import type { TrackDef } from '../../../data/tracks/types';
import { buildTrack, type Track } from '../../../sim/track/track';
import type { CarClass, CarSpec } from '../../../sim/vehicle/types';
import { formatLapTime } from '../../hud/format';
import type { Choice, TrackHeadData } from '../../kit/parts';
import { CLASS_CAPS, isLowest } from '../../online/classLimit';
import { CLASS_LABEL, CLASS_ORDER, TIME_LABEL, WEATHER_LABEL, formatKm, outlinePath, roundKm, withUnit, type Cell, type RaceBests } from '../model';

/**
 * 레이스 설정 화면의 순수 뷰모델: 트랙 수치(길이·코너 수·고저차)와 지도, 날씨가 주행에 주는 영향,
 * 랩·상대에서 나오는 값, 그 트랙의 최고 랩. DOM을 모른다(`setup.ts`가 이 결과를 그린다).
 */

const DEG = Math.PI / 180;
const MINUS = '−';

/** 메뉴에서 고를 수 있는 트랙: 개발용 시험 트랙을 뺀 전부(트랙이 늘면 저절로 늘어난다 — 규칙은 isChallengeTrack). */
export function selectableTracks(tracks: readonly TrackDef[] = TRACKS): TrackDef[] {
  return tracks.filter(isChallengeTrack);
}

// ── 코너 ─────────────────────────────────────────────────────────────────

export interface Corner {
  /** 정점: 꺾는 각의 한가운데에 해당하는 표본 번호. */
  apex: number;
  /** 꺾는 각(rad). 부호는 곡률의 부호(방향)를 따른다. */
  angle: number;
}

export interface CornerOptions {
  /** 반지름이 이보다 큰 완만한 굽이는 코너로 치지 않는다(m). 기본 150. */
  maxRadius?: number;
  /** 이보다 적게 꺾으면 세지 않는다(°). 기본 20. */
  minAngleDeg?: number;
  /** 같은 방향의 두 굽이 사이 직선이 이보다 짧으면 한 코너로 본다(m). 기본 6. */
  joinGap?: number;
}

interface Run {
  start: number;
  len: number;
  sign: number;
}

/** 닫힌 배열을 같은 값이 이어지는 구간으로 나눈다(이음매에 걸친 구간도 하나). */
function circularRuns(signs: ArrayLike<number>): Run[] {
  const n = signs.length;
  let origin = -1;
  for (let i = 0; i < n; i++) {
    if (signs[i] !== signs[(i - 1 + n) % n]) {
      origin = i;
      break;
    }
  }
  if (origin < 0) return n > 0 ? [{ start: 0, len: n, sign: signs[0]! }] : [];
  const runs: Run[] = [];
  for (let j = 0; j < n; j++) {
    const i = (origin + j) % n;
    const last = runs[runs.length - 1];
    if (last && last.sign === signs[i]) last.len++;
    else runs.push({ start: i, len: 1, sign: signs[i]! });
  }
  return runs;
}

/**
 * 닫힌 트랙의 곡률 표본(1/m, 부호 = 방향)에서 코너를 찾는다.
 * 코너 = 반지름 maxRadius보다 급하게 한 방향으로 이어지는 구간 가운데 minAngleDeg 이상 꺾는 것.
 * 방향이 바뀌면 다른 코너(시케인은 둘), 같은 방향이 아주 짧게 끊겼다 이어지면 한 코너다. 돌려주는 순서는 정점 번호 순.
 */
export function findCorners(curvature: ArrayLike<number>, spacing: number, opts: CornerOptions = {}): Corner[] {
  const n = curvature.length;
  if (n === 0 || !(spacing > 0)) return [];
  const minCurvature = 1 / (opts.maxRadius ?? 150);
  const minAngle = (opts.minAngleDeg ?? 20) * DEG;
  const joinGap = opts.joinGap ?? 6;

  const signs = new Int8Array(n);
  for (let i = 0; i < n; i++) signs[i] = Math.abs(curvature[i]!) >= minCurvature ? Math.sign(curvature[i]!) : 0;

  // 같은 방향 굽이 사이의 아주 짧은 직선은 굽이에 넣는다.
  const rough = circularRuns(signs);
  if (rough.length >= 3) {
    rough.forEach((run, k) => {
      if (run.sign !== 0 || run.len * spacing >= joinGap) return;
      const before = rough[(k - 1 + rough.length) % rough.length]!;
      const after = rough[(k + 1) % rough.length]!;
      if (before.sign === 0 || before.sign !== after.sign) return;
      for (let j = 0; j < run.len; j++) signs[(run.start + j) % n] = before.sign;
    });
  }

  const corners: Corner[] = [];
  for (const run of circularRuns(signs)) {
    if (run.sign === 0) continue;
    let angle = 0;
    for (let j = 0; j < run.len; j++) angle += curvature[(run.start + j) % n]! * spacing;
    if (Math.abs(angle) < minAngle) continue;
    let turned = 0;
    let apex = run.start;
    for (let j = 0; j < run.len; j++) {
      const i = (run.start + j) % n;
      turned += curvature[i]! * spacing;
      apex = i;
      if (Math.abs(turned) >= Math.abs(angle) / 2) break;
    }
    corners.push({ apex, angle });
  }
  return corners.sort((a, b) => a.apex - b.apex);
}

// ── 트랙 수치·지도 ───────────────────────────────────────────────────────

interface Built {
  track: Track;
  corners: Corner[];
}

/** 트랙은 한 번만 만든다(곡선 표본화가 몇 ms 걸린다). */
const builtTracks = new WeakMap<object, Built>();

function built(def: Pick<TrackDef, 'layout'>): Built {
  let b = builtTracks.get(def.layout);
  if (!b) {
    const track = buildTrack(def.layout);
    b = { track, corners: findCorners(track.curvature, track.spacing) };
    builtTracks.set(def.layout, b);
  }
  return b;
}

export interface TrackFacts {
  /** 한 바퀴 길이(km). */
  lengthKm: number;
  /** 코너 수(findCorners 기준). */
  corners: number;
  /** 가장 높은 곳과 낮은 곳의 차이(m). */
  elevationM: number;
}

export function trackFacts(def: Pick<TrackDef, 'layout'>): TrackFacts {
  const { track, corners } = built(def);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < track.count; i++) {
    lo = Math.min(lo, track.py[i]!);
    hi = Math.max(hi, track.py[i]!);
  }
  return { lengthKm: track.length / 1000, corners: corners.length, elevationM: hi - lo };
}

/** 트랙 카드의 수치 칸: 길이 · 코너 · 고저차. */
export function trackFactCells(def: Pick<TrackDef, 'layout'>): Cell[] {
  const f = trackFacts(def);
  return [
    { k: '길이', v: formatKm(f.lengthKm) },
    { k: '코너', v: String(f.corners) },
    { k: '고저차', v: withUnit(Math.round(f.elevationM), 'm') },
  ];
}

/** 위에서 본 트랙의 가로 ÷ 세로(지도 상자를 트랙 모양에 맞출 때 쓴다). */
export function trackAspect(def: Pick<TrackDef, 'layout'>): number {
  const { track } = built(def);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < track.count; i++) {
    minX = Math.min(minX, track.px[i]!);
    maxX = Math.max(maxX, track.px[i]!);
    minZ = Math.min(minZ, track.pz[i]!);
    maxZ = Math.max(maxZ, track.pz[i]!);
  }
  return Math.max(1e-6, maxX - minX) / Math.max(1e-6, maxZ - minZ);
}

export interface Pt {
  x: number;
  y: number;
}

export interface TrackMap {
  /** 닫힌 SVG path. 좌표는 0~width × 0~height(위에서 내려다본 그림). */
  d: string;
  /** 출발선. */
  start: Pt;
  /** 출발선에서 달려 나가는 방향(지도 좌표의 단위 벡터). */
  heading: Pt;
  /** 코너 정점들(트랙을 도는 순서). */
  apexes: Pt[];
}

/** 닫힌 표본 배열을 start번째가 맨 앞이 되도록 돌린다. */
function rotated(values: ArrayLike<number>, start: number): Float64Array {
  const n = values.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = values[(start + i) % n]!;
  return out;
}

/**
 * 트랙 지도: 길(path) + 출발선·달리는 방향 + 코너 정점. 맞춤(비율 유지·가운데)은 메인 화면 지도(`trackOutline`)와 같다.
 * 길은 출발선에서 시작해 달리는 방향으로 이어진다 — 선이 그려지는 연출이 한 바퀴 도는 것처럼 보인다.
 */
export function trackMap(def: Pick<TrackDef, 'layout' | 'startS'>, width: number, height: number, pad = 0): TrackMap {
  const { track, corners } = built(def);
  const n = track.count;
  const startIndex = Math.round(def.startS / track.spacing) % n;
  const xs = rotated(track.px, startIndex);
  const zs = rotated(track.pz, startIndex);
  /** 표본 i가 지도에서 놓이는 자리. */
  const at = (i: number): Pt => outlinePath(xs, zs, (i - startIndex + n) % n, width, height, pad).start;
  const hx = track.tx[startIndex]!;
  const hz = track.tz[startIndex]!;
  const len = Math.hypot(hx, hz) || 1;
  return {
    d: outlinePath(xs, zs, 0, width, height, pad).d,
    start: at(startIndex),
    heading: { x: hx / len, y: hz / len },
    apexes: corners.map((c) => at(c.apex)),
  };
}

/** 트랙 머리 지도의 가장자리 여백(높이에 대한 비율): 선 굵기와 출발선 표시가 잘리지 않을 만큼. */
const HEAD_MAP_PAD = 0.075;
/** 지도 폭의 범위(높이에 대한 배수): 아주 길쭉한 트랙도 머리의 글자 자리를 밀어내지 않는다. */
const HEAD_MAP_ASPECT_MIN = 0.6;
const HEAD_MAP_ASPECT_MAX = 1.6;

/** 좁은 자리의 서킷 이름: 「서킷」을 뗀다(고르기 줄 · 내 기록). 읽어 주는 이름에는 온 이름을 쓴다. */
export const shortTrackName = (name: string): string => name.replace(/ 서킷$/, '');

/**
 * 트랙 머리(킷 `trackHead`)에 넣을 값: 이름 · "영문 · 길이" · 지도. 메인·기록·레이스 설정이 같이 쓴다.
 * 지도 높이(mapHeight, SVG 좌표)는 화면이 정하고 폭은 트랙 모양에 맞춘다 — 그래야 길의 왼쪽 끝이 정렬선에 닿는다.
 */
export function trackHeadData(def: Pick<TrackDef, 'layout' | 'startS' | 'name'>, mapHeight: number): TrackHeadData {
  const pad = Math.round(mapHeight * HEAD_MAP_PAD * 10) / 10;
  const fitted = Math.round((mapHeight - pad * 2) * trackAspect(def) + pad * 2);
  const width = Math.min(Math.round(mapHeight * HEAD_MAP_ASPECT_MAX), Math.max(Math.round(mapHeight * HEAD_MAP_ASPECT_MIN), fitted));
  return {
    name: def.name.ko,
    sub: `${def.name.en} · ${formatKm(trackFacts(def).lengthKm)}`,
    map: { width, height: mapHeight, pad, ...trackMap(def, width, mapHeight, pad) },
  };
}

// ── 날씨 ─────────────────────────────────────────────────────────────────

export interface WeatherEffect {
  /** 접지력 배수(1 = 마른 노면). 시뮬레이션이 쓰는 값 그대로. */
  grip: number;
  /** 접지력이 줄어드는가(숫자를 주의색으로 보여 준다). */
  reduced: boolean;
  /** 노면·시야 한마디("젖은 노면"). */
  surface: string;
  /** 접지력이 얼마나 달라지나: "−18%" · "최대" · "그대로". */
  gripValue: string;
  /** "접지력 −18%" · "접지력 최대"(맑음·안개 — 안개는 시야만 짧고 접지력은 맑은 날과 같다). */
  gripText: string;
  /** 한 줄로: "젖은 노면 · 접지력 −18%". */
  text: string;
}

/** 안개로 치는 기준: 맑은 날보다 안개가 이만큼 짙다(배). */
const FOG_RATIO = 4;

/** 날씨가 주행에 주는 영향. 수치는 시뮬레이션이 실제로 쓰는 조건값(`resolveConditions`)에서 읽는다. */
export function weatherEffect(weather: Weather, time: TimeOfDay = 'day'): WeatherEffect {
  const c = resolveConditions(time, weather);
  const foggy = c.fogDensity >= resolveConditions(time, 'clear').fogDensity * FOG_RATIO;
  const loss = Math.round((1 - c.grip) * 100);
  const reduced = loss > 0;
  const surface = c.snowCover >= 0.5 ? '눈 덮인 노면' : c.wetness >= 0.5 ? '젖은 노면' : foggy ? '가시거리 짧음' : '마른 노면';
  const gripValue = reduced ? withUnit(`${MINUS}${loss}`, '%') : '최대';
  const gripText = `접지력 ${gripValue}`;
  return { grip: c.grip, reduced, surface, gripValue, gripText, text: `${surface} · ${gripText}` };
}

// ── 랩·상대 ──────────────────────────────────────────────────────────────

/**
 * 총 거리: 랩 × 한 바퀴 길이. 화면에 보이는 길이(소수 한 자리)로 곱한다 —
 * "2.8 km × 5랩"이 14.2 km로 찍혀 길이 칸과 어긋나 보이지 않게.
 */
export function distanceCell(laps: number, lengthKm: number): Cell {
  return { k: '총', v: formatKm(laps * roundKm(lengthKm)) };
}

/** 출발선에 서는 차 수(상대 + 나 — 출발 전 정보 카드 Cinema.ts와 같은 「출전」). 상대가 없으면 혼자 달리는 연습 주행이라 수치가 없다. */
export function gridCell(opponents: number): Cell {
  return opponents <= 0 ? { k: '연습 주행', v: '' } : { k: '출전', v: withUnit(opponents + 1, '대') };
}

// ── 친구 방의 설정 ───────────────────────────────────────────────────────

/** 방의 랩 수. */
export const ROOM_LAP_CHOICES: readonly Choice<number>[] = [1, 2, 3, 4, 5].map((value) => ({ value, label: `${value}랩` }));

/** 차 등급: 방장이 고르는 상한(null = 제한 없음). */
export const CAP_CHOICES: readonly Choice<CarClass | null>[] = CLASS_CAPS.map((value) => ({
  value,
  label: value === null ? '제한 없음' : isLowest(value) ? `${value}만` : `${value} 이하`,
}));

/** 친구 차와 부딪히나(RoomConfig.bump). AI 차와는 늘 부딪힌다. */
export const TOUCH_CHOICES: readonly Choice<boolean>[] = [
  { value: true, label: '부딪힘' },
  { value: false, label: '통과' },
];

/** 고른 등급의 결과 한 문장. 등급이 무엇인지(빠르기 순서)도 여기서 안다. */
export function capSays(cap: CarClass | null): string {
  const fastest = [...CLASS_ORDER].reverse();
  if (cap === null) return `차는 ${fastest.join(', ')} 순으로 빠릅니다.`;
  if (isLowest(cap)) return `모두 ${CLASS_LABEL[cap]} 차로 달립니다.`;
  return `가장 빠른 ${fastest.slice(0, fastest.indexOf(cap)).join(', ')} 등급 차는 고를 수 없습니다.`;
}

// ── 최고 랩 ──────────────────────────────────────────────────────────────

export interface BestLap {
  /** "1:23.184" */
  time: string;
  /** 그 기록을 낸 차(모델명). */
  car: string;
  /** 그때의 조건: "밤 · 비". */
  conditions: string;
}

/** 그 트랙의 최고 랩(지금 계정의 레이스 사본 — 로그인 전이면 없다). 없으면 null. */
export function bestLap(race: RaceBests | undefined, trackId: string, cars: readonly CarSpec[] = CARS): BestLap | null {
  const r = race?.best(trackId);
  if (!r) return null;
  return {
    time: formatLapTime(r.lapMs),
    car: cars.find((c) => c.id === r.carId)?.model ?? r.carId,
    conditions: `${TIME_LABEL[r.timeOfDay]} · ${WEATHER_LABEL[r.weather]}`,
  };
}
