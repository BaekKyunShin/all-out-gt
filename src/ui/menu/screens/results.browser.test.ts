import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { AccountState } from '../../../online/account';
import type { BoardCourse, BoardQuery } from '../../../online/api';
import { LOGIN_REASON } from '../../online/accountModel';
import '../../styles/fonts';
import type { MenuOnline, ResultRank } from '../Menu';
import { memoryStorage, mount, press, repeatKey, type Mounted } from './screenTestKit';

/**
 * 결과 화면(기록 도전)의 키: ⌫ 다시 시작 · M 트랙·차 바꾸기 · L 랭킹(온라인 기록판 — 결과 판이 있는 어떤 판이든 그 코스의 순위 화면).
 * 기록 도전 결과는 늘 로그인한 판이다(로그인 문 — 계정 기록 설계 4절). 그사이 로그아웃했으면 L은 메뉴의 로그인 문을 지난다.
 * 결과 판이 뜨거나 사라지면 조작 안내 줄을 고친다.
 */

/** 가짜 결과 판(게임 쪽 ChallengeRank 자리): set으로 바꾸면 듣는 쪽에 알린다. */
class FakeResult {
  board: ResultRank | undefined;
  readonly listeners = new Set<() => void>();
  set(board: ResultRank | undefined): void {
    this.board = board;
    for (const fn of this.listeners) fn();
  }
}

const never = <T,>(): Promise<T> => new Promise<T>(() => {});

let m: Mounted;
let account: AccountState;
let result: FakeResult;
/** 게임의 지금 기록 도전 코스(challengeCourse). */
let course: BoardCourse | undefined;
/** 랭킹 화면이 물은 순위표(답은 하지 않는다). */
let boards: BoardQuery[];
const cap = navigator.platform.startsWith('Mac') ? 'delete' : 'Backspace';
const BASE = `${cap}다시 시작M트랙·차 바꾸기`;
const RANKED: ResultRank = { outcome: 'best', state: { kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91_990 } };

beforeEach(() => {
  m = mount();
  m.kind = 'challenge';
  account = new AccountState(memoryStorage());
  result = new FakeResult();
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
    result: () => result.board,
    onResult: (fn) => {
      result.listeners.add(fn);
      return () => void result.listeners.delete(fn);
    },
    challengeCourse: () => course,
    onUploaded: () => () => {},
  };
  m.online = online;
  account.set({ id: 1, nickname: '달리는거북이' });
});
afterEach(() => m.dispose());

/** 결과 판을 띄운 뒤 결과 화면을 연다(게임과 같은 차례: 결과 판 → onChallengeFinished → menu.show('results')). */
function showResults(board: ResultRank | undefined): void {
  result.board = board;
  m.menu.show('results');
}

describe('결과 화면(기록 도전) — 키', () => {
  it('⌫ 다시 시작 · M 트랙·차 바꾸기는 그대로, Enter·Esc·R·Space는 아무 일도 하지 않는다', async () => {
    showResults(RANKED);
    for (const key of ['{Enter}', '{Escape}', 'r', ' ']) await press(key);
    expect(m.screen()).toBe('results');
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(0);
    repeatKey('Backspace');
    expect(m.calls.restart).toBe(0);
    await press('{Backspace}');
    expect(m.calls.restart).toBe(1);
    showResults(RANKED);
    await press('m');
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe('challenge');
  });

  it('결과 화면을 떠나면 더 듣지 않는다(다시 시작·랭킹 화면)', async () => {
    showResults(RANKED);
    expect(result.listeners.size).toBe(1);
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    expect(result.listeners.size).toBe(0);
    await press('{Escape}');
    expect(result.listeners.size).toBe(1);
    await press('{Backspace}');
    expect(m.menu.visible).toBe(false);
    expect(result.listeners.size).toBe(0);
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
  const RACE = 'R다시 시작M메뉴로';
  beforeEach(() => {
    m.kind = 'race';
    // 이 기기에서 로그인했다가 로그아웃한 손님(계정 화면이 로그인 탭으로 열린다)
    account.clear();
  });

  it('조작 안내 줄 끝에 「L 로그인」 — L이면 계정 화면(로그인 문이 아니라 까닭 줄 없음), Esc로 결과 화면(게임은 그대로)', async () => {
    m.menu.show('results');
    expect(m.prompts()).toBe(`${RACE}L로그인`);
    await press('l');
    expect(m.screen()).toBe('account');
    expect(m.$('.ol-card')!.dataset.mode).toBe('login');
    expect(m.$('.ol-card__reason')!.hidden).toBe(true);
    await press('{Escape}');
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

  it('결과 화면을 떠나면 로그인 상태를 듣지 않는다 — M으로 메인에 간 뒤 로그인해도 메인 안내 줄 그대로', async () => {
    m.menu.show('results');
    await press('m');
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
});

describe('결과 화면(기록 도전) — L 랭킹', () => {
  it('조작 안내 줄 끝에 「L 랭킹」, L을 누르면 이 판의 코스(트랙 × 노면) 순위 화면', async () => {
    showResults(RANKED);
    expect(m.prompts()).toBe(`${BASE}L랭킹`);
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    expect(boards).toEqual([{ trackId: 'city', surface: 'wet' }]);
    expect(m.$('.ol-lb__track .k-track__name')?.textContent).toBe('네오 시티 서킷');
  });

  it('Esc로 결과 화면에 돌아온다: 게임을 메뉴로 돌리지도 다시 시작하지도 않고, 결과 판을 다시 듣는다', async () => {
    showResults(RANKED);
    await press('l');
    expect(result.listeners.size).toBe(0);
    // 랭킹 화면의 Esc·⌫는 뒤로(메뉴 공통) — 결과 화면의 다시 시작이 아니다
    await press('{Escape}');
    expect(m.screen()).toBe('results');
    expect(m.prompts()).toBe(`${BASE}L랭킹`);
    expect(result.listeners.size).toBe(1);
    await press('l');
    await press('{Backspace}');
    expect(m.screen()).toBe('results');
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(0);
  });

  it('결과 화면에서 열어도 배경 카메라에 순위 화면 구도를 알린다(결승 장면 위에서는 게임이 무시한다 — Game.setMenuStage)', async () => {
    showResults(RANKED);
    await press('l');
    expect(m.calls.stage.at(-1)).toBe('leaderboard');
  });

  it('코스는 결과 판이 아니라 게임의 기록 도전 설정에서 읽는다: 순위 줄 없는 판 · 올리지 않은 판 · 못 올린 판에서도 같은 코스', async () => {
    const boardsOf: (ResultRank | undefined)[] = [
      { outcome: 'carBest', state: { kind: 'rank', rank: 12, prevRank: 12, total: 1284, lapMs: 95_200 } },
      { outcome: 'slower' },
      { outcome: 'best', state: { kind: 'failed' } },
      { outcome: 'first', state: { kind: 'pending' } },
    ];
    for (const board of boardsOf) {
      boards = [];
      showResults(board);
      expect(m.prompts(), JSON.stringify(board)).toBe(`${BASE}L랭킹`);
      await press('l');
      expect(m.screen(), JSON.stringify(board)).toBe('leaderboard');
      expect(boards, JSON.stringify(board)).toEqual([{ trackId: 'city', surface: 'wet' }]);
    }
  });

  it('「L 랭킹」 단추를 눌러도 순위 화면', async () => {
    showResults(RANKED);
    const button = m.$$<HTMLButtonElement>('.mn-bar button').find((b) => b.textContent === 'L랭킹')!;
    await userEvent.click(button);
    expect(m.screen()).toBe('leaderboard');
  });

  it('꾹 누른 L(반복 입력)로는 열지 않는다', () => {
    showResults(RANKED);
    repeatKey('KeyL');
    expect(m.screen()).toBe('results');
  });

  it('결과 판이 뜨거나 사라지면 L 칸을 고친다', () => {
    showResults(undefined);
    expect(m.prompts()).toBe(BASE);
    result.set(RANKED);
    expect(m.prompts()).toBe(`${BASE}L랭킹`);
    result.set(undefined);
    expect(m.prompts()).toBe(BASE);
  });

  it('그사이 로그아웃했어도(다른 탭) L 랭킹 그대로 — 누르면 로그인 문(계정 화면, 까닭 줄은 랭킹)', async () => {
    showResults(RANKED);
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
    showResults(undefined);
    expect(m.prompts()).toBe(BASE);
    course = undefined;
    showResults(RANKED);
    expect(m.prompts()).toBe(BASE);
    await press('l');
    expect(m.screen()).toBe('results');
  });
});
