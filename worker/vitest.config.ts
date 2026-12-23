import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/** 배포와 같은 런타임(workerd) 안에서 돈다. .dev.vars가 있어도 여기 값이 이긴다. */
export default defineConfig({
  plugins: [cloudflareTest({
    wrangler: { configPath: './wrangler.jsonc' },
    miniflare: { bindings: { ROOM_SECRET: 'test-only-room-secret-0123456789abcdef', ALLOWED_ORIGINS: 'https://game.example,http://localhost:5173' } },
  })],
  test: { include: ['test/**/*.test.ts'] },
});
