import { smoothstep } from '../../core/math';

/** 어두워지는 시간 · 밝아지는 시간(초). */
const FALL = 0.16, RISE = 0.42;

interface Wait {
  /** 참이 되면 밝아지기 시작한다. */
  readonly until: () => boolean;
  /** 어두운 채로 길어야 이만큼(초). */
  readonly atMost: number;
}

/**
 * 장면을 잠깐 어둡게 하고, 가장 어두운 순간에 바꾼다. 서 있던 차가 옮겨 앉거나 구도가 크게 바뀔 때 순간 이동으로 보이지 않게.
 * 어둡게 그리는 일은 하지 않는다(level을 장면 가림막의 불투명도로 쓴다).
 */
export class Cut {
  private jobs: (() => void)[] = [];
  /** 0 = 밝음 · 1 = 다 어두움. */
  private shade = 0;
  private wait: Wait | null = null;
  private dark = 0;

  get level(): number {
    return this.shade >= 1 ? 1 : smoothstep(0, 1, this.shade);
  }

  /** 어두워지면 바꿀 것이 남아 있다. */
  get pending(): boolean {
    return this.jobs.length > 0;
  }

  get busy(): boolean {
    return this.jobs.length > 0 || this.shade > 0;
  }

  /** sudden = 서서히 어두워지지 않고 다음 장면부터 다 어둡다(이미 이어지지 않는 장면으로 바뀌었을 때). */
  run(job: () => void, wait: Wait | null = null, sudden = false): void {
    this.jobs.push(job);
    if (sudden) this.shade = 1;
    if (wait) this.wait = wait;
  }

  /** 어둡게 하지 않고 지금 바꾼다. */
  now(job: () => void): void {
    this.jobs.push(job);
    this.flush();
    this.shade = 0;
    this.wait = null;
  }

  update(dt: number): void {
    if (this.jobs.length > 0) {
      this.shade = Math.min(1, this.shade + dt / FALL);
      if (this.shade < 1) return;
      this.flush();
      this.dark = 0;
      return;
    }
    if (this.shade === 0) return;
    this.dark += dt;
    if (this.wait && this.dark < this.wait.atMost && !this.wait.until()) return;
    this.wait = null;
    this.shade = Math.max(0, this.shade - dt / RISE);
  }

  private flush(): void {
    const jobs = this.jobs;
    this.jobs = [];
    for (const job of jobs) job();
  }
}
