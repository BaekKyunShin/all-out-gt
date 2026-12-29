import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { devApi } from './server/devApi.ts';
import { assetPrints } from './site/assetPrints';
import { COLLECTED, licenseSheet } from './site/licenses';
import { landingSite } from './site/plugin';

/**
 * 라이선스를 확인하지 못한 개발 확인용 모델(public/dev-assets, gitignore)은 배포 빌드에 싣지 않는다.
 * Vite는 public 폴더를 통째로 복사하므로 빌드가 끝난 뒤 결과물에서 지운다. dev 서버(`?devmodel`)에서는 그대로 쓴다.
 */
function dropDevAssets(): Plugin {
  let outDir = '';
  return {
    name: 'drop-dev-assets',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      await rm(resolve(outDir, 'dev-assets'), { recursive: true, force: true });
    },
  };
}

// 배포 주소: `/` = 랜딩(site/index.html), `/play/` = 게임(index.html). 개발 서버는 `/` = 게임, `/site/` = 랜딩(site/plugin.ts).
// 포트를 고정해야 브라우저 저장소(localStorage)의 출처가 바뀌지 않는다.
export default defineConfig({
  // assetPrints는 landingSite 앞에: HTML에 지문을 붙인 뒤에 두 장의 자리를 바꾼다.
  // devApi: 개발·미리보기 서버의 /api(배포는 Vercel 함수 — server/devApi.ts)
  plugins: [dropDevAssets(), assetPrints(), landingSite(), licenseSheet(), devApi()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
    license: { fileName: COLLECTED }, // 묶음에 든 패키지의 라이선스를 모은다(site/licenses.ts가 한 장으로 만든다)
    rolldownOptions: { input: { game: resolve(import.meta.dirname, 'index.html'), site: resolve(import.meta.dirname, 'site/index.html') } },
  },
  // 의존성 사전 묶음 캐시를 프로젝트 안에 둔다(node_modules를 공유하는 다른 작업 공간과 섞이지 않게).
  cacheDir: '.vite-cache',
  // three 부가 모듈을 처음부터 한꺼번에 묶어 three가 두 벌 실리지 않게 한다.
  optimizeDeps: {
    include: [
      'three',
      'postprocessing',
      'n8ao',
      'three/addons/loaders/GLTFLoader.js',
      'three/addons/libs/fflate.module.js',
      'three/addons/libs/meshopt_decoder.module.js',
      'three/addons/utils/BufferGeometryUtils.js',
      'three/addons/controls/OrbitControls.js',
      'three/addons/environments/RoomEnvironment.js',
    ],
  },
});
