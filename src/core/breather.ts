/**
 * 긴 일을 여러 조각으로 나눠 화면이 멈칫하지 않게 한다: 조각 사이마다 rest()를 부르면, 쉬지 않고 budget(ms) 넘게 일했을 때만 화면과 입력에 차례를 넘긴다.
 * 화면이 바쁘면 한 번 쉴 때마다 한 프레임을 기다린다. 프레임이 느린 PC에서 조금씩만 일하면 끝나지 않으므로, 쉬는 데 걸린 시간의 절반까지는 이어서 일한다.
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

/** 쉬는 데 걸린 시간의 이만큼은 이어서 일한다. */
const SHARE = 0.5;

const CLOCK: BreatherClock = { now: () => performance.now(), pause: nextTask };

export class Breather {
  private readonly budget: number;
  private readonly clock: BreatherClock;
  private since: number;
  /** 이번 조각에 일할 시간(ms). */
  private slice: number;

  constructor(budget: number, clock: BreatherClock = CLOCK) {
    this.budget = this.slice = budget;
    this.clock = clock;
    this.since = clock.now();
  }

  async rest(): Promise<void> {
    if (this.clock.now() - this.since >= this.slice) await this.yield();
  }

  /** 얼마나 일했든 넘긴다(재지 못한 긴 일이 바로 앞에 있었을 때). */
  async yield(): Promise<void> {
    const from = this.clock.now();
    await this.clock.pause();
    this.since = this.clock.now();
    this.slice = Math.max(this.budget, (this.since - from) * SHARE);
  }
}
