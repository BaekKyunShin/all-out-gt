import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { carModelFile } from '../../data/carFiles';
import { CARS } from '../../data/cars';
import { classifyMaterial, isInvisible, type MaterialInfo, type MaterialKind } from './carMaterials';
import { CAR_MODEL_FITS } from './carModels';
import { kindRules } from './modelCar';

/** 게임에 실린 차 모델(public/assets/cars/<id>.glb.z)의 재질 목록: 이름·분류에 쓰는 속성·그 재질로 그리는 삼각형 수. */
interface GlbMaterial extends MaterialInfo {
  triangles: number;
}

interface GltfJson {
  accessors: { count: number }[];
  meshes: { primitives: { indices?: number; material?: number; attributes: { POSITION: number } }[] }[];
  materials: {
    name?: string;
    alphaMode?: string;
    pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: object; metallicRoughnessTexture?: object };
    extensions?: { KHR_materials_transmission?: { transmissionFactor?: number } };
  }[];
}

/** GLB 머리 12바이트 뒤 첫 덩어리가 JSON이다(정점 데이터는 풀지 않아도 재질·삼각형 수를 알 수 있다). */
function readMaterials(id: string): GlbMaterial[] {
  const glb = inflateSync(readFileSync(`public/${carModelFile(id)}`));
  const length = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + length).toString('utf8')) as GltfJson;
  const triangles = json.materials.map(() => 0);
  for (const mesh of json.meshes) {
    for (const p of mesh.primitives) {
      if (p.material === undefined) continue;
      triangles[p.material]! += json.accessors[p.indices ?? p.attributes.POSITION]!.count / 3;
    }
  }
  return json.materials.map((m, i) => {
    const pbr = m.pbrMetallicRoughness ?? {};
    const transmission = m.extensions?.KHR_materials_transmission?.transmissionFactor ?? 0;
    return {
      name: m.name ?? '',
      // three의 GLTFLoader와 같은 뜻: BLEND(또는 투과)일 때만 알파가 쓰인다.
      opacity: m.alphaMode === 'BLEND' || transmission > 0 ? (pbr.baseColorFactor?.[3] ?? 1) : 1,
      transmission,
      hasMap: !!pbr.baseColorTexture,
      hasMetalnessMap: !!pbr.metallicRoughnessTexture,
      triangles: triangles[i]!,
    };
  });
}

const ids = CARS.map((c) => c.id);
const kindsOf = (id: string): { m: GlbMaterial; kind: MaterialKind }[] => {
  const rules = kindRules(CAR_MODEL_FITS[id]!);
  return readMaterials(id)
    .filter((m) => !isInvisible(m))
    .map((m) => ({ m, kind: classifyMaterial(m, rules) }));
};

describe('차 모델 재질 규칙(실린 GLB 12종 전수)', () => {
  it('모든 차에 실사 모델 설정이 있고, 받을 파일이 있다', () => {
    for (const id of ids) {
      expect(CAR_MODEL_FITS[id], id).toBeDefined();
      expect(existsSync(`public${CAR_MODEL_FITS[id]!.url}`), CAR_MODEL_FITS[id]!.url).toBe(true);
    }
  });

  it.each(ids)('%s: 차체 도장이 도장 규칙에 걸린다(차고에서 고른 색이 칠해진다)', (id) => {
    const paint = kindsOf(id).filter((x) => x.kind === 'paint');
    const triangles = paint.reduce((s, x) => s + x.m.triangles, 0);
    // 차체 겉판은 어느 차든 삼각형 1만 개가 넘는다.
    expect(triangles, `도장 재질: ${paint.map((x) => x.m.name).join(', ') || '없음'}`).toBeGreaterThan(10_000);
  });

  it('강조색·검정 도장은 차체 도장으로 치지 않는다(색을 바꿔도 그대로)', () => {
    const paintNames = (id: string) => kindsOf(id).filter((x) => x.kind === 'paint').map((x) => x.m.name);
    expect(paintNames('bmw-m4-csl')).not.toContain('RED_PAINT');
    expect(paintNames('bmw-m4-csl')).not.toContain('BLACK_PAINT');
    expect(paintNames('lamborghini-aventador-svj')).toEqual(['RED_PAINT']);
    expect(paintNames('nissan-gtr-nismo')).not.toContain('Red_Carpaint');
    expect(paintNames('audi-r8-v10')).toEqual(['rM_CarPaint_Max1']);
  });

  it.each(ids)('%s: 창유리가 유리로 분류된다', (id) => {
    const windows = kindsOf(id).filter((x) => /window/i.test(x.m.name) && !/surround/i.test(x.m.name));
    expect(windows.length, '창유리 재질').toBeGreaterThan(0);
    for (const w of windows) expect(w.kind, w.m.name).toBe('glass');
  });

  it('알파 0으로 숨겨 둔 재질은 AMG 번호판 자리 하나뿐이다', () => {
    const hidden = ids.flatMap((id) => readMaterials(id).filter(isInvisible).map((m) => `${id}:${m.name}`));
    expect(hidden).toEqual(['mercedes-amg-gt-black-series:Material.011']);
  });
});
