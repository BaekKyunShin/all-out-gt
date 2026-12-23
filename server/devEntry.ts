/**
 * 개발·미리보기 서버(server/devApi.ts)가 Vite runnerImport 한 번으로 불러오는 진입점 — 처리기 · PGlite · 친구 방을 한 실행기에서 같이 불러온다.
 * runnerImport는 불러온 뒤 실행기를 닫는다: 여기서 닿는 서버 코드가 나중에 동적 import()를 부르면 'Vite module runner has been closed'로
 * 실패한다(2026-12-12 확인) — server/boundary.test.ts가 막는다. 배포 함수(api/)는 이 파일을 가져오지 않는다(PGlite · ws).
 */
export { memoryDb } from './db/memory';
export { openDevRooms } from './devRoom';
export { handle, MAX_BODY } from './http/handlers';
