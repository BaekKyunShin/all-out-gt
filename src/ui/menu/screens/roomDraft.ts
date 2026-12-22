import { h } from '../../kit/dom';
import type { ScreenRender } from '../types';
import { backPrompt, frame } from './common';

/**
 * 친구 방 화면의 임시 자리(방 연결의 모습 한 줄): 들어가기 화면(2.6)과 대기실(2.7)이 갈음하면 이 파일을 지운다.
 * 배포 빌드에는 여기로 오는 길이 없다(App이 초대 주소를 개발 서버에서만 받고, 메인 메뉴에 항목이 없다).
 */
const draft = (title: string): ScreenRender => (ctx, root) => {
  const line = h('p', '', frame(root, title));
  const room = ctx.on.online?.room;
  const draw = (): void => void (line.textContent = JSON.stringify(room?.view() ?? null));
  draw();
  const stop = room?.subscribe(draw);
  return { prompts: [backPrompt(ctx)], dispose: () => stop?.() };
};

export const friends = draft('친구와 레이스');
export const room = draft('대기실');
