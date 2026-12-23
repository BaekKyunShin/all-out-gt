import type { RoomDesk } from '../../online/roomDesk';
import type { MenuContext } from '../types';

/** 느린지 다시 보는 간격. */
const LOOK_MS = 1000;

/**
 * 친구 방에서 그래픽 품질 묻기: 느린 PC면 대기실에서 한 번 묻는다. 출발할 때 물으면 다시 여는 동안 그 판을 놓친다.
 * 초대 링크나 새로 고침으로 바로 온 사람은 대기실이 뜬 뒤에야 느린지 드러난다(첫 화면이 다 뜨고 몇 초를 잰다) — 그래서 대기실에 있는 동안 계속 보다가,
 * 권할 것이 생기면 아무도 기다리지 않을 때(canAskNow) 묻는다. 차고에 있을 때 드러났으면 돌아온 대기실에서.
 * 방에서 묻지 않기로 하면 이 파일과 대기실(room.ts)의 부르는 줄만 지우면 된다.
 */
export function askQuality(ctx: MenuContext, root: HTMLElement, desk: RoomDesk): () => void {
  const look = (): void => {
    if (desk.advised || !root.isConnected || !desk.canAsk() || !ctx.on.qualityAdvice?.()) return;
    desk.advised = true;
    ctx.go('quality');
  };
  queueMicrotask(look); // 화면을 여는 도중에 다른 화면을 열지 않는다
  const timer = window.setInterval(look, LOOK_MS);
  return () => clearInterval(timer);
}
