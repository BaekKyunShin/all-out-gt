import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { AccountState } from '../../../online/account';
import type { BoardCourse, BoardQuery } from '../../../online/api';
import type { RankState } from '../../../online/types';
import '../../styles/fonts';
import type { MenuOnline, ResultRank } from '../Menu';
import { memoryStorage, mount, press, repeatKey, type Mounted } from './screenTestKit';

/**
 * 결과 화면(기록 도전)의 L 키(온라인 기록판 — 계획 Task 5.5·5.6, 사용자 결정 2026-12-13 ③): 로그인 전이고 결과 판이 로그인을 권하는 판
 * (첫 기록·신기록의 login)일 때만 「L 로그인」 → 계정 화면, 로그인했으면 결과 판이 있는 어떤 판이든 「L 랭킹」 → 그 코스의 순위 화면.
 * 결과 판·로그인 상태가 바뀌면 조작 안내 줄을 고친다.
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
const LOGIN: RankState = { kind: 'login' };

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
});
afterEach(() => m.dispose());

/** 결과 판을 띄운 뒤 결과 화면을 연다(게임과 같은 차례: 결과 판 → onChallengeFinished → menu.show('results')). */
function showResults(board: ResultRank | undefined): void {
  result.board = board;
  m.menu.show('results');
}

describe('결과 화면(기록 도전) — L 로그인', () => {
  it('로그인 전 + 첫 기록·신기록의 로그인 안내: 조작 안내 줄 끝에 「L 로그인」, L을 누르면 계정 화면(로그인)', async () => {
    for (const outcome of ['first', 'best'] as const) {
      showResults({ outcome, state: LOGIN });
      expect(m.prompts(), outcome).toBe(`${BASE}L로그인`);
    }
    await press('l');
    expect(m.screen()).toBe('account');
    // 닫으면(Esc) 결과 화면으로 — 다시 시작·메뉴로 없이(계정 화면 5.4)
    await press('{Escape}');
    expect(m.screen()).toBe('results');
    expect(m.prompts()).toBe(`${BASE}L로그인`);
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(0);
  });

  it('「L 로그인」 단추를 눌러도 계정 화면', async () => {
    showResults({ outcome: 'first', state: LOGIN });
    const button = m.$$<HTMLButtonElement>('.mn-bar button').find((b) => b.textContent === 'L로그인')!;
    await userEvent.click(button);
    expect(m.screen()).toBe('account');
  });

  it('꾹 누른 L(반복 입력)로는 열지 않는다', async () => {
    showResults({ outcome: 'first', state: LOGIN });
    repeatKey('KeyL');
    expect(m.screen()).toBe('results');
  });

  it('⌫ 다시 시작 · M 트랙·차 바꾸기는 그대로, Enter·Esc·R·Space는 아무 일도 하지 않는다', async () => {
    showResults({ outcome: 'best', state: LOGIN });
    for (const key of ['{Enter}', '{Escape}', 'r', ' ']) await press(key);
    expect(m.screen()).toBe('results');
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(0);
    repeatKey('Backspace');
    expect(m.calls.restart).toBe(0);
    await press('{Backspace}');
    expect(m.calls.restart).toBe(1);
    showResults({ outcome: 'best', state: LOGIN });
    await press('m');
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe('challenge');
  });

  it('로그인을 권하지 않는 판에는 L이 없다(눌러도 아무 일 없음): 이 차로만 빠른 판·못 깬 판 · 올리지 않는 판 · 못 올림 등', async () => {
    const boards: (ResultRank | undefined)[] = [
      { outcome: 'carBest', state: LOGIN },
      { outcome: 'slower' },
      { outcome: 'best' },
      { outcome: 'best', state: { kind: 'failed' } },
      { outcome: 'best', state: { kind: 'pending' } },
      undefined,
    ];
    for (const board of boards) {
      showResults(board);
      expect(m.prompts(), JSON.stringify(board)).toBe(BASE);
      await press('l');
      expect(m.screen(), JSON.stringify(board)).toBe('results');
    }
  });


  it('결과 판이 로그인 안내 → 확인 중으로 바뀌면(로그인 직후) 「L 로그인」이 「L 랭킹」으로 바뀐다', async () => {
    showResults({ outcome: 'first', state: LOGIN });
    account.set({ id: 1, nickname: '달리는거북이' });
    result.set({ outcome: 'first', state: { kind: 'pending' } });
    expect(m.prompts()).toBe(`${BASE}L랭킹`);
    account.clear();
    expect(m.prompts()).toBe(BASE);
    await press('l');
    expect(m.screen()).toBe('results');
    // 다시 로그인을 권하면(올리기 중 로그인이 풀림) 다시 보인다
    result.set({ outcome: 'first', state: LOGIN });
    expect(m.prompts()).toBe(`${BASE}L로그인`);
  });

  it('결과 판이 그대로여도 로그인 상태가 바뀌면(다른 탭에서 로그인) 「L 로그인」이 「L 랭킹」으로 바뀐다', () => {
    showResults({ outcome: 'first', state: LOGIN });
    account.set({ id: 1, nickname: '달리는거북이' });
    expect(m.prompts()).toBe(`${BASE}L랭킹`);
    account.clear();
    expect(m.prompts()).toBe(`${BASE}L로그인`);
  });

  it('결과 화면을 떠나면 더 듣지 않는다(다시 시작·계정 화면)', async () => {
    showResults({ outcome: 'first', state: LOGIN });
    expect(result.listeners.size).toBe(1);
    await press('l');
    expect(m.screen()).toBe('account');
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

describe('결과 화면(기록 도전) — L 랭킹', () => {
  const RANKED: ResultRank = { outcome: 'best', state: { kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91_990 } };

  beforeEach(() => account.set({ id: 1, nickname: '달리는거북이' }));

  it('로그인했으면 조작 안내 줄 끝에 「L 랭킹」, L을 누르면 이 판의 코스(트랙 × 노면) 순위 화면', async () => {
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
