/** navigator에서 운영체제를 알아보는 데 쓰는 칸만(시험에서 가짜로 넘긴다). */
export interface NavigatorLike {
  platform?: string;
  userAgentData?: { platform?: string };
}

/** 맥(macOS)인가: 키캡 글자를 맥 자판에 맞춘다. 운영체제 판별은 여기 한 곳. */
export function isMac(nav: NavigatorLike = navigator as NavigatorLike): boolean {
  const p = nav.userAgentData?.platform || nav.platform || '';
  return /^mac/i.test(p);
}

/**
 * ⌫ 키캡(「다시 시작」 · 초대 코드의 「지우기」) — 키는 언제나 `Backspace`(글자판 오른쪽 위) 하나다. 맥은 자판에 따라 그 키에 ⌫ 그림만 있거나(한국 자판)
 * delete라고 적혀 있고, 웹은 어느 쪽인지 알 수 없어 둘을 함께 적는다. 방향키 위쪽의 ⌦(Delete)는 듣지 않는다: 달리다 스치면 판이 처음부터 시작된다.
 * 랜딩의 조작법(site/index.html)과 README도 같은 이름이다.
 */
export function retryKeyLabel(mac = isMac()): string {
  return mac ? '⌫ delete' : 'Backspace';
}

/** 브라우저의 새로 고침 키(키캡마다 하나). 윈도우도 F5가 아니라 Ctrl+R: F5가 밝기 같은 것으로 잡혀 Fn을 함께 눌러야 하는 노트북이 많다. */
export function reloadKeys(mac = isMac()): readonly string[] {
  return mac ? ['⌘', 'R'] : ['Ctrl', 'R'];
}
