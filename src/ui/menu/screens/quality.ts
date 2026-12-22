import './quality.css';
import { h } from '../../kit/dom';
import { button, panel } from '../../kit/parts';
import type { Prompt } from '../../kit/promptBar';
import { DEAF_MS } from '../../online/roomPress';
import type { ScreenRender } from '../types';
import { SELECT, backPrompt } from './common';
import { qualityPromptText } from './qualityModel';

const MOVE_H: Prompt = { keys: ['←', '→'], label: '이동' };

/**
 * 품질 안내(첫 출발 전 한 번): 메뉴에서 잰 성능으로 이 PC에 낮은 품질을 권한다. 화면 가운데 패널 하나 + 버튼 둘.
 * 낮추고 출발 = App이 저장하고 다시 열어 바로 출발, 그대로 출발 = 답한 것으로 적고 출발. Esc = 온 설정 화면으로(답하지 않음).
 * 출발하는 종류는 온 설정 화면을 따른다(레이스 설정 → 레이스, 기록 도전 → 기록 도전: `ctx.preparing`).
 * 친구 방의 대기실에서도 한 번 묻는다(roomQuality): 낮추면 App이 다시 열어 그 방으로 돌아오고, 그대로 두면 대기실로. 출발하지 않으므로 버튼의 말이 다르다.
 * 누르지 않았는데 뜬 것이라 잠깐은 듣지 않는다 — 대기실에서 누르던 Enter가 「낮음으로 바꾸기」를 누르지 않게.
 * 배경 카메라는 레이스 설정 구도 그대로(무대 화면이 아니다).
 */
export const quality: ScreenRender = (ctx, root) => {
  const a = ctx.on.qualityAdvice?.();
  if (!a) {
    // 권할 것이 없는데 열렸으면(그럴 일은 없다) 바로 돌아간다.
    queueMicrotask(() => ctx.back());
    return { prompts: [] };
  }
  const inRoom = ctx.preparing === 'room';
  const t = qualityPromptText(a.current, a.advice, inRoom);
  const box = panel(root, 'mn-quality k-enter');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.dataset.plateHost = '';
  const head = h('h1', 'k-title mn-quality__head', box, t.title);
  head.id = 'mn-quality-title';
  box.setAttribute('aria-labelledby', head.id);
  for (const line of t.lines) h('p', 'mn-quality__line', box, line);
  h('p', 'mn-quality__note', box, t.note);
  const actions = h('div', 'mn-quality__actions', box);
  actions.dataset.navGroup = '';
  const challenge = ctx.preparing === 'challenge';
  const hearsAt = inRoom ? performance.now() + DEAF_MS : 0;
  const choice = (label: string, act: () => void, kind?: 'go'): HTMLButtonElement => button(actions, label, () => performance.now() >= hearsAt && act(), kind);
  const lower = choice(t.lower, () => ctx.on.applyQuality?.(a.advice, inRoom ? 'room' : challenge ? 'challenge' : 'race'), 'go');
  lower.dataset.navEntry = '';
  choice(t.keep, () => {
    ctx.save.update((d) => (d.settings.qualityCheck = 'answered'));
    if (inRoom) ctx.back();
    else if (challenge) ctx.startChallenge();
    else ctx.startRace();
  });
  return { prompts: [MOVE_H, SELECT, backPrompt(ctx, inRoom ? '대기실로' : challenge ? '기록 도전' : '레이스 설정')], focus: lower };
};
