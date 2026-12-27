// 절벽의 무늬가 되는 사진 조각. 원본은 위키미디어 공용의 퍼블릭 도메인·CC0 사진과 Poly Haven 스캔(CC0) — 출처는 SOURCES, 크레딧은 credits 단계가 적는다.
// 받는 단계가 없다: SOURCES의 page에서 원본 크기를 받아 .assets-cache/canyon/<file>에 두고, 스캔 셋(credits.mjs SCANS)은 polyhaven.com/a/<이름>의 diff · nor_gl JPG(2K, cliff_side는 4K도)를 scans/<이름>/에 둔다.
//   box = 원본에서 자르는 네모(px: x0, y0, x1, y1), wide·tall = 그 자리의 실제 크기(m, 사람·나무·알려진 바위 높이로 어림), step = 담는 촘촘함(m), gray = 색은 버리고 밝기만(노을빛 사진), calm = 명암을 누르는 거듭제곱(그늘이 깊은 사진), share = 고르는 몫(세로 줄이 센 사진은 드물게).
import { join } from 'node:path';
import sharp from 'sharp';
import { flatten, pieceOf } from '../../../src/render/track/scenery/canyon/bake/photo.ts';
import { DIR } from './plan.mjs';

/** 위키미디어 공용의 사진: 받은 파일 · 원본 제목 · 찍은 이 · 조건(2026-12-25에 원본 페이지에서 다시 확인). */
const commons = (file, title, author, license = 'Public domain') => ({ file, title, author, license, page: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title.replaceAll(' ', '_'))}` });
export const SOURCES = {
  organ: commons('pd/f31.jpg', 'The Organ from the Courthouse Towers Viewpoint parking area, Arches National Park, Grand County, Utah.jpg', 'Z3lvs', 'CC0'),
  vista: commons('pd2/full/b3.jpg', 'Vista of Arches National Park.jpg', 'Julianibarra', 'CC0'),
  sunny: commons('pd2/full/b34.jpg', 'Sandstone cliff in the sun (51388697308).jpg', 'CanyonlandsNPS'),
  wingate: commons('pd2/full/b35.jpg', 'Wingate Sandstone (7443441122).jpg', 'CanyonlandsNPS'),
  gulch: commons('pd2/full/b43.jpg', '-conservationlands15 Social Media Takeover, June 15th, Bucket List Location Buckskin Gulch (18670196648).jpg', 'Bureau of Land Management'),
  tunnel: commons('pd2/full/b98.jpg', 'Tunnel Arch is visible along the Devils Garden trail. (f7524e15-2a0b-4e5e-8f8c-97bceef01ec7).jpg', 'Chris Wonderly'),
  babel: commons('pd2/full/b0.jpg', 'Climbing "Zenyatta Entrada" on the Tower of Babel (8741467625).jpg', 'Arches National Park'),
  fins: commons('pd2/full/b15.jpg', 'Behind the Rocks WSA (34166147392).jpg', 'BLMUtah'),
  shade: commons('pd/f15.jpg', 'Arches National Park (35430399376).jpg', 'NPS Natural Resources'),
  tower: commons('pd/f27.jpg', 'CourthouseTower.jpg', 'MCM'),
  round: commons('pd2/full/a16.jpg', 'Arches National Park (35430424276).jpg', 'NPS Natural Resources'),
  cliffSide: { file: 'scans/cliff_side/cliff_side_diff_4k.jpg' },
};

/** 벽 전체의 짜임(한 조각이 30~90m): 금 · 물 자국 · 벗겨진 자리. from·to = 벽의 발치 0 ~ 꼭대기 1. */
const macro = (from, box, wide, tall, at = {}) => ({ from, box, wide, tall, step: 0.08, sigma: 11, k: 0.85, ...at });
/** 가까운 결(한 조각이 5~25m). */
const meso = (from, box, wide, tall, at = {}) => ({ from, box, wide, tall, step: 0.02, sigma: 2.2, k: 0.9, ...at });

export const PIECES = {
  Aorgan: macro('organ', [850, 740, 1212, 1420], 45, 85, { share: 1.4 }),
  Aflute: macro('organ', [1550, 810, 1815, 1290], 33, 60, { share: 0.2 }),
  Alow: macro('organ', [1985, 1040, 2290, 1290], 38, 31, { share: 0.25 }),
  Avista: macro('vista', [130, 1440, 900, 2310], 70, 79, { share: 1.6 }),
  Asmooth: macro('vista', [1090, 1690, 2050, 2140], 87, 41, { share: 2.2 }),
  Asunny: macro('sunny', [1920, 2320, 2710, 2990], 87, 73, { gray: 1, share: 0.8 }),
  Asplit: macro('sunny', [2740, 2420, 3240, 3080], 55, 72, { gray: 1, share: 0.6 }),
  Awingate: macro('wingate', [1640, 800, 2060, 1760], 25, 57, { gray: 1 }),
  Ablocks: macro('wingate', [900, 1390, 1500, 1900], 36, 31, { gray: 1 }),
  Astreak: macro('gulch', [1850, 0, 2490, 830], 34, 44, { sigma: 14, share: 0.3 }),
  Apanel: macro('tunnel', [0, 910, 1010, 1750], 30, 25, { share: 0.7 }),
  Afin: macro('fins', [440, 1010, 880, 1520], 38, 44, { share: 0.9 }),
  Bbabel: meso('babel', [1640, 300, 3600, 3300], 6.8, 10.3),
  Bbabel2: meso('babel', [2850, 3900, 3950, 4900], 3.8, 3.4),
  Bshade: meso('shade', [365, 50, 3575, 973], 13, 3.74, { share: 1.3 }),
  Bslab: meso('shade', [1557, 1849, 5205, 2554], 15, 2.9),
  Btunnel: meso('tunnel', [1700, 1030, 3600, 1420], 36, 7.4, { share: 1.2 }),
  Bpanel: meso('tunnel', [0, 910, 1010, 1750], 19, 15.8),
  Bstreak: meso('gulch', [1850, 0, 2490, 830], 21, 27.5, { share: 0.4 }),
  Cshade: { from: 'tower', box: [620, 1890, 1210, 2150], wide: 38, tall: 16, step: 0.05, sigma: 5, k: 0.85 },
  Cround: { from: 'round', box: [1634, 3100, 2540, 3990], wide: 10.3, tall: 10.1, step: 0.02, sigma: 1.6, k: 1, calm: 0.45, share: 0.4 },
  Cside: { from: 'cliffSide', box: [0, 0, 4096, 4096], wide: 6.5, tall: 6.5, step: 0.02, sigma: 2, k: 0.6, share: 1.5 },
  Cside2: { from: 'cliffSide', box: [0, 700, 4096, 3500], wide: 10.5, tall: 7.2, step: 0.025, sigma: 2.5, k: 0.7, share: 1.2 },
};

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));

/** 잘라서 고른 조각(배율과 밉맵). */
export async function loadPiece(name) {
  const p = PIECES[name];
  const [x0, y0, x1, y1] = p.box;
  // 원본보다 촘촘하게 부풀리지 않는다.
  const step = Math.max(p.step, p.wide / (x1 - x0));
  const w = Math.round(p.wide / step);
  const h = Math.round(p.tall / step);
  const { data } = await sharp(join(DIR, SOURCES[p.from].file), { limitInputPixels: false }).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }).resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rgb = new Float32Array(w * h * 3);
  for (let k = 0; k < rgb.length; k++) rgb[k] = LINEAR[data[k]];
  if (p.gray) for (let k = 0; k < rgb.length; k += 3) rgb.fill(0.4 * rgb[k] + 0.6 * rgb[k + 1], k, k + 3);
  const ratio = flatten(rgb, w, h, p.sigma / step, p.k);
  if (p.calm) for (let k = 0; k < ratio.length; k++) ratio[k] = Math.max(0.05, ratio[k]) ** p.calm;
  return pieceOf(ratio, w, h, p.wide, p.tall);
}
