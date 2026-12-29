import { describe, expect, it } from 'vitest';
import { DynamicResolution, quantile } from './dynamicResolution';

const LEVELS = 6;
const HZ60 = 1000 / 60;
const HZ75 = 1000 / 75;
const HZ120 = 1000 / 120;
const HALF = 2000 / 60;

interface Change {
  t: number;
  level: number;
}

/**
 * 프레임 간격을 넣으며 시간을 흘린다. interval(level, k)은 지금 단계·프레임 번호에서 다음 간격(ms).
 * 반환: 단계가 바뀐 시각(초)과 새 단계.
 */
function run(drs: DynamicResolution, seconds: number, interval: (level: number, k: number) => number, start = 0, loading = false): Change[] {
  const out: Change[] = [];
  let t = start;
  let k = 0;
  while (t < start + seconds) {
    const ms = interval(drs.level, k++);
    t += ms / 1000;
    if (drs.sample(ms, loading)) out.push({ t, level: drs.level });
  }
  return out;
}

/** 조금 느린 프레임(20ms)으로 한 단계씩 내려, to에 닿은 바로 그 순간의 조절기를 준다. */
function lowered(to: number): DynamicResolution {
  const d = new DynamicResolution(LEVELS);
  for (let i = 0; i < 100_000 && d.level < to; i++) d.sample(20);
  expect(d.level).toBe(to);
  return d;
}

/** 단계마다 GPU가 걸리는 시간이 정해진 60Hz 화면: 16.7ms 안이면 16.7, 넘으면 33.3(한 번 건너뜀). */
const vsync60 = (fits: (level: number) => boolean) => (level: number) => (fits(level) ? HZ60 : HALF);

describe('quantile', () => {
  it('정렬된 값에서 가까운 순위의 값', () => {
    const s = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(quantile(s, 0.5)).toBe(6);
    expect(quantile(s, 0)).toBe(1);
    expect(quantile(s, 1)).toBe(10);
    expect(quantile(s, 0.95)).toBe(10);
  });
});

describe('DynamicResolution', () => {
  it('맨 위(가장 선명한) 단계에서 시작한다', () => {
    expect(new DynamicResolution(LEVELS).level).toBe(0);
  });

  it('60fps로 꾸준하면 내리지 않는다', () => {
    const d = new DynamicResolution(LEVELS);
    expect(run(d, 60, () => HZ60)).toEqual([]);
    expect(d.level).toBe(0);
  });

  it('계속 느리면 빨리(첫 0.5초 남짓 뒤) 내리고, 아주 느리면(30fps) 두 단계씩', () => {
    const d = new DynamicResolution(LEVELS);
    const ch = run(d, 2, () => HALF);
    const t = d.tuning;
    expect(ch[0]!.t).toBeLessThanOrEqual(t.warmup + t.shortWindow + 0.05);
    expect(ch[0]!.level).toBe(2);
  });

  it('조금 느리면(20ms) 한 단계씩, 바꾼 뒤에는 최소 간격을 두고 다시 본다', () => {
    const d = new DynamicResolution(LEVELS);
    const ch = run(d, 10, () => 20);
    const t = d.tuning;
    expect(ch.map((c) => c.level)).toEqual([1, 2, 3, 4, 5]);
    for (let i = 1; i < ch.length; i++) expect(ch[i]!.t - ch[i - 1]!.t).toBeGreaterThanOrEqual(t.settle + t.shortWindow - 0.02);
    expect(d.level).toBe(LEVELS - 1);
  });

  it('가끔 튀는 프레임(한 번 120ms, 2% 남짓 33ms)은 무시한다', () => {
    const d = new DynamicResolution(LEVELS);
    expect(run(d, 30, (_lv, k) => (k === 300 ? 120 : k % 50 === 7 ? HALF : HZ60))).toEqual([]);
  });

  it('드문드문 끊겨도 고르게 퍼져 있으면(10% 33ms) 1.5초 남짓에 내린다', () => {
    const d = new DynamicResolution(LEVELS);
    const ch = run(d, 4, (_lv, k) => (k % 10 === 3 ? HALF : HZ60));
    const t = d.tuning;
    expect(ch.length).toBeGreaterThan(0);
    expect(ch[0]!.t).toBeLessThanOrEqual(t.warmup + 3 * t.shortWindow + 0.1);
    expect(ch[0]!.level).toBe(1);
  });

  it('조금씩 계속 끊겨 58fps 밑이면(4%, 약 57fps) 3초 안에 내린다', () => {
    const d = new DynamicResolution(LEVELS);
    const ch = run(d, 6, (_lv, k) => (k % 25 === 3 ? HALF : HZ60));
    const t = d.tuning;
    expect(ch.length).toBeGreaterThan(0);
    expect(ch[0]!.t).toBeLessThanOrEqual(t.warmup + t.longWindow + 0.1);
    expect(ch[0]!.level).toBe(1);
  });

  it('탭 전환·로딩처럼 아주 긴 간격은 버리고 그 앞뒤 창을 이어 붙이지 않는다', () => {
    const d = new DynamicResolution(LEVELS);
    const t = d.tuning;
    run(d, 2, () => HZ60);
    // 느린 0.25초 → 탭 전환(3초) → (쉬는 시간) → 느린 0.25초: 이어 붙이면 0.5초 창이 차서 내려가지만, 어느 쪽도 혼자서는 못 채운다.
    run(d, 0.25, () => HALF);
    expect(d.sample(3000)).toBe(false);
    run(d, t.settle + 0.25, () => HALF);
    expect(d.level).toBe(0);
    // 계속 느리면 그때는 내린다.
    expect(run(d, 1.5, () => HALF).length).toBeGreaterThan(0);
  });

  it('reset(): 알려진 끊김(장면 바꿈) 뒤 잠시 보지 않고 창을 비운다', () => {
    const d = new DynamicResolution(LEVELS);
    const t = d.tuning;
    run(d, 2, () => HZ60);
    run(d, 0.25, () => HALF);
    d.reset();
    run(d, t.settle + 0.25, () => HALF);
    expect(d.level).toBe(0);
  });

  it('한 번 몰린 끊김(0.25초)은 긴 창의 평균을 넘겨도 내리지 않는다', () => {
    const d = new DynamicResolution(LEVELS);
    run(d, 2, () => HZ60);
    run(d, 0.25, () => HALF);
    expect(run(d, 4, () => HZ60)).toEqual([]);
    // 몇 초 뒤 또 한 번 몰려도(서로 다른 순간의 잠깐 끊김) 마찬가지.
    run(d, 0.25, () => HALF);
    expect(run(d, 4, () => HZ60)).toEqual([]);
    expect(d.level).toBe(0);
  });

  describe('받는 중(메뉴에서 차 · 하늘을 받아 짓고 올리는 동안)', () => {
    const spiky = (_lv: number, k: number): number => (k % 10 === 3 ? 90 : HZ60);

    it('한 장씩 튀는 것으로는 내리지 않고, 다 받은 뒤에도 그 끊김을 세지 않는다', () => {
      const d = new DynamicResolution(LEVELS);
      expect(run(d, 5, spiky, 0, true)).toEqual([]);
      expect(run(d, 6, () => HZ60)).toEqual([]);
      // 받는 것이 없는데 그렇게 끊기면 내린다.
      expect(run(d, 3, spiky).length).toBeGreaterThan(0);
    });

    it('계속 느리면(20ms · 30fps) 받는 중이라도 내린다', () => {
      expect(run(new DynamicResolution(LEVELS), 2, () => 20, 0, true)[0]?.level).toBe(1);
      expect(run(new DynamicResolution(LEVELS), 2, () => HALF, 0, true)[0]?.level).toBe(2);
    });

    it('올려 보지 않고, 올려 보던 중에 받기 시작하면 판정 없이 그만둔다', () => {
      const d = lowered(3);
      const t = d.tuning;
      expect(run(d, 4 * t.probeAfter, () => HZ60, 0, true)).toEqual([]);
      const up = run(d, t.upWindow + t.settle + 0.1, () => HZ60);
      expect(up.map((c) => c.level)).toEqual([2]);
      expect(d.testing).toBe(true);
      expect(run(d, 3, spiky, 0, true)).toEqual([]);
      expect([d.level, d.testing]).toEqual([2, false]);
    });
  });

  it('60Hz에서 가끔이라도 끊기는(2%) 단계에서는 더 올려 보지 않는다(여유가 없다)', () => {
    const d = lowered(3);
    expect(run(d, 40, (_lv, k) => (k % 50 === 7 ? HALF : HZ60))).toEqual([]);
  });

  it('120Hz 화면에서 여유가 3초 넘게 이어지면(평균 13.5ms 미만) 한 단계씩 천천히 올린다', () => {
    const d = lowered(3);
    const ch = run(d, 20, () => HZ120);
    const t = d.tuning;
    expect(ch.map((c) => c.level)).toEqual([2, 1, 0]);
    expect(ch[0]!.t).toBeGreaterThanOrEqual(t.upWindow);
    for (let i = 1; i < ch.length; i++) expect(ch[i]!.t - ch[i - 1]!.t).toBeGreaterThanOrEqual(t.settle + t.upWindow - 0.02);
  });

  it('120Hz 화면에서 60fps를 넘기만 하면 그대로 둔다(120fps를 쫓지 않는다)', () => {
    const d = lowered(3);
    // 평균 14.6ms(약 68fps): 올리지도(13.5 이상) 내리지도(60fps 이상) 않는다.
    expect(run(d, 60, (_lv, k) => (k % 4 === 0 ? HZ120 : HZ60))).toEqual([]);
  });

  it('120Hz 화면에서 평균이 60fps를 훌쩍 넘으면 가끔 끊겨도(4%가 25ms) 내리지 않는다 — 내리면 여유가 보여 2~3초마다 오르내린다', () => {
    const d = new DynamicResolution(LEVELS);
    // 맨 위 단계는 평균 약 87fps에 25ms짜리가 섞이고, 그 아래는 끊김 없이 90fps다(2026-12-27, 120Hz 맥의 크롬 · 해안과 도심).
    const every = (lv: number, k: number): number => (lv === 0 && k % 25 === 3 ? 3 * HZ120 : k % 3 === 1 ? HZ60 : HZ120);
    expect(run(d, 180, every)).toEqual([]);
  });

  it('120Hz 화면이라도 평균이 60fps에 못 미치면(약 55fps, 다섯에 하나가 33ms) 내린다', () => {
    const d = new DynamicResolution(LEVELS);
    const ch = run(d, 4, (_lv, k) => (k % 5 === 3 ? HALF : k % 5 === 1 ? HZ120 : HZ60));
    expect(ch[0]?.level).toBe(1);
  });

  it('75Hz 화면은 한 번 놓치면 27ms가 된다: 평균이 60fps를 넘어도 드문드문 놓치면(열에 하나) 내린다', () => {
    const d = new DynamicResolution(LEVELS);
    const ch = run(d, 4, (_lv, k) => (k % 10 === 7 ? 2 * HZ75 : HZ75));
    expect(ch[0]?.level).toBe(1);
  });

  it('75Hz에 묶인 화면은 매끄러워도 여유가 보이는 것이 아니다: 60Hz처럼 가끔 올려 보고, 거듭 실패하면 더 늦게(몇 초마다 오르내리지 않는다)', () => {
    const d = new DynamicResolution(LEVELS);
    const ch = run(d, 180, (lv, k) => (lv === 0 && k % 10 === 7 ? 2 * HZ75 : HZ75));
    expect(ch.map((c) => c.level).slice(0, 5)).toEqual([1, 0, 1, 0, 1]);
    expect(ch[1]!.t - ch[0]!.t).toBeGreaterThanOrEqual(d.tuning.probeAfter);
    expect(ch.length).toBeLessThanOrEqual(9);
    // 버틸 수 있는 단계면 맨 위까지 돌아온다.
    const back = lowered(2);
    run(back, 60, () => HZ75);
    expect(back.level).toBe(0);
  });

  it('올렸다가 곧 내려온 단계는 여유가 보여도 바로 다시 올리지 않는다(100Hz 화면: 내리면 100fps, 올리면 50fps를 몇 초마다 오가지 않게)', () => {
    const d = new DynamicResolution(LEVELS);
    const ch = run(d, 180, (lv) => (lv === 0 ? 20 : 10));
    expect(ch.map((c) => c.level).slice(0, 5)).toEqual([1, 0, 1, 0, 1]);
    // 처음에는 여유를 보고 곧 올려 보고, 실패한 뒤에는 기다리는 시간을 늘린다.
    expect(ch[1]!.t - ch[0]!.t).toBeLessThan(5);
    expect(ch[3]!.t - ch[2]!.t).toBeGreaterThanOrEqual(2 * d.tuning.probeAfter);
    expect(ch.length).toBeLessThanOrEqual(9);
  });

  it('다른 서킷으로 가면(forget) 못 버틴 일을 잊고 다시 올려 본다', () => {
    const d = new DynamicResolution(LEVELS);
    run(d, 120, (lv) => (lv === 0 ? 20 : 10));
    expect(d.level).toBe(1);
    // 가벼운 서킷: 이제 맨 위 단계도 100fps다. 잊지 않으면 1분 넘게 흐린 채로 기다린다.
    d.forget();
    expect(run(d, 5, () => 10).map((c) => c.level)).toEqual([0]);
  });

  it('빠른 화면에서 75Hz 모니터로 옮기면 1분 안에 그 화면의 규칙을 따른다(드문드문 놓쳐도 내린다)', () => {
    const d = new DynamicResolution(LEVELS);
    run(d, 10, () => HZ120);
    expect(run(d, 60, (_lv, k) => (k % 10 === 7 ? 2 * HZ75 : HZ75)).length).toBeGreaterThan(0);
  });

  it('한참 버틴 단계는 잠깐 무거워서 내려와도 여유가 보이면 곧 돌아간다(120Hz 화면)', () => {
    const d = new DynamicResolution(LEVELS);
    let t = 0;
    const heavy = (at: number): boolean => at % 30 > 27;
    const ch = run(d, 180, () => {
      const ms = heavy(t) ? 20 : HZ120;
      t += ms / 1000;
      return ms;
    });
    // 30초마다 3초씩 무거워진다: 그때 내려왔다가 다음 무거운 때 전에 맨 위로 돌아와 있다.
    for (let k = 1; k < 6; k++) expect(ch.filter((c) => c.t < 30 * k + 26).at(-1)!.level).toBe(0);
  });

  it('60Hz에 묶인 화면: 안정되면 한 단계 올려 보고, 느려지면 곧바로 되돌린다', () => {
    const d = lowered(3);
    const t = d.tuning;
    // 3단계 이상(픽셀이 적은 쪽)만 16.7ms 안에 든다. 2단계는 내려올 때 한 번 버티지 못했으므로 기본 대기의 두 배 뒤에 올려 본다.
    const ch = run(d, 2 * t.probeAfter + 3, vsync60((lv) => lv >= 3));
    expect(ch.map((c) => c.level)).toEqual([2, 3]);
    expect(ch[0]!.t).toBeGreaterThanOrEqual(2 * t.probeAfter - 1e-6);
    // 실패는 끊긴 프레임 두 번이면 곧바로(0.3초 남짓) 되돌린다: 시험 한 번의 끊김을 짧게.
    expect(ch[1]!.t - ch[0]!.t).toBeLessThanOrEqual(t.probeSettle + 0.15);
  });

  it('올려 본 단계가 가끔만 끊겨도(4%) 버티지 못한 것으로 보고 되돌린다', () => {
    const d = lowered(3);
    const t = d.tuning;
    const ch = run(d, 2 * t.probeAfter + t.probeWatch + 1, (lv, k) => (lv >= 3 ? HZ60 : k % 25 === 3 ? HALF : HZ60));
    expect(ch.map((c) => c.level)).toEqual([2, 3]);
  });

  it('같은 단계 시험이 거듭 실패하면 다음 시험까지 기다리는 시간을 두 배씩 늘린다', () => {
    const d = lowered(3);
    const ch = run(d, 300, vsync60((lv) => lv >= 3));
    const t = d.tuning;
    const probes = ch.filter((c) => c.level === 2).map((c) => c.t);
    expect(probes.length).toBeGreaterThanOrEqual(3);
    expect(probes.length).toBeLessThanOrEqual(6);
    const gaps = probes.slice(1).map((p, i) => p - probes[i]!);
    // 상한(probeBackoffMax)에 닿기 전까지는 두 배씩, 닿은 뒤로는 상한 간격.
    for (let i = 1; i < gaps.length; i++) if (gaps[i]! < t.probeBackoffMax) expect(gaps[i]!).toBeGreaterThan(gaps[i - 1]! * 1.5);
    for (const g of gaps) expect(g).toBeLessThanOrEqual(t.probeBackoffMax + t.settle + t.shortWindow + 0.1);
    expect(d.level).toBe(3);
  });

  it('올라간 단계가 한참 버티다 장면이 무거워져 내려와도, 그 단계의 다음 시험은 늦춘다', () => {
    const d = lowered(3);
    const t = d.tuning;
    // 처음 시험(2단계)은 성공하고 8초 버티다가, 그 뒤로는 2단계가 넘친다(장면이 무거워짐).
    let now = 0;
    let heavyFrom = Infinity;
    const changes: Change[] = [];
    while (now < 120) {
      const lv = d.level;
      const ms = lv >= 3 || now < heavyFrom ? HZ60 : HALF;
      now += ms / 1000;
      if (d.sample(ms)) {
        changes.push({ t: now, level: d.level });
        if (d.level === 2 && heavyFrom === Infinity) heavyFrom = now + 8;
      }
    }
    const ups = changes.filter((c) => c.level === 2).map((c) => c.t);
    const downs = changes.filter((c) => c.level === 3).map((c) => c.t);
    expect(ups.length).toBeGreaterThanOrEqual(2);
    // 내려온 뒤 다시 올려 보기까지 기본 대기의 두 배 이상.
    expect(ups[1]! - downs[0]!).toBeGreaterThanOrEqual(2 * t.probeAfter - 0.05);
  });

  it('시험이 성공하면 그 단계에 머문다', () => {
    const d = lowered(3);
    const t = d.tuning;
    // 1단계까지는 들어간다(0단계는 넘침).
    run(d, 120, vsync60((lv) => lv >= 1));
    expect(d.level).toBe(1);
    // 1단계에 머무는 동안 내려가지 않는다(시험이 성공한 뒤 0단계 시험만 가끔 실패).
    const ch = run(d, t.probeAfter * 2, vsync60((lv) => lv >= 1), 120);
    expect(ch.every((c) => c.level <= 1)).toBe(true);
  });

  it('한 단계뿐이면 아무 일도 하지 않는다', () => {
    const d = new DynamicResolution(1);
    expect(run(d, 10, () => HALF)).toEqual([]);
    expect(d.level).toBe(0);
  });

  it('단계 수가 줄면(화면 배율이 바뀜) 지금 단계를 범위 안으로 당긴다', () => {
    const d = lowered(4);
    d.setLevels(3);
    expect(d.level).toBe(2);
    d.setLevels(6);
    expect(d.level).toBe(2);
  });

  it('맨 아래에서 더 느려도, 맨 위에서 더 빨라도 범위를 넘지 않는다', () => {
    const slow = new DynamicResolution(LEVELS);
    run(slow, 30, () => 60);
    expect(slow.level).toBe(LEVELS - 1);
    const fast = lowered(2);
    run(fast, 30, () => HZ120);
    expect(fast.level).toBe(0);
  });
});

/**
 * 「낮음」은 1배 밑으로도 내린다(quality.ts). 그 단계들은 흐리다 → 화소가 버거운 PC(내장 그래픽)에서만 값을 한다. 프레임 간격만 보고 내리면 받느라 바쁜 처음 몇 초나
 * CPU가 느린 것도 화소 탓으로 보고 흐려진다: CPU를 4배 늦춘 맥은 1배로 60fps를 지키면서 레이스 내내 0.5 ~ 0.75배에 머물렀다(2026-12-29).
 * 한 장의 값도 처음 몇 초는 믿을 수 없다(처음 그리는 것을 올리느라 길다) → 4초를 기다렸다가 또렷 → 흐림 → 또렷, 세 번 잰다.
 */
describe('흐린 단계 — 한 장의 값을 재 보고, 화소가 버거운 PC일 때만 내려간다', () => {
  /** 60Hz PC. 한 프레임에 드는 것(ms): draw 그리기 명령 · other 그 밖의 JS · fixed 화소와 상관없는 GPU 일 · pixels 1배에서 화소에 드는 GPU 일. */
  interface Pc {
    draw: number;
    other: number;
    fixed: number;
    pixels: number;
  }
  const RATIO = [1, 0.875, 0.75, 0.625, 0.5];
  const LAPTOP: Pc = { draw: 6, other: 4, fixed: 14, pixels: 21 };
  const gpu = (pc: Pc, level: number): number => pc.fixed + pc.pixels * RATIO[level]! ** 2;
  const low = (): DynamicResolution => {
    const d = new DynamicResolution(1);
    d.setLevels(RATIO.length, 1);
    return d;
  };
  /** seconds초를 달린다(upload = 그때 처음 그리는 것을 올리느라 더 드는 ms). 재 달라고 하면 GPU를 기다려 잰 값을 넣어 준다(첫 장에는 앞 프레임이 밀려 있다). */
  function drive(d: DynamicResolution, pc: Pc, seconds: number, upload = (_t: number) => 0): { changes: Change[]; asked: number; blurred: number } {
    const changes: Change[] = [];
    let t = 0, asked = 0, blurred = 0, was = false;
    while (t < seconds) {
      const draw = pc.draw + upload(t), work = draw + pc.other, shown = gpu(pc, d.level);
      const ms = Math.max(HZ60, d.asking ? work + shown : Math.max(work, shown));
      t += ms / 1000;
      if (d.level > 0) blurred += ms / 1000;
      if (d.sample(ms)) changes.push({ t, level: d.level });
      if (d.asking) {
        d.cost(draw + gpu(pc, d.level) + (was ? 0 : shown));
        asked++;
      }
      was = d.asking;
    }
    return { changes, asked, blurred };
  }

  it('내장 그래픽 노트북(1배에서 29fps)은 세 번 재 보고 7초 안에 흐린 단계로 내려가 머물고, 한 번 밝혀지면 다시 재지 않는다', () => {
    const d = low();
    const first = drive(d, LAPTOP, 60);
    expect(first.changes[0]!.t).toBeGreaterThan(d.tuning.costAfter);
    expect(first.changes.map((c) => c.level).slice(0, 3)).toEqual([4, 0, 2]);
    expect(first.changes[2]!.t).toBeLessThan(7);
    expect(first.changes.slice(2).every((c) => c.level > 0)).toBe(true);
    expect(d.level).toBeGreaterThanOrEqual(3);
    expect(first.asked).toBeLessThan(25);
    d.forget();
    const next = drive(d, LAPTOP, 200);
    expect(next.asked).toBe(0);
    expect(next.changes.every((c) => c.level > 0)).toBe(true);
  });

  it('조금 모자란 PC(1배에서 55fps)도 흐린 단계로 60fps를 지킨다', () => {
    const d = low();
    drive(d, { draw: 6, other: 4, fixed: 7, pixels: 11.2 }, 10);
    expect(d.level).toBe(2);
  });

  it('처음 몇 초가 끊긴 것뿐이면(받고 짓고 올리느라) 내려가 머물지 않는다', () => {
    const pc: Pc = { draw: 7, other: 5, fixed: 2, pixels: 3 };
    expect(drive(low(), pc, 60, (t) => (t < 4 ? 60 + 40 * Math.sin(t * 9) : 0)).changes).toEqual([]);
    // 4초가 지나도 덜 끝났으면 재 보기는 한다: 갈수록 가벼워져 흐린 덕처럼 보여도, 또렷한 단계에서 다시 재면 드러난다.
    for (const every of [3, 4, 5, 7]) {
      const d = low();
      const ran = drive(d, pc, 60, (t) => Math.max(0, 45 - every * t));
      expect(d.level).toBe(0);
      expect(ran.blurred).toBeLessThan(2);
    }
  });

  it('잰 값이 장마다 들쭉날쭉해도(±15%) 두 PC를 가른다: 느린 CPU는 1배에 머물고, 내장 그래픽은 내려간다', () => {
    // CPU를 6배 늦춘 맥에서 잰 것(2026-12-29): 1배 18 ~ 20ms, 0.75배 17 ~ 19ms
    const slowCpu: Pc = { draw: 12, other: 9, fixed: 5, pixels: 4 };
    const noisy = (seed: number) => (t: number): number => 3 * (1 + Math.sin(t * 71 + seed * 5) * Math.cos(t * 23 + seed));
    for (let seed = 0; seed < 40; seed++) {
      const cpu = low(), laptop = low();
      drive(cpu, slowCpu, 40, noisy(seed));
      drive(laptop, LAPTOP, 40, noisy(seed));
      expect([seed, cpu.level, laptop.level >= 3]).toEqual([seed, 0, true]);
    }
  });

  it('받는 중(메뉴)에는 재지도 내려가지도 않는다', () => {
    const d = low();
    for (let k = 0; k < 600; k++) {
      expect(d.sample(40, true)).toBe(false);
      expect(d.asking).toBe(false);
    }
  });

  it('CPU가 버거운 PC(47fps, 한 장은 금방 그린다)는 내려가지 않는다. 묻는 것도 갈수록 뜸하게', () => {
    const ran = drive(low(), { draw: 9, other: 12, fixed: 2, pixels: 2 }, 300);
    expect(ran.changes).toEqual([]);
    expect(ran.asked).toBeLessThan(50);
  });

  it('그리기 명령부터 버거운 PC는 한 번 내려가 보고 빨라지지 않으면 곧 돌아온다(두 번까지 1초쯤씩)', () => {
    const d = low();
    const ran = drive(d, { draw: 16, other: 14, fixed: 2, pixels: 3 }, 60);
    expect(d.level).toBe(0);
    expect(ran.changes.map((c) => c.level).slice(0, 2)).toEqual([4, 0]);
    expect(ran.blurred).toBeLessThan(3);
    expect(ran.changes.length).toBeLessThanOrEqual(6);
  });

  it('재는 사이에 장면이 바뀌면(reset · forget) 그 값은 버리고 또렷한 단계부터 다시 본다', () => {
    const d = low();
    while (d.level === 0) drive(d, LAPTOP, 0.01);
    d.forget();
    const again = drive(d, LAPTOP, 20);
    expect(again.changes.map((c) => c.level).slice(0, 4)).toEqual([0, 4, 0, 2]);
    expect(d.level).toBeGreaterThanOrEqual(3);
    // 묻던 중에 바뀌어도 멈추지 않는다
    const e = low();
    while (!e.asking) drive(e, LAPTOP, 0.01);
    e.reset();
    expect(e.asking).toBe(false);
    drive(e, LAPTOP, 20);
    expect(e.level).toBeGreaterThanOrEqual(3);
  });

  it('흐린 단계가 아닌 데까지는 묻지 않고 내린다', () => {
    const d = new DynamicResolution(1);
    d.setLevels(5, 3);
    let asked = false;
    while (d.level < 2 && !asked) {
      d.sample(25);
      asked = d.asking;
    }
    expect([d.level, asked]).toEqual([2, false]);
    // 흐린 단계가 없는 표(높음 · 중간)는 재 달라고 하지 않는다
    const high = new DynamicResolution(LEVELS);
    for (let k = 0; k < 5000; k++) {
      high.sample(25);
      asked ||= high.asking;
    }
    expect([high.level, asked]).toEqual([LEVELS - 1, false]);
  });
});
