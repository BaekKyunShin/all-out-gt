import { fromBase64, toBase64 } from '../core/base64';
import type { GhostEntry } from '../save/ghostStore';
import { decodeInputs, encodeMarks, encodeMotion } from '../sim/race/ghostCodec';
import { MotionRecorder } from '../sim/race/ghostRecorder';
import { LogPlayer } from '../sim/race/soloReplay';
import type { SoloRun } from '../sim/race/soloRun';
import { soloStart, startSoloRun } from '../sim/race/soloStart';
import type { Track } from '../sim/track/track';

/** 시계를 보는 간격(틱). 크로미움에서 한 바퀴(약 9천 틱)가 25ms 안팎이라 한 조각 1ms 안쪽(예산을 넘는 몫). */
const CHUNK_TICKS = 256;

/** 되살린 반투명한 차(GhostEntry의 motion·marks 그대로 — ghostStore.restoreBest에 넘긴다). */
interface RebuiltGhost {
  motion: string;
  marks: string;
}

/**
 * 조작 기록만 있는 기록(needsRebuild — 서버 줄로 지은 칸 최고)을 다시 달려 움직임·10m 표지를 되살린다.
 * 프레임을 멈추지 않게 advance마다 시간 예산만큼만 돈다. 판은 새 차로 짓는다(게임의 차는 건드리지 않는다).
 * 다시 달린 랩이 기록과 다르면(결정론이 깨졌다) 되살리지 않는다 — 'mismatch'.
 */
export class GhostRebuild {
  private readonly entry: GhostEntry;
  private readonly run: SoloRun;
  private readonly moves = new MotionRecorder();
  private readonly player: LogPlayer;
  private outcome: RebuiltGhost | 'mismatch' | undefined;

  /** track = 그 기록의 트랙 정의로 이미 지은 트랙(게임의 트랙). */
  constructor(entry: GhostEntry, track: Track) {
    this.entry = entry;
    this.run = startSoloRun(soloStart(entry, track));
    this.moves.begin(this.run);
    this.player = new LogPlayer(this.run, decodeInputs(fromBase64(entry.inputs)), (run) => this.moves.onTick(run));
  }

  /** 예산(ms)을 다 쓸 때까지 돈다(시계는 CHUNK_TICKS마다 — 한 조각은 늘 돈다). 끝났으면 true. */
  advance(budgetMs: number, now: () => number = () => performance.now()): boolean {
    if (this.outcome) return true;
    const end = now() + budgetMs;
    do {
      if (this.player.step(CHUNK_TICKS)) {
        this.outcome = this.finish();
        return true;
      }
    } while (now() < end);
    return false;
  }

  /** 끝난 뒤에만 부른다. */
  result(): RebuiltGhost | 'mismatch' {
    if (!this.outcome) throw new Error('되살리기가 아직 끝나지 않았다');
    return this.outcome;
  }

  private finish(): RebuiltGhost | 'mismatch' {
    const { entry, run } = this;
    // 결승선을 못 지나면 lapMs가 없다.
    if (run.lapMs !== entry.lapMs) {
      console.warn('반투명한 차 되살리기: 다시 달린 랩이 기록과 다르다(결정론이 깨졌다)', {
        trackId: entry.trackId,
        surface: entry.surface,
        carId: entry.carId,
        lapMs: entry.lapMs,
        replayed: run.lapMs,
      });
      return 'mismatch';
    }
    return { motion: toBase64(encodeMotion(this.moves.frames)), marks: toBase64(encodeMarks(run.marks)) };
  }
}
