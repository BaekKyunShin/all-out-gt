import './drift-meter.css';
import { clamp } from '../../core/math';
import { AttrSlot, ClassSlot, TextSlot, h, n1, svg } from './dom';
import { DRIFT_MIN, driftGrade, formatDriftAngle, formatPoints } from './format';
import { flightDelta, n2, popFlightFrames } from './popFlight';
import type { DriftHudEvent, DriftHudState } from './types';

/** 'DRIFT FAILED'를 띄워 두는 시간(초). */
const FAIL_HOLD = 1.2;
/** +점수가 튀어나와 니트로 게이지까지 날아가는 시간(ms). */
const POP_MS = 1500;
/** 날아가기 시작하는 시점(0~1). 그 전에는 제자리에서 보여 준다. */
const FLY_FROM = 0.48;
const FLY_SAMPLES = 8;

export interface DriftMeterLinks {
  /** +점수가 날아갈 곳(니트로 게이지)의 화면 사각형. 없으면 제자리에서 사라진다. */
  target: () => DOMRect | null;
  /** +점수가 게이지에 닿았을 때. */
  arrive: () => void;
}

/**
 * 화면 위 가운데 드리프트 계기: 쌓이는 점수, 배수(×1~×5)와 다음 배수까지의 고리, 미끄럼각, 확정까지 남은 여유 막대.
 * 확정되면 큰 +점수가 니트로 게이지로 날아가고, 벽에 부딪혀 잃으면 빨간 DRIFT FAILED가 잠깐 뜬다.
 */
export class DriftMeter {
  private readonly links: DriftMeterLinks;
  private readonly body: HTMLDivElement;
  private readonly badge: HTMLDivElement;
  private readonly flash: HTMLElement;
  private readonly pop: HTMLDivElement;
  private readonly popGrade: HTMLSpanElement;
  private readonly popGain: HTMLSpanElement;
  private readonly live: ClassSlot;
  private readonly failed: ClassSlot;
  private readonly draining: ClassSlot;
  private readonly combo: AttrSlot;
  private readonly tag: TextSlot;
  private readonly angle: TextSlot;
  private readonly score: TextSlot;
  private readonly multiplier: TextSlot;
  private readonly ring: AttrSlot;
  private readonly grace: AttrSlot;
  private failTimer = 0;
  private lastCombo = 1;
  private popAnims: Animation[] = [];

  constructor(parent: HTMLElement, links: DriftMeterLinks) {
    this.links = links;
    const root = h('div', 'hud-dm', parent);
    root.dataset.combo = '1';
    root.setAttribute('aria-hidden', 'true');
    this.live = new ClassSlot(root, 'is-live');
    this.failed = new ClassSlot(root, 'is-failed');
    this.draining = new ClassSlot(root, 'is-draining');
    this.combo = new AttrSlot(root, 'data-combo');

    this.body = h('div', 'hud-dm__body', root);
    const slab = h('div', 'hud-dm__slab hud-panel', this.body);
    this.flash = h('i', 'hud-dm__flash', slab);
    const head = h('div', 'hud-dm__head', slab);
    this.tag = new TextSlot(h('span', 'hud-dm__tag', head));
    this.tag.set('DRIFT');
    this.angle = new TextSlot(h('span', 'hud-dm__angle hud-num', head));
    this.score = new TextSlot(h('div', 'hud-dm__score hud-num', slab));
    const grace = h('i', 'hud-dm__grace', slab);
    const fill = h('i', 'hud-dm__grace-fill', grace);
    fill.setAttribute('style', 'transform:scaleX(1)');
    this.grace = new AttrSlot(fill, 'style');

    this.badge = h('div', 'hud-dm__combo hud-panel', this.body);
    const s = svg('svg', { class: 'hud-dm__ring-svg', viewBox: '0 0 100 100' }, this.badge);
    svg('circle', { class: 'hud-dm__ring-track', cx: 50, cy: 50, r: 43 }, s);
    const ring = svg(
      'circle',
      { class: 'hud-dm__ring', cx: 50, cy: 50, r: 43, pathLength: 100, 'stroke-dasharray': '0 100', transform: 'rotate(-90 50 50)' },
      s,
    );
    this.ring = new AttrSlot(ring, 'stroke-dasharray');
    this.multiplier = new TextSlot(h('span', 'hud-dm__x hud-num', this.badge));
    this.multiplier.set('×1');

    this.pop = h('div', 'hud-dm__pop', root);
    this.pop.hidden = true;
    this.popGrade = h('span', 'hud-dm__grade hud-wide', this.pop);
    this.popGain = h('span', 'hud-dm__gain hud-num', this.pop);
  }

  /** 매 프레임. drift가 없거나 점수가 0이면(실패 표시 중이 아니면) 숨긴다. */
  update(drift: DriftHudState | undefined, angleDeg: number, dt: number): void {
    if (drift && drift.points > 0) {
      this.failTimer = 0;
      this.failed.set(false);
      this.tag.set('DRIFT');
      this.live.set(true);
      this.score.set(formatPoints(drift.points));
      this.angle.set(formatDriftAngle(angleDeg));
      const combo = drift.combo;
      this.combo.set(String(combo));
      this.multiplier.set(`×${combo}`);
      this.ring.set(`${n1(clamp(drift.comboProgress, 0, 1) * 100)} 100`);
      this.grace.set(`transform:scaleX(${n2(clamp(drift.grace, 0, 1))})`);
      this.draining.set(!drift.sliding);
      if (combo > this.lastCombo) this.comboUp();
      this.lastCombo = combo;
      return;
    }
    this.lastCombo = 1;
    if (this.failTimer > 0) {
      this.failTimer -= dt;
      if (this.failTimer > 0) return;
      this.failed.set(false);
    }
    this.live.set(false);
  }

  /** 드리프트가 끝난 순간(확정 → 니트로로 날아가는 +점수, 실패 → 빨간 경고). */
  event(e: DriftHudEvent): void {
    if (e.points < DRIFT_MIN) return;
    if (e.kind === 'failed') this.fail(e.points);
    else this.bank(e.points);
  }

  private reducedMotion(): boolean {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  private comboUp(): void {
    if (this.reducedMotion()) return;
    this.badge.animate(
      [
        { transform: 'scale(1.42)', filter: 'brightness(1.9)' },
        { transform: 'scale(1)', filter: 'brightness(1)' },
      ],
      { duration: 460, easing: 'cubic-bezier(.2,.9,.25,1)' },
    );
  }

  private fail(points: number): void {
    this.failTimer = FAIL_HOLD;
    this.failed.set(true);
    this.live.set(true);
    this.draining.set(false);
    this.tag.set('DRIFT FAILED');
    this.score.set(formatPoints(points));
    this.grace.set('transform:scaleX(0)');
    this.flash.animate([{ opacity: 0.7 }, { opacity: 0 }], { duration: 700, easing: 'ease-out' });
    if (this.reducedMotion()) return;
    this.body.animate(
      [
        { transform: 'translateX(0)' },
        { transform: 'translateX(-12px)' },
        { transform: 'translateX(10px)' },
        { transform: 'translateX(-7px)' },
        { transform: 'translateX(4px)' },
        { transform: 'translateX(0)' },
      ],
      { duration: 440, easing: 'ease-out' },
    );
  }

  private bank(points: number): void {
    this.live.set(false);
    this.failTimer = 0;
    this.failed.set(false);
    for (const a of this.popAnims) {
      a.onfinish = null;
      a.cancel();
    }
    this.popGain.textContent = `+${formatPoints(points)}`;
    this.popGrade.textContent = driftGrade(points);
    this.pop.hidden = false;

    const still = this.reducedMotion();
    // 오른쪽으로 먼저 빠졌다가 게이지로 꺾여 내려가는 2차 곡선(popFlight.ts). 점점 빨라진다.
    const { dx, dy } = flightDelta(this.popGain, still ? null : this.links.target());
    const flies = dx !== 0 || dy !== 0;
    const timing: KeyframeAnimationOptions = { duration: POP_MS, fill: 'forwards' };
    const main = this.pop.animate(popFlightFrames(dx, dy, FLY_FROM, FLY_SAMPLES), timing);
    const grade = this.popGrade.animate(
      [
        { opacity: 0, transform: 'translateY(6px)', offset: 0 },
        { opacity: 1, transform: 'translateY(0)', offset: 0.14 },
        { opacity: 1, transform: 'translateY(0)', offset: FLY_FROM },
        { opacity: 0, transform: 'translateY(-8px)', offset: FLY_FROM + 0.1 },
        { opacity: 0, transform: 'translateY(-8px)', offset: 1 },
      ],
      timing,
    );
    this.popAnims = [main, grade];
    main.onfinish = () => {
      for (const a of this.popAnims) a.cancel();
      this.popAnims = [];
      this.pop.hidden = true;
      if (flies) this.links.arrive();
    };
  }

  dispose(): void {
    for (const a of this.popAnims) {
      a.onfinish = null;
      a.cancel();
    }
    this.popAnims = [];
  }
}
