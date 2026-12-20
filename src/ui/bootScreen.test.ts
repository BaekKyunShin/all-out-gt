import { describe, expect, it } from 'vitest';
import { ART_WAIT_MS, afterFirstPaint, artReady, supportsWebGL2, type PaintClock } from './bootScreen';

/** 시계 흉내: rAF·setTimeout을 부른 순서대로 쌓아 두고, 시험이 하나씩 돌린다. */
function fakeClock(): PaintClock & { frame(): void; elapse(ms: number): void; pending(): number } {
  let now = 0;
  let frames: (() => void)[] = [];
  let timers: { at: number; cb: () => void }[] = [];
  const runDue = (): void => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > now) return;
      timers.shift();
      t.cb();
    }
  };
  return {
    raf: (cb) => frames.push(cb),
    timeout: (cb, ms) => timers.push({ at: now + ms, cb }),
    frame() {
      const due = frames;
      frames = [];
      for (const cb of due) cb();
      runDue();
    },
    elapse(ms) {
      now += ms;
      runDue();
    },
    pending: () => frames.length + timers.length,
  };
}

describe('afterFirstPaint — 무거운 시작을 첫 그림(로딩 화면) 뒤로 미루기', () => {
  it('곧바로 부르지 않고, 다음 프레임이 그려진 뒤(그 프레임의 rAF 다음 작업)에 한 번 부른다', () => {
    const clock = fakeClock();
    let calls = 0;
    afterFirstPaint(() => calls++, { clock, fallbackMs: 100 });
    expect(calls).toBe(0);
    clock.frame();
    expect(calls).toBe(1);
    // 늦게 오는 대비책(타이머)은 다시 부르지 않는다.
    clock.elapse(1000);
    clock.frame();
    expect(calls).toBe(1);
  });

  it('rAF가 돌지 않으면(숨은 탭·캡처 스크립트가 rAF를 쥔 페이지) 대비 시간 뒤에 한 번 부른다', () => {
    const clock = fakeClock();
    let calls = 0;
    afterFirstPaint(() => calls++, { clock, fallbackMs: 100 });
    clock.elapse(99);
    expect(calls).toBe(0);
    clock.elapse(1);
    expect(calls).toBe(1);
    // 뒤늦게 rAF가 돌아도 다시 부르지 않는다.
    clock.frame();
    expect(calls).toBe(1);
  });
});

describe('afterFirstPaint 문(gate) — 무거운 시작 전에 사진을 기다리기', () => {
  /** 마이크로태스크를 모두 돌린다(약속이 풀린 뒤의 then). */
  const settle = (): Promise<void> => new Promise((r) => setImmediate(r));
  /** 시험이 직접 푸는 약속. */
  function deferred(): { promise: Promise<void>; resolve(): void; reject(): void } {
    let resolve!: () => void;
    let reject!: () => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = () => rej(new Error('못 받음'));
    });
    return { promise, resolve, reject };
  }

  it('문이 열리기 전에는 그림이 그려져도·대비 시간이 지나도 부르지 않고, 열린 뒤 다음 그림 뒤에 한 번 부른다(사진이 먼저 그려진다)', async () => {
    const clock = fakeClock();
    const gate = deferred();
    let calls = 0;
    afterFirstPaint(() => calls++, { clock, fallbackMs: 100, gate: gate.promise });
    clock.frame();
    clock.elapse(1000);
    clock.frame();
    expect(calls).toBe(0);
    gate.resolve();
    await settle();
    expect(calls).toBe(0);
    clock.frame();
    expect(calls).toBe(1);
    clock.elapse(1000);
    clock.frame();
    expect(calls).toBe(1);
  });

  it('문이 거절돼도(사진을 못 받음) 시작한다 — rAF가 돌지 않으면 대비 시간 뒤에', async () => {
    const clock = fakeClock();
    const gate = deferred();
    let calls = 0;
    afterFirstPaint(() => calls++, { clock, fallbackMs: 100, gate: gate.promise });
    gate.reject();
    await settle();
    clock.elapse(100);
    expect(calls).toBe(1);
  });
});

describe('artReady — 사진을 그릴 준비(decode)를 길어야 정한 시간만 기다린다', () => {
  const settle = (): Promise<void> => new Promise((r) => setImmediate(r));
  /** 끝날 때를 시험이 정하는 decode. */
  function fakeImg(): { img: { decode(): Promise<void> }; done(): void; fail(): void } {
    let done!: () => void;
    let fail!: () => void;
    const p = new Promise<void>((res, rej) => {
      done = res;
      fail = () => rej(new Error('decode 실패'));
    });
    return { img: { decode: () => p }, done, fail };
  }
  /** 약속이 풀렸는가(마이크로태스크를 돌린 뒤). */
  async function isSettled(p: Promise<void>): Promise<boolean> {
    let out = false;
    void p.then(() => (out = true));
    await settle();
    return out;
  }

  it('기다리는 시간은 250ms', () => {
    expect(ART_WAIT_MS).toBe(250);
  });

  it('decode가 끝나면 풀린다', async () => {
    const clock = fakeClock();
    const f = fakeImg();
    const p = artReady(f.img, ART_WAIT_MS, clock);
    expect(await isSettled(p)).toBe(false);
    f.done();
    expect(await isSettled(p)).toBe(true);
  });

  it('decode가 실패해도(못 받음 · 깨진 사진) 풀린다 — 거절하지 않는다', async () => {
    const f = fakeImg();
    const p = artReady(f.img, ART_WAIT_MS, fakeClock());
    f.fail();
    await expect(p).resolves.toBeUndefined();
  });

  it('정한 시간이 지나도 안 오면 그만 기다린다(느린 망 — 사진은 늦게 서서히 나타난다)', async () => {
    const clock = fakeClock();
    const p = artReady(fakeImg().img, ART_WAIT_MS, clock);
    clock.elapse(ART_WAIT_MS - 1);
    expect(await isSettled(p)).toBe(false);
    clock.elapse(1);
    expect(await isSettled(p)).toBe(true);
  });

  it('사진 자리가 없거나(개발용 lab 페이지) decode가 없는 브라우저면 곧바로', async () => {
    expect(await isSettled(artReady(null, ART_WAIT_MS, fakeClock()))).toBe(true);
    expect(await isSettled(artReady({} as { decode(): Promise<void> }, ART_WAIT_MS, fakeClock()))).toBe(true);
  });
});

describe('supportsWebGL2 — 시작하지 못한 까닭이 브라우저(3D를 못 그림)인지', () => {
  /** 캔버스 하나를 만들어 주는 문서 흉내: getContext('webgl2')가 돌려줄 것을 정한다. */
  function fakeDoc(webgl2: () => unknown): { doc: Pick<Document, 'createElement'>; lost: number } {
    const out = { lost: 0, doc: undefined as unknown as Pick<Document, 'createElement'> };
    out.doc = {
      createElement: (() => ({
        getContext: (kind: string) => (kind === 'webgl2' ? webgl2() : null),
      })) as unknown as Document['createElement'],
    };
    return out;
  }

  it('webgl2 문맥을 만들 수 있으면 참 — 시험한 문맥은 바로 놓아 준다', () => {
    const f = fakeDoc(() => ({ getExtension: (n: string) => (n === 'WEBGL_lose_context' ? { loseContext: () => f.lost++ } : null) }));
    expect(supportsWebGL2(f.doc)).toBe(true);
    expect(f.lost).toBe(1);
  });

  it('못 만들거나(null) 만들다 던지면 거짓', () => {
    expect(supportsWebGL2(fakeDoc(() => null).doc)).toBe(false);
    expect(
      supportsWebGL2(
        fakeDoc(() => {
          throw new Error('막힘');
        }).doc,
      ),
    ).toBe(false);
  });
});
