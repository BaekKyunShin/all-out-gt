import { describe, expect, it } from 'vitest';
import { TEAMS } from '../../../data/teams';
import { HOUSE_BOARD_ASPECT, signUv, sponsorTiles, teamUv } from './venueSigns';

/** 아틀라스 크기와 0번 후원사(자사) 칸(px). */
const [W, H] = [2048, 1280];
const HOUSE_CELL = [1032, 4, 500, 120] as const;

describe('sponsorTiles', () => {
  it('다른 후원사 판은 한 조각으로 칸 전체를 판에 늘여 붙인다', () => {
    for (const i of [1, 2, 3, 4, 5, 6, 7]) {
      const t = sponsorTiles(i, 7.14);
      expect(t).toHaveLength(1);
      expect([t[0]!.x0, t[0]!.x1, t[0]!.y0, t[0]!.y1]).toEqual([0, 1, 0, 1]);
      const [u0, v0, u1, v1] = t[0]!.uv;
      // 칸 500 × 120에서 가장자리 2px 안쪽.
      expect((u1 - u0) * W).toBeCloseTo(496, 6);
      expect((v1 - v0) * H).toBeCloseTo(116, 6);
    }
  });

  it('자사 판은 판 비율과 상관없이 로고 비율을 지킨다(가운데 조각 + 민판)', () => {
    // 관중석 앞벽 10 × 1.4m, 지붕 처마 8.6 × 1.04m, 피트 처마 5.4 × 0.9m, 고가 난간 3.1 × 0.68m, 대형 화면 뒷면 16 × 5m.
    for (const aspect of [10 / 1.4, 8.6 / 1.04, 5.4 / 0.9, 3.1 / 0.68, 16 / 5]) {
      const t = sponsorTiles(0, aspect);
      const mid = t[Math.floor(t.length / 2)]!;
      const [u0, v0, u1, v1] = mid.uv;
      const onBoard = ((mid.x1 - mid.x0) * aspect) / (mid.y1 - mid.y0);
      // 칸(500 × 120)은 가로세로 비 HOUSE_BOARD_ASPECT인 판을 기준으로 그린다.
      const inCell = (((u1 - u0) * W) / ((v1 - v0) * H)) * (HOUSE_BOARD_ASPECT / (500 / 120));
      expect(onBoard / inCell).toBeCloseTo(1, 6);
    }
  });

  it('자사 판 조각은 판을 다 덮고 자기 칸 밖을 읽지 않는다', () => {
    const [x, y, w, h] = HOUSE_CELL;
    for (const aspect of [16 / 5, 5.4 / 0.9, 10 / 1.4]) {
      const t = sponsorTiles(0, aspect);
      expect(t.reduce((sum, p) => sum + (p.x1 - p.x0) * (p.y1 - p.y0), 0)).toBeCloseTo(1, 9);
      for (const p of t) {
        const [u0, v0, u1, v1] = p.uv;
        expect(Math.min(u0, u1) * W).toBeGreaterThanOrEqual(x + 2);
        expect(Math.max(u0, u1) * W).toBeLessThanOrEqual(x + w - 2);
        expect((1 - Math.max(v0, v1)) * H).toBeGreaterThanOrEqual(y + 2 - 1e-6);
        expect((1 - Math.min(v0, v1)) * H).toBeLessThanOrEqual(y + h - 2 + 1e-6);
      }
    }
  });

  it('번호는 후원사 수(8)로 돌아간다', () => {
    expect(sponsorTiles(8, 7)).toEqual(sponsorTiles(0, 7));
    expect(sponsorTiles(-1, 7)).toEqual(sponsorTiles(7, 7));
  });
});

describe('아틀라스 칸', () => {
  it('간판 칸은 서로 겹치지 않는 uv 사각형이다(v0 = 아래)', () => {
    const banner = signUv('banner');
    const ribbon = signUv('ribbon');
    for (const [u0, v0, u1, v1] of [banner, ribbon, teamUv(0)]) {
      expect(u1).toBeGreaterThan(u0);
      expect(v1).toBeGreaterThan(v0);
    }
    expect(banner[1]).toBeGreaterThan(ribbon[3]);
  });

  it('팀 목록은 이름·약칭·색을 가진 10팀이다(다른 화면이 읽어 쓴다)', () => {
    expect(TEAMS).toHaveLength(10);
    for (const t of TEAMS) {
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.code).toMatch(/^[A-Z]{3}$/);
      expect(t.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(t.fg).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
