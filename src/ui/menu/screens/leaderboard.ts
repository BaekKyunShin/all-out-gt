import './leaderboard.css';
import { sameCourse } from '../../../data/challenge';
import { trackById } from '../../../data/tracks';
import type { ApiResult, BoardCourse } from '../../../online/api';
import type { Board } from '../../../online/types';
import { BOARD_LABEL, RELOAD_LABEL, SURFACE_NAME } from '../../copy';
import { h } from '../../kit/dom';
import { dirFromCode } from '../../kit/focusNav';
import { TRACK_MAP_H } from '../../kit/parts';
import type { Prompt } from '../../kit/promptBar';
import { boardView, firstPick, pickLines, type BoardLine, type ClassTab } from '../../online/boardModel';
import { LeaderboardView, type BoardState } from '../../online/leaderboardView';
import type { ScreenRender } from '../types';
import { backPrompt, isSelectKey } from './common';
import { PICK_MOVE, boardQuery, stepTab } from './leaderboardModel';
import { trackHeadData } from './setupModel';

/** 받은 순위표 → 판 상태. 성공 답인데 모양이 틀려 줄을 못 지으면(서버·앞단 버그) 못 불러옴으로 — 빈 막대에 갇히지 않게. */
function boardState(board: Board, tab: ClassTab): BoardState {
  try {
    return { kind: 'board', view: boardView(board, tab) };
  } catch (e) {
    console.error('랭킹 답의 모양이 틀렸다', e);
    return { kind: 'error' };
  }
}

/**
 * 조작 안내 줄의 꼴: ↑↓로 옮길 줄이 있는 순위표(고를 줄 둘 이상) · 못 불러옴 · 그 밖(받는 중 · 빈 순위표 · 고를 줄 하나 —
 * 안내 줄은 등급 탭과 뒤로뿐, 한 줄이면 Enter는 그대로 고른다).
 */
type Bar = 'pick' | 'error' | 'none';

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
 * 로그인해야 여는 화면이다(메뉴의 로그인 문) — 열 때마다 「전체」 탭부터.
 *
 * - 줄 고르기(1-c 설계 2-1, 확정 시안 lab/leaderboard.html 「상대 겨루기」): 순위표의 줄(상위 줄 · 내 바로 위 · 10위 밖 내 줄 — pickLines)마다 포커스 대상(↑↓ —
 *   끝에서 돈다, 메뉴 목록 규칙). 순위표가 그려지면 처음 포커스는 내 바로 위 사람(내가 1위면 내 줄, 그 탭에 내 줄이 없으면 1위 — firstPick,
 *   사용자 결정 3.6: 처음 보는 사람이 남과 겨룰 수 있음을 바로 알게. 탭을 바꿔 새로 그려도 같다). 받는 중·빈 순위표·못 불러옴에는 줄 포커스가 없다.
 *   보던 판을 조용히 바꿔 그리면(올리기 답) 보던 사람에 그대로. Enter(·클릭): 남의 줄이면 그 사람을 상대로 골라(online.rival.choose — 지금 탭의 요청 + 닉네임 + 그 줄의 서버 랩),
 *   내 줄이면 상대를 지우고(내 최고 기록과 겨룸) 그 코스의 기록 도전 설정으로(ctx.openChallenge — 이 화면은 이력에 남지 않는다).
 *   조작 안내 줄은 고를 줄이 둘 이상일 때만 「↑↓ 상대」(이 화면에서 쓸 수 있는 키만 — 나 혼자면 옮길 곳이 없다). Enter는 포커스한 줄 끝 칩 「[Enter] 도전」이 알려
 *   안내 줄에는 두지 않는다(같은 뜻이 두 번 — 사용자 결정 3.6). 키는 메뉴의 공통 선택(포커스한 줄을 누른다) 그대로다.
 *
 * - 등급 탭 ←→·Q/E(끝에서 멈춘다)·클릭: 탭을 바꾸면 빈 막대 → 답. 늦게 온 옛 답은 버린다(요청 차례).
 *   이 화면에서 이미 받은 탭으로 돌아가면 다시 묻지 않고 바로 그린다(빈 막대로 깜빡이지 않게 — 화면을 떠나면 잊는다). 못 불러온 탭은 기억하지 않는다.
 * - 못 불러옴: 판 가운데 한 줄 + 「다시 불러오기」(포커스 — Enter).
 * - 보는 동안 로그인 상태가 바뀌면(다른 탭 · 로그인 풀림) 받아 둔 것을 버리고 지금 탭을 다시 묻는다(로그아웃했으면 내 줄 없이 — 손님 안내는 없다).
 *   이 코스의 기록이 순위표에 올라가도(올리기 답) 받아 둔 것을 버리고 지금 탭을 다시 묻는다 — 빈 막대 없이 보던 판을 둔 채로(실패하면 그대로).
 * - 처음(받는 중)에는 포커스 판이 없다. 화면이 치워지면 늦은 답·알림은 아무것도 건드리지 않는다.
 */
export const leaderboard: ScreenRender = (ctx, root) => {
  const online = ctx.on.online;
  const opened = ctx.boardCourse;
  const track = opened && trackById(opened.trackId);
  h('h1', 'k-title mn-head k-enter', root, BOARD_LABEL);
  // 여는 길(openLeaderboard)이 online이 있을 때만 열지만, 그래도 들어왔으면 뒤로만 있는 빈 화면.
  if (!online || !opened || !track) return { prompts: [backPrompt(ctx)] };
  const course: BoardCourse = opened;
  const { api, account, rival } = online;

  const head = trackHeadData(track, TRACK_MAP_H.sm);
  const surface = SURFACE_NAME[course.surface];
  let tab: ClassTab = 'all';
  let state: BoardState = { kind: 'loading' };
  /** 이 화면에서 받은 탭(성공한 답만). 로그인 상태가 바뀌면 버린다(내 줄이 달라진다). */
  const got = new Map<ClassTab, BoardState>();
  /** 요청 차례: 탭을 바꾸거나 다시 물을 때마다 올라, 늦게 온 옛 답을 버린다. */
  let seq = 0;
  let alive = true;

  const place = h('div', 'ol-lb-place k-enter', root);
  const view = new LeaderboardView(place, { onTab: (t) => select(t), onRetry: () => load(), onPick: (l) => pick(l) });
  /** 그린 순위표의 고를 줄(view.rows와 같은 차례). 순위표가 아니면 비었다. */
  let lines: BoardLine[] = [];

  const bar = (): Bar => (state.kind === 'error' ? 'error' : lines.length > 1 ? 'pick' : 'none');
  const prompts = (): Prompt[] => {
    const now = bar();
    return [
      ...(now === 'pick' ? [PICK_MOVE] : []),
      { keys: ['←', '→'], label: '등급' },
      ...(now === 'error' ? [{ keys: ['Enter'], label: RELOAD_LABEL, action: () => load() }] : []),
      backPrompt(ctx),
    ];
  };
  /** 조작 안내 줄은 그 꼴이 바뀔 때만 고친다. */
  let shownBar: Bar = 'none';

  /** 그린다. still = 보던 판을 바꿔 그린다(다시 물은 답) — 줄이 다시 떠오르지 않게(표 전체가 깜빡인다), 포커스는 보던 사람에. */
  const draw = (still = false): void => {
    const cur = ctx.focus.current;
    const was = still && cur ? lines[view.rows.indexOf(cur)]?.nickname : undefined;
    view.set({ track: head, surface, tab, state, still });
    lines = state.kind === 'board' ? pickLines(state.view) : [];
    // 못 불러옴이면 다시 불러오기에, 순위표면 고를 줄에(보던 사람 · 아니면 처음 포커스 규칙) 흰 판. 그 밖이면 사라진 줄·단추에서 판을 걷는다.
    if (state.kind === 'error' && view.retry) ctx.focus.focus(view.retry, { instant: true });
    else if (state.kind === 'board' && lines.length > 0) {
      const at = lines.findIndex((l) => l.nickname === was);
      ctx.focus.focus(view.rows[at >= 0 ? at : firstPick(state.view)] ?? null, { instant: true });
    } else ctx.focus.refresh();
    if (bar() !== shownBar) {
      shownBar = bar();
      ctx.setPrompts(prompts());
    }
  };

  /** 줄을 골랐다(Enter · 클릭): 남의 줄이면 그 사람을 상대로, 내 줄이면 상대를 지우고 그 코스의 기록 도전 설정으로. */
  function pick(line: BoardLine): void {
    rival.choose(line.me ? undefined : { ...boardQuery(course, tab), nickname: line.nickname, lapMs: line.lapMs });
    ctx.openChallenge(course);
  }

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

  // 보는 동안 로그인 상태가 바뀌면(다른 탭의 로그인·로그아웃 · 로그인 풀림) 내 줄이 달라진다: 다시 묻는다.
  const unsubscribe = account.subscribe(() => {
    got.clear();
    load();
  });
  // 이 코스의 기록이 순위표에 올라가면(올리기 답) 내 줄이 달라진다: 보던 판을 둔 채 지금 탭을 한 번 더 묻는다(받아 둔 탭도 버린다).
  // 로그인 문을 지나 연 이 화면의 첫 답은 올리기(flush)가 막 시작한 참이라 내 줄이 없을 수 있다(5.8 검토).
  const unUploaded = online.onUploaded((c) => {
    if (!sameCourse(c, course)) return;
    got.clear();
    ask(true);
  });

  // 처음: 빈 막대로 그리고 묻는다(포커스·조작 안내 줄은 메뉴가 이 화면의 핸들로 맞춘다).
  view.set({ track: head, surface, tab, state });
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
