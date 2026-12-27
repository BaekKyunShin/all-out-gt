import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { FullscreenControl, listenFullscreenKeys } from '../../app/fullscreen';
import type { TimeOfDay, Weather } from '../../data/conditions';
import { AccountState } from '../../online/account';
import type { BoardCourse } from '../../online/api';
import { testGhosts } from '../../save/ghostTestKit';
import type { RaceStore } from '../../save/raceStore';
import { SaveStore } from '../../save/store';
import { MemStorage } from '../../save/storageTestKit';
import '../hud/hud.css';
import { Menu, PAINTS, type MenuHandlers, type MenuOnline, type MenuScreen, type RaceKind } from './Menu';
import { nextRaceCard } from './screens/main';
import { memberAccount, mount, raceAt, testRace, testRival, type Mounted, type TestRival } from './screens/screenTestKit';
import type { RivalView } from './types';

interface Calls {
  stage: MenuScreen[];
  conditions: [TimeOfDay, Weather][];
  preview: [string, number | undefined][];
  start: number;
  startChallenge: number;
  restart: number;
  backToMenu: number;
  resume: number;
  pause: number;
}

let host: HTMLDivElement;
let menus: Menu[] = [];

beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0';
  document.body.append(host);
});

afterEach(() => {
  // 메뉴는 창의 키 입력을 계속 듣는다: 다음 시험에 끼어들지 않게 숨겨 둔다.
  for (const m of menus) m.hide();
  menus = [];
  host.remove();
});

/** 메뉴 한 벌. 계정은 로그인한 상태(계정 사본 race — 메모리 저장소). */
function make(opts: { canPause?: () => boolean; kind?: () => RaceKind } = {}): { menu: Menu; save: SaveStore; race: RaceStore; calls: Calls } {
  const calls: Calls = { stage: [], conditions: [], preview: [], start: 0, startChallenge: 0, restart: 0, backToMenu: 0, resume: 0, pause: 0 };
  const handlers: MenuHandlers = {
    preview: (id, paint) => calls.preview.push([id, paint]),
    start: () => calls.start++,
    startChallenge: () => calls.startChallenge++,
    restart: () => calls.restart++,
    backToMenu: () => calls.backToMenu++,
    resume: () => calls.resume++,
    canPause: opts.canPause ?? (() => false),
    pause: () => calls.pause++,
    raceKind: opts.kind,
    stage: (s) => calls.stage.push(s),
    previewConditions: (t, w) => calls.conditions.push([t, w]),
    previewTrack: () => {},
    records: () => copy,
  };
  const race = testRace(new MemStorage());
  const copy = { ghosts: testGhosts(new MemStorage()), race };
  const save = new SaveStore(null);
  // 기본 차(처음 온 사람의 차)와 무관하게 911에서 시작한다: 띠 순서·이웃 차·등급을 이 차 기준으로 적었다.
  save.update((d) => {
    d.last.carId = 'porsche-911-gt3-rs';
  });
  const menu = new Menu(host, save, handlers);
  menus.push(menu);
  return { menu, save, race, calls };
}

const root = (): HTMLElement => host.querySelector<HTMLElement>('.mn')!;
const screen = (): string | undefined => root().dataset.screen;
const focused = (): HTMLElement | null => root().querySelector<HTMLElement>('.is-focus');
const focusedText = (): string => focused()?.textContent ?? '';
/** 이름(목록 항목은 옆 한 줄을 뺀 글자, 아니면 aria-label·글자)이 같은 버튼. 없으면 그 이름을 품은 첫 버튼(「내 기록」과 「기록 도전」을 가른다). */
const button = (name: string): HTMLElement => {
  const all = [...root().querySelectorAll<HTMLElement>('button')];
  const label = (b: HTMLElement): string => b.getAttribute('aria-label') ?? (b.classList.contains('k-item') ? b.firstChild?.textContent : b.textContent) ?? '';
  return all.find((b) => label(b) === name) ?? all.find((b) => label(b).includes(name))!;
};
const press = (keys: string): Promise<void> => userEvent.keyboard(keys);
/** 꾹 누른 키의 반복 입력(실제 키보드로는 만들기 어려워 직접 보낸다). */
const repeat = (code: string): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code, repeat: true, bubbles: true, cancelable: true }));

describe('Menu 보이기', () => {
  it('만들기만 하면 숨어 있어 장면을 가리거나 클릭을 막지 않는다(주소로 바로 레이스를 열 때)', () => {
    const { menu } = make();
    expect(menu.visible).toBe(false);
    expect(getComputedStyle(root()).display).toBe('none');
  });

  it('타이틀을 띄우면 보이고, 숨기면 다시 사라진다', () => {
    const { menu } = make();
    menu.show('title');
    expect(menu.visible).toBe(true);
    expect(root().querySelector('.mn-title')).not.toBeNull();
    menu.hide();
    expect(menu.visible).toBe(false);
    expect(root().querySelector('.mn-screen')).toBeNull();
  });

  it('서서히 숨기기(대기실에서 출발): 메뉴는 바로 닫히고, 그 자리의 모습만 옅어지다 사라진다. 치던 글과 스크롤도 그대로 보인다', async () => {
    const { menu } = make();
    menu.show('records');
    const view = root().querySelector<HTMLElement>('.mn-screen')!, input = view.appendChild(document.createElement('input')), log = view.appendChild(document.createElement('div'));
    log.style.cssText = 'height:40px;overflow:auto';
    log.innerHTML = '<p style="height:400px">글</p>';
    input.value = '치던 글';
    log.scrollTop = 120;
    menu.hide({ fade: true });
    expect(menu.visible).toBe(false);
    const gone = host.querySelector<HTMLElement>('.mn-gone')!;
    expect(gone.inert).toBe(true);
    expect(gone.getAttribute('aria-hidden')).toBe('true');
    expect(gone.querySelector('input')!.value).toBe('치던 글');
    expect(gone.querySelector('.mn-screen > div:last-child')!.scrollTop).toBe(120);
    await expect.poll(() => host.querySelector('.mn-gone')).toBeNull();
    // 숨은 메뉴를 또 숨겨도 아무것도 비치지 않는다
    menu.hide({ fade: true });
    expect(host.querySelector('.mn-gone')).toBeNull();
  });

  it('화면이 바뀔 때마다 stage로 알린다', async () => {
    const { menu, calls } = make();
    menu.show('title');
    await press('{Enter}');
    await press('{Enter}');
    expect(calls.stage).toEqual(['title', 'main', 'setup']);
  });

  it('고른 차·색을 저장 데이터에서 읽는다', () => {
    const { menu, save } = make();
    expect(menu.car.id).toBe(save.data.last.carId);
    expect(menu.paint).toBe(PAINTS[0]!.color);
  });
});

describe('타이틀', () => {
  it('Enter·Space·클릭으로 메인으로 간다', async () => {
    const { menu } = make();
    menu.show('title');
    await press('{Enter}');
    expect(screen()).toBe('main');
    menu.show('title');
    await press(' ');
    expect(screen()).toBe('main');
    menu.show('title');
    await userEvent.click(root().querySelector('.mn-title')!);
    expect(screen()).toBe('main');
  });

  it('조작 안내 줄의 "시작"을 눌러도 된다', async () => {
    const { menu } = make();
    menu.show('title');
    await userEvent.click(button('시작'));
    expect(screen()).toBe('main');
  });
});

describe('메인 — 방향키 포커스', () => {
  it('첫 포커스는 "싱글 레이스"이고 항목은 버튼 다섯(둘째가 기록 도전, 끝이 크레딧 — 차고는 없다)', () => {
    const { menu } = make();
    menu.show('main');
    expect(focusedText()).toContain('싱글 레이스');
    expect(document.activeElement).toBe(focused());
    const names = [...root().querySelectorAll('.mn-main__nav button')].map((b) => b.firstChild?.textContent);
    expect(names).toEqual(['싱글 레이스', '기록 도전', '내 기록', '설정', '크레딧']);
    // 옆 한 줄은 누구와 겨루는지를 말한다(이름만으로는 세 모드가 갈리지 않는다).
    expect(button('싱글 레이스').querySelector('.k-item__hint')?.textContent).toBe('컴퓨터가 모는 차들과 순위 겨루기');
    expect(button('기록 도전').querySelector('.k-item__hint')?.textContent).toBe('혼자 한 바퀴 달려 랭킹에 도전');
    // 「최고 기록」은 레이스 최고 랩과 기록 도전을 함께 이른다(낱말 나열 없이).
    expect(button('내 기록').querySelector('.k-item__hint')?.textContent).toBe('트랙별 최고 기록과 통계');
    expect(button('크레딧').querySelector('.k-item__hint')?.textContent).toBe('만든 사람과 자료 출처');
  });

  it('↑↓와 WS로 옮기고, 끝에서는 반대쪽 끝으로 돈다', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{ArrowDown}');
    expect(focusedText()).toContain('기록 도전');
    await press('s');
    expect(focusedText()).toContain('내 기록');
    await press('{ArrowUp}');
    expect(focusedText()).toContain('기록 도전');
    await press('w');
    await press('w');
    expect(focusedText()).toContain('크레딧');
    await press('{ArrowDown}');
    expect(focusedText()).toContain('싱글 레이스');
  });

  it('기록 도전: Enter·클릭으로 기록 도전 설정, Esc는 메인(그 항목에 포커스), 출발은 기록 도전으로', async () => {
    const { menu, calls } = make();
    menu.show('main');
    await press('{ArrowDown}');
    await press('{Enter}');
    expect(screen()).toBe('challenge');
    expect(root().querySelector('.mn-head')?.textContent).toBe('기록 도전');
    expect(calls.stage.at(-1)).toBe('challenge');
    await press('{Escape}');
    expect(screen()).toBe('main');
    expect(focusedText()).toContain('기록 도전');
    await userEvent.click(button('기록 도전'));
    expect(screen()).toBe('challenge');
    await press('{Enter}');
    expect(calls.startChallenge).toBe(1);
    expect(calls.start).toBe(0);
    expect(menu.visible).toBe(false);
  });

  it('흰 판은 화면에 하나뿐이고 포커스된 항목 밑에 있다', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{ArrowDown}');
    const plates = root().querySelectorAll<HTMLElement>('.k-plate.is-on');
    expect(plates).toHaveLength(1);
    expect(root().querySelectorAll('.is-focus')).toHaveLength(1);
    // 미끄러지는 중일 수 있으니 판이 가려는 자리(변수)를 본다.
    const item = focused()!;
    const plate = plates[0]!;
    expect(plate.style.getPropertyValue('--pw')).toBe(`${item.offsetWidth}px`);
    expect(plate.style.getPropertyValue('--ph')).toBe(`${item.offsetHeight}px`);
    await expect.poll(() => Math.abs(plate.getBoundingClientRect().top - item.getBoundingClientRect().top)).toBeLessThan(1.5);
    expect(Math.abs(plate.getBoundingClientRect().left - item.getBoundingClientRect().left)).toBeLessThan(1.5);
  });

  it('마우스를 올리면 포커스가 옮겨 간다', async () => {
    const { menu } = make();
    menu.show('main');
    await userEvent.hover(button('내 기록'));
    expect(focusedText()).toContain('내 기록');
  });

  it('Enter로 고른다: 싱글 레이스 → 레이스 설정', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{Enter}');
    expect(screen()).toBe('setup');
    expect(root().querySelector('.mn-head')?.textContent).toBe('레이스 설정');
  });

  it('Space로 골라도 한 번만 눌린다(다음 화면의 버튼까지 누르지 않는다)', async () => {
    const { menu, calls } = make();
    menu.show('main');
    await press(' ');
    expect(screen()).toBe('setup');
    expect(calls.start).toBe(0);
    expect(menu.visible).toBe(true);
  });

  it('꾹 누른 Enter(반복 입력)로는 넘어가지 않는다', () => {
    const { menu } = make();
    menu.show('main');
    repeat('Enter');
    expect(screen()).toBe('main');
  });

  it('Esc는 타이틀로, 바로 띄운(지나온 화면이 없는) 다른 화면에서는 Esc·Backspace가 메인으로', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{Escape}');
    expect(screen()).toBe('title');
    for (const s of ['garage', 'setup', 'records', 'settings'] as const) {
      menu.show(s);
      await press('{Escape}');
      expect(screen()).toBe('main');
      menu.show(s);
      await press('{Backspace}');
      expect(screen()).toBe('main');
    }
  });

  it('진입 연출: 항목에 차례(--i)가 매겨진다', () => {
    const { menu } = make();
    menu.show('main');
    const order = [...root().querySelectorAll<HTMLElement>('.mn-screen .k-enter:not(.k-plate)')].map((el) => el.style.getPropertyValue('--i'));
    expect(order.length).toBeGreaterThan(4);
    expect(order).toEqual(order.map((_, i) => String(i)));
  });

  it('"다음 레이스"에 트랙·조건·차가 보인다', () => {
    const { menu } = make();
    menu.show('main');
    const text = root().querySelector('.mn-next')!.textContent!;
    for (const part of ['크레센트 베이 서킷', '노을', '맑음', '7대', '911 GT3 RS', '아직 없음']) expect(text).toContain(part);
  });

  it('"다음 레이스" 손님 꼴(nextRaceCard 최고 랩 칸 없음): 최고 랩 칸이 없다 — 손님은 기록을 남기지 않는다(트랙·조건·차는 그대로)', () => {
    const save = new SaveStore(null);
    const card = nextRaceCard(host, save.data, { kind: 'none' });
    expect(card.querySelector('.mn-next__best')).toBeNull();
    for (const part of ['크레센트 베이 서킷', '노을', '맑음', '7대', 'Aventador SVJ']) expect(card.textContent).toContain(part);
    expect(card.textContent).not.toContain('최고 랩');
    // 로그인한 계정은 기록이 없어도 칸이 있다(「아직 없음」)
    expect(nextRaceCard(host, save.data, { kind: 'copy', race: undefined }).querySelector('.mn-next__best')?.textContent).toBe('최고 랩아직 없음');
  });

  it('메인의 "다음 레이스": 손님(온라인 기록판이 있고 로그인 전)이면 손님 꼴, 로그인하면 최고 랩 칸 — 온라인 기록판이 없으면(옛 경로) 지금 꼴', () => {
    const t = mount();
    try {
      const account = new AccountState(new MemStorage());
      t.online = {
        api: {} as MenuOnline['api'],
        account,
        loggedIn: () => {},
        accountDeleted: () => {},
        resultShown: () => false,
        onResult: () => () => {},
        challengeCourse: () => undefined,
        onUploaded: () => () => {},
        rival: { choose: () => {}, view: () => undefined, subscribe: () => () => {} },
      };
      t.guest = true;
      t.menu.show('main');
      expect(t.$('.mn-next')).not.toBeNull();
      expect(t.$('.mn-next__best')).toBeNull();
      account.set({ id: 1, nickname: '달리는거북이' });
      t.guest = false;
      t.race.add(raceAt(t.save.data.last.trackId, 83184, { carId: 'porsche-911-gt3-rs', timeOfDay: 'day', weather: 'clear' }));
      t.menu.show('main');
      expect(t.$('.mn-next__best')?.textContent).toBe('최고 랩1:23.184');
      t.online = undefined;
      t.guest = true;
      t.menu.show('main');
      expect(t.$('.mn-next__best')?.textContent).toBe('최고 랩아직 없음');
    } finally {
      t.dispose();
    }
  });
});

describe('뒤로 가기 — 온 화면으로 돌아간다(화면 이력)', () => {
  it('차를 다 고르고 온 레이스 설정에서 Esc는 메인이다: 차 고르기는 뒤로 가는 길에 남지 않는다', async () => {
    const { menu, calls } = make();
    menu.show('main');
    await press('{Enter}');
    await press('{ArrowRight}');
    await press('{Enter}');
    expect(screen()).toBe('garage');
    await press('{Enter}');
    await press('{Enter}');
    expect([screen(), focusedText()]).toEqual(['setup', '출발']);
    await press('{Escape}');
    expect(screen()).toBe('main');
    await press('{Escape}');
    expect(screen()).toBe('title');
    expect(calls.stage).toEqual(['main', 'setup', 'garage', 'setup', 'main', 'title']);
  });

  it('메인 → 레이스 설정 → 차 바꾸기 → Esc는 레이스 설정, 한 번 더 Esc는 메인', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{Enter}');
    await press('{ArrowRight}');
    await press('{Enter}');
    expect(screen()).toBe('garage');
    await press('{Escape}');
    expect(screen()).toBe('setup');
    await press('{Escape}');
    expect(screen()).toBe('main');
  });

  it('기록(빈 상태) → 레이스 설정으로 → Esc는 기록, 한 번 더 Esc는 메인', async () => {
    const { menu } = make();
    menu.show('main');
    await userEvent.click(button('내 기록'));
    expect(focusedText()).toBe('레이스 설정으로');
    await press('{Enter}');
    expect(screen()).toBe('setup');
    await press('{Escape}');
    expect(screen()).toBe('records');
    await press('{Escape}');
    expect(screen()).toBe('main');
  });

  it('기록(기록 있음)에서 Enter로 간 레이스 설정도 Esc는 기록으로', async () => {
    const { menu, race } = make();
    race.add(raceAt('city', 83184, { carId: 'porsche-911-gt3-rs', timeOfDay: 'day', weather: 'clear' }));
    menu.show('main');
    await userEvent.click(button('내 기록'));
    await press('{Enter}');
    expect(screen()).toBe('setup');
    await press('{Backspace}');
    expect(screen()).toBe('records');
  });

  it('레이스 설정 ↔ 차 고르기를 여러 번 오가도 이력이 쌓이지 않는다: 바로 앞 화면, 그다음은 메인', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{Enter}');
    for (let i = 0; i < 3; i++) {
      await press('{ArrowRight}');
      await press('{Enter}');
      expect(screen()).toBe('garage');
      await press('{Enter}');
      await press('{Enter}');
      expect(screen()).toBe('setup');
    }
    await press('{ArrowRight}');
    await press('{Enter}');
    await press('{Escape}');
    expect(screen()).toBe('setup');
    await press('{Escape}');
    expect(screen()).toBe('main');
  });

  it('기록 화면에서 연 레이스 설정에서 차를 고르고 와도 Esc는 기록으로', async () => {
    const { menu } = make();
    menu.show('main');
    await userEvent.click(button('내 기록'));
    await press('{Enter}');
    await press('{ArrowRight}');
    await press('{Enter}');
    await press('{Enter}');
    await press('{Enter}');
    expect(screen()).toBe('setup');
    await press('{Escape}');
    expect(screen()).toBe('records');
  });

  it('조작 안내 줄의 "뒤로"를 눌러도 같은 길로 돌아간다', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{Enter}');
    await press('{ArrowRight}');
    await press('{Enter}');
    expect(screen()).toBe('garage');
    await userEvent.click(button('뒤로'));
    expect(screen()).toBe('setup');
  });

  it('레이스를 시작하면 이력을 비운다: 끝난 뒤 메뉴로 돌아와 연 레이스 설정에서 Esc는 메인', async () => {
    const { menu, calls } = make();
    menu.show('main');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    await press('{Enter}');
    await press('{Enter}');
    await press('{Enter}');
    expect(calls.start).toBe(1);
    menu.show('results');
    await press('m');
    expect(screen()).toBe('main');
    await press('{Enter}');
    expect(screen()).toBe('setup');
    await press('{Escape}');
    expect(screen()).toBe('main');
  });

  it('일시정지에서 메뉴로 나와도 레이스 전의 이력은 남아 있지 않다', async () => {
    // 이 메뉴는 시험이 끝난 뒤에도 창의 키 입력을 듣는다: 레이스 중인 동안에만 멈출 수 있게 한다.
    let racing = false;
    const { menu, calls } = make({ canPause: () => racing });
    menu.show('main');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    await press('{Enter}');
    await press('{Enter}');
    await press('{Enter}');
    expect(calls.start).toBe(1);
    racing = true;
    await press('{Escape}');
    racing = false;
    expect(screen()).toBe('pause');
    await press('{ArrowUp}');
    await press('{Enter}');
    await press('{Enter}');
    expect(screen()).toBe('main');
    await press('{Escape}');
    expect(screen()).toBe('title');
  });
});

describe('돌아온 화면은 떠날 때의 포커스를 기억한다', () => {
  it.each([
    ['기록 도전', 1, 'challenge'],
    ['내 기록', 2, 'records'],
    ['설정', 3, 'settings'],
    ['크레딧', 4, 'credits'],
  ] as const)('메인에서 "%s"에 갔다 돌아오면 포커스가 그 항목에 있다', async (name, downs, to) => {
    const { menu } = make();
    menu.show('main');
    for (let i = 0; i < downs; i++) await press('{ArrowDown}');
    await press('{Enter}');
    expect(screen()).toBe(to);
    await press('{Escape}');
    expect(screen()).toBe('main');
    expect(focusedText()).toContain(name);
    expect(document.activeElement).toBe(focused());
    expect(root().querySelectorAll('.k-plate.is-on')).toHaveLength(1);
    // 그 자리에서 이어서 옮길 수 있다.
    await press('{ArrowUp}');
    const names = ['싱글 레이스', '기록 도전', '내 기록', '설정', '크레딧'];
    expect(focusedText()).toContain(names[downs - 1]!);
  });

  it('마우스로 눌러 들어갔다 돌아와도 같다', async () => {
    const { menu } = make();
    menu.show('main');
    await userEvent.click(button('설정'));
    await press('{Escape}');
    expect(focusedText()).toContain('설정');
  });

  it('레이스 설정: 차 바꾸기로 갔다 Esc로 돌아오면 "차 바꾸기"에 있다', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{Enter}');
    await press('{ArrowRight}');
    expect(focusedText()).toBe('차 바꾸기');
    await press('{Enter}');
    await press('{Escape}');
    expect(screen()).toBe('setup');
    expect(focusedText()).toBe('차 바꾸기');
  });

  it('기록(빈 상태): 레이스 설정에 갔다 돌아오면 권하는 버튼에 있다', async () => {
    const { menu } = make();
    menu.show('main');
    await userEvent.click(button('내 기록'));
    await press('{Enter}');
    await press('{Escape}');
    expect(focusedText()).toBe('레이스 설정으로');
  });

  it('앞으로 새로 들어간 화면은 그 화면의 첫 자리부터다(레이스 설정은 늘 출발)', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{Enter}');
    await press('{ArrowUp}');
    expect(focusedText()).toBe('7대');
    await press('{Escape}');
    await press('{Enter}');
    expect(focusedText()).toBe('출발');
  });

  it('타이틀을 거쳐 다시 들어온 메인은 첫 항목부터다', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    await press('{Enter}');
    await press('{Escape}');
    expect(focusedText()).toContain('내 기록');
    await press('{Escape}');
    expect(screen()).toBe('title');
    await press('{Enter}');
    expect(focusedText()).toContain('싱글 레이스');
  });

  it('가만히 있는 마우스 포인터는 돌아온 화면의 포커스를 뺏지 않는다', async () => {
    const { menu } = make();
    menu.show('main');
    // 포인터를 "싱글 레이스" 위에 올려 둔 채 키보드로 크레딧에 갔다 온다.
    await userEvent.hover(button('싱글 레이스'));
    await press('{ArrowUp}');
    expect(focusedText()).toContain('크레딧');
    await press('{Enter}');
    await press('{Escape}');
    expect(focusedText()).toContain('크레딧');
  });
});

describe('Tab — 흰 판과 실제 포커스가 갈라지지 않는다', () => {
  const tab = (): Promise<void> => press('{Tab}');
  const shiftTab = (): Promise<void> => press('{Shift>}{Tab}{/Shift}');
  const together = (): void => {
    expect(document.activeElement).toBe(focused());
    expect(root().querySelectorAll('.k-plate.is-on')).toHaveLength(1);
    expect(root().querySelectorAll('.is-focus')).toHaveLength(1);
  };

  it('메인: Tab은 다음 항목, 마지막에서는 처음으로 돈다. Shift+Tab은 거꾸로', async () => {
    const { menu } = make();
    menu.show('main');
    await press('{ArrowUp}');
    expect(focusedText()).toContain('크레딧');
    await tab();
    expect(focusedText()).toContain('싱글 레이스');
    together();
    await tab();
    expect(focusedText()).toContain('기록 도전');
    together();
    await shiftTab();
    await shiftTab();
    expect(focusedText()).toContain('크레딧');
    together();
  });

  it('레이스 설정: 줄마다 지금 값 → 출발 → 차 바꾸기 순서로 돌고, 값은 바뀌지 않는다', async () => {
    const { menu, save } = make();
    menu.show('setup');
    const before = JSON.stringify(save.data.last);
    const seen: string[] = [];
    for (let i = 0; i < 7; i++) {
      await tab();
      // 트랙 칸은 짧은 이름이 적혀 있고 정식 이름은 이름표(aria-label)에 있다.
      seen.push(focused()?.getAttribute('aria-label') ?? focusedText());
      together();
    }
    expect(seen).toEqual(['차 바꾸기', '크레센트 베이 서킷', '노을', '맑음', '3랩', '7대', '출발']);
    expect(JSON.stringify(save.data.last)).toBe(before);
    await shiftTab();
    expect(focusedText()).toBe('7대');
  });

  it('차 고르기: 색상(고른 색) ↔ 차(보고 있는 차)를 오간다. 둘러보는 중에는 색상에 가지 않는다', async () => {
    const { menu, save } = make();
    menu.show('garage');
    await tab();
    expect(focused()?.getAttribute('aria-label')).toBe('기본 색');
    together();
    await tab();
    expect(focusedText()).toBe('911 GT3 RS');
    await press('{ArrowRight}');
    await tab();
    expect(focusedText()).toBe('GT Black Series');
    together();
    expect(save.data.last.carId).toBe('porsche-911-gt3-rs');
  });

  it('메뉴가 보이는 동안 Tab은 메뉴 밖(브라우저)으로 나가지 않는다. 숨어 있으면 건드리지 않는다', () => {
    const { menu } = make();
    const send = (init: KeyboardEventInit = {}): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab', bubbles: true, cancelable: true, ...init });
      window.dispatchEvent(e);
      return e;
    };
    expect(send().defaultPrevented).toBe(false);
    // 포커스 항목이 없는 화면(타이틀·결과)에서도 삼킨다.
    for (const s of ['title', 'main', 'results'] as const) {
      menu.show(s);
      expect(send().defaultPrevented).toBe(true);
    }
    // 브라우저 단축키(Ctrl+Tab 등)는 그대로 둔다.
    expect(send({ ctrlKey: true }).defaultPrevented).toBe(false);
    menu.hide();
    expect(send().defaultPrevented).toBe(false);
  });

  it('빈 곳이나 조작 안내 줄을 눌러도 실제 포커스가 흰 판을 떠나지 않는다', async () => {
    const { menu } = make();
    menu.show('settings');
    await userEvent.click(root().querySelector('.mn-head')!);
    together();
    expect(focusedText()).toBe('높음');
    await userEvent.click(root().querySelector('.mn-bar .k-prompt')!);
    together();
  });
});

describe('레이스 설정', () => {
  it('첫 포커스는 출발이고 Enter로 출발한다(메뉴는 숨는다)', async () => {
    const { menu, calls } = make();
    menu.show('setup');
    expect(focusedText()).toBe('출발');
    await press('{Enter}');
    expect(calls.start).toBe(1);
    expect(menu.visible).toBe(false);
  });

  it('위로 올라가면 그 줄의 지금 값에 포커스가 가고, 좌우로 옮기면 바로 바뀌어 저장된다', async () => {
    const { menu, save } = make();
    menu.show('setup');
    await press('{ArrowUp}');
    expect(focusedText()).toBe('7대');
    await press('{ArrowLeft}');
    expect(focusedText()).toBe('5대');
    expect(save.data.last.opponents).toBe(5);
    expect(focused()!.getAttribute('aria-checked')).toBe('true');
    // 줄 끝에서는 머문다.
    await press('{ArrowRight}');
    await press('{ArrowRight}');
    expect(focusedText()).toBe('7대');
    expect(save.data.last.opponents).toBe(7);
  });

  it('세그먼트 줄에서 아래로 내려오면 가까운 버튼이 아니라 출발로 돌아온다', async () => {
    const { menu } = make();
    menu.show('setup');
    await press('{ArrowUp}');
    expect(focusedText()).toBe('7대');
    await press('{ArrowDown}');
    expect(focusedText()).toBe('출발');
    await press('{ArrowRight}');
    expect(focusedText()).toBe('차 바꾸기');
  });

  it('값을 바꿔도 화면을 다시 그리지 않는다(진입 연출이 다시 돌지 않고 포커스가 남는다)', async () => {
    const { menu } = make();
    menu.show('setup');
    const view = root().querySelector('.mn-screen');
    const head = root().querySelector('.mn-head');
    await press('{ArrowUp}');
    await press('{ArrowLeft}');
    await userEvent.click(button('1랩'));
    expect(root().querySelector('.mn-screen')).toBe(view);
    expect(root().querySelector('.mn-head')).toBe(head);
    expect(focusedText()).toBe('1랩');
  });

  it('세그먼트의 고른 값에서 Enter·Space는 출발 버튼으로 포커스를 옮긴다(조작 안내 줄에 쓰인 대로)', async () => {
    const { menu, calls } = make();
    menu.show('setup');
    await press('{ArrowUp}');
    expect(focusedText()).toBe('7대');
    expect(root().querySelector('.mn-bar')?.textContent).toContain('Enter출발 준비');
    await press('{Enter}');
    expect(focusedText()).toBe('출발');
    await press('{ArrowUp}');
    await press(' ');
    expect(focusedText()).toBe('출발');
    expect(calls.start).toBe(0);
  });

  it('Enter·Space는 포커스된 버튼을 정확히 한 번 누른다(브라우저 기본 동작과 겹치지 않는다)', async () => {
    const { menu } = make();
    menu.show('settings');
    let clicks = 0;
    focused()!.addEventListener('click', () => clicks++);
    await press('{Enter}');
    expect(clicks).toBe(1);
    await press(' ');
    expect(clicks).toBe(2);
  });

  it('뿌리에 지금 장면 조건(data-tod · data-weather)을 적어 둔다: 뜰 때는 마지막으로 고른 값, 레이스 설정에서 바꾸면 따라 바뀐다', async () => {
    const { menu, save } = make();
    save.update((d) => {
      d.last.timeOfDay = 'night';
      d.last.weather = 'rain';
    });
    menu.show('main');
    expect([root().dataset.tod, root().dataset.weather]).toEqual(['night', 'rain']);
    menu.show('setup');
    expect([root().dataset.tod, root().dataset.weather]).toEqual(['night', 'rain']);
    await userEvent.click(button('낮'));
    expect([root().dataset.tod, root().dataset.weather]).toEqual(['day', 'rain']);
    await userEvent.click(button('눈'));
    expect([root().dataset.tod, root().dataset.weather]).toEqual(['day', 'snow']);
    // 키보드로 값을 바꿔도 같다(날씨 줄: 눈 ← 안개).
    await press('{ArrowLeft}');
    expect([root().dataset.tod, root().dataset.weather]).toEqual(['day', 'fog']);
    // 다른 화면으로 가도 남는다(같은 장면이다).
    await press('{Escape}');
    expect([root().dataset.tod, root().dataset.weather]).toEqual(['day', 'fog']);
  });

  it('가림막 세기(--scrim-k)는 장면 조건을 따른다: 낮 눈·안개가 기준(1), 노을·밤 맑음은 그보다 옅다', () => {
    const { menu, save } = make();
    const k = (tod: TimeOfDay, weather: Weather): number => {
      save.update((d) => {
        d.last.timeOfDay = tod;
        d.last.weather = weather;
      });
      // 세기는 부드럽게 바뀐다: 끝난 값을 본다.
      for (const a of root().getAnimations()) a.finish();
      return Number(getComputedStyle(root()).getPropertyValue('--scrim-k'));
    };
    menu.show('setup');
    expect(k('day', 'snow')).toBe(1);
    expect(k('day', 'fog')).toBe(1);
    const sunset = k('sunset', 'clear');
    const night = k('night', 'clear');
    expect(sunset).toBeLessThan(1);
    expect(night).toBeLessThanOrEqual(sunset);
    // 너무 옅어지지 않는다: 어느 조건에서도 본문 밑을 받친다.
    for (const tod of ['day', 'sunset', 'night'] as const) {
      for (const weather of ['clear', 'rain', 'fog', 'snow'] as const) {
        const v = k(tod, weather);
        expect(v, `${tod} ${weather}`).toBeGreaterThanOrEqual(0.7);
        expect(v, `${tod} ${weather}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('시간대·날씨를 고르면 previewConditions로 배경에 바로 알린다', async () => {
    const { menu, save, calls } = make();
    menu.show('setup');
    await userEvent.click(button('밤'));
    expect(calls.conditions).toEqual([['night', 'clear']]);
    await userEvent.click(button('안개'));
    expect(calls.conditions).toEqual([
      ['night', 'clear'],
      ['night', 'fog'],
    ]);
    expect(save.data.last.timeOfDay).toBe('night');
    expect(save.data.last.weather).toBe('fog');
    // 키보드로도: 날씨 줄(안개)에서 오른쪽 → 눈
    await press('{ArrowRight}');
    expect(calls.conditions.at(-1)).toEqual(['night', 'snow']);
    // 이미 고른 값을 다시 눌러도 알리지 않는다.
    await userEvent.click(button('눈'));
    expect(calls.conditions).toHaveLength(3);
  });

  it('차 바꾸기 → 차 고르기', async () => {
    const { menu } = make();
    menu.show('setup');
    await userEvent.click(button('차 바꾸기'));
    expect(screen()).toBe('garage');
  });
});

describe('차 고르기', () => {
  it('첫 포커스는 지금 타는 차, 좌우로 옮기면 바로 그 차를 보여 주고(둘러보기) Enter로 바꿔 저장한다', async () => {
    const { menu, save, calls } = make();
    menu.show('garage');
    expect(focusedText()).toBe('911 GT3 RS');
    await press('{ArrowLeft}');
    expect(focusedText()).toBe('R8 V10 performance');
    expect(calls.preview.at(-1)).toEqual(['audi-r8-v10', undefined]);
    expect(root().querySelector('.mn-garage__model')?.textContent).toBe('R8 V10 performance');
    expect(save.data.last.carId).toBe('porsche-911-gt3-rs');
    await press('{Enter}');
    expect(save.data.last.carId).toBe('audi-r8-v10');
    expect(menu.car.id).toBe('audi-r8-v10');
    expect(screen()).toBe('garage');
  });

  it('둘러보는 차에는 지금 타는 차와의 차이(부호 숫자)가 스탯에 붙는다', async () => {
    const { menu } = make();
    menu.show('garage');
    expect(root().querySelector('.k-stat__d')?.textContent).toBe('');
    await press('{ArrowLeft}');
    const deltas = [...root().querySelectorAll('.k-stat__d')].map((d) => d.textContent ?? '');
    expect(deltas.some((d) => /^[+−][\d.]+$/.test(d))).toBe(true);
    for (const d of deltas) expect(d).not.toMatch(/[▲▼]/);
  });

  it('Q/E로 등급을 건너뛰어 그 등급의 첫 차에 포커스를 둔다(화면은 다시 그리지 않는다)', async () => {
    const { menu } = make();
    menu.show('garage');
    const view = root().querySelector('.mn-screen');
    await press('e');
    expect(root().querySelector('.mn-strip__group.is-current')?.getAttribute('data-class')).toBe('S');
    expect(focusedText()).toBe('GT Black Series');
    await press('q');
    expect(focusedText()).toBe('Taycan Turbo GT');
    expect(root().querySelector('.mn-screen')).toBe(view);
  });

  it('색상: 좌우로 옮기면 바로 칠해 보여 준다', async () => {
    const { menu, save, calls } = make();
    menu.show('garage');
    await press('{ArrowDown}');
    expect(focused()?.getAttribute('aria-label')).toBe('기본 색');
    await press('{ArrowRight}');
    expect(focused()?.getAttribute('aria-label')).toBe('레드');
    expect(save.data.last.paint).toBe(0xb5121b);
    expect(menu.paint).toBe(0xb5121b);
    expect(calls.preview.at(-1)).toEqual(['porsche-911-gt3-rs', 0xb5121b]);
  });

  it('지금 타는 차에서 Enter를 누르면 색상으로, 한 번 더 누르면 레이스 설정으로 간다', async () => {
    const { menu } = make();
    menu.show('garage');
    await press('{Enter}');
    expect([screen(), focused()?.getAttribute('aria-label')]).toEqual(['garage', '기본 색']);
    await press('{Enter}');
    expect([screen(), focusedText()]).toEqual(['setup', '출발']);
  });
});

describe('기록 · 설정', () => {
  it('기록이 없으면 한 줄(큰 빈 시간 없이), 있으면 랩 타임', () => {
    const { menu, race } = make();
    menu.show('records');
    expect(root().querySelector('.mn-record__v')).toBeNull();
    expect(root().querySelector('.mn-record__lead')?.textContent).toBe('아직 레이스 기록이 없습니다');
    // 기록 화면 첫 칸 = 기본(1번) 트랙인 해안 코스.
    race.add(raceAt('coast', 83184, { carId: 'porsche-911-gt3-rs', timeOfDay: 'day', weather: 'clear' }));
    menu.show('records');
    expect(root().querySelector('.mn-record__v')?.textContent).toBe('1:23.184');
  });

  it('계정 사본을 저장할 수 없는 브라우저면 경고를 보여 준다', () => {
    const { menu, race } = make();
    race.persistent = false;
    menu.show('records');
    expect(root().querySelector('.mn-warn')).not.toBeNull();
  });

  it('설정: 첫 포커스는 첫 줄의 지금 값(맨 앞 칸이 아니라)', () => {
    const { menu } = make();
    menu.show('settings');
    expect(focusedText()).toBe('높음');
    expect(focused()!.classList.contains('is-selected')).toBe(true);
  });

  it('설정: 고르면 바로 저장된다', async () => {
    const { menu, save } = make();
    menu.show('settings');
    await userEvent.click(button('낮음'));
    expect(save.data.settings.quality).toBe('low');
    await userEvent.click(button('드리프트만'));
    expect(save.data.settings.assists).toBe(1);
    await userEvent.click(button('작게'));
    expect(save.data.settings.volume).toBe(0.4);
    expect(screen()).toBe('settings');
  });
});

describe('레이스 중(메뉴 숨김) · 일시정지 · 결과', () => {
  it('숨어 있을 때는 주행 키를 가로채지 않는다', () => {
    const { calls } = make({ canPause: () => true });
    for (const code of ['ArrowUp', 'KeyW', 'Space', 'Enter', 'KeyR', 'Backspace']) {
      const e = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true });
      window.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
    }
    expect(calls.stage).toEqual([]);
    expect(calls.pause).toBe(0);
  });

  it('레이스 중 Esc는 일시정지, 다시 Esc는 계속하기', async () => {
    const { menu, calls } = make({ canPause: () => true });
    await press('{Escape}');
    expect(calls.pause).toBe(1);
    expect(screen()).toBe('pause');
    expect(focusedText()).toContain('계속하기');
    await press('{Escape}');
    expect(calls.resume).toBe(1);
    expect(menu.visible).toBe(false);
  });

  it('멈출 수 없는 상태(메뉴 배경 등)에서는 Esc가 아무 일도 하지 않는다', async () => {
    const { menu, calls } = make({ canPause: () => false });
    await press('{Escape}');
    expect(calls.pause).toBe(0);
    expect(menu.visible).toBe(false);
  });

  it('일시정지: 다시 시작 · 메뉴로(레이스를 버리는 행동이라 한 번 더 눌러야 한다)', async () => {
    const { menu, calls } = make();
    menu.show('pause');
    await press('{ArrowDown}');
    await press('{Enter}');
    expect(calls.restart).toBe(0);
    await press('{Enter}');
    expect(calls.restart).toBe(1);
    expect(menu.visible).toBe(false);
    menu.show('pause');
    await press('{ArrowUp}');
    expect(focusedText()).toContain('메뉴로');
    await press('{Enter}');
    expect(calls.backToMenu).toBe(0);
    await press('{Enter}');
    expect(calls.backToMenu).toBe(1);
    expect(screen()).toBe('main');
  });

  it('결과: R 다시 시작 · M 메뉴로(버튼으로도), Enter는 쓰지 않는다', async () => {
    const { menu, calls } = make();
    menu.show('results');
    const again = [...root().querySelectorAll('button')].filter((b) => /다시 시작/.test(b.textContent ?? ''));
    expect(again).toHaveLength(1);
    await press('{Enter}');
    expect(calls.restart).toBe(0);
    expect(menu.visible).toBe(true);
    await press('r');
    expect(calls.restart).toBe(1);
    expect(menu.visible).toBe(false);
    menu.show('results');
    await press('m');
    expect(calls.backToMenu).toBe(1);
    expect(screen()).toBe('main');
    menu.show('results');
    await userEvent.click(again[0] && button('다시 시작'));
    expect(calls.restart).toBe(2);
  });

  it('결과(레이스)에서 ⌫는 아무 일도 하지 않는다', async () => {
    const { menu, calls } = make({ kind: () => 'race' });
    menu.show('results');
    expect(root().querySelector('.mn-bar')?.textContent).toBe('R다시 시작M메뉴로');
    await press('{Backspace}');
    expect(calls.restart).toBe(0);
    expect(screen()).toBe('results');
  });

  it('기록 도전 결과: ⌫ 다시 시작 · M 트랙·차 바꾸기(버튼으로도). Enter·Esc·R·Space는 아무 일도 하지 않는다', async () => {
    const { menu, calls } = make({ kind: () => 'challenge' });
    menu.show('results');
    const cap = navigator.platform.startsWith('Mac') ? 'delete' : 'Backspace';
    expect(root().querySelector('.mn-bar')?.textContent).toBe(`${cap}다시 시작M트랙·차 바꾸기`);
    for (const key of ['{Enter}', '{Escape}', 'r', ' ']) await press(key);
    expect(calls.restart).toBe(0);
    expect(calls.backToMenu).toBe(0);
    expect(menu.visible).toBe(true);
    expect(screen()).toBe('results');
    // 꾹 누른 ⌫(반복 입력)로는 다시 시작하지 않는다.
    repeat('Backspace');
    expect(calls.restart).toBe(0);
    await press('{Backspace}');
    expect(calls.restart).toBe(1);
    expect(menu.visible).toBe(false);
    // M: 게임을 메뉴 배경으로 돌리고 기록 도전 설정으로(Esc는 메인).
    menu.show('results');
    await press('m');
    expect(calls.backToMenu).toBe(1);
    expect(screen()).toBe('challenge');
    await press('{Escape}');
    expect(screen()).toBe('main');
    menu.show('results');
    await userEvent.click(button('트랙·차 바꾸기'));
    expect(screen()).toBe('challenge');
    menu.show('results');
    await userEvent.click(button('다시 시작'));
    expect(calls.restart).toBe(2);
  });
});

describe('기록 도전의 상대 — 기록 도전 밖(메인 · 타이틀 · 기록 화면)에 닿으면 지우고, 도전 안에서는 남는다(1-c 설계 2-2)', () => {
  const COAST_DRY: BoardCourse = { trackId: 'coast', surface: 'dry' };
  /** 랭킹에서 고른 상대(해안 마른 노면 — 지금 설정과 같은 코스). */
  const READY: RivalView = { choice: { ...COAST_DRY, nickname: '해안도로', lapMs: 95_189 }, state: 'ready', lapMs: 95_189, carId: 'mclaren-720s' };
  const never = <T,>(): Promise<T> => new Promise<T>(() => {});
  let t: Mounted;
  let live: TestRival;
  const isRival = (): boolean => t.$('.mn-setup__goal-body')?.classList.contains('is-rival') === true;

  beforeEach(() => {
    t = mount();
    live = testRival();
    t.online = {
      api: { nickname: never, signup: never, login: never, logout: never, deleteAccount: never, board: never },
      account: memberAccount(),
      loggedIn: () => {},
      accountDeleted: () => {},
      resultShown: () => true,
      onResult: () => () => {},
      challengeCourse: () => COAST_DRY,
      onUploaded: () => () => {},
      rival: live.rival,
    };
    t.save.update((d) => {
      d.last.trackId = 'coast';
      d.last.weather = 'clear';
    });
  });
  afterEach(() => t.dispose());

  /** 메인 → 기록 도전 설정, 그 코스의 상대를 고른 꼴(랭킹에서 골라 온 것과 같다). */
  function challengeWithRival(): void {
    t.menu.show('main');
    t.menu.go('challenge');
    live.set(READY);
    expect(isRival()).toBe(true);
  }

  /** 기록 도전 중(일시정지 · 결과 화면이 기록 도전 꼴) — 상대와 겨루던 판. */
  function racing(): void {
    t.kind = 'challenge';
    t.raceInfo = { position: 1, total: 1, lap: 1, laps: 1, kind: 'challenge' };
    t.menu.hide();
    live.set(READY);
  }

  it('설정에서 Esc로 메인에 나가면 지운다', async () => {
    challengeWithRival();
    await press('{Escape}');
    expect(t.screen()).toBe('main');
    expect(live.rival.view()).toBeUndefined();
    expect(live.chosen.at(-1)).toBeUndefined();
  });

  it('기록 화면 길: 기록 화면에서 연 설정의 Esc(기록 화면으로)도 지운다', async () => {
    t.menu.show('main');
    t.menu.go('records');
    t.menu.go('challenge');
    live.set(READY);
    await press('{Escape}');
    expect(t.screen()).toBe('records');
    expect(live.rival.view()).toBeUndefined();
  });

  it('일시정지 「메뉴로」(메인)도 지운다 · 타이틀에 닿아도', async () => {
    racing();
    t.menu.show('pause');
    await press('{ArrowUp}');
    expect(t.focused()?.textContent).toContain('메뉴로');
    await press('{Enter}');
    expect(t.calls.backToMenu).toBe(1);
    expect(t.screen()).toBe('main');
    expect(live.rival.view()).toBeUndefined();
    live.set(READY);
    t.menu.show('title');
    expect(live.rival.view()).toBeUndefined();
  });

  it('차를 바꿔도 · 랭킹을 보고 와도 남는다', async () => {
    challengeWithRival();
    const car = t.save.data.last.carId;
    await press('{ArrowRight}');
    expect(t.focused()?.textContent).toBe('차 바꾸기');
    await press('{Enter}');
    expect(t.screen()).toBe('garage');
    await press('{ArrowLeft}');
    await press('{Enter}');
    expect(t.save.data.last.carId).not.toBe(car);
    await press('{Enter}');
    expect(t.screen()).toBe('challenge');
    expect(t.focused()?.textContent).toBe('출발');
    expect(isRival()).toBe(true);
    await press('l');
    expect(t.screen()).toBe('leaderboard');
    await press('{Escape}');
    expect(t.screen()).toBe('challenge');
    expect(isRival()).toBe(true);
    expect(live.rival.view()).toBe(READY);
  });

  it('결과 화면의 M(트랙·차 바꾸기) · ⌫ 다시 시작, 일시정지의 트랙·차 바꾸기 · ⌫ 다시 시작에서도 남는다', async () => {
    racing();
    t.menu.show('results');
    await press('m');
    expect(t.screen()).toBe('challenge');
    expect(isRival()).toBe(true);
    racing();
    t.menu.show('results');
    await press('{Backspace}');
    expect(t.calls.restart).toBe(1);
    t.menu.show('pause');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    expect(t.focused()?.textContent).toContain('트랙·차 바꾸기');
    await press('{Enter}');
    expect(t.screen()).toBe('challenge');
    racing();
    t.menu.show('pause');
    await press('{Backspace}');
    expect(t.calls.restart).toBe(2);
    expect(live.chosen).toEqual([]);
    expect(live.rival.view()).toBe(READY);
  });
});

describe('글을 쓰는 칸(계정 카드의 닉네임·비밀번호) — 메뉴·전체 화면 키를 가로채지 않는다', () => {
  /** 전체 화면 켜기 요청 수를 세는 문서 흉내 + 앱과 같은 창 캡처 단계 F 리스너. */
  let fsRequests = 0;
  let stopFullscreen: () => void = () => {};
  beforeEach(() => {
    fsRequests = 0;
    const doc = Object.assign(new EventTarget(), {
      fullscreenEnabled: true,
      fullscreenElement: null,
      documentElement: {
        requestFullscreen: async (): Promise<void> => {
          fsRequests++;
        },
      },
      exitFullscreen: async (): Promise<void> => {},
    });
    stopFullscreen = listenFullscreenKeys(window, new FullscreenControl(doc));
  });
  afterEach(() => stopFullscreen());

  /** 지금 화면에 글을 쓰는 칸 둘(닉네임·비밀번호)을 위아래로 놓는다. 킷 부품처럼 `.k-f`라 흰 판·방향키가 닿는다. */
  function fields(): [HTMLInputElement, HTMLInputElement] {
    const view = root().querySelector<HTMLElement>('.mn-screen')!;
    const field = (top: number, type: string): HTMLInputElement => {
      const el = document.createElement('input');
      el.type = type;
      el.className = 'k-f';
      el.style.cssText = `position:absolute;right:40px;top:${top}px;width:240px;height:32px`;
      view.append(el);
      return el;
    };
    return [field(80, 'text'), field(130, 'password')];
  }

  it('wasd f c + Space + Backspace·←: 글자가 들어가고 포커스 이동·선택·뒤로·전체 화면이 일어나지 않는다', async () => {
    const { menu, calls } = make();
    menu.show('main');
    const [nick] = fields();
    nick.focus();
    expect(focused()).toBe(nick);
    const stages = calls.stage.length;
    await press('wasd fc');
    await press(' ');
    await press('{Backspace}');
    await press('{ArrowLeft}x');
    expect(nick.value).toBe('wasd fxc');
    expect(document.activeElement).toBe(nick);
    expect(focused()).toBe(nick);
    expect(screen()).toBe('main');
    expect(calls.stage.length).toBe(stages);
    expect(calls.start).toBe(0);
    expect(fsRequests).toBe(0);
    // 칸 밖(메뉴 단추)에서는 그대로 메뉴·전체 화면 키다.
    button('싱글 레이스').focus();
    await press('s');
    expect(focusedText()).toContain('기록 도전');
    await press('f');
    expect(fsRequests).toBe(1);
  });

  it('↑↓는 칸 사이를 옮기고, Tab은 다음 칸, 눌러도 칸에 남고, Esc는 뒤로(메인 → 타이틀)', async () => {
    const { menu } = make();
    menu.show('main');
    const [nick, pass] = fields();
    nick.focus();
    await press('{ArrowDown}');
    expect(document.activeElement).toBe(pass);
    expect(focused()).toBe(pass);
    await press('{ArrowUp}');
    expect(document.activeElement).toBe(nick);
    await press('{Tab}');
    expect(document.activeElement).toBe(pass);
    // 눌러 들어간 칸에서도 실제 포커스가 판이 있던 항목으로 되돌아가지 않는다.
    await userEvent.click(nick);
    expect(document.activeElement).toBe(nick);
    expect(focused()).toBe(nick);
    await press('{Escape}');
    expect(screen()).toBe('title');
  });

  it('Enter는 칸에 맡긴다(폼이면 보내기): 메뉴가 막지도, 포커스 항목을 누르지도 않는다', async () => {
    const { menu } = make();
    menu.show('main');
    const [nick] = fields();
    const form = document.createElement('form');
    nick.before(form);
    form.append(nick);
    let sent = 0;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      sent++;
    });
    nick.focus();
    await press('abc{Enter}');
    expect(sent).toBe(1);
    expect(nick.value).toBe('abc');
    expect(screen()).toBe('main');
  });

  it('한글 조합 중의 Esc·Enter·↓는 조합 확정·취소라 메뉴가 받지 않는다', () => {
    const { menu } = make();
    menu.show('main');
    const [nick] = fields();
    nick.focus();
    for (const code of ['Escape', 'Enter', 'ArrowDown']) {
      const e = new KeyboardEvent('keydown', { code, key: code, isComposing: true, bubbles: true, cancelable: true });
      nick.dispatchEvent(e);
      expect(e.defaultPrevented, code).toBe(false);
    }
    expect(screen()).toBe('main');
    expect(document.activeElement).toBe(nick);
  });
});
