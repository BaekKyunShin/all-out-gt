import { deploymentDeps } from '../server/http/env';
import { handle } from '../server/http/handlers';

/** Vercel 함수: GET /api/room?code= — 방 찾기 · POST /api/room — 방 입장권 받기. 처리는 server/http/handlers.ts(개발·미리보기 서버와 같은 처리기). */
export default { fetch: (req: Request) => handle('room', req, deploymentDeps()) };
