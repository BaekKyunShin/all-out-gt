import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { Color } from 'three';
import { describe, expect, it } from 'vitest';
import { CAR_MODEL_FITS } from '../render/car/carModels';
import { carModelFile } from './carFiles';
import { CARS } from './cars';
import { STOCK_PAINTS } from './stockPaints';

interface Material {
  name: string;
  pbrMetallicRoughness?: { baseColorFactor?: [number, number, number, number]; baseColorTexture?: { index: number } };
}

interface Glb {
  materials: Material[];
  textures: { extensions: { EXT_texture_webp: { source: number } } }[];
  images: { bufferView: number }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
}

/** GLB의 JSON 덩이(12바이트 머리 + 덩이 머리 8바이트 뒤)와 그 뒤의 데이터 덩이. */
function readGlb(id: string): { json: Glb; data: Buffer } {
  const bytes = inflateSync(readFileSync(`public/${carModelFile(id)}`));
  const end = 20 + bytes.readUInt32LE(12);
  return { json: JSON.parse(bytes.subarray(20, end).toString()) as Glb, data: bytes.subarray(end + 8) };
}

/** 게임이 도장으로 고르는 재질(ModelFit.paint). */
function paintsOf(id: string, { materials }: Glb): Material[] {
  const rule = new RegExp(CAR_MODEL_FITS[id]!.paint!, 'i');
  return materials.filter((m) => rule.test(m.name));
}

/** 그 재질들의 색. */
function modelPaints(id: string): number[] {
  return paintsOf(id, readGlb(id).json).map((m) => new Color(...((m.pbrMetallicRoughness?.baseColorFactor?.slice(0, 3) ?? [1, 1, 1]) as [number, number, number])).getHex());
}

/** 그 재질들에 입힌 그림의 해시. */
function paintPictures(id: string): string[] {
  const { json, data } = readGlb(id);
  return paintsOf(id, json).flatMap(({ pbrMetallicRoughness: p }) => {
    if (!p?.baseColorTexture) return [];
    const { source } = json.textures[p.baseColorTexture.index]!.extensions.EXT_texture_webp;
    const { byteOffset = 0, byteLength } = json.bufferViews[json.images[source]!.bufferView]!;
    return [createHash('sha256').update(data.subarray(byteOffset, byteOffset + byteLength)).digest('hex').slice(0, 16)];
  });
}

describe('STOCK_PAINTS(색을 고르지 않은 차의 색)', () => {
  it('차 12종이 모두 있다', () => {
    expect(Object.keys(STOCK_PAINTS).sort()).toEqual(CARS.map((c) => c.id).sort());
  });

  it.each(CARS.map((c) => c.id))('%s: 차 모델의 도장 색 그대로', (id) => {
    const paints = [...new Set(modelPaints(id))];
    expect(paints.map((p) => p.toString(16))).toEqual([STOCK_PAINTS[id]!.toString(16)]);
  });

  it('도장에 그림이 있는 차는 911뿐이다: 흰 바탕에 초록 글자라 기본 색을 흰색으로 적었다', () => {
    // 재질의 색만 보면 그림이 바뀌어도 흰색이다. 여기가 깨지면 그림을 눈으로 보고 STOCK_PAINTS의 색이 여전히 차의 색인지 확인한 뒤 해시를 바꾼다.
    const pictures = Object.fromEntries(CARS.map(({ id }) => [id, paintPictures(id)]).filter(([, list]) => list!.length > 0));
    expect(pictures).toEqual({ 'porsche-911-gt3-rs': ['028df4ea79c98c3d'] });
  });
});
