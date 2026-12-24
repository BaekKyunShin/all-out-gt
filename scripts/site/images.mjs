// 랜딩 사이트 사진(public/site/*.webp)을 docs의 게임 스크린샷에서 다시 만든다: node scripts/site/images.mjs
// 사진을 새로 찍으면 원본 경로·자르는 칸만 바꾸고 다시 돌린다. 폭마다 따로 만들어 srcset으로 고른다.
// 이름을 주면 그것만 다시 만든다: node scripts/site/images.mjs stadium-car track-city
// 랜딩이 쓰는 사진만 둔다 — 안 쓰게 된 사진은 이 목록과 public/site에서 함께 지운다(2026-12-21 정리).
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';

const OUT = 'public/site';
mkdirSync(OUT, { recursive: true });

/** crop: 원본에서 잘라 낼 칸(없으면 전체). widths: 만들 폭들(원본보다 크게 늘리지 않는다). 높이는 crop 비율을 따른다. quality: 기본 78. */
const JOBS = [
  // 네오 시티 부가티(흰색 부가티 앞모습). 첫 화면 사진이 화면 끝까지 차면서(2026-12-14) 차가 글 뒤로 가지 않게,
  // 02-car-closeup을 오른쪽으로 22% 옮기고 드러난 왼쪽만 같은 장면을 다시 그려 이은 사진을 쓴다(부가티 가로 41~94%).
  { name: 'feature-cars', src: 'docs/screenshots/hero-sunset-city-bugatti-1.jpg', widths: [960, 1280, 1600, 1920, 2560] },
  { name: 'cond-day', src: 'docs/images/coast-day.jpg', widths: [960, 1600] },
  // D3 서킷 띠(크레센트 베이): 출발 전 시네마틱(docs/images/cinematic.jpg)에서 검은 띠와 아래 트랙 제목 카드만 빼고 폭 전체(1600)를 자른 넓은 구도였다.
  // 2026-12-14: 서킷 띠가 화면 끝까지 넓어져, 같은 구도를 3840×972(약 3.95:1)로 다시 찍은 사진으로 바꿨다.
  { name: 'circuit-coast', src: 'docs/screenshots/sunset-coast-banner.jpg', widths: [960, 1600, 2560, 3840] },
  // 유리 빌딩 사이 은색 부가티(04-glass-towers)는 이 사진 하나로 쓴다(따로 glass-towers를 만들지 않는다).
  { name: 'track-city', src: 'docs/screenshots/04-glass-towers.jpg', crop: { left: 0, top: 250, width: 2560, height: 1097 }, widths: [960, 1600, 2560] },
  // 관중석 앞 빨간 람보르기니. 원본 왼쪽에 옛 이름 로고(x 1087px까지)와 「Enter 시작」이 찍혀 있어 오른쪽 1440×810(16:9)만 자른다.
  // 원본 폭이 1440이라 1440까지만(늘려 그리지 않는다).
  { name: 'stadium-car', src: 'docs/screenshots/01-title-logo.jpg', crop: { left: 1120, top: 400, width: 1440, height: 810 }, widths: [960, 1440], quality: 80 },
  // 알프스 밸리 서킷 띠: 후보 열한 장 가운데 사용자가 고른 1번(2026-12-24, 눈 내리는 낮의 베터호른). 자리·카메라는 docs/plans/2026-12-23-alpine-track/landing-candidates.json의 07-snow-peak(원본은 로컬에만 — 아래 주석).
  { name: 'circuit-alpine', src: 'docs/screenshots/landing/snow-alpine-banner.jpg', widths: [960, 1600, 2560, 3840] },
  // D7안(사용자 고름, 2026-12-13): 첫 화면 띠 첫 장(LCP)과 셋째 장. 계기판 없는 2560×1440 화면.
  // docs/screenshots/landing/의 원본은 저장소에 넣지 않는다(로컬에만 둔다). 만들어진 webp만 커밋한다.
  { name: 'sunset-lambo', src: 'docs/screenshots/landing/sunset-coast-lambo-rear-34.jpg', widths: [960, 1280, 1600, 1920, 2560] },
  { name: 'rain-mclaren', src: 'docs/screenshots/landing/hero-night-rain-mclaren.jpg', widths: [960, 1280, 1600, 1920, 2560] },
  // D7안 게임 화면 띠 다섯 장 중 넷(나머지 하나는 stadium-car). 칸이 최대 34vw라 1600까지.
  { name: 'day-lambo-front', src: 'docs/screenshots/landing/front-day-city-lambo.jpg', widths: [960, 1600] },
  { name: 'crowd-straight', src: 'docs/screenshots/landing/grid-sunset-city-crowd.jpg', widths: [960, 1600] },
  { name: 'sunset-lambo-rear', src: 'docs/screenshots/landing/sunset-city-lambo-rear-low.jpg', widths: [960, 1600] },
  { name: 'day-lambo-chase', src: 'docs/screenshots/landing/set-city-lambo-day.jpg', widths: [960, 1600] },
  // 친구 방 초대 안내(휴대폰, site/invite.ts)의 바탕: 대기실에 혼자 선 내 차. 확정한 시안의 사진 그대로.
  { name: 'invite', src: 'lab/plates/room-solo.jpg', widths: [1280, 1920] },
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
