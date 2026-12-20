import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// 게임 화면(#app·캔버스)의 실제 배치(index.html의 나머지 모양은 이 파일이 준다).
import './styles/global.css';
import { BOOT_FADE_MS, bootScreen } from './bootScreen';
import { mountBoot } from './bootTestKit';

let dom: ReturnType<typeof mountBoot>;
const part = (sel: string): HTMLElement => dom.boot.querySelector<HTMLElement>(sel)!;
const visible = (el: Element): boolean => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });

beforeEach(() => {
  dom = mountBoot();
});

afterEach(() => {
  vi.useRealTimers();
  dom.cleanup();
});

describe('첫 화면 로딩(index.html의 #boot)', () => {
  it('없는 문서(개발용 lab 페이지·시험)에서는 없음 — 부르는 쪽은 ?.로 건너뛴다', () => {
    dom.cleanup();
    expect(bootScreen()).toBeUndefined();
    dom = mountBoot();
    expect(bootScreen()).toBeDefined();
    // 같은 요소면 같은 것(걷는 타이머를 나눠 갖는다).
    expect(bootScreen()).toBe(bootScreen());
  });

  it('처음: 페이지 배경색 판 위에 로고와 막대, 상태 문구는 읽어 주기만 한다. 게임(#app) 위에 서되 마우스는 통과시킨다', () => {
    expect(visible(dom.boot)).toBe(true);
    expect(getComputedStyle(dom.boot).backgroundColor).toBe('rgb(5, 7, 11)');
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
    const anims = dom.boot.getAnimations({ subtree: true });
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

  it('색·두께는 키트 값(빨강 --redline, 길 --hair), 막대 두께는 max(2px, 2u)', () => {
    const bar = part('.boot-bar');
    expect(getComputedStyle(bar).backgroundColor).toBe('rgba(244, 245, 241, 0.14)');
    expect(getComputedStyle(bar, '::after').backgroundColor).toBe('rgb(255, 59, 48)');
    // 화면 단위 --u(px): #boot 안에서 1000u를 잰다.
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;width:calc(1000 * var(--u));height:0';
    dom.boot.append(probe);
    const u = probe.getBoundingClientRect().width / 1000;
    probe.remove();
    expect(bar.getBoundingClientRect().height).toBeCloseTo(Math.max(2, 2 * u), 1);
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
    expect(getComputedStyle(dom.boot).backgroundColor).toBe('rgb(5, 7, 11)');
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
    // 주 글자색(--paper) — 보조색이면 실패 화면에서 묻힌다.
    expect(getComputedStyle(status).color).toBe('rgb(244, 245, 241)');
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

  it('게임 스크립트가 돌기 시작했다고 적는다(index.html의 오류 지킴이가 그 뒤의 오류는 main.ts에 맡긴다)', () => {
    expect(dom.boot.dataset.run).toBeUndefined();
    bootScreen()!.running();
    expect(dom.boot.dataset.run).toBe('1');
  });
});
