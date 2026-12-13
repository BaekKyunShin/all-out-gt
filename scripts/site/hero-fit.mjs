// 첫 화면 띠: 사진마다 차가 왼쪽 아래 글(로고 · 한 줄 · 시작 버튼)과 겹치지 않는지 셈으로 확인한다. node scripts/site/hero-fit.mjs
// 브라우저 없이 site.css의 값(띠 크기, 글 크기, 사진 자리)을 그대로 옮겨 센다. site.css의 #slide-* 값을 바꾸면 여기도 같이 바꾼다.
// 글 너비는 Pretendard 계열 한글 한 자를 약 0.95em으로 잡은 어림값이다(「설치 없이 바로 달리는 무료 3D 레이싱」 ≈ 15.6em).

/** 사진 속 차의 자리(원본에 대한 비율: 왼쪽, 위, 오른쪽, 아래). 사진을 보고 잰 값. */
const SLIDES = {
  // 흰색 부가티(앞 차만. 뒤의 빨간 페라리·파란 차는 오른쪽 끝이라 글과 멀다). 세 장 모두 띠 오른쪽 70%의 같은 틀(D1안과 같다, D3안 1차 검토).
  garage: { nat: [1920, 1080], car: [0.19, 0.333, 0.72, 0.689], box: [0.3, 0.7], pos: [0.1, 0.6], t: 0, s: 1 },
  // 주황색 맥라렌. 같은 틀 안에서 1.3배만 키운다(밀지 않는다).
  // D7안: 노을 속 빨간 람보르기니(뒷모습 3/4). 키우지 않는다.
  dusk: { nat: [1920, 1080], car: [0.48, 0.42, 0.83, 0.7], box: [0.3, 0.7], pos: [0.5, 0.6], t: 0, s: 1 },
  // D7안: 비 오는 밤의 맥라렌(앞의 빨간 차 0.50부터 맥라렌 오른쪽 0.90까지를 차로 친다).
  rain: { nat: [1920, 1080], car: [0.5, 0.44, 0.9, 0.69], box: [0.3, 0.7], pos: [0.5, 0.6], t: 0, s: 1 },
};
const clamp = (lo, v, hi) => Math.min(Math.max(v, lo), hi);
const SIZES = [[1024, 768], [1280, 720], [1280, 800], [1366, 768], [1440, 900], [1536, 864], [1920, 1080], [2560, 1440]];
let bad = 0;
for (const [vw, vh] of SIZES) {
  const W = Math.min(vw, 1440);
  const H = clamp(440, Math.min(0.64 * vh, 0.48 * vw), 640);
  const textLeft = (vw - Math.min(vw, 1328)) / 2 + 24 - (vw - W) / 2;
  const fs = clamp(22, 0.019 * vw, 28);
  const logoW = clamp(280, 0.26 * vw, 400); // site.css .hero__logo img (2차 검토로 키움)
  const textRight = textLeft + Math.max(logoW, 15.6 * fs, 220);
  const textTop = H - (100 + 35.5 + 82 + (16 + fs * 1.28) + logoW * (260 / 799));
  const row = [`${vw}×${vh} 띠 ${W}×${Math.round(H)} 글 x ${Math.round(textLeft)}–${Math.round(textRight)} y ${Math.round(textTop)}–${Math.round(H - 100)}`];
  for (const [name, d] of Object.entries(SLIDES)) {
    const bx = W * d.box[0], bw = W * d.box[1];
    const c = Math.max(bw / d.nat[0], H / d.nat[1]);
    const dw = d.nat[0] * c, dh = d.nat[1] * c;
    const ox = bx + (bw - dw) * d.pos[0], oy = (H - dh) * d.pos[1];
    const cx = bx + bw / 2, cy = H / 2;
    const map = (fx, fy) => [cx + (ox + fx * dw - cx) * d.s + d.t * bw, cy + (oy + fy * dh - cy) * d.s];
    const [x0, y0] = map(d.car[0], d.car[1]);
    const [x1, y1] = map(d.car[2], d.car[3]);
    const [l, t] = map(0, 0), [r, b] = map(1, 1);
    const covered = l <= bx + 0.5 && r >= bx + bw - 0.5 && t <= 0.5 && b >= H - 0.5;
    const gap = x0 - textRight;
    if (gap < 16 || !covered) bad++;
    row.push(`${name} 차 x ${Math.round(x0)}–${Math.round(x1)} y ${Math.round(y0)}–${Math.round(y1)} 글과 ${Math.round(gap)}px${covered ? '' : ' (띠를 다 덮지 못함)'}`);
  }
  console.log(row.join('\n  '));
}
if (bad) {
  console.error(`\n글과 16px 이상 떨어지지 않았거나 띠를 다 덮지 못한 경우: ${bad}`);
  process.exitCode = 1;
}
