import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { AccountState } from '../../../online/account';
import type { BoardCourse, BoardQuery } from '../../../online/api';
import { MemStorage } from '../../../save/storageTestKit';
import { GUEST_RACE_NOTE } from '../../copy';
import { Results } from '../../hud/Results';
import { isMac } from '../../kit/platform';
import { LOGIN_REASON } from '../../online/accountModel';
import '../../styles/fonts';
import type { MenuOnline } from '../Menu';
import { mount, press, repeatKey, type Mounted } from './screenTestKit';

/**
 * 결과 화면의 키: 두 종류가 같다 — ⌫ 다시 시작 · M 트랙·차 바꾸기 · Esc 메뉴로. 거기에 손님 레이스는 L 로그인,
 * 기록 도전은 L 랭킹(온라인 기록판 — 결과 판이 있는 어떤 판이든 그 코스의 랭킹 화면).
 * 기록 도전 결과는 늘 로그인한 판이다(로그인 문 — 계정 기록 설계 4절). 그사이 로그아웃했으면 L은 메뉴의 로그인 문을 지난다.
 * 결과 판이 뜨거나 사라지면 조작 안내 줄을 고친다.
 */

const never = <T,>(): Promise<T> => new Promise<T>(() => {});

let m: Mounted;
let account: AccountState;
/** 게임의 기록 도전 결과 판이 떠 있는지(ChallengeRank.shown 자리)와 그 바뀜을 듣는 쪽. */
let shown: boolean;
const listeners = new Set<() => void>();
/** 결과 판이 뜨거나 사라진다(듣는 쪽에 알린다). */
const setShown = (on: boolean): void => {
  shown = on;
  for (const fn of listeners) fn();
};
/** 게임의 지금 기록 도전 코스(challengeCourse). */
let course: BoardCourse | undefined;
/** 랭킹 화면이 물은 순위표(답은 하지 않는다). */
let boards: BoardQuery[];
const cap = navigator.platform.startsWith('Mac') ? 'delete' : 'Backspace';
const BASE = `${cap}다시 시작M트랙·차 바꾸기Esc메뉴로`;
/** 결과가 막 떴을 때 Esc를 듣지 않는 동안이 지나기를 기다린다. */
const escReady = (): Promise<void> => new Promise((r) => setTimeout(r, 520));

beforeEach(() => {
  m = mount();
  m.kind = 'challenge';
  account = new AccountState(new MemStorage());
  shown = false;
  listeners.clear();
  course = { trackId: 'city', surface: 'wet' };
  boards = [];
  const online: MenuOnline = {
    api: {
      nickname: never,
      signup: never,
      login: never,
      logout: never,
      deleteAccount: never,
      board: (q) => {
        boards.push(q);
        return never();
      },
    },
    account,
    loggedIn: () => {},
    accountDeleted: () => {},
    resultShown: () => shown,
    onResult: (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    challengeCourse: () => course,
    onUploaded: () => () => {},
    rival: { choose: () => {}, view: () => undefined, subscribe: () => () => {} },
  };
  m.online = online;
  account.set({ id: 1, nickname: '달리는거북이' });
});
afterEach(() => m.dispose());

/** 결과 판을 띄운 뒤 결과 화면을 연다(게임과 같은 차례: 결과 판 → onChallengeFinished → menu.show('results')). board = 결과 판이 떠 있다. */
function showResults(board = true): void {
  shown = board;
  m.menu.show('results');
}

describe.each([
  ['race', 'setup'],
  ['challenge', 'challenge'],
] as const)('결과 화면(%s) — 키', (kind, setup) => {
  beforeEach(() => {
    m.kind = kind;
  });

  it('⌫ 다시 시작 · M 트랙·차 바꾸기(그 종류의 설정) — Enter·R·Space는 아무 일도 하지 않는다', async () => {
    showResults(false);
    expect(m.prompts()).toBe(BASE);
    for (const key of ['{Enter}', 'r', ' ']) await press(key);
    expect(m.screen()).toBe('results');
    expect(m.calls.restart).toBe(0);
    repeatKey('Backspace');
    expect(m.calls.restart).toBe(0);
    await press('{Backspace}');
    expect(m.calls.restart).toBe(1);
    showResults(false);
    await press('m');
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe(setup);
  });

  it('맥의 앞으로 지우는 Delete도 다시 시작이다(윈도우에서는 아무 일도 없다)', async () => {
    showResults(false);
    await press('{Delete}');
    expect(m.calls.restart).toBe(isMac() ? 1 : 0);
  });

  it('Esc 메뉴로 — 결과가 막 떴을 때(0.5초)와 꾹 누른 Esc는 듣지 않는다(결승 직전 일시정지하려던 Esc)', async () => {
    showResults(false);
    await press('{Escape}');
    expect(m.screen()).toBe('results');
    await escReady();
    repeatKey('Escape');
    expect([m.screen(), m.calls.backToMenu]).toEqual(['results', 0]);
    await press('{Escape}');
    expect([m.screen(), m.calls.backToMenu]).toEqual(['main', 1]);
  });

  it('결과 판에도 같은 단추 셋을 놓는다(L은 조작 안내 줄에만) — 누르면 키와 같은 일', () => {
    showResults(true);
    expect(m.resultActions.map((a) => [...a.keys, a.label])).toEqual([
      [cap, '다시 시작'],
      ['M', '트랙·차 바꾸기'],
      ['Esc', '메뉴로'],
    ]);
    m.resultActions[2]!.action!();
    expect(m.screen()).toBe('main');
    showResults(true);
    m.resultActions[1]!.action!();
    expect(m.screen()).toBe(setup);
    showResults(true);
    m.resultActions[0]!.action!();
    expect(m.calls.restart).toBe(1);
  });
});

describe('결과 화면(기록 도전)', () => {

  it('결과 화면을 떠나면 더 듣지 않는다(다시 시작·랭킹 화면)', async () => {
    showResults();
    expect(listeners.size).toBe(1);
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    expect(listeners.size).toBe(0);
    await press('{Escape}');
    expect(listeners.size).toBe(1);
    await press('{Backspace}');
    expect(m.menu.visible).toBe(false);
    expect(listeners.size).toBe(0);
  });

  it('온라인 기록판이 없으면(옛 경로) L 없이 지금과 같다', async () => {
    m.online = undefined;
    m.menu.show('results');
    expect(m.prompts()).toBe(BASE);
    await press('l');
    expect(m.screen()).toBe('results');
  });
});

describe('결과 화면(레이스) — 손님(로그인 전)', () => {
  const RACE = BASE;
  beforeEach(() => {
    m.kind = 'race';
    // 이 기기에서 로그인했다가 로그아웃한 손님(계정 화면이 로그인 탭으로 열린다)
    account.clear();
  });

  it('조작 안내 줄 끝에 「L 로그인」 — L이면 계정 화면(맨 위 까닭 줄은 결과표 아래 한 줄 그대로), Esc로 결과 화면(게임은 그대로)', async () => {
    m.menu.show('results');
    expect(m.prompts()).toBe(`${RACE}L로그인`);
    await press('l');
    expect(m.screen()).toBe('account');
    expect(m.$('.ol-card')!.dataset.mode).toBe('login');
    expect(m.$('.ol-card__reason')!.hidden).toBe(false);
    expect(m.$('.ol-card__reason')!.textContent).toBe(GUEST_RACE_NOTE);
    // 카드를 닫은 Esc를 한 번 더 눌러도 결과를 지나치지 않는다
    await press('{Escape}{Escape}');
    expect(m.screen()).toBe('results');
    expect(m.prompts()).toBe(`${RACE}L로그인`);
    expect([m.calls.restart, m.calls.backToMenu]).toEqual([0, 0]);
  });

  it('「L 로그인」 단추도 같다 · 꾹 누른 L(반복 입력)로는 열지 않는다', async () => {
    m.menu.show('results');
    repeatKey('KeyL');
    expect(m.screen()).toBe('results');
    const button = m.$$<HTMLButtonElement>('.mn-bar button').find((b) => b.textContent === 'L로그인')!;
    await userEvent.click(button);
    expect(m.screen()).toBe('account');
  });

  it('계정 화면에서 로그인하면 결과 화면으로 돌아오고 L 칸이 사라진다(끝난 판은 기록하지 않는다 — 「다음 레이스부터」)', async () => {
    m.online = { ...m.online!, api: { ...m.online!.api, login: (nickname) => Promise.resolve({ ok: true, value: { id: 1, nickname } }) } };
    m.menu.show('results');
    await press('l');
    await press('secret!!{Enter}');
    await expect.poll(() => m.screen()).toBe('results');
    expect(account.nickname).toBe('달리는거북이');
    expect(m.prompts()).toBe(RACE);
    await press('l');
    expect(m.screen()).toBe('results');
    expect([m.calls.restart, m.calls.backToMenu]).toEqual([0, 0]);
  });

  it('결과 화면을 보는 동안 로그인·로그아웃하면(다른 탭) L 칸을 고친다', () => {
    m.menu.show('results');
    account.set({ id: 1, nickname: '달리는거북이' });
    expect(m.prompts()).toBe(RACE);
    account.clear();
    expect(m.prompts()).toBe(`${RACE}L로그인`);
  });

  it('결과 화면을 떠나면 로그인 상태를 듣지 않는다 — Esc로 메인에 간 뒤 로그인해도 메인 안내 줄 그대로', async () => {
    m.menu.show('results');
    await escReady();
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    const main = m.prompts();
    account.set({ id: 1, nickname: '달리는거북이' });
    expect(m.prompts()).toBe(main);
  });

  it('로그인한 레이스 · 온라인 기록판이 없으면(옛 경로) L이 없다 — 눌러도 아무 일 없음', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('results');
    expect(m.prompts()).toBe(RACE);
    await press('l');
    expect(m.screen()).toBe('results');
    account.clear();
    m.online = undefined;
    m.menu.show('results');
    expect(m.prompts()).toBe(RACE);
    await press('l');
    expect(m.screen()).toBe('results');
  });

  /*
   * 계정 카드가 떠 있는 동안 결과표를 감춘다(모든 창 폭 — A04 검토: 1024에서는 카드가 결과표 왼쪽 절반을 덮고 반투명 카드 안에 아래 글자가 비쳤다.
   * 기록 도전 결과 위 랭킹 화면이 결과 판을 감추는 것과 같다). 까닭(결과표 아래 한 줄)은 카드 맨 위로 옮겨 간다. Esc로 돌아오면 그대로 보인다.
   */
  it.each([
    [1920, 1080],
    [1280, 800],
    [1024, 768],
  ] as const)('%i×%i: 계정 카드가 떠 있는 동안만 결과표를 감추고, Esc로 돌아오면 그대로(다시 그리지 않는다)', async (w, h) => {
    await page.viewport(w, h);
    const hud = document.createElement('div');
    hud.className = 'hud';
    m.host.append(hud);
    const table = new Results(hud);
    table.show([{ position: 1, name: 'Aventador SVJ', timeMs: 254_000, bestLapMs: 83_184, isPlayer: true }], '레이스 결과', { position: 1, total: 4, note: GUEST_RACE_NOTE });
    const el = m.host.querySelector<HTMLElement>('.hud-results')!;
    const visible = (): boolean => getComputedStyle(el).visibility === 'visible';
    m.menu.show('results');
    expect(visible()).toBe(true);
    const first = el.firstElementChild;
    await press('l');
    expect(m.screen()).toBe('account');
    expect(visible()).toBe(false);
    await press('{Escape}');
    expect(m.screen()).toBe('results');
    expect(visible()).toBe(true);
    expect(el.firstElementChild).toBe(first);
  });

  it('계정 카드에서 로그인해 결과 화면으로 돌아와도 결과표가 그대로 다시 보인다(다시 그리지 않는다)', async () => {
    await page.viewport(1024, 768);
    m.online = { ...m.online!, api: { ...m.online!.api, login: (nickname) => Promise.resolve({ ok: true, value: { id: 1, nickname } }) } };
    const hud = document.createElement('div');
    hud.className = 'hud';
    m.host.append(hud);
    new Results(hud).show([{ position: 1, name: 'Aventador SVJ', timeMs: 254_000, bestLapMs: 83_184, isPlayer: true }], '레이스 결과', { position: 1, total: 4, note: GUEST_RACE_NOTE });
    const el = m.host.querySelector<HTMLElement>('.hud-results')!;
    const visible = (): boolean => getComputedStyle(el).visibility === 'visible';
    m.menu.show('results');
    const first = el.firstElementChild;
    await press('l');
    expect(visible()).toBe(false);
    await press('secret!!{Enter}');
    await expect.poll(() => m.screen()).toBe('results');
    expect(account.nickname).toBe('달리는거북이');
    expect(visible()).toBe(true);
    expect(el.firstElementChild).toBe(first);
  });
});

describe('결과 화면(기록 도전) — L 랭킹', () => {
  it('조작 안내 줄 끝에 「L 랭킹」, L을 누르면 이 판의 코스(트랙 × 노면) 랭킹 화면', async () => {
    showResults();
    expect(m.prompts()).toBe(`${BASE}L랭킹`);
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    expect(boards).toEqual([{ trackId: 'city', surface: 'wet' }]);
    expect(m.$('.ol-lb__track .k-track__name')?.textContent).toBe('네오 시티 서킷');
  });

  it('Esc로 결과 화면에 돌아온다: 게임을 메뉴로 돌리지도 다시 시작하지도 않고, 결과 판을 다시 듣는다', async () => {
    showResults();
    await press('l');
    expect(listeners.size).toBe(0);
    // 랭킹 화면의 Esc·⌫는 뒤로(메뉴 공통) — 결과 화면의 다시 시작이 아니다
    await press('{Escape}');
    expect(m.screen()).toBe('results');
    expect(m.prompts()).toBe(`${BASE}L랭킹`);
    expect(listeners.size).toBe(1);
    await press('l');
    await press('{Backspace}');
    expect(m.screen()).toBe('results');
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(0);
  });

  it('결과 화면에서 열어도 배경 카메라에 랭킹 화면 구도를 알린다(결승 장면 위에서는 게임이 무시한다 — Game.setMenuStage)', async () => {
    showResults();
    await press('l');
    expect(m.calls.stage.at(-1)).toBe('leaderboard');
  });

  it('「L 랭킹」 단추를 눌러도 랭킹 화면', async () => {
    showResults();
    const button = m.$$<HTMLButtonElement>('.mn-bar button').find((b) => b.textContent === 'L랭킹')!;
    await userEvent.click(button);
    expect(m.screen()).toBe('leaderboard');
  });

  it('꾹 누른 L(반복 입력)로는 열지 않는다', () => {
    showResults();
    repeatKey('KeyL');
    expect(m.screen()).toBe('results');
  });

  it('결과 판이 뜨거나 사라지면 L 칸을 고친다', () => {
    showResults(false);
    expect(m.prompts()).toBe(BASE);
    setShown(true);
    expect(m.prompts()).toBe(`${BASE}L랭킹`);
    setShown(false);
    expect(m.prompts()).toBe(BASE);
  });

  it('그사이 로그아웃했어도(다른 탭) L 랭킹 그대로 — 누르면 로그인 문(계정 화면, 까닭 줄은 랭킹)', async () => {
    showResults();
    account.clear();
    expect(m.prompts()).toBe(`${BASE}L랭킹`);
    await press('l');
    expect(m.screen()).toBe('account');
    expect(m.$('.ol-card__reason')?.textContent).toBe(LOGIN_REASON.leaderboard);
    expect(boards).toEqual([]);
    await press('{Escape}');
    expect(m.screen()).toBe('results');
  });

  it('결과 판이 없거나 게임이 코스를 모르면 L이 없다', async () => {
    showResults(false);
    expect(m.prompts()).toBe(BASE);
    course = undefined;
    showResults();
    expect(m.prompts()).toBe(BASE);
    await press('l');
    expect(m.screen()).toBe('results');
  });
});
