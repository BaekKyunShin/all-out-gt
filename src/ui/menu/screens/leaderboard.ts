import './leaderboard.css';
import { trackById } from '../../../data/tracks';
import type { ApiResult, BoardCourse } from '../../../online/api';
import type { Board } from '../../../online/types';
import { RELOAD_LABEL, SURFACE_NAME } from '../../copy';
import { h } from '../../kit/dom';
import { dirFromCode } from '../../kit/focusNav';
import { TRACK_MAP_H } from '../../kit/parts';
import type { Prompt } from '../../kit/promptBar';
import { boardView, type ClassTab } from '../../online/boardModel';
import { LeaderboardView, type BoardState } from '../../online/leaderboardView';
import type { ScreenRender } from '../types';
import { backPrompt, isSelectKey } from './common';
import { boardQuery, stepTab } from './leaderboardModel';
import { trackHeadData } from './setupModel';

/**
 * 이 열림(openLeaderboard 한 번 — 코스 객체)에서 마지막으로 본 등급 탭. 계정 화면에 갔다 돌아오면(이력으로 다시 그린다) 보던 탭 그대로,
 * 새로 열면(새 코스 객체) 「전체」부터.
 */
const lastTab = new WeakMap<BoardCourse, ClassTab>();

/** 받은 순위표 → 판 상태. 성공 답인데 모양이 틀려 줄을 못 지으면(서버·앞단 버그) 못 불러옴으로 — 빈 막대에 갇히지 않게. */
function boardState(board: Board, tab: ClassTab): BoardState {
  try {
    return { kind: 'board', view: boardView(board, tab) };
  } catch (e) {
    console.error('랭킹 답의 모양이 틀렸다', e);
    return { kind: 'error' };
  }
}

/** 등급 탭을 옮기는 키: ←→(A·D)와 Q/E(차고의 등급 키와 같다). */
function tabDir(e: KeyboardEvent): -1 | 1 | 0 {
  if (e.code === 'KeyQ') return -1;
  if (e.code === 'KeyE') return 1;
  const dir = dirFromCode(e.code);
  return dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
}

/**
 * 랭킹(설계 2-3, 확정 시안 lab/leaderboard.html — 판은 src/ui/online/leaderboardView): 코스(트랙 × 노면) 하나의 순위.
 * 여는 길은 ctx.openLeaderboard(코스)뿐이라 늘 온 화면이 이력에 있고 Esc로 그 화면에 돌아간다(결과 화면에서 열어도 결과 판 그대로).
 *
 * - 등급 탭 ←→·Q/E(끝에서 멈춘다)·클릭: 탭을 바꾸면 빈 막대 → 답. 늦게 온 옛 답은 버린다(요청 차례).
 *   이 화면에서 이미 받은 탭으로 돌아가면 다시 묻지 않고 바로 그린다(빈 막대로 깜빡이지 않게 — 화면을 떠나면 잊는다). 못 불러온 탭은 기억하지 않는다.
 * - 못 불러옴: 판 가운데 한 줄 + 「다시 불러오기」(포커스 — Enter).
 * - 로그인 전: 내 줄 자리에 안내 한 줄 + 조작 안내 줄 「L 로그인」(계정 화면 — 로그인하고 돌아오면 이 화면을 다시 그리며 새로 불러와 내 줄이 보인다).
 *   보는 동안 로그인 상태가 바뀌면(다른 탭) 받아 둔 것을 버리고 지금 탭을 다시 묻는다. 이 코스의 기록이 순위표에 올라가도(올리기 답)
 *   받아 둔 것을 버리고 지금 탭을 다시 묻는다 — 빈 막대 없이 보던 판을 둔 채로(실패하면 그대로).
 * - 읽는 화면이라 처음에는 포커스 판이 없다. 화면이 치워지면 늦은 답·알림은 아무것도 건드리지 않는다.
 */
export const leaderboard: ScreenRender = (ctx, root) => {
  const online = ctx.on.online;
  const opened = ctx.boardCourse;
  const track = opened && trackById(opened.trackId);
  h('h1', 'k-title mn-head k-enter', root, '랭킹');
  // 여는 길(openLeaderboard)이 online이 있을 때만 열지만, 그래도 들어왔으면 뒤로만 있는 빈 화면.
  if (!online || !opened || !track) return { prompts: [backPrompt(ctx)] };
  const course: BoardCourse = opened;
  const { api, account } = online;

  const head = trackHeadData(track, TRACK_MAP_H.sm);
  const surface = SURFACE_NAME[course.surface];
  let tab: ClassTab = lastTab.get(course) ?? 'all';
  let state: BoardState = { kind: 'loading' };
  /** 이 화면에서 받은 탭(성공한 답만). 로그인 상태가 바뀌면 버린다(내 줄이 달라진다). */
  const got = new Map<ClassTab, BoardState>();
  /** 요청 차례: 탭을 바꾸거나 다시 물을 때마다 올라, 늦게 온 옛 답을 버린다. */
  let seq = 0;
  let alive = true;
  const guest = (): boolean => account.nickname === undefined;

  const place = h('div', 'ol-lb-place k-enter', root);
  const view = new LeaderboardView(place, { onTab: (t) => select(t), onRetry: () => load() });

  const prompts = (): Prompt[] => [
    { keys: ['←', '→'], label: '등급' },
    ...(guest() ? [{ keys: ['L'], label: '로그인', action: () => ctx.openAccount({ kind: 'login' }) }] : []),
    ...(state.kind === 'error' ? [{ keys: ['Enter'], label: RELOAD_LABEL, action: () => load() }] : []),
    backPrompt(ctx),
  ];
  /** 조작 안내 줄이 바뀌는 것(로그인 전 · 못 불러옴)이 달라질 때만 고친다. */
  const promptKey = (): string => `${guest()}|${state.kind === 'error'}`;
  let shownPrompts = promptKey();

  /** 그린다. still = 보던 판을 바꿔 그린다(다시 물은 답) — 줄이 다시 떠오르지 않게(표 전체가 깜빡인다). */
  const draw = (still = false): void => {
    view.set({ track: head, surface, tab, state, guest: guest(), still });
    // 못 불러옴이면 다시 불러오기에 포커스(흰 판), 아니면 사라진 단추에서 판을 걷는다.
    if (state.kind === 'error' && view.retry) ctx.focus.focus(view.retry, { instant: true });
    else ctx.focus.refresh();
    const key = promptKey();
    if (key !== shownPrompts) {
      shownPrompts = key;
      ctx.setPrompts(prompts());
    }
  };

  /** 지금 탭을 묻는다(빈 막대부터). */
  function load(): void {
    state = { kind: 'loading' };
    draw();
    ask();
  }

  /**
   * 지금 탭의 요청을 보낸다: 답이 왔을 때 화면이 치워졌거나 그사이 다른 요청이 나갔으면 버린다.
   * quiet(보던 판을 둔 채 새로 묻기 — 올리기 답)이고 순위표를 보던 중이면: 실패한 답으로 못 불러옴으로 바꾸지 않고, 같은 순위표면 다시 그리지 않고,
   * 다르면 줄이 떠오르는 연출 없이 바꿔 그린다.
   */
  function ask(quiet = false): void {
    const n = ++seq;
    const asked = tab;
    void api
      .board(boardQuery(course, asked))
      .catch((e: unknown): ApiResult<Board> => {
        // api는 던지지 않는다(우리 쪽 버그만) — 그래도 빈 막대에 갇히지 않게 못 불러옴으로.
        console.error('랭킹을 묻다 오류가 났다', e);
        return { ok: false, error: 'server' };
      })
      .then((r) => {
        if (!alive || n !== seq) return;
        const next: BoardState = r.ok ? boardState(r.value, asked) : { kind: 'error' };
        const shown = quiet && state.kind === 'board' ? state : undefined;
        if (shown && next.kind === 'error') return;
        const same = shown !== undefined && next.kind === 'board' && JSON.stringify(next.view) === JSON.stringify(shown.view);
        state = next;
        if (state.kind === 'board') got.set(asked, state);
        if (!same) draw(shown !== undefined);
      });
  }

  function select(next: ClassTab): void {
    if (next === tab) return;
    tab = next;
    lastTab.set(course, next);
    const had = got.get(next);
    if (!had) {
      load();
      return;
    }
    // 날아가는 다른 탭의 답은 버린다.
    seq++;
    state = had;
    draw();
  }

  // 보는 동안 로그인 상태가 바뀌면(다른 탭의 로그인·로그아웃 · 로그인 풀림) 내 줄·안내가 달라진다: 다시 묻는다.
  const unsubscribe = account.subscribe(() => {
    got.clear();
    load();
  });
  // 이 코스의 기록이 순위표에 올라가면(올리기 답) 내 줄이 달라진다: 보던 판을 둔 채 지금 탭을 한 번 더 묻는다(받아 둔 탭도 버린다).
  // 로그인하고 돌아온 이 화면의 첫 답은 올리기(flush)가 막 시작한 참이라 내 줄이 없을 수 있다(5.8 검토).
  const unUploaded = online.onUploaded((c) => {
    if (c.trackId !== course.trackId || c.surface !== course.surface) return;
    got.clear();
    ask(true);
  });

  // 처음: 빈 막대로 그리고 묻는다(포커스·조작 안내 줄은 메뉴가 이 화면의 핸들로 맞춘다).
  view.set({ track: head, surface, tab, state, guest: guest() });
  ask();

  return {
    prompts: prompts(),
    focus: false,
    onKey(e) {
      const dir = tabDir(e);
      if (dir) {
        const next = stepTab(tab, dir);
        if (next) select(next);
        return true;
      }
      if (e.code === 'KeyL') {
        if (!guest()) return false;
        if (!e.repeat) ctx.openAccount({ kind: 'login' });
        return true;
      }
      // 못 불러옴: Enter·Space = 다시 불러오기(포커스가 단추를 떠났어도)
      if (isSelectKey(e) && state.kind === 'error') {
        if (!e.repeat) load();
        return true;
      }
      return false;
    },
    dispose() {
      alive = false;
      unsubscribe();
      unUploaded();
    },
  };
};
