import type { RankState } from '../online/types';
import { uploadKey, type RunRef, type UploadStore, type Uploader } from '../online/uploader';
import type { OutcomeKind, OutcomeView } from './challengeOutcome';
import { safeFinishView } from './challengeMode';
import type { ChallengeFinish } from './challengeSession';

/**
 * 기록 도전 결과 판의 온라인 순위 상태를 Game에 잇는 규칙(three·DOM 없음, 설계 2-2). 순위 줄 그리기·문구는 결과 판(ChallengeResult → RankLine).
 */

/** Game이 쓰는 올리기(좁은 꼴 — 시험에서 가짜로 바꿔 끼운다). App이 Uploader를 넣는다. */
export type ChallengeUpload = Pick<Uploader, 'afterFinish' | 'onRank'>;

/** 결과 판(Hud가 맞는다). */
export interface RankedResultBoard {
  showChallengeResult(view: OutcomeView): void;
  /** 결과 판을 다시 그리지 않고 순위 상태만 바꾼다. */
  setChallengeRank(state: RankState): void;
}

/** 결승한 판에서 결과 판에 띄울 것. */
export interface FinishedBoard {
  /** 결과 판(올리는 판이면 online에 첫 순위 상태 — pending이나 로그인 전 login). */
  view: OutcomeView;
  /** 순위를 기다리는 판의 열쇠(uploadKey(run)). 올리지 않는 판이면 없다. */
  key?: string;
  /** 올리는 판(트랙·노면·차·랩 — 로그인 직후 계정 화면이 uploader.flush(first)로 먼저 올린다). 올리지 않는 판이면 없다. */
  run?: RunRef;
}

/** 결과 화면이 읽는 결과 판: 결과 종류와 지금 순위 상태(순위 줄 없는 판 — 올리지 않는 판 — 이면 state 없음). */
export interface ResultBoardState {
  outcome: OutcomeKind;
  state?: RankState;
}

/** 결과 판의 판이 아직 올라가지 않은 상태: 올리는 중 · 로그인 전 · 실패(다음에 다시). rank는 끝났고 rejected·version은 다시 올려도 안 된다. */
const WAITING: ReadonlySet<RankState['kind']> = new Set(['pending', 'login', 'failed']);

/**
 * 결과 판 하나와 올리기의 알림을 잇는다. 결승하면 finish로 결과를 내며 올리기를 시작하고(첫 상태가 결과 판에 실린다),
 * show로 결과 판을 띄운 뒤 같은 판의 끝난 상태가 오면 결과 판 상태만 바꾼다. 결과 판이 사라지면(close) 그 판을 잊어
 * 늦게 온 답이 다음 판의 결과 판에 붙지 않게 한다.
 *
 * 끝난 상태는 Uploader.onRank 하나로만 받는다(afterFinish의 done은 쓰지 않는다): afterFinish가 올린 판도 끝난 상태가 onRank로 오고
 * (Uploader 규칙), 로그인 전 결승한 판을 로그인 뒤 flush가 올린 순위는 onRank로만 온다 — 둘 다 들으면 같은 답에 결과 판이 두 번 바뀐다.
 * 로그인 전 결승의 login은 afterFinish의 첫 상태 그 자체라 따로 기다릴 것이 없다.
 */
export class ChallengeRank {
  private readonly board: RankedResultBoard;
  private source: ChallengeUpload | undefined;
  private off: (() => void) | undefined;
  /** 결과 판에 떠 있는 판·그 열쇠·지금 순위 상태(순위를 기다리지 않는 판이거나 결과 판이 없으면 undefined). */
  private run: RunRef | undefined;
  private key: string | undefined;
  private state: RankState | undefined;
  /** 떠 있는 결과 판의 결과 종류(결과 판이 없으면 undefined). */
  private outcome: OutcomeKind | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(board: RankedResultBoard) {
    this.board = board;
  }

  /** 올리기를 잇는다: 알림을 한 번만 구독한다(같은 것을 다시 이으면 그대로, 다른 것이면 앞 구독을 끊고, undefined면 끊기만). */
  connect(source: ChallengeUpload | undefined): void {
    if (source === this.source) return;
    this.off?.();
    this.source = source;
    this.off = source?.onRank(this.onRank);
  }

  /**
   * 결승한 판의 결과를 내고(finish = ChallengeSession.finish), 올릴 판이면 올리기를 시작한다 — 결과 판은 아직 띄우지 않는다(show).
   * 결과 내기가 던지면 safeFinishView처럼 저장하지 못했다는 판만(올리지 않는다). 올리기 시작이 던져도 순위 줄 없이 결과 판은 낸다
   * (결승 뒤에는 일시정지도 안 되어 결과 판이 안 뜨면 갇힌다). 올릴 판인지(지금 물리로 그 차의 내 최고·조작 기록)는 Uploader.afterFinish가
   * 그 판을 낸 사본(copy — 판 묶음이 시작할 때 쥔 사본)으로 정한다.
   */
  finish(finish: () => Pick<ChallengeFinish, 'view' | 'entry'>, lapMs: number, copy: UploadStore): FinishedBoard {
    let done: Pick<ChallengeFinish, 'entry'> | undefined;
    const view = safeFinishView(() => (done = finish()), lapMs);
    const entry = done?.entry;
    if (!done || !entry || !this.source) return { view };
    let started: ReturnType<ChallengeUpload['afterFinish']>;
    try {
      started = this.source.afterFinish(entry, copy);
    } catch (e) {
      console.error('기록을 올리기 시작하지 못했다(순위 줄 없이 결과 판만)', e);
      return { view };
    }
    if (!started) return { view };
    // 판을 짚는 칸만 남긴다(기록 전체의 움직임·조작 문자열을 결과 판이 사라질 때까지 붙잡지 않게).
    const run: RunRef = { trackId: entry.trackId, surface: entry.surface, carId: entry.carId, lapMs: entry.lapMs };
    return { view: { ...view, online: started.state }, key: uploadKey(run), run };
  }

  /** 결과 판을 띄우고 그 판의 순위를 기다린다(순위를 기다리지 않는 판이면 앞 판의 것도 잊는다). */
  show(b: FinishedBoard): void {
    this.board.showChallengeResult(b.view);
    this.key = b.key;
    this.run = b.key === undefined ? undefined : b.run;
    this.state = b.key === undefined ? undefined : b.view.online;
    this.outcome = b.view.kind;
    this.changed();
  }

  /** 결과 판이 사라졌다(다시 시작·메뉴로·다음 판): 늦게 온 답을 버린다. */
  close(): void {
    const had = this.outcome !== undefined;
    this.key = undefined;
    this.run = undefined;
    this.state = undefined;
    this.outcome = undefined;
    if (had) this.changed();
  }

  /** 떠 있는 결과 판(결과 종류 · 순위 상태) — 결과 화면의 L 키(로그인 · 랭킹). 결과 판이 없으면 undefined. */
  result(): ResultBoardState | undefined {
    if (this.outcome === undefined) return undefined;
    return this.state === undefined ? { outcome: this.outcome } : { outcome: this.outcome, state: this.state };
  }

  /**
   * 결과 판이 뜨거나 사라지거나 순위 상태가 바뀔 때마다 부른다(결과 화면이 조작 안내 줄의 L을 고친다). 돌려주는 함수로 끊는다.
   * 듣는 쪽이 던져도 남기기만 한다 — 결승 뒤 결과 판·결과 화면이 안 뜨면 갇힌다(일시정지도 안 된다).
   */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /**
   * 결과 판의 판이 아직 올라가지 않았으면(올리는 중·로그인 전·실패) 그 판 — 계정 화면이 로그인 직후 uploader.flush(이것)으로 먼저 올린다.
   * 올라갔거나(rank) 다시 올려도 안 되는 판(rejected·version), 순위 줄 없는 판, 결과 판이 없으면 undefined.
   */
  waiting(): RunRef | undefined {
    return this.state && WAITING.has(this.state.kind) ? this.run : undefined;
  }

  /**
   * 로그인 직후(계정 화면 — account.set 뒤, flush 앞): 결과 판이 로그인 전(login)이면 올리는 중(pending)으로 바꿔 보인다
   * (flush가 올려 답할 때까지 「로그인하면…」이 남지 않게). login이 아니거나 결과 판이 없으면 그대로.
   */
  loggedIn(): void {
    if (this.state?.kind !== 'login') return;
    this.state = { kind: 'pending' };
    this.board.setChallengeRank(this.state);
    this.changed();
  }

  private readonly onRank = (key: string, state: RankState): void => {
    if (this.key === undefined || key !== this.key) return;
    this.state = state;
    this.board.setChallengeRank(state);
    this.changed();
  };

  private changed(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch (e) {
        console.error('결과 판 바뀜을 듣는 쪽이 던졌다', e);
      }
    }
  }
}
