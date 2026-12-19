import { SURFACES, slotKey, type Surface } from '../data/challenge';
import type { ApiResult, BoardCourse } from '../online/api';
import type { CourseBestAnswer } from '../online/types';
import { needsInputs, needsRebuild, type GhostEntry, type GhostStore } from '../save/ghostStore';
import type { Track } from '../sim/track/track';
import { GhostRebuild } from './ghostRebuild';

/** 메뉴가 쉬는 프레임 하나의 예산(ms): 내다보고 멈춰도 조각 하나만큼 넘을 수 있어 4ms 안쪽에 들게. */
export const MENU_BUDGET_MS = 3.5;
/** 기록 도전 출발을 붙잡고 마저 되살릴 때 프레임 하나의 예산(ms) — 장면을 막 바꿔 어차피 바쁜 때다. */
export const START_BUDGET_MS = 8;

/**
 * 코스 최고 받기(Game.courseBest ← App): 그 사본(store)이 지금 계정 사본이면 그 계정 번호를 실어 Api.courseBest — 아니면(손님 메모리 · 지난 계정)
 * undefined(받지 않는다). 답은 던지지 않는 ApiResult(Api 규칙)다.
 */
export type FetchCourseBest = (store: GhostStore, course: BoardCourse) => Promise<ApiResult<CourseBestAnswer>> | undefined;

/** 같은 기록인지 가르는 열쇠: 칸 · 다시 달릴 조건(차·보조 단계) · 시각 · 조작 기록(받기 전이면 ''). */
const keyOf = (e: GhostEntry): string => `${slotKey(e.trackId, e.surface)}|${e.carId}|${e.assists}|${e.lapMs}|${e.inputs}`;

/**
 * 반투명한 차 되살리기 차례: 계정 사본에서 지금 트랙의 움직임 없는 칸 최고(needsRebuild)를 하나씩 다시 달려(GhostRebuild) 그 사본에 채운다(restoreBest).
 * 칸 최고가 아직 조작 기록이 없으면(needsInputs — 「내 기록」은 랩만 싣는다) 먼저 그 코스 최고를 받아(fetchBest) 사본에 합친다(applyCourseBest —
 * 받은 조작 기록은 사본에 남아 그 PC에서는 칸마다 한 번이다). 받기는 비동기라 프레임을 막지 않고, 한 번에 하나만 보낸다.
 * 다른 트랙 칸은 그 트랙을 불러올 때 — 기록의 트랙으로 지은 트랙을 넘겨야 결정론 경고가 원인을 바로 짚는다. 먼저 할 노면부터, 나머지는 노면 순.
 * 하는 일은 늘 「지금 먼저 할 칸」 하나다: 사본(계정)·트랙·노면·칸 최고가 바뀌면 하던 것을 버리고 새로 고른다(다른 사본에 채우지 않는다 —
 * 받던 답은 받기를 시작한 사본에 합친다).
 * 되살리지 못했거나(mismatch — 깨진 기록·결정론) 채우지 못한 기록, 받지 못한 기록(끊김·한도·계정 다름·서버에 없음 등), 하다가 던진 기록은 그 페이지 동안
 * 다시 하지 않는다(경고 한 번 — discardBest해도 다음 서버 답이 다시 넣어, 메뉴에 올 때마다 다시 하고 경고하게 된다).
 * 그 사본으로는 받을 수 없을 때(fetchBest가 undefined — 판 묶음의 사본이 지금 계정 사본이 아님)는 건너뛰지 않는다: 그 프레임의 출발 붙잡기만 풀고
 * (hold 거짓), 같은 계정으로 다시 로그인하면(같은 사본) 다음 걸음에 다시 묻는다.
 */
export class RebuildQueue {
  private trackId = '';
  private track: Track | undefined;
  /** 지금 하는 일: 고른 그 기록(entry — 다시 달린 조건 그대로 채운다)과 그 사본. */
  private job: { store: GhostStore; key: string; entry: GhostEntry; rebuild: GhostRebuild } | undefined;
  /** 코스 최고를 받는 중(한 번에 하나). */
  private fetching = false;
  /** 이번 걸음에서 그 사본으로는 코스 최고를 받을 수 없었다(hold가 붙잡기를 푼다 — 다음 걸음마다 다시 본다). */
  private unfetchable = false;
  private readonly skipped = new Set<string>();
  private readonly fetchBest: FetchCourseBest;
  private readonly now: () => number;

  constructor(fetchBest: FetchCourseBest, now: () => number = () => performance.now()) {
    this.fetchBest = fetchBest;
    this.now = now;
  }

  /** 지금 트랙(Game.loadTrack): 이 트랙의 칸만 고른다. 트랙이 바뀌면 하던 일을 바로 놓는다(돌아와도 처음부터). */
  setTrack(id: string, track: Track): void {
    if (id !== this.trackId) this.job = undefined;
    this.trackId = id;
    this.track = track;
  }

  /**
   * 하던 일이 있다(판 짓기 프레임부터 마무리 프레임까지): 메뉴 성능 표본(perfQuiet)에서 뺀다. 코스 최고를 받는 동안은 CPU 일이 없어 거짓이다.
   * 마무리한 프레임의 간격은 다음 프레임에 재는데, 그때는 거짓이어도 표본기의 warmup이 거른다(바로 앞 프레임이 바빴다).
   */
  get busy(): boolean {
    return this.job !== undefined;
  }

  /** 메뉴 한 프레임: 쉬는 프레임이면 한 걸음(받기 시작 · advance 한 번, 예산 MENU_BUDGET_MS). first = 먼저 할 노면(설정 화면에 보이는 날씨의 노면). */
  menuFrame(idle: boolean, store: GhostStore, first: Surface): void {
    if (idle) this.step(store, first, MENU_BUDGET_MS);
  }

  /**
   * 기록 도전 출발 전 한 프레임: 그 칸이 아직이면 한 걸음(예산 START_BUDGET_MS). 더 기다려야 하는지 돌려준다 — 그 사본으로는 조작 기록을 받을 수
   * 없으면(지금 계정 사본이 아님) 기다리지 않는다(건너뛰지는 않는다).
   */
  hold(store: GhostStore, surface: Surface): boolean {
    if (!this.waiting(store, surface)) return false;
    this.unfetchable = false;
    this.step(store, surface, START_BUDGET_MS);
    return !this.unfetchable && this.waiting(store, surface);
  }

  /** 지금 트랙 그 노면 칸의 최고가 되살릴 기록인지(건너뛸 기록은 아니다 — 조작 기록을 받아야 하는 것 포함). */
  waiting(store: GhostStore, surface: Surface): boolean {
    return this.due(store, surface) !== undefined;
  }

  /** 그 칸이 조작 기록을 받아야 해서 기다리는 중인가(망에 달렸다 — 출발 붙잡기의 시간 상한은 Game이 잰다). */
  awaitsInputs(store: GhostStore, surface: Surface): boolean {
    const e = this.due(store, surface);
    return e !== undefined && needsInputs(e);
  }

  private step(store: GhostStore, first: Surface, budgetMs: number): void {
    let entry = this.due(store, first);
    for (const s of SURFACES) entry ??= this.due(store, s);
    if (!entry) {
      this.job = undefined;
      return;
    }
    const key = keyOf(entry);
    if (needsInputs(entry)) {
      this.job = undefined;
      if (!this.fetching) this.fetch(store, entry, key);
      return;
    }
    let job = this.job;
    // 칸이 있으면 트랙도 있다(setTrack 전에는 trackId가 비어 고를 칸이 없다).
    if (job?.store !== store || job.key !== key) job = this.job = { store, key, entry, rebuild: new GhostRebuild(entry, this.track!) };
    try {
      if (!job.rebuild.advance(budgetMs, this.now)) return;
      // 끝난 되살리기는 놓는다(판·조작 기록·움직임 프레임을 쥐고 있지 않게).
      this.job = undefined;
      const r = job.rebuild.result();
      if (r === 'mismatch' || !store.restoreBest(job.entry, r.motion, r.marks)) this.skipped.add(key);
    } catch (e) {
      // 던지면 놓고 건너뛴다: 신호등을 영영 붙잡거나, 프레임마다 던져 그 뒤(카메라 등)를 건너뛰지 않게.
      console.warn('반투명한 차 되살리기: 하다가 멈췄다 — 이 페이지에서는 다시 하지 않는다', e);
      this.job = undefined;
      this.skipped.add(key);
    }
  }

  /** 그 기록의 코스 최고를 받기 시작한다(답은 받기를 시작한 사본에 합친다). 그 사본으로는 받을 수 없으면 unfetchable만 세운다(건너뛰지 않는다). */
  private fetch(store: GhostStore, entry: GhostEntry, key: string): void {
    let asked: Promise<ApiResult<CourseBestAnswer>> | undefined;
    try {
      asked = this.fetchBest(store, { trackId: entry.trackId, surface: entry.surface });
    } catch (e) {
      return this.giveUp(key, entry, '조작 기록을 받다가 멈췄다', { error: e });
    }
    if (!asked) {
      this.unfetchable = true;
      return;
    }
    this.fetching = true;
    asked.then(
      (res) => {
        this.fetching = false;
        try {
          this.received(store, entry, key, res);
        } catch (e) {
          this.giveUp(key, entry, '받은 조작 기록을 채우다 멈췄다', { error: e });
        }
      },
      (e: unknown) => {
        this.fetching = false;
        this.giveUp(key, entry, '조작 기록을 받다가 멈췄다', { error: e });
      },
    );
  }

  /**
   * 코스 최고의 답: 사본에 합친다(같은 판이면 조작 기록이 채워지고, 그사이 서버에 더 빠른 판이 올라왔으면 그 판이 칸 최고가 된다 — 다음 걸음이 되살린다).
   * 못 받았거나 서버에 없거나, 합쳐도 칸 최고가 그대로 조작 기록을 기다리면 그 페이지 동안 건너뛴다(같은 것을 거듭 묻지 않게).
   */
  private received(store: GhostStore, entry: GhostEntry, key: string, res: ApiResult<CourseBestAnswer>): void {
    if (!res.ok) return this.giveUp(key, entry, '조작 기록을 받지 못했다', { error: res.error, detail: res.detail });
    if (res.value.best === undefined) return this.giveUp(key, entry, '서버에 그 코스 기록이 없다', {});
    // 꼴이 틀리면 사본이 경고하고 받지 않는다
    if (!store.applyCourseBest(res.value.best)) return void this.skipped.add(key);
    const now = store.slot(entry.trackId, entry.surface)?.best;
    if (now && needsInputs(now) && keyOf(now) === key) this.giveUp(key, entry, '받은 코스 최고로 조작 기록을 채우지 못했다', { got: res.value.best.lapMs });
  }

  /** 그 기록을 그 페이지 동안 건너뛴다(경고 한 번). */
  private giveUp(key: string, entry: GhostEntry, what: string, detail: object): void {
    this.skipped.add(key);
    const { trackId, surface, carId, lapMs } = entry;
    console.warn(`반투명한 차 되살리기: ${what} — 이 페이지에서는 다시 하지 않는다`, { trackId, surface, carId, lapMs, ...detail });
  }

  /** 그 칸의 최고가 아직 되살릴 기록이면 그것. */
  private due(store: GhostStore, surface: Surface): GhostEntry | undefined {
    const best = store.slot(this.trackId, surface)?.best;
    return best && needsRebuild(best) && !this.skipped.has(keyOf(best)) ? best : undefined;
  }
}
