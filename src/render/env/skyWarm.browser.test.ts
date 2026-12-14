import { Scene, WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions } from '../../data/conditions';
import { qualitySettings } from '../core/quality';
import { Environment } from './environment';
import { SKY_STRIPS } from './skyPhoto';

/** 조건(done)이 참이 될 때까지 기다린다. */
async function until(done: () => boolean, ms = 30_000): Promise<void> {
  const start = performance.now();
  while (!done()) {
    if (performance.now() - start > ms) throw new Error('시간 초과');
    await new Promise((r) => setTimeout(r, 30));
  }
}

describe('하늘 사진 미리 받기(Environment.prewarmSkies)', () => {
  it('메뉴에서 미리 받아 쉬는 프레임에 한 장씩 올려 두면, 처음 고른 시간대·날씨도 새로 올릴 것 없이 바로 적용된다 — 메뉴를 떠나면 지금 것만 남긴다', async () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    renderer.setSize(64, 64, false);
    const env = new Environment(new Scene(), renderer, qualitySettings('low'));
    env.apply(resolveConditions('sunset', 'clear'));
    await until(() => env.heldSkies.includes('sunset'));

    const before = renderer.info.memory.textures;
    expect(env.warmingSkies).toBe(false);
    env.prewarmSkies();
    // 디코드·올리기가 다 끝날 때까지 '미리 받는 중'(메뉴 성능 표본은 이때 재지 않는다).
    expect(env.warmingSkies).toBe(true);
    // 디코드는 다른 스레드에서 끝난다. 올리기 전에는 쓸 수 있는 하늘이 늘지 않는다.
    await new Promise((r) => setTimeout(r, 1500));
    expect(env.heldSkies).toEqual(['sunset']);
    // 바쁜 프레임(화면 전환·미리보기 적용 중)에는 올리지 않는다.
    for (let k = 0; k < 40; k++) expect(env.warmSkies(1, false)).toBe(false);
    expect(env.heldSkies).toEqual(['sunset']);
    expect(renderer.info.memory.textures).toBe(before);
    // 쉬는 프레임마다 띠 하나씩: 한 장을 다 올리려면 띠 수만큼 프레임이 든다. 띠를 올린 프레임만 참(그 프레임엔 되살리기가 쉰다).
    let frames = 0;
    let uploads = 0;
    while (env.heldSkies.length < 2 && frames < 200) {
      if (env.warmSkies(1, true)) uploads++;
      frames++;
    }
    expect(env.heldSkies).toEqual(['sunset', 'night']);
    expect(frames).toBeGreaterThanOrEqual(SKY_STRIPS);
    expect(frames).toBeLessThanOrEqual(SKY_STRIPS + 2);
    expect(uploads).toBe(SKY_STRIPS);
    // 나머지도 차례로 올라간다.
    for (let k = 0; k < 200 && env.heldSkies.length < 5; k++) if (env.warmSkies(1, true)) uploads++;
    expect([...env.heldSkies].sort()).toEqual(['day', 'night', 'overcast', 'snow', 'sunset']);
    expect(uploads).toBe(4 * SKY_STRIPS);
    expect(env.warmingSkies).toBe(false);
    // 올릴 것이 없으면 거짓.
    expect(env.warmSkies(1, true)).toBe(false);
    expect(renderer.info.memory.textures).toBe(before + 4);
    expect(renderer.getContext().getError()).toBe(0);

    // 미리 올려 둔 하늘로 바꾼다: 사진을 새로 올리지 않는다(반사맵 굽기용 버퍼만 바뀐다).
    env.apply(resolveConditions('night', 'clear'));
    expect(env.heldSkies).toContain('night');
    const held = renderer.info.memory.textures;
    env.apply(resolveConditions('day', 'rain'));
    env.apply(resolveConditions('night', 'clear'));
    expect(renderer.info.memory.textures).toBe(held);

    // 메뉴를 떠난다: 지금 쓰는 밤하늘만 남는다.
    env.releaseSkies();
    expect(env.heldSkies).toEqual(['night']);
    expect(renderer.info.memory.textures).toBe(held - 4);
    expect(renderer.getContext().getError()).toBe(0);
    // 다시 메뉴: 내놓은 것만 다시 받는다. 올리는 도중에 떠나도 지금 것만 남는다.
    env.prewarmSkies();
    await new Promise((r) => setTimeout(r, 1500));
    for (let k = 0; k < SKY_STRIPS + 6; k++) env.warmSkies(1, true);
    expect(env.heldSkies.length).toBeGreaterThanOrEqual(2);
    env.releaseSkies();
    expect(env.heldSkies).toEqual(['night']);
    await until(() => !env.warmingSkies);
    expect(renderer.info.memory.textures).toBe(held - 4);
    expect(renderer.getContext().getError()).toBe(0);
    renderer.dispose();
  }, 120_000);
});
