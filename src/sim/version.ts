/**
 * 물리 버전: 차량 물리·충돌·진행 판정, 또는 주행에 닿는 데이터(차 스펙·노면 접지·보조 묶음·트랙 모양·시작 자리)를 바꾸면 하나 올린다.
 * 기록 도전 기록에 같이 저장한다 — 반투명한 차는 움직임으로 재생하므로 버전이 달라도 보이고,
 * 화면에는 「업데이트 전 기록」만 작게 쓴다. 온라인 기록판(1-b)은 같은 버전의 조작 기록만 검증한다.
 * 알림은 기준 파일이 한다 — 모두 만든 때의 이 값을 적어 두고, 물리가 바뀌었는데 이 값이 그대로면 실패하며 다시 만들기도 거절한다:
 * 물리 입력 지문(`src/sim/simFingerprint.test.ts` — 데이터), 기록 도전 기준값(`src/sim/race/soloGolden.test.ts` — 저장된 조작을 다시 돌린 끝 상태, 코드),
 * 키보드 한 바퀴 조작 고정본(`src/sim/race/lapFixture.slow.test.ts` — 온라인 기록판 시험이 쓰는 진짜 한 바퀴),
 * 엔진 간 결정론 기준(`src/sim/determinism.engines.test.ts` — Node가 만들고 크로미움·WebKit·파이어폭스가 견준다).
 * 올린 뒤 기준 파일을 모두 다시 만든다(`src/sim/versionGuard.ts`의 REGEN_BASELINES — 실패 문장에도 나온다):
 * `UPDATE_SIM_FINGERPRINT=1 UPDATE_SOLO_GOLDEN=1 npx vitest run --project unit src/sim/simFingerprint.test.ts src/sim/race/soloGolden.test.ts`
 * → `UPDATE_LAP_FIXTURE=1 npx vitest run --project slow src/sim/race/lapFixture.slow.test.ts`
 * → `UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/sim/determinism.engines.test.ts`
 * 트랙을 하나 더하는 것은 올리지 않는다 — 이미 있는 기록의 물리는 그대로다(versionGuard의 diffParts가 추가로 따로 세고 REGEN_ADDED_TRACK을 알려 준다).
 * (`src/data/handling.slow.test.ts`가 깨져도 물리가 바뀐 것이다.)
 * 배포한 적이 없는 버전: 3 · 5(벽 규칙과 S 등급) · 6(A · B 등급의 선회 · 제동). 7은 핸들링을 공개돼 있던 값 위로 되돌리고 720S · 타이칸 · GT-R · R8을 제동 · 가속 · 최고 속도로 맞춘 것.
 */
export const SIM_VERSION = 7;
