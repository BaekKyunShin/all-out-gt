import { clamp } from '../../core/math';
import { AttrSlot, ClassSlot, HiddenSlot, TextSlot, h, n1, svg } from './dom';
import { formatDriftAngle, gearLabel, speedDigits } from './format';
import {
  DIAL_START_DEG,
  DIAL_SWEEP_DEG,
  arcPath,
  dialAngle,
  polarPoint,
  powerFraction,
  powerTicks,
  redZoneFill,
  rpmFraction,
  shiftLightCount,
  tachScale,
  tachTicks,
  type DialTick,
} from './gauge';
import type { HudState } from './types';

// 회전계 SVG(viewBox 0 0 240 240) 치수: 바깥부터 가는 테 → rpm 띠 → 눈금 → 숫자
const C = 120;
const RIM_R = 113;
const ARC_R = 104;
const TICK_OUT = 96;
const MAJOR_IN = 90;
const MINOR_IN = 93;
const LABEL_R = 80.5;
const TIP_IN = 91;
const TIP_OUT = 113;
const DIAL_END_DEG = DIAL_START_DEG + DIAL_SWEEP_DEG;
/**
 * 부스트(니트로) 게이지: 다이얼 왼쪽 바깥을 따라 휜 세로 호. 왼쪽 아래(215°)에서 왼쪽 위(325°)로 차오른다.
 * 반지름은 다이얼(120) 바깥 — 시프트 램프(위쪽 ±34°)와는 닿지 않는다.
 */
const BOOST_R = 137.5;
const BOOST_FROM_DEG = 215;
const BOOST_TO_DEG = 325;

const LED_COUNT = 10;
/** 리미터 플래그가 프레임마다 깜박여도 경고가 끊기지 않게 붙잡아 두는 시간(초). */
const LIMITER_HOLD = 0.2;

function tickPath(ticks: readonly DialTick[], inner: number): string {
  let d = '';
  for (const t of ticks) {
    const a = polarPoint(C, C, TICK_OUT, dialAngle(t.fraction));
    const b = polarPoint(C, C, inner, dialAngle(t.fraction));
    d += `M${n1(a.x)} ${n1(a.y)}L${n1(b.x)} ${n1(b.y)}`;
  }
  return d;
}

/**
 * 오른쪽 아래 계기: 위쪽 240° rpm 띠(레드라인을 넘은 만큼만 빨강) + 아래 틈의 니트로 띠인 원형 계기.
 * 가운데 속도·기어, 위 테두리를 따라 휜 시프트 램프. 계기는 이 원 하나로 읽힌다(곁다리 계기 없음) — 드리프트 딱지만 미끄러질 때 왼쪽에 잠깐 뜬다.
 */
export class SpeedCluster {
  readonly root: HTMLElement;
  private readonly speedLead: TextSlot;
  private readonly speedValue: TextSlot;
  private readonly gearEl: HTMLDivElement;
  private readonly gear: TextSlot;
  private readonly shiftCue: ClassSlot;
  private readonly fill: AttrSlot;
  private readonly redFill: AttrSlot;
  private readonly tip: AttrSlot;
  private readonly fillPath: SVGPathElement;
  private readonly redzone: SVGPathElement;
  private readonly redFillPath: SVGPathElement;
  private readonly redline: SVGPathElement;
  private readonly ticks: { major: SVGPathElement; minor: SVGPathElement; redMajor: SVGPathElement; redMinor: SVGPathElement };
  private readonly labels: SVGGElement;
  private readonly electric: ClassSlot;
  private readonly leds: HTMLElement[] = [];
  private readonly ledsHidden: HiddenSlot;
  private readonly ledsLimiter: ClassSlot;
  private readonly hot: ClassSlot;
  private readonly nitroGroup: SVGGElement;
  private readonly nitroFill: AttrSlot;
  private readonly nitroActive: ClassSlot;
  private readonly nitroEmpty: ClassSlot;
  private readonly drift: ClassSlot;
  private readonly driftAngle: TextSlot;
  private readonly boostPct: TextSlot;
  private readonly boostEmpty: ClassSlot;
  private dialKey = '';
  /** 레드라인 눈금의 다이얼 위치(0~1). 전기차는 레드존이 없어 1. */
  private redFrac = 1;
  private ledLit = 0;
  private limiterHold = 0;
  private lastGear = 0;

  constructor(parent: HTMLElement) {
    const root = (this.root = h('div', 'hud-cluster', parent));
    this.electric = new ClassSlot(root, 'is-electric');

    const disc = h('div', 'hud-tach hud-panel hud-frost', root);
    this.hot = new ClassSlot(disc, 'is-hot');
    const s = svg('svg', { class: 'hud-tach__svg', viewBox: '0 0 240 240' }, disc);

    svg('path', { class: 'hud-tach__rim', d: arcPath(C, C, RIM_R, DIAL_START_DEG, DIAL_END_DEG) }, s);
    this.redline = svg('path', { class: 'hud-tach__redline', d: '' }, s);
    const full = arcPath(C, C, ARC_R, DIAL_START_DEG, DIAL_END_DEG);
    svg('path', { class: 'hud-tach__track', d: full }, s);
    this.redzone = svg('path', { class: 'hud-tach__redzone', d: '' }, s);
    this.fillPath = svg('path', { class: 'hud-tach__fill', d: full, pathLength: 1000, 'stroke-dasharray': '0 1000' }, s);
    this.fill = new AttrSlot(this.fillPath, 'stroke-dasharray');
    // 레드존 위에 겹쳐, 레드라인을 넘은 만큼만 빨갛게 채운다.
    this.redFillPath = svg('path', { class: 'hud-tach__redfill', d: '', pathLength: 1000, 'stroke-dasharray': '0 1000' }, s);
    this.redFill = new AttrSlot(this.redFillPath, 'stroke-dasharray');
    this.ticks = {
      minor: svg('path', { class: 'hud-tach__tick', d: '' }, s),
      major: svg('path', { class: 'hud-tach__tick is-major', d: '' }, s),
      redMinor: svg('path', { class: 'hud-tach__tick is-red', d: '' }, s),
      redMajor: svg('path', { class: 'hud-tach__tick is-major is-red', d: '' }, s),
    };
    this.labels = svg('g', { class: 'hud-tach__labels' }, s);
    const tip = svg('g', { class: 'hud-tach__tip', transform: `rotate(${DIAL_START_DEG} ${C} ${C})` }, s);
    svg('line', { class: 'hud-tach__tip-edge', x1: C, y1: C - TIP_OUT, x2: C, y2: C - TIP_IN }, tip);
    svg('line', { x1: C, y1: C - TIP_OUT, x2: C, y2: C - TIP_IN }, tip);
    this.tip = new AttrSlot(tip, 'transform');

    const nitro = svg('g', { class: 'hud-nitro' }, s);
    this.nitroGroup = nitro;
    const nitroArc = arcPath(C, C, BOOST_R, BOOST_FROM_DEG, BOOST_TO_DEG);
    svg('path', { class: 'hud-nitro__track', d: nitroArc }, nitro);
    const nitroFill = svg('path', { class: 'hud-nitro__fill', d: nitroArc, pathLength: 1000, 'stroke-dasharray': '0 1000' }, nitro);
    // 10칸으로 나누는 홈
    svg('path', { class: 'hud-nitro__cells', d: nitroArc, pathLength: 100, 'stroke-dasharray': '0.8 9.2', 'stroke-dashoffset': 0.4 }, nitro);
    this.nitroFill = new AttrSlot(nitroFill, 'stroke-dasharray');
    this.nitroActive = new ClassSlot(nitro, 'is-active');
    this.nitroEmpty = new ClassSlot(nitro, 'is-empty');

    const speed = h('div', 'hud-speed hud-num', disc);
    this.speedLead = new TextSlot(h('span', 'hud-speed__lead', speed));
    this.speedValue = new TextSlot(h('span', 'hud-speed__value', speed));
    h('div', 'hud-speed__unit hud-k', disc, 'km/h');
    const gear = h('div', 'hud-gear hud-num', disc);
    this.gearEl = gear;
    this.gear = new TextSlot(gear);
    this.shiftCue = new ClassSlot(gear, 'is-shift');

    // 시프트 램프: 다이얼 위쪽 테두리를 따라 휜 한 줄(위치는 CSS가 --n으로 잡는다).
    const leds = h('div', 'hud-leds', root);
    for (let i = 0; i < LED_COUNT; i++) {
      const led = h('i', '', leds);
      led.style.setProperty('--n', String(i));
      this.leds.push(led);
    }
    this.ledsHidden = new HiddenSlot(leds);
    this.ledsLimiter = new ClassSlot(leds, 'is-limiter');

    // ── 부스트 이름표: 호의 왼쪽 아래 — 남은 양(%) 위에 키캡 + 「부스트」 ──
    const boost = h('div', 'hud-boost', root);
    this.boostPct = new TextSlot(h('span', 'hud-boost__pct hud-num', boost));
    const boostRow = h('span', 'hud-boost__row', boost);
    h('kbd', 'hud-boost__key', boostRow, 'Shift');
    h('span', 'hud-boost__label', boostRow, '부스트');
    this.boostEmpty = new ClassSlot(boost, 'is-empty');

    // ── 계기 왼쪽: 드리프트 딱지(미끄러질 때만, 부스트 호 바깥) ──
    const drift = h('div', 'hud-drift', disc);
    h('span', 'hud-drift__label', drift, 'DRIFT');
    this.driftAngle = new TextSlot(h('span', 'hud-drift__angle hud-num', drift));
    this.drift = new ClassSlot(drift, 'is-on');
  }

  /** 부스트 호의 화면 사각형(드리프트 점수가 날아갈 곳). */
  nitroRect(): DOMRect {
    return this.nitroGroup.getBoundingClientRect();
  }

  /** 드리프트 점수가 니트로로 들어온 순간 아크를 번쩍인다. */
  pulseNitro(): void {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.nitroGroup.animate(
      [
        { filter: 'drop-shadow(0 0 0 rgba(52, 224, 255, 0)) brightness(1)' },
        { filter: 'drop-shadow(0 0 10px rgba(52, 224, 255, 1)) brightness(1.9)', offset: 0.18 },
        { filter: 'drop-shadow(0 0 0 rgba(52, 224, 255, 0)) brightness(1)' },
      ],
      { duration: 720, easing: 'ease-out' },
    );
  }

  /** 올려 변속한 순간: 기어 칸이 튀어 오르며 하얗게, rpm 아크가 함께 번쩍인다. */
  private shiftFlash(): void {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.gearEl.animate(
      [
        { transform: 'scale(1.34)', filter: 'brightness(2.3) drop-shadow(0 0 8px rgba(255, 255, 255, 0.9))' },
        { transform: 'scale(1)', filter: 'brightness(1) drop-shadow(0 0 0 rgba(255, 255, 255, 0))' },
      ],
      { duration: 320, easing: 'cubic-bezier(.2,.9,.25,1)' },
    );
    this.fillPath.animate(
      [{ filter: 'drop-shadow(0 0 9px rgba(255, 255, 255, 1)) brightness(1.7)' }, { filter: 'drop-shadow(0 0 0 rgba(255, 255, 255, 0)) brightness(1)' }],
      { duration: 340, easing: 'ease-out' },
    );
  }

  private rebuildDial(s: HudState): void {
    const scale = tachScale(s.idleRpm, s.redlineRpm);
    const ticks = s.electric ? powerTicks() : tachTicks(scale);
    const pick = (major: boolean, red: boolean): DialTick[] => ticks.filter((t) => t.major === major && t.red === red);
    this.ticks.minor.setAttribute('d', tickPath(pick(false, false), MINOR_IN));
    this.ticks.major.setAttribute('d', tickPath(pick(true, false), MAJOR_IN));
    this.ticks.redMinor.setAttribute('d', tickPath(pick(false, true), MINOR_IN));
    this.ticks.redMajor.setAttribute('d', tickPath(pick(true, true), MAJOR_IN));
    this.labels.replaceChildren();
    for (const t of ticks) {
      if (t.label === undefined) continue;
      const p = polarPoint(C, C, LABEL_R, dialAngle(t.fraction));
      const text = svg('text', { class: t.red ? 'hud-tach__label is-red' : 'hud-tach__label', x: n1(p.x), y: n1(p.y) }, this.labels);
      text.textContent = t.label;
    }
    this.redFrac = s.electric ? 1 : rpmFraction(s.redlineRpm, scale);
    const redFrom = dialAngle(this.redFrac);
    const red = s.electric ? '' : arcPath(C, C, ARC_R, redFrom, DIAL_END_DEG);
    this.redzone.setAttribute('d', red);
    this.redFillPath.setAttribute('d', red);
    this.redline.setAttribute('d', s.electric ? '' : arcPath(C, C, RIM_R, redFrom, DIAL_END_DEG));
    this.electric.set(s.electric);
    this.ledsHidden.set(s.electric);
  }

  update(s: HudState, dt: number): void {
    const key = s.electric ? 'ev' : `${s.idleRpm}:${s.redlineRpm}`;
    if (key !== this.dialKey) {
      this.dialKey = key;
      this.rebuildDial(s);
    }

    const digits = speedDigits(s.speedKmh);
    this.speedLead.set(digits.lead);
    this.speedValue.set(digits.value);
    this.gear.set(gearLabel(s.gear, s.electric));
    if (!s.electric && this.lastGear >= 1 && s.gear > this.lastGear) this.shiftFlash();
    this.lastGear = s.gear;

    const f = s.electric ? powerFraction(s.rpm, s.redlineRpm) : rpmFraction(s.rpm, tachScale(s.idleRpm, s.redlineRpm));
    this.fill.set(`${n1(f * 1000)} 1000`);
    this.redFill.set(`${n1(redZoneFill(f, this.redFrac) * 1000)} 1000`);
    this.tip.set(`rotate(${n1(dialAngle(f))} ${C} ${C})`);

    this.limiterHold = s.limiter ? LIMITER_HOLD : Math.max(0, this.limiterHold - dt);
    const limiter = this.limiterHold > 0;
    const lit = s.electric ? 0 : shiftLightCount(s.rpm, s.idleRpm, s.redlineRpm, LED_COUNT);
    if (lit !== this.ledLit) {
      const [lo, hi] = lit > this.ledLit ? [this.ledLit, lit] : [lit, this.ledLit];
      for (let i = lo; i < hi; i++) this.leds[i]!.classList.toggle('is-on', i < lit);
      this.ledLit = lit;
    }
    this.ledsLimiter.set(limiter);
    this.shiftCue.set(lit === LED_COUNT);
    this.hot.set(limiter);

    const n = clamp(s.nitro, 0, 1);
    this.nitroFill.set(`${n1(n * 1000)} 1000`);
    this.nitroActive.set(s.nitroActive);
    this.nitroEmpty.set(n < 0.02);
    this.boostPct.set(`${Math.round(n * 100)}%`);
    this.boostEmpty.set(n < 0.02);

    // 드리프트 점수 계기가 떠 있으면 각도를 거기서 보여 주므로 이 태그는 접는다.
    const tag = s.drifting && !(s.drift && s.drift.points > 0);
    this.drift.set(tag);
    if (tag) this.driftAngle.set(formatDriftAngle(s.driftAngleDeg));
  }
}
