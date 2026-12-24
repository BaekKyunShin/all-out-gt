const MINUS = '−';
const PLUS_MINUS = '±';

/** 랩 시간 "m:ss.mmm". 지나지 않은 시간을 보여 주지 않도록 반올림 대신 버린다. */
export function formatLapTime(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '--:--.---';
  const t = Math.floor(Math.max(0, ms));
  const min = Math.floor(t / 60000);
  const sec = Math.floor(t / 1000) % 60;
  const milli = t % 1000;
  return `${min}:${String(sec).padStart(2, '0')}.${String(milli).padStart(3, '0')}`;
}

function hundredths(ms: number): number {
  return Math.round(Math.abs(ms) / 10);
}

/** 화면에 보이는(0.01초 반올림) 값 기준의 부호. 음수 = 베스트보다 빠름. */
export function deltaSign(ms: number): -1 | 0 | 1 {
  if (hundredths(ms) === 0) return 0;
  return ms < 0 ? -1 : 1;
}

/** 베스트 대비 차이 "+0.42" / "−1.20". 0은 부호 없이 "±0.00". */
export function formatDelta(ms: number): string {
  const h = hundredths(ms);
  const sign = deltaSign(ms);
  const prefix = sign < 0 ? MINUS : sign > 0 ? '+' : PLUS_MINUS;
  return `${prefix}${Math.floor(h / 100)}.${String(h % 100).padStart(2, '0')}`;
}

/** 속도를 세 자리로 맞추고 앞의 0(흐리게 표시)과 실제 숫자로 나눈다. */
export function speedDigits(kmh: number): { lead: string; value: string } {
  const value = String(Math.round(Math.abs(kmh)));
  return { lead: '0'.repeat(Math.max(0, 3 - value.length)), value };
}

export function gearLabel(gear: number, electric: boolean): string {
  if (gear < 0) return 'R';
  if (gear === 0) return 'N';
  return electric ? 'D' : String(gear);
}

export function formatDriftAngle(deg: number): string {
  return `${Math.round(Math.abs(deg))}°`;
}

/** 드리프트 점수 "1,234"(정수, 세 자리마다 쉼표). */
export function formatPoints(points: number): string {
  return String(Math.round(Math.max(0, points))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 이 아래의 드리프트는 알리지 않는다: 차끼리 부딪혀 0.5초쯤 미끄러진 것까지 「DRIFT +1」로 뜬다. 부스트는 그대로 찬다. */
export const DRIFT_MIN = 50;

const DRIFT_GRADES: readonly [number, string][] = [
  [5000, 'LEGENDARY DRIFT'],
  [2000, 'INSANE DRIFT'],
  [800, 'GREAT DRIFT'],
  [300, 'GOOD DRIFT'],
];

/** 확정된 드리프트 점수에 붙이는 등급 이름. */
export function driftGrade(points: number): string {
  for (const [min, name] of DRIFT_GRADES) if (points >= min) return name;
  return 'DRIFT';
}
