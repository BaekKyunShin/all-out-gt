/**
 * 이 기기에서 게임을 바로 할 수 있는지. 판정 규칙은 site/index.html과 게임 index.html 머리의 인라인 스크립트와 같다
 * (그리기 전에 html[data-platform]을 정해 버튼 문구가 늦게 바뀌지 않게, 휴대폰에서 연 초대는 게임 대신 안내로 보내게 한다).
 * 하나를 바꾸면 나머지도 바꾼다(site/invite.test.ts가 견준다).
 */
export interface Device {
  /** 키보드로 조작하는 컴퓨터로 보인다(휴대폰·터치 전용 태블릿이 아님). */
  canPlay: boolean;
  /** 데이터 절약 모드이거나 느린 연결(2g·3g): 미리 받기를 하지 않는다. */
  saveData: boolean;
}

export interface DeviceSignals {
  /** matchMedia('(pointer: coarse)') */
  coarse: boolean;
  /** matchMedia('(any-pointer: fine)') — 아이패드에 트랙패드를 붙이면 참이 되어 컴퓨터로 본다. */
  anyFine: boolean;
  userAgent: string;
  saveData?: boolean;
  effectiveType?: string;
}

export function classifyDevice(s: DeviceSignals): Device {
  const touchOnly = s.coarse && !s.anyFine;
  const mobileUa = /Android.+Mobile|iPhone|iPod|Windows Phone|Mobi/i.test(s.userAgent);
  return {
    canPlay: !touchOnly && !mobileUa,
    saveData: Boolean(s.saveData) || /(^|-)(2g|3g)$/.test(s.effectiveType ?? ''),
  };
}

export function detectDevice(win: Window = window): Device {
  const conn = (win.navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return classifyDevice({
    coarse: win.matchMedia('(pointer: coarse)').matches,
    anyFine: win.matchMedia('(any-pointer: fine)').matches,
    userAgent: win.navigator.userAgent,
    saveData: conn?.saveData,
    effectiveType: conn?.effectiveType,
  });
}

let cached: boolean | undefined;
/** WebGL2 컨텍스트를 한 번 만들어 보고 바로 버린다. 페이지를 여는 순간이 아니라 처음 필요할 때(누를 때·한가할 때) 부른다. */
export function hasWebGL2(doc: Document = document): boolean {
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
