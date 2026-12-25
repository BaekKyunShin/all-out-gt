import { describe, expect, it } from 'vitest';
import { CANYON_ORIGIN } from '../../../../../data/tracks/canyon';
import { ORIGIN, toEast, toWorld, utmToWeb, webToUtm } from './geo';

describe('좌표 바꾸기(웹 메르카토르 ↔ UTM 12N ↔ 코스)', () => {
  it('원점은 코스 데이터와 같다', () => {
    expect(ORIGIN).toEqual({ e: CANYON_ORIGIN.utm12E, n: CANYON_ORIGIN.utm12N, y: CANYON_ORIGIN.elevation });
    expect(toWorld(ORIGIN.e, ORIGIN.n)).toEqual([0, 0]);
    expect(toWorld(...toEast(-300, 45))).toEqual([expect.closeTo(-300, 6), expect.closeTo(45, 6)]);
  });

  it('갔다 돌아오면 그 자리다(1mm 안) — 코스 둘레 10km 어디서나', () => {
    for (const x of [-5000, 0, 5000]) for (const z of [-5000, 0, 5000]) {
      const at = toEast(x, z);
      const back = webToUtm(...utmToWeb(...at));
      expect(Math.hypot(back[0] - at[0], back[1] - at[1])).toBeLessThan(0.001);
    }
  });

  it('가운데 자오선(서경 111도) 위는 동쪽 500km이고, 적도에서는 북쪽 0이다', () => {
    const x = (-111 * Math.PI / 180) * 6378137;
    expect(webToUtm(x, 0)).toEqual([expect.closeTo(500000, 4), expect.closeTo(0, 4)]);
  });

  it('위도 38.6도에서 웹 메르카토르 1m는 실제 0.78m다', () => {
    const [x, y] = utmToWeb(...toEast(0, 0));
    const a = webToUtm(x, y);
    const b = webToUtm(x + 1000, y);
    expect(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1000).toBeCloseTo(0.782, 2);
  });
});
