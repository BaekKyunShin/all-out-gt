import { test as base, type BrowserContext, type Page } from '@playwright/test';

/** 그래픽카드 없는 윈도우의 크롬이 말하는 이름(2026-12-29에 읽은 그대로). */
export const SOFTWARE = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';

/** 페이지에 보이는 그래픽 장치의 이름만 바꾼다(그리는 것은 그대로다). 게임은 이 이름으로 그래픽카드가 있는지 가린다(src/app/graphics.ts). */
export const pretendGraphics = (to: Pick<BrowserContext | Page, 'addInitScript'>, name: string) =>
  to.addInitScript((name) => {
    const { prototype } = WebGL2RenderingContext, get = prototype.getParameter;
    const UNMASKED_RENDERER_WEBGL = 0x9246;
    prototype.getParameter = function (this: WebGL2RenderingContext, what: number) {
      return what === UNMASKED_RENDERER_WEBGL || what === this.RENDERER ? name : get.call(this, what);
    };
  }, name);

/** 여는 페이지마다 그래픽카드가 있는 PC로 보이는 test: CPU로 그리는 CI에서도 「게임 시작」이 「그래픽 가속이 꺼져 있습니다」에서 멈추지 않는다. */
export const test = base.extend<object, object>({
  browser: [
    async ({ browser }, use) => {
      const open = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await open(options);
        await pretendGraphics(context, '시험용 그래픽카드');
        return context;
      };
      await use(browser);
      browser.newContext = open;
    },
    { scope: 'worker', timeout: 0 },
  ],
});
