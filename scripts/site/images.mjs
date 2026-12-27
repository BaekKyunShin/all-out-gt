// 랜딩 사이트 사진(public/site/*.webp)을 docs의 게임 스크린샷에서 다시 만든다: node scripts/site/images.mjs
// 사진을 새로 찍으면 원본 경로·자르는 칸만 바꾸고 다시 돌린다. 폭마다 따로 만들어 srcset으로 고른다.
// 이름을 주면 그것만 다시 만든다: node scripts/site/images.mjs circuit-city day-lambo-front
// 랜딩이 쓰는 사진만 둔다 — 안 쓰게 된 사진은 이 목록과 public/site에서 함께 지운다(2026-12-21 정리).
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';

const OUT = 'public/site';
mkdirSync(OUT, { recursive: true });

/** crop: 원본에서 잘라 낼 칸(없으면 전체). widths: 만들 폭들(원본보다 크게 늘리지 않는다). 높이는 crop 비율을 따른다. quality: 기본 78. */
const JOBS = [
  // 네오 시티 부가티(흰색 부가티 앞모습). 첫 화면 사진이 화면 끝까지 차면서(2026-12-14) 차가 글 뒤로 가지 않게,
  // 02-car-closeup을 오른쪽으로 22% 옮기고 드러난 왼쪽만 같은 장면을 다시 그려 이은 사진을 쓴다(부가티 가로 41~94%).
  // 왼쪽 아래 노면에 전조등이 비친 밝은 자국은 누른다: 랜딩에서는 그늘에 묻히지만 게임 로딩 화면(2026-12-25부터 이 사진으로도 선다)에서 로고 밑 얼룩으로 보인다.
  { name: 'feature-cars', src: 'docs/screenshots/hero-sunset-city-bugatti-1.jpg', pool: { left: 0, top: 0.745, right: 0.5, level: 42 }, widths: [960, 1280, 1600, 1920, 2560] },
  // 조작법 옆: 노을 진 알프스의 접전(시안 12장 가운데 5인 검토 1위, 사용자 고름 2026-12-26). 계기판은 이 크기에서 읽히지 않고 산과 노을을 가려 뺐다. 하늘의 옅은 색 변화가 기본 품질에서는 네모나게 뭉쳐 90으로 둔다. 값은 docs/plans/2026-12-26-guide-photo/shots.json.
  { name: 'guide-battle', src: 'docs/screenshots/landing/guide-alpine-battle.jpg', widths: [960, 1600], quality: 90 },
  // D3 서킷 띠(크레센트 베이): 출발 전 시네마틱(docs/images/cinematic.jpg)에서 검은 띠와 아래 트랙 제목 카드만 빼고 폭 전체(1600)를 자른 넓은 구도였다.
  // 2026-12-14: 서킷 띠가 화면 끝까지 넓어져, 같은 구도를 3840×972(약 3.95:1)로 다시 찍은 사진으로 바꿨다.
  { name: 'circuit-coast', src: 'docs/screenshots/sunset-coast-banner.jpg', widths: [960, 1600, 2560, 3840] },
  // 네오 시티 서킷 띠: 비 오는 밤의 GT-R(사용자 고름, 2026-12-25). 차가 띠 아래 그늘에 묻히지 않게 위쪽 빌딩을 300px 버린다.
  { name: 'circuit-city', src: 'docs/screenshots/landing/city-rain-gtr.jpg', crop: { left: 0, top: 300, width: 2560, height: 1097 }, widths: [960, 1600, 2560] },
  // 알프스 밸리 서킷 띠: 후보 열한 장 가운데 사용자가 고른 1번(2026-12-24, 눈 내리는 낮의 베터호른). 자리·카메라는 docs/plans/2026-12-23-alpine-track/landing-candidates.json의 07-snow-peak(원본은 로컬에만 — 아래 주석).
  { name: 'circuit-alpine', src: 'docs/screenshots/landing/snow-alpine-banner.jpg', widths: [960, 1600, 2560, 3840] },
  // 레드 캐니언 서킷 띠: 후보 다섯 장 가운데 사용자가 고른 4번(2026-12-26, 노을 진 쌍둥이 바위탑과 노란 812). 값은 docs/plans/2026-12-25-canyon-track/band-shots.json의 4-twin-towers, 위아래로 가운데보다 살짝 위(48.2%)를 자른다. 하늘이 넓어 기본 품질에서는 옅은 색 변화가 네모나게 뭉친다 → 86.
  { name: 'circuit-canyon', src: 'docs/screenshots/landing/sunset-canyon-towers.jpg', crop: { left: 0, top: 555, width: 3840, height: 972 }, widths: [960, 1600, 2560, 3840], quality: 86 },
  // docs/screenshots/landing/의 원본은 저장소에 넣지 않는다(메인 체크아웃에만 둔다). 만들어진 webp만 커밋한다.
  // 2026-12-25에 새로 찍은 사진의 차·자리·카메라 값은 docs/plans/2026-12-25-landing-photos/에 있다.
  // 첫 화면 띠의 첫 장(LCP)과 셋째 장. 계기판 없는 2560×1440 화면.
  { name: 'sunset-lambo', src: 'docs/screenshots/sunset-coast-lambo-rear-34.jpg', widths: [960, 1280, 1600, 1920, 2560] },
  { name: 'alpine-amg', src: 'docs/screenshots/landing/hero-alpine-amg-side.jpg', widths: [960, 1280, 1600, 1920, 2560] },
  // 게임 화면 띠 일곱 장(사용자 고름 — 협곡의 두 장은 2026-12-26, 나머지는 2026-12-25). 칸이 최대 34vw라 1600까지. 노을 911은 왼쪽 전조등 얼룩과 아래 노면을 버리고 자른다.
  { name: 'sunset-alpine-porsche', src: 'docs/screenshots/landing/alpine-sunset-porsche.jpg', crop: { left: 440, top: 0, width: 1824, height: 1026 }, widths: [960, 1600] },
  { name: 'day-lambo-front', src: 'docs/screenshots/front-day-city-lambo.jpg', widths: [960, 1600] },
  { name: 'snow-alpine-bmw', src: 'docs/screenshots/landing/alpine-snow-bmw.jpg', widths: [960, 1600] },
  { name: 'sunset-coast-mazda', src: 'docs/screenshots/landing/coast-sunset-mazda.jpg', widths: [960, 1600] },
  { name: 'day-city-battle', src: 'docs/screenshots/landing/city-day-battle.jpg', widths: [960, 1600] },
  // 협곡의 두 장: 값은 docs/plans/2026-12-25-canyon-track/landing-shots.json의 D-gallery-ferrari-night · E-gallery-taycan-day.
  { name: 'night-canyon-ferrari', src: 'docs/screenshots/landing/canyon-night-ferrari.jpg', widths: [960, 1600] },
  { name: 'day-canyon-taycan', src: 'docs/screenshots/landing/canyon-day-taycan.jpg', widths: [960, 1600] },
  // 친구 방 초대 안내(휴대폰, site/invite.ts)의 바탕: 대기실에 혼자 선 내 차. 확정한 시안의 사진 그대로.
  { name: 'invite', src: 'lab/plates/room-solo.jpg', widths: [1280, 1920] },
];

const WARM = [1.08, 1, 0.88];
/**
 * 노면의 밝은 빛 자국을 둘레 노면 밝기(level, 0~255)로 누른다: 크게 흐린 밝기로 나눠 노면 결은 남기고 빛만 빼고, 푸르스름한 빛도 둘레의 따뜻한 노면 색(WARM)으로 돌린다.
 * 칸은 원본 비율(left·top·right, 아래는 끝까지)이고 위와 오른쪽 가장자리는 서서히 풀린다. 이미 어두운 곳은 그대로 둔다.
 */
async function flattenPool(src, { left, top, right, level }) {
  const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const glow = await sharp(src).greyscale().blur(w * 0.012).raw().toBuffer();
  const ease = (v) => ((v = Math.min(1, Math.max(0, v))), v * v * (3 - 2 * v));
  for (let y = Math.floor(top * h); y < h; y++) {
    for (let x = Math.floor(left * w); x < right * w; x++) {
      const i = y * w + x;
      const k = ease((y / h - top) / 0.05) * ease((right - x / w) / 0.04);
      const lit = k * (1 - Math.min(1, level / Math.max(1, glow[i])));
      for (let c = 0; c < 3; c++) data[i * 3 + c] = Math.min(255, data[i * 3 + c] * (1 - lit) * (1 + lit * (WARM[c] - 1)));
    }
  }
  return sharp(data, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}
const only = new Set(process.argv.slice(2));

for (const job of JOBS) {
  if (only.size && !only.has(job.name)) continue;
  const src = job.pool ? await flattenPool(job.src, job.pool) : job.src;
  for (const w of job.widths) {
    let img = sharp(src);
    if (job.crop) img = img.extract(job.crop);
    const file = `${OUT}/${job.name}-${w}.webp`;
    await img.resize({ width: w }).webp({ quality: job.quality ?? 78, effort: 6 }).toFile(file);
    console.log(file);
  }
}
