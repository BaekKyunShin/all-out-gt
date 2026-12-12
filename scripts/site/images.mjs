// 랜딩 사이트 사진(public/site/*.webp)을 docs의 게임 스크린샷에서 다시 만든다: node scripts/site/images.mjs
// 사진을 새로 찍으면 원본 경로·자르는 칸만 바꾸고 다시 돌린다. 폭마다 따로 만들어 srcset으로 고른다.
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';

const OUT = 'public/site';
mkdirSync(OUT, { recursive: true });

/** crop: 원본에서 잘라 낼 칸(없으면 전체). widths: 만들 폭들. 높이는 crop 비율을 따른다. */
const JOBS = [
  { name: 'hero-night-rain', src: 'docs/screenshots/05-night-rain.jpg', widths: [1280, 1920, 2560] },
  // 세로 화면(휴대폰)용 3:4 — 차가 가운데 오게 가운데를 자른다.
  { name: 'hero-night-rain-portrait', src: 'docs/screenshots/05-night-rain.jpg', crop: { left: 740, top: 0, width: 1080, height: 1440 }, widths: [720, 1080] },
  { name: 'feature-cars', src: 'docs/screenshots/02-car-closeup.jpg', widths: [960, 1600] },
  { name: 'feature-race', src: 'docs/images/hero.jpg', widths: [960, 1600] },
  { name: 'cond-sunset', src: 'docs/screenshots/03-sunset-coast.jpg', widths: [960, 1600] },
  { name: 'cond-day', src: 'docs/images/coast-day.jpg', widths: [960, 1600] },
  { name: 'cond-night-rain', src: 'docs/images/city-night-rain.jpg', widths: [960, 1600] },
  // 서킷 카드는 21:9. 해안은 출발 전 시네마틱에서 위아래 검은 띠와 트랙 제목 카드를 빼고 하늘·바다만 자른다(원본이 작아 1440까지).
  { name: 'track-coast', src: 'docs/images/cinematic.jpg', crop: { left: 300, top: 115, width: 980, height: 420 }, widths: [960, 1440] },
  { name: 'track-city', src: 'docs/screenshots/04-glass-towers.jpg', crop: { left: 0, top: 250, width: 2560, height: 1097 }, widths: [960, 1600] },
];

for (const job of JOBS) {
  for (const w of job.widths) {
    let img = sharp(job.src);
    if (job.crop) img = img.extract(job.crop);
    const file = `${OUT}/${job.name}-${w}.webp`;
    await img.resize({ width: w }).webp({ quality: 78, effort: 6 }).toFile(file);
    console.log(file);
  }
}
