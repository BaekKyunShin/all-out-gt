/**
 * DB 표(설계 3-4). 여기 한 곳에만 둔다: 개발·시험 PGlite(memory.ts)가 열 때마다 적용하고, 배포 Neon에는 배포 전에 한 번 적용한다.
 * `.sql` 파일을 `?raw`로 가져오면 Vercel 함수 번들에서 읽히지 않아 TS 문자열로 둔다. 다시 적용해도 되게 모두 `IF NOT EXISTS`.
 * - players: nickname은 보이는 그대로(NFC), nickname_key는 중복 검사 키(src/online/nickname.ts의 nickKey, 고유).
 * - sessions: 로그인 열쇠의 SHA-256 값만(원래 열쇠는 브라우저 쿠키에만).
 * - records: 선수·물리 버전·트랙·노면·차마다 최고 한 줄. lap_ms는 서버가 다시 달린 랩 그대로(배정밀도), inputs는 조작 기록(base64).
 *   submitted_at은 같은 랩의 순서를 가르므로 문장 시작 시각(now)이 아니라 실제 시각(clock_timestamp).
 *   노면·등급·보조 단계·랩은 받을 수 있는 값만(CHECK — 검증을 거친 값만 들어오지만 표에서도 한 번 더 막는다).
 *   순위 인덱스는 칸 → 선수 → 랩 → 올린 시각: 순위 문장이 칸 안에서 선수마다 가장 빠른(같으면 먼저 올린) 한 줄을 고르는 순서다.
 * - race_results: 레이스 판마다 한 줄. id는 브라우저가 지은 판 번호(UUID — 같은 판을 다시 보내도 한 줄), best_lap_ms NULL = 완주 못 함,
 *   finished_at은 서버 시각(브라우저 시각은 믿지 않는다). 트랙별 최고·통산은 따로 합계 표 없이 이 표에서 센다.
 *   CHECK 값은 몸통 검사(src/online/raceResult.ts)와 같다 — schema.test.ts가 묶는다(이 파일은 값 import 없이 둔다: apply-schema.mjs가 Node로 바로 읽는다).
 * - rooms: 친구 방 코드(숫자 여섯 자리 — 앞의 0을 살린 글자)와 만든 사람. created_at은 만든 사람이 마지막으로 연 시각이다(다시 들어오면 고친다).
 *   방 자체는 방 서버에 있다. 줄은 지우지 않고 48시간이 지나면 같은 코드를 다시 쓴다(server/rooms.ts) — 많아야 백만 줄.
 * - limits: 횟수 제한 기록(종류 · 대상의 변환 값 · 시각) — 한 시간 지난 줄은 server/limits.ts가 요청마다 지운다(시각 인덱스로 — 표 전체를 훑지 않게).
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS players (
  id SERIAL PRIMARY KEY,
  nickname TEXT NOT NULL,
  nickname_key TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_player ON sessions(player_id);
CREATE TABLE IF NOT EXISTS records (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  sim_version INT NOT NULL,
  track_id TEXT NOT NULL,
  surface TEXT NOT NULL CHECK (surface IN ('dry', 'wet', 'snow')),
  car_id TEXT NOT NULL,
  car_class TEXT NOT NULL CHECK (car_class IN ('B', 'A', 'S')),
  assists SMALLINT NOT NULL CHECK (assists IN (0, 1, 2)),
  lap_ms DOUBLE PRECISION NOT NULL CHECK (lap_ms > 0),
  inputs TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (player_id, sim_version, track_id, surface, car_id)
);
CREATE INDEX IF NOT EXISTS records_board ON records(sim_version, track_id, surface, player_id, lap_ms, submitted_at);
CREATE TABLE IF NOT EXISTS race_results (
  id UUID PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL,
  car_id TEXT NOT NULL,
  time_of_day TEXT NOT NULL CHECK (time_of_day IN ('day', 'sunset', 'night')),
  weather TEXT NOT NULL CHECK (weather IN ('clear', 'rain', 'fog', 'snow')),
  best_lap_ms DOUBLE PRECISION CHECK (best_lap_ms IS NULL OR (best_lap_ms > 0 AND best_lap_ms <= 600000)),
  won BOOLEAN NOT NULL,
  distance_km DOUBLE PRECISION NOT NULL CHECK (distance_km >= 0 AND distance_km <= 500),
  finished_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS race_results_player ON race_results(player_id, track_id);
CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY CHECK (code ~ '^[0-9]{6}$'),
  host_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS limits (
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS limits_lookup ON limits(kind, subject, at);
CREATE INDEX IF NOT EXISTS limits_at ON limits(at);
`;
