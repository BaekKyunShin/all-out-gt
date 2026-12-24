import { RETRY_LABEL } from '../../copy';
import type { KeyHint } from '../../hud/ControlsHint';
import { deltaSign, formatDelta, formatLapTime } from '../../hud/format';
import type { Cell } from '../../kit/parts';
import { VOLUME_CHOICES } from '../model';
import type { RaceInfo } from '../types';

/**
 * 일시정지 화면의 순수 로직: 조작 안내를 주행 키와 개발 키로 나누기, 지금 레이스(기록 도전) 한 줄, 레이스를 버리는 행동의 확인 단계, 소리 크기 한 단계.
 */

/**
 * 개발 확인용 키(시간대 1~3, 날씨 4~7, 차 바꾸기 [ ], 주행 보조 T). 이 키로만 이루어진 안내는 개발 묶음이다.
 * H(주행 중 조작 안내 켜고 끄기)는 플레이어 키라 여기에 없다 — 배포 빌드에서도 보여야 한다.
 */
const DEV_KEYS: ReadonlySet<string> = new Set(['1', '2', '3', '4', '5', '6', '7', '[', ']', 'T']);

export interface ControlGroup {
  id: 'drive' | 'dev';
  label: string;
  hints: KeyHint[];
}

/**
 * 조작 안내 묶음: 주행 키는 늘, 개발 키는 dev(개발 서버)일 때만 따로 한 묶음으로.
 * 목록 자체(`PAUSE_HINTS`)는 건드리지 않고 화면 쪽에서 나눈다.
 * 수동 변속(Q/E)은 목록에 없다 — 지금은 모든 주행 보조 단계가 자동 변속이라 쓰이지 않는다.
 */
export function controlGroups(hints: readonly KeyHint[], dev: boolean): ControlGroup[] {
  const isDev = (h: KeyHint): boolean => h.keys.every((k) => DEV_KEYS.has(k));
  const groups: ControlGroup[] = [{ id: 'drive', label: '주행 조작', hints: hints.filter((h) => !isDev(h)) }];
  const devHints = hints.filter(isDev);
  if (dev && devHints.length > 0) groups.push({ id: 'dev', label: '개발', hints: devHints });
  return groups;
}

/**
 * 기록 도전의 조작 안내: 「다시 시작」(⌫ — 키캡 글자는 retryKey)을 「트랙으로 복귀」(R) 바로 뒤에 넣는다(주행 중 조작 안내와 같은 자리).
 * 원래 목록은 건드리지 않는다.
 */
export function withRetry(hints: readonly KeyHint[], retryKey: string): KeyHint[] {
  const out = [...hints];
  const r = out.findIndex((h) => h.keys[0] === 'R');
  out.splice(r < 0 ? out.length : r + 1, 0, { keys: [retryKey], label: RETRY_LABEL });
  return out;
}

/**
 * 지금 레이스 한 줄의 칸(값은 모두 숫자 글꼴). empty = 아직 값이 없다(흐리게 찍는다).
 * tone = 기록 도전 차이의 색(앞섬 초록 · 뒤짐 노랑 — HUD와 같다).
 */
export interface RaceCell extends Cell {
  empty?: boolean;
  tone?: 'ahead' | 'behind';
}

/**
 * 기록 도전의 한 줄: 목표(이번 판이 겨루는 기록) · 차이(그 기록과의 시간 차, HUD 타워와 같은 표기 −0.42).
 * 출발 전이라 차이가 없으면 목표만. 첫 판(목표 없음)이면 칸이 없다 — 견줄 것이 없어 줄을 만들지 않는다(타워 메모가 첫 기록이라고 알린다).
 */
function challengeCells(info: RaceInfo): RaceCell[] {
  if (info.targetMs === undefined) return [];
  const cells: RaceCell[] = [{ k: '목표', v: formatLapTime(info.targetMs) }];
  if (info.gapMs !== undefined) {
    const now: RaceCell = { k: '차이', v: formatDelta(info.gapMs) };
    const sign = deltaSign(info.gapMs);
    if (sign !== 0) now.tone = sign < 0 ? 'ahead' : 'behind';
    cells.push(now);
  }
  return cells;
}

/**
 * 멈춘 순간의 레이스 맥락: 순위(3위 / 8) · 랩(1 / 3) · 이번 레이스의 내 최고 랩. 기록 도전이면 목표 · 차이(첫 판은 빈 배열 — 줄 없음).
 * 랩은 1 ~ 전체 랩 안으로 맞춘다(출발 전이나 결승선을 넘은 직후에도 어색한 숫자가 나오지 않게).
 */
export function raceCells(info: RaceInfo): RaceCell[] {
  if (info.kind === 'challenge') return challengeCells(info);
  const lap = Math.min(Math.max(1, info.lap), Math.max(1, info.laps));
  const best: RaceCell = { k: '최고 랩', v: formatLapTime(info.bestLapMs) };
  if (info.bestLapMs === undefined) best.empty = true;
  return [{ k: '순위', v: `${info.position}위 / ${info.total}` }, { k: '랩', v: `${lap} / ${info.laps}` }, best];
}

/** setup = 트랙·차 바꾸기(기록 도전 설정으로 — 기록 도전에서만). */
export type PauseAction = 'resume' | 'restart' | 'setup' | 'menu';

/** 진행 중인 레이스를 버리는 행동인가(한 번 더 눌러야 한다). */
export function discardsRace(action: PauseAction): boolean {
  return action !== 'resume';
}

export interface PressResult {
  /** 누른 뒤 확인을 기다리는 행동(없으면 null). */
  armed: PauseAction | null;
  /** 지금 실제로 할 행동(없으면 null). */
  run: PauseAction | null;
}

/**
 * 항목을 눌렀을 때: 계속하기는 바로 하고, 레이스를 버리는 행동은 처음엔 확인 상태(armed)가 되고
 * 같은 것을 한 번 더 눌러야 한다. 다른 항목으로 옮겨 가면 화면이 확인 상태를 푼다.
 */
export function pressAction(armed: PauseAction | null, action: PauseAction): PressResult {
  if (!discardsRace(action) || armed === action) return { armed: null, run: action };
  return { armed: action, run: null };
}

/** 소리 크기가 설정 화면의 몇 번째 단계인가(단계에 없는 값이면 가장 가까운 단계). */
export function volumeIndex(volume: number): number {
  let best = 0;
  VOLUME_CHOICES.forEach((c, i) => {
    if (Math.abs(c.value - volume) < Math.abs(VOLUME_CHOICES[best]!.value - volume)) best = i;
  });
  return best;
}

/** 소리 크기를 한 단계 줄이거나(-1) 키운다(1). 양 끝에서 멈춘다. */
export function volumeStep(volume: number, dir: -1 | 1): number {
  const to = Math.min(VOLUME_CHOICES.length - 1, Math.max(0, volumeIndex(volume) + dir));
  return VOLUME_CHOICES[to]!.value;
}
