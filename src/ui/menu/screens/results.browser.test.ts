import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { AccountState } from '../../../online/account';
import type { RankState } from '../../../online/types';
import '../../styles/fonts';
import type { MenuOnline, ResultRank } from '../Menu';
import { memoryStorage, mount, press, repeatKey, type Mounted } from './screenTestKit';

/**
 * 결과 화면(기록 도전)의 L 키(온라인 기록판 — 계획 Task 5.5, 사용자 결정 2026-12-13 ③): 로그인 전이고 결과 판이 로그인을 권하는 판
 * (첫 기록·신기록의 login)일 때만 「L 로그인」 → 계정 화면. 결과 판·로그인 상태가 바뀌면 조작 안내 줄을 고친다.
 * 로그인 뒤의 「L 전체 순위」는 순위 화면(5.6)과 함께 붙인다 — 지금은 키가 없다.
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
const cap = navigator.platform.startsWith('Mac') ? 'delete' : 'Backspace';
const BASE = `${cap}다시 시작M트랙·차 바꾸기`;
const LOGIN: RankState = { kind: 'login' };

beforeEach(() => {
  m = mount();
  m.kind = 'challenge';
  account = new AccountState(memoryStorage());
  result = new FakeResult();
  const online: MenuOnline = {
    api: { nickname: never, signup: never, login: never, deleteAccount: never },
    account,
    loggedIn: () => {},
    result: () => result.board,
    onResult: (fn) => {
      result.listeners.add(fn);
      return () => void result.listeners.delete(fn);
    },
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

  it('로그인했으면 L이 없다(「L 전체 순위」는 순위 화면과 함께 — 5.6)', async () => {
    account.set('달리는거북이');
    showResults({ outcome: 'best', state: { kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91_990 } });
    expect(m.prompts()).toBe(BASE);
    await press('l');
    expect(m.screen()).toBe('results');
  });

  it('결과 판이 로그인 안내 → 확인 중으로 바뀌면(로그인 직후) 「L 로그인」이 사라지고 L은 아무 일도 하지 않는다', async () => {
    showResults({ outcome: 'first', state: LOGIN });
    result.set({ outcome: 'first', state: { kind: 'pending' } });
    expect(m.prompts()).toBe(BASE);
    await press('l');
    expect(m.screen()).toBe('results');
    // 다시 로그인을 권하면(올리기 중 로그인이 풀림) 다시 보인다
    result.set({ outcome: 'first', state: LOGIN });
    expect(m.prompts()).toBe(`${BASE}L로그인`);
  });

  it('결과 판이 그대로여도 로그인 상태가 바뀌면(다른 탭에서 로그인) 「L 로그인」이 사라진다', () => {
    showResults({ outcome: 'first', state: LOGIN });
    account.set('달리는거북이');
    expect(m.prompts()).toBe(BASE);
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
