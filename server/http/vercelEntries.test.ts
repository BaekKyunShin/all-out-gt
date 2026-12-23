import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Route } from './handlers';

/**
 * Vercel 함수 진입점(api/<경로>.ts): 파일 이름이 곧 주소(/api/<경로>)다. 각 파일은 같은 이름의 경로로 처리기를 부르고
 * 배포 준비물(env.ts)을 넘기기만 한다. api/ 안의 .ts 파일은 모두 함수가 되므로 경로 말고 다른 파일을 두지 않는다.
 */

const handle = vi.hoisted(() => vi.fn(async (route: string) => new Response(route)));
const deps = vi.hoisted(() => ({ deploymentDeps: vi.fn(() => undefined as unknown) }));
vi.mock('./handlers', () => ({ handle }));
vi.mock('./env', () => deps);

const ROUTES: readonly Route[] = ['signup', 'login', 'logout', 'me', 'nickname', 'records', 'race', 'board', 'room'];
const API = resolve(dirname(fileURLToPath(import.meta.url)), '../../api');

afterEach(() => {
  handle.mockClear();
  deps.deploymentDeps.mockReset();
});

describe('Vercel 함수 진입점', () => {
  it('api/에는 경로마다 파일 하나만 있다', () => {
    expect(readdirSync(API).sort()).toEqual(ROUTES.map((r) => `${r}.ts`).sort());
  });

  it.each(ROUTES)('api/%s.ts → 같은 이름의 경로 + 배포 준비물로 처리기를 부른다', async (route) => {
    const ready = { db: { query: vi.fn() }, ipSalt: 'salt-0123456789abcdef' };
    deps.deploymentDeps.mockReturnValue(ready);
    const mod = (await import(join(API, `${route}.ts`))) as { default: { fetch(req: Request): Promise<Response> } };
    const req = new Request(`https://all-out-gt.vercel.app/api/${route}`);
    const res = await mod.default.fetch(req);
    expect(await res.text()).toBe(route);
    expect(handle).toHaveBeenCalledExactlyOnceWith(route, req, ready);
  });
});
