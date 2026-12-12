import { emptyInput } from '../vehicle/types';
import type { InputLog } from './ghostTypes';
import type { SoloRun } from './soloRun';

/**
 * 조작 기록만으로 한 판을 다시 돈다(기록의 칸으로 지은 새 판을 넘긴다: `startSoloRun(soloStart(entry))`).
 * 결승선을 지나거나 기록된 틱 수를 다 돌면 멈춘다. 온라인 기록판(1-b) 검증이 이것을 돌린다.
 * 남이 보낸 기록은 먼저 `checkInputLog`(inputLogCheck.ts)로 본다 — 틱 순서·틱 수·값 범위를 여기서는 믿고 돈다.
 * onTick = 틱마다 run.tick 바로 뒤에 부른다(지켜보기만 — 엔진 간 결정론 시험이 갈린 틱을 찾는다).
 */
export function replayLog(run: SoloRun, log: InputLog, onTick?: (run: SoloRun) => void): SoloRun {
  if (run.ticks !== 0) throw new Error('다시 달리기는 출발 신호 순간(0틱)의 새 판에서 시작한다');
  const input = emptyInput();
  let c = 0;
  let r = 0;
  for (let t = 0; t < log.ticks && !run.finished; t++) {
    while (c < log.changes.length && log.changes[c]!.tick <= t) {
      const ch = log.changes[c]!;
      input.throttle = ch.throttle;
      input.brake = ch.brake;
      input.steer = ch.steer;
      input.handbrake = ch.handbrake;
      input.nitro = ch.nitro;
      input.steerMode = ch.steerMode;
      c++;
    }
    if (r < log.recovers.length && log.recovers[r] === t) {
      run.requestRecover();
      r++;
    }
    run.tick(input);
    onTick?.(run);
  }
  return run;
}
