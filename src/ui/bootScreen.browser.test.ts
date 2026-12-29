import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
// 게임 화면(#app·캔버스)의 실제 배치(index.html의 나머지 모양은 이 파일이 준다).
import './styles/global.css';
import { BOOT_FADE_MS, bootScreen, gameStyled } from './bootScreen';
import { errorGuard, mountBoot } from './bootTestKit';
import { SOFTWARE_NOTICE } from './copy';
import { SceneVeil } from './sceneVeil';

let dom: ReturnType<typeof mountBoot>;
const part = (sel: string): HTMLElement => dom.boot.querySelector<HTMLElement>(sel)!;
const visible = (el: Element): boolean => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
/** 화면 단위 --u(px): #boot 안에서 1000u를 잰다. */
function unit(): number {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;width:calc(1000 * var(--u));height:0';
  dom.boot.append(probe);
  const u = probe.getBoundingClientRect().width / 1000;
  probe.remove();
  return u;
}
/** 실패 안내의 첫 줄(주 문장) 꼴: 굵기 600 · max(16px, 20u) · 주 글자색(--paper). */
function expectLead(el: HTMLElement): void {
  const cs = getComputedStyle(el);
  expect(cs.fontWeight).toBe('600');
  expect(parseFloat(cs.fontSize)).toBeCloseTo(Math.max(16, 20 * unit()), 1);
  expect(cs.color).toBe('rgb(244, 245, 241)');
}

beforeEach(() => {
  dom = mountBoot();
});

afterEach(() => {
  vi.useRealTimers();
  dom.cleanup();
});

const initialViewport = { width: window.innerWidth, height: window.innerHeight };
afterAll(() => page.viewport(initialViewport.width, initialViewport.height));

describe('첫 화면 로딩(index.html의 #boot)', () => {
  it('없는 문서(개발용 lab 페이지·시험)에서는 없음 — 부르는 쪽은 ?.로 건너뛴다', () => {
    dom.cleanup();
    expect(bootScreen()).toBeUndefined();
    dom = mountBoot();
    expect(bootScreen()).toBeDefined();
    // 같은 요소면 같은 것(걷는 타이머를 나눠 갖는다).
    expect(bootScreen()).toBe(bootScreen());
  });

  it('처음: 타이틀 화면과 같은 그늘(왼쪽 아래 모서리) 위에 로고와 막대, 상태 문구는 읽어 주기만 한다. 게임(#app) 위에 서되 마우스는 통과시킨다', () => {
    expect(visible(dom.boot)).toBe(true);
    // 판은 그늘뿐(뒤 사진이 보인다 — 사진이 오기 전에는 페이지 배경). 값이 타이틀 그늘과 같은지는 bootArt.test.ts.
    expect(getComputedStyle(dom.boot).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(dom.boot).backgroundImage).toMatch(/^radial-gradient\(.+\), linear-gradient\(/);
    expect(visible(part('.boot-mark img'))).toBe(true);
    expect(visible(part('.boot-bar'))).toBe(true);
    const status = part('.boot-status');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('불러오는 중');
    expect(status.getBoundingClientRect().width).toBeLessThanOrEqual(1);

    const img = part('.boot-mark img').getBoundingClientRect();
    const x = img.left + img.width / 2;
    const y = img.top + img.height / 2;
    // 마우스는 통과(타이틀의 「어디를 눌러도 시작」이 그대로 받는다).
    expect(dom.boot.contains(document.elementFromPoint(x, y))).toBe(false);
    // 잠깐 잡히게 해서 쌓인 순서를 본다: 게임 캔버스보다 위.
    dom.boot.style.pointerEvents = 'auto';
    const stack = document.elementsFromPoint(x, y);
    dom.boot.style.pointerEvents = '';
    const canvas = dom.app.querySelector('canvas')!;
    expect(stack.indexOf(dom.boot)).toBeGreaterThanOrEqual(0);
    expect(stack.indexOf(dom.boot)).toBeLessThan(stack.indexOf(canvas));
  });

  it('막대는 transform만 움직인다(합성기가 돌려 무거운 시작 동안에도 멈추지 않는다 — 폭·위치를 움직이면 주 스레드를 기다린다)', () => {
    const anims = dom.boot.getAnimations({ subtree: true }).filter((a) => (a.effect as KeyframeEffect).pseudoElement === '::after');
    expect(anims.length).toBe(1);
    const props = new Set(
      (anims[0]!.effect as KeyframeEffect)
        .getKeyframes()
        .flatMap((k) => Object.keys(k))
        .filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)),
    );
    expect([...props]).toEqual(['transform']);
    // 기울임 없음(가로 이동만).
    const after = getComputedStyle(part('.boot-bar'), '::after');
    const m = new DOMMatrix(after.transform);
    expect([m.b, m.c]).toEqual([0, 0]);
    // 고른 속도로 흐른다: 양 끝에서 머물면(ease) 멈춘 순간이 「5%에서 멈춘 진행률」로 읽힌다.
    expect(after.animationTimingFunction).toBe('linear');
    expect(after.animationDuration).toBe('1.6s');
  });

  it('길어질 때만 막대 오른쪽에 한 줄: 5초 뒤에 투명도만 바꿔 드러난다(합성기가 띄운다 — 주 스레드가 굳은 동안에도). 안내가 뜨면 물러난다', () => {
    const line = part('.boot-slow');
    expect(line.textContent).toBe('조금만 더 기다려 주세요');
    expect(getComputedStyle(line).opacity).toBe('0');
    const [anim] = line.getAnimations() as CSSAnimation[];
    const effect = anim!.effect as KeyframeEffect;
    expect(effect.getTiming()).toMatchObject({ delay: 5000, duration: 400, fill: 'both' });
    expect([...new Set(effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k))).toEqual(['opacity']);
    anim!.finish();
    expect(getComputedStyle(line).opacity).toBe('1');
    // 막대와 같은 높이, 막대 오른쪽
    const bar = part('.boot-bar').getBoundingClientRect(), at = line.getBoundingClientRect();
    expect(at.left).toBeGreaterThan(bar.right);
    expect(at.top + at.height / 2).toBeCloseTo(bar.top + bar.height / 2, 0);
    // 타이틀이 로고를 넘겨받은 뒤에도 막대와 함께 남는다
    bootScreen()!.handOffLogo();
    expect(visible(line)).toBe(true);
    bootScreen()!.fail();
    expect(visible(line)).toBe(false);
  });

  it.each([
    [1920, 1080],
    [1093, 490],
    [800, 600],
  ] as const)('%i×%i: 그 한 줄은 줄바꿈 없이 화면 안에 든다', async (w, h) => {
    await page.viewport(w, h);
    const line = part('.boot-slow'), at = line.getBoundingClientRect();
    expect(at.right).toBeLessThan(w);
    expect(at.height).toBeLessThan(parseFloat(getComputedStyle(line).fontSize) * 1.6);
  });

  it('색은 키트 빨강(--redline)과 사진 위에서도 보이는 길(종이색 0.32), 막대 두께는 max(6px, 8u)', () => {
    const bar = part('.boot-bar');
    expect(getComputedStyle(bar).backgroundColor).toBe('rgba(244, 245, 241, 0.32)');
    expect(getComputedStyle(bar, '::after').backgroundColor).toBe('rgb(255, 59, 48)');
    expect(bar.getBoundingClientRect().height).toBeCloseTo(Math.max(6, 8 * unit()), 1);
  });

  it('막대는 로고 왼쪽 끝(조작 안내 정렬선)에서 GT 판 아래 모서리(로고 폭의 오른쪽 7.88% 안)까지 — 그보다 나가지 않는다', () => {
    const img = part('.boot-mark img').getBoundingClientRect();
    const bar = part('.boot-bar').getBoundingClientRect();
    expect(bar.left).toBeCloseTo(img.left, 1);
    expect(bar.right).toBeLessThanOrEqual(img.right - img.width * 0.0788 + 0.01);
    expect(bar.right).toBeGreaterThan(img.right - img.width * 0.0788 - 2);
  });

  it('타이틀이 로고를 넘겨받으면(한 번만) 로고와 배경판을 내주고 막대만 남는다', () => {
    const boot = bootScreen()!;
    expect(boot.handOffLogo()).toBe(true);
    expect(visible(part('.boot-mark img'))).toBe(false);
    expect(visible(part('.boot-bar'))).toBe(true);
    expect(getComputedStyle(dom.boot).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(dom.boot).backgroundImage).toBe('none');
    // 로고 자리는 그대로 잰다(타이틀 로고와 자리를 견주는 시험이 쓴다).
    expect(part('.boot-mark img').getBoundingClientRect().width).toBeGreaterThan(100);
    expect(boot.handOffLogo()).toBe(false);
  });

  it('걷기: 서서히 흐려진 뒤 숨는다(지우지 않는다 — 다시 띄울 수 있다). 여러 번 불러도 한 번, 걷는 중이면 넘겨받을 로고가 없다', () => {
    vi.useFakeTimers();
    const boot = bootScreen()!;
    boot.finish();
    expect(dom.boot.classList.contains('is-out')).toBe(true);
    expect(getComputedStyle(dom.boot).transitionProperty).toBe('opacity');
    expect(boot.handOffLogo()).toBe(false);
    boot.finish();
    vi.advanceTimersByTime(BOOT_FADE_MS - 1);
    expect(dom.boot.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(dom.boot.hidden).toBe(true);
    expect(visible(dom.boot)).toBe(false);
    expect(dom.boot.isConnected).toBe(true);
    expect(dom.boot.getAnimations({ subtree: true })).toHaveLength(0);
  });

  it('바로 숨기기(hud=0 캡처): 흐려지는 동안도 없이 곧바로', () => {
    bootScreen()!.drop();
    expect(dom.boot.hidden).toBe(true);
    expect(visible(dom.boot)).toBe(false);
  });

  it('다시 띄우기(품질을 바꿔 다시 열기 직전): 숨었거나 걷는 중이었어도 처음 모습(로고·배경판·막대)으로 — 걷던 타이머가 다시 숨기지 않는다', () => {
    vi.useFakeTimers();
    const boot = bootScreen()!;
    boot.handOffLogo();
    boot.finish();
    boot.show();
    vi.advanceTimersByTime(BOOT_FADE_MS * 2);
    expect(dom.boot.hidden).toBe(false);
    expect(dom.boot.className).toBe('');
    expect(visible(part('.boot-mark img'))).toBe(true);
    expect(getComputedStyle(dom.boot).backgroundImage).toMatch(/^radial-gradient\(/);
    boot.drop();
    boot.show();
    expect(visible(dom.boot)).toBe(true);
    expect(boot.handOffLogo()).toBe(true);
  });

  it('시작하지 못하면: 막대를 멈추고(지우고) 그 자리에 안내 한 줄 — 걷는 중·숨은 뒤여도 다시 보이게. 그 뒤에는 넘겨주거나 걷지 않는다', () => {
    vi.useFakeTimers();
    const boot = bootScreen()!;
    boot.drop();
    boot.fail();
    expect(visible(dom.boot)).toBe(true);
    expect(visible(part('.boot-mark img'))).toBe(true);
    expect(visible(part('.boot-bar'))).toBe(false);
    expect(dom.boot.getAnimations({ subtree: true })).toHaveLength(0);
    const status = part('.boot-status');
    expect(status.textContent).toBe('게임을 불러오지 못했습니다. 새로 고침해 주세요');
    expect(status.getBoundingClientRect().width).toBeGreaterThan(100);
    expect(getComputedStyle(status).fontStyle).toBe('normal');
    // 한 줄짜리 안내는 첫 줄 꼴 그대로(주 글자색 — 보조색이면 실패 화면에서 묻힌다).
    expectLead(status);
    expect(status.querySelector('.boot-sub')).toBeNull();
    expect(boot.handOffLogo()).toBe(false);
    boot.finish();
    vi.advanceTimersByTime(BOOT_FADE_MS * 2);
    expect(visible(dom.boot)).toBe(true);
  });

  it('WebGL2를 못 쓰는 브라우저라서 시작하지 못했으면: 새로 고침 대신 브라우저 안내(랜딩 안내 시트와 같은 뜻) — 문장마다 한 줄, 낱말을 쪼개지 않는다', () => {
    const boot = bootScreen()!;
    boot.fail('webgl');
    const status = part('.boot-status');
    expect(status.textContent).toBe('이 브라우저는 3D 화면을 지원하지 않습니다\n크롬·엣지·사파리 최신 버전에서 열어 주세요\n그래픽 가속이 꺼져 있다면 브라우저 설정에서 켜 주세요');
    expect(visible(status)).toBe(true);
    expect(visible(part('.boot-bar'))).toBe(false);
    const r = status.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(status).lineHeight);
    expect(r.height).toBeGreaterThan(lineHeight * 1.5);
    expect(r.right).toBeLessThanOrEqual(window.innerWidth);
    expect(getComputedStyle(status).wordBreak).toBe('keep-all');
  });

  it('여러 줄 안내는 위계가 있다: 첫 줄(무엇이 안 되나)만 굵고 크게, 나머지 줄(어떻게 하나)은 보조 글자색(--mute 값)·본문 크기로 그 아래', () => {
    bootScreen()!.fail('webgl');
    const status = part('.boot-status');
    expectLead(status);
    const subs = [...status.querySelectorAll<HTMLElement>('.boot-sub')];
    expect(subs.map((s) => s.textContent)).toEqual(['크롬·엣지·사파리 최신 버전에서 열어 주세요', '그래픽 가속이 꺼져 있다면 브라우저 설정에서 켜 주세요']);
    for (const sub of subs) {
      const cs = getComputedStyle(sub);
      expect(cs.color).toBe('rgba(244, 245, 241, 0.72)');
      expect(cs.fontWeight).toBe('500');
      expect(parseFloat(cs.fontSize)).toBeCloseTo(Math.max(14, 16 * unit()), 1);
    }
    // 첫 줄은 혼자 한 줄, 나머지는 그 아래로 차례로.
    const lead = parseFloat(getComputedStyle(status).lineHeight);
    expect(subs[0]!.getBoundingClientRect().top - status.getBoundingClientRect().top).toBeGreaterThanOrEqual(lead * 0.95);
    expect(subs[1]!.getBoundingClientRect().top).toBeGreaterThanOrEqual(subs[0]!.getBoundingClientRect().bottom - 0.5);
  });

  it('다른 까닭도 같은 틀로 알린다(tell): 첫 줄은 무슨 일인가, 나머지는 어떻게 하나 — 숨은 뒤여도 다시 보인다', () => {
    const boot = bootScreen()!;
    boot.drop();
    boot.tell(['그래픽 장치가 멈췄습니다', { keys: ['Ctrl', 'R'], label: '새로 고침' }]);
    const status = part('.boot-status');
    expect(visible(status)).toBe(true);
    expect(visible(dom.app.querySelector('#boot-art')!)).toBe(true);
    expect(visible(part('.boot-bar'))).toBe(false);
    expectLead(status);
    // 할 일이 키 누르기면 글이 아니라 키캡으로, 첫 줄과 같은 크기와 색이다: 사진과 로고가 로딩 화면과 같아, 흐린 작은 글이면 기다리는 화면으로 읽힌다
    expect(status.textContent).toBe('그래픽 장치가 멈췄습니다\nCtrl R 새로 고침');
    const keys = status.querySelector<HTMLElement>('.boot-keys')!;
    expect([...keys.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(['Ctrl', 'R']);
    expect([getComputedStyle(keys).color, getComputedStyle(keys).fontSize]).toEqual([getComputedStyle(status).color, getComputedStyle(status).fontSize]);
    expect(status.querySelector('button')).toBeNull();
  });

  it('권하지 않는 길은 글 아래 얇은 테두리 단추 하나: 저절로 포커스하지 않아 무심코 친 Enter로 열리지 않고, 한 번만 듣는다', async () => {
    const boot = bootScreen()!, run = vi.fn();
    boot.tell(['그래픽 가속이 꺼져 있습니다', '브라우저 설정에서 켜 주세요'], { label: '그래도 열기', run });
    const act = part('button');
    expect(act.textContent).toBe('그래도 열기');
    expect(document.activeElement).not.toBe(act);
    await userEvent.keyboard('{Enter}');
    expect(run).not.toHaveBeenCalled();
    expect(getComputedStyle(act).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(act, '::before').content).toBe('none');
    expect(act.getBoundingClientRect().top).toBeGreaterThanOrEqual(part('.boot-sub').getBoundingClientRect().bottom);
    // 로딩 화면은 마우스를 통과시키지만 단추는 눌린다
    const r = act.getBoundingClientRect();
    expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)).toBe(act);
    await userEvent.keyboard('{Tab}{Enter}');
    act.click();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each([
    [1920, 1080],
    [1280, 720],
    [1093, 490],
    [800, 600],
  ] as const)('%i×%i: 단추까지 화면 안에 든다 — 자리가 모자란 만큼 로고가 올라가고, 로고와 글은 겹치지 않는다', async (w, h) => {
    await page.viewport(w, h);
    const stood = part('.boot-mark img').getBoundingClientRect().top;
    bootScreen()!.tell(['그래픽 가속이 꺼져 있습니다', ...SOFTWARE_NOTICE.lines], { label: SOFTWARE_NOTICE.act, run: () => undefined });
    const logo = part('.boot-mark img').getBoundingClientRect(), act = part('button').getBoundingClientRect();
    expect(act.bottom).toBeLessThanOrEqual(h - 60 * unit());
    expect(logo.top).toBeGreaterThan(0);
    expect(logo.top).toBeLessThan(stood);
    expect(part('.boot-status').getBoundingClientRect().top).toBeGreaterThanOrEqual(logo.bottom);
  });

  it('안내를 거두고 다시 띄우면(show) 단추도 사라지고 막대가 흐른다', () => {
    const boot = bootScreen()!;
    const stood = part('.boot-mark img').getBoundingClientRect().top;
    boot.tell(['그래픽 가속이 꺼져 있습니다'], { label: '그래도 열기', run: () => undefined });
    boot.show();
    expect(part('.boot-mark img').getBoundingClientRect().top).toBe(stood);
    expect(dom.boot.querySelector('button')).toBeNull();
    expect(part('.boot-status').textContent).toBe('불러오는 중');
    expect(visible(part('.boot-bar'))).toBe(true);
  });

  it('지킴이가 붙인 한 줄 안내(게임 스크립트를 받지 못함)도 첫 줄 꼴', () => {
    errorGuard()({ target: window });
    expectLead(part('.boot-status'));
  });

  it('게임과 상관없는 창 오류로 지킴이가 실패를 붙였어도, 게임 스크립트가 돌기 시작하면(running) 서 있는 로딩 화면으로 돌아오고 그 뒤 넘겨주기·걷기를 평소대로 한다', () => {
    vi.useFakeTimers();
    const status = part('.boot-status');
    errorGuard()({ target: window });
    expect(dom.boot.classList.contains('is-failed')).toBe(true);
    expect(status.textContent).toBe('게임을 불러오지 못했습니다. 새로 고침해 주세요');
    const boot = bootScreen()!;
    boot.running();
    expect(dom.boot.className).toBe('');
    expect(status.textContent).toBe('불러오는 중');
    expect(status.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(visible(part('.boot-bar'))).toBe(true);
    expect(dom.boot.getAnimations({ subtree: true })).toHaveLength(2); // 막대 · 길어질 때의 한 줄
    // 그 뒤 지킴이는 오류를 보지 않는다.
    errorGuard()({ target: window });
    expect(dom.boot.className).toBe('');
    expect(boot.handOffLogo()).toBe(true);
    boot.releaseArt();
    expect(dom.app.querySelector('#boot-art')!.classList.contains('is-out')).toBe(true);
    boot.finish();
    vi.advanceTimersByTime(BOOT_FADE_MS);
    expect(dom.boot.hidden).toBe(true);
  });

  it('스크립트가 아닌 것(그림 · 아이콘 · 스타일시트)을 못 받은 것은 지킴이가 실패로 치지 않는다: 확장 프로그램이 넣은 스타일시트가 막혀도 게임은 연다', () => {
    const guard = errorGuard();
    for (const rel of ['icon', 'preload', 'modulepreload', 'stylesheet']) guard({ target: Object.assign(document.createElement('link'), { rel }) });
    guard({ target: document.createElement('img') });
    expect(dom.boot.className).toBe('');
  });

  // CSS를 못 받은 것을 알리는 때는 브라우저마다 다르다(사파리는 게임 스크립트를 먼저 돌린다) → 오류를 기다리지 않고 입혀진 모습을 본다.
  it('게임 CSS가 입혀졌는지 안다', () => {
    expect(gameStyled()).toBe(true);
    const bare = document.createElement('iframe');
    document.body.append(bare);
    expect(gameStyled(bare.contentDocument!)).toBe(false);
    bare.remove();
  });

  it('시작하지 못했다가 다시 띄우면(show) 상태 문구도 처음 문구로', () => {
    const boot = bootScreen()!;
    boot.fail('webgl');
    boot.show();
    expect(part('.boot-status').textContent).toBe('불러오는 중');
  });

  it('게임 스크립트가 돌기 시작했다고 적는다(index.html의 오류 지킴이가 그 뒤의 오류는 main.ts에 맡긴다)', () => {
    expect(dom.boot.dataset.run).toBeUndefined();
    bootScreen()!.running();
    expect(dom.boot.dataset.run).toBe('1');
  });
});

describe('로딩 화면 사진(index.html의 #boot-art)', () => {
  const art = (): HTMLElement => dom.app.querySelector<HTMLElement>('#boot-art')!;
  const img = (): HTMLImageElement => art().querySelector('img')!;

  it('화면을 꽉 채우고(cover), 캔버스·장면 가림막 위·메뉴(#ui-root) 아래에 선다 — 마우스는 통과시킨다', () => {
    const canvas = dom.app.querySelector('canvas')!;
    // 장면 가림막은 캔버스 바로 뒤에 붙는다(그래서 사진 아래).
    const veil = new SceneVeil(canvas);
    expect(visible(art())).toBe(true);
    const r = img().getBoundingClientRect();
    expect([r.left, r.top, r.width, r.height]).toEqual([0, 0, window.innerWidth, window.innerHeight]);
    expect(getComputedStyle(img()).objectFit).toBe('cover');

    const x = window.innerWidth * 0.7;
    const y = window.innerHeight * 0.3;
    expect(document.elementFromPoint(x, y)).toBe(canvas);
    // 잠깐 잡히게 해서 쌓인 순서를 본다(앞에 있을수록 위).
    const uiRoot = dom.app.querySelector<HTMLElement>('#ui-root')!;
    const veilEl = document.querySelector<HTMLElement>('.scene-veil')!;
    const layers = [dom.boot, art(), uiRoot, veilEl];
    for (const el of layers) el.style.pointerEvents = 'auto';
    const stack = document.elementsFromPoint(x, y);
    for (const el of layers) el.style.pointerEvents = '';
    const at = (el: Element): number => stack.indexOf(el);
    for (const el of [uiRoot, img(), veilEl, canvas]) expect(at(el)).toBeGreaterThanOrEqual(0);
    expect(at(uiRoot)).toBeLessThan(at(img()));
    expect(at(img())).toBeLessThan(at(veilEl));
    expect(at(veilEl)).toBeLessThan(at(canvas));
    // 로딩 화면(그늘·로고·막대)은 사진 위.
    expect(at(dom.boot)).toBeLessThan(at(uiRoot));
    veil.remove();
  });

  it.each([
    [1440, 900, '62% 55%'],
    [1920, 1080, '62% 55%'],
    [2560, 1080, '62% 55%'],
    [1024, 768, '62% 55%'],
    [1280, 1024, '70% 55%'],
  ] as const)('%i×%i: 차가 잘리지 않게 맞추는 자리 %s(1.3:1보다 좁으면 더 오른쪽)', async (w, h, pos) => {
    await page.viewport(w, h);
    expect(getComputedStyle(img()).objectPosition).toBe(pos);
  });

  it('받는 중(is-wait)에는 숨기고, 다 받으면 그대로 — 늦게 온 사진(is-late)만 0.2초에 서서히 나타난다(투명도만)', () => {
    expect(art().getAnimations({ subtree: true })).toHaveLength(0);
    art().classList.add('is-wait');
    expect(visible(img())).toBe(false);
    art().classList.remove('is-wait');
    expect(visible(img())).toBe(true);
    expect(art().getAnimations({ subtree: true })).toHaveLength(0);
    art().classList.add('is-late');
    const anims = art().getAnimations({ subtree: true });
    expect(anims).toHaveLength(1);
    const effect = anims[0]!.effect as KeyframeEffect;
    expect(effect.target).toBe(img());
    expect(effect.getTiming().duration).toBe(200);
    const props = new Set(effect.getKeyframes().flatMap((k) => Object.keys(k)).filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)));
    expect([...props]).toEqual(['opacity']);
    expect(effect.getKeyframes()[0]!.opacity).toBe('0');
  });
});

describe('사진 걷기·다시 띄우기(BootScreen)', () => {
  const art = (): HTMLElement => dom.app.querySelector<HTMLElement>('#boot-art')!;

  it('장면이 밝아지기 시작하면(releaseArt) 0.3초에 서서히 빠진 뒤 숨는다 — 여러 번 불러도 한 번, 로딩 화면(로고·막대)은 그대로', () => {
    vi.useFakeTimers();
    const boot = bootScreen()!;
    boot.releaseArt();
    expect(art().classList.contains('is-out')).toBe(true);
    expect(getComputedStyle(art()).transitionProperty).toBe('opacity');
    expect(getComputedStyle(art()).transitionDuration).toBe('0.3s');
    vi.advanceTimersByTime(BOOT_FADE_MS - 100);
    boot.releaseArt();
    vi.advanceTimersByTime(99);
    expect(art().hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(art().hidden).toBe(true);
    expect(visible(art())).toBe(false);
    expect(art().isConnected).toBe(true);
    // 로딩 화면은 따로 걷는다.
    expect(visible(dom.boot)).toBe(true);
    expect(dom.boot.className).toBe('');
    boot.releaseArt();
    expect(art().classList.contains('is-out')).toBe(false);
  });

  it('로고를 넘겨받거나 로딩 화면을 걷어도(finish — 밝아지기 전에 타이틀을 떠날 때) 사진은 남는다(밝아질 때까지 메뉴 뒤의 가림막)', () => {
    vi.useFakeTimers();
    const boot = bootScreen()!;
    boot.handOffLogo();
    boot.finish();
    vi.advanceTimersByTime(BOOT_FADE_MS * 2);
    expect(dom.boot.hidden).toBe(true);
    expect(visible(art())).toBe(true);
    expect(art().className).toBe('');
  });

  it('바로 숨기기(drop — hud=0 캡처)는 사진도 곧바로, 빠지던 중이어도', () => {
    vi.useFakeTimers();
    const boot = bootScreen()!;
    boot.releaseArt();
    boot.drop();
    expect(art().hidden).toBe(true);
    expect(visible(art())).toBe(false);
    expect(dom.boot.hidden).toBe(true);
  });

  it('다시 띄우기(show — 품질을 바꿔 다시 열기 직전): 숨었으면 사진도 0.2초에 서서히 다시, 빠지던 타이머가 다시 숨기지 않는다', () => {
    vi.useFakeTimers();
    const boot = bootScreen()!;
    boot.releaseArt();
    vi.advanceTimersByTime(BOOT_FADE_MS);
    expect(art().hidden).toBe(true);
    boot.show();
    expect(visible(art())).toBe(true);
    expect(art().classList.contains('is-out')).toBe(false);
    const anims = art().getAnimations({ subtree: true });
    expect(anims).toHaveLength(1);
    expect((anims[0]!.effect as KeyframeEffect).getTiming().duration).toBe(200);
    // 빠지던 중에 다시 띄우면 타이머를 멈춘다.
    boot.releaseArt();
    boot.show();
    vi.advanceTimersByTime(BOOT_FADE_MS * 2);
    expect(art().hidden).toBe(false);
    expect(art().classList.contains('is-out')).toBe(false);
  });

  it('서 있던 사진은 다시 띄워도 그대로(서서히 다시 나타나지 않는다)', () => {
    bootScreen()!.show();
    expect(art().getAnimations({ subtree: true })).toHaveLength(0);
    expect(visible(art())).toBe(true);
  });

  it('시작하지 못하면(fail) 사진은 둔다 — 빠지던 중이면 멈추고, 그 뒤에는 걷지 않는다', () => {
    vi.useFakeTimers();
    const boot = bootScreen()!;
    boot.releaseArt();
    boot.fail();
    vi.advanceTimersByTime(BOOT_FADE_MS * 2);
    expect(visible(art())).toBe(true);
    expect(art().classList.contains('is-out')).toBe(false);
    boot.releaseArt();
    vi.advanceTimersByTime(BOOT_FADE_MS * 2);
    expect(visible(art())).toBe(true);
  });

  it('사진 자리가 없는 문서(개발용 lab 페이지·시험)는 건너뛴다', () => {
    vi.useFakeTimers();
    art().remove();
    const boot = bootScreen()!;
    expect(() => {
      boot.releaseArt();
      boot.drop();
      boot.show();
      boot.fail();
    }).not.toThrow();
    expect(visible(dom.boot)).toBe(true);
  });
});
