import { describe, expect, it } from 'vitest';
import { CARS as ALL_CARS } from '../../data/cars';
import { KEYBOARD_CORNER, keyboardDriver, type KeyboardStyle } from '../ai/keyboardDriver';
import { SIM_STEP } from '../step';
import { ASSIST_LEVELS, assistsFor, type AssistLevel } from '../vehicle/assistLevels';
import { calibrate } from '../vehicle/calibrate';
import { flatTrack } from '../vehicle/testTracks';
import { FULL_ASSISTS, NO_ASSISTS, emptyInput, type Assists } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { soloStart, startSoloRun, type SoloKey } from './soloStart';

/**
 * 주행 보조 단계별 랩 보고(온라인 기록판 1-b — 판정 시험이 아니라 보고용, 어느 단계가 빠른지는 단언하지 않는다).
 * 기록판은 보조 단계로 판을 나누지 않는다(보조 단계는 서버 기록에만 있고 화면에는 보이지 않는다). 같은 차·트랙에서 보조 0(모두 켬)이
 * 1(ABS + 드리프트 보조)·2(끔)보다 확실히(0.5% 넘게) 빠르면 「보조를 켠 기록을 따로 둘지」 사용자에게 다시 묻기로 했고, 그 판단 재료를
 * 표 셋으로 찍는다. 2026-12-13 결과(차이는 거의 모두 자세 제어 하나 — docs/STATUS.md 3-16절)를 보고 사용자가 나누지 않기로 다시 정했다.
 *
 * 1) 한 바퀴: 키보드 시험 운전자(ai/keyboardDriver, 0/±1만 누른다)를 버릇 넷으로 돌려 차 셋 × 트랙 둘 × 보조 0·1·2, 마른 노면.
 *    벽에 닿은 틱·최대 차체 미끄럼각·미끄러진 시간을 함께 적어 운전자 한계(스핀·벽·미끄러짐)로 잃은 시간과 보조 자체의 이득을 가른다 —
 *    최대 미끄럼각이 45°를 넘으면 그 판은 한 번 이상 차가 돌았다(스핀).
 *    해석 주의: 「공격」(굽이 0.9)은 목표 속도에 닿기 전에 미끄러지는 판(보조 1·2의 해안 여러 칸)에서 기본과 ms까지 같다 — 굽이 비율이 쓰이지 않았다.
 * 2) 직선: 같은 차를 평지 직선에서 키보드 가속(1)·제동(1)만으로 — 운전자 솜씨가 끼지 않는 접지 제어·ABS의 몫.
 * 3) 보조 하나씩: 기본 운전자로 보조 묶음을 단계 밖 조합(자세 제어만 · 보조 1 + 자세 제어 등)까지 바꿔 랩 차이가 어느 보조에서 오는지 가른다.
 *
 * 차는 등급마다 한 대, 모두 뒷바퀴 굴림(접지 제어·자세 제어가 가장 크게 듣는 쪽): B 머스탱 GT500(760마력·1.9톤, B에서 출력이 가장 크다) ·
 * A 911 GT3 RS(한 바퀴 고정본의 차) · S 812 컴페티치오네(830마력, 뒷바퀴 굴림 중 가장 세다).
 * 실행: npx vitest run --project slow src/sim/race/assistLaps.slow.test.ts --silent=false (표는 console.log)
 */

const CARS = [
  { cls: 'B', id: 'ford-mustang-gt500' },
  { cls: 'A', id: 'porsche-911-gt3-rs' },
  { cls: 'S', id: 'ferrari-812-competizione' },
] as const;
const TRACKS = ['coast', 'alpine', 'city'] as const;
/** 운전자 버릇: 기본(기준값·고정본을 만든 운전자) · 굽이에 더 빨리 들어가는 공격 · 차체가 미끄러지면 앞바퀴를 그쪽으로 꺾어 잡는 카운터 · 둘 다. */
const DRIVERS: readonly { name: string; style: KeyboardStyle }[] = [
  { name: '기본', style: {} },
  { name: '공격', style: { corner: 0.9 } },
  { name: '카운터', style: { countersteer: 0.3 } },
  { name: '카운터+공격', style: { corner: 0.9, countersteer: 0.3 } },
];
/** 결승선까지 시간 한도(틱, 4분) — 넘으면 완주 못 함. */
const LIMIT_TICKS = 4 * 60 * 120;
/** 보조 0이 이보다 많이(%) 빠르면 사용자에게 다시 묻는다. */
const ASK_PCT = 0.5;
/** 최대 차체 미끄럼각이 이보다 크면(도) 그 판에서 차가 돌았다. */
const SPIN_DEG = 45;

interface Lap {
  /** 한 바퀴 기록(ms). 한도 안에 결승선을 못 지나면 undefined. */
  lapMs: number | undefined;
  /** 벽에 닿은 틱 수. */
  wallTicks: number;
  /** 가장 큰 차체 미끄럼각(도) — Vehicle.drifting처럼 8m/s보다 빠를 때만(벽에 부딪힌 뒤 느릴 때 튀는 값 빼기). */
  maxSlipDeg: number;
  /** 차체가 크게 미끄러진(10° 넘게, Vehicle.drifting) 틱의 비율(%). */
  slidePct: number;
}

/** 미끄럼각을 재는 최소 속도(m/s, Vehicle.drifting과 같다). */
const SLIP_SPEED = 8;

/** assists = 보조 묶음을 단계(key.assists) 대신 이것으로 바꿔 돈다(단계 밖 조합 — 3번 표). */
function lap(key: SoloKey, style: KeyboardStyle, assists?: Assists): Lap {
  const start = soloStart(key);
  if (assists) start.env.assists = { ...assists };
  const run = startSoloRun(start);
  const v = run.vehicle;
  const drive = keyboardDriver(start.env.track, v, start.env.gripScale, style);
  const input = emptyInput();
  const out: Lap = { lapMs: undefined, wallTicks: 0, maxSlipDeg: 0, slidePct: 0 };
  let slides = 0;
  for (let t = 0; t < LIMIT_TICKS && !run.finished; t++) {
    drive(t, input);
    if (run.tick(input).wall > 0) out.wallTicks++;
    if (v.drifting) slides++;
    if (Math.abs(v.speed) > SLIP_SPEED) out.maxSlipDeg = Math.max(out.maxSlipDeg, (Math.abs(v.bodySlipAngle) * 180) / Math.PI);
  }
  out.lapMs = run.lapMs;
  out.slidePct = (slides / run.ticks) * 100;
  return out;
}

interface Straight {
  /** 정지 → 100·200km/h(초, 부스트 없이). */
  to100: number;
  to200: number;
  /** 부스트를 누른 채 정지 → 200km/h(초). */
  to200boost: number;
  /** 200km/h → 정지 제동 거리(m). */
  brake200: number;
}

const KMH = 1 / 3.6;

function straight(carId: string, level: AssistLevel): Straight {
  const track = flatTrack();
  const env = { track, gripScale: 1, assists: assistsFor(level), dragScale: 1 };
  const params = calibrate(ALL_CARS.find((c) => c.id === carId)!);
  const launch = (boost: boolean): { to100: number; to200: number } => {
    const v = new Vehicle(params);
    v.placeAt(track, 0);
    v.nitro = boost ? 1 : 0;
    const input = { ...emptyInput(), throttle: 1, nitro: boost };
    let to100 = Infinity;
    for (let t = 0; t < 30 * 120; t++) {
      v.step(SIM_STEP, input, env);
      if (to100 === Infinity && v.speed >= 100 * KMH) to100 = (t + 1) * SIM_STEP;
      if (v.speed >= 200 * KMH) return { to100, to200: (t + 1) * SIM_STEP };
    }
    return { to100, to200: Infinity };
  };
  const plain = launch(false);
  const v = new Vehicle(params);
  v.placeAt(track, 0);
  v.setSpeed(200 * KMH);
  const input = { ...emptyInput(), brake: 1 };
  let dist = 0;
  for (let t = 0; t < 20 * 120 && v.speed > 0.05; t++) {
    v.step(SIM_STEP, input, env);
    dist += Math.max(0, v.speed) * SIM_STEP;
  }
  return { to100: plain.to100, to200: plain.to200, to200boost: launch(true).to200, brake200: dist };
}

const fmtLap = (ms: number | undefined): string => {
  if (ms === undefined) return '완주 못 함';
  const s = ms / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`;
};
/** 보조 0 대비 이 단계가 몇 % 느린가(양수 = 보조 0이 빠르다). 보조 0만 완주하면 Infinity(보조 0이 빠르다로 센다), 보조 0이 완주 못 하면 undefined. */
const gapPct = (base: number | undefined, other: number | undefined): number | undefined =>
  base === undefined ? undefined : other === undefined ? Infinity : ((other - base) / base) * 100;
const fmtPct = (p: number | undefined): string =>
  p === undefined ? '-' : p === Infinity ? '완주 못 함' : `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`;
const per = <T,>(xs: Record<AssistLevel, T>, f: (x: T) => string): string => ASSIST_LEVELS.map((a) => f(xs[a])).join(' / ');

describe('주행 보조 단계별 랩(보고용 — 기록판을 보조 단계로 나눌지 판단 재료)', () => {
  it(`한 바퀴: 운전자 ${DRIVERS.length} × 차 ${CARS.length} × 트랙 ${TRACKS.length} × 보조 ${ASSIST_LEVELS.join('·')}, 마른 노면`, () => {
    const t0 = performance.now();
    const rows: string[] = [];
    const flagged: string[] = [];
    const missed: string[] = [];
    for (const d of DRIVERS) {
      for (const track of TRACKS) {
        for (const car of CARS) {
          const laps = {} as Record<AssistLevel, Lap>;
          for (const a of ASSIST_LEVELS) {
            laps[a] = lap({ trackId: track, carId: car.id, surface: 'dry', assists: a }, d.style);
            if (laps[a].lapMs === undefined) missed.push(`${d.name} ${track} ${car.cls} 보조${a}`);
          }
          const g1 = gapPct(laps[0].lapMs, laps[1].lapMs);
          const g2 = gapPct(laps[0].lapMs, laps[2].lapMs);
          const flag = [g1, g2].some((g) => g !== undefined && g > ASK_PCT);
          if (flag) flagged.push(`${d.name} ${track} ${car.cls}`);
          rows.push(
            [
              d.name.padEnd(6),
              track.padEnd(5),
              `${car.cls} ${car.id}`.padEnd(28),
              ...ASSIST_LEVELS.map((a) => fmtLap(laps[a].lapMs).padStart(9)),
              fmtPct(g1).padStart(9),
              fmtPct(g2).padStart(9),
              per(laps, (l) => String(l.wallTicks)).padEnd(18),
              per(laps, (l) => `${l.maxSlipDeg.toFixed(0)}${l.maxSlipDeg > SPIN_DEG ? '*' : ''}`).padEnd(15),
              per(laps, (l) => l.slidePct.toFixed(0)),
            ].join(' | '),
          );
        }
      }
    }
    const header = ['운전자', '트랙 ', '차'.padEnd(28), '보조0'.padStart(9), '보조1'.padStart(9), '보조2'.padStart(9), '1−0'.padStart(9), '2−0'.padStart(9), '벽 틱 0/1/2'.padEnd(18), '최대 미끄럼각°'.padEnd(15), '미끄러진 %'];
    console.log(
      [
        `[한 바퀴] 마른 노면 · 운전자 ${DRIVERS.map((d) => `${d.name}(굽이 ${d.style.corner ?? KEYBOARD_CORNER}, 카운터 ${d.style.countersteer ?? 0})`).join(' · ')}`,
        `1−0·2−0 = 보조 0 대비 느린 %(양수 = 보조 0이 빠르다) · 칸 셋은 보조 0 / 1 / 2 · 최대 미끄럼각 * = ${SPIN_DEG}° 넘음(스핀) · 미끄러진 % = 차체가 10° 넘게 미끄러진 시간`,
        header.join(' | '),
        ...rows,
        `보조 0이 ${ASK_PCT}% 넘게 빠른 칸(${flagged.length}/${DRIVERS.length * TRACKS.length * CARS.length}): ${flagged.join(', ') || '없음'}`,
        `완주 못 한 판(${missed.length}): ${missed.join(', ') || '없음'}`,
        `걸린 시간 ${((performance.now() - t0) / 1000).toFixed(1)}초`,
      ].join('\n'),
    );
    // 견줄 바탕(보조 0)은 어느 운전자든 모두 완주한다 — 보조 1·2의 완주 실패는 표에만 적는다
    expect(missed.filter((m) => m.endsWith('보조0'))).toEqual([]);
    expect(rows).toHaveLength(DRIVERS.length * TRACKS.length * CARS.length);
  });

  it('직선: 키보드 가속·제동만(운전자 솜씨 없이 접지 제어·ABS의 몫)', () => {
    const rows: string[] = [];
    for (const car of CARS) {
      const s = {} as Record<AssistLevel, Straight>;
      for (const a of ASSIST_LEVELS) s[a] = straight(car.id, a);
      rows.push(
        [
          `${car.cls} ${car.id}`.padEnd(28),
          per(s, (x) => x.to100.toFixed(2)).padEnd(20),
          per(s, (x) => x.to200.toFixed(2)).padEnd(20),
          per(s, (x) => x.to200boost.toFixed(2)).padEnd(20),
          per(s, (x) => x.brake200.toFixed(1)),
        ].join(' | '),
      );
      for (const a of ASSIST_LEVELS) expect(Number.isFinite(s[a].to200) && s[a].brake200 > 0, `${car.id} 보조${a}`).toBe(true);
    }
    console.log(
      [
        '[직선] 평지, 조향 0 · 보조 0 / 1 / 2',
        ['차'.padEnd(28), '0→100km/h 초'.padEnd(20), '0→200km/h 초'.padEnd(20), '부스트 0→200 초'.padEnd(20), '200→0 제동 m'].join(' | '),
        ...rows,
      ].join('\n'),
    );
  });
  it('보조 하나씩: 기본 운전자로 보조 묶음을 바꿔 가며(랩 차이가 어느 보조에서 오나)', () => {
    const t0 = performance.now();
    const L1 = { ...NO_ASSISTS, abs: true, drift: true };
    const SETS: readonly { name: string; assists: Assists }[] = [
      { name: '보조 0(모두)', assists: assistsFor(0) },
      { name: '보조 1(ABS·드리프트)', assists: assistsFor(1) },
      { name: '보조 1 + 자세 제어', assists: { ...L1, stability: true } },
      { name: '자세 제어만', assists: { ...NO_ASSISTS, stability: true } },
      { name: '보조 1 + 접지 제어', assists: { ...L1, traction: true } },
      { name: '보조 0 − 드리프트', assists: { ...FULL_ASSISTS, drift: false } },
      { name: '보조 2(없음)', assists: assistsFor(2) },
    ];
    const cells = TRACKS.flatMap((track) => CARS.map((car) => ({ track, car })));
    const base = cells.map(({ track, car }) => lap({ trackId: track, carId: car.id, surface: 'dry', assists: 0 }, {}, assistsFor(0)).lapMs);
    const rows = SETS.map(({ name, assists }) =>
      [
        name.padEnd(16),
        ...cells.map(({ track, car }, k) => {
          const l = lap({ trackId: track, carId: car.id, surface: 'dry', assists: 0 }, {}, assists);
          const t = l.lapMs === undefined ? '완주 못 함' : (l.lapMs / 1000).toFixed(3);
          const g = gapPct(base[k], l.lapMs);
          return `${t}${l.maxSlipDeg > SPIN_DEG ? '*' : ' '} ${g === undefined || g === Infinity ? '' : fmtPct(g)}`.padEnd(22);
        }),
      ].join(' | '),
    );
    console.log(
      [
        '[보조 하나씩] 기본 운전자 · 마른 노면 · 칸 = 랩(초) + 보조 0 대비(양수 = 보조 0이 빠르다) · * = 스핀 · 자동 변속은 모두 켬',
        ['보조 묶음'.padEnd(16), ...cells.map(({ track, car }) => `${track} ${car.cls}`.padEnd(22))].join(' | '),
        ...rows,
        `걸린 시간 ${((performance.now() - t0) / 1000).toFixed(1)}초`,
      ].join('\n'),
    );
    expect(base.every((ms) => ms !== undefined)).toBe(true);
    expect(rows).toHaveLength(SETS.length);
  });
});
