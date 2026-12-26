import { MAX_RECORD_TICKS } from '../step';
import type { InputChange, InputLog } from './ghostTypes';

/**
 * 조작 기록 검사에서 걸린 까닭: 틱 수 · 첫 변화가 0틱이 아님(또는 변화 없음) · 변화 틱 순서 · 조향 방식 · 조작 값 · 바로 앞과 같은 변화 · 복귀 틱.
 */
export type LogProblem = 'ticks' | 'empty' | 'order' | 'mode' | 'value' | 'repeat' | 'recover';

/**
 * 변화·복귀 개수 상한 — 받은 기록은 그대로 서버에 저장되고 반투명한 차 조작 기록(칸 하나씩 받기)으로 내려가니 한 줄의 크기 상한이기도 하다.
 * 잰 값(2026-12-26 물리 버전 4, 키보드 시험 운전자 keyboardDriver — 차 12 × 트랙 4 × 노면 3 × 버릇 4 = 576판, 보조 0. docs/plans/2026-12-25-canyon-track/logs.mjs laps):
 * 한 바퀴 변화는 92~788개, 초당 1.0~8.7번(가장 많은 판은 협곡 젖은 길 카운터 버릇 788개 · 102초, 해안은 많아야 660개 · 76초, 알프스 451개 · 96초, 도심 464개 · 117초).
 * 고정본은 75초에 148개.
 * 변화는 10분(MAX_RECORD_TICKS) 내내 초당 5번으로 3,000개 — 잰 최대의 약 3.8배다(정상 한 바퀴는 1~2분이라 초당으로는 수십 번까지 든다).
 * 주행에 닿지 않는 변화(결승 전 구간에서 부스트를 틱마다 켜고 끄기)로 기록을 부풀려도 한 줄이 이만큼에서 멈춘다(저장·송신을 지킨다).
 * 복귀는 1,000번(바이트로는 4KB — 상한 크기의 4%라 사람 몫을 넉넉히 둔다).
 * 가장 큰 기록(약 89KB, base64 121,352자)도 서버 몸통 상한(server/http/handlers.ts의 MAX_BODY 125,000자) 안에 든다(handlers.test.ts가 지킨다).
 * 넘으면 변화는 order, 복귀는 recover.
 */
export const MAX_CHANGES = 3_000;
export const MAX_RECOVERS = 1_000;

/** 키보드로 낼 수 있는 값(KeyboardInput.readDriver): 가속·제동은 떼거나 누르거나, 조향은 왼쪽·없음·오른쪽. */
const PEDAL_KEYS: readonly number[] = [0, 1];
const STEER_KEYS: readonly number[] = [-1, 0, 1];

/**
 * 남이 보낸 조작 기록을 다시 달리기(replayLog) 전에 본다(설계 3-3, R-1 · R-6). 사람이 키보드로 낸 기록만 받는다:
 * - 틱 수: 1 ~ MAX_RECORD_TICKS(10분)의 정수. 변화는 MAX_CHANGES개, 복귀는 MAX_RECOVERS번까지.
 * - 변화: 첫 변화는 0틱(기록기는 출발 신호 뒤 첫 틱의 조작을 늘 남긴다 — 아무 키도 안 눌러도), 틱은 정수로 순증가하고 틱 수보다 작다.
 * - 값: 조향 방식은 keyboard만(다른 방식은 조향 필터·속도별 조향 제한을 건너뛰어 부정행위 통로가 된다),
 *   가속·제동 ∈ {0, 1}, 조향 ∈ {−1, 0, 1}(KeyboardInput.readDriver가 내는 값 그대로).
 * - 바로 앞 변화와 값(가속·제동·조향·핸드브레이크·부스트)이 모두 같으면 repeat: 기록기(GhostRecorder)는 바뀐 틱만 남긴다 —
 *   아무것도 바꾸지 않는 변화는 주행에 닿지 않고 저장 크기만 키운다.
 * - 복귀 틱: 정수로 순증가하고 틱 수보다 작다(한 틱에 한 번).
 * 핸드브레이크·부스트는 디코드가 늘 참·거짓으로 낸다. 결승선을 지났는지는 다시 달려 본다(여기서는 모양만).
 */
export function checkInputLog(log: InputLog): LogProblem | undefined {
  if (!Number.isInteger(log.ticks) || log.ticks <= 0 || log.ticks > MAX_RECORD_TICKS) return 'ticks';
  if (log.changes.length > MAX_CHANGES) return 'order';
  if (log.recovers.length > MAX_RECOVERS) return 'recover';
  if (log.changes.length === 0 || log.changes[0]!.tick !== 0) return 'empty';
  let prev = -1;
  let last: InputChange | undefined;
  for (const c of log.changes) {
    if (!Number.isInteger(c.tick) || c.tick <= prev || c.tick >= log.ticks) return 'order';
    prev = c.tick;
    if (c.steerMode !== 'keyboard') return 'mode';
    if (!PEDAL_KEYS.includes(c.throttle) || !PEDAL_KEYS.includes(c.brake) || !STEER_KEYS.includes(c.steer)) return 'value';
    // 조향 방식은 위에서 모두 keyboard다
    if (last && c.throttle === last.throttle && c.brake === last.brake && c.steer === last.steer && c.handbrake === last.handbrake && c.nitro === last.nitro) return 'repeat';
    last = c;
  }
  prev = -1;
  for (const r of log.recovers) {
    if (!Number.isInteger(r) || r <= prev || r >= log.ticks) return 'recover';
    prev = r;
  }
  return undefined;
}
