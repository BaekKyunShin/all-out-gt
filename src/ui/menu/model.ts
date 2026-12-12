import { CARS } from '../../data/cars';
import type { TimeOfDay, Weather } from '../../data/conditions';
import { shownHandlingG } from '../../data/handling';
import { TRACKS } from '../../data/tracks';
import type { TrackDef } from '../../data/tracks/types';
import type { QualityChoice, SaveData } from '../../save/store';
import { buildTrack, type Track } from '../../sim/track/track';
import { statBars } from '../../sim/vehicle/calibrate';
import type { CarClass, CarSpec } from '../../sim/vehicle/types';
import { formatLapTime } from '../hud/format';
import { simplifyLoop } from '../hud/mapProjection';
import type { Cell, Choice } from '../kit/parts';

export type { Cell, Choice };

/**
 * 메뉴 화면의 순수 뷰모델: 저장 데이터·차 스펙 → 화면에 찍을 글자와 수치.
 * DOM을 모른다(화면 모듈이 이 결과를 킷 부품에 넣는다).
 */

export interface Paint {
  name: string;
  /** 없으면 모델 원래 색. */
  color?: number;
}

/** 차 색(첫 칸 = 모델 원래 색). 이름은 한글로만 쓴다(정보 라벨은 한글 — 설계 8절). */
export const PAINTS: readonly Paint[] = [
  { name: '기본 색' },
  { name: '레드', color: 0xb5121b },
  { name: '블루', color: 0x2366c4 },
  { name: '옐로', color: 0xf2c000 },
  { name: '그린', color: 0x4f9a43 },
  { name: '오렌지', color: 0xe2531c },
  { name: '화이트', color: 0xeeeeea },
  { name: '실버', color: 0x9ea3a8 },
  { name: '블랙', color: 0x0d0e10 },
];

// ── 숫자와 단위 표기(설계 8절) ────────────────────────────────────────────

/**
 * 숫자 + 단위를 한 글자열로: 라틴 단위는 한 칸 띄우고(1450 kg, 300 km/h, 29 m), %와 한글 단위는 붙인다(100%, 525마력, 8대).
 * 메뉴의 모든 수치가 이 함수를 거친다 — 화면마다 띄어쓰기가 달라지지 않게.
 */
export function withUnit(value: number | string, unit: string): string {
  return `${value}${unitGap(unit)}${unit}`;
}

/** 숫자와 단위 사이에 넣을 글자: 라틴 단위 앞은 한 칸, 그 밖(%·한글 단위·단위 없음)은 없음. 단위를 따로 작게 찍는 곳이 쓴다. */
export function unitGap(unit: string): '' | ' ' {
  return /^[A-Za-z]/.test(unit) ? ' ' : '';
}

/** 길이(km)를 화면에 보이는 값(소수 한 자리)으로 반올림한다. */
export function roundKm(km: number): number {
  return Math.round(km * 10) / 10;
}

/** 길이: 소수 한 자리 + km("3.3 km"). 트랙 길이·총 거리·주행 거리가 모두 이 표기다. */
export function formatKm(km: number): string {
  return withUnit(roundKm(km).toFixed(1), 'km');
}

export const TIME_LABEL: Readonly<Record<TimeOfDay, string>> = { day: '낮', sunset: '노을', night: '밤' };
export const WEATHER_LABEL: Readonly<Record<Weather, string>> = { clear: '맑음', rain: '비', fog: '안개', snow: '눈' };
export const CLASS_LABEL: Readonly<Record<CarClass, string>> = { B: 'B 클래스', A: 'A 클래스', S: 'S 클래스' };
export const CLASS_ORDER: readonly CarClass[] = ['B', 'A', 'S'];

export const TIME_CHOICES: readonly Choice<TimeOfDay>[] = (['day', 'sunset', 'night'] as const).map((value) => ({ value, label: TIME_LABEL[value] }));
export const WEATHER_CHOICES: readonly Choice<Weather>[] = (['clear', 'rain', 'fog', 'snow'] as const).map((value) => ({ value, label: WEATHER_LABEL[value] }));
export const LAP_CHOICES: readonly Choice<number>[] = [1, 2, 3, 5].map((value) => ({ value, label: `${value}랩` }));
export const OPPONENT_CHOICES: readonly Choice<number>[] = [0, 3, 5, 7].map((value) => ({ value, label: value === 0 ? '없음(연습)' : `${value}대` }));
export const QUALITY_CHOICES: readonly Choice<QualityChoice>[] = [
  { value: 'low', label: '낮음' },
  { value: 'medium', label: '중간' },
  { value: 'high', label: '높음' },
];
export const ASSIST_CHOICES: readonly Choice<0 | 1 | 2>[] = [
  { value: 0, label: '모두 켬' },
  { value: 1, label: '드리프트만' },
  { value: 2, label: '끔' },
];
export const VOLUME_CHOICES: readonly Choice<number>[] = [
  { value: 0, label: '끔' },
  { value: 0.4, label: '작게' },
  { value: 0.8, label: '보통' },
  { value: 1, label: '크게' },
];

export function opponentsLabel(n: number): string {
  return n === 0 ? '없음' : `${n}대`;
}

/** 색 번호 → CSS 색. 모델 원래 색(색 없음)은 null. */
export function paintCss(color: number | undefined): string | null {
  return color === undefined ? null : `#${color.toString(16).padStart(6, '0')}`;
}

export interface NextRace {
  track: string;
  trackEn: string;
  /** "3.4 km". 모르는 트랙이면 빈 글자. */
  trackLength: string;
  /** 시간대·날씨·랩·상대. */
  cells: Cell[];
  carBrand: string;
  carModel: string;
  /** 그 트랙의 최고 랩("1:23.184"). 없으면 null. */
  bestLap: string | null;
}

/** 메인 화면 "다음 레이스" 요약: 마지막으로 고른 설정 그대로 출발하면 무엇을 달리는지. */
export function nextRace(save: SaveData, cars: readonly CarSpec[] = CARS, tracks: readonly TrackDef[] = TRACKS): NextRace {
  const last = save.last;
  const track = tracks.find((t) => t.id === last.trackId);
  const car = cars.find((c) => c.id === last.carId) ?? cars[0]!;
  const record = save.records[last.trackId];
  return {
    track: track?.name.ko ?? last.trackId,
    trackEn: track?.name.en ?? '',
    trackLength: track ? formatKm(trackLengthKm(track)) : '',
    cells: [
      { k: '시간대', v: TIME_LABEL[last.timeOfDay] },
      { k: '날씨', v: WEATHER_LABEL[last.weather] },
      { k: '랩', v: String(last.laps) },
      { k: '상대', v: opponentsLabel(last.opponents) },
    ],
    carBrand: car.brand,
    carModel: car.model,
    bestLap: record ? formatLapTime(record.bestLapMs) : null,
  };
}

export interface TrackOutline {
  /** 닫힌 SVG path("M…L…Z"). 좌표는 0~width × 0~height. */
  d: string;
  /** 출발선 위치(같은 좌표계). */
  start: { x: number; y: number };
}

/** 지도에 남기는 점의 최대 개수(작은 그림이라 이 정도면 곡선이 매끈하다). */
const OUTLINE_POINTS = 96;

type Coords = ArrayLike<number>;

/**
 * 닫힌 중심선(xs, zs)을 width×height 상자에 비율을 지켜 가운데로 맞춘 SVG path.
 * 위에서 내려다본 그림(x 오른쪽, z 아래). startIndex = 출발선에 해당하는 점 번호, pad = 가장자리 여백.
 */
export function outlinePath(xs: Coords, zs: Coords, startIndex: number, width: number, height: number, pad = 0): TrackOutline {
  const n = Math.min(xs.length, zs.length);
  if (n < 2) return { d: '', start: { x: width / 2, y: height / 2 } };
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, xs[i]!);
    maxX = Math.max(maxX, xs[i]!);
    minZ = Math.min(minZ, zs[i]!);
    maxZ = Math.max(maxZ, zs[i]!);
  }
  const scale = Math.min((width - pad * 2) / Math.max(1e-6, maxX - minX), (height - pad * 2) / Math.max(1e-6, maxZ - minZ));
  const ox = width / 2 - ((minX + maxX) / 2) * scale;
  const oy = height / 2 - ((minZ + maxZ) / 2) * scale;
  const simple = simplifyLoop(xs, zs, OUTLINE_POINTS);
  const n1 = (v: number): string => String(Math.round(v * 10) / 10 || 0);
  let d = '';
  for (let i = 0; i < simple.xs.length; i++) d += `${i === 0 ? 'M' : 'L'}${n1(ox + simple.xs[i]! * scale)} ${n1(oy + simple.zs[i]! * scale)}`;
  const si = ((Math.round(startIndex) % n) + n) % n;
  return { d: `${d}Z`, start: { x: ox + xs[si]! * scale, y: oy + zs[si]! * scale } };
}

/** 트랙을 한 번만 만들어 둔다(곡선 표본화가 몇 ms 걸린다). */
const builtTracks = new WeakMap<object, Track>();

function built(track: Pick<TrackDef, 'layout'>): Track {
  let t = builtTracks.get(track.layout);
  if (!t) {
    t = buildTrack(track.layout);
    builtTracks.set(track.layout, t);
  }
  return t;
}

/** 트랙 한 바퀴 길이(km) — 레이스 화면에 나오는 값과 같다. */
export function trackLengthKm(track: Pick<TrackDef, 'layout'>): number {
  return built(track).length / 1000;
}

/** 트랙 지도: 실제 중심선에서 만든 SVG path와 출발선 위치. */
export function trackOutline(track: Pick<TrackDef, 'layout' | 'startS'>, width: number, height: number, pad = 0): TrackOutline {
  const t = built(track);
  return outlinePath(t.px, t.pz, Math.round(track.startS / t.spacing) % t.count, width, height, pad);
}

export interface StatDelta {
  /** 기준 차보다 좋아졌는가. 방향은 부호가 말하고, 좋음·나쁨은 색과 굵기로 보여 준다(화살표를 쓰지 않는다). */
  better: boolean;
  /** 부호 붙은 수치 차이("+15", "−0.6"). 단위는 줄의 unit — 수치 칸에만 찍고 차이에는 붙이지 않는다. */
  text: string;
}

export interface StatRow {
  key: 'topSpeed' | 'acceleration' | 'handling' | 'braking';
  label: string;
  /** 막대 길이 0~1. */
  value: number;
  /** 실제 수치. */
  text: string;
  unit: string;
  /** 수치가 무엇인지(예: "0→100 km/h"). */
  note: string;
  /** 기준 차와의 차이. 기준이 없거나 같으면 없다. */
  delta?: StatDelta;
  /** 기준 차의 막대 길이 0~1(차이가 있을 때만). */
  base?: number;
}

const MINUS = '−';
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

interface StatDef {
  key: StatRow['key'];
  label: string;
  unit: string;
  note: string;
  digits: number;
  /** 클수록 좋은 수치인가. */
  higherIsBetter: boolean;
  read(car: CarSpec): number;
}

const STATS: readonly StatDef[] = [
  { key: 'topSpeed', label: '최고속도', unit: 'km/h', note: '최고 속도', digits: 0, higherIsBetter: true, read: (c) => c.targets.topSpeedKmh },
  { key: 'acceleration', label: '가속', unit: '초', note: '0→100 km/h', digits: 1, higherIsBetter: false, read: (c) => c.targets.zeroTo100 },
  { key: 'handling', label: '핸들링', unit: 'g', note: '게임 속 선회 한계', digits: 2, higherIsBetter: true, read: shownHandlingG },
  { key: 'braking', label: '제동', unit: 'm', note: '100→0 km/h', digits: 0, higherIsBetter: false, read: (c) => c.targets.brake100m },
];

function statDelta(def: StatDef, value: number, base: number): StatDelta | undefined {
  const diff = value - base;
  const text = Math.abs(diff).toFixed(def.digits);
  if (Number(text) === 0) return undefined;
  return { better: diff > 0 === def.higherIsBetter, text: `${diff > 0 ? '+' : MINUS}${text}` };
}

/** 스탯 막대 네 줄. baseline(지금 타는 차)을 주면 그 차와의 차이를 붙인다. */
export function statRows(car: CarSpec, baseline?: CarSpec): StatRow[] {
  const bars = statBars(car);
  const baseBars = baseline ? statBars(baseline) : undefined;
  return STATS.map((def) => {
    const value = def.read(car);
    const row: StatRow = {
      key: def.key,
      label: def.label,
      value: clamp01(bars[def.key]),
      text: value.toFixed(def.digits),
      unit: def.unit,
      note: def.note,
    };
    const delta = baseline ? statDelta(def, value, def.read(baseline)) : undefined;
    if (delta && baseBars) {
      row.delta = delta;
      row.base = clamp01(baseBars[def.key]);
    }
    return row;
  });
}

/**
 * 차 제원 칸: 등급 · 출력 · 무게 · 구동 · 엔진.
 * 숫자 칸(폭이 거의 같다)을 앞에 두고, 길이가 들쭉날쭉한 엔진 이름을 맨 뒤에 둔다 — 줄 가운데에 빈 구멍이 생기지 않는다.
 */
export function carSpecCells(car: CarSpec): Cell[] {
  return [
    { k: '등급', v: car.carClass },
    { k: '출력', v: withUnit(car.engine.powerHp, '마력') },
    { k: '무게', v: withUnit(car.massKg, 'kg') },
    { k: '구동', v: `${car.layout} · ${car.drivetrain}` },
    { k: '엔진', v: car.engine.label },
  ];
}

export interface CarGroup {
  carClass: CarClass;
  label: string;
  /** index = 전체 차 목록에서의 번호. */
  cars: { index: number; car: CarSpec }[];
}

/** 등급(B → A → S)별 차 목록. */
export function carGroups(cars: readonly CarSpec[] = CARS): CarGroup[] {
  return CLASS_ORDER.map((carClass) => ({
    carClass,
    label: CLASS_LABEL[carClass],
    cars: cars.map((car, index) => ({ index, car })).filter((e) => e.car.carClass === carClass),
  }));
}

/** 기록 날짜(ISO) → "2026.11.12"(이 기기의 시간대). 못 읽거나 날짜가 없던 옛 기록이면 빈 글자. */
export function formatRecordDate(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || t <= 0) return '';
  const d = new Date(t);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

export interface RecordRow {
  trackId: string;
  track: string;
  /** 최고 랩. 없으면 "--:--.---". */
  time: string;
  has: boolean;
  car: string;
  /** "밤 · 비" */
  conditions: string;
  date: string;
}

/** 기록 화면: 트랙마다 한 줄. */
export function recordRows(save: SaveData, tracks: readonly TrackDef[] = TRACKS, cars: readonly CarSpec[] = CARS): RecordRow[] {
  return tracks.map((t) => {
    const r = save.records[t.id];
    return {
      trackId: t.id,
      track: t.name.ko,
      time: formatLapTime(r?.bestLapMs),
      has: r !== undefined,
      car: r ? (cars.find((c) => c.id === r.carId)?.model ?? r.carId) : '',
      conditions: r ? `${TIME_LABEL[r.timeOfDay]} · ${WEATHER_LABEL[r.weather]}` : '',
      date: r ? formatRecordDate(r.date) : '',
    };
  });
}

/** 기록 화면 통계 3칸. */
export function careerCells(stats: SaveData['stats']): Cell[] {
  return [
    { k: '레이스', v: String(stats.races) },
    { k: '우승', v: String(stats.wins) },
    { k: '주행 거리', v: formatKm(stats.distanceKm) },
  ];
}
