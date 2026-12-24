// 알프스 굽기의 네모와 자. 세계 좌표(m): +x 동, +z 남, 원점은 src/data/tracks/alpineCourse.json.
/** 가까운 땅: 코스 둘레 정사각(1m 격자). */
export const NEAR = { x0: -544, z0: -1078, cells: 2048 };
/** 먼 산: 정사각(4m 격자 4,096칸). 가까운 땅이 512칸 눈금에 딱 맞아 그 자리만 비울 수 있다. 동쪽은 7.6km 밖이 산에 가려 안 보인다. */
export const FAR = { x0: NEAR.x0 - 2048 * 4, z0: NEAR.z0 - 2048 * 3, size: 16384, step: 4 };
/** 화면 한 픽셀의 각도(1080p, 세로 화각 60°). */
export const PIXEL = (60 * Math.PI) / 180 / 1080;
