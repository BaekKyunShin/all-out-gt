import { deploymentDeps } from '../server/http/env';
import { handle } from '../server/http/handlers';

/**
 * Vercel 함수: GET /api/board?track=&surface=&class= — 코스 랭킹(class가 없으면 등급 무관), `&rival=<닉네임>`이면 그 탭에서 고른 상대의 줄 + 조작 기록.
 * 처리는 server/http/handlers.ts(개발·미리보기 서버와 같은 처리기).
 */
export default { fetch: (req: Request) => handle('board', req, deploymentDeps()) };
