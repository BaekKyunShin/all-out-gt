import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { outcomeView } from '../../../app/challengeOutcome';
import { boardEdge } from '../../../app/menuStage';
import { AccountState } from '../../../online/account';
import type { ApiResult, BoardCourse, BoardQuery } from '../../../online/api';
import type { Board, BoardRow } from '../../../online/types';
import { MemStorage } from '../../../save/storageTestKit';
import type { RivalChoice, RivalView } from '../types';
import { PICK_NOTE } from '../../copy';
import { ChallengeResult } from '../../hud/ChallengeResult';
import '../../styles/fonts';
// 게임(main.ts)과 같은 전역 규칙(box-sizing: border-box 등) — 판 높이 공식이 게임과 같은 상자 모델에서 맞는지 본다.
import '../../styles/global.css';
import { mount, press, type Mounted } from './screenTestKit';

/**
 * 랭킹 화면(메뉴 화면 `leaderboard` — 계획 Task 5.6, 설계 2-3, 확정 시안 lab/leaderboard.html): 코스(트랙 × 노면) 하나의 순위.
 * 여는 길은 openLeaderboard(코스) — 온 화면이 이력에 남아 Esc로 돌아간다. 등급 탭 ←→·Q/E, 늦게 온 옛 답은 버린다.
 * 줄을 골라(↑↓ · Enter · 클릭) 그 사람과 겨룬다(1-c 설계 2-1 — 그 코스의 기록 도전 설정으로).
 */

/** 한 번 부른 순위표 요청과, 그 답을 손으로 정하는 함수(날아가는 동안을 흉내 낸다). */
interface BoardCall {
  q: BoardQuery;
  answer(r: ApiResult<Board>): void;
}

class FakeApi {
  readonly boards: BoardCall[] = [];
  board = (q: BoardQuery): Promise<ApiResult<Board>> => new Promise((res) => this.boards.push({ q, answer: res }));
  nickname = never;
  signup = never;
  login = never;
  logout = never;
  deleteAccount = never;
  /** 마지막 요청. */
  get last(): BoardCall {
    return this.boards.at(-1)!;
  }
}

function never<T>(): Promise<T> {
  return new Promise<T>(() => {});
}

/** 마이크로태스크(답을 받은 뒤의 then)가 돌 때까지. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const NICKS = ['Kairo', '새벽질주', 'apex_hunter', '레드라인', 'NightOwl', '코너킹', '바다바람', 'Hayabusa', '드리프트장인', 'slipstream'];
const row = (rank: number, nickname: string, lapMs: number, me = false): BoardRow => ({ rank, nickname, lapMs, carId: 'porsche-911-gt3-rs', assists: 1, me });
/** 10명 + 내 바로 위(36위) + 내 기록(37위 — 10위 밖). 가장 긴 순위표다. */
const TEN_AND_ME: Board = {
  top: NICKS.map((n, i) => row(i + 1, n, 91_482 + i * 250)),
  above: row(36, '해안도로', 95_189),
  me: row(37, '달리는거북이', 95_402, true),
  total: 1284,
};
const TEN: Board = { top: TEN_AND_ME.top, total: 1284 };
/** 나 혼자(1위). */
const SOLO: Board = { top: [row(1, '달리는거북이', 91_482, true)], me: row(1, '달리는거북이', 91_482, true), total: 1 };
const ok = (value: Board): ApiResult<Board> => ({ ok: true, value });

let m: Mounted;
let api: FakeApi;
let account: AccountState;
/** 랭킹에서 고른 상대(online.rival.choose의 인자 차례 — undefined = 지움, 내 최고 기록과 겨룸). */
let chosen: (RivalChoice | undefined)[];
/** 올리기 답(순위로 끝난 판의 코스)을 듣는 쪽 — 게임에서는 App이 uploader.onRank를 잇는다. */
const uploaded = new Set<(course: BoardCourse) => void>();
/** 그 코스의 판이 순위로 올라갔다고 알린다. */
const upload = (course: BoardCourse): void => {
  for (const fn of [...uploaded]) fn(course);
};
const COAST_DRY: BoardCourse = { trackId: 'coast', surface: 'dry' };

beforeEach(() => {
  uploaded.clear();
  chosen = [];
  m = mount();
  api = new FakeApi();
  // 랭킹은 로그인해야 열린다(로그인 문 — 손님 길은 계정 화면 시험이 지킨다). 보는 동안의 로그아웃은 다른 탭처럼 account.clear로.
  account = new AccountState(new MemStorage());
  account.set({ id: 1, nickname: '달리는거북이' });
  m.online = {
    api,
    account,
    loggedIn: () => {},
    accountDeleted: () => {},
    resultShown: () => false,
    onResult: () => () => {},
    challengeCourse: () => undefined,
    onUploaded: (fn) => {
      uploaded.add(fn);
      return () => uploaded.delete(fn);
    },
    // 게임처럼 고르면 곧 받는 중인 상대가 된다(기록 도전 설정의 목표 줄이 읽는다).
    rival: {
      choose: (c) => void chosen.push(c),
      view: (): RivalView | undefined => {
        const c = chosen.at(-1);
        return c && { choice: c, state: 'loading' };
      },
      subscribe: () => () => {},
    },
  };
});
afterEach(() => m.dispose());

/** 여기부터 고른 것만 센다: 메인 · 기록 화면에 닿으며 지운 것(기록 도전 밖 — Menu 시험이 지킨다)은 빼고 랭킹이 고른 것만. */
const countFromHere = (): void => void (chosen.length = 0);

/** 메인에서 그 코스의 랭킹 화면을 연다(온 화면 = 메인). */
function openFromMain(course: BoardCourse = COAST_DRY): void {
  m.menu.show('main');
  countFromHere();
  m.menu.openLeaderboard(course);
}

const lines = (): string[] => m.$$('.ol-lb__row:not(.is-skel) .ol-lb__nick').map((e) => e.textContent ?? '');
const skeleton = (): number => m.$$('.ol-lb__row.is-skel').length;
const tab = (): string => m.$('.ol-lb__tab.is-selected')?.textContent ?? '';
const sub = (): string => m.$('.ol-lb__track .k-track__sub')?.textContent ?? '';
const message = (): string => m.$('.ol-lb__msgline')?.textContent ?? '';
const queries = (): BoardQuery[] => api.boards.map((c) => c.q);

describe('랭킹 — 여는 길', () => {
  it('온라인 기록판이 없으면(옛 경로) 열지 않는다', () => {
    m.online = undefined;
    openFromMain();
    expect(m.screen()).toBe('main');
  });

  it('열면 제목 「랭킹」 + 그 코스(트랙 이름 · 노면), 배경 카메라는 랭킹 화면 구도', () => {
    openFromMain({ trackId: 'city', surface: 'wet' });
    expect(m.screen()).toBe('leaderboard');
    expect(m.$('.mn-head')?.textContent).toBe('랭킹');
    expect(m.$('.ol-lb__track .k-track__name')?.textContent).toBe('네오 시티 서킷');
    expect(sub()).toBe('젖은 노면');
    expect(m.calls.stage.at(-1)).toBe('leaderboard');
  });

  it('열면 그 코스 · 「전체」 탭(등급 없이)을 묻고, 답이 올 때까지 같은 짜임의 빈 막대 열 줄', () => {
    openFromMain();
    expect(queries()).toEqual([{ trackId: 'coast', surface: 'dry' }]);
    expect(tab()).toBe('전체');
    expect(skeleton()).toBe(10);
    expect(m.$('.ol-lb')?.getAttribute('aria-busy')).toBe('true');
    // 읽는 화면: 포커스 판이 없다
    expect(m.focused()).toBeNull();
  });

  it('Esc로 온 화면(메인)으로 돌아간다', async () => {
    openFromMain();
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('로그인 전이면 열지 않고 로그인 문(계정 화면)', () => {
    account.clear();
    openFromMain();
    expect(m.screen()).toBe('account');
    expect(api.boards).toEqual([]);
  });
});

describe('랭킹 — 순위표', () => {
  it('답이 오면 10명 + 「⋮」 + 내 바로 위 + 10위 밖 내 줄, 노면 옆에 인원', async () => {
    openFromMain();
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    expect(skeleton()).toBe(0);
    expect(lines()).toEqual([...NICKS, '해안도로', '달리는거북이']);
    expect(m.$('.ol-lb__row.is-me .ol-lb__rank')?.textContent).toBe('37');
    expect(m.$('.ol-lb__more')).not.toBeNull();
    expect(sub()).toBe('마른 노면 · 1,284명');
    expect(m.prompts()).toBe('↑↓상대←→등급Esc뒤로');
  });

  it('내가 1위면 내 줄(옅은 판 + 굵은 글자)의 시각도 전체 최고 보라(--best), 다른 줄 시각은 흰색', async () => {
    openFromMain();
    const top = NICKS.map((n, i) => row(i + 1, i === 0 ? '달리는거북이' : n, 91_482 + i * 250, i === 0));
    api.last.answer(ok({ top, me: top[0], total: 1284 }));
    await settle();
    const time = (sel: string): string => getComputedStyle(m.$(sel)!).color;
    // 처음 포커스는 내 줄 — 흰 판 위에서는 짙은 보라(--best-ink)
    expect(m.focused()).toBe(m.$('.ol-lb__row.is-me'));
    expect(time('.ol-lb__row.is-me .ol-lb__time')).toBe('rgb(122, 31, 208)');
    await press('{ArrowDown}');
    expect(time('.ol-lb__row.is-me .ol-lb__time')).toBe('rgb(180, 92, 255)');
    expect(getComputedStyle(m.$('.ol-lb__row.is-me .ol-lb__time')!).fontWeight).toBe('700');
    expect(time('.ol-lb__row:not(.is-me):not(.is-focus) .ol-lb__time')).toBe('rgb(244, 245, 241)');
  });

  it('아무도 없으면 「아직 기록이 없습니다」', async () => {
    openFromMain();
    api.last.answer(ok({ top: [], total: 0 }));
    await settle();
    expect(message()).toBe('아직 기록이 없습니다');
    expect(lines()).toEqual([]);
  });
});

describe('랭킹 — 판 높이', () => {
  /** 판 높이(들어오는 연출을 끝낸 뒤). */
  const height = async (): Promise<number> => {
    await settle();
    for (const a of document.getAnimations()) if (a.playState !== 'running' || a.effect?.getComputedTiming().iterations !== Infinity) a.finish();
    return m.$('.ol-lb')!.getBoundingClientRect().height;
  };

  it.each([
    [1920, 1080],
    [1280, 720],
    [1024, 768],
  ] as const)('%i×%i: 줄 수와 상관없이 늘 「10줄 + ⋮ + 바로 위 + 내 줄」 높이 — 탭을 바꿔도 판이 출렁이지 않는다(빈 막대 · 빈 순위표 · 못 불러옴 · 보는 동안 로그아웃해 내 줄이 없어도 같다)', async (w, hgt) => {
    await page.viewport(w, hgt);
    try {
      openFromMain();
      const loading = await height();
      api.last.answer(ok(TEN_AND_ME));
      const full = await height();
      await press('{ArrowRight}');
      api.last.answer(ok({ top: [row(1, 'S만', 90_000), row(2, '둘째', 91_000)], total: 2 }));
      const two = await height();
      await press('{ArrowRight}');
      api.last.answer(ok({ top: [], total: 0 }));
      const empty = await height();
      await press('{ArrowRight}');
      api.last.answer({ ok: false, error: 'offline' });
      const failed = await height();
      // 나 혼자: 표 아래 안내 줄이 없어도 그 자리는 남는다
      await press('{Enter}');
      api.last.answer(ok(SOLO));
      const solo = await height();
      expect(m.$('.ol-lb__note')).toBeNull();
      account.clear();
      api.last.answer(ok(TEN));
      const outTen = await height();
      await press('{ArrowLeft}');
      api.last.answer(ok({ top: [row(1, 'A만', 92_000)], total: 1 }));
      const outOne = await height();
      expect({ loading, two, empty, failed, solo, outTen, outOne }).toEqual({
        loading: full,
        two: full,
        empty: full,
        failed: full,
        solo: full,
        outTen: full,
        outOne: full,
      });
      // 고정 높이는 가장 긴 표(10줄 + ⋮ + 바로 위 + 내 줄) + 표 아래 안내 줄과 같다 — 더 크면 가장 긴 표 아래에도 빈 자리가 남는다.
      account.set({ id: 1, nickname: '달리는거북이' });
      api.last.answer(ok(TEN_AND_ME));
      await height();
      const filled = m.$('.ol-lb__table')!.getBoundingClientRect().height + m.$('.ol-lb__note')!.getBoundingClientRect().height;
      expect(m.$('.ol-lb__body')!.getBoundingClientRect().height).toBeCloseTo(filled, 0);
      // 줄이 적으면 아래는 판 바탕만: 표는 위에 붙는다(머리 바로 아래).
      const head = m.$('.ol-lb__head')!.getBoundingClientRect();
      expect(m.$('.ol-lb__table')!.getBoundingClientRect().top - head.bottom).toBeLessThan(2);
      // 가장 긴 표여도 판은 조작 안내 줄 위에서 끝난다(1280×720이 가장 빠듯하다).
      expect(m.$('.mn-bar')!.getBoundingClientRect().top - m.$('.ol-lb')!.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(8);
    } finally {
      await page.viewport(1280, 720);
    }
  });
});

describe('랭킹 — 등급 탭', () => {
  it('←→·Q/E로 전체 · S · A · B를 옮기며 그 등급을 묻고(빈 막대부터), 끝에서 멈춘다', async () => {
    openFromMain();
    api.last.answer(ok(TEN));
    await settle();
    await press('{ArrowRight}');
    expect(tab()).toBe('S');
    expect(skeleton()).toBe(10);
    expect(api.last.q).toEqual({ trackId: 'coast', surface: 'dry', carClass: 'S' });
    await press('e');
    expect(tab()).toBe('A');
    expect(api.last.q.carClass).toBe('A');
    await press('{ArrowRight}');
    expect(tab()).toBe('B');
    const asked = api.boards.length;
    await press('{ArrowRight}');
    await press('e');
    expect(tab()).toBe('B');
    expect(api.boards.length).toBe(asked);
    await press('q');
    expect(tab()).toBe('A');
    // 화면은 그대로(탭은 포커스 판 없이 바로 바뀐다)
    expect(m.screen()).toBe('leaderboard');
    expect(m.focused()).toBeNull();
  });

  it('탭을 빠르게 바꾸면 늦게 온 옛 답은 버린다(지금 탭의 답만 그린다)', async () => {
    openFromMain();
    const first = api.last;
    await press('{ArrowRight}');
    const s = api.last;
    await press('{ArrowRight}');
    const a = api.last;
    // 「전체」·S의 답이 A를 고른 뒤에 온다
    first.answer(ok(TEN));
    s.answer(ok({ top: [row(1, 'S만', 90_000)], total: 1 }));
    await settle();
    expect(tab()).toBe('A');
    expect(skeleton()).toBe(10);
    a.answer(ok({ top: [row(1, 'A만', 92_000)], total: 1 }));
    await settle();
    expect(lines()).toEqual(['A만']);
  });

  it('이 화면에서 이미 받은 탭으로 돌아가면 다시 묻지 않고 바로 그 순위표(빈 막대로 깜빡이지 않는다)', async () => {
    openFromMain();
    api.last.answer(ok(TEN));
    await settle();
    await press('{ArrowRight}');
    api.last.answer(ok({ top: [row(1, 'S만', 90_000)], total: 1 }));
    await settle();
    const asked = api.boards.length;
    await press('{ArrowLeft}');
    expect(skeleton()).toBe(0);
    expect(lines()).toEqual(NICKS);
    await press('{ArrowRight}');
    expect(lines()).toEqual(['S만']);
    expect(api.boards.length).toBe(asked);
  });

  it('탭을 눌러도 바뀐다', async () => {
    openFromMain();
    const b = m.$$<HTMLButtonElement>('.ol-lb__tab').find((t) => t.textContent === 'B')!;
    await userEvent.click(b);
    expect(tab()).toBe('B');
    expect(api.last.q.carClass).toBe('B');
  });
});

describe('랭킹 — 못 불러옴', () => {
  it('「랭킹을 불러오지 못했습니다」 + 다시 불러오기에 포커스 · 안내 줄 Enter 다시 불러오기 → Enter로 같은 탭을 다시 묻는다', async () => {
    openFromMain();
    await press('{ArrowRight}');
    api.last.answer({ ok: false, error: 'offline' });
    await settle();
    expect(message()).toBe('랭킹을 불러오지 못했습니다');
    const retry = m.$('.ol-lb__retry');
    expect(retry?.textContent).toBe('다시 불러오기');
    expect(m.focused()).toBe(retry);
    expect(m.prompts()).toBe('←→등급Enter다시 불러오기Esc뒤로');
    const asked = api.boards.length;
    await press('{Enter}');
    expect(api.boards.length).toBe(asked + 1);
    expect(api.last.q).toEqual({ trackId: 'coast', surface: 'dry', carClass: 'S' });
    expect(skeleton()).toBe(10);
    expect(m.prompts()).toBe('←→등급Esc뒤로');
    api.last.answer(ok(TEN));
    await settle();
    expect(lines()).toEqual(NICKS);
    // 다시 불러오기는 상대를 고르지 않는다
    expect(chosen).toEqual([]);
    expect(m.screen()).toBe('leaderboard');
  });

  it('성공 답인데 모양이 틀리면(예: 빈 객체) 빈 막대에 갇히지 않고 못 불러옴으로', async () => {
    openFromMain();
    api.last.answer(ok({} as Board));
    await settle();
    expect(skeleton()).toBe(0);
    expect(message()).toBe('랭킹을 불러오지 못했습니다');
    expect(m.focused()).toBe(m.$('.ol-lb__retry'));
  });

  it('못 불러온 탭은 기억하지 않는다: 다른 탭에 갔다 오면 다시 묻는다', async () => {
    openFromMain();
    api.last.answer({ ok: false, error: 'server' });
    await settle();
    await press('{ArrowRight}');
    await press('{ArrowLeft}');
    expect(api.boards.map((c) => c.q.carClass ?? 'all')).toEqual(['all', 'S', 'all']);
    expect(skeleton()).toBe(10);
  });
});

describe('랭킹 — 다시 묻기(보는 동안 로그인 상태가 바뀌거나 이 코스의 기록이 올라가면)', () => {
  it('L은 아무 일도 하지 않는다 — 보는 동안 로그아웃해도(다른 탭) 내 줄 없이 다시 그릴 뿐, 손님 안내·「L 로그인」은 없다(랭킹은 로그인해야 여는 화면)', async () => {
    openFromMain();
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    account.clear();
    api.last.answer(ok(TEN));
    await settle();
    expect(lines()).toEqual(NICKS);
    expect(m.prompts()).toBe('↑↓상대←→등급Esc뒤로');
    await press('l');
    expect(m.screen()).toBe('leaderboard');
  });

  it('보는 동안 다시 로그인하면(다른 탭) 지금 탭을 다시 물어 내 줄이 보인다(보던 탭 그대로)', async () => {
    openFromMain();
    api.last.answer(ok(TEN));
    await settle();
    account.clear();
    await press('{ArrowRight}');
    api.last.answer(ok(TEN));
    await settle();
    account.set({ id: 1, nickname: '달리는거북이' });
    expect(tab()).toBe('S');
    expect(api.last.q).toEqual({ trackId: 'coast', surface: 'dry', carClass: 'S' });
    expect(skeleton()).toBe(10);
    api.last.answer(ok({ ...TEN, me: row(37, '달리는거북이', 95_402, true) }));
    await settle();
    expect(m.$('.ol-lb__row.is-me .ol-lb__nick')?.textContent).toBe('달리는거북이');
    expect(m.prompts()).toBe('↑↓상대←→등급Esc뒤로');
  });

  it('보는 동안 로그인 상태가 바뀌면(다른 탭) 받아 둔 것을 버리고 지금 탭을 다시 묻는다', async () => {
    openFromMain();
    api.last.answer(ok(TEN));
    await settle();
    await press('{ArrowRight}');
    api.last.answer(ok(TEN));
    await settle();
    account.clear();
    expect(api.last.q.carClass).toBe('S');
    expect(skeleton()).toBe(10);
    expect(m.prompts()).toBe('←→등급Esc뒤로');
    api.last.answer(ok(TEN));
    await settle();
    // 「전체」 탭도 받아 둔 것을 버렸다
    const asked = api.boards.length;
    await press('{ArrowLeft}');
    expect(api.boards.length).toBe(asked + 1);
  });

  /*
   * 랭킹 화면에서 로그인하고 돌아오면 다시 묻지만, 그때는 올리기(flush)가 막 시작한 참이라 답에 내 줄이 없을 수 있다(5.8 검토) →
   * 보고 있는 코스의 판이 순위로 올라갔다는 답이 오면 한 번 더 묻는다(받아 둔 탭도 버린다). 빈 막대로 깜빡이지 않고 지금 판을 둔 채로.
   */
  it('보고 있는 코스의 기록이 올라가면(올리기 답) 지금 탭을 한 번 더 묻는다 — 빈 막대 없이 지금 판 그대로, 받아 둔 탭도 버린다', async () => {
    openFromMain();
    api.last.answer(ok(TEN));
    await settle();
    await press('{ArrowRight}');
    api.last.answer(ok(TEN));
    await settle();
    const asked = api.boards.length;
    upload({ trackId: 'coast', surface: 'dry' });
    expect(api.boards.length).toBe(asked + 1);
    expect(api.last.q).toEqual({ trackId: 'coast', surface: 'dry', carClass: 'S' });
    expect(skeleton()).toBe(0);
    expect(lines()).toEqual(NICKS);
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    expect(m.$('.ol-lb__row.is-me .ol-lb__nick')?.textContent).toBe('달리는거북이');
    // 보던 판을 바꿔 그릴 때는 줄이 다시 떠오르지 않는다(40ms 간격으로 0.8초 — 표 전체가 깜빡인다)
    expect(m.$$('.ol-lb__row').flatMap((r) => r.getAnimations())).toEqual([]);
    // 「전체」 탭도 다시 묻는다(받아 둔 것은 내 줄이 없던 답)
    await press('{ArrowLeft}');
    expect(api.boards.length).toBe(asked + 2);
    // 탭을 바꿔 새로 받은 표는 여느 때처럼 줄이 떠오른다
    api.last.answer(ok(TEN));
    await settle();
    expect(m.$$('.ol-lb__row').some((r) => r.getAnimations().length > 0)).toBe(true);
  });

  it('다시 물은 답이 보던 것과 같으면 판을 다시 그리지 않는다', async () => {
    openFromMain();
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    // 첫 화면이 다 선 뒤부터 본다(지도의 배율을 처음 재는 알림 — parts.ts trackHead)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const board = m.$('.ol-lb')!;
    const changes: MutationRecord[] = [];
    const watch = new MutationObserver((rs) => changes.push(...rs));
    watch.observe(board, { attributes: true, attributeOldValue: true, childList: true, subtree: true, characterData: true });
    upload(COAST_DRY);
    api.last.answer(ok(structuredClone(TEN_AND_ME)));
    await settle();
    // 화면 프레임을 일부러 끼운다: 포커스한 줄의 크기를 처음 재는 알림(ResizeObserver — FocusScope)이 이 사이에 와 흰 판에 같은 값을 다시 쓴다
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    changes.push(...watch.takeRecords());
    watch.disconnect();
    // 그래서 값이 그대로인 속성 쓰기는 뺀다(다시 그리면 줄이 새로 들어와 childList로 잡힌다)
    const real = changes.filter((c) => c.type !== 'attributes' || c.oldValue !== (c.target as Element).getAttribute(c.attributeName!));
    expect(real).toEqual([]);
  });

  it('다른 코스의 올리기 답은 듣지 않고, 다시 물은 답이 실패하면 보던 판을 그대로 둔다', async () => {
    openFromMain();
    api.last.answer(ok(TEN));
    await settle();
    const asked = api.boards.length;
    upload({ trackId: 'coast', surface: 'wet' });
    upload({ trackId: 'city', surface: 'dry' });
    expect(api.boards.length).toBe(asked);
    upload(COAST_DRY);
    api.last.answer({ ok: false, error: 'offline' });
    await settle();
    expect(lines()).toEqual(NICKS);
    expect(m.$('.ol-lb__retry')).toBeNull();
  });

  it('화면이 치워지면 올리기 답을 더 듣지 않는다', async () => {
    openFromMain();
    expect(uploaded.size).toBe(1);
    await press('{Escape}');
    expect(uploaded.size).toBe(0);
  });

  it('새로 열면 「전체」 탭부터', async () => {
    openFromMain();
    await press('{ArrowRight}');
    await press('{Escape}');
    m.menu.openLeaderboard(COAST_DRY);
    expect(tab()).toBe('전체');
    expect(api.last.q).toEqual({ trackId: 'coast', surface: 'dry' });
  });
});

describe('랭킹 — 줄 고르기(1-c 설계 2-1: 그 사람과 겨루기)', () => {
  const focusedNick = (): string | undefined => m.focused()?.querySelector('.ol-lb__nick')?.textContent ?? undefined;
  /** 기록 도전 설정의 목표 줄이 상대를 그리는 중인지(설정이 열릴 때 이미 골라져 있다). */
  const goalIsRival = (): boolean => m.$('.mn-setup__goal-body')?.classList.contains('is-rival') === true;
  const weather = (): string => m.$('[role="radiogroup"][aria-label="날씨"] [aria-checked="true"]')?.textContent ?? '';
  /** 메인 → 기록 도전 설정 → L → 랭킹(해안 코스 · 맑음 = 마른 노면). */
  async function openFromSetup(): Promise<void> {
    m.menu.show('main');
    countFromHere();
    m.menu.go('challenge');
    await press('l');
    expect(m.screen()).toBe('leaderboard');
  }

  it('답이 오면 처음 포커스는 내 바로 위 사람(10위 밖이면 바로 위 줄 — 처음 보는 사람도 남과 겨룰 수 있음을 바로 안다) · 조작 안내 줄 「↑↓ 상대 · ←→ 등급 · Esc 뒤로」 — Enter는 줄 끝 칩이 알리고(같은 뜻이 두 번이라 안내 줄에서는 뺀다) 키는 그대로 고른다', async () => {
    openFromMain();
    expect(m.focused()).toBeNull();
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    expect(focusedNick()).toBe('해안도로');
    expect(m.prompts()).toBe('↑↓상대←→등급Esc뒤로');
    await press('{Enter}');
    expect(chosen).toEqual([{ trackId: 'coast', surface: 'dry', nickname: '해안도로', lapMs: 95_189 }]);
    expect(m.screen()).toBe('challenge');
  });

  it('내가 10위 안이면 내 위 순위, 내가 1위면 내 줄, 그 탭에 내 줄이 없으면 1위', async () => {
    const third = NICKS.map((n, i) => row(i + 1, i === 2 ? '달리는거북이' : n, 91_482 + i * 250, i === 2));
    const first = NICKS.map((n, i) => row(i + 1, i === 0 ? '달리는거북이' : n, 91_482 + i * 250, i === 0));
    openFromMain();
    api.last.answer(ok({ top: third, me: third[2], total: 1284 }));
    await settle();
    expect(focusedNick()).toBe('새벽질주');
    await press('{ArrowRight}');
    api.last.answer(ok({ top: first, me: first[0], total: 1284 }));
    await settle();
    expect(m.focused()).toBe(m.$('.ol-lb__row.is-me'));
    await press('{ArrowRight}');
    api.last.answer(ok(TEN));
    await settle();
    expect(focusedNick()).toBe('Kairo');
  });

  it('↑↓로 줄을 옮긴다: 바로 위 ↓ 내 줄 ↓ 1위로 돈다(메뉴 목록 규칙), 바로 위 ↑ 10위(「⋮」는 줄이 아니다)', async () => {
    openFromMain();
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    await press('{ArrowDown}');
    expect(focusedNick()).toBe('달리는거북이');
    await press('{ArrowDown}');
    expect(focusedNick()).toBe('Kairo');
    await press('{ArrowUp}');
    await press('{ArrowUp}');
    expect(focusedNick()).toBe('해안도로');
    await press('{ArrowUp}');
    expect(focusedNick()).toBe('slipstream');
  });

  it('포커스한 줄에만 끝 칸 「Enter 도전」(키 칩 + 말) — 내 줄에 와도 같은 말, 포커스가 떠난 줄에서는 숨는다', async () => {
    openFromMain();
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    /** 보이는 칩 → [그 줄의 닉네임, 칩 글자]. */
    const shown = (): [string, string][] =>
      m
        .$$('.ol-lb__chip')
        .filter((c) => getComputedStyle(c).visibility === 'visible')
        .map((c) => [c.closest('.ol-lb__row')?.querySelector('.ol-lb__nick')?.textContent ?? '', c.textContent ?? '']);
    expect(shown()).toEqual([['해안도로', 'Enter도전']]);
    await press('{ArrowDown}');
    expect(shown()).toEqual([['달리는거북이', 'Enter도전']]);
    // 흰 판 위의 키 칩: 킷 키캡 모양을 먹색으로 뒤집는다(글자가 흰 판에서 읽힌다)
    const key = m.$('.ol-lb__row.is-focus .ol-lb__chip .k-key')!;
    expect(getComputedStyle(key).color).toBe('rgb(11, 13, 17)');
  });

  it('표 아래 고정 안내 한 줄(포커스를 따라 바뀌지 않는다) — 나 말고 아무도 없거나 빈 순위표·받는 중·못 불러옴이면 없다', async () => {
    const note = (): string | undefined => m.$('.ol-lb__note')?.textContent ?? undefined;
    openFromMain();
    expect(note()).toBeUndefined();
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    expect(note()).toBe(PICK_NOTE);
    await press('{ArrowDown}');
    expect(note()).toBe(PICK_NOTE);
    await press('{ArrowRight}');
    expect(note()).toBeUndefined();
    api.last.answer(ok(SOLO));
    await settle();
    expect(note()).toBeUndefined();
    await press('{ArrowRight}');
    api.last.answer(ok({ top: [], total: 0 }));
    await settle();
    expect(note()).toBeUndefined();
    await press('{ArrowRight}');
    api.last.answer({ ok: false, error: 'offline' });
    await settle();
    expect(note()).toBeUndefined();
  });

  it('탭을 바꾸면 포커스를 놓고(빈 막대 — 조작 안내 줄에 ↑↓ 없음) 새 탭 답이 그려지면 다시 처음 포커스(바로 위, 내 줄이 없으면 1위) — 받아 둔 탭으로 돌아가도 같다', async () => {
    openFromMain();
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    await press('{ArrowUp}');
    await press('{ArrowRight}');
    expect(m.focused()).toBeNull();
    expect(m.prompts()).toBe('←→등급Esc뒤로');
    api.last.answer(ok({ top: [row(1, 'S만', 90_000), row(2, '둘째', 91_000)], total: 2 }));
    await settle();
    expect(focusedNick()).toBe('S만');
    expect(m.prompts()).toBe('↑↓상대←→등급Esc뒤로');
    await press('{ArrowLeft}');
    expect(focusedNick()).toBe('해안도로');
  });

  it('고를 줄이 하나뿐이면(나 혼자 · 남 하나) ↑↓로 옮길 곳이 없어 조작 안내 줄에 ↑↓ 없음 — 여러 명인 탭으로 가면 다시 나오고, 한 줄도 Enter로 고른다', async () => {
    openFromMain();
    api.last.answer(ok(SOLO));
    await settle();
    expect(m.focused()).toBe(m.$('.ol-lb__row.is-me'));
    expect(m.prompts()).toBe('←→등급Esc뒤로');
    await press('{ArrowRight}');
    api.last.answer(ok(TEN));
    await settle();
    expect(m.prompts()).toBe('↑↓상대←→등급Esc뒤로');
    await press('{ArrowRight}');
    api.last.answer(ok({ top: [row(1, 'A만', 92_000)], total: 1 }));
    await settle();
    expect(m.prompts()).toBe('←→등급Esc뒤로');
    // 받아 둔 탭으로 돌아가도 같은 규칙
    await press('{ArrowLeft}');
    expect(m.prompts()).toBe('↑↓상대←→등급Esc뒤로');
    await press('{ArrowLeft}');
    expect(m.prompts()).toBe('←→등급Esc뒤로');
    await press('{Enter}');
    expect(chosen).toEqual([undefined]);
    expect(m.screen()).toBe('challenge');
  });

  it('빈 순위표면 고를 줄이 없다: 포커스 없음 · 조작 안내 줄에 ↑↓ 없음 · Enter는 아무 일도 없다', async () => {
    openFromMain();
    api.last.answer(ok({ top: [], total: 0 }));
    await settle();
    expect(m.focused()).toBeNull();
    expect(m.prompts()).toBe('←→등급Esc뒤로');
    await press('{Enter}');
    expect(chosen).toEqual([]);
    expect(m.screen()).toBe('leaderboard');
  });

  it('보던 판을 조용히 다시 그려도(올리기 답 — 내 줄이 새로 생김) 포커스는 보던 사람 그대로', async () => {
    openFromMain();
    api.last.answer(ok(TEN));
    await settle();
    await press('{ArrowDown}');
    expect(focusedNick()).toBe('새벽질주');
    upload(COAST_DRY);
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    expect(m.$('.ol-lb__row.is-me')).not.toBeNull();
    expect(focusedNick()).toBe('새벽질주');
  });

  it('남의 줄에서 Enter → 그 사람이 상대(지금 탭의 요청 + 닉네임 + 그 줄의 서버 랩) → 기록 도전 설정(목표 줄이 상대 · 포커스는 출발) — 설정에서 연 랭킹이면 그 설정으로 돌아간 꼴(Esc는 메인)', async () => {
    await openFromSetup();
    api.last.answer(ok(TEN));
    await settle();
    await press('{ArrowRight}');
    api.last.answer(ok({ top: [row(1, 'S만', 90_000), row(2, '둘째', 91_000.7)], total: 2 }));
    await settle();
    await press('{ArrowDown}');
    expect(focusedNick()).toBe('둘째');
    await press('{Enter}');
    expect(chosen).toEqual([{ trackId: 'coast', surface: 'dry', carClass: 'S', nickname: '둘째', lapMs: 91_000.7 }]);
    expect(m.screen()).toBe('challenge');
    expect(m.focused()?.textContent).toBe('출발');
    expect(goalIsRival()).toBe(true);
    // 같은 코스라 트랙·날씨(배경도) 그대로, 게임은 이미 메뉴 배경이다
    expect(m.save.data.last).toMatchObject({ trackId: 'coast', weather: 'clear' });
    expect(m.calls.conditions).toEqual([]);
    expect(m.calls.backToMenu).toBe(0);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('내 줄에서 Enter → 상대를 지우고(내 최고 기록과 겨룸) 같은 설정', async () => {
    await openFromSetup();
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    await press('{ArrowDown}');
    expect(focusedNick()).toBe('달리는거북이');
    await press('{Enter}');
    expect(chosen).toEqual([undefined]);
    expect(m.screen()).toBe('challenge');
    expect(m.focused()?.textContent).toBe('출발');
    expect(goalIsRival()).toBe(false);
  });

  it('줄을 눌러도(클릭) · 포커스한 줄 끝 칩 「Enter 도전」을 눌러도 그 줄을 고른다', async () => {
    openFromMain();
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    await userEvent.click(m.$$('.ol-lb__row')[2]!);
    expect(chosen).toEqual([{ trackId: 'coast', surface: 'dry', nickname: 'apex_hunter', lapMs: 91_982 }]);
    expect(m.screen()).toBe('challenge');
    m.menu.openLeaderboard(COAST_DRY);
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    await userEvent.click(m.$('.ol-lb__row.is-focus .ol-lb__chip')!);
    expect(chosen).toHaveLength(2);
    expect(chosen.at(-1)).toEqual({ trackId: 'coast', surface: 'dry', nickname: '해안도로', lapMs: 95_189 });
    expect(m.screen()).toBe('challenge');
  });

  it('기록 화면에서 연 다른 트랙·노면의 랭킹: 고르면 그 트랙 · 그 노면의 날씨로 설정을 열고(배경 날씨도 — 시간대는 그대로), Esc는 기록 화면', async () => {
    m.save.update((d) => {
      d.last.trackId = 'coast';
      d.last.weather = 'clear';
      d.last.timeOfDay = 'night';
    });
    m.menu.show('main');
    m.menu.go('records');
    countFromHere();
    // 기록 화면의 기록 도전 줄에서 L(그 줄의 트랙에서 내 기록이 있는 노면 — 기록 화면 시험이 지킨다)
    m.menu.openLeaderboard({ trackId: 'city', surface: 'snow' });
    api.last.answer(ok(TEN));
    await settle();
    await press('{Enter}');
    expect(chosen).toEqual([{ trackId: 'city', surface: 'snow', nickname: 'Kairo', lapMs: 91_482 }]);
    expect(m.screen()).toBe('challenge');
    expect(m.save.data.last).toMatchObject({ trackId: 'city', weather: 'snow', timeOfDay: 'night' });
    expect(m.$('.mn-setup__track .k-track__map')?.getAttribute('aria-label')).toBe('네오 시티 서킷 지도');
    expect(weather()).toBe('눈');
    expect(m.calls.conditions).toEqual([{ timeOfDay: 'night', weather: 'snow' }]);
    expect(goalIsRival()).toBe(true);
    expect(m.focused()?.textContent).toBe('출발');
    await press('{Escape}');
    expect(m.screen()).toBe('records');
  });

  it('결과 화면에서 연 랭킹: 고르면 「M 트랙·차 바꾸기」와 같은 길 — 게임을 메뉴 배경으로 돌려(결과 판을 떠난다) 기록 도전 설정, Esc는 메인', async () => {
    m.kind = 'challenge';
    m.online = { ...m.online!, resultShown: () => true, challengeCourse: () => COAST_DRY };
    m.menu.show('results');
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    await press('{Enter}');
    expect(chosen).toEqual([{ trackId: 'coast', surface: 'dry', nickname: '해안도로', lapMs: 95_189 }]);
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe('challenge');
    expect(m.focused()?.textContent).toBe('출발');
    expect(goalIsRival()).toBe(true);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('결과 화면에서 연 다른 노면의 랭킹(저장 날씨 맑음 · 젖은 코스): 고르면 날씨를 비로 — 배경 날씨는 게임을 메뉴 배경으로 돌린 뒤에 바꾼다(돌릴 때 기다리던 미리보기를 버린다)', async () => {
    const COAST_WET: BoardCourse = { trackId: 'coast', surface: 'wet' };
    m.save.update((d) => {
      d.last.trackId = 'coast';
      d.last.weather = 'clear';
      d.last.timeOfDay = 'sunset';
    });
    m.kind = 'challenge';
    m.online = { ...m.online!, resultShown: () => true, challengeCourse: () => COAST_WET };
    m.menu.show('results');
    await press('l');
    api.last.answer(ok(TEN));
    await settle();
    // 배경 날씨를 미리 보인 때마다 그때까지 게임을 메뉴 배경으로 돌린 횟수(배열 값 견주기에 끼지 않게 숨은 칸으로 갈아 끼운다)
    const backsAtPreview: number[] = [];
    const conditions = m.calls.conditions;
    Object.defineProperty(conditions, 'push', {
      value: (...c: typeof conditions): number => {
        backsAtPreview.push(m.calls.backToMenu);
        return Array.prototype.push.apply(conditions, c);
      },
    });
    await press('{Enter}');
    expect(chosen).toEqual([{ trackId: 'coast', surface: 'wet', nickname: 'Kairo', lapMs: 91_482 }]);
    expect(m.screen()).toBe('challenge');
    expect(m.save.data.last).toMatchObject({ trackId: 'coast', weather: 'rain', timeOfDay: 'sunset' });
    expect(weather()).toBe('비');
    expect(m.calls.backToMenu).toBe(1);
    expect(conditions).toEqual([{ timeOfDay: 'sunset', weather: 'rain' }]);
    expect(backsAtPreview).toEqual([1]);
    expect(goalIsRival()).toBe(true);
  });
});

describe('랭킹 — 판이 끝나는 곳', () => {
  afterEach(() => page.viewport(1280, 720));

  it.each([
    [1920, 1080],
    [1280, 720],
    [1024, 768],
  ] as const)('%i×%i: 배경 카메라가 차를 비켜 두는 계산(menuStage.boardEdge)과 실제 판 오른쪽 끝이 같다', async (w, h) => {
    await page.viewport(w, h);
    openFromMain();
    // 빈 막대의 반짝임(끝없는 애니메이션)이 없게 답부터, 그다음 들어오는 연출을 끝낸다.
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    for (const a of document.getAnimations()) a.finish();
    const right = m.$('.ol-lb')!.getBoundingClientRect().right;
    expect(right / innerWidth).toBeCloseTo(boardEdge(innerWidth, innerHeight), 3);
  });
});

describe('랭킹 — 결과 화면에서 열었을 때(결과 판이 뒤에 떠 있다)', () => {
  /** 게임처럼 메뉴 옆에 HUD의 기록 도전 결과 판(오른쪽)을 띄우고 결과 화면 → L로 랭킹 화면을 연다. */
  async function overResults(): Promise<HTMLElement> {
    const hud = document.createElement('div');
    hud.className = 'hud';
    m.host.append(hud);
    const panel = new ChallengeResult(hud);
    panel.show({ ...outcomeView({ newBest: true, carBest: true, prevBestMs: 92_410, prevCarBestMs: 92_410 }, 91_990), online: { kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91_990 } });
    m.kind = 'challenge';
    m.online = { ...m.online!, resultShown: () => true, challengeCourse: () => COAST_DRY };
    m.menu.show('results');
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    api.last.answer(ok(TEN_AND_ME));
    await settle();
    for (const a of document.getAnimations()) a.finish();
    return m.host.querySelector<HTMLElement>('.hud-cr')!;
  }
  const shown = (el: HTMLElement): boolean => getComputedStyle(el).visibility === 'visible';

  afterEach(() => page.viewport(1280, 720));

  /*
   * 모든 폭에서 랭킹 화면이 떠 있는 동안 결과 판을 감춘다(5.8 검토): 결과 판의 「4위 NEW」와 랭킹 판의 내 줄이 같은 것을 두 번 보이고,
   * 등급 탭을 바꾸면 서로 다른 순위 숫자가 한 화면에 뜨며, 좁은 창에서는 판이 겹친다. Esc로 돌아오면 다시 그리지 않고 그대로 보인다.
   */
  it.each([
    [1920, 1080],
    [1280, 720],
    [1024, 768],
  ] as const)('%i×%i: 랭킹 화면이 떠 있는 동안만 결과 판을 감추고, Esc로 돌아오면 그대로(같은 순위 줄 — 들어오는 연출 다시 없음)', async (w, h) => {
    await page.viewport(w, h);
    const panel = await overResults();
    const line = panel.querySelector('.ol-rank');
    expect(shown(panel)).toBe(false);
    await press('{Escape}');
    expect(m.screen()).toBe('results');
    expect(shown(panel)).toBe(true);
    expect(panel.querySelector('.ol-rank')).toBe(line);
    expect(panel.getAnimations({ subtree: true }).filter((a) => a.playState === 'running')).toEqual([]);
  });

  it('계정 카드(그사이 로그아웃한 결과 화면의 L — 로그인 문)에서는 결과 판이 그대로 보인다 — 로그인하면 못 올린 그 판이 올라가는 연출', async () => {
    const hud = document.createElement('div');
    hud.className = 'hud';
    m.host.append(hud);
    const panel = new ChallengeResult(hud);
    panel.show({ ...outcomeView({ newBest: true, carBest: true, prevBestMs: undefined, prevCarBestMs: undefined }, 91_990), online: { kind: 'failed' } });
    account.clear();
    m.kind = 'challenge';
    m.online = { ...m.online!, resultShown: () => true, challengeCourse: () => COAST_DRY };
    m.menu.show('results');
    await press('l');
    expect(m.screen()).toBe('account');
    expect(shown(m.host.querySelector<HTMLElement>('.hud-cr')!)).toBe(true);
  });
});

describe('랭킹 — 화면이 치워진 뒤', () => {
  it('늦게 온 답·로그인 바뀜은 사라진 화면을 건드리지 않는다(온 화면의 안내 줄 그대로)', async () => {
    openFromMain();
    const pending = api.last;
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    const before = m.prompts();
    pending.answer({ ok: false, error: 'offline' });
    await settle();
    account.clear();
    expect(m.prompts()).toBe(before);
    expect(m.$('.ol-lb')).toBeNull();
    expect(api.boards).toHaveLength(1);
  });
});
