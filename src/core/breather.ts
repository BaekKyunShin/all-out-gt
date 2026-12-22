/**
 * 긴 일을 여러 조각으로 나눠 화면이 멈칫하지 않게 한다: 조각 사이마다 rest()를 부르면, 쉬지 않고 budget(ms) 넘게 일했을 때만 화면과 입력에 차례를 넘긴다.
 */
export interface BreatherClock {
  now(): number;
  pause(): Promise<void>;
}

/** 다음 일감으로 넘긴다. setTimeout은 가려진 탭에서 한 번에 1초까지 늘어지므로 메시지로 넘긴다. */
function nextTask(): Promise<void> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });
}

const CLOCK: BreatherClock = { now: () => performance.now(), pause: nextTask };

export class Breather {
  private readonly budget: number;
  private readonly clock: BreatherClock;
  private since: number;

  constructor(budget: number, clock: BreatherClock = CLOCK) {
    this.budget = budget;
    this.clock = clock;
    this.since = clock.now();
  }

  async rest(): Promise<void> {
    if (this.clock.now() - this.since >= this.budget) await this.yield();
  }

  /** 얼마나 일했든 넘긴다(재지 못한 긴 일이 바로 앞에 있었을 때). */
  async yield(): Promise<void> {
    await this.clock.pause();
    this.since = this.clock.now();
  }
}
