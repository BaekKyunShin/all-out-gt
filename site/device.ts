/** 이 기기에서 게임을 바로 할 수 있는지(키보드·마우스가 있는 컴퓨터 + WebGL2). */
export interface Device {
  /** 키보드로 조작하는 컴퓨터로 보인다(휴대폰·터치 전용 태블릿이 아님). */
  canPlay: boolean;
  webgl2: boolean;
  /** 데이터 절약 모드이거나 느린 연결: 미리 받기를 하지 않는다. */
  saveData: boolean;
}

export function detectDevice(win: Window = window): Device {
  const mq = (q: string): boolean => win.matchMedia(q).matches;
  const ua = win.navigator.userAgent;
  // 터치만 있는 기기(휴대폰·태블릿). 아이패드에 트랙패드를 붙이면 any-pointer: fine이 되어 컴퓨터로 본다.
  const touchOnly = mq('(pointer: coarse)') && !mq('(any-pointer: fine)');
  const mobileUa = /Android.+Mobile|iPhone|iPod|Windows Phone|Mobi/i.test(ua);
  const conn = (win.navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return {
    canPlay: !touchOnly && !mobileUa,
    webgl2: hasWebGL2(win.document),
    saveData: Boolean(conn?.saveData) || /(^|-)2g$/.test(conn?.effectiveType ?? ''),
  };
}

let cached: boolean | undefined;
/** WebGL2 컨텍스트를 한 번 만들어 보고 바로 버린다. */
export function hasWebGL2(doc: Document): boolean {
  if (cached !== undefined) return cached;
  try {
    const gl = doc.createElement('canvas').getContext('webgl2');
    cached = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    cached = false;
  }
  return cached;
}
