import { describe, expect, it, vi } from 'vitest';
import { drawAnyway, drawsAnyway, drawsInSoftware, probeGraphics } from './graphics';

describe('drawsInSoftware — 그래픽카드 없이 그리는 브라우저를 이름으로 가린다', () => {
  // 앞의 둘은 그래픽카드 없는 윈도우의 크롬 · 엣지 159에서 읽은 그대로다(2026-12-29, GitHub Actions). 첫째가 기본, 둘째는 D3D로 그리게 했을 때.
  it.each([
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)',
    'ANGLE (Mesa, llvmpipe (LLVM 15.0.7, 256 bits), OpenGL 4.5)',
    'llvmpipe, or similar',
  ])('%s', (name) => {
    expect(drawsInSoftware(name)).toBe(true);
  });

  // 진짜 그래픽카드를 잘못 가려내면 멀쩡한 PC가 게임 앞에서 막힌다.
  it.each([
    'ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)',
    'Apple GPU',
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Microsoft, D3D12 (NVIDIA GeForce GTX 1650), OpenGL 4.6)',
    'ANGLE (Google, Vulkan 1.3.0 (NVIDIA GeForce GTX 1650 (0x00001F82)), NVIDIA driver)',
    'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)',
    'NVIDIA GeForce GTX 980, or similar',
    'WebKit WebGL',
    '',
  ])('그래픽카드이거나 알 수 없음: %s', (name) => {
    expect(drawsInSoftware(name)).toBe(false);
  });
});

describe('probeGraphics — 문맥 하나를 만들어 보고 바로 놓는다', () => {
  const UNMASKED = 0x9246;
  function fakeDoc(gl: () => unknown): Pick<Document, 'createElement'> {
    return { createElement: (() => ({ getContext: (kind: string) => (kind === 'webgl2' ? gl() : null) })) as unknown as Document['createElement'] };
  }
  /** masked = 그냥 물었을 때의 이름, real = 확장으로 물었을 때의 이름(없으면 확장이 없는 브라우저). */
  const context = (masked: string, real?: string, lost = vi.fn()) => ({
    RENDERER: 0x1f01,
    getParameter: (what: number) => (what === UNMASKED ? real : masked),
    getExtension: (n: string) => (n === 'WEBGL_lose_context' ? { loseContext: lost } : n === 'WEBGL_debug_renderer_info' && real !== undefined ? { UNMASKED_RENDERER_WEBGL: UNMASKED } : null),
  });

  it('그래픽카드로 그리면 card, 이름이 소프트웨어면 software — 시험한 문맥은 놓아 준다', () => {
    const lost = vi.fn();
    expect(probeGraphics(fakeDoc(() => context('WebKit WebGL', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)', lost)))).toBe('card');
    expect(lost).toHaveBeenCalledTimes(1);
    expect(probeGraphics(fakeDoc(() => context('WebKit WebGL', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)')))).toBe('software');
  });

  it('그냥 물어도 진짜 이름을 말하는 브라우저(파이어폭스)에서는 확장을 부르지 않는다: 부르면 콘솔에 폐기 예정 경고가 남는다', () => {
    const asked = vi.fn();
    const firefox = (name: string) => ({ ...context(name), getExtension: (n: string) => (asked(n), null) });
    expect(probeGraphics(fakeDoc(() => firefox('llvmpipe, or similar')))).toBe('software');
    expect(probeGraphics(fakeDoc(() => firefox('Apple M1, or similar')))).toBe('card');
    expect(asked).not.toHaveBeenCalledWith('WEBGL_debug_renderer_info');
  });

  it('WebGL2 문맥을 못 만들거나 만들다 던지면 none', () => {
    expect(probeGraphics(fakeDoc(() => null))).toBe('none');
    expect(
      probeGraphics(
        fakeDoc(() => {
          throw new Error('막힘');
        }),
      ),
    ).toBe('none');
  });
});

describe('「그래도 열기」를 누른 탭에서는 다시 묻지 않는다', () => {
  const store = (): Pick<Storage, 'getItem' | 'setItem'> => {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
  };

  it('랜딩에서 누르면 이어 열리는 게임도 안다', () => {
    const s = store();
    expect(drawsAnyway(() => s)).toBe(false);
    drawAnyway(() => s);
    expect(drawsAnyway(() => s)).toBe(true);
  });

  it('저장소가 막힌 브라우저에서도 던지지 않는다(한 번 더 묻는다)', () => {
    const blocked = (): never => {
      throw new Error('막힘');
    };
    expect(() => drawAnyway(blocked)).not.toThrow();
    expect(drawsAnyway(blocked)).toBe(false);
  });
});
