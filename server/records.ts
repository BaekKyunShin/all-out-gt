import type { Surface } from '../src/data/challenge';
import type { Submission } from '../src/online/submission';
import type { Board, BoardRow, SubmitAnswer } from '../src/online/types';
import type { AssistLevel } from '../src/sim/vehicle/assistLevels';
import type { CarClass } from '../src/sim/vehicle/types';
import { SIM_VERSION } from '../src/sim/version';
import type { Db } from './db/db';
import { firstBlocked, LIMITS } from './limits';
import { verifySubmission, type VerifyResult } from './verify';

/**
 * 기록 올리기와 순위(설계 2-2 · 3-3 · 3-4). 순위표는 지금 SIM_VERSION의 코스(트랙 × 노면) 하나 — 옛 물리 버전 줄은 남지만 보이지 않는다.
 */

/** 상위 몇 명을 보여 주나(설계 2-3). */
const TOP = 10;

/**
 * 순위 CTE(매개변수 $1 물리 버전 · $2 트랙 · $3 노면 · $4 등급(NULL = 전체)): 선수마다 가장 빠른 한 줄(같은 랩이면 먼저 올린 줄)을 골라
 * 랩 → 올린 시각 → 선수 번호 순으로 센다. 정수는 ::int로 받는다(ROW_NUMBER·COUNT는 BIGINT — Neon은 글자로 준다).
 */
const RANKED = `
best AS (
  SELECT DISTINCT ON (r.player_id) r.player_id, r.car_id, r.assists, r.lap_ms, r.submitted_at
  FROM records r
  WHERE r.sim_version = $1 AND r.track_id = $2 AND r.surface = $3 AND ($4::text IS NULL OR r.car_class = $4)
  ORDER BY r.player_id, r.lap_ms, r.submitted_at
), ranked AS (
  SELECT b.*,
    (ROW_NUMBER() OVER (ORDER BY b.lap_ms, b.submitted_at, b.player_id))::int AS rank,
    (COUNT(*) OVER ())::int AS total
  FROM best b
)`;

export interface BoardQuery {
  trackId: string;
  surface: Surface;
  /** 등급 탭(없으면 전체). */
  carClass?: CarClass;
  /** 로그인한 선수(내 줄 표시). */
  playerId?: number;
}

/**
 * 상위 10명 + 내 줄(로그인했고 기록이 있으면) + 내 바로 위 줄(내 순위가 12 이상일 때만 — 11위면 바로 위가 top 안) + 전체 인원.
 * 바로 위 줄도 같은 질의 한 번으로 읽는다(설계 3-2).
 */
export async function getBoard(db: Db, q: BoardQuery): Promise<Board> {
  const rows = await db.query<{ player_id: number; nickname: string; car_id: string; assists: AssistLevel; lap_ms: number; rank: number; total: number }>(
    `WITH ${RANKED}
     SELECT k.player_id, p.nickname, k.car_id, k.assists, k.lap_ms, k.rank, k.total
     FROM ranked k JOIN players p ON p.id = k.player_id
     WHERE k.rank <= ${TOP} OR k.player_id = $5 OR k.rank = (SELECT rank - 1 FROM ranked WHERE player_id = $5)
     ORDER BY k.rank`,
    [SIM_VERSION, q.trackId, q.surface, q.carClass ?? null, q.playerId ?? null],
  );
  const toRow = (r: (typeof rows)[number]): BoardRow => ({
    rank: r.rank,
    nickname: r.nickname,
    lapMs: r.lap_ms,
    carId: r.car_id,
    assists: r.assists,
    me: r.player_id === q.playerId,
  });
  const all = rows.map(toRow);
  const board: Board = { top: all.filter((r) => r.rank <= TOP), total: rows[0]?.total ?? 0 };
  const mine = all.find((r) => r.me);
  if (mine) board.me = mine;
  const above = mine && mine.rank >= TOP + 2 ? all.find((r) => r.rank === mine.rank - 1) : undefined;
  if (above) board.above = above;
  return board;
}

export type SubmitFailure = Extract<VerifyResult, { ok: false }>['reason'] | 'limited';
export type SubmitResult = { ok: true; value: SubmitAnswer } | { ok: false; reason: SubmitFailure; retryAfterSec?: number };

/**
 * 기록 한 건을 올린다(설계 3-3): 한도(접속 주소당 300번 → 선수당 100번, 한 시간 — 둘 다 검증 전에, 앞에서 막히면 뒤는 세지 않는다) →
 * 검증(서버가 다시 달린다) → 이 차의 내 최고보다 빠를 때만 바꿔 적고 → 랭킹(등급 무관)에서 내 순위를 답한다. `ip`는 접속 주소 변환 값(limits.ts의
 * ipSubject). 올리기 전 순위(prevRank)는 저장 문장 안에서 읽는다(같은 문장의 CTE는 바뀌기 전 표를 본다).
 * 같은 랩은 바꾸지 않는다(먼저 올린 시각을 지킨다 — 같은 랩이면 먼저 올린 사람이 위).
 */
export async function submitRecord(db: Db, playerId: number, body: unknown, ip: string): Promise<SubmitResult> {
  const blocked = await firstBlocked(db, [
    ['submitIp', ip],
    ['submit', String(playerId)],
  ]);
  if (blocked) return { ok: false, reason: 'limited', retryAfterSec: LIMITS[blocked].windowSec };
  const v = verifySubmission(body);
  noteMismatch(body, v);
  if (!v.ok) return { ok: false, reason: v.reason };
  const s = body as Submission; // 검증을 통과했으니 칸·조작 기록의 모양이 맞다
  const [saved] = await db.query<{ prev_rank: number | null; improved: boolean }>(
    `WITH ${RANKED},
     prev AS (SELECT rank FROM ranked WHERE player_id = $5),
     up AS (
       INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
       VALUES ($5, $1, $2, $3, $6, $7, $8, $9, $10)
       ON CONFLICT (player_id, sim_version, track_id, surface, car_id) DO UPDATE
       SET car_class = EXCLUDED.car_class, assists = EXCLUDED.assists, lap_ms = EXCLUDED.lap_ms, inputs = EXCLUDED.inputs, submitted_at = clock_timestamp()
       WHERE records.lap_ms > EXCLUDED.lap_ms
       RETURNING 1
     )
     SELECT (SELECT rank FROM prev) AS prev_rank, EXISTS (SELECT 1 FROM up) AS improved`,
    [SIM_VERSION, s.trackId, s.surface, null, playerId, s.carId, v.carClass, s.assists, v.lapMs, v.inputs],
  );
  const [now] = await db.query<{ rank: number; total: number }>(`WITH ${RANKED} SELECT rank, total FROM ranked WHERE player_id = $5`, [
    SIM_VERSION,
    s.trackId,
    s.surface,
    null,
    playerId,
  ]);
  if (!saved || !now) throw new Error('submitRecord: 저장한 기록이 순위표에 없다');
  const answer: SubmitAnswer = { lapMs: v.lapMs, improved: saved.improved, rank: now.rank, total: now.total };
  if (saved.prev_rank !== null) answer.prevRank = saved.prev_rank;
  return { ok: true, value: answer };
}

/**
 * 브라우저가 잰 랩(clientLapMs)과 서버가 다시 달린 랩이 다르면 한 줄 남긴다 — 결정론 버그 신호(설계 2-5). 서버가 결승 전에 끝났으면
 * 서버 쪽은 unfinished, 기록의 마지막 틱보다 먼저 결승했으면 overrun(정직한 기록이면 결정론이 갈린 것이다).
 * 칸 검사를 통과한 경우만(로그에 들어가는 칸 값이 알려진 값뿐이다). 열쇠·선수 정보는 남기지 않는다.
 */
function noteMismatch(body: unknown, v: VerifyResult): void {
  const server = v.ok ? v.lapMs : v.reason === 'unfinished' || v.reason === 'overrun' ? v.reason : undefined;
  if (server === undefined) return; // 여기까지 왔으면 본문은 칸 검사를 통과한 객체다
  const s = body as Partial<Submission>;
  const client = s.clientLapMs;
  if (typeof client !== 'number' || !Number.isFinite(client) || server === client) return;
  console.warn(`[records] 랩 다름 ${s.trackId}/${s.surface}/${s.carId}/보조${s.assists}/sim${s.sim}: 브라우저 ${client} · 서버 ${server}`);
}
