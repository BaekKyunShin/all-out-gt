import { sameCourse, slotKey } from '../data/challenge';
import type { ApiFailure, ApiResult, BoardCourse, RivalQuery } from '../online/api';
import { nickKey } from '../online/nickname';
import type { RivalAnswer, RivalRow } from '../online/types';
import { serverEntry, type GhostEntry } from '../save/ghostStore';
import type { Track } from '../sim/track/track';
import { SIM_VERSION } from '../sim/version';
import type { RivalChoice, RivalState, RivalView } from '../ui/menu/types';
import { GhostRebuild } from './ghostRebuild';

/**
 * 상대 기록 받기(Game.rival ← App): 지금 계정 번호를 실어 Api.rival. 로그인 전이면 undefined(받을 수 없다 — 그 상대는 못 받음).
 * 답은 던지지 않는 ApiResult(Api 규칙)다.
 */
export type FetchRival = (q: RivalQuery) => Promise<ApiResult<RivalAnswer>> | undefined;

/** 겨룰 수 있는 상대(ChallengeSession.setRival): 움직임까지 채운 메모리 기록과 닉네임. */
export interface ReadyRival {
  entry: GhostEntry;
  name: string;
}

/** 고른 상대 하나. */
interface Selection {
  choice: RivalChoice;
  state: RivalState;
  /** 받은 기록(ready면 움직임까지 채운 것) — 받기 전엔 없다. */
  entry?: GhostEntry;
  /** 하던 되살리기 — 지금 트랙이 그 코스 트랙일 때만 짓고, 트랙이 바뀌면 놓는다. */
  rebuild?: GhostRebuild;
}

/** 콘솔에 남기지 않는 받기 실패(흔한 일 — 화면만 알린다): 끊김 · 한도 · 로그인 풀림. 나머지(서버 오류 · 계정 다름 등)는 고칠 일이라 경고 한 줄. */
const QUIET: readonly ApiFailure[] = ['offline', 'limited', 'auth'];

/** 같은 기록을 가르는 열쇠: 코스 · 닉네임 키(가입 중복 규칙 — 대소문자·닮은 글자) · 랩. 탭은 넣지 않는다(같은 사람의 같은 랩은 같은 기록이다). */
const keyOf = (c: BoardCourse & { nickname: string }, lapMs: number): string => `${slotKey(c.trackId, c.surface)}|${nickKey(c.nickname)}|${lapMs}`;

/**
 * 되살린 기록(조작 기록 + 움직임 + 표지)을 몇 개까지 기억하나 — 페이지를 닫을 때까지 고른 사람마다 쌓이지 않게, 넘으면 가장 오래 쓰지 않은 것부터
 * 버린다(버린 기록을 다시 고르면 다시 받아 되살린다). 되살릴 수 없음 표시는 작아서 모두 둔다(같은 기록을 다시 하지 않게).
 */
const KEEP = 4;

/**
 * 고른 상대(남의 랭킹 줄) 하나의 기록을 받아 반투명한 차로 되살린다(설계 4-1, three 없음): 고르는 즉시 받기 시작하고(FetchRival — 지금 선택의 답만
 * 쓴다), 받은 줄을 메모리 기록으로 바꿔 지금 트랙이 그 코스 트랙일 때만 frame이 예산만큼 다시 달린다(GhostRebuild — 트랙이 바뀌면
 * 놓고 돌아오면 처음부터, RebuildQueue와 같다).
 * 되살리기가 끝나기 전에 지우거나 다른 상대를 거쳐 같은 기록을 다시 고르면 보낸 요청을 이어받는다(asked — 날아가는 중이든 답이 왔든 다시 묻지 않는다).
 * 기록은 페이지 메모리에만 둔다(계정 사본에 쓰지 않는다): 받은 기록(열쇠 = 코스 · 닉네임 키 · 받은 랩)을 되살린 것(최근에 쓴 KEEP개)과 되살릴 수 없는
 * 것을 기억해, 같은 상대·같은 랩을 다시 고르면 묻지도 달리지도 않는다. 랭킹 줄이 낡았으면(그사이 더 빨라짐) 서버가 준 새 기록이 그 선택의 상대이고 —
 * 열쇠는 받은 랩이라 그 낡은 줄을 다시 고르면 다시 묻되(어느 탭의 최고인지는 서버가 안다), 같은 기록이 오면 다시 달리지 않는다.
 * 못 받으면(끊김 · 서버 오류 · 한도 · 계정 다름 · 범위 밖 빈 답 · 로그인 전) 그 선택 동안 다시 묻지 않고, 다시 고르면 다시 묻는다. 콘솔 경고는 고칠 일
 * (서버 오류 · 계정 다름 등)만 한 줄 — 끊김 · 한도 · 로그인 풀림 · 빈 답은 흔한 일이라 화면만 알린다.
 * 다시 달린 랩이 서버 랩과 다르면(결정론 · 깨진 기록 — GhostRebuild가 경고 한 번) 못 받음이고, 그 기록은 그 페이지 동안 다시 달리지 않는다.
 * 상태가 바뀌면 subscribe한 쪽에 알린다(설정 화면이 다시 그린다 — 받는 쪽이 던져도 나머지에 알리고 이어 간다).
 */
export class RivalGhost {
  private sel: Selection | undefined;
  private trackId = '';
  private track: Track | undefined;
  /** 받은 기록(열쇠 keyOf — 받은 랩): 되살린 기록, 또는 되살릴 수 없는 기록('broken'). 차례 = 쓴 차례(recall · remember가 맨 뒤로). */
  private readonly known = new Map<string, GhostEntry | 'broken'>();
  /**
   * 보낸 요청(열쇠 keyOf — 고른 줄의 랩): 되살리기가 끝날 때까지 둬, 그 전에 같은 기록을 다시 고르면 새 선택이 이어받는다(한도를 한 번 더 쓰지 않게).
   * 못 받은 요청(실패 · 빈 답 · 틀린 꼴)은 바로 놓고(다시 고르면 다시 묻는다), KEEP개를 넘으면 가장 오래된 것부터 놓는다.
   */
  private readonly asked = new Map<string, Promise<ApiResult<RivalAnswer>>>();
  private readonly listeners = new Set<() => void>();
  private readonly fetchRival: FetchRival;
  private readonly now: () => number;

  constructor(fetchRival: FetchRival, now: () => number = () => performance.now()) {
    this.fetchRival = fetchRival;
    this.now = now;
  }

  /**
   * 상대를 고른다(undefined = 지운다 — 내 최고 기록과 겨룸). 기억한 기록이면 바로 준비(또는 못 받음), 아니면 받기 시작한다.
   * 지금 상대를 받는 중이거나 준비된 채 같은 기록(같은 열쇠 — 탭만 다른 것 포함)을 다시 고르면 그대로 둔다.
   */
  choose(c: RivalChoice | undefined): void {
    const prev = this.sel;
    if (!c) {
      if (!prev) return;
      this.sel = undefined;
      return this.notify();
    }
    if (prev && prev.state !== 'failed' && keyOf(prev.choice, prev.choice.lapMs) === keyOf(c, c.lapMs)) {
      prev.choice = c;
      return;
    }
    const sel: Selection = { choice: c, state: 'loading' };
    this.sel = sel;
    const got = this.recall(keyOf(c, c.lapMs));
    if (got) settle(sel, got);
    else this.ask(sel);
    this.notify();
  }

  /** 계정이 바뀌었다(App): 상대를 지우고, 앞 계정으로 보낸 요청은 다음 선택이 이어받지 않게 놓는다. */
  reset(): void {
    this.asked.clear();
    this.choose(undefined);
  }

  /** 지금 트랙(Game.loadTrack): 그 코스 트랙일 때만 되살린다. 트랙이 바뀌면 하던 되살리기를 놓는다(돌아와도 처음부터). */
  setTrack(id: string, track: Track): void {
    if (id !== this.trackId && this.sel) this.sel.rebuild = undefined;
    this.trackId = id;
    this.track = track;
  }

  /**
   * 한 프레임(메뉴 쉬는 프레임 MENU_BUDGET_MS · 출발 붙잡기 START_BUDGET_MS): 받은 기록이 있고 지금 트랙이 그 코스 트랙이면 되살리기 한 걸음
   * (GhostRebuild.advance — 예산을 지킨다). 이 프레임에 되살리기를 했는지 돌려준다(Game이 한 프레임에 무거운 일을 하나만 하게).
   */
  frame(budgetMs: number): boolean {
    const sel = this.sel;
    const entry = sel?.entry;
    if (!sel || sel.state !== 'loading' || !entry || sel.choice.trackId !== this.trackId) return false;
    // 트랙 id가 맞으면 트랙도 있다(setTrack 전에는 trackId가 비어 맞을 수 없다).
    const rebuild = (sel.rebuild ??= new GhostRebuild(entry, this.track!));
    let done: GhostEntry | 'broken';
    try {
      if (!rebuild.advance(budgetMs, this.now)) return true;
      const r = rebuild.result();
      done = r === 'mismatch' ? 'broken' : { ...entry, motion: r.motion, marks: r.marks };
    } catch (e) {
      // 던지면 놓고 못 받음: 신호등을 영영 붙잡거나 프레임마다 던져 그 뒤를 건너뛰지 않게.
      console.warn('상대 기록 되살리기: 하다가 멈췄다 — 이 페이지에서는 다시 하지 않는다', e);
      done = 'broken';
    }
    sel.rebuild = undefined;
    this.remember(keyOf(sel.choice, entry.lapMs), done);
    this.asked.delete(keyOf(sel.choice, sel.choice.lapMs));
    settle(sel, done);
    this.notify();
    return true;
  }

  /** 되살리는 중(판 짓기 프레임부터 마무리 프레임 전까지) — 메뉴 성능 표본에서 뺀다. */
  get busy(): boolean {
    return this.sel?.rebuild !== undefined;
  }

  view(): RivalView | undefined {
    const sel = this.sel;
    return sel && { choice: sel.choice, state: sel.state, lapMs: sel.entry?.lapMs, carId: sel.entry?.carId };
  }

  /** 그 코스에서 겨룰 수 있는 상대(준비됐을 때만 — 같은 기록이면 늘 같은 entry). */
  ready(course: BoardCourse): ReadyRival | undefined {
    const sel = this.sel;
    return sel?.state === 'ready' && sel.entry && sameCourse(sel.choice, course) ? { entry: sel.entry, name: sel.choice.nickname } : undefined;
  }

  /** 그 코스의 상대를 아직 받거나 되살리는 중인가(출발 붙잡기 — 시간 상한은 Game이 잰다). */
  waiting(course: BoardCourse): boolean {
    const sel = this.sel;
    return sel?.state === 'loading' && sameCourse(sel.choice, course);
  }

  /** 상태가 바뀔 때마다 fn. 돌려준 함수를 부르면 그만 듣는다. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch (e) {
        console.error('상대 상태를 듣는 쪽이 던졌다', e);
      }
    }
  }

  /** 기억한 결과(없으면 undefined). 되살린 기록이면 가장 최근에 쓴 것으로 옮긴다. */
  private recall(key: string): GhostEntry | 'broken' | undefined {
    const got = this.known.get(key);
    if (got && got !== 'broken') {
      this.known.delete(key);
      this.known.set(key, got);
    }
    return got;
  }

  /**
   * 되살리기 결과를 맨 뒤에 기억한다. 되살린 기록이 KEEP개를 넘으면 가장 오래 쓰지 않은 것부터 버린다 — 넣는 것은 늘 지금 상대의 되살리기라
   * 지금 상대는 맨 뒤에 있어 버리지 않는다.
   */
  private remember(key: string, done: GhostEntry | 'broken'): void {
    this.known.delete(key);
    this.known.set(key, done);
    const rebuilt = [...this.known].filter(([, v]) => v !== 'broken');
    for (const [k] of rebuilt.slice(0, -KEEP)) this.known.delete(k);
  }

  /** 받기를 시작한다 — 같은 기록으로 보낸 요청이 있으면 그 답을 이어받는다(알림은 부르는 쪽 — 받을 수 없으면 바로 못 받음). */
  private ask(sel: Selection): void {
    const asked = this.asked.get(keyOf(sel.choice, sel.choice.lapMs)) ?? this.request(sel.choice);
    if (asked) void asked.then((res) => this.received(sel, res));
    else sel.state = 'failed';
  }

  /** 새 요청 하나(asked에 둔다 — 못 받으면 놓는다). 던지거나 거절되면 경고 한 번 — 끊김으로 친다. 받을 수 없으면 undefined. */
  private request(c: RivalChoice): Promise<ApiResult<RivalAnswer>> | undefined {
    const stopped = (e: unknown): void => console.warn('상대 기록: 받다가 멈췄다', e);
    let sent: Promise<ApiResult<RivalAnswer>> | undefined;
    try {
      sent = this.fetchRival(c);
    } catch (e) {
      stopped(e);
    }
    if (!sent) return undefined;
    const key = keyOf(c, c.lapMs);
    const asked: Promise<ApiResult<RivalAnswer>> = sent
      .catch((e: unknown): ApiResult<RivalAnswer> => {
        stopped(e);
        return { ok: false, error: 'offline' };
      })
      .then((res) => {
        // reset 뒤 같은 열쇠로 새로 보낸 요청은 건드리지 않는다.
        if (!(res.ok && res.value.rival) && this.asked.get(key) === asked) this.asked.delete(key);
        return res;
      });
    this.asked.set(key, asked);
    if (this.asked.size > KEEP) this.asked.delete(this.asked.keys().next().value!);
    return asked;
  }

  /** 받은 답: 그사이 다른 상대를 골랐거나 지웠으면 쓰지 않는다. 기억한 기록이면 그것으로, 아니면 되살릴 기록으로 둔다(frame). */
  private received(sel: Selection, res: ApiResult<RivalAnswer>): void {
    if (sel !== this.sel) return;
    if (!res.ok && !QUIET.includes(res.error)) {
      const { trackId, surface, nickname } = sel.choice;
      console.warn('상대 기록: 받지 못했다', { trackId, surface, nickname, error: res.error, detail: res.detail });
    }
    const row = res.ok ? res.value.rival : undefined;
    const entry = row && entryOf(sel.choice, row);
    const got = entry ? this.recall(keyOf(sel.choice, entry.lapMs)) : 'broken';
    if (got) {
      this.asked.delete(keyOf(sel.choice, sel.choice.lapMs));
      settle(sel, got);
    } else sel.entry = entry;
    this.notify();
  }
}

/** 기억한 결과로 끝낸다: 되살린 기록이면 준비, 되살릴 수 없는 기록이면 못 받음. */
function settle(sel: Selection, got: GhostEntry | 'broken'): void {
  if (got === 'broken') sel.state = 'failed';
  else {
    sel.entry = got;
    sel.state = 'ready';
  }
}

/**
 * 받은 줄 → 움직임 없는 메모리 기록(서버 줄 규칙 serverEntry — 색은 차의 기본 색 · 낮 · 노면의 날씨, 날짜는 받은 시각). 꼴이 틀리면 undefined(경고).
 * 코스는 고른 것(서버는 그 코스의 줄만 준다), 물리 버전은 지금 것(서버는 지금 물리 순위표의 줄만 준다).
 */
function entryOf(c: RivalChoice, row: RivalRow): GhostEntry | undefined {
  const e = serverEntry({ ...row, sim: SIM_VERSION, trackId: c.trackId, surface: c.surface, date: new Date().toISOString() }, row.inputs);
  if (!e) console.warn('상대 기록의 꼴이 틀려 받지 않는다', row);
  return e;
}
