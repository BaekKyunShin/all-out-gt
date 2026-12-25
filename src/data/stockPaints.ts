/** 차마다의 기본 색(0xRRGGBB): 색을 고르지 않은 차가 입는 색. 차 모델(public/assets/cars/<id>.glb.z)의 도장 재질 색이다. */
export const STOCK_PAINTS: Readonly<Record<string, number>> = {
  'mazda-rx7': 0x929292,
  'ford-mustang-gt500': 0x004aa7,
  'bmw-m4-csl': 0x85888a,
  'porsche-taycan-turbo-gt': 0x36005b,
  'nissan-gtr-nismo': 0x6d7b8b,
  'audi-r8-v10': 0x004285,
  'porsche-911-gt3-rs': 0xffffff,
  'mercedes-amg-gt-black-series': 0xffffff,
  'ferrari-812-competizione': 0x545c63,
  'mclaren-720s': 0xd05e00,
  'lamborghini-aventador-svj': 0xa90016,
  'bugatti-chiron-super-sport': 0xd1d1d1,
};

/** 그 차의 기본 색. 표에 없는 차는 흰색이다. */
export const stockPaint = (carId: string): number => STOCK_PAINTS[carId] ?? 0xffffff;
