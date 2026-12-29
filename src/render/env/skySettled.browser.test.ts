import { Scene, TextureLoader, WebGLRenderer } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { resolveConditions } from '../../data/conditions';
import { qualitySettings } from '../core/quality';
import { Environment } from './environment';
import { SKY_PHOTO_UNIFORMS } from './sky';

async function until(done: () => boolean, ms = 30_000): Promise<void> {
  const start = performance.now();
  while (!done()) {
    if (performance.now() - start > ms) throw new Error('시간 초과');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('하늘 사진이 자리 잡았는지(Environment.skySettled — 첫 화면을 열 때 기다린다)', () => {
  it('사진을 받는 동안(계산 하늘)은 거짓, 받아서 하늘에 끼우면 참. 이미 받아 둔 하늘로 바꾸면 곧바로 참', async () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    renderer.setSize(64, 64, false);
    const env = new Environment(new Scene(), renderer, qualitySettings('low'));
    env.apply(resolveConditions('sunset', 'clear'));
    expect(env.skySettled).toBe(false);
    await until(() => env.skySettled);
    expect(env.heldSkies).toContain('sunset');

    // 아직 안 받은 하늘로 바꾸면 다시 거짓이 됐다가 받으면 참.
    env.apply(resolveConditions('night', 'clear'));
    expect(env.skySettled).toBe(false);
    await until(() => env.skySettled);

    // 받아 둔 하늘로 돌아가면 곧바로 참.
    env.apply(resolveConditions('sunset', 'clear'));
    expect(env.skySettled).toBe(true);
    renderer.dispose();
  }, 60_000);

  it('받다가 끊기면 잠시 뒤 다시 받는다. 끝내 못 받으면 계산 하늘로 열고, 담아 두지 않아 다음에 쓸 때 다시 받는다', async () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    renderer.setSize(64, 64, false);
    const lost = new Error('끊김');
    const load = vi.spyOn(TextureLoader.prototype, 'loadAsync');
    load.mockRejectedValueOnce(lost);
    const env = new Environment(new Scene(), renderer, qualitySettings('low'));
    env.apply(resolveConditions('sunset', 'clear'));
    await env.skyReady;
    expect([env.skySettled, env.heldSkies, load.mock.calls.length]).toEqual([true, ['sunset'], 2]);

    load.mockRejectedValueOnce(lost).mockRejectedValueOnce(lost);
    env.apply(resolveConditions('night', 'clear'));
    await env.skyReady;
    expect([env.skySettled, env.heldSkies]).toEqual([true, ['sunset']]);
    env.apply(resolveConditions('night', 'clear'));
    await env.skyReady;
    expect([env.skySettled, env.heldSkies]).toEqual([true, ['sunset', 'night']]);
    load.mockRestore();
    renderer.dispose();
  }, 60_000);

  it('받아 두고(prepare) 바꾸면 계산 하늘을 거치지 않고 한 번에 바뀐다. 받아 두는 동안에는 지금 하늘 그대로다', async () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    renderer.setSize(64, 64, false);
    const scene = new Scene();
    const env = new Environment(scene, renderer, qualitySettings('low'));
    env.apply(resolveConditions('sunset', 'clear'));
    await env.skyReady;
    expect(env.skySettled).toBe(true);
    const [photo, baked] = [SKY_PHOTO_UNIFORMS.skyMap.value, scene.environment];

    const snow = resolveConditions('day', 'snow');
    await env.prepare(snow);
    expect([SKY_PHOTO_UNIFORMS.skyMap.value, scene.environment]).toEqual([photo, baked]);
    env.apply(snow);
    expect(env.skySettled).toBe(true);
    expect(SKY_PHOTO_UNIFORMS.skyMix.value).toBe(1);
    expect(SKY_PHOTO_UNIFORMS.skyMap.value).not.toBe(photo);
    // 반사맵도 그때 한 번만 굽는다.
    const once = scene.environment;
    await new Promise((r) => setTimeout(r, 500));
    expect(scene.environment).toBe(once);
    renderer.dispose();
  }, 60_000);

  it('미리 받기가 한창일 때 받아 두면 그 하늘부터, 바쁜 프레임에도 올린다', async () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    renderer.setSize(64, 64, false);
    const env = new Environment(new Scene(), renderer, qualitySettings('low'));
    env.apply(resolveConditions('sunset', 'clear'));
    await env.skyReady;
    env.prewarmSkies();
    let ready = false;
    void env.prepare(resolveConditions('day', 'snow')).then(() => (ready = true));
    // idle = 거짓(미리보기가 기다리는 중)
    await until(() => (env.warmSkies(1 / 60, false), ready));
    expect(env.heldSkies).toEqual(['sunset', 'snow']);
    env.releaseSkies();
    renderer.dispose();
  }, 60_000);

  it('미리 받기 줄에서 고른 하늘을 앞당겨 받는다', async () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    renderer.setSize(64, 64, false);
    const env = new Environment(new Scene(), renderer, qualitySettings('low'));
    env.apply(resolveConditions('sunset', 'clear'));
    await env.skyReady;
    const asked = vi.spyOn(globalThis, 'fetch');
    const order = (): string[] => asked.mock.calls.map(([url]) => /sky\/(\w+)\.webp/.exec(String(url))![1]!);
    env.prewarmSkies();
    void env.prepare(resolveConditions('day', 'snow'));
    await until(() => order().length === 4);
    // 이미 받기 시작한 한 장(밤) 다음이 고른 눈이다.
    expect(order()).toEqual(['night', 'snow', 'overcast', 'day']);
    asked.mockRestore();
    await until(() => !env.warmingSkies || (env.warmSkies(1, true), false));
    renderer.dispose();
  }, 60_000);

  it('쓸 하늘을 디코드하는 중에 메뉴를 떠나도(그 뒤로는 띠를 올려 주지 않는다) 다 오면 끼운다', async () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    renderer.setSize(64, 64, false);
    const env = new Environment(new Scene(), renderer, qualitySettings('low'));
    env.apply(resolveConditions('sunset', 'clear'));
    await env.skyReady;
    env.prewarmSkies();
    env.apply(resolveConditions('night', 'clear'));
    env.releaseSkies();
    await until(() => env.skySettled);
    expect(SKY_PHOTO_UNIFORMS.skyMix.value).toBe(1);
    expect(env.heldSkies).toEqual(['night']);
    renderer.dispose();
  }, 60_000);
});
