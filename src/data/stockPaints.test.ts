import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Color } from 'three';
import { describe, expect, it } from 'vitest';
import { CAR_MODEL_FITS } from '../render/car/carModels';
import { CARS } from './cars';
import { STOCK_PAINTS } from './stockPaints';

interface Glb {
  materials: { name: string; pbrMetallicRoughness?: { baseColorFactor?: [number, number, number, number] } }[];
}

/** GLB의 JSON 덩이(12바이트 머리 + 덩이 머리 8바이트 뒤). */
function readGlb(id: string): Glb {
  const bytes = readFileSync(fileURLToPath(new URL(`../../public/assets/cars/${id}.glb`, import.meta.url)));
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString()) as Glb;
}

/** 게임이 도장으로 고르는 재질(ModelFit.paint)의 색들. */
function modelPaints(id: string): number[] {
  const rule = new RegExp(CAR_MODEL_FITS[id]!.paint!, 'i');
  return readGlb(id)
    .materials.filter((m) => rule.test(m.name))
    .map((m) => new Color(...((m.pbrMetallicRoughness?.baseColorFactor?.slice(0, 3) ?? [1, 1, 1]) as [number, number, number])).getHex());
}

describe('STOCK_PAINTS(색을 고르지 않은 차의 색)', () => {
  it('차 12종이 모두 있다', () => {
    expect(Object.keys(STOCK_PAINTS).sort()).toEqual(CARS.map((c) => c.id).sort());
  });

  it.each(CARS.map((c) => c.id))('%s: 차 모델의 도장 색 그대로', (id) => {
    const paints = [...new Set(modelPaints(id))];
    expect(paints.map((p) => p.toString(16))).toEqual([STOCK_PAINTS[id]!.toString(16)]);
  });
});
