import { deploymentDeps } from '../server/http/env';
import { handle } from '../server/http/handlers';

/** Vercel 함수: POST /api/logout — 로그아웃. 처리는 server/http/handlers.ts(개발·미리보기 서버와 같은 처리기). */
export default { fetch: (req: Request) => handle('logout', req, deploymentDeps()) };
