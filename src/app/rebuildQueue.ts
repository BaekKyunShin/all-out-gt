import { SURFACES, slotKey, type Surface } from '../data/challenge';
import { needsRebuild, type GhostEntry, type GhostStore } from '../save/ghostStore';
import type { Track } from '../sim/track/track';
import { GhostRebuild } from './ghostRebuild';

/** 메뉴가 쉬는 프레임 하나의 예산(ms): 내다보고 멈춰도 조각 하나만큼 넘을 수 있어 4ms 안쪽에 들게. */
export const MENU_BUDGET_MS = 3.5;
/** 기록 도전 출발을 붙잡고 마저 되살릴 때 프레임 하나의 예산(ms) — 장면을 막 바꿔 어차피 바쁜 때다. */
export const START_BUDGET_MS = 8;

/** 같은 기록인지 가르는 열쇠: 칸 · 시각 · 조작 기록. */
const keyOf = (e: GhostEntry): string => `${slotKey(e.trackId, e.surface)}|${e.lapMs}|${e.inputs}`;

/**
 * 반투명한 차 되살리기 차례: 계정 사본에서 지금 트랙의 움직임 없는 칸 최고(needsRebuild)를 하나씩 다시 달려(GhostRebuild) 그 사본에 채운다(restoreBest).
 * 다른 트랙 칸은 그 트랙을 불러올 때 — 기록의 트랙으로 지은 트랙을 넘겨야 결정론 경고가 원인을 바로 짚는다. 먼저 할 노면부터, 나머지는 노면 순.
 * 하는 일은 늘 「지금 먼저 할 칸」 하나다: 사본(계정)·트랙·노면·칸 최고가 바뀌면 하던 것을 버리고 새로 고른다(다른 사본에 채우지 않는다).
 * 되살리지 못했거나(mismatch — 깨진 기록·결정론) 채우지 못한 기록은 그 페이지 동안 다시 달리지 않는다
 * (discardBest해도 다음 서버 답이 다시 넣어, 메뉴에 올 때마다 다시 달리고 경고하게 된다).
 */
export class RebuildQueue {
  private trackId = '';
  private track: Track | undefined;
  private job: { store: GhostStore; key: string; rebuild: GhostRebuild } | undefined;
  private readonly skipped = new Set<string>();
  private readonly now: () => number;

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
  }

  /** 지금 트랙(Game.loadTrack): 이 트랙의 칸만 고른다. */
  setTrack(id: string, track: Track): void {
    this.trackId = id;
    this.track = track;
  }

  /** 메뉴 한 프레임: 쉬는 프레임이면 advance 한 번(예산 MENU_BUDGET_MS). first = 먼저 할 노면(설정 화면에 보이는 날씨의 노면). */
  menuFrame(idle: boolean, store: GhostStore, first: Surface): void {
    if (idle) this.step(store, first, MENU_BUDGET_MS);
  }

  /** 기록 도전 출발 전 한 프레임: 그 칸이 아직이면 advance 한 번(예산 START_BUDGET_MS). 더 기다려야 하는지 돌려준다. */
  hold(store: GhostStore, surface: Surface): boolean {
    if (!this.waiting(store, surface)) return false;
    this.step(store, surface, START_BUDGET_MS);
    return this.waiting(store, surface);
  }

  /** 지금 트랙 그 노면 칸의 최고가 되살릴 기록인지(건너뛸 기록은 아니다). */
  waiting(store: GhostStore, surface: Surface): boolean {
    return this.due(store, surface) !== undefined;
  }

  private step(store: GhostStore, first: Surface, budgetMs: number): void {
    let entry = this.due(store, first);
    for (const s of SURFACES) entry ??= this.due(store, s);
    if (!entry) {
      this.job = undefined;
      return;
    }
    const key = keyOf(entry);
    let job = this.job;
    // 칸이 있으면 트랙도 있다(setTrack 전에는 trackId가 비어 고를 칸이 없다).
    if (job?.store !== store || job.key !== key) job = this.job = { store, key, rebuild: new GhostRebuild(entry, this.track!) };
    if (!job.rebuild.advance(budgetMs, this.now)) return;
    // 끝난 되살리기는 놓는다(판·조작 기록·움직임 프레임을 쥐고 있지 않게).
    this.job = undefined;
    const r = job.rebuild.result();
    if (r === 'mismatch' || !store.restoreBest(entry, r.motion, r.marks)) this.skipped.add(key);
  }

  /** 그 칸의 최고가 아직 되살릴 기록이면 그것. */
  private due(store: GhostStore, surface: Surface): GhostEntry | undefined {
    const best = store.slot(this.trackId, surface)?.best;
    return best && needsRebuild(best) && !this.skipped.has(keyOf(best)) ? best : undefined;
  }
}
