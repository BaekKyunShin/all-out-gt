import { describe, expect, it } from 'vitest';
import { ServerTime } from './serverTime';

/** 서버 시각 맞추기. 내 시계(local)와 방의 시계(server)를 손으로 민다. */

const T0 = 1_800_000_000_000;

function bench() {
  let local = 5000, server = T0;
  const time = new ServerTime(() => local);
  const pass = (ms: number): void => { local += ms; server += ms; };
  return {
    time,
    pass,
    /** 한 번 묻고 답을 받는다: 가는 데 there, 오는 데 back(ms). */
    ask(there: number, back = there): void {
      const c = local;
      pass(there);
      const s = server;
      pass(back);
      time.take(c, s);
    },
    /** 내 시계만 서 있는다(잠든 노트북). */
    sleep(ms: number): void { server += ms; },
    /** 진짜 서버 시각과의 차이(+면 앞섬). */
    get off() { return time.now() - server; },
    get server() { return server; },
  };
}

/** GO가 지난 판을 달리는 중. */
function racing() {
  const b = bench();
  b.ask(10);
  b.time.goAt = b.server + 100;
  b.pass(200);
  expect(b.off).toBe(0);
  return b;
}

describe('서버 시각', () => {
  it('아직 모르면 -Infinity다(어떤 출발 신호도 지나지 않은 때)', () => {
    const { time } = bench();
    expect(time.now()).toBe(-Infinity);
    time.goAt = T0;
    expect(time.now()).toBe(-Infinity);
  });

  it('왕복의 한가운데를 방이 답한 때로 보고, 그 뒤로는 내 시계로 흐른다', () => {
    const b = bench();
    b.ask(30);
    expect(b.off).toBe(0);
    b.pass(12_345.5);
    expect(b.off).toBe(0);
  });

  it('한쪽만 느린 길: 왕복이 긴 표본은 짧은 표본을 이기지 못한다', () => {
    const b = bench();
    b.ask(10, 390);
    expect(b.off).toBe(-190); // 하나뿐이면 그것이라도 쓴다
    b.ask(20);
    expect(b.off).toBe(0);
    b.ask(10, 390);
    b.ask(500, 5);
    expect(b.off).toBe(0);
  });

  it('묵은 표본은 갈수록 덜 믿는다(두 시계는 1초에 0.1ms까지 벌어진다)', () => {
    const b = bench();
    b.ask(5);
    b.sleep(8); // 그사이 벌어진 만큼
    b.pass(60_000);
    b.ask(30); // 1분 묵은 것은 5 + 6 = 11ms까지 틀린다 — 아직 이쪽(30ms)보다 낫다
    expect(b.off).toBe(-8);
    b.pass(200_000);
    b.ask(30);
    expect(b.off).toBe(0);
  });

  it('왕복이 같으면 새 표본을 쓴다', () => {
    const b = bench();
    b.ask(20);
    b.sleep(8);
    b.ask(20);
    expect(b.off).toBe(0);
  });

  it('표본 하나가 크게 튀어도 그대로다', () => {
    const b = racing();
    b.ask(3, 4000);
    b.pass(10_000);
    expect(b.off).toBe(0);
  });

  it('깨진 표본은 버린다', () => {
    const b = racing();
    b.time.take(Number.NaN, T0);
    b.time.take(5000, Number.NaN);
    b.time.take(5000, Infinity);
    b.time.take(1e12, T0); // 아직 오지 않은 때에 물었다는 답
    expect(b.off).toBe(0);
    b.pass(5000);
    expect(b.off).toBe(0);
  });

  it('내 시계가 옮겨가면(잠든 동안 서 있던 시계) 옛 표본을 버리고 다음 표본에서 바로 맞춘다 — 달리는 중에도', () => {
    const b = racing();
    b.sleep(60_000);
    expect(b.off).toBe(-60_000);
    b.ask(150); // 옛 표본보다 왕복이 길어도 새것이 맞다
    expect(b.off).toBe(0);
    b.pass(1000);
    expect(b.off).toBe(0);
  });
});

describe('바뀐 값을 따라가기', () => {
  it('출발 신호 전에는 바로 바꾼다', () => {
    const b = bench();
    b.ask(10, 210);
    b.time.goAt = b.server + 7000;
    expect(b.off).toBe(-100);
    b.ask(10);
    expect(b.off).toBe(0);
  });

  it('달리는 동안에는 초당 5ms까지만 따라간다(얼마나 자주 읽는지와 상관없이)', () => {
    for (const reads of [1, 60]) {
      const b = bench();
      b.ask(10, 90);
      b.time.goAt = b.server;
      b.pass(1000);
      expect(b.off).toBe(-40);
      b.ask(10);
      expect(b.off).toBeCloseTo(-40, 6); // 답이 온 순간에 뛰지 않는다
      for (let k = 0; k < reads; k++) { b.pass(2000 / reads); void b.off; }
      expect(b.off).toBeCloseTo(-30, 1);
      b.pass(60_000);
      expect(b.off).toBeCloseTo(0, 1); // 닿으면 멈춘다
    }
  });

  it('한참 읽지 않다가 표본이 와도 그동안의 몫을 한꺼번에 쓰지 않는다', () => {
    const b = bench();
    b.ask(10, 90);
    b.time.goAt = b.server;
    void b.off;
    b.pass(20_000);
    b.ask(10);
    expect(b.off).toBeCloseTo(-40, 6);
  });

  it('판이 끝나면(goAt 없음) 다시 바로 맞춘다', () => {
    const b = bench();
    b.ask(10, 90);
    b.time.goAt = b.server;
    b.pass(100);
    void b.off;
    b.ask(10);
    b.time.goAt = null;
    expect(b.off).toBe(0);
  });

  it('거꾸로 가지 않는다: 앞서 있었으면 진짜 시각이 따라올 때까지 서 있는다', () => {
    const b = bench();
    b.ask(210, 10);
    const ahead = b.time.now();
    expect(ahead - b.server).toBe(100);
    b.ask(10);
    expect(b.time.now()).toBe(ahead);
    b.pass(50);
    expect(b.time.now()).toBe(ahead);
    b.pass(50);
    expect(b.off).toBe(0);
  });

  it('달리는 동안 앞선 값을 줄일 때도 늘 앞으로 간다', () => {
    const b = bench();
    b.ask(90, 10);
    b.time.goAt = b.server;
    b.pass(100);
    b.ask(10);
    let last = b.time.now();
    for (let k = 0; k < 600; k++) {
      b.pass(1000 / 60);
      const now = b.time.now();
      expect(now - last).toBeGreaterThan(16);
      last = now;
    }
    expect(b.off).toBeCloseTo(0, 0);
  });
});
