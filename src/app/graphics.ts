/**
 * 이 브라우저가 3D를 무엇으로 그리나. 랜딩(「게임 시작」을 누를 때)과 게임(무거운 시작 전)이 같이 쓴다.
 * - card: 그래픽카드(내장 그래픽도).
 * - software: 그래픽 가속이 꺼졌거나 드라이버가 막힌 PC. 요즘 브라우저는 3D를 막지 않고 CPU로 그려 준다 — 1분 가까이 불러온 뒤 1초에 한 장도 못 그린다.
 * - none: WebGL2가 없다(시작하지 못한다).
 */
export type Graphics = 'card' | 'software' | 'none';

/**
 * CPU로 그리는 렌더러의 이름: 크롬 · 엣지의 대체 그리기 · 윈도우(D3D)의 대체 그리기 · 리눅스(Mesa).
 * 이름을 확실히 아는 것만 둔다: 진짜 그래픽카드를 잘못 가려내면 멀쩡한 PC가 게임 앞에서 막힌다.
 */
const SOFTWARE = /SwiftShader|Microsoft Basic Render|llvmpipe/i;

export const drawsInSoftware = (name: string): boolean => SOFTWARE.test(name);

/** 진짜 이름을 감춘 브라우저가 대는 이름. */
const MASKED = 'WebKit WebGL';

/** WebGL2 문맥 하나를 만들어 이름을 읽고 바로 놓는다(맥에서 4ms). */
export function probeGraphics(doc: Pick<Document, 'createElement'> = document): Graphics {
  try {
    const gl = doc.createElement('canvas').getContext('webgl2');
    if (!gl) return 'none';
    let name = String(gl.getParameter(gl.RENDERER));
    // 크롬과 사파리는 확장으로 물어야 진짜 이름을 말한다. 파이어폭스는 그냥 말하고, 확장을 부르면 콘솔에 폐기 예정 경고를 남긴다.
    if (name === MASKED) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) name = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return drawsInSoftware(name) ? 'software' : 'card';
  } catch {
    return 'none';
  }
}

let known: Graphics | undefined;
/** 한 번만 만들어 본다. 페이지를 여는 순간이 아니라 처음 필요할 때 부른다. */
export const graphics = (): Graphics => (known ??= probeGraphics());

/** 소프트웨어로 그리는 것을 알고도 열기로 했다는 표시(이 탭에서만): 랜딩에서 「그래도 열기」를 누르면 게임이 다시 묻지 않고, 새로 고쳐도 그렇다. */
const ANYWAY_KEY = 'apex-overdrive:software';
const session = (): Storage => sessionStorage;

export function drawAnyway(store: () => Pick<Storage, 'setItem'> = session): void {
  try {
    store().setItem(ANYWAY_KEY, '1');
  } catch {
    // 못 남기면 한 번 더 묻는다.
  }
}

export function drawsAnyway(store: () => Pick<Storage, 'getItem'> = session): boolean {
  try {
    return store().getItem(ANYWAY_KEY) === '1';
  } catch {
    return false;
  }
}
