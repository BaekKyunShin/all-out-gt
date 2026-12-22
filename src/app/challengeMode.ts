import type { TimeOfDay, Weather } from '../data/conditions';
import { STOCK_PAINT } from '../save/ghostStore';
import { SIM_STEP } from '../sim/step';
import type { AssistLevel } from '../sim/vehicle/assistLevels';
import { formatLapTime } from '../ui/hud/format';
import { UNSAVED_NOTE, type OutcomeView } from './challengeOutcome';
import type { ChallengeSetup } from './challengeSession';
import type { ShowOptions } from './showtime';

/**
 * 기록 도전을 Game에 잇는 작은 규칙들(three 없음). 판 묶음은 challengeSession.ts, 결과 문구는 challengeOutcome.ts.
 */

/** 첫 판(견줄 기록 없음) 타워 머리 줄 메모(설계 2-3). */
export { FIRST_RUN_NOTE } from '../ui/copy';

/** 기록 도전 연출: 출발 전 시네마틱·결승 슬로모션 없이 신호등부터, 결승 프레임에 바로 결과 판. */
export const CHALLENGE_SHOW: Readonly<ShowOptions> = { intro: false, finish: false };

/** 신호등 다섯 개가 다 켜질 때까지(초): 처음 판 4초, 다시 시작 2초(무작위 대기는 그대로 더한다). */
export function challengeCountdown(retry: boolean): number {
  return retry ? 2 : 4;
}

/** 기록 도전 한 판의 조건을 Game의 지금 값으로. 기본 색(paint 없음)은 STOCK_PAINT. */
export function challengeSetupOf(s: {
  carId: string;
  paint: number | undefined;
  trackId: string;
  timeOfDay: TimeOfDay;
  weather: Weather;
  assists: AssistLevel;
}): ChallengeSetup {
  return { carId: s.carId, paint: s.paint ?? STOCK_PAINT, trackId: s.trackId, timeOfDay: s.timeOfDay, weather: s.weather, assists: s.assists };
}

/**
 * 이번 실행의 기록 도전 판이 조작 기록(검증용)을 남기는가. 사람이 몬 판은 늘 남긴다.
 * 자동 주행 판은 매 틱 조작이 바뀌어 한 바퀴 30만 자가 넘으므로 남기지 않는다(빈 문자열 = 검증 불가 기록) —
 * 단 개발·시험 빌드(dev)에서 주소에 keepinputs=1이면 남긴다: 시험이 그 기록을 새 SoloRun으로 다시 달려
 * 「기록 도전 중 차 상태는 SoloRun.tick만 바꾼다」를 지키는지 본다(challengeReplay.browser.slow.test.ts). 배포 빌드는 스위치를 무시한다.
 */
export function keepsChallengeInputs(p: { autopilot: boolean; keepInputs: boolean }, dev: boolean): boolean {
  return !p.autopilot || (dev && p.keepInputs);
}

/** 같은 조건인지(같으면 Game이 판 묶음을 다시 써서 목표·바로 전 판 시각(「직전보다 …」)을 잇는다). */
export function sameChallengeSetup(a: ChallengeSetup, b: ChallengeSetup): boolean {
  return (
    a.carId === b.carId &&
    a.paint === b.paint &&
    a.trackId === b.trackId &&
    a.timeOfDay === b.timeOfDay &&
    a.weather === b.weather &&
    a.assists === b.assists
  );
}

/** 겹침 거리(맞닿음 = 1)가 이 안이면 반투명한 차를 숨기고, 1(맞닿음)에서 다 보인다. */
const OVERLAP_HIDE = 0.5;

/**
 * 반투명한 차가 내 차와 겹치는 정도 → 불투명도 배수(0~1, NaN이면 0). 카메라 거리 흐림(ghostCar.ts ghostFade)에 곱한다.
 * 출발 그리드에서는 같은 자리에 서고 같은 줄을 달리면 겹친다: 그대로 그리면 흰 껍데기가 내 차를 덮고 겹친 면이 지글거린다.
 * 그러나 나란히 달리는 순간(겹치지 않음)은 대결이 가장 팽팽한 때라 다 보여야 한다 — 그래서 중심 거리가 아니라 내 차 기준으로 잰다.
 *
 * dx·dz = 반투명한 차 − 내 차(월드, m), yaw = 내 차 진행 방향(앞 = (sin, cos), 옆 = (cos, −sin)).
 * reachAlong·reachLat = 두 차가 앞뒤·옆으로 맞닿는 중심 거리(두 차 길이·너비의 평균).
 * 겹침 거리 d = hypot(앞뒤 / reachAlong, 옆 / reachLat): 같은 자리 0, 앞뒤나 옆으로 맞닿으면 1(다 보임), OVERLAP_HIDE 안은 숨김, 그 사이 smoothstep.
 * 매 프레임 부르므로 할당하지 않는다.
 */
export function overlapFade(dx: number, dz: number, yaw: number, reachAlong: number, reachLat: number): number {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  const along = (dx * s + dz * c) / reachAlong;
  const lat = (dx * c - dz * s) / reachLat;
  const d = Math.sqrt(along * along + lat * lat);
  if (!(d > OVERLAP_HIDE)) return 0;
  if (d >= 1) return 1;
  const t = (d - OVERLAP_HIDE) / (1 - OVERLAP_HIDE);
  return t * t * (3 - 2 * t);
}

/**
 * 반투명한 차를 놓을 시각(ms, 출발 신호 뒤): 화면의 내 차와 같은 시각.
 * 내 차는 마지막 두 틱 사이를 alpha로 보간해 그리므로 (ticks − 1 + alpha) 틱, 움직임 기록 motion[k]는 4k틱이 끝난 자세다.
 * 그래서 같은 주행이면 정확히 겹친다(ticks × 틱으로 읽으면 한 틱 앞서 시속 300km에서 0.7m 앞에 보인다). 출발 전은 0.
 */
export function ghostTimeMs(ticks: number, alpha: number): number {
  return Math.max(0, (ticks - 1 + alpha) * SIM_STEP * 1000);
}

/** 결과 판과 함께 신기록 효과음을 낼 판인가: 내 신기록, 상대를 이긴 판, 상대에게 졌어도 내 신기록을 낸 판(mine). */
export function chimesRecord(view: Pick<OutcomeView, 'kind' | 'mine'>): boolean {
  return view.kind === 'best' || view.kind === 'rivalWin' || view.mine === 'best';
}

/**
 * 결승한 판의 결과를 낸다(finish = ChallengeSession.finish). 내다가 예상 못 한 예외가 나도 console.error로 남기고
 * 이번 시각 + 저장하지 못했다는 안내('unsaved' — 저장 못 한 판과 같은 말·같은 모양)를 돌려준다. finish는 저장 전이나 저장 중에
 * 멈추므로 「저장하지 못했다」가 정직한 말이다. 결승 뒤에는 일시정지도 안 되므로 결과 판·결과 화면이 안 뜨면 플레이어가 갇힌다.
 */
export function safeFinishView(finish: () => { view: OutcomeView }, lapMs: number): OutcomeView {
  try {
    return finish().view;
  } catch (e) {
    console.error('기록 도전 결과를 내지 못했다(이번 시각만 보인다)', e);
    return { kind: 'unsaved', rows: [{ k: '이번', v: formatLapTime(lapMs) }], note: UNSAVED_NOTE };
  }
}
