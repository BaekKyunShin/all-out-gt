// 첫 화면 띠: 사진마다 차가 왼쪽 아래 글(로고 · 한 줄 · 시작 버튼)과 겹치지 않는지 셈으로 확인한다. node scripts/site/hero-fit.mjs
// 브라우저 없이 site.css의 값(띠 크기, 글 크기, 사진 자리)을 그대로 옮겨 센다. site.css의 #slide-* 값을 바꾸면 여기도 같이 바꾼다.
// 글 너비는 Pretendard 계열 한글 한 자를 약 0.95em으로 잡은 어림값이다(「설치 없이 바로 달리는 무료 3D 레이싱」 ≈ 15.6em).

// 2026-12-14부터 사진은 띠 전체(좌우 끝까지)를 덮고, 글 쪽(왼쪽)만 .band__shade 그라데이션으로 어둡게 한다(포르자 호라이즌·GT7식).
// 그래서 차가 글 밑으로 들어와도 글은 읽힌다(대비 5.5:1 이상 — e2e/site.spec.ts가 사진마다 잰다). 이 셈은 차가 글과 겹치는지 알려 주고,
// under: true인 사진(차가 어두운 쪽에 걸쳐도 된다고 정한 것)은 실패로 치지 않는다.
/** 사진 속 차의 자리(원본에 대한 비율: 왼쪽, 위, 오른쪽, 아래). 사진을 보고 잰 값. */
const SLIDES = {
  // 흰색 부가티(앞 차만. 뒤의 빨간 페라리·파란 차는 오른쪽 끝이라 글과 멀다). 세 장 모두 띠 오른쪽 70%의 같은 틀(D1안과 같다, D3안 1차 검토).
  // 2026-12-14: 원본을 오른쪽으로 22% 옮긴 사진(hero-sunset-city-bugatti-1). 부가티 가로 41~94%.
  // 1920px까지는 글과 30px 이상 떨어진다. 2560px 이상에서는 앞 범퍼 끝이 글 오른쪽 끝에 27~142px 걸치지만
  // 어둡게 깐 쪽이라 글 대비는 18:1이 넘는다(scripts로 합성해 잼) → 허용.
  garage: { nat: [2560, 1440], car: [0.41, 0.333, 0.94, 0.689], pos: [0.5, 0.6], under: true },
  // D7안: 노을 속 빨간 람보르기니(뒷모습 3/4).
  dusk: { nat: [1920, 1080], car: [0.48, 0.42, 0.83, 0.7], pos: [0.5, 0.6] },
  // 맑은 알프스 밸리의 노란 메르세데스 AMG(옆모습, 2026-12-25).
  alpine: { nat: [2560, 1440], car: [0.515, 0.495, 0.915, 0.677], pos: [0.5, 0.6] },
};
const clamp = (lo, v, hi) => Math.min(Math.max(v, lo), hi);
const SIZES = [[1024, 768], [1280, 720], [1280, 800], [1366, 768], [1440, 900], [1536, 864], [1600, 900], [1920, 1080], [1920, 1200], [2560, 1080], [2560, 1440], [3440, 1440], [3840, 2160],
  // 실제 브라우저 창(주소창·작업 표시줄을 뺀 높이). 검토: 모니터 해상도만 세서 낮은 창에서 띠가 튀는 문제를 놓쳤다.
  [1366, 657], [1441, 700], [1536, 730], [1920, 969], [2560, 1289]];
let bad = 0;
for (const [vw, vh] of SIZES) {
  // 띠는 화면 끝까지(2026-12-13). 1440보다 넓으면 높이 공식이 바뀐다(site.css @media (min-width: 1441px) .band).
  const W = vw;
  const H = vw > 1440 ? clamp(440, Math.min(0.64 * vh, Math.max(640, 0.34 * vw)), 860) : clamp(440, Math.min(0.64 * vh, 0.48 * vw), 640);
  const textLeft = (vw - Math.min(vw, 1328)) / 2 + 24;
  const fs = clamp(22, 0.019 * vw, 28);
  const logoW = clamp(280, 0.26 * vw, 400); // site.css .hero__logo img (2차 검토로 키움)
  const textRight = textLeft + Math.max(logoW, 15.6 * fs, 220);
  const textTop = H - (100 + 35.5 + 82 + (16 + fs * 1.28) + logoW * (260 / 799));
  const row = [`${vw}×${vh} 띠 ${W}×${Math.round(H)} 글 x ${Math.round(textLeft)}–${Math.round(textRight)} y ${Math.round(textTop)}–${Math.round(H - 100)}`];
  for (const [name, d] of Object.entries(SLIDES)) {
    // 사진은 띠 전체를 cover로 덮는다(object-position 50% 60%, site.css .slide__img).
    const c = Math.max(W / d.nat[0], H / d.nat[1]);
    const dw = d.nat[0] * c, dh = d.nat[1] * c;
    const ox = (W - dw) * d.pos[0], oy = (H - dh) * d.pos[1];
    const map = (fx, fy) => [ox + fx * dw, oy + fy * dh];
    const [x0, y0] = map(d.car[0], d.car[1]);
    const [x1, y1] = map(d.car[2], d.car[3]);
    const gap = x0 - textRight;
    if (gap < 16 && !d.under) bad++;
    const note = gap < 16 ? (d.under ? ' (어두운 글 쪽에 걸침, 허용)' : ' (글과 겹침)') : '';
    row.push(`${name} 차 x ${Math.round(x0)}–${Math.round(x1)} y ${Math.round(y0)}–${Math.round(y1)} 글과 ${Math.round(gap)}px${note}`);
  }
  console.log(row.join('\n  '));
}
if (bad) {
  console.error(`\n글과 16px 이상 떨어지지 않은 경우: ${bad}`);
  process.exitCode = 1;
}
