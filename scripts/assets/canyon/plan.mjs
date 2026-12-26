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
  // 남동쪽 38km의 라살 산맥(가장 높은 봉우리 3,877m).
  laSal: { x0: 6000, z0: -16000, w: 1000, h: 1200, step: 60 },
};
export const NAIP = {
  near: { x0: NEAR.x0, z0: NEAR.z0, w: 6500, h: 6667, step: 0.3 },
  far: { x0: -9200, z0: -9200, w: 4600, h: 4600, step: 4 },
  // 코스 둘레 밖 3km까지: 먼 들의 나무와 큰 덤불을 찾는다.
  ring: { x0: -3264, z0: -2880, w: 6240, h: 5760, step: 1 },
  laSal: { x0: 6000, z0: -16000, w: 1000, h: 1200, step: 60 },
};
/** 코스 둘레 밖에서 바위탑까지 제 모양으로 세우는 고리(x0…는 SHELL 상자에서 RING.tile의 배수만큼). 그 너머는 지형 자료로 충분하다. */
export const RING = { x0: -3264, z0: -2880, x1: 2976, z1: 2880, tile: 480, voxel: 2 };
/** 레이저 점: 깊이 30 = 있는 것 모두, 10 = 1.5m 간격. */
export const POINTS = { near: { box: NEAR, depth: 30 }, ring: { box: { x0: -3300, z0: -2920, x1: 3012, z1: 2920 }, depth: 10 } };

/** 덤불과 바위를 심는 네모(게임이 땅을 가진 곳 — src/data/canyonMeta.json에도 적는다). */
export const SPOTS = { x0: -864, z0: -960, x1: 1056, z1: 960 };
/** 코스 둘레 밖에서 나무와 큰 덤불을 심는 네모. */
export const FAR_SPOTS = { x0: -3264, z0: -2880, x1: 2976, z1: 2880 };

/** 화면 한 픽셀의 각도(1080p, 세로 화각 60°). */
export const PIXEL = (60 * Math.PI) / 180 / 1080;

/** 메시: 칸 한 변(m) · 뽑는 촘촘함(m) · 허용하는 어긋남(화면 픽셀 — 절벽 px, 땅 soil. 하한과 상한 m). x0…는 칸의 배수. */
export const SHELL = { x0: -864, z0: -960, x1: 1056, z1: 960, tile: 96, voxel: 0.5, px: 2, soil: 6, least: 0.1, most: 2 };

/** 꼭짓점을 담는 눈금(u16): 가까이 가로 3cm·세로 1.6cm, 먼 땅 가로 28cm. 어긋남의 상한(위의 least)보다 훨씬 잘다. */
export const PLACE = {
  near: { origin: [-880, -200, -976], scale: [1 / 32, 1 / 64, 1 / 32] },
  far: { origin: [-9216, -400, -9216], scale: [9 / 32, 1 / 64, 9 / 32] },
};

/** 먼 땅 그림(2048² 두 층)과 먼 그늘: 한 칸의 크기(m) — 가운데는 원점. */
export const FAR = { side: 2048, cells: [4, 18], shade: 8, shadeSide: 1024 };

/** 절벽 그림: 층 한 변(칸) · 조각 한 변의 상한 · 여백 · 가장 촘촘한 한 칸(m). */
export const ATLAS = { side: 2048, maxPixels: 512, pad: 3, finest: 0.09 };
/** 가장 느린 굽이에서 코앞에 두고 도는 바위: 둘레 r(m) 안의 절벽은 더 촘촘히(한 칸 m — 메시에 적는 눈금의 바닥이 0.05라 실제로는 5cm로 굽는다, stamp.ts). */
export const CLOSE_UP = [{ x: -75, z: -590, r: 34, finest: 0.045 }];
