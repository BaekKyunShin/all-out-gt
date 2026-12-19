import { fromBase64, toBase64 } from '../core/base64';
import type { GhostEntry } from '../save/ghostStore';
import { decodeInputs, encodeMarks, encodeMotion } from '../sim/race/ghostCodec';
import { MotionRecorder } from '../sim/race/ghostRecorder';
import { checkInputLog } from '../sim/race/inputLogCheck';
import { LogPlayer } from '../sim/race/soloReplay';
import type { SoloRun } from '../sim/race/soloRun';
import { soloStart, startSoloRun } from '../sim/race/soloStart';
import type { Track } from '../sim/track/track';

/** 시계를 보는 간격(틱). 크로미움에서 0.2ms 안팎 — 조각을 내다보고 멈춰 남기는 예산도 그만큼. */
export const CHUNK_TICKS = 64;

/** 되살린 반투명한 차(GhostEntry의 motion·marks 그대로 — ghostStore.restoreBest에 넘긴다). */
interface RebuiltGhost {
  motion: string;
  marks: string;
}

/**
 * 조작 기록만 있는 기록(needsRebuild — 서버 줄로 지은 칸 최고에 코스 최고로 받은 조작 기록을 채운 것)을 다시 달려 움직임·10m 표지를 되살린다.
 * 프레임을 멈추지 않게 advance마다 시간 예산만큼만 돈다. 판은 새 차로 짓는다(게임의 차는 건드리지 않는다).
 * 되살릴 수 없으면 'mismatch'(던지지 않는다, 경고 한 번): 다시 달린 랩이 기록과 다르거나(결정론이 깨졌다),
 * 기록이 깨졌다(풀리지 않는 조작 · checkInputLog에 걸림 · 모르는 트랙·차). 부르는 쪽은 어느 쪽이든 목표 없이 겨루고 다시 하지 않는다.
 */
export class GhostRebuild {
  private readonly entry: GhostEntry;
  private readonly track: Track;
  private readonly moves = new MotionRecorder();
  /** 첫 advance가 짓는다. */
  private replay: { run: SoloRun; player: LogPlayer } | undefined;
  private outcome: RebuiltGhost | 'mismatch' | undefined;

  /** 가볍다(저장만). track = 그 기록의 트랙 정의로 이미 지은 트랙(게임의 트랙). */
  constructor(entry: GhostEntry, track: Track) {
    this.entry = entry;
    this.track = track;
  }

  /**
   * 첫 번은 판 짓기만 하고 false(보정 6~40ms는 나눌 수 없어 쉬는 프레임 하나를 따로 쓴다).
   * 그 뒤로는 조각(CHUNK_TICKS)씩 돌며 직전 조각 시간으로 다음 조각을 내다봐 예산을 넘기 전에 멈춘다(한 조각은 늘 돈다).
   * 다 돈 다음 번은 마무리만 하고 true(움직임 인코딩 — 랩 1분에 1ms 안팎, 내다볼 수 없어 따로 쓴다).
   */
  advance(budgetMs: number, now: () => number = () => performance.now()): boolean {
    if (this.outcome) return true;
    const replay = this.replay;
    if (!replay) return this.setUp();
    if (replay.player.done) {
      this.outcome = this.finish(replay.run);
      return true;
    }
    let t = now();
    const end = t + budgetMs;
    for (;;) {
      if (replay.player.step(CHUNK_TICKS)) return false;
      const after = now();
      const chunk = after - t;
      t = after;
      if (after + chunk > end) return false;
    }
  }

  /** 끝난 뒤에만 부른다. */
  result(): RebuiltGhost | 'mismatch' {
    if (!this.outcome) throw new Error('되살리기가 아직 끝나지 않았다');
    return this.outcome;
  }

  /** 조작 기록 풀기 → 검사(틱 수 상한이 시간·메모리도 묶는다) → 판 짓기. 깨졌으면 끝(true). */
  private setUp(): boolean {
    let problem: string;
    try {
      const log = decodeInputs(fromBase64(this.entry.inputs));
      const bad = checkInputLog(log);
      if (bad === undefined) {
        const run = startSoloRun(soloStart(this.entry, this.track));
        this.moves.begin(run);
        this.replay = { run, player: new LogPlayer(run, log, (r) => this.moves.onTick(r)) };
        return false;
      }
      problem = bad;
    } catch (e) {
      // 풀리지 않는 base64·바이트, 모르는 트랙·차(soloStart).
      problem = e instanceof Error ? e.message : String(e);
    }
    this.warn('기록이 깨져 다시 달릴 수 없다', { problem });
    this.outcome = 'mismatch';
    return true;
  }

  private finish(run: SoloRun): RebuiltGhost | 'mismatch' {
    // 결승선을 못 지나면 lapMs가 없다.
    if (run.lapMs !== this.entry.lapMs) {
      this.warn('다시 달린 랩이 기록과 다르다(결정론이 깨졌다)', { replayed: run.lapMs });
      return 'mismatch';
    }
    return { motion: toBase64(encodeMotion(this.moves.frames)), marks: toBase64(encodeMarks(run.marks)) };
  }

  private warn(what: string, detail: object): void {
    const { trackId, surface, carId, lapMs } = this.entry;
    console.warn(`반투명한 차 되살리기: ${what}`, { trackId, surface, carId, lapMs, ...detail });
  }
}
