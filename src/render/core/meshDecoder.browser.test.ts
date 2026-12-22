import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mesh } from 'three';
import { createMeshDecoder, workerAnswers } from './meshDecoder';

const CAR = '/assets/cars/mazda-rx7.glb';
/** 차 원본의 정점을 모두 더해 본다(어디서 풀어도 같아야 한다). */
async function load(): Promise<{ sum: number; ms: number }> {
  const loader = new GLTFLoader().setMeshoptDecoder(createMeshDecoder()), t = performance.now();
  const { scene } = await loader.loadAsync(CAR);
  let sum = 0;
  scene.traverse((o) => {
    const at = (o as Mesh).geometry?.attributes['position'];
    for (let i = 0; i < (at?.count ?? 0); i++) sum += at!.getX(i);
  });
  return { sum, ms: performance.now() - t };
}
/** 일꾼을 막는 세 가지: 만들 때 던진다(사파리의 CSP) · 오류 사건이 온다(크롬의 CSP) · 아무 답도 없다(확장 프로그램 · 회사 정책). */
const BLOCKED = {
  던짐: class { constructor() { throw new DOMException('막힘', 'SecurityError'); } },
  오류: class extends EventTarget { constructor() { super(); setTimeout(() => this.dispatchEvent(new Event('error')), 5); } postMessage(): void {} terminate(): void {} },
  '답 없음': class extends EventTarget { postMessage(): void {} terminate(): void {} },
};

describe('압축 풀기(진짜 브라우저)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    MeshoptDecoder.useWorkers(0);
  });

  it('보통은 일꾼 스레드가 바로 답한다', async () => {
    const t = performance.now();
    expect(await workerAnswers()).toBe(true);
    expect(performance.now() - t).toBeLessThan(500);
    const real = Worker, made = vi.fn();
    vi.stubGlobal('Worker', class extends real { constructor(url: string) { super(url); made(); } });
    expect((await load()).sum).not.toBe(0);
    expect(made, '확인하는 일꾼과 푸는 일꾼').toHaveBeenCalledTimes(2);
  });

  it.each(Object.entries(BLOCKED))('일꾼이 막힌 PC(%s)에서도 차를 받는다', async (_name, fake) => {
    const { sum } = await load();
    MeshoptDecoder.useWorkers(0);
    vi.stubGlobal('Worker', fake);
    const blocked = await load();
    expect(blocked.sum).toBe(sum);
    expect(blocked.ms).toBeLessThan(3000);
  });
});
