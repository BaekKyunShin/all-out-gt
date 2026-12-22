import type { QualityLevel } from '../../../render/core/quality';
import { QUALITY_CHOICES } from '../model';

/**
 * 품질 안내 화면 글자(설정 화면과 같은 단계 이름). 단계 이름은 문장 안에서 이름으로 읽히게 ‘’로 묶는다(기록 도전 설정과 같다).
 * 세 이름(높음·중간·낮음) 모두 받침이 있어 조사는 '으로'.
 */
export interface QualityPromptText {
  title: string;
  lines: readonly [string, string];
  note: string;
  /** 주 행동: 권한 단계로 바꾸고 출발(친구 방이면 바꾸기만). */
  lower: string;
  keep: string;
}

function levelName(level: QualityLevel): string {
  return QUALITY_CHOICES.find((c) => c.value === level)!.label;
}

/** inRoom = 친구 방에서 묻는다: 답해도 출발하지 않고 대기실로 돌아간다. */
export function qualityPromptText(current: QualityLevel, advice: QualityLevel, inRoom = false): QualityPromptText {
  const now = levelName(current);
  const to = levelName(advice);
  return {
    title: '그래픽 품질',
    lines: [`이 PC에서는 ‘${now}’으로 달리면 화면이 끊길 수 있습니다.`, `‘${to}’으로 바꾸면 더 부드럽게 달립니다.`],
    note: '설정에서 언제든 다시 바꿀 수 있습니다.',
    ...(inRoom ? { lower: `${to}으로 바꾸기`, keep: '그대로 두기' } : { lower: `${to}으로 바꾸고 출발`, keep: '그대로 출발' }),
  };
}
