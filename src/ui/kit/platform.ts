/** navigator에서 운영체제를 알아보는 데 쓰는 칸만(시험에서 가짜로 넘긴다). */
export interface NavigatorLike {
  platform?: string;
  userAgentData?: { platform?: string };
}

/** 맥(macOS)인가: 키캡 글자를 맥 자판에 맞춘다(Backspace 자리 키에 'delete'라고 적혀 있다). 운영체제 판별은 여기 한 곳. */
export function isMac(nav: NavigatorLike = navigator as NavigatorLike): boolean {
  const p = nav.userAgentData?.platform || nav.platform || '';
  return /^mac/i.test(p);
}

/** ⌫ 키캡(「다시 시작」 · 초대 코드의 「지우기」). */
export function retryKeyLabel(mac = isMac()): string {
  return mac ? 'delete' : 'Backspace';
}

/**
 * 「다시 시작」으로 듣는 키(KeyboardEvent.code). 맥에는 delete라고 적힌 키가 둘 있을 수 있다(숫자판 있는 자판의 ⌦ · 맥에 꽂은 윈도우용 자판) → 둘 다 받는다.
 * 윈도우의 Delete는 화면에 적힌 이름(Backspace)이 아니고, 방향키 가까이에 있어 달리다 잘못 누르기 쉬우니 받지 않는다.
 */
export function retryCodes(mac = isMac()): readonly string[] {
  return mac ? ['Backspace', 'Delete'] : ['Backspace'];
}

export function isRetryCode(code: string, mac = isMac()): boolean {
  return retryCodes(mac).includes(code);
}
