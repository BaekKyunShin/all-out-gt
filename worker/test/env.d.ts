import type { Env as WorkerEnv } from '../src/env';
import type * as Main from '../src/index';

declare global {
  namespace Cloudflare {
    interface GlobalProps { mainModule: typeof Main }
    interface Env extends WorkerEnv {}
  }
  /** 브라우저에만 있는 칸(딸려 온 src/online/api.ts가 쓴다). */
  interface RequestInit { credentials?: string }
}
