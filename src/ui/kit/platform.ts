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

/** ⌫ 키캡(기록 도전의 「다시 시작」 · 초대 코드의 「지우기」). */
export function retryKeyLabel(mac = isMac()): string {
  return mac ? 'delete' : 'Backspace';
}
