import { emptyInput } from '../vehicle/types';
import type { InputLog } from './ghostTypes';
import type { SoloRun } from './soloRun';

/**
 * 조작 기록으로 한 판을 나눠 다시 돈다(step마다 틱 몇 개씩 — 반투명한 차 되살리기가 프레임을 멈추지 않게).
 * 결승선을 지나거나 기록된 틱 수를 다 돌면 끝난다. 틱마다: 그 틱까지의 조작 변화를 적용 → 그 틱의 트랙 복귀 → run.tick → onTick.
 * onTick = 틱마다 run.tick 바로 뒤에 부른다(지켜보기만 — 주행은 바꾸지 않는다).
 */
export class LogPlayer {
  private readonly run: SoloRun;
  private readonly log: InputLog;
  private readonly onTick: ((run: SoloRun) => void) | undefined;
  private readonly input = emptyInput();
  /** 다음에 적용할 조작 변화·트랙 복귀의 자리, 다음에 돌 틱. */
  private nextChange = 0;
  private nextRecover = 0;
  private tick = 0;

  constructor(run: SoloRun, log: InputLog, onTick?: (run: SoloRun) => void) {
    if (run.ticks !== 0) throw new Error('다시 달리기는 출발 신호 순간(0틱)의 새 판에서 시작한다');
    this.run = run;
    this.log = log;
    this.onTick = onTick;
  }

  /** 결승선을 지났거나 기록된 틱 수를 다 돌았다. */
  get done(): boolean {
    return this.tick >= this.log.ticks || this.run.finished;
  }

  /** 틱을 많아야 maxTicks개 돈다. 끝났으면 true(그 뒤로는 돌지 않는다). */
  step(maxTicks: number): boolean {
    const { run, log, input } = this;
    for (let n = 0; n < maxTicks && !this.done; n++, this.tick++) {
      while (this.nextChange < log.changes.length && log.changes[this.nextChange]!.tick <= this.tick) {
        const ch = log.changes[this.nextChange]!;
        input.throttle = ch.throttle;
        input.brake = ch.brake;
        input.steer = ch.steer;
        input.handbrake = ch.handbrake;
        input.nitro = ch.nitro;
        input.steerMode = ch.steerMode;
        this.nextChange++;
      }
      if (this.nextRecover < log.recovers.length && log.recovers[this.nextRecover] === this.tick) {
        run.requestRecover();
        this.nextRecover++;
      }
      run.tick(input);
      this.onTick?.(run);
    }
    return this.done;
  }
}

/**
 * 조작 기록만으로 한 판을 한 번에 다시 돈다(기록의 칸으로 지은 새 판을 넘긴다: `startSoloRun(soloStart(entry))`). 규칙은 LogPlayer.
 * 온라인 기록판(1-b) 검증이 이것을 돌린다.
 * 남이 보낸 기록은 먼저 `checkInputLog`(inputLogCheck.ts)로 본다 — 틱 순서·틱 수·값 범위를 여기서는 믿고 돈다.
 * onTick = 엔진 간 결정론 시험이 갈린 틱을 찾는다.
 */
export function replayLog(run: SoloRun, log: InputLog, onTick?: (run: SoloRun) => void): SoloRun {
  new LogPlayer(run, log, onTick).step(Infinity);
  return run;
}
