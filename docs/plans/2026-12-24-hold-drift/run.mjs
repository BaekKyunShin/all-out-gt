// 드리프트 측정: node docs/plans/2026-12-24-hold-drift/run.mjs <측정 파일> <소스 루트(기본 = 이 워크트리)> [인자…]
// 측정 파일의 main(인자)을 소스 루트의 src로 돌린다. 바꾸기 전 = main 체크아웃, 바꾼 뒤 = 워크트리를 소스 루트로 넘기면 같은 조건으로 견줄 수 있다.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const [file, root = resolve(here, '../../..'), ...args] = process.argv.slice(2);
const cacheDir = mkdtempSync(join(tmpdir(), 'hold-drift-'));
const server = await createServer({
  root: resolve(root),
  configFile: false,
  cacheDir,
  server: { middlewareMode: true, watch: null, fs: { strict: false }, hmr: false, ws: false },
  appType: 'custom',
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  await (await server.ssrLoadModule(`/@fs${resolve(here, file)}`)).main(args);
} finally {
  await server.close();
  rmSync(cacheDir, { recursive: true });
}
