import type { BootLine } from '../ui/bootScreen';
import { reloadKeys } from '../ui/kit/platform';

/**
 * 그래픽 장치가 멈추면(드라이버 재시작 · 절전에서 깨어남) 한 번 알린다. 페이지를 떠나기 시작한 뒤의 것은 세지 않는다 —
 * 떠나는 게임은 그래픽 메모리를 스스로 내놓는다(leave.ts releaseOnLeave).
 */
export function onGraphicsLost(canvas: Pick<EventTarget, 'addEventListener'>, win: Pick<EventTarget, 'addEventListener'>, tell: () => void): void {
  let over = false;
  win.addEventListener('pagehide', () => (over = true));
  canvas.addEventListener('webglcontextlost', () => {
    if (over) return;
    over = true;
    tell();
  });
}

/**
 * 그래픽 장치가 멈췄을 때의 안내. 다시 여는 단추를 두지 않고 브라우저의 새로 고침 키를 알린다: 거듭 멈추면 크롬이 이 사이트의 3D를 2분쯤 막는데, 사람이 브라우저로
 * 새로 고칠 때만 바로 풀어 준다 — 단추(페이지의 스크립트)로 다시 열면 「이 브라우저는 3D 화면을 지원하지 않습니다」가 뜬다(2026-12-29, 크롬에서 확인).
 */
export const graphicsLostNotice = (mac?: boolean): BootLine[] => ['그래픽 장치가 멈췄습니다', { keys: reloadKeys(mac), label: '새로 고침' }];
