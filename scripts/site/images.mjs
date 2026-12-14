// 랜딩 사이트 사진(public/site/*.webp)을 docs의 게임 스크린샷에서 다시 만든다: node scripts/site/images.mjs
// 사진을 새로 찍으면 원본 경로·자르는 칸만 바꾸고 다시 돌린다. 폭마다 따로 만들어 srcset으로 고른다.
// 이름을 주면 그것만 다시 만든다: node scripts/site/images.mjs stadium-car city-street
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';

const OUT = 'public/site';
mkdirSync(OUT, { recursive: true });

/** crop: 원본에서 잘라 낼 칸(없으면 전체). widths: 만들 폭들(원본보다 크게 늘리지 않는다). 높이는 crop 비율을 따른다. quality: 기본 78. */
const JOBS = [
  { name: 'hero-night-rain', src: 'docs/screenshots/05-night-rain.jpg', widths: [1280, 1920, 2560] },
  // 세로 화면(휴대폰)용 3:4 — 차가 가운데 오게 가운데를 자른다.
  { name: 'hero-night-rain-portrait', src: 'docs/screenshots/05-night-rain.jpg', crop: { left: 740, top: 0, width: 1080, height: 1440 }, widths: [720, 1080] },
  // 네오 시티 부가티(흰색 부가티 앞모습). 첫 화면 사진이 화면 끝까지 차면서(2026-12-14) 차가 글 뒤로 가지 않게,
  // 02-car-closeup을 오른쪽으로 22% 옮기고 드러난 왼쪽만 같은 장면을 다시 그려 이은 사진을 쓴다(부가티 가로 41~94%).
  { name: 'feature-cars', src: 'docs/screenshots/hero-sunset-city-bugatti-1.jpg', widths: [960, 1280, 1600, 1920, 2560] },
  { name: 'feature-race', src: 'docs/images/hero.jpg', widths: [960, 1600] },
  { name: 'cond-sunset', src: 'docs/screenshots/03-sunset-coast.jpg', widths: [960, 1600, 1920, 2560] },
  { name: 'cond-day', src: 'docs/images/coast-day.jpg', widths: [960, 1600] },
  { name: 'cond-night-rain', src: 'docs/images/city-night-rain.jpg', widths: [960, 1600] },
  // 서킷 카드는 21:9. 해안은 출발 전 시네마틱에서 위아래 검은 띠와 트랙 제목 카드를 빼고 하늘·바다만 자른다(원본이 작아 1440까지).
  { name: 'track-coast', src: 'docs/images/cinematic.jpg', crop: { left: 300, top: 115, width: 980, height: 420 }, widths: [960, 1440] },
  // D3 서킷 띠(크레센트 베이): 같은 시네마틱에서 검은 띠와 아래 트랙 제목 카드만 빼고 폭 전체(1600)를 자른다. 첫 화면 장(가운데 980px)과 다른 넓은 구도.
  // 2026-12-14: 서킷 띠가 화면 끝까지 넓어져, 같은 구도를 3840×972(약 3.95:1)로 다시 찍은 사진으로 바꿨다.
  { name: 'circuit-coast', src: 'docs/screenshots/sunset-coast-banner.jpg', widths: [960, 1600, 2560, 3840] },
  // 유리 빌딩 사이 은색 부가티(04-glass-towers)는 이 사진 하나로 쓴다(따로 glass-towers를 만들지 않는다).
  { name: 'track-city', src: 'docs/screenshots/04-glass-towers.jpg', crop: { left: 0, top: 250, width: 2560, height: 1097 }, widths: [960, 1600, 2560] },
  // 변형 시안용(HUD 없는 화면): 낮의 도심 서킷을 위에서 본 장면.
  { name: 'city-street', src: 'docs/screenshots/07-city-detail.jpg', widths: [960, 1600, 2560], quality: 80 },
  // 관중석 앞 빨간 람보르기니. 원본 왼쪽에 옛 이름 로고(x 1087px까지)와 「Enter 시작」이 찍혀 있어 오른쪽 1440×810(16:9)만 자른다.
  // 원본 폭이 1440이라 1440까지만(늘려 그리지 않는다).
  { name: 'stadium-car', src: 'docs/screenshots/01-title-logo.jpg', crop: { left: 1120, top: 400, width: 1440, height: 810 }, widths: [960, 1440], quality: 80 },
  // D7안(사용자 고름, 2026-12-13): 첫 화면 띠 첫 장(LCP)과 셋째 장. 계기판 없는 2560×1440 화면.
  // docs/screenshots/landing/의 원본은 저장소에 넣지 않는다(로컬에만 둔다). 만들어진 webp만 커밋한다.
  { name: 'sunset-lambo', src: 'docs/screenshots/landing/sunset-coast-lambo-rear-34.jpg', widths: [960, 1280, 1600, 1920, 2560] },
  { name: 'rain-mclaren', src: 'docs/screenshots/landing/hero-night-rain-mclaren.jpg', widths: [960, 1280, 1600, 1920, 2560] },
  // D7안 게임 화면 띠 다섯 장 중 넷(나머지 하나는 stadium-car). 칸이 최대 34vw라 1600까지.
  { name: 'day-lambo-front', src: 'docs/screenshots/landing/front-day-city-lambo.jpg', widths: [960, 1600] },
  { name: 'crowd-straight', src: 'docs/screenshots/landing/grid-sunset-city-crowd.jpg', widths: [960, 1600] },
  { name: 'sunset-lambo-rear', src: 'docs/screenshots/landing/sunset-city-lambo-rear-low.jpg', widths: [960, 1600] },
  { name: 'day-lambo-chase', src: 'docs/screenshots/landing/set-city-lambo-day.jpg', widths: [960, 1600] },
];
const only = new Set(process.argv.slice(2));

for (const job of JOBS) {
  if (only.size && !only.has(job.name)) continue;
  for (const w of job.widths) {
    let img = sharp(job.src);
    if (job.crop) img = img.extract(job.crop);
    const file = `${OUT}/${job.name}-${w}.webp`;
    await img.resize({ width: w }).webp({ quality: job.quality ?? 78, effort: 6 }).toFile(file);
    console.log(file);
  }
}
