/** 차 모델 파일(사이트 루트 기준). GLB를 deflate로 담은 것이다 — 게임은 src/render/core/packed.ts로 받아 풀고, 랜딩은 미리 받기만 한다(site/prefetch.ts). */
export const carModelFile = (id: string): string => `assets/cars/${id}.glb.z`;
