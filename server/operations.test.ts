import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkNick, nickKey } from '../src/online/nickname';
import { SURFACES } from '../src/data/challenge';
import { TRACKS, isChallengeTrack } from '../src/data/tracks';
import { login, me, signup } from './accounts';
import { useMemoryDb } from './testKit';

/**
 * 운영 절차(docs/operations.md)에 적힌 SQL을 그대로 꺼내 시험 DB에서 돌린다: 급할 때 붙여 넣는 글이라, 표가 바뀌어 낡으면 여기서 걸려야 한다.
 */
const doc = readFileSync('docs/operations.md', 'utf8');
/** 제목 아래의 첫 SQL. */
const sql = (title: string): string => {
  const found = new RegExp(`^##+ ${title}\\n[\\s\\S]*?\`\`\`sql\\n([\\s\\S]*?)\`\`\``, 'm').exec(doc);
  if (!found) throw new Error(`docs/operations.md에 「${title}」의 SQL이 없다`);
  return found[1]!.trim();
};
/** 문서의 빈자리를 채운다. */
const fill = (text: string, name: string, next = ''): string => text.replaceAll('<새 닉네임>', next).replaceAll('<닉네임>', name);

const { db, count } = useMemoryDb();
const PW = '비밀번호-12345';
const SALT = 'test-salt-0123456789';

/** 기록 둘(해안 마름 · 도심 젖음)과 레이스 판 하나를 가진 선수. 로그인 열쇠를 돌려준다. */
async function player(name: string): Promise<{ id: number; token: string }> {
  const r = await signup(db, name, PW, `ip-${name}`, `device-${name}`);
  if (!r.ok) throw new Error(r.error);
  const id = r.value.playerId;
  for (const [track, surface] of [['coast', 'dry'], ['city', 'wet']])
    await db.query(`INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs) VALUES ($1, 5, $2, $3, 'mazda-rx7', 'B', 0, 61000, 'x')`, [id, track, surface]);
  await db.query(
    `INSERT INTO race_results (id, player_id, track_id, car_id, time_of_day, weather, best_lap_ms, won, distance_km) VALUES (gen_random_uuid(), $1, 'coast', 'mazda-rx7', 'day', 'clear', 63000, true, 10)`,
    [id],
  );
  return { id, token: r.value.token };
}
const records = (id: number): Promise<number> => count(`SELECT count(*)::int AS n FROM records WHERE player_id = $1`, [id]);

describe('운영 절차의 SQL', () => {
  it('찾기: 가입한 날과 기록 수가 나온다', async () => {
    await player('나쁜이름');
    const rows = await db.query(fill(sql('누구인지 찾기'), '나쁜이름'));
    expect(rows).toEqual([{ id: 1, nickname: '나쁜이름', created_at: expect.anything(), records: 2, races: 1 }]);
    expect(await db.query(fill(sql('누구인지 찾기'), '없는이름'))).toEqual([]);
  });

  it('기록 지우기: 그 사람의 그 코스만', async () => {
    const [bad, good] = [await player('나쁜이름'), await player('착한이름')];
    await db.query(fill(sql('기록 지우기'), '나쁜이름'));
    expect(await db.query(`SELECT track_id, surface FROM records WHERE player_id = $1`, [bad.id])).toEqual([{ track_id: 'city', surface: 'wet' }]);
    // 「마지막 두 조건을 뺀다」고 적은 대로 빼면 그 사람의 모든 코스
    await db.query(fill(sql('기록 지우기'), '나쁜이름').replace(/\n\s*AND r\.track_id[^;]*/, ''));
    expect(await records(bad.id)).toBe(0);
    expect(await records(good.id)).toBe(2);
  });

  it('기록 지우기에 적은 서킷과 노면의 이름은 게임이 쓰는 것 모두다', () => {
    const part = /^## 기록 지우기\n([\s\S]*?)(?=^## )/m.exec(doc)![1]!;
    for (const id of [...TRACKS.filter(isChallengeTrack).map((t) => t.id), ...SURFACES]) expect(part).toContain(`\`${id}\``);
  });

  it('닉네임 바꾸기: 게임과 같은 중복 검사 키가 되어 새 이름으로 로그인하고, 옛 이름은 다른 사람이 쓸 수 있다', async () => {
    const { id, token } = await player('나쁜이름');
    for (const next of ['Lucky_100', '바뀐이름7']) {
      await db.query(fill(sql('닉네임 바꾸기'), (await me(db, token))!.nickname, next));
      expect(await db.query(`SELECT nickname, nickname_key FROM players WHERE id = $1`, [id])).toEqual([{ nickname: next, nickname_key: nickKey(next) }]);
    }
    expect(await login(db, '바뀐이름7', PW, 'ip', SALT)).toMatchObject({ ok: true, value: { playerId: id } });
    expect(await login(db, '나쁜이름', PW, 'ip', SALT)).toMatchObject({ ok: false, error: 'auth' });
    expect(await records(id)).toBe(2);
    expect((await signup(db, '나쁜이름', PW, 'ip', 'device')).ok).toBe(true);
  });

  it('닉네임 바꾸기: 새 이름을 이미 누가 쓰면 오류가 나고 아무것도 바뀌지 않는다', async () => {
    const { id } = await player('나쁜이름');
    await player('착한이름');
    await expect(db.query(fill(sql('닉네임 바꾸기'), '나쁜이름', '착한이름'))).rejects.toThrow();
    expect(await db.query(`SELECT nickname FROM players WHERE id = $1`, [id])).toEqual([{ nickname: '나쁜이름' }]);
  });

  it('모든 기기 로그아웃: 그 사람의 열쇠만 모두 지워지고, 비밀번호로 다시 들어올 수 있다', async () => {
    const [bad, good] = [await player('나쁜이름'), await player('착한이름')];
    await login(db, '나쁜이름', PW, 'ip', SALT);
    await db.query(fill(sql('모든 기기 로그아웃'), '나쁜이름'));
    expect([await me(db, bad.token), await count(`SELECT count(*)::int AS n FROM sessions WHERE player_id = $1`, [bad.id])]).toEqual([undefined, 0]);
    expect(await me(db, good.token)).toMatchObject({ nickname: '착한이름' });
    expect((await login(db, '나쁜이름', PW, 'ip', SALT)).ok).toBe(true);
  });

  it('계정 지우기: 기록 · 레이스 판 · 로그인까지 모두, 그 사람 것만', async () => {
    const [bad, good] = [await player('나쁜이름'), await player('착한이름')];
    await db.query(fill(sql('계정 지우기'), '나쁜이름'));
    for (const table of ['records', 'race_results', 'sessions']) {
      expect(await count(`SELECT count(*)::int AS n FROM ${table} WHERE player_id = $1`, [bad.id]), table).toBe(0);
      expect(await count(`SELECT count(*)::int AS n FROM ${table} WHERE player_id = $1`, [good.id]), table).toBeGreaterThan(0);
    }
    expect(await db.query(`SELECT nickname FROM players`)).toEqual([{ nickname: '착한이름' }]);
  });

  it('빈자리를 채우지 않고 그대로 붙여 넣어도 아무도 건드리지 않는다(빈자리는 닉네임이 될 수 없는 글자다)', async () => {
    for (const blank of ['<닉네임>', '<새 닉네임>']) expect(checkNick(blank)).toBe('chars');
    expect(doc.match(/nickname = '[^']*'/g)!.every((m) => /'<(새 )?닉네임>'/.test(m))).toBe(true);
    const { id } = await player('착한이름');
    for (const title of ['기록 지우기', '닉네임 바꾸기', '모든 기기 로그아웃', '계정 지우기']) await db.query(sql(title));
    expect(await records(id)).toBe(2);
    expect(await db.query(`SELECT nickname FROM players`)).toEqual([{ nickname: '착한이름' }]);
  });

  it('공개 저장소다: 비밀값이나 접속 문자열의 꼴이 없다', () => {
    expect(doc).not.toMatch(/postgres(ql)?:\/\/|npg_|vcp_|[A-Za-z0-9+/]{40,}/);
  });
});
