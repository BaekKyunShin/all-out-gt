import { afterEach, describe, expect, it } from 'vitest';
import { ShaderLib, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { BOXES_MAX, ROAD_STAGE_UNIFORMS, calmLamps, paintGridBoxes } from './roadStage';
import { createRoadMaterial } from './trackMaterials';

afterEach(() => {
  paintGridBoxes(null);
  calmLamps(false);
});

const boxes = (): number[][] => ROAD_STAGE_UNIFORMS.uGridBox.value.map((v) => v.toArray());

describe('노면이 방에 따라 바뀌는 것', () => {
  it('처음에는 혼자 하는 레이스 그대로다: 두 줄 엇갈린 칸 열 개(8m마다) · 가로등 빛줄기 1배', () => {
    const solo = boxes();
    expect(solo).toHaveLength(BOXES_MAX);
    for (let k = 0; k < 10; k++) expect(solo[k]).toEqual([9 + k * 8, 0, k % 2 ? -0.42 : 0.42]);
    for (const [back] of solo.slice(10)) expect(back, '남는 칸은 트랙 밖에').toBeLessThan(-1e4);
    expect(ROAD_STAGE_UNIFORMS.uLampStreak.value).toBe(1);
  });

  it('칸을 옮겨 그리고, null이면 혼자 하는 레이스로 되돌린다', () => {
    const solo = boxes();
    paintGridBoxes([{ back: 23.2, lateral: -1.6 }, { back: 31.2, lateral: 3 }]);
    expect(boxes().slice(0, 2)).toEqual([[23.2, -1.6, 0], [31.2, 3, 0]]);
    for (const [back] of boxes().slice(2)) expect(back).toBeLessThan(-1e4);
    paintGridBoxes(null);
    expect(boxes()).toEqual(solo);
  });

  it('모든 노면 재질이 같은 값을 읽는다: 트랙을 바꿔 재질을 새로 지어도 남고, 셰이더 글은 그대로다', () => {
    const compiled = () => {
      const m = createRoadMaterial(100), shader = { uniforms: {}, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader };
      m.onBeforeCompile(shader as unknown as WebGLProgramParametersWithUniforms, {} as WebGLRenderer);
      return { ...shader, key: m.customProgramCacheKey() };
    };
    const a = compiled();
    calmLamps(true);
    paintGridBoxes([{ back: 1, lateral: 0 }]);
    const b = compiled();
    for (const s of [a, b]) expect(s.uniforms).toMatchObject({ uGridBox: ROAD_STAGE_UNIFORMS.uGridBox, uLampStreak: ROAD_STAGE_UNIFORMS.uLampStreak });
    expect(b.fragmentShader).toBe(a.fragmentShader);
    expect(b.key).toBe(a.key);
    expect(a.fragmentShader).toMatch(/rCalm = mix\(1\.0, uLampStreak, uWetness\)[^]*directSpecular \+=[^;]*rCalm/);
    expect(ROAD_STAGE_UNIFORMS.uLampStreak.value).toBe(0.2);
  });
});
