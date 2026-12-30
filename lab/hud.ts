import '../src/ui/styles/fonts';
import '../src/ui/styles/global.css';
import '../src/ui/kit/kit.css';
import { DEG, TAU, clamp, wrapAngle } from '../src/core/math';
import { DriftScore } from '../src/sim/race/drift';
import { SKILL_LABEL, SkillChain, type SkillKind } from '../src/sim/race/skillChain';
import { CinemaOverlay } from '../src/ui/hud/Cinema';
import { ControlsHint } from '../src/ui/hud/ControlsHint';
import { Hud, type HudState, type MinimapMarker, type NotifyKind, type ResultRow, type SectorColor, type StandingRow } from '../src/ui/hud/Hud';
import { outcomeView, rivalOutcomeView } from '../src/app/challengeOutcome';
import { FIRST_RUN_NOTE } from '../src/app/challengeMode';
import type { SubmitResult } from '../src/save/ghostStore';
import { retryKeyLabel } from '../src/ui/kit/platform';
import { PromptBar, type Prompt } from '../src/ui/kit/promptBar';

// HUD 확인용: 가짜 경기(속도·기어·랩·순위)를 돌려 HUD·결과표·시네마틱 자막을 움직인다.
// 주소 옵션: ?t=초(그 시점까지 빨리 감기) &pause(멈춤) &ev(전기차) &track=proving(실제 트랙) &juice(니어미스·추월·체인 자동 시연)
//            &bg=snow(밝은 눈 장면 — 흰 바탕 위 가독성) &show=results|podium|title|finish|lights|hint|stuck|wrong(그 화면으로 바로 연다 — 끝 둘은 막혔을 때 · 거꾸로 달릴 때)
//            &notag(드라이버 약칭·팀 색 없이 차 이름만 — 게임이 값을 안 줄 때의 순위표·결과표)
//            &bars=0.55(레터박스 두께를 그 값으로 — 결승 연출 뒤 결과표가 뜬 상태 확인: show=results&bars=0.55)
//            &challenge=ahead|behind|first(기록 도전 HUD: 타워·차이 딱지/첫 판 메모·반투명한 차 이름표와 미니맵 고리·조작 안내의 다시 시작 키)
//              + &show=intro(처음 안내 카드) | cr-first | cr-best | cr-close | cr-slower | cr-tie | cr-carbest | cr-carfirst | cr-unsaved | cr-better | cr-unknown(결과 판)
//                | cr-first-rank(첫 기록 + 숫자 없는 순위 줄 두 줄 + 안내 — 가장 긴 내 기록 판)
//                | hint-big(카운트다운 큰 조작 안내)
//              + &tag=0.8(이름표 크기, 0이면 숨김) &retry=Backspace(다시 시작 키캡 글자, 기본은 이 컴퓨터 기준) &gd=40(미니맵 고리: 몇 m 앞)
//              + &show=hold | hold-rival(출발 붙잡기 1초 넘음 — 「내 기록을 불러오는 중」 / 「상대 기록을 불러오는 중」)
//              + &rival=<닉네임>(상대와 겨루는 판 — 1-c: 이름표·타워 아래 줄 「목표」 자리에 그 닉네임, 결과 판은 상대와 견줌. 값 없이 쓰면 「새벽질주」)
//                + &show=cr-rival-win(이김 + 내 신기록 + 순위 줄) | cr-rival-tie | cr-rival-close | cr-rival-lose
//                  | cr-rival-close-best(거의 + 내 신기록 — 제목 + 안내) | cr-rival-lose-best(짐 + 내 신기록 — 보라 판 「내 최고 기록 경신」 + 줄인 양)
//                  | cr-rival-lose-first(짐 + 이 코스 첫 기록 — 제목 「첫 기록」, 안내 줄 없음 + 순위 줄)
//                예: ?challenge=ahead&rival=번개(2자) · &rival=오늘도한계를넘는드라이버(12자) · &rival=차이&show=cr-rival-lose(줄 이름과 같은 닉네임)
//            &room=<상태>(친구 방 주행 · 결승 · 결과 시안 — lab/hudRoom.ts. 값 없이 ?room이면 상태 목록, &pause = 멈춘 화면, &after = 채워진 뒤)
// 키: Space 멈춤, 1 정보 알림, 2 신기록, 3 경고, 4 드리프트 중 벽 충돌, E 전기차 전환
//     5 니어미스, 6 추월, 7 슬립스트림 추월, 8 체인 끊김(충돌), 9 슬립스트림 켜기/끄기
//     0 결과표(4위 → 우승 → 끔), L 출발 신호등, T 타이틀 카드, F 결승 자막, H 조작 안내
//     (challenge) I 안내 카드 켜고 끄기, B 결과 판(첫 기록 → 신기록 → 아깝게 → 못 깸 → 같은 시각 → 이 차로 가장 빠름 → 그 차로 첫 판(제목 없음) → 저장 못 함 → 직전보다 빨라짐
//                 → 첫 기록인지 모름(목표를 모르고 출발 — 제목 없이 이번 시각 + 순위 줄) → 상대 판 여섯(이김·같음·거의·짐·거의+신기록·짐+신기록) → 끔)
// 콘솔: lab.override = { limiter: true, rpm: 8000 } 처럼 상태를 덮어쓸 수 있다. lab.rows·lab.sectors로 순위표·섹터 색도.

const params = new URLSearchParams(location.search);
const G = 9.81;
const VMAX = 288 / 3.6;
const IDLE = 900;
const REDLINE = 8000;
const GEAR_TOP_KMH = [70, 108, 146, 186, 230, 290];

interface Loop {
  xs: Float64Array;
  zs: Float64Array;
  ds: number;
  startIndex: number;
}

/** 별 모양 극좌표 곡선(자기 교차 없음)을 1m 간격으로 다시 뽑은 가짜 서킷. */
function fakeTrack(): Loop {
  const px: number[] = [];
  const pz: number[] = [];
  const N = 20000;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * TAU;
    const r = 430 * (1 + 0.26 * Math.cos(2 * a) + 0.12 * Math.sin(3 * a + 0.6) + 0.06 * Math.cos(5 * a));
    px.push(Math.cos(a) * r);
    pz.push(Math.sin(a) * r * 0.8);
  }
  const cum = [0];
  for (let i = 1; i <= N; i++) cum.push(cum[i - 1]! + Math.hypot(px[i]! - px[i - 1]!, pz[i]! - pz[i - 1]!));
  const count = Math.floor(cum[N]!);
  const xs = new Float64Array(count);
  const zs = new Float64Array(count);
  for (let k = 0, j = 0; k < count; k++) {
    while (cum[j + 1]! < k) j++;
    const t = (k - cum[j]!) / (cum[j + 1]! - cum[j]!);
    xs[k] = px[j]! + (px[j + 1]! - px[j]!) * t;
    zs[k] = pz[j]! + (pz[j + 1]! - pz[j]!) * t;
  }
  return { xs, zs, ds: 1, startIndex: 0 };
}

async function loadTrack(): Promise<Loop> {
  if (params.get('track') !== 'proving') return fakeTrack();
  const [{ TRACKS }, { buildTrack }] = await Promise.all([import('../src/data/tracks'), import('../src/sim/track/track')]);
  const def = TRACKS[0]!;
  const t = buildTrack(def.layout);
  return {
    xs: t.px.subarray(0, t.count),
    zs: t.pz.subarray(0, t.count),
    ds: t.spacing,
    startIndex: Math.round(def.startS / t.spacing) % t.count,
  };
}

/** 곡률로 코너 속도를 정하고 앞뒤로 제동·가속 한계를 걸어 랩 속도 곡선을 만든다. */
function speedProfile(loop: Loop): { v: Float64Array; yaw: Float64Array; kappa: Float64Array } {
  const { xs, zs, ds } = loop;
  const n = xs.length;
  const yaw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    yaw[i] = Math.atan2(xs[b]! - xs[a]!, zs[b]! - zs[a]!);
  }
  const kappa = new Float64Array(n);
  const w = Math.max(1, Math.round(12 / ds));
  for (let i = 0; i < n; i++) kappa[i] = wrapAngle(yaw[(i + w) % n]! - yaw[(i - w + n) % n]!) / (2 * w * ds);
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.min(VMAX, Math.sqrt((1.3 * G) / Math.max(Math.abs(kappa[i]!), 1e-6)));
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 2 * n - 1; k >= 0; k--) {
      const i = k % n;
      v[i] = Math.min(v[i]!, Math.sqrt(v[(i + 1) % n]! ** 2 + 2 * 1.15 * G * ds));
    }
    for (let k = 0; k < 2 * n; k++) {
      const i = k % n;
      const acc = 0.62 * G * (1 - v[i]! / VMAX) + 0.6;
      v[(i + 1) % n] = Math.min(v[(i + 1) % n]!, Math.sqrt(v[i]! ** 2 + 2 * acc * ds));
    }
  }
  return { v, yaw, kappa };
}

interface Rival {
  dist: number;
  pace: number;
  v: number;
}

/** 결정적인 가짜 경기. 같은 t면 같은 화면이 나온다. */
class FakeRace {
  readonly totalLaps = 3;
  electric = params.has('ev');
  t = 0;
  s = 0;
  v = 0;
  lap = 1;
  lapStart = 0;
  gear = 1;
  rpm = IDLE;
  limiter = false;
  nitro = 1;
  nitroActive = false;
  drifting = false;
  driftAngle = 0;
  gLong = 0;
  gLat = 0;
  bestLapMs: number | undefined;
  lastLapMs: number | undefined;
  private limiterTime = 0;
  private bestTrace: Float64Array | null = null;
  private readonly trace: Float64Array;
  private traceAt = 0;
  private readonly rivals: Rival[];
  private readonly length: number;
  private readonly prof: ReturnType<typeof speedProfile>;
  private readonly loop: Loop;

  constructor(loop: Loop) {
    this.loop = loop;
    this.prof = speedProfile(loop);
    this.length = loop.xs.length * loop.ds;
    this.trace = new Float64Array(loop.xs.length).fill(Number.NaN);
    const grid = [48, 36, 24, 12, -12, -24, -36];
    const pace = [0.955, 0.972, 0.985, 0.997, 1.002, 0.99, 0.978];
    this.rivals = grid.map((d, i) => ({ dist: d, pace: pace[i]!, v: 0 }));
  }

  private index(s: number): number {
    const n = this.loop.xs.length;
    return ((Math.floor(s / this.loop.ds) % n) + n) % n;
  }

  step(dt: number, notify: ((text: string, kind: NotifyKind) => void) | null): void {
    this.t += dt;
    const i = this.index(this.s);
    const kappa = this.prof.kappa[i]!;
    const pace = 1 + 0.02 * Math.sin(this.s / 190 + this.lap * 1.7) - (this.lap === 1 ? 0.008 : 0);
    const target = this.prof.v[i]! * pace;
    const kmh = this.v * 3.6;

    // 니트로: 긴 직선에서 쓰고 코너·드리프트에서 채운다.
    const straight = Math.abs(kappa) < 0.0025;
    if (this.nitroActive) this.nitroActive = straight && this.nitro > 0.03 && kmh > 120;
    else this.nitroActive = straight && this.nitro > 0.35 && kmh > 150;
    this.drifting = Math.abs(kappa) > 1 / 80 && kmh > 70;
    this.driftAngle = this.drifting ? Math.sign(kappa) * (16 + 18 * (0.5 + 0.5 * Math.sin(this.t * 1.7))) : 0;
    this.nitro = clamp(this.nitro + (this.nitroActive ? -0.2 : this.drifting ? 0.15 : 0.035) * dt, 0, 1);

    const accMax = (0.62 * G * (1 - this.v / VMAX) + 0.8) * (this.nitroActive ? 1.35 : 1);
    const prev = this.v;
    this.v = target > this.v ? Math.min(target, this.v + accMax * dt) : Math.max(target, this.v - 1.2 * G * dt);

    // 기어: 2→3단은 일부러 잠깐 리미터에 붙인다(시프트 램프 깜박임 확인용).
    this.limiter = false;
    if (this.electric) {
      this.gear = 1;
      this.rpm = (this.v * 3.6 * 16000) / 300;
    } else {
      const top = GEAR_TOP_KMH[this.gear - 1]!;
      if (this.gear < GEAR_TOP_KMH.length && this.v * 3.6 >= top * 0.99) {
        if (this.gear === 2 && this.limiterTime < 0.4) {
          this.limiterTime += dt;
          this.v = Math.min(this.v, (top * 0.995) / 3.6);
          this.limiter = true;
        } else {
          this.gear++;
          this.limiterTime = 0;
        }
      } else if (this.gear > 1 && this.v * 3.6 < GEAR_TOP_KMH[this.gear - 2]! * 0.7) {
        this.gear--;
      }
      this.rpm = this.limiter ? REDLINE : Math.max(IDLE, ((this.v * 3.6) / GEAR_TOP_KMH[this.gear - 1]!) * REDLINE);
    }
    this.gLong = dt > 0 ? (this.v - prev) / dt / G : 0;
    this.gLat = (this.v * this.v * kappa) / G;

    this.s += this.v * dt;
    const lapMs = (this.t - this.lapStart) * 1000;
    const now = this.index(this.s);
    while (this.traceAt !== now) {
      this.traceAt = (this.traceAt + 1) % this.trace.length;
      this.trace[this.traceAt] = lapMs;
    }
    if (this.s >= this.length) this.finishLap(lapMs, notify);

    // 상대 차도 같은 가속 한계로 출발해 순위가 자연스럽게 바뀐다.
    for (const r of this.rivals) {
      const goal = this.prof.v[this.index(r.dist)]! * r.pace * (1 + 0.015 * Math.sin(r.dist / 150 + r.pace * 40));
      const acc = 0.62 * G * (1 - r.v / VMAX) + 0.8;
      r.v = goal > r.v ? Math.min(goal, r.v + acc * dt) : Math.max(goal, r.v - 1.2 * G * dt);
      r.dist += r.v * dt;
    }
  }

  private finishLap(lapMs: number, notify: ((text: string, kind: NotifyKind) => void) | null): void {
    this.s -= this.length;
    this.lapStart = this.t - (this.s / Math.max(this.v, 1));
    const improved = this.bestLapMs !== undefined && lapMs < this.bestLapMs;
    if (this.bestLapMs === undefined || improved) {
      this.bestLapMs = lapMs;
      this.bestTrace = this.trace.slice();
    }
    this.lastLapMs = lapMs;
    if (improved) notify?.('NEW BEST LAP', 'record');
    this.lap++;
    if (this.lap > this.totalLaps) {
      // 데모는 끝없이 돈다: 결승 후 순위를 다시 세운다.
      notify?.('FINISH', 'info');
      this.lap = 1;
      const base = this.progress();
      this.rivals.forEach((r, k) => (r.dist = base + [48, 36, 24, 12, -12, -24, -36][k]!));
    } else {
      notify?.(this.lap === this.totalLaps ? 'FINAL LAP' : `LAP ${this.lap}/${this.totalLaps}`, 'info');
    }
  }

  private progress(): number {
    return (this.lap - 1) * this.length + this.s;
  }

  state(): HudState {
    const lapTimeMs = (this.t - this.lapStart) * 1000;
    const best = this.bestTrace?.[this.index(this.s)];
    const me = this.progress();
    return {
      speedKmh: this.v * 3.6,
      gear: this.gear,
      rpm: this.rpm,
      idleRpm: this.electric ? 0 : IDLE,
      redlineRpm: this.electric ? 16000 : REDLINE,
      electric: this.electric,
      limiter: this.limiter,
      nitro: this.nitro,
      nitroActive: this.nitroActive,
      gLong: this.gLong,
      gLat: this.gLat,
      drifting: this.drifting,
      driftAngleDeg: this.driftAngle,
      lap: this.lap,
      totalLaps: this.totalLaps,
      lapTimeMs,
      bestLapMs: this.bestLapMs,
      lastLapMs: this.lastLapMs,
      deltaMs: best !== undefined && Number.isFinite(best) ? lapTimeMs - best : undefined,
      position: 1 + this.rivals.filter((r) => r.dist > me).length,
      totalCars: this.rivals.length + 1,
    };
  }

  markers(): MinimapMarker[] {
    const at = (dist: number, kind: MinimapMarker['kind']): MinimapMarker => {
      const i = this.index(dist);
      return { x: this.loop.xs[i]!, z: this.loop.zs[i]!, yaw: this.prof.yaw[i]!, kind };
    };
    return [...this.rivals.map((r) => at(r.dist, 'rival')), at(this.s, 'player')];
  }

  /** 기록 도전: 반투명한 차는 &gd=미터 앞(기본 40 m, 음수면 뒤 — 미니맵 고리 확인용). */
  ghostMarker(): MinimapMarker {
    const i = this.index(this.s + Number(params.get('gd') ?? 40));
    return { x: this.loop.xs[i]!, z: this.loop.zs[i]!, yaw: this.prof.yaw[i]!, kind: 'ghost' };
  }

  curvature(): number {
    return this.prof.kappa[this.index(this.s + 60)]!;
  }

  /** 순위표 줄: 진행 거리 순, 선두와의 차는 지금 속도로 어림한 시간. */
  standings(): StandingRow[] {
    const me = this.progress();
    const cars: { id: string; name: string; dist: number; who?: Rider }[] = [
      { id: 'player', name: PLAYER.car, dist: me },
      ...this.rivals.map((r, i) => ({ id: `r${i}`, name: RIDERS[i]!.car, dist: r.dist, who: RIDERS[i]! })),
    ];
    cars.sort((a, b) => b.dist - a.dist);
    const lead = cars[0]!.dist;
    const pace = Math.max(20, this.v);
    return cars.map((c, i) => ({
      id: c.id,
      position: i + 1,
      name: c.name,
      ...(c.who && TAGGED ? { tag: c.who.tag, color: c.who.color } : {}),
      gapMs: ((lead - c.dist) / pace) * 1000,
      isPlayer: c.id === 'player',
    }));
  }
}

interface Rider {
  brand: string;
  car: string;
  driver: string;
  tag: string;
  color: string;
}

/** ?notag: 드라이버 약칭·팀 색을 넘기지 않는다(게임이 아직 값을 채우지 않을 때의 화면). */
const TAGGED = !params.has('notag');
const PLAYER = { brand: 'Porsche', car: '911 GT3 RS' };
/**
 * 가짜 상대 7명: 게임처럼 같은 차종이 여러 대(약칭·팀 색이 없으면 구별이 안 되는 경우).
 * 팀 색에는 게임의 어두운 색 둘(남색 NORDIK #0b3d91 · 보라 MERIDIAN #5b2a86)을 넣어 둔다 — 띠 밝기 바닥(teamColor.ts) 확인용.
 */
const RIDERS: Rider[] = [
  { brand: 'Porsche', car: 'Taycan Turbo GT', driver: 'Kai Velasco', tag: 'VEL', color: '#ff8a1f' },
  { brand: 'Audi', car: 'R8 V10 performance', driver: 'Mira Novak', tag: 'NOV', color: '#19c8b9' },
  { brand: 'Nissan', car: 'GT-R NISMO', driver: 'Ren Okabe', tag: 'OKA', color: '#e8344c' },
  { brand: 'Porsche', car: 'Taycan Turbo GT', driver: 'Jonas Hale', tag: 'HAL', color: '#0b3d91' },
  { brand: 'Nissan', car: 'GT-R NISMO', driver: 'Sofia Brandt', tag: 'BRA', color: '#f2e24a' },
  { brand: 'Audi', car: 'R8 V10 performance', driver: 'Theo Lindqvist', tag: 'LIN', color: '#c7ccd4' },
  { brand: 'Nissan', car: 'GT-R NISMO', driver: 'Aya Sato', tag: 'SAT', color: '#5b2a86' },
];

/** 결과표 견본(4위 완주 / 우승): 8대, 마지막은 미완주. */
function sampleResults(win: boolean): ResultRow[] {
  const times = [262463, 265662, 266195, 266729, 268030, 271884, 329001, undefined];
  const bests = [82447, 85619, 86068, 86708, 86990, 87412, 88120, undefined];
  const order: (Rider | null)[] = [...RIDERS];
  order.splice(win ? 0 : 3, 0, null);
  return order.map((who, i) => ({
    position: i + 1,
    name: who ? `${who.brand} ${who.car}` : `${PLAYER.brand} ${PLAYER.car}`,
    ...(who && TAGGED ? { driver: who.driver, tag: who.tag, color: who.color } : {}),
    timeMs: times[i],
    bestLapMs: bests[i],
    isPlayer: who === null,
  }));
}

// ── 배경: 해 질 녘 도로를 대충 그린 가짜 게임 화면(유리 패널 흐림·대비 확인용) ──
function drawScene(g: CanvasRenderingContext2D, W: number, H: number, travel: number, bend: number, snow: boolean): void {
  drawDusk(g, W, H, travel, bend);
  if (!snow) return;
  // 눈 오는 낮: 하늘·노면이 거의 흰색이 되게 덮는다(HUD가 가장 읽기 어려운 바탕).
  g.fillStyle = 'rgba(232, 236, 240, 0.86)';
  g.fillRect(0, 0, W, H);
}

/** 기록 도전: 앞서 달리는 반투명한 차(차가운 흰빛 실루엣 — 실제 모습은 lab/ghost.html). 이름표 꼬리 끝 자리를 돌려준다. */
function drawGhost(g: CanvasRenderingContext2D, W: number, H: number, scale: number): { x: number; y: number } {
  // 이름표 크기 → 거리(15 m = 1 … 120 m = 0.6) → 원근: 플레이어 차(카메라 약 7 m 앞, 폭 0.2W·바닥 0.83H)에 견준 크기·높이.
  const d = 15 + ((1 - scale) / 0.4) * 105;
  const k = 7 / d;
  const hy = H * 0.46;
  const cw = W * 0.2 * k;
  const ch = cw * 0.36;
  const cx = W * 0.5 + W * 0.05 * k;
  const bottom = hy + (H * 0.83 - hy) * k;
  g.save();
  g.globalAlpha = 0.34;
  g.fillStyle = '#e8f0ff';
  g.beginPath();
  g.roundRect(cx - cw / 2, bottom - ch, cw, ch, ch * 0.25);
  g.fill();
  g.fillRect(cx - cw * 0.53, bottom - ch * 1.18, cw * 1.06, ch * 0.12);
  g.globalAlpha = 0.8;
  g.strokeStyle = '#f4f7ff';
  g.lineWidth = Math.max(1, W / 1200);
  g.stroke();
  g.globalAlpha = 0.9;
  g.shadowColor = 'rgba(255, 60, 70, 0.8)';
  g.shadowBlur = 30 * k;
  g.fillStyle = '#ff5a64';
  g.fillRect(cx - cw * 0.46, bottom - ch * 0.72, cw * 0.3, ch * 0.1);
  g.fillRect(cx + cw * 0.16, bottom - ch * 0.72, cw * 0.3, ch * 0.1);
  g.restore();
  return { x: cx, y: bottom - ch * 1.3 };
}

function drawDusk(g: CanvasRenderingContext2D, W: number, H: number, travel: number, bend: number): void {
  const hy = H * 0.46;
  const sky = g.createLinearGradient(0, 0, 0, hy);
  sky.addColorStop(0, '#060a14');
  sky.addColorStop(0.5, '#18203a');
  sky.addColorStop(0.82, '#55304a');
  sky.addColorStop(1, '#e07a55');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, hy);
  const sun = g.createRadialGradient(W * 0.64, hy, 0, W * 0.64, hy, H * 0.55);
  sun.addColorStop(0, 'rgba(255, 176, 112, 0.6)');
  sun.addColorStop(1, 'rgba(255, 120, 80, 0)');
  g.fillStyle = sun;
  g.fillRect(0, 0, W, hy);
  // 도시 실루엣과 창문 불빛(고정 시드)
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let x = -20; x < W; ) {
    const w = (30 + rnd() * 70) * (W / 1920);
    const h = (20 + rnd() * rnd() * 190) * (H / 1080);
    g.fillStyle = '#0b0f19';
    g.fillRect(x, hy - h, w + 1, h);
    g.fillStyle = 'rgba(255, 214, 140, 0.55)';
    for (let k = 0; k < h / 9; k++) if (rnd() > 0.82) g.fillRect(x + rnd() * w, hy - rnd() * h, 2, 2);
    x += w;
  }
  const ground = g.createLinearGradient(0, hy, 0, H);
  ground.addColorStop(0, '#1b1d24');
  ground.addColorStop(1, '#060709');
  g.fillStyle = ground;
  g.fillRect(0, hy, W, H - hy);
  // 원근 도로: 아래로 갈수록 넓게, 먼 쪽은 bend만큼 휜다.
  for (let y = hy + 1; y < H; y += 2) {
    const p = (y - hy) / (H - hy);
    const depth = 1 / p;
    const cx = W / 2 + bend * W * 0.32 * (1 - p) ** 2;
    const half = p * W * 0.62;
    const band = Math.floor(depth * 1.6 + travel) % 2 === 0;
    g.fillStyle = band ? '#24262d' : '#202228';
    g.fillRect(cx - half, y, half * 2, 2);
    g.fillStyle = band ? '#c8202f' : '#e9e9ee';
    g.fillRect(cx - half - half * 0.06, y, half * 0.06, 2);
    g.fillRect(cx + half, y, half * 0.06, 2);
    if (Math.floor(depth * 0.9 + travel * 0.6) % 2 === 0) {
      g.fillStyle = 'rgba(240, 240, 245, 0.75)';
      g.fillRect(cx - half * 0.012, y, half * 0.024, 2);
    }
  }
  // 플레이어 차 뒷모습
  const cw = W * 0.2;
  const ch = cw * 0.36;
  const carX = W / 2 - cw / 2;
  const carY = H * 0.83 - ch;
  g.fillStyle = '#0d0f14';
  g.beginPath();
  g.roundRect(carX, carY, cw, ch, ch * 0.25);
  g.fill();
  g.fillRect(carX - cw * 0.03, carY - ch * 0.18, cw * 1.06, ch * 0.12);
  g.shadowColor = 'rgba(255, 30, 50, 0.9)';
  g.shadowBlur = 24;
  g.fillStyle = '#ff2a3c';
  g.fillRect(carX + cw * 0.04, carY + ch * 0.28, cw * 0.3, ch * 0.1);
  g.fillRect(carX + cw * 0.66, carY + ch * 0.28, cw * 0.3, ch * 0.1);
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(0, 0, 0, 0.55)';
  g.fillRect(carX + cw * 0.08, carY + ch, cw * 0.84, ch * 0.18);
}

/** 섹터 색 견본(보라 = 전체 최고, 초록 = 내 최고, 아직 안 지난 섹터). */
const SECTORS = ['purple', 'green', null] as const;

async function main(): Promise<void> {
  const loop = await loadTrack();
  const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas')!;
  const ctx = canvas.getContext('2d')!;
  const resize = (): void => {
    canvas.width = Math.round(innerWidth * devicePixelRatio);
    canvas.height = Math.round(innerHeight * devicePixelRatio);
  };
  resize();
  addEventListener('resize', resize);

  const uiRoot = document.querySelector<HTMLElement>('#ui-root')!;
  const hud = new Hud(uiRoot);
  const cinema = new CinemaOverlay(uiRoot);
  const hint = new ControlsHint(uiRoot);
  cinema.setTitle({ name: 'Neo City Circuit', nameKo: '네오 시티 서킷', lengthKm: 3.36, laps: 3, cars: 8, timeOfDay: 'sunset', weather: 'clear' });
  const snow = params.get('bg') === 'snow';
  hud.setTrack({ xs: loop.xs, zs: loop.zs }, loop.startIndex);
  const race = new FakeRace(loop);
  const ff = Number(params.get('t') ?? 0);
  for (let t = 0; t < ff; t += 1 / 60) race.step(1 / 60, null);

  // 드리프트 계기: 가짜 경기의 미끄럼각으로 실제 점수 규칙을 돌린다.
  const drift = new DriftScore();
  // 스킬 체인: 실제 체인 규칙에 가짜 기술(니어미스·추월)을 넣는다.
  const chain = new SkillChain();
  const lab = {
    hud,
    cinema,
    hint,
    race,
    drift,
    chain,
    slip: 0,
    wallHit: false,
    paused: params.has('pause'),
    override: {} as Partial<HudState>,
    /** 순위표·섹터 색을 덮어쓴다(없으면 가짜 경기의 순위). */
    rows: null as StandingRow[] | null,
    sectors: SECTORS as readonly SectorColor[],
  };
  (window as unknown as { lab: typeof lab }).lab = lab;
  let side: 'left' | 'right' = 'left';
  const skill = (kind: SkillKind, points: number): void => {
    chain.add(kind, points);
    hud.chainLink({ label: SKILL_LABEL[kind], points });
  };
  const nearMiss = (): void => {
    side = side === 'left' ? 'right' : 'left';
    skill('nearMiss', 620);
    hud.nearMiss(side, 0.7);
  };
  const overtake = (slipstream: boolean): void => {
    skill(slipstream ? 'slipstreamPass' : 'overtake', slipstream ? 1500 : 800);
    hud.overtake(slipstream ? 'Taycan Turbo GT' : 'GT-R NISMO', slipstream);
  };
  // 결과 화면의 조작 안내 줄(게임에서는 메뉴가 그린다): 같은 자리에 견본을 놓아 레터박스·결과표와 겹치지 않는지 본다.
  const prompts = new PromptBar(uiRoot);
  prompts.el.style.cssText = 'position:absolute;left:var(--safe-x);bottom:var(--safe-y);z-index:20;color:var(--paper);font-weight:600;font-size:var(--fs-16);display:none';
  const retryKey = params.get('retry') ?? retryKeyLabel();
  // 결과 판 맨 아래의 단추와 같은 셋(게임에서는 메뉴의 결과 화면이 둘 다에 놓는다)
  const actions: Prompt[] = [
    { keys: [retryKey], label: '다시 시작' },
    { keys: ['M'], label: '트랙·차 바꾸기' },
    { keys: ['Esc'], label: '메뉴로' },
  ];
  prompts.set(actions);
  // 결과표: 4위 → 우승 → 끔. 게임처럼 결승 자막만 걷고 레터박스 두께는 그대로 둔다(결과표가 떠 있는 동안 띠를 걷는 것은 CSS).
  let resultStep = 0;
  const results = (step: number): void => {
    resultStep = step % 3;
    hud.setCinema(resultStep > 0);
    prompts.el.style.display = resultStep === 0 ? 'none' : '';
    if (resultStep === 0) hud.hideResults();
    else {
      cinema.hideFinish();
      hud.showResults(sampleResults(resultStep === 2), undefined, { position: resultStep === 2 ? 1 : 4, total: 8, subtitle: '네오 시티 서킷 · 3랩 · 노을 · 맑음' });
      hud.setResultActions(actions);
    }
  };
  // 출발 신호등: 1초에 하나씩 5개가 켜졌다 꺼지며 GO
  let lightsT = -1;
  // 타이틀 카드·결승 자막(레터박스와 함께)
  let titleOn = false;
  let finishOn = false;
  const title = (on: boolean): void => {
    titleOn = on;
    hud.setVisible(!on);
    cinema.update({ letterbox: on ? 1 : 0, title: on ? 1 : 0, fade: 0, skippable: on });
  };
  const finish = (on: boolean): void => {
    finishOn = on;
    hud.setCinema(on);
    cinema.update({ letterbox: on ? 0.55 : 0, title: 0, fade: 0, skippable: false });
    if (on) cinema.showFinish(1, 8, '4:22.463', '1:22.447');
    else cinema.hideFinish();
  };
  // ── 기록 도전 ──
  const challenge = params.get('challenge');
  const tagScale = Number(params.get('tag') ?? 1);
  /** 상대와 겨루는 판(1-c): 그 닉네임. 겨루는 기록은 아래 target(1:32.410) 그대로. */
  const rivalName = params.has('rival') ? params.get('rival') || '새벽질주' : undefined;
  if (challenge) {
    hud.setSolo(true);
    hint.setRetryKey(retryKey);
    hud.setOpponentName(rivalName);
    const target = { bestLapMs: 92410, lastLapMs: 93105 };
    if (challenge === 'first') hud.setLapNote(FIRST_RUN_NOTE);
    lab.override =
      challenge === 'first'
        ? { bestLapMs: undefined, lastLapMs: undefined, deltaMs: undefined }
        : { ...target, deltaMs: challenge === 'behind' ? 310 : -420 };
  }
  const submit = (o: Partial<SubmitResult>): SubmitResult => ({ newBest: false, carBest: false, prevBestMs: undefined, prevCarBestMs: undefined, ...o });
  /** 결과 판의 상대(상대 판이 아니어도 cr-rival-…로 열면 이 이름). */
  const RIVAL = { name: rivalName ?? '새벽질주', lapMs: 92410 };
  const OUTCOMES = [
    outcomeView(submit({ newBest: true, carBest: true }), 92410),
    outcomeView(submit({ newBest: true, carBest: true, prevBestMs: 92410, prevCarBestMs: 92410 }), 91990),
    outcomeView(submit({ prevBestMs: 92410, prevCarBestMs: 92410 }), 92490),
    outcomeView(submit({ prevBestMs: 92410, prevCarBestMs: 92410 }), 93734),
    outcomeView(submit({ prevBestMs: 92410, prevCarBestMs: 92410 }), 92410),
    outcomeView(submit({ carBest: true, prevBestMs: 92410, prevCarBestMs: 95612 }), 95200),
    outcomeView(submit({ carBest: true, prevBestMs: 92410 }), 95200),
    outcomeView(submit({ prevBestMs: 92410 }), 91990, false),
    outcomeView(submit({ prevBestMs: 92410, prevCarBestMs: 92410 }), 93734, true, 94084),
    // 목표를 모르고 출발한 판(이 PC 사본이 서버 「내 기록」을 못 받음): 서버에 더 빠른 기록이 있어 순위 그대로 — 숫자만
    { ...outcomeView(submit({ newBest: true, carBest: true }), 92410, true, undefined, true), online: { kind: 'rank' as const, rank: 12, prevRank: 12, total: 1284, lapMs: 92410 } },
    // 상대(1:32.410)와 견준 판(1-c 설계 2-5): 이김 + 내 신기록(내 이전 최고 1:32.790 → 순위 줄) · 같음 · 거의(+0.180) · 짐(+1.324)
    {
      ...rivalOutcomeView(submit({ newBest: true, carBest: true, prevBestMs: 92790, prevCarBestMs: 92790 }), 91990, RIVAL),
      online: { kind: 'rank' as const, rank: 12, prevRank: 37, total: 1284, lapMs: 91990 },
    },
    rivalOutcomeView(submit({ prevBestMs: 91200, prevCarBestMs: 91200 }), 92410, RIVAL),
    rivalOutcomeView(submit({ prevBestMs: 91200, prevCarBestMs: 91200 }), 92590, RIVAL),
    rivalOutcomeView(submit({ prevBestMs: 91200, prevCarBestMs: 91200 }), 93734, RIVAL),
    // 거의 · 짐 + 내 신기록(내 이전 최고보다 0.800 빠름): 거의는 제목 + 안내, 제목 없는 짐은 보라 판 「내 최고 기록 경신」 + 줄인 양(사용자 결정 2026-12-21)
    {
      ...rivalOutcomeView(submit({ newBest: true, carBest: true, prevBestMs: 93390, prevCarBestMs: 93390 }), 92590, RIVAL),
      online: { kind: 'rank' as const, rank: 14, prevRank: 37, total: 1284, lapMs: 92590 },
    },
    {
      ...rivalOutcomeView(submit({ newBest: true, carBest: true, prevBestMs: 94534, prevCarBestMs: 94534 }), 93734, RIVAL),
      online: { kind: 'rank' as const, rank: 30, prevRank: 37, total: 1284, lapMs: 93734 },
    },
    // 짐 + 이 코스 첫 기록: 제목 「첫 기록」(판 없는 흰 글자), 안내 줄 없음 + 순위 줄(처음 진입)
    { ...rivalOutcomeView(submit({ newBest: true, carBest: true }), 93734, RIVAL), online: { kind: 'rank' as const, rank: 30, total: 1284, lapMs: 93734 } },
    // 가장 긴 내 기록 판: 첫 기록 + 숫자 없는 순위 줄 두 줄(못 올림) + 안내 「다음 판부터 …」
    { ...outcomeView(submit({ newBest: true, carBest: true }), 92410), online: { kind: 'failed' as const } },
  ];
  /** show=cr-… 이름 → OUTCOMES 차례. */
  const OUTCOME_SHOW: Record<string, number> = {
    'cr-first': 0,
    'cr-best': 1,
    'cr-close': 2,
    'cr-slower': 3,
    'cr-tie': 4,
    'cr-carbest': 5,
    'cr-carfirst': 6,
    'cr-unsaved': 7,
    'cr-better': 8,
    'cr-unknown': 9,
    'cr-rival-win': 10,
    'cr-rival-tie': 11,
    'cr-rival-close': 12,
    'cr-rival-lose': 13,
    'cr-rival-close-best': 14,
    'cr-rival-lose-best': 15,
    'cr-rival-lose-first': 16,
    'cr-first-rank': 17,
  };
  let introOn = false;
  const intro = (on: boolean): void => {
    introOn = on;
    if (on) hud.showChallengeIntro(retryKey, () => (introOn = false));
    else hud.hideChallengeIntro();
  };
  // 결과 판: 게임처럼 주행 HUD는 그대로 두고(기록 도전 결승은 연출 없음 — setCinema를 쓰지 않는다)
  // 메뉴 결과 화면의 조작 안내 줄 견본을 같은 자리에 둔다.
  let outcomeStep = -1;
  const outcome = (step: number): void => {
    outcomeStep = step >= OUTCOMES.length ? -1 : step;
    prompts.el.style.display = outcomeStep >= 0 ? '' : 'none';
    if (outcomeStep < 0) hud.hideResults();
    else {
      hud.showChallengeResult(OUTCOMES[outcomeStep]!);
      hud.setResultActions(actions);
    }
  };

  const bars = Number(params.get('bars') ?? 0);
  if (bars > 0) cinema.update({ letterbox: bars, title: 0, fade: 0, skippable: false });
  switch (params.get('show')) {
    case 'results':
      results(1);
      break;
    case 'podium':
      results(2);
      break;
    case 'title':
      title(true);
      break;
    case 'finish':
      finish(true);
      break;
    case 'lights':
      lightsT = 0;
      break;
    case 'hint':
      hint.setVisible(true);
      break;
    case 'stuck':
      hint.setLayout('stuck');
      break;
    case 'wrong':
      hint.setLayout('wrong');
      hud.setWarning('WRONG WAY');
      break;
    case 'hint-big':
      hint.setLayout('big');
      break;
    case 'intro':
      intro(true);
      break;
    case 'hold':
    case 'hold-rival':
      hud.setHoldNote(true, params.get('show') === 'hold-rival' ? 'rival' : 'mine');
      break;
    default: {
      const step = OUTCOME_SHOW[params.get('show') ?? ''];
      if (step !== undefined) outcome(step);
    }
  }
  addEventListener('keydown', (e) => {
    if (e.code === 'Space') lab.paused = !lab.paused;
    else if (e.key === '0') results(resultStep + 1);
    else if (e.code === 'KeyL') lightsT = 0;
    else if (e.code === 'KeyT') title(!titleOn);
    else if (e.code === 'KeyF') finish(!finishOn);
    else if (e.code === 'KeyH') hint.setVisible(!hint.visible);
    else if (challenge && e.code === 'KeyI') intro(!introOn);
    else if (challenge && e.code === 'KeyB') outcome(outcomeStep + 1);
    else if (e.key === '1') hud.notify('FINAL LAP');
    else if (e.key === '2') hud.notify('NEW BEST LAP', 'record');
    else if (e.key === '3') hud.notify('WRONG WAY', 'warning');
    else if (e.key === '4') lab.wallHit = true;
    else if (e.key === '5') nearMiss();
    else if (e.key === '6') overtake(false);
    else if (e.key === '7') overtake(true);
    else if (e.key === '8') chain.break();
    else if (e.key === '9') lab.slip = lab.slip > 0 ? 0 : 0.7;
    else if (e.key === 'e') race.electric = !race.electric;
  });
  // ?juice: 니어미스 → 추월 → 슬립스트림 → 슬립스트림 추월 → 니어미스 → (4초 뒤 확정)를 10초마다 되풀이한다.
  const script: [number, () => void][] = [
    [0.5, nearMiss],
    [1.6, () => overtake(false)],
    [2.4, () => (lab.slip = 0.7)],
    [4.2, () => (lab.slip = 0)],
    [4.4, () => overtake(true)],
    [5.3, nearMiss],
  ];
  let juiceT = 0;

  let travel = 0;
  let last = performance.now();
  let last0 = last;
  const frame = (now: number): void => {
    const dt = lab.paused ? 0 : Math.min(0.05, (now - last) / 1000);
    last = now;
    if (dt > 0) race.step(dt, (text, kind) => hud.notify(text, kind));
    travel += race.v * dt * 0.08;
    drawScene(ctx, canvas.width, canvas.height, travel, clamp(race.curvature() * 60, -1, 1), snow);
    if (challenge && tagScale > 0) {
      const at = drawGhost(ctx, canvas.width, canvas.height, tagScale);
      hud.setGhostTag({ x: at.x / devicePixelRatio, y: at.y / devicePixelRatio, scale: tagScale });
    }
    // 출발 신호등은 멈춰 있어도 실제 시간으로 흐른다.
    const real = Math.min(0.05, (now - last0) / 1000);
    last0 = now;
    if (lightsT >= 0) {
      lightsT += real;
      const counting = lightsT < 5.6;
      hud.setStart(Math.min(5, Math.floor(lightsT) + 1), counting, real);
      if (lightsT > 7) lightsT = -1;
    }
    // 멈춘 동안에도 HUD 보간(리미터 붙잡기 등)은 마저 진행되게 한 프레임 시간을 넘긴다.
    if (dt > 0) {
      drift.update(dt, race.driftAngle * DEG, race.v, lab.wallHit);
      lab.wallHit = false;
      if (drift.lastEvent) hud.driftEvent(drift.lastEvent);
      if (params.has('juice')) {
        const prev = juiceT;
        juiceT = (juiceT + dt) % 10;
        for (const [at, act] of script) if ((prev < at && juiceT >= at) || (juiceT < prev && at <= juiceT)) act();
      }
      chain.update(dt, drift.active);
      if (chain.lastEvent) hud.chainEvent(chain.lastEvent);
    }
    hud.setStandings(lab.rows ?? race.standings(), lab.sectors);
    // 기록 도전은 혼자 달린다: 상대 대신 반투명한 차 고리(플레이어 아래 층).
    const markers = challenge ? [race.ghostMarker(), race.markers().at(-1)!] : race.markers();
    hud.update({ ...race.state(), drift, chain, slipstream: lab.slip, ...lab.override }, markers, dt || 1 / 60);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

if (params.has('room')) void import('./hudRoom').then((m) => m.roomLab());
else void main();
