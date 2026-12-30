import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { publicPrints } from './assetPrints';

describe('캐시 규칙(vercel.json)', () => {
  type Condition = { type: string; key: string; value?: string };
  type Rule = { source: string; has?: Condition[]; missing?: Condition[]; headers: { key: string; value: string }[] };
  const { headers } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { headers: Rule[] };
  /** 그 요청에 걸리는 Cache-Control들. 여기 쓰는 꼴의 source는 같은 뜻의 정규식이다. */
  const cache = (path: string, query: { v?: string } = {}): string[] => {
    const met = (c: Condition): boolean => {
      expect(c.type).toBe('query');
      expect(c.key).toBe('v');
      return query.v !== undefined && (c.value === undefined || new RegExp(`^(?:${c.value})$`).test(query.v));
    };
    return headers
      .filter((r) => new RegExp(`^${r.source}$`).test(path) && (r.has ?? []).every(met) && !(r.missing ?? []).some(met))
      .flatMap((r) => r.headers.filter((h) => h.key === 'Cache-Control').map((h) => h.value));
  };
  const YEAR = ['public, max-age=31536000, immutable'];
  const DAY = ['public, max-age=86400, stale-while-revalidate=604800'];

  it('지문이 붙은 요청만 1년 — 폴더마다 같은 규칙 하나', () => {
    const folders = new Set([...publicPrints('public').keys()].map((p) => p.slice(0, p.lastIndexOf('/') + 1)));
    expect(folders.size).toBeGreaterThan(12);
    for (const dir of folders) expect(cache(`/${dir}a.bin`, { v: 'aB3_-9' }), dir).toEqual(YEAR);
  });

  it('지문 없이 부르는 옛 탭은 예전 그대로다: 알프스 · 협곡은 늘 되묻고(규칙 없음), 랜딩 사진과 차 모델은 하루', () => {
    for (const path of ['/assets/alps/far_full.bin', '/assets/canyon/near_full.bin', '/assets/textures/asphalt_color.jpg']) expect(cache(path), path).toEqual([]);
    for (const path of ['/site/sunset-lambo-960.webp', '/assets/cars/bmw-m4-csl.glb.z']) expect(cache(path), path).toEqual(DAY);
  });

  it('쪽과 기록에는 1년 규칙이 닿지 않는다. 이름에 해시가 붙은 파일은 지금처럼 1년', () => {
    for (const path of ['/', '/play/', '/index.html', '/api/records']) for (const query of [{}, { v: 'aB3_-9' }]) expect(cache(path, query), path).toEqual([]);
    expect(cache('/assets/game-C8g-_yp-.js')).toEqual(YEAR);
    expect(cache('/og-coast-sunset.jpg')).toEqual(DAY);
  });
});
