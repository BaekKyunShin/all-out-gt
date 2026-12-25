/**
 * 붉은 협곡의 좌표(굽기 전용): 웹 메르카토르(EPSG:3857, 점 구름) ↔ UTM 12N(EPSG:26912, 지형·항공사진) ↔ 코스 세계 좌표.
 * UTM은 크뤼거 급수(6차 — 이 폭에서 오차 1mm 아래).
 */
const A = 6378137;
const F = 1 / 298.257222101;
const N = F / (2 - F);
const E = Math.sqrt(F * (2 - F));
/** 자오선 둘레 반지름 × UTM 축척. */
const RM = ((A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64)) * 0.9996;
const ALPHA = [N / 2 - (2 / 3) * N ** 2 + (5 / 16) * N ** 3, (13 / 48) * N ** 2 - (3 / 5) * N ** 3, (61 / 240) * N ** 3];
const BETA = [N / 2 - (2 / 3) * N ** 2 + (37 / 96) * N ** 3, N ** 2 / 48 + N ** 3 / 15, (17 / 480) * N ** 3];
const DELTA = [2 * N - (2 / 3) * N ** 2 - 2 * N ** 3, (7 / 3) * N ** 2 - (8 / 5) * N ** 3, (56 / 15) * N ** 3];
/** 12번 띠의 가운데 자오선. */
const LON0 = (-111 * Math.PI) / 180;
const EAST0 = 500000;

/** 경위도(라디안) → UTM 12N. */
function toUtm(lon: number, lat: number): [e: number, n: number] {
  const s = Math.sin(lat);
  const t = Math.sinh(Math.atanh(s) - E * Math.atanh(E * s));
  const d = lon - LON0;
  const xi = Math.atan2(t, Math.cos(d));
  const eta = Math.atanh(Math.sin(d) / Math.sqrt(1 + t * t));
  let n = xi;
  let e = eta;
  ALPHA.forEach((a, k) => {
    n += a * Math.sin(2 * (k + 1) * xi) * Math.cosh(2 * (k + 1) * eta);
    e += a * Math.cos(2 * (k + 1) * xi) * Math.sinh(2 * (k + 1) * eta);
  });
  return [EAST0 + RM * e, RM * n];
}

function fromUtm(e: number, n: number): [lon: number, lat: number] {
  const xi0 = n / RM;
  const eta0 = (e - EAST0) / RM;
  let xi = xi0;
  let eta = eta0;
  BETA.forEach((b, k) => {
    xi -= b * Math.sin(2 * (k + 1) * xi0) * Math.cosh(2 * (k + 1) * eta0);
    eta -= b * Math.cos(2 * (k + 1) * xi0) * Math.sinh(2 * (k + 1) * eta0);
  });
  const chi = Math.asin(Math.sin(xi) / Math.cosh(eta));
  let lat = chi;
  DELTA.forEach((d, k) => (lat += d * Math.sin(2 * (k + 1) * chi)));
  return [LON0 + Math.atan2(Math.sinh(eta), Math.cos(xi)), lat];
}

export const webToUtm = (x: number, y: number): [e: number, n: number] => toUtm(x / A, 2 * Math.atan(Math.exp(y / A)) - Math.PI / 2);
export function utmToWeb(e: number, n: number): [x: number, y: number] {
  const [lon, lat] = fromUtm(e, n);
  return [A * lon, A * Math.log(Math.tan(Math.PI / 4 + lat / 2))];
}

/** 코스 원점 — src/data/tracks/canyonCourse.json의 origin과 같다. */
export const ORIGIN = { e: 622022.373, n: 4276633.252, y: 1320 };
export const toWorld = (e: number, n: number): [x: number, z: number] => [e - ORIGIN.e, ORIGIN.n - n];
export const toEast = (x: number, z: number): [e: number, n: number] => [ORIGIN.e + x, ORIGIN.n - z];
