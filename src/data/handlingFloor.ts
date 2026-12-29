/**
 * 차마다 핸들링의 바닥: 2026-12-29까지 공개돼 있던 값 — 게임 속 선회 한계 G(`handlingMeta.json`의 gameG)와 차 고르기 화면에 보이던 숫자(g).
 * 핸들링이 덜 되면 모는 재미가 줄어든다 → 차를 다시 맞출 때 어느 차도 이 아래로 내리지 않는다. 높이는 것은 되고, 앞서는 차는 제동 · 가속 · 최고 속도로 누른다(사용자 결정 2026-12-30).
 * 화면의 숫자는 열두 대의 평균으로 환산하므로(handling.ts의 k) 다른 차를 크게 높이면 그대로 둔 차의 숫자가 내려갈 수 있다 → 둘 다 본다.
 * 시험(`handling.test.ts` · `handling.slow.test.ts`)만 읽는다.
 */
export const HANDLING_FLOOR: Readonly<Record<string, { gameG: number; shown: number }>> = {
  'mazda-rx7': { gameG: 2.4951, shown: 1.05 },
  'ford-mustang-gt500': { gameG: 2.2253, shown: 0.93 },
  'bmw-m4-csl': { gameG: 2.4794, shown: 1.04 },
  'porsche-taycan-turbo-gt': { gameG: 2.7009, shown: 1.13 },
  'nissan-gtr-nismo': { gameG: 2.9443, shown: 1.23 },
  'audi-r8-v10': { gameG: 3.2437, shown: 1.36 },
  'porsche-911-gt3-rs': { gameG: 3.2503, shown: 1.36 },
  'mercedes-amg-gt-black-series': { gameG: 3.3142, shown: 1.39 },
  'ferrari-812-competizione': { gameG: 3.2128, shown: 1.35 },
  'mclaren-720s': { gameG: 3.6782, shown: 1.54 },
  'lamborghini-aventador-svj': { gameG: 2.7368, shown: 1.15 },
  'bugatti-chiron-super-sport': { gameG: 2.4171, shown: 1.01 },
};
