import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { carModelFile } from './carFiles';
import packs from './carPacks.json';
import { CARS } from './cars';

const ids = CARS.map((c) => c.id);
const file = (id: string): string => `public/${carModelFile(id)}`;

describe('담아 둔 차 모델(public/assets/cars/<id>.glb.z)', () => {
  it.each(ids)('%s: 풀면 담기 전과 바이트까지 같다', (id) => {
    const glb = inflateSync(readFileSync(file(id)));
    expect({ bytes: glb.length, sha256: createHash('sha256').update(glb).digest('hex') }).toEqual((packs as Record<string, unknown>)[id]);
  });

  it('차마다 한 벌만 있고(담지 않은 GLB가 남아 있지 않다), 모두 25MB 아래다', () => {
    expect(readdirSync('public/assets/cars').filter((f) => f.includes('.glb')).sort()).toEqual(ids.map((id) => `${id}.glb.z`).sort());
    expect(Object.keys(packs).sort()).toEqual([...ids].sort());
    expect(ids.reduce((sum, id) => sum + statSync(file(id)).size, 0)).toBeLessThan(25e6);
  });
});
