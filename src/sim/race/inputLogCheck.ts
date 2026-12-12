import { MAX_RECORD_TICKS } from '../step';
import type { InputLog } from './ghostTypes';

/**
 * 조작 기록 검사에서 걸린 까닭: 틱 수 · 첫 변화가 0틱이 아님(또는 변화 없음) · 변화 틱 순서 · 조향 방식 · 조작 값 · 복귀 틱.
 */
export type LogProblem = 'ticks' | 'empty' | 'order' | 'mode' | 'value' | 'recover';

/** 키보드로 낼 수 있는 값(KeyboardInput.readDriver): 가속·제동은 떼거나 누르거나, 조향은 왼쪽·없음·오른쪽. */
const PEDAL_KEYS: readonly number[] = [0, 1];
const STEER_KEYS: readonly number[] = [-1, 0, 1];

/**
 * 남이 보낸 조작 기록을 다시 달리기(replayLog) 전에 본다(설계 3-3, R-1 · R-6). 사람이 키보드로 낸 기록만 받는다:
 * - 틱 수: 1 ~ MAX_RECORD_TICKS(10분)의 정수.
 * - 변화: 첫 변화는 0틱(기록기는 출발 신호 뒤 첫 틱의 조작을 늘 남긴다 — 아무 키도 안 눌러도), 틱은 정수로 순증가하고 틱 수보다 작다.
 * - 값: 조향 방식은 keyboard만(다른 방식은 조향 필터·속도별 조향 제한을 건너뛰어 부정행위 통로가 된다),
 *   가속·제동 ∈ {0, 1}, 조향 ∈ {−1, 0, 1}(KeyboardInput.readDriver가 내는 값 그대로).
 * - 복귀 틱: 정수로 순증가하고 틱 수보다 작다(한 틱에 한 번).
 * 핸드브레이크·부스트는 디코드가 늘 참·거짓으로 낸다. 결승선을 지났는지는 다시 달려 본다(여기서는 모양만).
 */
export function checkInputLog(log: InputLog): LogProblem | undefined {
  if (!Number.isInteger(log.ticks) || log.ticks <= 0 || log.ticks > MAX_RECORD_TICKS) return 'ticks';
  if (log.changes.length === 0 || log.changes[0]!.tick !== 0) return 'empty';
  let prev = -1;
  for (const c of log.changes) {
    if (!Number.isInteger(c.tick) || c.tick <= prev || c.tick >= log.ticks) return 'order';
    prev = c.tick;
    if (c.steerMode !== 'keyboard') return 'mode';
    if (!PEDAL_KEYS.includes(c.throttle) || !PEDAL_KEYS.includes(c.brake) || !STEER_KEYS.includes(c.steer)) return 'value';
  }
  prev = -1;
  for (const r of log.recovers) {
    if (!Number.isInteger(r) || r <= prev || r >= log.ticks) return 'recover';
    prev = r;
  }
  return undefined;
}
