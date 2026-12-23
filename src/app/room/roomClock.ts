import { SIM_STEP } from '../../sim/step';
import type { StepResult } from '../fixedStep';

/**
 * 방 시계(설계 3-4): 모두가 같은 순간에 출발해 같은 시각에 같은 틱을 달리도록, 돌 틱을 프레임 시간이 아니라 서버 시각에서 센다.
 * 프레임 시간을 쌓는 `FixedStepper`는 밀린 몫을 버려서 느린 PC의 경기 시각이 천천히 간다 — 혼자면 괜찮아도 여럿이 겨루면 그만큼 이득이다.
 */

const HZ = Math.round(1 / SIM_STEP);
/** 이만큼(틱, 0.25초)까지 밀린 것은 느린 PC의 한 프레임으로 보고 누르던 조작 그대로 돈다. */
const KEEP_INPUT = 0.25 * HZ;
/** 이보다 오래(틱, 30초) 밀리면 따라잡지 않는다. */
const GIVE_UP = 30 * HZ;
/** 같은 만큼(ms). 이보다 늦게 온 사람은 그 판에 들어가지 않는다. */
export const LATE_MS = (GIVE_UP * 1000) / HZ;

export interface ClockStep extends StepResult {
  /** 이번 틱들은 조작 없이 돈다(창을 떠났거나 화면이 멎었던 사이다). */
  idle: boolean;
  /** 너무 오래 밀렸다: 더 돌지 않고 「완주 못 함」으로 그친다. */
  lost: boolean;
}

/** 이번 프레임에 돌 틱. serverNow · goAt = 서버 시각(ms, 모르면 -Infinity), done = 출발 신호부터 지금까지 돈 틱. */
export function clockStep(serverNow: number, goAt: number, done: number): ClockStep {
  const t = ((serverNow - goAt) * HZ) / 1000;
  const behind = Math.floor(t) - done;
  if (behind > GIVE_UP) return { steps: 0, alpha: 0, idle: true, lost: true };
  // 출발 전이거나 시각이 뒤로 갔다. 차는 마지막 두 틱 사이를 그리므로 0이 가장 옛 순간이다(1이면 한 틱 앞으로 튀었다가 돌아온다)
  if (behind < 0) return { steps: 0, alpha: 0, idle: false, lost: false };
  return { steps: behind, alpha: t - Math.floor(t), idle: behind > KEEP_INPUT, lost: false };
}
