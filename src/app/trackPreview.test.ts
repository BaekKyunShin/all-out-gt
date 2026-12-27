import { describe, expect, it } from 'vitest';
import { CURTAIN, TrackPreview } from './trackPreview';

const DT = 1 / 60;

/** 프레임을 돌리며 바꾸라는 트랙(swap)과 가림막 세기를 모은다. current: 바꾸면 그 트랙이 지금 트랙이 된다. */
function run(p: TrackPreview, seconds: number, state: { current: string; swaps: string[]; opacity: number[] }): void {
  for (let t = 0; t < seconds; t += DT) {
    const f = p.update(DT);
    if (f.swap !== undefined) {
      // 바꾸는 순간에는 가림막이 다 덮여 있어야 한다.
      expect(f.opacity).toBe(1);
      state.swaps.push(f.swap);
      state.current = f.swap;
    }
    state.opacity.push(f.opacity);
  }
}

describe('TrackPreview — 레이스 설정의 트랙 미리보기', () => {
  it('빠르게 넘기면 마지막으로 고른 트랙으로 한 번만 바꾼다', () => {
    const p = new TrackPreview(0.15);
    const s = { current: 'a', swaps: [] as string[], opacity: [] as number[] };
    p.push('b', s.current);
    run(p, 0.05, s);
    p.push('c', s.current);
    run(p, 0.05, s);
    p.push('b', s.current);
    run(p, 2, s);
    expect(s.swaps).toEqual(['b']);
    expect(s.current).toBe('b');
  });

  it('고른 뒤 잠깐(delay) 기다렸다가 가림막을 덮고, 다 덮인 뒤에 바꾸고, 걷어 낸다', () => {
    const p = new TrackPreview(0.15);
    const s = { current: 'a', swaps: [] as string[], opacity: [] as number[] };
    p.push('b', s.current);
    run(p, 0.14, s);
    expect(Math.max(...s.opacity)).toBe(0);
    run(p, CURTAIN.cover + 0.05, s);
    expect(s.swaps).toEqual(['b']);
    run(p, CURTAIN.reveal + 0.05, s);
    expect(s.opacity.at(-1)).toBe(0);
    expect(p.busy).toBe(false);
  });

  it('waiting: 고른 때부터 새 트랙의 첫 화면이 매끄러워질 때까지. 걷는 동안은 이미 그 트랙이다', () => {
    const p = new TrackPreview(0.15);
    expect(p.waiting).toBe(false);
    p.push('b', 'a');
    expect(p.waiting).toBe(true);
    while (p.update(DT).swap === undefined) expect(p.waiting).toBe(true);
    p.update(0.3);
    expect(p.waiting, '새 장면을 올리느라 멈칫하는 동안').toBe(true);
    while (p.update(DT).opacity === 1);
    expect([p.waiting, p.busy]).toEqual([false, true]);
  });

  it('aim: 고르기가 멈춰 덮기 시작한 때부터 바꿀 때까지 그 트랙이다. 넘기는 동안이나 마음을 바꾸면 없다', () => {
    const p = new TrackPreview(0.15);
    p.push('b', 'a');
    p.update(0.1);
    p.push('c', 'a');
    p.update(0.1);
    expect(p.aim, '아직 넘기는 중').toBeUndefined();
    expect(p.update(0.06).opacity).toBeGreaterThan(0);
    expect(p.aim).toBe('c');
    let frames = 0;
    for (; p.update(DT).swap === undefined; frames++) expect(p.aim).toBe('c');
    expect(frames).toBeGreaterThan(2);
    expect(p.aim, '바꿨다').toBeUndefined();
    p.coverNow('b');
    expect(p.aim).toBe('b');
    p.push('c', 'c');
    expect(p.aim, '되돌렸다').toBeUndefined();
  });

  it('바꾸기 전에 지금 트랙으로 되돌리면 바꾸지 않고 가림막을 걷는다', () => {
    const p = new TrackPreview(0.15);
    const s = { current: 'a', swaps: [] as string[], opacity: [] as number[] };
    p.push('b', s.current);
    run(p, 0.2, s);
    expect(s.opacity.at(-1)).toBeGreaterThan(0);
    p.push('a', s.current);
    run(p, 1, s);
    expect(s.swaps).toEqual([]);
    expect(s.opacity.at(-1)).toBe(0);
  });

  it('바꾼 뒤 긴 프레임(새 장면 올리기로 멈칫)이 이어지는 동안은 다 덮고 있다가, 매끄러운 프레임이 돌아오면 걷는다', () => {
    const p = new TrackPreview(0.15);
    p.push('b', 'a');
    let f = p.update(DT);
    while (f.swap === undefined) f = p.update(DT);
    for (const dt of [0.3, 0.12, 0.25]) expect(p.update(dt).opacity).toBe(1);
    // 매끄러운 프레임 몇 개 뒤부터 걷히기 시작하고, 긴 프레임이 다시 와도 한 번에 걷히지 않는다.
    const smooth = [DT, DT, DT, DT].map(() => p.update(DT).opacity);
    expect(smooth.at(-1)).toBeLessThan(1);
    expect(p.update(0.3).opacity).toBeGreaterThan(0.6);
  });

  it('멈칫이 끝나지 않아도 오래(1초 넘게) 덮어 두지는 않는다', () => {
    const p = new TrackPreview(0.15);
    p.push('b', 'a');
    let f = p.update(DT);
    while (f.swap === undefined) f = p.update(DT);
    let last = 1;
    for (let k = 0; k < 20; k++) last = p.update(0.1).opacity;
    expect(last).toBe(0);
  });

  it('cancel: 기다리던 것을 버리고 가림막을 바로 걷는다(레이스 시작·메뉴 떠남)', () => {
    const p = new TrackPreview(0.15);
    p.push('b', 'a');
    p.update(0.2);
    p.cancel();
    const f = p.update(DT);
    expect(f.swap).toBeUndefined();
    expect(f.opacity).toBe(0);
    expect(p.busy).toBe(false);
  });

  it('coverNow: 가림막을 곧바로 다 덮고, 덮인 화면을 한 번 그린 다음 프레임에 바꾼다(고르자마자 출발할 때)', () => {
    const p = new TrackPreview(0.15);
    p.coverNow('b');
    expect(p.update(DT)).toEqual({ opacity: 1 });
    expect(p.update(DT)).toEqual({ opacity: 1, swap: 'b' });
    expect(p.update(0.3).opacity).toBe(1);
  });

  it('다 덮인 프레임을 한 번 그린 뒤에야 바꾼다(멈추는 동안 덜 덮인 화면이 남지 않게)', () => {
    const p = new TrackPreview(0.15);
    p.push('b', 'a');
    const seen: { opacity: number; swap?: string }[] = [];
    for (let k = 0; k < 60; k++) seen.push(p.update(DT));
    const at = seen.findIndex((f) => f.swap !== undefined);
    expect(at).toBeGreaterThan(0);
    expect(seen[at - 1]!.opacity).toBe(1);
    expect(seen[at - 1]!.swap).toBeUndefined();
  });

  it('받는 중인 그림이 있으면 매끄러워도 덮어 두고, 다 받은 뒤 매끄러운 프레임이 이어지면 걷는다(그림을 올리느라 또 멈칫한다)', () => {
    const p = new TrackPreview(0);
    p.push('b', 'a');
    while (p.update(DT).swap === undefined);
    for (let k = 0; k < 20; k++) expect(p.update(DT, true, false).opacity, `받는 중 ${k}`).toBe(1);
    // 다 받고 올리는 긴 프레임. 매끄러운 프레임을 처음부터 다시 센다.
    expect(p.update(DT, true, true).opacity).toBe(1);
    expect(p.update(0.12, true, true).opacity).toBe(1);
    expect(p.update(DT, true, true).opacity).toBe(1);
    const smooth = [DT, DT, DT].map(() => p.update(DT, true, true).opacity);
    expect(smooth.at(-1)).toBeLessThan(1);
  });

  it('받는 것이 끝나지 않아도 1초 남짓이면 걷는다', () => {
    const p = new TrackPreview(0);
    p.push('b', 'a');
    while (p.update(DT).swap === undefined);
    let t = 0;
    while (p.update(DT, true, false).opacity === 1 && t < 5) t += DT;
    expect(t).toBeGreaterThan(0.8);
    expect(t).toBeLessThan(1.2);
  });

  it('새 장면이 다 설 때까지(ready) 덮어 두고, 선 뒤에 매끄러운 프레임을 기다려 걷는다', () => {
    const p = new TrackPreview(0.15);
    p.push('b', 'a');
    while (p.update(DT).swap === undefined);
    for (let k = 0; k < 600; k++) expect(p.update(DT, false).opacity).toBe(1);
    expect([p.loading, p.waiting, p.busy]).toEqual([true, true, true]);
    expect(p.update(0.3, true).opacity, '붙은 장면을 GPU에 올리느라 멈칫하는 동안').toBe(1);
    expect([p.loading, p.waiting]).toEqual([false, true]);
    let f = p.update(DT);
    for (let k = 0; k < 60; k++) f = p.update(DT);
    expect([f.opacity, p.busy]).toEqual([0, false]);
  });

  it('덮어 두는 사이 다른 트랙을 고르면 그 트랙으로 바꾼다(앞 트랙의 장면은 기다리지 않는다)', () => {
    const p = new TrackPreview(0.15);
    p.push('b', 'a');
    while (p.update(DT, false).swap === undefined);
    for (let k = 0; k < 30; k++) p.update(DT, false);
    p.push('c', 'b');
    const swaps: string[] = [];
    for (let k = 0; k < 60; k++) {
      const f = p.update(DT, false);
      expect(f.opacity).toBe(1);
      if (f.swap) swaps.push(f.swap);
    }
    expect(swaps).toEqual(['c']);
  });

  it('coverLoading: 지금 트랙의 장면이 아직이면 덮고 기다린다(고르자마자 출발할 때). 바꾸라고 하지 않는다', () => {
    const p = new TrackPreview(0.15);
    p.coverLoading();
    for (let k = 0; k < 30; k++) expect(p.update(DT, false)).toEqual({ opacity: 1 });
    let f = p.update(DT, true);
    for (let k = 0; k < 60; k++) f = p.update(DT, true);
    expect(f).toEqual({ opacity: 0 });
  });

  it('land: 더 기다리지 않는다(친구 방의 판은 시계가 가고 있다). 매끄러운 프레임이 오면 걷는다', () => {
    const p = new TrackPreview(0.15);
    p.coverLoading();
    p.update(DT, false);
    p.land();
    let f = p.update(DT, false);
    for (let k = 0; k < 60; k++) f = p.update(DT, false);
    expect(f.opacity).toBe(0);
    expect(p.busy).toBe(false);
  });

  it('drop: 기다리던 트랙만 버리고 가림막은 부드럽게 걷는다(메뉴를 떠나도 한 번에 사라지지 않게)', () => {
    const p = new TrackPreview(0.15);
    p.coverNow('b');
    p.update(DT);
    let f = p.update(DT);
    expect(f.swap).toBe('b');
    p.drop();
    for (let k = 0; k < 3; k++) f = p.update(DT);
    expect(f.opacity).toBeGreaterThan(0.8);
    for (let k = 0; k < 60; k++) f = p.update(DT);
    expect(f.opacity).toBe(0);
    expect(f.swap).toBeUndefined();
    // 기다리던 것이 있어도 버린다.
    p.push('c', 'b');
    p.drop();
    for (let k = 0; k < 60; k++) expect(p.update(DT).swap).toBeUndefined();
  });
});
