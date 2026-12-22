import { h } from '../../kit/dom';
import type { ScreenRender } from '../types';
import { backPrompt, frame } from './common';

/**
 * 대기실의 임시 자리(방 연결의 모습 한 줄): 대기실 화면(2.7)이 갈음하면 이 파일을 지운다.
 * 배포 빌드에는 여기로 오는 길이 없다(App의 ROOMS_OPEN).
 */
export const room: ScreenRender = (ctx, root) => {
  const line = h('p', '', frame(root, '대기실'));
  const link = ctx.on.online?.room;
  const draw = (): void => void (line.textContent = JSON.stringify(link?.view() ?? null));
  draw();
  const stop = link?.subscribe(draw);
  return { prompts: [backPrompt(ctx)], dispose: () => stop?.() };
};
