import { afterEach, describe, expect, it, vi } from 'vitest';
import { fromBase64, toBase64 } from '../src/core/base64';
import type { Surface } from '../src/data/challenge';
import { nickKey } from '../src/online/nickname';
import type { Submission } from '../src/online/submission';
import { decodeInputs, encodeInputs } from '../src/sim/race/ghostCodec';
import fixture from '../src/sim/race/lapFixture.json';
import type { AssistLevel } from '../src/sim/vehicle/assistLevels';
import type { CarClass } from '../src/sim/vehicle/types';
import { SIM_VERSION } from '../src/sim/version';
import type { Db } from './db/db';
import { LIMITS } from './limits';
import { readCourseBest } from './myRecords';
import { getBoard, getRival, readRival, submitRecord } from './records';
import { fixtureSubmission, useMemoryDb } from './testKit';
import { verifySubmission } from './verify';

/**
 * 기록 올리기와 순위(설계 2-2 · 3-3 · 3-4). 올리기는 키보드로 낸 진짜 한 바퀴(고정본: 해안 · 911 GT3 RS(A) · 마른 노면 · 보조 0)로,
 * 다른 랩·차는 검증을 거치지 않고 표에 직접 넣는다(put — 시험 전용 도우미, 검증 우회는 여기에만).
 */

// 검증은 진짜 그대로 돌리되, 한도에 막힌 요청이 검증(서버가 다시 달리기 — CPU)까지 가는지 본다
vi.mock('./verify', async (importOriginal) => {
  const real = await importOriginal<typeof import('./verify')>();
  return { ...real, verifySubmission: vi.fn(real.verifySubmission) };
});

const { db, fill, count } = useMemoryDb();
afterEach(() => {
  vi.restoreAllMocks();
});

const LAP = fixture.lapMs;
/** 접속 주소 변환 값(ipSubject가 내는 값 자리 — 여기서는 아무 글자). */
const IP_A = 'ip-가';
const IP_B = 'ip-나';
const CELL = { trackId: fixture.trackId, surface: fixture.surface as Surface };

/** 가입처럼 닉네임 키는 nickKey로(대소문자·닮은 글자 접기). */
async function player(nickname: string): Promise<number> {
  const [row] = await db.query<{ id: number }>(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ($1, $2, 'x') RETURNING id`, [nickname, nickKey(nickname)]);
  return row!.id;
}

interface Put {
  lapMs: number;
  carId?: string;
  carClass?: CarClass;
  assists?: AssistLevel;
  sim?: number;
  trackId?: string;
  surface?: Surface;
  /** 올린 시각(몇 초 전) — 같은 랩의 순서를 정할 때. */
  secondsAgo?: number;
  /** 조작 기록 자리(아무 글자 — 어느 줄의 것을 내줬는지 가릴 때). */
  inputs?: string;
}
/** 시험 전용: 검증 없이 기록 한 줄을 넣는다. */
const put = (playerId: number, p: Put) =>
  db.query(
    `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs, submitted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $10, clock_timestamp() - make_interval(secs => $9))`,
    [playerId, p.sim ?? SIM_VERSION, p.trackId ?? CELL.trackId, p.surface ?? CELL.surface, p.carId ?? fixture.carId, p.carClass ?? 'A', p.assists ?? 0, p.lapMs, p.secondsAgo ?? 60, p.inputs ?? 'x'],
  );

/** 선수 n명(선수0…)을 0.1초 간격으로 줄 세운다(i번째 = i+1위). */
async function field(n: number, over: Partial<Put> = {}): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    ids.push(await player(`선수${i}`));
    await put(ids[i]!, { lapMs: 70000 + i * 100, ...over });
  }
  return ids;
}

async function submit(playerId: number, over: Partial<Submission> = {}) {
  const r = await submitRecord(db, playerId, fixtureSubmission(over), IP_A);
  if (!r.ok) throw new Error(`올리기 실패: ${r.reason}`);
  return r.value;
}

const stored = (playerId: number) =>
  db.query<{ lap_ms: number; car_class: string; assists: number; inputs: string; sim_version: number; submitted_at: Date }>(
    `SELECT lap_ms, car_class, assists, inputs, sim_version, submitted_at FROM records WHERE player_id = $1 AND car_id = $2`,
    [playerId, fixture.carId],
  );

describe('기록 올리기(submitRecord)', () => {
  it('첫 기록 → 서버가 다시 달린 랩·등급·조작 기록을 저장, 1위로 등장(prevRank 없음)', async () => {
    const a = await player('가');
    expect(await submit(a)).toStrictEqual({ lapMs: LAP, improved: true, rank: 1, total: 1 });
    expect(await stored(a)).toMatchObject([{ lap_ms: LAP, car_class: 'A', assists: 0, inputs: fixture.inputs, sim_version: SIM_VERSION }]);
  });

  it('조작 기록은 다시 인코딩한 표준 꼴로 저장(base64를 다른 꼴로 보내도 — 1-c에서 남에게 그대로 내려간다)', async () => {
    const a = await player('가');
    await submit(a, { inputs: ` ${fixture.inputs.replace(/=+$/, '')} ` });
    expect((await stored(a))[0]!.inputs).toBe(fixture.inputs);
  });

  it('같은 기록을 다시 → improved 거짓, 올린 시각도 그대로(같은 랩이면 먼저 올린 사람이 위)', async () => {
    const a = await player('가');
    await submit(a);
    const [before] = await stored(a);
    expect(await submit(a)).toStrictEqual({ lapMs: LAP, improved: false, rank: 1, prevRank: 1, total: 1 });
    const [after] = await stored(a);
    expect(after!.submitted_at).toEqual(before!.submitted_at);
  });

  it('이 차의 느린 기록은 바꿔 적고, 빠른 기록은 그대로 둔다', async () => {
    const a = await player('가');
    const b = await player('나');
    await put(a, { lapMs: LAP + 5000 });
    await put(b, { lapMs: LAP - 5000 });
    expect(await submit(a)).toMatchObject({ improved: true });
    expect((await stored(a))[0]!.lap_ms).toBe(LAP);
    expect(await submit(b)).toMatchObject({ improved: false });
    expect((await stored(b))[0]!.lap_ms).toBe(LAP - 5000);
  });

  it('순위 이동: 3위 → 2위(prevRank 3), 처음 온 선수는 같은 랩이면 먼저 올린 사람 뒤', async () => {
    const [a, b, c, d] = [await player('가'), await player('나'), await player('다'), await player('라')];
    await put(b, { lapMs: LAP - 1000 });
    await put(c, { lapMs: LAP + 1000 });
    await put(a, { lapMs: LAP + 3000 });
    expect(await submit(a)).toStrictEqual({ lapMs: LAP, improved: true, rank: 2, prevRank: 3, total: 3 });
    expect(await submit(d)).toStrictEqual({ lapMs: LAP, improved: true, rank: 3, total: 4 });
    const board = await getBoard(db, CELL);
    expect(board.top.map((r) => [r.rank, r.nickname])).toEqual([[1, '나'], [2, '가'], [3, '라'], [4, '다']]);
  });

  it('순위는 랭킹(등급 무관)에서 센다 — 다른 차로 낸 더 빠른 기록이 내 자리다', async () => {
    const [a, b] = [await player('가'), await player('나')];
    await put(b, { lapMs: LAP - 3000 });
    await put(a, { lapMs: LAP - 2000, carId: 'mclaren-720s', carClass: 'S' });
    expect(await submit(a)).toStrictEqual({ lapMs: LAP, improved: true, rank: 2, prevRank: 2, total: 2 });
    expect(await getBoard(db, { ...CELL, carClass: 'A' })).toMatchObject({ top: [{ nickname: '나' }, { nickname: '가', lapMs: LAP }], total: 2 });
  });

  it('검증 실패는 그대로 알리고 아무것도 적지 않는다(다른 물리 버전 → version, 결승 전에 끝남 → unfinished)', async () => {
    const a = await player('가');
    expect(await submitRecord(db, a, fixtureSubmission({ sim: SIM_VERSION + 1 }), IP_A)).toEqual({ ok: false, reason: 'version' });
    const log = decodeInputs(fromBase64(fixture.inputs));
    log.ticks -= 1000;
    log.changes = log.changes.filter((ch) => ch.tick < log.ticks);
    log.recovers = log.recovers.filter((t) => t < log.ticks);
    expect(await submitRecord(db, a, fixtureSubmission({ inputs: toBase64(encodeInputs(log)) }), IP_A)).toEqual({ ok: false, reason: 'unfinished' });
    expect(await submitRecord(db, a, { nope: true }, IP_A)).toEqual({ ok: false, reason: 'cell' });
    expect(await submitRecord(db, a, null, IP_A)).toEqual({ ok: false, reason: 'cell' });
    expect(await submitRecord(db, a, 'coast', IP_A)).toEqual({ ok: false, reason: 'cell' });
    expect(await stored(a)).toEqual([]);
  });

  it('선수당 한 시간 150번 — 151번째는 검증 전에 limited', async () => {
    const a = await player('가');
    await fill('submit', String(a), LIMITS.submit.max);
    vi.mocked(verifySubmission).mockClear();
    expect(await submitRecord(db, a, fixtureSubmission(), IP_A)).toEqual({ ok: false, reason: 'limited', retryAfterSec: LIMITS.submit.windowSec });
    expect(verifySubmission).not.toHaveBeenCalled();
    expect(await stored(a)).toEqual([]);
  });

  it('접속 주소당 한 시간 450번 — 같은 주소의 다른 선수도 같은 몫을 쓴다(계정을 여럿 만들어도 다시 달리기 CPU가 늘지 않는다)', async () => {
    const [a, b] = [await player('가'), await player('나')];
    await fill('submitIp', IP_A, LIMITS.submitIp.max - 1);
    expect((await submitRecord(db, a, fixtureSubmission(), IP_A)).ok).toBe(true); // 사백오십째
    vi.mocked(verifySubmission).mockClear();
    expect(await submitRecord(db, b, fixtureSubmission(), IP_A)).toEqual({ ok: false, reason: 'limited', retryAfterSec: LIMITS.submitIp.windowSec });
    expect(await submitRecord(db, a, fixtureSubmission(), IP_A)).toEqual({ ok: false, reason: 'limited', retryAfterSec: LIMITS.submitIp.windowSec });
    expect(verifySubmission).not.toHaveBeenCalled();
    expect((await submitRecord(db, b, fixtureSubmission(), IP_B)).ok).toBe(true); // 다른 주소는 따로
  });

  it('주소 한도를 선수 한도보다 먼저 센다 — 주소에서 막힌 요청은 선수 몫을 쓰지 않는다', async () => {
    const a = await player('가');
    await fill('submitIp', IP_A, LIMITS.submitIp.max);
    for (let i = 0; i < 3; i++) await submitRecord(db, a, fixtureSubmission(), IP_A);
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind = 'submit'`)).toBe(0);
  });

  describe('브라우저 랩과 서버 랩이 다르면 로그 한 줄(결정론 버그 신호 — 설계 2-5)', () => {
    it('다름 → 칸과 두 값', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const a = await player('가');
      await submit(a, { clientLapMs: LAP + 1 });
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]![0]);
      for (const part of [fixture.trackId, fixture.surface, fixture.carId, String(LAP), String(LAP + 1)]) expect(line).toContain(part);
    });

    it('브라우저는 끝냈는데 서버는 결승 전에 끝남 → 서버 쪽 unfinished', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const a = await player('가');
      const log = decodeInputs(fromBase64(fixture.inputs));
      log.ticks -= 1000;
      log.changes = log.changes.filter((ch) => ch.tick < log.ticks);
      log.recovers = log.recovers.filter((t) => t < log.ticks);
      await submitRecord(db, a, fixtureSubmission({ inputs: toBase64(encodeInputs(log)), clientLapMs: LAP }), IP_A);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('unfinished');
    });

    it('서버가 기록의 마지막 틱보다 먼저 결승함 → 서버 쪽 overrun(저장하지 않는다)', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const a = await player('가');
      const log = decodeInputs(fromBase64(fixture.inputs));
      log.ticks += 1000;
      expect(await submitRecord(db, a, fixtureSubmission({ inputs: toBase64(encodeInputs(log)), clientLapMs: LAP }), IP_A)).toEqual({ ok: false, reason: 'overrun' });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('overrun');
      expect(await count(`SELECT count(*)::int AS n FROM records`)).toBe(0);
    });

    it('같음 · 안 보냄 · 다른 까닭의 실패 → 조용히', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const a = await player('가');
      await submit(a, { clientLapMs: LAP });
      await submit(a);
      await submitRecord(db, a, fixtureSubmission({ sim: SIM_VERSION + 1, clientLapMs: 1 }), IP_A);
      await submitRecord(db, a, fixtureSubmission({ inputs: '!!!', clientLapMs: 1 }), IP_A);
      expect(warn).not.toHaveBeenCalled();
    });
  });
});

describe('순위표(getBoard)', () => {
  it('아무도 없음 → 빈 표', async () => {
    expect(await getBoard(db, CELL)).toStrictEqual({ top: [], total: 0 });
  });

  it('선수마다 가장 빠른 한 줄 — 차·보조 단계는 그 줄의 것, 같은 랩이면 먼저 올린 사람', async () => {
    const [a, b, c] = [await player('가'), await player('나'), await player('다')];
    await put(a, { lapMs: 70000, carId: 'mclaren-720s', carClass: 'S', assists: 2 });
    await put(a, { lapMs: 71000 });
    await put(b, { lapMs: 70500, secondsAgo: 10 });
    await put(c, { lapMs: 70500, secondsAgo: 20, carId: 'mazda-rx7', carClass: 'B', assists: 1 });
    expect(await getBoard(db, CELL)).toStrictEqual({
      top: [
        { rank: 1, nickname: '가', lapMs: 70000, carId: 'mclaren-720s', assists: 2, me: false },
        { rank: 2, nickname: '다', lapMs: 70500, carId: 'mazda-rx7', assists: 1, me: false },
        { rank: 3, nickname: '나', lapMs: 70500, carId: fixture.carId, assists: 0, me: false },
      ],
      total: 3,
    });
  });

  it('등급 탭: 그 등급의 줄만으로 다시 센다', async () => {
    const [a, b, c] = [await player('가'), await player('나'), await player('다')];
    await put(a, { lapMs: 70000, carId: 'mclaren-720s', carClass: 'S' });
    await put(a, { lapMs: 72000 });
    await put(b, { lapMs: 71000 });
    await put(c, { lapMs: 69000, carId: 'mazda-rx7', carClass: 'B' });
    const names = async (carClass?: CarClass) => (await getBoard(db, { ...CELL, carClass })).top.map((r) => `${r.rank}${r.nickname}`);
    expect(await names()).toEqual(['1다', '2가', '3나']);
    expect(await names('A')).toEqual(['1나', '2가']);
    expect(await names('S')).toEqual(['1가']);
    expect(await names('B')).toEqual(['1다']);
    expect((await getBoard(db, { ...CELL, carClass: 'A' })).total).toBe(2);
  });

  it('상위 10명 + 10위 밖인 내 줄, 전체 인원', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 12; i++) {
      ids.push(await player(`선수${i}`));
      await put(ids[i]!, { lapMs: 70000 + i * 100 });
    }
    const board = await getBoard(db, { ...CELL, playerId: ids[11] });
    expect(board.top.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(board.top.some((r) => r.me)).toBe(false);
    expect(board.me).toStrictEqual({ rank: 12, nickname: '선수11', lapMs: 71100, carId: fixture.carId, assists: 0, me: true });
    expect(board.total).toBe(12);
  });

  it('10위 안이면 내 줄은 top에 표시되고 me도 같은 줄, 로그인 안 했으면 me 없음', async () => {
    const [a, b] = [await player('가'), await player('나')];
    await put(a, { lapMs: 70000 });
    await put(b, { lapMs: 71000 });
    const mine = await getBoard(db, { ...CELL, playerId: b });
    expect(mine.top.map((r) => r.me)).toEqual([false, true]);
    expect(mine.me).toStrictEqual(mine.top[1]);
    expect('me' in (await getBoard(db, CELL))).toBe(false);
    const none = await player('다');
    expect('me' in (await getBoard(db, { ...CELL, playerId: none }))).toBe(false);
  });

  describe('내 바로 위 줄(above — 상대로 고를 수 있는 줄, 설계 3-2)', () => {
    const row = (rank: number, nickname: string, lapMs: number, me = false) => ({ rank, nickname, lapMs, carId: fixture.carId, assists: 0, me });

    it('11위 → 없음(바로 위 10위가 top 안이다)', async () => {
      const ids = await field(11);
      const board = await getBoard(db, { ...CELL, playerId: ids[10] });
      expect(board.me).toMatchObject({ rank: 11 });
      expect(board.top.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect('above' in board).toBe(false);
    });

    it('12위 → 11위 줄(me 거짓, top에 섞이지 않는다)', async () => {
      const ids = await field(12);
      const board = await getBoard(db, { ...CELL, playerId: ids[11] });
      expect(board.above).toStrictEqual(row(11, '선수10', 71000));
      expect(board.me).toStrictEqual(row(12, '선수11', 71100, true));
      expect(board.top.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });

    it('37위 → 36위 줄(그 밑 줄은 싣지 않는다)', async () => {
      const ids = await field(40);
      const board = await getBoard(db, { ...CELL, playerId: ids[36] });
      expect(board).toStrictEqual({
        top: Array.from({ length: 10 }, (_, i) => row(i + 1, `선수${i}`, 70000 + i * 100)),
        above: row(36, '선수35', 73500),
        me: row(37, '선수36', 73600, true),
        total: 40,
      });
    });

    it('로그인 안 함 · 이 코스에 내 기록 없음 → 없음', async () => {
      await field(37);
      expect('above' in (await getBoard(db, CELL))).toBe(false);
      const none = await player('기록없음');
      expect('above' in (await getBoard(db, { ...CELL, playerId: none }))).toBe(false);
    });

    it('등급 탭에서는 그 탭 순위로 — 다른 등급의 줄은 바로 위가 아니다', async () => {
      const ids = await field(12, { carClass: 'A' });
      const s = await player('에스');
      await put(s, { lapMs: 71050, carId: 'mclaren-720s', carClass: 'S' }); // 전체에서는 나(A 12번째, 71100) 바로 위
      const all = await getBoard(db, { ...CELL, playerId: ids[11] });
      expect(all.me).toMatchObject({ rank: 13 });
      expect(all.above).toMatchObject({ rank: 12, nickname: '에스' });
      const a = await getBoard(db, { ...CELL, carClass: 'A', playerId: ids[11] });
      expect(a.me).toMatchObject({ rank: 12 });
      expect(a.above).toStrictEqual(row(11, '선수10', 71000));
      const s1 = await getBoard(db, { ...CELL, carClass: 'S', playerId: ids[11] });
      expect('above' in s1 || 'me' in s1).toBe(false);
    });
  });

  it('다른 물리 버전·트랙·노면의 줄은 보이지 않는다', async () => {
    const [a, b, c, d] = [await player('가'), await player('나'), await player('다'), await player('라')];
    await put(a, { lapMs: 70000 });
    await put(b, { lapMs: 60000, sim: SIM_VERSION - 1 });
    await put(c, { lapMs: 60000, surface: 'wet' });
    await put(d, { lapMs: 60000, trackId: 'city' });
    expect(await getBoard(db, CELL)).toMatchObject({ top: [{ nickname: '가' }], total: 1 });
  });
});

describe('상대 받기(getRival — 설계 3-1)', () => {
  /** 그 탭 순위의 줄 + 조작 기록(field의 선수 i = i+1위, 조작 기록 자리는 'x'). */
  const rival = (rank: number, nickname: string, lapMs: number, over: Partial<{ carId: string; assists: AssistLevel; inputs: string }> = {}) => ({
    rank,
    nickname,
    lapMs,
    carId: fixture.carId,
    assists: 0,
    inputs: 'x',
    ...over,
  });
  const ask = (playerId: number, nickname: string, carClass?: CarClass) => getRival(db, { ...CELL, carClass, playerId, nickname });

  it('10위 안이면 내준다(순위 · 닉네임 · 차 · 보조 단계 · 랩 · 그 줄의 조작 기록), 11위는 내가 한참 아래면 빈 답', async () => {
    const ids = await field(15);
    await db.query(`UPDATE records SET inputs = 'QUJD', car_id = 'mazda-rx7', assists = 2 WHERE player_id = $1`, [ids[3]]);
    expect(await ask(ids[14]!, '선수3')).toStrictEqual(rival(4, '선수3', 70300, { carId: 'mazda-rx7', assists: 2, inputs: 'QUJD' }));
    expect(await ask(ids[14]!, '선수0')).toStrictEqual(rival(1, '선수0', 70000));
    expect(await ask(ids[14]!, '선수9')).toStrictEqual(rival(10, '선수9', 70900));
    expect(await ask(ids[14]!, '선수10')).toBeUndefined();
  });

  it('11위: 내가 12위면 내 바로 위라 내준다, 13위면 빈 답', async () => {
    const ids = await field(13);
    expect(await ask(ids[11]!, '선수10')).toStrictEqual(rival(11, '선수10', 71000));
    expect(await ask(ids[12]!, '선수10')).toBeUndefined();
    expect(await ask(ids[12]!, '선수11')).toStrictEqual(rival(12, '선수11', 71100));
  });

  it('37위면 36위만 — 그 위아래 10위 밖은 빈 답', async () => {
    const ids = await field(40);
    expect(await ask(ids[36]!, '선수35')).toStrictEqual(rival(36, '선수35', 73500));
    expect(await ask(ids[36]!, '선수34')).toBeUndefined();
    expect(await ask(ids[36]!, '선수37')).toBeUndefined();
  });

  it('이 코스에 내 기록이 없으면 10위 안만', async () => {
    await field(12);
    const none = await player('기록없음');
    expect(await ask(none, '선수9')).toStrictEqual(rival(10, '선수9', 70900));
    expect(await ask(none, '선수10')).toBeUndefined();
    expect(await ask(none, '선수11')).toBeUndefined();
  });

  it('내 줄도 내준다(순위 화면에 보이는 줄 — 해가 없다)', async () => {
    const ids = await field(15);
    expect(await ask(ids[14]!, '선수14')).toStrictEqual(rival(15, '선수14', 71400));
  });

  it('닉네임은 가입 중복 규칙(nickKey)으로 찾는다 — 대소문자 · 닮은 글자가 달라도 같은 사람, 답은 보이는 그대로', async () => {
    const k = await player('SpeedKim');
    await put(k, { lapMs: 70000 });
    const me = await player('나');
    for (const asked of ['speedkim', 'SPEEDKIM', 'Speedk1m', 'speedklm']) expect(await ask(me, asked), asked).toStrictEqual(rival(1, 'SpeedKim', 70000));
  });

  it('없는 닉네임 · 이 코스에 기록이 없는 선수 → 빈 답', async () => {
    await field(3);
    const elsewhere = await player('딴데');
    await put(elsewhere, { lapMs: 60000, surface: 'wet' });
    await put(elsewhere, { lapMs: 60000, trackId: 'city' });
    const me = await player('나');
    expect(await ask(me, '없는사람')).toBeUndefined();
    expect(await ask(me, '딴데')).toBeUndefined();
  });

  it('등급 탭이면 그 탭 순위로 — 전체 25위라 빈 답이어도 B 탭 3위면 내준다(그 탭의 차와 그 차의 조작 기록)', async () => {
    const ids = await field(24);
    const t = await player('비등급');
    await put(t, { lapMs: 72450, inputs: 'A-차' }); // 전체 25위(이 선수의 가장 빠른 줄)
    await put(t, { lapMs: 76000, carId: 'mazda-rx7', carClass: 'B', assists: 1, inputs: 'B-차' });
    for (const [i, lapMs] of [75000, 75500].entries()) {
      const b = await player(`비${i}`);
      await put(b, { lapMs, carId: 'mazda-rx7', carClass: 'B' });
    }
    expect(await ask(ids[0]!, '비등급')).toBeUndefined();
    expect(await ask(ids[0]!, '비등급', 'B')).toStrictEqual(rival(3, '비등급', 76000, { carId: 'mazda-rx7', assists: 1, inputs: 'B-차' }));
    expect(await ask(ids[0]!, '비등급', 'S')).toBeUndefined();
  });

  it('옛 물리 버전 줄은 보이지 않는다 — 지금 버전 줄이 있으면 그 줄과 그 조작 기록', async () => {
    const me = await player('나');
    const old = await player('옛날');
    await put(old, { lapMs: 60000, sim: SIM_VERSION - 1, inputs: '옛' });
    expect(await ask(me, '옛날')).toBeUndefined();
    await put(old, { lapMs: 75000, inputs: '지금' });
    expect(await ask(me, '옛날')).toStrictEqual(rival(1, '옛날', 75000, { inputs: '지금' }));
  });

  it('조작 기록은 지금 코스 · 지금 물리 버전의 그 차 줄 하나만 붙인다 — 같은 차로 다른 트랙 · 노면 · 옛 버전에 줄이 있어도', async () => {
    const t = await player('여기저기');
    await put(t, { lapMs: 70000, inputs: '여기' });
    await put(t, { lapMs: 60000, trackId: 'city', inputs: '도심' });
    await put(t, { lapMs: 60000, surface: 'wet', inputs: '젖음' });
    await put(t, { lapMs: 60000, sim: SIM_VERSION - 1, inputs: '옛' });
    const me = await player('나');
    // 조인 조건이 빠지면 줄이 둘 이상 나온다 — 첫 줄만 쓰므로 답이 우연히 맞을 수 있어 받은 줄 수도 본다
    const rows: number[] = [];
    const watched: Db = {
      query: async <T,>(text: string, params?: readonly unknown[]) => {
        const r = await db.query<T>(text, params);
        rows.push(r.length);
        return r;
      },
    };
    expect(await getRival(watched, { ...CELL, playerId: me, nickname: '여기저기' })).toStrictEqual(rival(1, '여기저기', 70000, { inputs: '여기' }));
    expect(rows).toEqual([1]);
  });

  it('같은 랩이면 순위표 순서대로(먼저 올린 사람이 위) — 10위 · 11위가 같은 랩이어도 10위만', async () => {
    await field(9);
    const [early, late] = [await player('먼저'), await player('나중')];
    await put(late, { lapMs: 71000, secondsAgo: 10 });
    await put(early, { lapMs: 71000, secondsAgo: 20 });
    const me = await player('나');
    expect(await ask(me, '먼저')).toStrictEqual(rival(10, '먼저', 71000));
    expect(await ask(me, '나중')).toBeUndefined();
  });
});

describe('보이는 줄 = 받을 수 있는 줄(getBoard · getRival이 같은 SHOWN — 설계 3-1)', () => {
  /**
   * 그 선수 자리에서 랭킹 답의 닉네임(top ∪ above ∪ me)과 상대로 받을 수 있는 닉네임(모든 선수의 이름을 하나씩 물어 본다)이 같은 집합인가.
   * 두 질의가 따로 고르면(예: 바로 위 규칙이 한쪽에만) 보이는데 못 받거나, 보이지 않는 줄을 받는다.
   */
  async function sameRows(names: readonly string[], playerId: number, label: string, carClass?: CarClass): Promise<void> {
    const board = await getBoard(db, { ...CELL, carClass, playerId });
    const shown = [...board.top, board.above, board.me].flatMap((r) => (r ? [r.nickname] : []));
    const given: string[] = [];
    for (const nickname of names) if (await getRival(db, { ...CELL, carClass, playerId, nickname })) given.push(nickname);
    expect(new Set(given), label).toEqual(new Set(shown));
  }
  const names = (n: number, extra: readonly string[] = []) => [...Array.from({ length: n }, (_, i) => `선수${i}`), ...extra];
  /** 묻는 자리(순위 = i+1) — 1위 · 10위 안 · 10위 · 11위 · 12위 · 13위 · 맨 아래. */
  const SEATS = [0, 4, 9, 10, 11, 12, 14];

  it('선수 15명 — 1위 · 10위 안 · 11위 · 12위 · 13위 이상 · 기록 없음', async () => {
    const ids = await field(15);
    const none = await player('기록없음');
    for (const i of SEATS) await sameRows(names(15, ['기록없음']), ids[i]!, `${i + 1}위`);
    await sameRows(names(15, ['기록없음']), none, '기록 없음');
  });

  it('등급 탭 — 그 탭 순위의 자리마다(다른 등급의 더 빠른 줄이 전체 순위를 밀어도)', async () => {
    const ids = await field(15);
    const fast = ['에스0', '에스1', '에스2'];
    for (const [i, nickname] of fast.entries()) await put(await player(nickname), { lapMs: 69000 + i * 100, carId: 'mclaren-720s', carClass: 'S' });
    const none = await player('기록없음');
    const all = names(15, [...fast, '기록없음']);
    for (const i of SEATS) {
      await sameRows(all, ids[i]!, `A 탭 ${i + 1}위`, 'A');
      await sameRows(all, ids[i]!, `S 탭(내 줄 없음) · A ${i + 1}위`, 'S');
      await sameRows(all, ids[i]!, `전체 ${i + 4}위`);
    }
    await sameRows(all, none, '기록 없음 · A 탭', 'A');
  });

  it('내 줄과 바로 위 줄의 랩이 같으면 먼저 올린 사람이 위 — 그 줄은 받고, 같은 랩의 바로 아래 줄은 받지 않는다', async () => {
    const ids = await field(13);
    // 선수12(나중에 올림)를 선수11과 같은 랩으로: 선수11 12위 · 선수12 13위
    await db.query(`UPDATE records SET lap_ms = 71100 WHERE player_id = $1`, [ids[12]]);
    const board = await getBoard(db, { ...CELL, playerId: ids[12] });
    expect(board.above).toMatchObject({ rank: 12, nickname: '선수11', lapMs: 71100 });
    expect(board.me).toMatchObject({ rank: 13, nickname: '선수12', lapMs: 71100 });
    await sameRows(names(13), ids[12]!, '같은 랩 · 나중에 올린 나(13위)');
    await sameRows(names(13), ids[11]!, '같은 랩 · 먼저 올린 나(12위)');
  });
});

describe('상대 받기 한도(readRival — 설계 3-3)', () => {
  const Q = { ...CELL, nickname: '가' };

  it('답: 고를 수 있으면 rival, 범위 밖 · 없음이면 빈 답', async () => {
    const a = await player('가');
    await put(a, { lapMs: 70000, inputs: 'QUJD' });
    const b = await player('나');
    expect(await readRival(db, b, IP_A, Q)).toStrictEqual({
      ok: true,
      value: { rival: { rank: 1, nickname: '가', lapMs: 70000, carId: fixture.carId, assists: 0, inputs: 'QUJD' } },
    });
    expect(await readRival(db, b, IP_A, { ...Q, nickname: '없음' })).toStrictEqual({ ok: true, value: {} });
  });

  it('선수당 한 시간 60번 — 61번째는 limited', async () => {
    const a = await player('가');
    await fill('rival', String(a), LIMITS.rival.max - 1);
    expect(await readRival(db, a, IP_A, Q)).toMatchObject({ ok: true }); // 예순째
    expect(await readRival(db, a, IP_B, Q)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.rival.windowSec });
  });

  it('접속 주소당 한 시간 600번 — 같은 주소의 다른 선수도 같은 몫을 쓴다(다른 주소는 따로)', async () => {
    const [a, b] = [await player('가'), await player('나')];
    await fill('inputsIp', IP_A, LIMITS.inputsIp.max - 1);
    expect(await readRival(db, a, IP_A, Q)).toMatchObject({ ok: true });
    expect(await readRival(db, b, IP_A, Q)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.inputsIp.windowSec });
    expect(await readRival(db, b, IP_B, Q)).toMatchObject({ ok: true });
  });

  it('주소 몫은 코스 최고 받기와 하나다(조작 기록을 내주는 두 길 — 한 주소가 두 몫을 따로 쓰지 못하게) · 선수 몫은 따로다', async () => {
    const [a, b] = [await player('가'), await player('나')];
    const COURSE = { trackId: CELL.trackId, surface: CELL.surface };
    // 코스 최고 받기가 주소 몫의 마지막 한 번을 쓰면 상대 받기도 막힌다
    await fill('inputsIp', IP_A, LIMITS.inputsIp.max - 1);
    expect(await readCourseBest(db, a, IP_A, COURSE)).toMatchObject({ ok: true });
    expect(await readRival(db, b, IP_A, Q)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.inputsIp.windowSec });
    // 거꾸로도
    await fill('inputsIp', IP_B, LIMITS.inputsIp.max - 1);
    expect(await readRival(db, a, IP_B, Q)).toMatchObject({ ok: true });
    expect(await readCourseBest(db, b, IP_B, COURSE)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.inputsIp.windowSec });
    // 선수 몫은 따로: 코스 최고 받기 몫을 다 써도 상대는 받는다
    await fill('myInputs', String(b), LIMITS.myInputs.max);
    expect(await readRival(db, b, 'ip-다', Q)).toMatchObject({ ok: true });
  });

  it('주소 → 선수 순으로 센다(주소에서 막힌 요청은 선수 몫을 쓰지 않는다)', async () => {
    const a = await player('가');
    await fill('inputsIp', IP_A, LIMITS.inputsIp.max);
    for (let i = 0; i < 3; i++) expect(await readRival(db, a, IP_A, Q)).toMatchObject({ ok: false, error: 'limited' });
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind = 'rival'`)).toBe(0);
  });
});
