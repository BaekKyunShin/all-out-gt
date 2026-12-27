import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';

/**
 * 파이어폭스(157까지)는 macOS 27에서 실행 파일로 바로 띄우면 ~/Library/Application Support/Firefox를 읽지 못해
 * 「Could not find profile folder.」로 바로 끝난다(Mozilla 버그 2078511 — 158에서 고침). 맥에서만 앱 데이터 폴더를 고정된 임시 폴더로
 * 돌려 비켜 간다(geckodriver가 고친 방법과 같다 — 사용자의 실제 파이어폭스 데이터와도 떨어진다).
 * Playwright 파이어폭스가 158 이상이면 지운다(Mozilla 2078511).
 */
const firefoxData = join(tmpdir(), 'all-out-gt-firefox');
const firefox =
  process.platform === 'darwin'
    ? playwright({ launchOptions: { env: { ...process.env, MOZ_APP_DATA: join(firefoxData, 'app'), MOZ_LOCAL_APP_DATA: join(firefoxData, 'local') } } })
    : playwright();

/** 브라우저 시험 전에 미리 묶어 둘 것. fflate(src/render/core/packed.ts)와 lil-gui(튜닝 패널)는 게임이 필요할 때만 부르므로 적어 두지 않으면, 캐시가 빈 첫 실행에서 뒤늦게 묶느라 시험이 다시 열리며 깨진다. */
const PREBUNDLED = ['three', 'postprocessing', 'three/addons/libs/fflate.module.js', 'lil-gui'];

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          // server/: 온라인 기록판 서버 규칙(검증·계정·순위) — Node에서 돈다. site/: 랜딩 사이트.
          include: ['src/**/*.test.ts', 'site/**/*.test.ts', 'server/**/*.test.ts'],
          exclude: ['**/*.browser.test.ts', '**/*.slow.test.ts'],
        },
      },
      {
        extends: true,
        optimizeDeps: { include: PREBUNDLED },
        test: {
          name: 'browser',
          include: ['src/**/*.browser.test.ts'],
          // 파일을 동시에 돌리면 GPU(WebGL) 시험들이 한 GPU를 나눠 써서 매번 다른 시험이 15초 시간 초과가 난다
          // (main에서도 3개, 바다·해안 시험이 늘자 7개). 순서대로 돌리면 전부 통과하고 시간 차이도 크지 않다.
          fileParallelism: false,
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            // 정하지 않으면 휴대폰 크기(414×896)다: 화면은 960×640보다 작은 창에서 통째로 줄어드니(tokens.css --px) 게임이 도는 PC 창에서 잰다.
            viewport: { width: 1280, height: 720 },
            instances: [{ browser: 'chromium' }],
          },
        },
      },
      {
        extends: true,
        test: {
          name: 'slow',
          environment: 'node',
          include: ['src/**/*.slow.test.ts'],
          exclude: ['src/**/*.browser.slow.test.ts'],
          testTimeout: 600_000,
        },
      },
      {
        // 엔진 간 결정론(src/sim/*.engines.test.ts): 같은 시험을 크로미움(크롬·엣지의 V8)·WebKit(사파리)·파이어폭스에서 돌려
        // Node(unit 프로젝트도 이 파일을 돈다)가 만든 기준 파일과 비트까지 견준다. 엣지는 크롬과 같은 엔진이라 따로 두지 않는다.
        extends: true,
        test: {
          name: 'engines',
          include: ['src/**/*.engines.test.ts'],
          testTimeout: 120_000,
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: 'chromium' }, { browser: 'webkit' }, { browser: 'firefox', provider: firefox }],
          },
        },
      },
      {
        // 게임 전체를 짓는 무거운 브라우저 시험(트랙 바꾸기 등). 시험 파일들이 한 탭의 메인 스레드를 나눠 써서
        // 다른 브라우저 시험과 같이 돌면 그쪽이 시간 초과가 나므로 test:slow에서 따로 돌린다.
        extends: true,
        optimizeDeps: { include: PREBUNDLED },
        test: {
          name: 'browser-slow',
          include: ['src/**/*.browser.slow.test.ts'],
          testTimeout: 600_000,
          // 파일마다 게임 전체를 짓는다. 열셋이 한꺼번에 돌면 서로 느려져 멀쩡한 시험이 시간 초과로 깨진다
          fileParallelism: false,
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
