import { describe, expect, it } from 'vitest';
import { FirstReveal, REVEAL } from './firstReveal';

const DT = 1 / 60;

/** 준비를 다 알리고 연출이 시작되는 프레임까지 돌린다. 시작한 프레임의 veil을 돌려준다. */
function runToStart(r: FirstReveal, dt = DT): number {
  for (let i = 0; i < 10_000; i++) {
    const f = r.update(dt);
    if (f.began) return f.veil;
  }
  throw new Error('시작하지 않았다');
}

describe('첫 화면 열기(장면이 준비될 때까지 가렸다가 서서히 밝힌다)', () => {
  it('기다리는 것(차·하늘)이 다 준비되기 전에는 장면을 완전히 가린다', () => {
    const r = new FirstReveal(['car', 'sky']);
    for (let t = 0; t < 3; t += DT) expect(r.update(DT).veil).toBe(1);
    r.mark('car');
    for (let t = 0; t < 1; t += DT) expect(r.update(DT).veil).toBe(1);
    expect(r.done).toBe(false);
  });

  it('준비됐던 것이 밝히기 전에 다시 준비 전이 되면(초대 링크로 온 방이 트랙을 바꿈) 다시 기다린다. 기다리지 않던 것은 상관없다', () => {
    const r = new FirstReveal(['car', 'scene']);
    r.mark('scene');
    r.mark('scene', false);
    r.mark('other', false);
    r.mark('car');
    for (let t = 0; t < 3; t += DT) expect(r.update(DT)).toEqual({ veil: 1, began: false });
    r.mark('scene');
    expect(runToStart(r)).toBe(1);
    // 밝히기 시작한 뒤에는 되돌아가지 않는다.
    r.mark('scene', false);
    for (let t = 0; t < REVEAL.fade + 0.2; t += DT) r.update(DT);
    expect(r.done).toBe(true);
  });

  it('다 준비되면 잠깐 자리 잡을 시간(여러 프레임)을 두고 밝히기 시작한다: 시작 프레임에 began', () => {
    const r = new FirstReveal(['car', 'sky']);
    for (let t = 0; t < 2; t += DT) r.update(DT);
    r.mark('car');
    r.mark('sky');
    let frames = 0;
    let began = false;
    while (!began) {
      const f = r.update(DT);
      frames++;
      began = f.began;
      if (!began) expect(f.veil).toBe(1);
    }
    expect(frames).toBeGreaterThanOrEqual(REVEAL.settleFrames);
    expect(frames * DT).toBeGreaterThanOrEqual(REVEAL.settle - 1e-9);
    expect(frames * DT).toBeLessThan(REVEAL.settle + 0.1);
    // 시작했다는 알림은 한 번뿐이다.
    expect(r.update(DT).began).toBe(false);
  });

  it('한 프레임이 길어도(모델을 끼운 프레임의 멈칫) 자리 잡기 프레임 수는 지킨다', () => {
    const r = new FirstReveal(['car']);
    for (let t = 0; t < 2; t += DT) r.update(DT);
    r.mark('car');
    expect(r.update(0.5).began).toBe(false);
    let frames = 1;
    while (!r.update(DT).began) frames++;
    expect(frames + 1).toBeGreaterThanOrEqual(REVEAL.settleFrames);
  });

  it('준비가 아주 빨라도 로고가 먼저 자리 잡을 시간(minHold)까지는 가린다', () => {
    const r = new FirstReveal(['car', 'sky']);
    r.mark('car');
    r.mark('sky');
    let t = 0;
    while (!r.update(DT).began) t += DT;
    expect(t).toBeGreaterThanOrEqual(REVEAL.minHold - 1e-9);
  });

  it('밝히기: fade초 동안 1에서 0으로 끊김 없이 줄고, 처음과 끝은 살며시', () => {
    const r = new FirstReveal(['car']);
    r.mark('car');
    let prev = runToStart(r);
    expect(prev).toBeGreaterThan(0.99);
    let t = 0;
    let firstStep = -1;
    let lastStep = 0;
    while (!r.done) {
      const v = r.update(DT).veil;
      t += DT;
      expect(v).toBeLessThanOrEqual(prev);
      expect(prev - v).toBeLessThan(0.03);
      if (firstStep < 0) firstStep = prev - v;
      if (v > 0) lastStep = prev - v;
      prev = v;
    }
    expect(prev).toBe(0);
    expect(t).toBeGreaterThan(REVEAL.fade - 2 * DT);
    expect(t).toBeLessThan(REVEAL.fade + 2 * DT);
    expect(firstStep).toBeLessThan(0.005);
    expect(lastStep).toBeLessThan(0.005);
  });

  it('밝히는 중 프레임이 길어도 연출을 건너뛰지 않는다(한 프레임에 maxStep초 넘게 세지 않는다)', () => {
    const r = new FirstReveal(['car']);
    r.mark('car');
    runToStart(r);
    const before = r.update(DT).veil;
    const after = r.update(0.1).veil;
    const again = new FirstReveal(['car']);
    again.mark('car');
    runToStart(again);
    again.update(DT);
    expect(after).toBeCloseTo(again.update(REVEAL.maxStep).veil, 9);
    expect(before - after).toBeLessThan(0.05);
  });

  it('끝나면 done이고 그 뒤로는 늘 0이다', () => {
    const r = new FirstReveal(['car']);
    r.mark('car');
    runToStart(r);
    for (let t = 0; t < REVEAL.fade + 1; t += DT) r.update(DT);
    expect(r.done).toBe(true);
    const f = r.update(DT);
    expect(f.veil).toBe(0);
    expect(f.began).toBe(false);
  });

  it('너무 오래 걸리면(느린 망) timeout초에 그냥 연다', () => {
    const r = new FirstReveal(['car', 'sky']);
    r.mark('sky');
    let t = 0;
    while (!r.update(DT).began) {
      t += DT;
      expect(t).toBeLessThan(REVEAL.timeout + REVEAL.settle + 0.2);
    }
    expect(t).toBeGreaterThanOrEqual(REVEAL.timeout - 1e-9);
  });

  it('같은 것을 두 번 알리거나 기다리지 않는 것을 알려도 문제없다', () => {
    const r = new FirstReveal(['car']);
    r.mark('sky');
    r.mark('car');
    r.mark('car');
    expect(runToStart(r)).toBe(1);
  });

  it('hurry: 기다리던 중이라도(메뉴를 떠나 레이스를 시작) 다음 프레임에 곧바로 밝히기 시작한다', () => {
    const r = new FirstReveal(['car', 'sky']);
    r.update(DT);
    r.hurry();
    expect(r.update(DT).began).toBe(true);
    expect(r.update(DT).veil).toBeLessThan(1);
    // 이미 밝히는 중이거나 끝났으면 아무 일 없다.
    r.hurry();
    expect(r.update(DT).began).toBe(false);
  });

  it('pending: 준비를 기다리는 동안만 참(그동안 장면은 완전히 가려져 있다), 자리 잡기·밝히기에 들어가면 거짓', () => {
    const r = new FirstReveal(['car']);
    expect(r.pending).toBe(true);
    for (let t = 0; t < 2; t += DT) r.update(DT);
    expect(r.pending).toBe(true);
    r.mark('car');
    r.update(DT);
    expect(r.pending).toBe(false);
    expect(r.covered, '자리 잡는 동안에도 아직 가려져 있다').toBe(true);
    while (!r.update(0.1).began);
    expect(r.covered).toBe(false);
    const hurried = new FirstReveal(['car']);
    hurried.hurry();
    expect(hurried.pending).toBe(false);
  });

  it('기다릴 것이 없으면 minHold 뒤 곧바로 연다', () => {
    const r = new FirstReveal([]);
    let t = 0;
    while (!r.update(DT).began) t += DT;
    expect(t).toBeLessThan(REVEAL.minHold + REVEAL.settle + 0.1);
  });
});
