import { Color, PerspectiveCamera, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions, type Conditions } from '../../data/conditions';
import { ALPINE_CIRCUIT } from '../../data/tracks/alpine';
import { CANYON_CIRCUIT } from '../../data/tracks/canyon';
import { Environment } from '../env/environment';
import { RenderPipeline } from './pipeline';
import { qualitySettings, type QualityLevel } from './quality';

const SIZE = 128;

function blackRoom(level: QualityLevel): { p: RenderPipeline; scene: Scene } {
  const scene = new Scene(), camera = new PerspectiveCamera(60, 1, 0.1, 100);
  scene.background = new Color(0x000000);
  const p = new RenderPipeline(document.createElement('canvas'), scene, camera, qualitySettings(level), { preserveDrawingBuffer: true });
  p.setSize(SIZE, SIZE, 1);
  return { p, scene };
}

/** 그 조건의 색 보정과 달릴 때의 노출로, 검은 화면에 부스트 때의 속도선만 그린 것의 가장 밝은 화소(0~255). */
function brightest(p: RenderPipeline, c: Conditions): number {
  p.setGrade(c);
  p.setExposure(c.seenExposure);
  p.finish.grain = 0;
  p.finish.vignette = 0;
  p.speed!.lines = 1;
  p.speed!.lineLight = c.speedLines;
  const gl = p.renderer.getContext(), px = new Uint8Array(SIZE * SIZE * 4);
  let most = 0;
  // 선은 흐른다: 여러 때의 것을 본다.
  for (let k = 0; k < 5; k++) {
    p.render(0.13);
    gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (let i = 0; i < px.length; i += 4) most = Math.max(most, px[i + 1]!);
  }
  return most;
}

describe('속도선의 밝기', () => {
  it.each(['low', 'high'] as const)('도심의 밤과 낮에는 밝게 스치고, 등 없는 산골의 밤에는 흰 막대가 되지 않는다(품질 %s)', (level) => {
    const { p } = blackRoom(level);
    const town = brightest(p, resolveConditions('night', 'clear'));
    expect(town).toBeGreaterThan(200);
    expect(brightest(p, resolveConditions('day', 'clear'))).toBeGreaterThan(190);
    for (const [look, w] of [[ALPINE_CIRCUIT.look, 'rain'], [ALPINE_CIRCUIT.look, 'clear'], [CANYON_CIRCUIT.look, 'clear'], [CANYON_CIRCUIT.look, 'snow']] as const) {
      const wild = brightest(p, resolveConditions('night', w, look));
      expect(wild, w).toBeLessThan(town - 25);
      // 속도감은 남는다
      expect(wild, w).toBeGreaterThan(130);
    }
    p.dispose();
  });

  it('시간대와 날씨를 바꾸면 그 조건의 밝기를 따른다', () => {
    const { p, scene } = blackRoom('low'), env = new Environment(scene, p.renderer, qualitySettings('low'));
    const light = (): number => p.speed!.uniforms.get('lineLight')!.value as number;
    const [wild, day] = [resolveConditions('night', 'rain', ALPINE_CIRCUIT.look), resolveConditions('day', 'clear', ALPINE_CIRCUIT.look)];
    env.apply(wild, p);
    expect(light()).toBe(wild.speedLines);
    env.apply(day, p);
    expect(light()).toBe(day.speedLines);
    p.dispose();
  }, 60_000);
});
