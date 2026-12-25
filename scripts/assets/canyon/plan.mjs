// 붉은 협곡 굽기의 네모와 자. 세계 좌표(m): +x 동, +z 남, 원점은 src/data/tracks/canyonCourse.json. 높이는 해발 − 1320m.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** 원본과 중간 결과(커밋하지 않는다). */
export const DIR = '.assets-cache/canyon';
export const WORK = join(DIR, 'work');
mkdirSync(WORK, { recursive: true });

/** 가까운 땅과 절벽(코스 둘레 — 레이저 점을 가장 촘촘히 쓴다). */
export const NEAR = { x0: -900, z0: -1000, x1: 1050, z1: 1000 };

/** 지형 자료: 가까이 1m, 카메라가 보는 끝(9km)까지 4m. x0·z0은 네모의 북서 모서리. */
export const DEM = {
  near: { x0: -1800, z0: -2000, w: 3800, h: 3800, step: 1 },
  far: { x0: -9200, z0: -9200, w: 4600, h: 4600, step: 4 },
};
export const NAIP = {
  near: { x0: NEAR.x0, z0: NEAR.z0, w: 6500, h: 6667, step: 0.3 },
  far: { x0: -9200, z0: -9200, w: 4600, h: 4600, step: 4 },
};
/** 레이저 점: 깊이 30 = 있는 것 모두. */
export const POINTS = { near: { box: NEAR, depth: 30 } };

/** 화면 한 픽셀의 각도(1080p, 세로 화각 60°). */
export const PIXEL = (60 * Math.PI) / 180 / 1080;

/** 메시: 칸 한 변(m) · 뽑는 촘촘함(m) · 허용하는 어긋남(화면 픽셀, 하한과 상한 m). x0…는 칸의 배수. */
export const SHELL = { x0: -864, z0: -960, x1: 1056, z1: 960, tile: 96, voxel: 0.5, px: 3.2, least: 0.1, most: 3 };
