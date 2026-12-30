import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { retryKeyLabel } from '../../kit/platform';
// 자리를 재는 시험이 있다: 게임과 같은 글꼴과 칸 셈(border-box)으로
import '../../styles/fonts';
import '../../styles/global.css';
import { mount, press, repeatKey, type Mounted } from './screenTestKit';

let m: Mounted;
/** 배치를 재는 시험이 창 크기를 바꾸므로 끝나면 처음 크기로 돌려놓는다. */
const initialViewport = { width: window.innerWidth, height: window.innerHeight };
beforeEach(() => {
  m = mount();
});
afterEach(() => m.dispose());
afterAll(() => page.viewport(initialViewport.width, initialViewport.height));

const item = (name: string): HTMLElement => m.$$('.k-item').find((b) => b.textContent?.startsWith(name))!;
const armed = (): string[] => m.$$('.k-item.is-armed').map((b) => b.firstChild?.textContent ?? '');

describe('일시정지 — 목록', () => {
  it('계속하기 · 다시 시작 · 트랙·차 바꾸기 · 소리 크기 · 메뉴로, 첫 포커스는 계속하기', () => {
    m.menu.show('pause');
    expect(m.$$('.k-item').map((b) => b.firstChild?.textContent)).toEqual(['계속하기', '다시 시작', '트랙·차 바꾸기', '소리 크기', '메뉴로']);
    expect(m.focused()).toBe(item('계속하기'));
    expect(m.$$('.k-plate.is-on')).toHaveLength(1);
  });

  it('계속하기 옆 한 줄은 「멈춘 자리에서 이어서」(레이스·기록 도전 같은 말)', () => {
    const hint = (): string | null | undefined => item('계속하기').querySelector('.k-item__hint')?.textContent;
    m.menu.show('pause');
    expect(hint()).toBe('멈춘 자리에서 이어서');
    m.menu.hide();
    m.raceInfo = { position: 1, total: 1, lap: 1, laps: 1, kind: 'challenge', targetMs: 92410 };
    m.menu.show('pause');
    expect(hint()).toBe('멈춘 자리에서 이어서');
  });

  it('계속하기는 바로 한다(Enter·Esc)', async () => {
    m.menu.show('pause');
    await press('{Enter}');
    expect(m.calls.resume).toBe(1);
    expect(m.menu.visible).toBe(false);
    m.menu.show('pause');
    await press('{Escape}');
    expect(m.calls.resume).toBe(2);
  });
});

describe('일시정지 — 레이스를 버리는 행동은 한 번 더', () => {
  it('다시 시작: 처음 누르면 확인 상태(경고 한 줄 + 조작 안내 줄), 한 번 더 누르면 실행', async () => {
    m.menu.show('pause');
    await press('{ArrowDown}');
    expect(item('다시 시작').textContent).toContain('같은 조건으로 처음부터');
    await press('{Enter}');
    expect(m.calls.restart).toBe(0);
    expect(m.menu.visible).toBe(true);
    expect(armed()).toEqual(['다시 시작']);
    expect(item('다시 시작').textContent).toContain('기록은 남지 않습니다');
    expect(m.$('[role="status"]')!.textContent).toContain('한 번 더 누르면 다시 시작합니다');
    expect(m.prompts()).toContain('레이스를 그만두고 다시 시작');
    expect(m.prompts()).toContain('취소');
    await press('{Enter}');
    expect(m.calls.restart).toBe(1);
    expect(m.menu.visible).toBe(false);
  });

  it('메뉴로도 같다', async () => {
    m.menu.show('pause');
    await press('{ArrowUp}');
    await press(' ');
    expect(m.calls.backToMenu).toBe(0);
    expect(armed()).toEqual(['메뉴로']);
    expect(m.prompts()).toContain('레이스를 그만두고 메뉴로');
    await press(' ');
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe('main');
  });

  it('트랙·차 바꾸기도 같다: 두 번 누르면 게임을 메뉴 배경으로 돌리고 레이스 설정을 연다(Esc는 메인으로)', async () => {
    m.menu.show('pause');
    await press('{ArrowDown}{ArrowDown}');
    expect(m.focused()).toBe(item('트랙·차 바꾸기'));
    expect(item('트랙·차 바꾸기').textContent).toContain('레이스 설정으로');
    await press('{Enter}');
    expect(armed()).toEqual(['트랙·차 바꾸기']);
    expect(m.calls.backToMenu).toBe(0);
    expect(m.$('[role="status"]')!.textContent).toBe('이 레이스 기록은 남지 않습니다.\n한 번 더 누르면 바꾸러 갑니다.');
    expect(m.prompts()).toBe('Enter그만두고 트랙·차 바꾸기↑↓취소Esc계속하기');
    await press('{Enter}');
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe('setup');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('확인 상태의 빨간 띠는 화면에 그 한 곳뿐이다', async () => {
    m.menu.show('pause');
    const red = (): number => m.$$('.mn-screen *').filter((el) => getComputedStyle(el, '::before').backgroundColor === 'rgb(255, 59, 48)').length;
    expect(red()).toBe(0);
    await press('{ArrowDown}');
    await press('{Enter}');
    expect(red()).toBe(1);
  });

  it('다른 항목으로 옮기면 확인 상태가 풀린다 — 돌아와서 한 번 누른 것으로는 실행되지 않는다', async () => {
    m.menu.show('pause');
    await press('{ArrowDown}');
    await press('{Enter}');
    expect(armed()).toEqual(['다시 시작']);
    await press('{ArrowDown}');
    expect(armed()).toEqual([]);
    expect(m.$('[role="status"]')!.textContent).toBe('');
    expect(m.prompts()).toBe('↑↓항목Enter선택Esc계속하기');
    expect(item('다시 시작').textContent).toContain('같은 조건으로 처음부터');
    await press('{ArrowUp}');
    await press('{Enter}');
    expect(m.calls.restart).toBe(0);
    expect(armed()).toEqual(['다시 시작']);
  });

  it('확인 상태에서도 Esc는 계속하기다', async () => {
    m.menu.show('pause');
    await press('{ArrowDown}');
    await press('{Enter}');
    await press('{Escape}');
    expect(m.calls.resume).toBe(1);
    expect(m.calls.restart).toBe(0);
  });

  it('꾹 누른 Enter·Space(반복 입력)로는 확인되지 않는다', async () => {
    m.menu.show('pause');
    await press('{ArrowDown}');
    await press('{Enter}');
    repeatKey('Enter');
    repeatKey('Space');
    expect(m.calls.restart).toBe(0);
    expect(armed()).toEqual(['다시 시작']);
  });

  it('마우스도 같다: 한 번 누르면 확인 상태, 한 번 더 누르면 실행, 다른 항목에 올리면 풀린다', async () => {
    m.menu.show('pause');
    await userEvent.click(item('메뉴로'));
    expect(m.calls.backToMenu).toBe(0);
    expect(armed()).toEqual(['메뉴로']);
    await userEvent.hover(item('계속하기'));
    expect(armed()).toEqual([]);
    await userEvent.click(item('메뉴로'));
    await userEvent.click(item('메뉴로'));
    expect(m.calls.backToMenu).toBe(1);
  });
});

describe('일시정지 — 소리 크기', () => {
  const steps = (): string[] => m.$$('.mn-pause__step').map((el) => el.textContent ?? '');
  const on = (): string[] => m.$$('.mn-pause__step.is-on').map((el) => el.textContent ?? '');
  const volume = (): number => m.save.data.settings.volume;

  it('값은 설정 화면과 같은 네 단계이고 저장된 값에 표시가 있다 — 고른 동안에만 보인다', async () => {
    m.save.update((d) => (d.settings.volume = 0.4));
    m.menu.show('pause');
    expect(steps()).toEqual(['끔', '작게', '보통', '크게']);
    expect(on()).toEqual(['작게']);
    const row = item('소리 크기').querySelector('.k-item__hint')!;
    for (const a of document.getAnimations()) a.finish();
    expect(getComputedStyle(row).opacity).toBe('0');
    await press('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(m.focused()).toBe(item('소리 크기'));
    await expect.poll(() => getComputedStyle(row).opacity).toBe('1');
  });

  it('←→(와 A·D)로 그 자리에서 바꾸면 바로 저장되고, 양 끝에서 멈춘다. 레이스는 멈춘 그대로', async () => {
    m.save.update((d) => (d.settings.volume = 0.8));
    m.menu.show('pause');
    await press('{ArrowDown}{ArrowDown}{ArrowDown}');
    await press('{ArrowLeft}');
    expect([volume(), on()]).toEqual([0.4, ['작게']]);
    await press('a');
    await press('{ArrowLeft}');
    expect([volume(), on()]).toEqual([0, ['끔']]);
    await press('{ArrowRight}');
    await press('d');
    await press('{ArrowRight}');
    await press('{ArrowRight}');
    expect([volume(), on()]).toEqual([1, ['크게']]);
    expect(m.focused()).toBe(item('소리 크기'));
    expect([m.calls.resume, m.calls.restart, m.calls.backToMenu]).toEqual([0, 0, 0]);
  });

  it('마우스는 값을 눌러 바꾼다. 이름이나 Enter로는 아무 일도 없다', async () => {
    m.save.update((d) => (d.settings.volume = 0.8));
    m.menu.show('pause');
    await userEvent.hover(item('소리 크기'));
    await userEvent.click(m.$$('.mn-pause__step')[0]!);
    expect([volume(), on()]).toEqual([0, ['끔']]);
    await press('{Enter}');
    expect([volume(), m.menu.visible]).toEqual([0, true]);
    expect(armed()).toEqual([]);
  });

  it('마우스를 값에 올리면 그 값이 밝아진다(누를 수 있는 칸이라고 알린다)', async () => {
    m.save.update((d) => (d.settings.volume = 0.8));
    m.menu.show('pause');
    await userEvent.hover(item('소리 크기'));
    const off = m.$$('.mn-pause__step')[0]!;
    const selected = getComputedStyle(m.$('.mn-pause__step.is-on')!).color;
    expect(getComputedStyle(off).color).not.toBe(selected);
    await userEvent.hover(off);
    expect(getComputedStyle(off).color).toBe(selected);
    expect(m.focused()).toBe(item('소리 크기'));
  });

  it('다른 항목에서는 ←→가 소리를 바꾸지 않는다', async () => {
    m.save.update((d) => (d.settings.volume = 0.8));
    m.menu.show('pause');
    await press('{ArrowLeft}');
    expect(volume()).toBe(0.8);
  });

  it('조작 안내 줄은 이 항목에서만 「←→ 값 바꾸기」(Enter 없음)', async () => {
    m.menu.show('pause');
    expect(m.prompts()).toBe('↑↓항목Enter선택Esc계속하기');
    await press('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(m.prompts()).toBe('↑↓항목←→값 바꾸기Esc계속하기');
    await press('{ArrowDown}');
    expect(m.prompts()).toBe('↑↓항목Enter선택Esc계속하기');
  });

  it.each([
    [1280, 720],
    [1024, 768],
  ] as const)('%i×%i: 값과 조작 안내 줄이 오른쪽 조작 안내 패널에 닿지 않는다', async (w, h) => {
    await page.viewport(w, h);
    m.fullscreen = true;
    m.menu.show('pause');
    await document.fonts.ready;
    expect(m.prompts()).toContain('F전체 화면');
    await press('{ArrowDown}{ArrowDown}{ArrowDown}');
    for (const a of document.getAnimations()) a.finish();
    const keys = m.$('.mn-pause__keys')!.getBoundingClientRect();
    expect(m.$('.mn-pause__vol')!.getBoundingClientRect().right).toBeLessThan(keys.left);
    const caps = m.$$('.mn-bar .k-prompt').map((el) => el.getBoundingClientRect().right);
    expect(Math.max(...caps)).toBeLessThan(keys.left);
  });

  it('화면 낭독기에는 값이 있는 조절 막대로 읽힌다', async () => {
    m.save.update((d) => (d.settings.volume = 0.8));
    m.menu.show('pause');
    const el = item('소리 크기');
    const read = (): (string | null)[] => ['role', 'aria-label', 'aria-valuenow', 'aria-valuemax', 'aria-valuetext'].map((a) => el.getAttribute(a));
    expect(read()).toEqual(['slider', '소리 크기', '2', '3', '보통']);
    await press('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}');
    expect(read()).toEqual(['slider', '소리 크기', '3', '3', '크게']);
  });

  it('기록 도전에서도 같다', async () => {
    m.raceInfo = { position: 1, total: 1, lap: 1, laps: 1, kind: 'challenge', targetMs: 92410 };
    m.save.update((d) => (d.settings.volume = 0.8));
    m.menu.show('pause');
    await press('{ArrowUp}{ArrowUp}');
    expect(m.focused()).toBe(item('소리 크기'));
    await press('{ArrowRight}');
    expect(volume()).toBe(1);
  });
});

describe('일시정지 — 지금 레이스 한 줄', () => {
  const RACE = { position: 3, total: 8, lap: 1, laps: 3, bestLapMs: 87276 };

  it('게임이 레이스 정보를 주지 않으면 줄을 만들지 않는다', () => {
    m.menu.show('pause');
    expect(m.$('.mn-pause__race')).toBeNull();
  });

  it('순위 · 랩 · 최고 랩을 목록 아래에 한 줄로 보여 준다(숫자는 숫자 글꼴)', () => {
    m.raceInfo = RACE;
    m.menu.show('pause');
    const race = m.$('.mn-pause__race')!;
    expect(race.getAttribute('role')).toBe('group');
    expect(race.getAttribute('aria-label')).toBe('지금 레이스');
    expect(m.texts('.mn-pause__race .k-cell__k')).toEqual(['순위', '랩', '최고 랩']);
    expect(m.texts('.mn-pause__race .k-cell__v')).toEqual(['3위 / 8', '1 / 3', '1:27.276']);
    for (const v of m.$$('.mn-pause__race .k-cell__v')) {
      expect(getComputedStyle(v).fontFamily).toContain('Barlow Semi Condensed');
      expect(getComputedStyle(v).fontVariantNumeric).toContain('tabular-nums');
    }
    // 목록 아래, 목록 글자와 같은 왼쪽 정렬선.
    const list = m.$('.mn-pause__nav')!.getBoundingClientRect();
    const box = race.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(list.bottom);
    expect(Math.abs(box.left - m.$('.mn-head')!.getBoundingClientRect().left)).toBeLessThan(1);
    // 읽기만 하는 줄이다: 포커스 대상이 없다.
    expect(race.querySelector('.k-f')).toBeNull();
  });

  it('아직 한 랩도 돌지 않았으면 최고 랩은 빈 시간(흐리게)', () => {
    m.raceInfo = { position: 5, total: 8, lap: 1, laps: 3 };
    m.menu.show('pause');
    const best = m.$$('.mn-pause__race .k-cell__v')[2]!;
    expect(best.textContent).toBe('--:--.---');
    expect(best.classList.contains('is-empty')).toBe(true);
    expect(m.$$('.mn-pause__race .k-cell__v.is-empty')).toHaveLength(1);
  });

  it('멈춘 순간의 값이다: 화면을 띄울 때 한 번만 묻는다', () => {
    let asked = 0;
    Object.defineProperty(m, 'raceInfo', {
      get: () => {
        asked++;
        return RACE;
      },
    });
    m.menu.show('pause');
    expect(asked).toBe(1);
  });
});

describe('일시정지 — 세로 배치(메인과 같은 기준: 아래에 붙는다)', () => {
  const RACE = { position: 3, total: 8, lap: 2, laps: 3, bestLapMs: 87276 };
  const rect = (sel: string): DOMRect => m.$(sel)!.getBoundingClientRect();
  /** 화면을 띄우고 진입 연출(떠오르는 이동)을 끝까지 돌린 뒤에 잰다. */
  const show = (screen: 'main' | 'pause'): void => {
    m.menu.show(screen);
    for (const a of document.getAnimations()) a.finish();
  };
  const SIZES = [
    [1280, 720],
    [1600, 900],
    [1024, 768],
  ] as const;

  it.each(SIZES)('%i×%i: 목록의 바닥과 왼쪽 끝이 메인 목록과 같다(레이스 정보가 없을 때)', async (w, h) => {
    await page.viewport(w, h);
    show('main');
    const main = rect('.mn-main__nav .k-list');
    const mainLeft = m.$$('.k-item')[0]!.getBoundingClientRect().left;
    show('pause');
    const list = rect('.mn-pause__nav .k-list');
    expect(Math.abs(list.bottom - main.bottom)).toBeLessThan(1.5);
    expect(Math.abs(m.$$('.k-item')[0]!.getBoundingClientRect().left - mainLeft)).toBeLessThan(1.5);
    // 제목은 그대로 위에 있고 목록과 겹치지 않는다.
    expect(rect('.mn-head').bottom).toBeLessThanOrEqual(list.top);
  });

  it.each(SIZES)('%i×%i: 레이스 한 줄이 있으면 그 줄의 바닥이 메인 목록의 바닥이고, 목록은 그 위에 선다', async (w, h) => {
    await page.viewport(w, h);
    show('main');
    const main = rect('.mn-main__nav .k-list');
    const first = m.$$('.k-item')[0]!.getBoundingClientRect().top;
    m.raceInfo = RACE;
    show('pause');
    const list = rect('.mn-pause__nav .k-list');
    const race = rect('.mn-pause__race');
    expect(Math.abs(race.bottom - main.bottom)).toBeLessThan(1.5);
    expect(list.bottom).toBeLessThanOrEqual(race.top);
    // 목록 다섯 + 레이스 한 줄 = 메인 항목 여섯(여기 메인은 방 연결이 없어 「친구와 레이스」가 없다): 첫 항목 언저리에서 시작한다.
    expect(Math.abs(list.top - first)).toBeLessThan(0.03 * h);
    // 조작 안내 줄·제목·오른쪽 패널과 겹치지 않는다.
    expect(race.bottom).toBeLessThan(rect('.mn-bar').top);
    expect(rect('.mn-head').bottom).toBeLessThanOrEqual(list.top);
    expect(race.right).toBeLessThan(rect('.mn-pause__keys').left);
  });

  it.each([
    ['다시 시작', 1280, 720],
    ['트랙·차 바꾸기', 1280, 720],
    ['트랙·차 바꾸기', 1024, 768],
    ['트랙·차 바꾸기', 1920, 1080],
    ['메뉴로', 1280, 720],
    ['메뉴로', 1366, 657],
    ['다시 시작', 1024, 768],
    ['메뉴로', 1024, 768],
    ['메뉴로', 1920, 1080],
  ] as const)('%s, %i×%i: 확인 상태의 경고(목록 옆)가 오른쪽 조작 안내 패널에 닿지 않는다', async (name, w, h) => {
    await page.viewport(w, h);
    m.raceInfo = RACE;
    m.menu.show('pause');
    await document.fonts.ready;
    await userEvent.click(item(name));
    for (const a of document.getAnimations()) a.finish();
    const hint = m.$('.k-item.is-armed .k-item__hint')!.getBoundingClientRect();
    const keys = rect('.mn-pause__keys');
    expect(hint.right <= keys.left || hint.bottom <= keys.top).toBe(true);
  });
});

describe('일시정지 — 조작 안내', () => {
  /** 설명 글자 바로 앞 칸의 키캡 글자들. */
  const capsOf = (label: string): string[] => {
    const what = m.$$('.mn-pause__what').find((el) => el.textContent === label)!;
    return [...what.previousElementSibling!.querySelectorAll('kbd')].map((k) => k.textContent ?? '');
  };

  it('주행 키만 기본으로 보여 준다(키캡 + 설명)', () => {
    m.menu.show('pause');
    expect(m.texts('.mn-pause__what:not(.is-dev)')).toEqual(['가속', '브레이크·후진', '방향 전환', '누르는 동안 드리프트', '드리프트로 채우는 부스트', '시점 바꾸기', '트랙으로 복귀', '일시정지', '주행 중 조작 안내']);
    expect(m.$$('.mn-pause__caps:not(.is-dev)')[0]!.querySelectorAll('kbd')).toHaveLength(1);
  });

  it('가장 작은 창(1280×720)에서 가장 긴 설명(「드리프트로 채우는 부스트」)도 가로줄 밖으로 넘치지 않는다', async () => {
    await page.viewport(1280, 720);
    m.menu.show('pause');
    await document.fonts.ready;
    const line = m.$('.mn-pause__head')!.getBoundingClientRect().right;
    // 글자는 칸을 넘쳐도 칸의 크기는 그대로라 글자의 끝을 직접 잰다.
    for (const el of m.$$('.mn-pause__what')) {
      const text = document.createRange();
      text.selectNodeContents(el);
      expect(text.getBoundingClientRect().right, el.textContent!).toBeLessThanOrEqual(line + 0.5);
    }
  });

  it('H(주행 중 조작 안내)는 플레이어 키라 주행 묶음에 있다 — 배포 빌드에서도 사라지지 않는다', () => {
    m.menu.show('pause');
    expect(capsOf('주행 중 조작 안내')).toEqual(['H']);
    expect(m.$$('.mn-pause__what').find((el) => el.textContent === '주행 중 조작 안내')!.classList.contains('is-dev')).toBe(false);
  });

  // 사용자 결정(2026-12-02): 한 가지 일에 키 하나 — 운전은 방향키, 부스트는 Shift.
  it('운전은 방향키, 부스트는 Shift 하나로만 적는다', () => {
    m.menu.show('pause');
    expect(capsOf('가속')).toEqual(['↑']);
    expect(capsOf('브레이크·후진')).toEqual(['↓']);
    expect(capsOf('방향 전환')).toEqual(['←', '→']);
    expect(capsOf('드리프트로 채우는 부스트')).toEqual(['Shift']);
    const caps = m.texts('.mn-pause__keys kbd');
    for (const k of ['W', 'A', 'S', 'D', 'N', 'P', 'B']) expect(caps).not.toContain(k);
  });

  it('쓰이지 않는 수동 변속(Q/E)은 적지 않는다', () => {
    m.menu.show('pause');
    const caps = m.texts('.mn-pause__keys kbd');
    expect(caps).not.toContain('Q');
    expect(caps).not.toContain('E');
  });

  it('개발 키는 개발 서버에서만 흐린 묶음으로 따로 나온다', () => {
    m.menu.show('pause');
    const dev = m.texts('.mn-pause__what.is-dev');
    if (import.meta.env.DEV) {
      expect(m.texts('.mn-pause__head')).toEqual(['주행 조작', '개발']);
      expect(dev).toEqual(['낮·노을·밤', '맑음·비·안개·눈', '차 바꾸기', '주행 보조']);
      expect(Number(getComputedStyle(m.$('.mn-pause__what.is-dev')!).opacity)).toBeLessThan(1);
    } else {
      expect(m.texts('.mn-pause__head')).toEqual(['주행 조작']);
      expect(dev).toEqual([]);
    }
  });

  it('조작 안내 키캡과 레이스 한 줄은 포커스 대상이 아니다(방향키는 목록 다섯만 돈다)', async () => {
    m.raceInfo = { position: 3, total: 8, lap: 1, laps: 3 };
    m.menu.show('pause');
    const seen = new Set<string>();
    for (let i = 0; i < 5; i++) {
      await press('{ArrowDown}');
      seen.add(m.focused()?.firstChild?.textContent ?? '');
    }
    expect([...seen].sort()).toEqual(['계속하기', '다시 시작', '트랙·차 바꾸기', '소리 크기', '메뉴로'].sort());
  });
});

describe('일시정지 — 기록 도전', () => {
  const CH = { position: 1, total: 1, lap: 1, laps: 1, kind: 'challenge' as const, targetMs: 92410, gapMs: -420 };
  const names = (): (string | null | undefined)[] => m.$$('.k-item').map((b) => b.firstChild?.textContent);

  it('목록: 계속하기 · 다시 시작 · 트랙·차 바꾸기 · 소리 크기 · 메뉴로(첫 포커스는 계속하기)', () => {
    m.raceInfo = CH;
    m.menu.show('pause');
    expect(names()).toEqual(['계속하기', '다시 시작', '트랙·차 바꾸기', '소리 크기', '메뉴로']);
    expect(m.focused()).toBe(item('계속하기'));
  });

  it('다시 시작·메뉴로는 확인 없이 한 번에 한다', async () => {
    m.raceInfo = CH;
    m.menu.show('pause');
    await press('{ArrowDown}');
    await press('{Enter}');
    expect(m.calls.restart).toBe(1);
    expect(armed()).toEqual([]);
    expect(m.menu.visible).toBe(false);
    m.menu.show('pause');
    await press('{ArrowUp}');
    await press('{Enter}');
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe('main');
  });

  it('트랙·차 바꾸기: 게임을 메뉴 배경으로 돌리고 기록 도전 설정을 연다(Esc는 메인으로)', async () => {
    m.raceInfo = CH;
    m.menu.show('pause');
    await userEvent.click(item('트랙·차 바꾸기'));
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe('challenge');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('⌫(Backspace)는 다시 시작 — 꾹 누른 반복은 무시, Esc는 계속하기', async () => {
    m.raceInfo = CH;
    m.menu.show('pause');
    repeatKey('Backspace');
    expect(m.calls.restart).toBe(0);
    expect(m.calls.resume).toBe(0);
    expect(m.menu.visible).toBe(true);
    await press('{Backspace}');
    expect(m.calls.restart).toBe(1);
    expect(m.calls.resume).toBe(0);
    expect(m.menu.visible).toBe(false);
    m.menu.show('pause');
    await press('{Escape}');
    expect(m.calls.resume).toBe(1);
  });

  it('조작 안내 줄은 레이스와 같다: 이동 · 선택 · Esc 계속하기(다시 시작은 목록과 오른쪽 키 판에 이미 있다)', () => {
    m.raceInfo = CH;
    m.menu.show('pause');
    expect(m.prompts()).toBe('↑↓항목Enter선택Esc계속하기');
  });

  it('한 줄: 목표 1:32.410 · 차이 −0.42(앞서면 초록, 숫자 글꼴)', () => {
    m.raceInfo = CH;
    m.menu.show('pause');
    const race = m.$('.mn-pause__race')!;
    expect(race.getAttribute('aria-label')).toBe('지금 기록 도전');
    expect(m.texts('.mn-pause__race .k-cell__k')).toEqual(['목표', '차이']);
    expect(m.texts('.mn-pause__race .k-cell__v')).toEqual(['1:32.410', '−0.42']);
    const now = m.$$('.mn-pause__race .k-cell__v')[1]!;
    expect(now.classList.contains('is-ahead')).toBe(true);
    expect(getComputedStyle(now).color).toBe('rgb(47, 224, 122)');
    expect(getComputedStyle(now).fontFamily).toContain('Barlow Semi Condensed');
  });

  it('뒤지면 노랑(빨강이 아니다)', () => {
    m.raceInfo = { ...CH, gapMs: 310 };
    m.menu.show('pause');
    const now = m.$$('.mn-pause__race .k-cell__v')[1]!;
    expect(now.textContent).toBe('+0.31');
    expect(getComputedStyle(now).color).toBe('rgb(255, 210, 63)');
  });

  it('첫 판(목표 없음): 한 줄이 없다(견줄 것이 없다 — 타워 메모가 첫 기록이라고 알린다)', () => {
    m.raceInfo = { position: 1, total: 1, lap: 1, laps: 1, kind: 'challenge' };
    m.menu.show('pause');
    expect(m.$('.mn-pause__race')).toBeNull();
    expect(m.$('.mn-pause')!.textContent).not.toContain('첫 기록');
  });

  it.each([
    [1280, 650],
    [1366, 657],
  ] as const)('%i×%i: 첫 판은 목록 다섯의 바닥이 메인 목록 바닥에 붙고, 조작 안내와 겹치지 않는다', async (w, h) => {
    await page.viewport(w, h);
    m.menu.show('main');
    for (const a of document.getAnimations()) a.finish();
    const main = m.$('.mn-main__nav .k-list')!.getBoundingClientRect();
    m.raceInfo = { position: 1, total: 1, lap: 1, laps: 1, kind: 'challenge' };
    m.menu.show('pause');
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    const list = m.$('.mn-pause__nav .k-list')!.getBoundingClientRect();
    expect(Math.abs(list.bottom - main.bottom)).toBeLessThan(1.5);
    expect(list.bottom).toBeLessThan(m.$('.mn-bar')!.getBoundingClientRect().top);
    const keys = m.$('.mn-pause__keys')!.getBoundingClientRect();
    for (const hint of m.$$('.k-item__hint')) {
      const r = hint.getBoundingClientRect();
      if (r.width > 0) expect(r.right <= keys.left || r.bottom <= keys.top, hint.textContent ?? '').toBe(true);
    }
  });

  it.each([
    [1280, 650],
    [1366, 657],
    [1280, 720],
    [1920, 1080],
  ] as const)('%i×%i: 목록 다섯 + 한 줄 — 바닥이 메인과 같고, 제목과 오른쪽 조작 안내와 겹치지 않는다', async (w, h) => {
    await page.viewport(w, h);
    m.menu.show('main');
    for (const a of document.getAnimations()) a.finish();
    const main = m.$('.mn-main__nav .k-list')!.getBoundingClientRect();
    m.raceInfo = CH;
    m.menu.show('pause');
    for (const a of document.getAnimations()) a.finish();
    const list = m.$('.mn-pause__nav .k-list')!.getBoundingClientRect();
    const race = m.$('.mn-pause__race')!.getBoundingClientRect();
    expect(Math.abs(race.bottom - main.bottom)).toBeLessThan(1.5);
    expect(list.bottom).toBeLessThanOrEqual(race.top);
    expect(m.$('.mn-head')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(list.top);
    expect(race.bottom).toBeLessThan(m.$('.mn-bar')!.getBoundingClientRect().top);
    const keys = m.$('.mn-pause__keys')!.getBoundingClientRect();
    for (const hint of m.$$('.k-item__hint')) {
      const r = hint.getBoundingClientRect();
      if (r.width > 0) expect(r.right <= keys.left || r.bottom <= keys.top, hint.textContent ?? '').toBe(true);
    }
  });

  it('오른쪽 조작 안내에도 [다시 시작 키캡] 다시 시작 — 「트랙으로 복귀」 바로 뒤(레이스에는 없다)', () => {
    m.raceInfo = CH;
    m.menu.show('pause');
    const what = m.texts('.mn-pause__what:not(.is-dev)');
    expect(what[what.indexOf('트랙으로 복귀') + 1]).toBe('다시 시작');
    const cap = retryKeyLabel();
    const retry = m.$$('.mn-pause__what').find((el) => el.textContent === '다시 시작')!;
    expect([...retry.previousElementSibling!.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual([cap]);
    m.menu.hide();
    m.raceInfo = { position: 3, total: 8, lap: 1, laps: 3 };
    m.menu.show('pause');
    expect(m.texts('.mn-pause__what')).not.toContain('다시 시작');
  });

  it('레이스 일시정지에서 ⌫는 아무 일도 하지 않는다(결과 화면의 다시 시작과 같은 키라 계속하기로 듣지 않는다 — 계속하기는 Esc만)', async () => {
    m.raceInfo = { position: 3, total: 8, lap: 1, laps: 3 };
    m.menu.show('pause');
    expect(names()).toEqual(['계속하기', '다시 시작', '트랙·차 바꾸기', '소리 크기', '메뉴로']);
    expect(m.prompts()).toBe('↑↓항목Enter선택Esc계속하기');
    await press('{Backspace}');
    expect(m.menu.visible).toBe(true);
    expect([m.calls.resume, m.calls.restart]).toEqual([0, 0]);
    expect(armed()).toEqual([]);
  });

  it('방향키 위쪽의 Delete(맥의 ⌦)는 아무 일도 하지 않는다', async () => {
    m.raceInfo = CH;
    m.menu.show('pause');
    await press('{Delete}');
    expect([m.menu.visible, m.calls.restart, m.calls.resume]).toEqual([true, 0, 0]);
  });
});
