import { fromBase64, toBase64 } from '../src/core/base64';
import { CARS } from '../src/data/cars';
import { SURFACES, type Surface } from '../src/data/challenge';
import { isChallengeTrack, trackById } from '../src/data/tracks';
import { decodeInputs, encodeInputs, inputsByteLength } from '../src/sim/race/ghostCodec';
import type { InputLog } from '../src/sim/race/ghostTypes';
import { checkInputLog, type LogProblem } from '../src/sim/race/inputLogCheck';
import { replayLog } from '../src/sim/race/soloReplay';
import { soloStart, startSoloRun } from '../src/sim/race/soloStart';
import { buildTrack, type Track } from '../src/sim/track/track';
import { isAssistLevel } from '../src/sim/vehicle/assistLevels';
import type { CarClass } from '../src/sim/vehicle/types';
import { SIM_VERSION } from '../src/sim/version';

/**
 * 검증 결과. 실패 까닭: version = 다른 물리 버전(설계 2-5 「새 버전」) · cell = 받지 않는 칸(트랙·노면·차·보조 단계) ·
 * decode = 조작 기록을 풀 수 없음(뒤에 군더더기가 붙은 것 포함) · unfinished = 다시 달려도 결승선을 지나지 못함 ·
 * overrun = 결승선을 지난 틱보다 기록이 김(기록기는 결승 틱까지만 남긴다 — 다시 달리기는 결승에서 멈추니 그 뒤 조작은 한 번도 쓰이지 않고
 * 그대로 저장되어 「내 기록」 답을 부풀린다) · 그 밖 = 조작 기록 검사(checkInputLog)의 까닭. 통과하면 inputs = 저장할 조작 기록(다시 인코딩한 표준 base64 — 받은 글자 그대로가 아니다).
 */
export type VerifyResult =
  | { ok: true; lapMs: number; carClass: CarClass; inputs: string }
  | { ok: false; reason: 'version' | 'cell' | 'decode' | 'unfinished' | 'overrun' | LogProblem };

/** 함수 인스턴스가 다시 쓰이는 동안(Fluid compute) 트랙마다 한 번만 짓는다. */
const tracks = new Map<string, Track>();

/**
 * 올린 기록을 검증한다(설계 3-3의 2~4): 물리 버전 → 칸 → 조작 기록 풀기·검사 → 같은 판을 지어(soloStart) 다시 달리기.
 * 요청 본문을 그대로 받는다(모양은 src/online/submission.ts의 Submission): 모양이 틀리면 예외 없이 cell(조작 기록이 글자가 아니면 decode).
 * 랩은 서버가 다시 달린 값만 쓴다(브라우저가 보낸 clientLapMs는 보지 않는다). 보조 묶음은 받지 않고 단계로만 만든다.
 */
export function verifySubmission(body: unknown): VerifyResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, reason: 'cell' };
  const s = body as Record<string, unknown>;
  if (typeof s.sim !== 'number') return { ok: false, reason: 'cell' };
  if (s.sim !== SIM_VERSION) return { ok: false, reason: 'version' };
  const { trackId, carId, surface, assists, inputs } = s;
  const def = typeof trackId === 'string' ? trackById(trackId) : undefined;
  const car = typeof carId === 'string' ? CARS.find((c) => c.id === carId) : undefined;
  if (!def || !isChallengeTrack(def) || !car || !SURFACES.includes(surface as Surface) || !isAssistLevel(assists)) return { ok: false, reason: 'cell' };
  if (typeof inputs !== 'string') return { ok: false, reason: 'decode' };
  let log: InputLog;
  try {
    const bytes = fromBase64(inputs);
    log = decodeInputs(bytes);
    // 디코더는 뒤에 남는 바이트를 보지 않는다 — 그대로 받으면 군더더기가 저장되어 1-c에서 남에게 내려간다
    if (bytes.length !== inputsByteLength(log)) return { ok: false, reason: 'decode' };
  } catch {
    return { ok: false, reason: 'decode' };
  }
  const problem = checkInputLog(log);
  if (problem) return { ok: false, reason: problem };
  let track = tracks.get(def.id);
  if (!track) tracks.set(def.id, (track = buildTrack(def.layout)));
  const run = replayLog(startSoloRun(soloStart({ trackId: def.id, carId: car.id, surface: surface as Surface, assists }, track)), log);
  if (!run.finished || run.lapMs === undefined) return { ok: false, reason: 'unfinished' };
  // 게임의 기록기(ChallengeSession.tick → GhostRecorder)는 결승선을 지난 틱까지 남기고 멈춘다 — 정직한 기록은 결승 틱 = 틱 수
  if (run.ticks !== log.ticks) return { ok: false, reason: 'overrun' };
  return { ok: true, lapMs: run.lapMs, carClass: car.carClass, inputs: toBase64(encodeInputs(log)) };
}
