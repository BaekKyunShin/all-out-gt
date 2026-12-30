import './skill-chain.css';
import { clamp } from '../../core/math';
import { AttrSlot, ClassSlot, TextSlot, h } from './dom';
import { formatPoints } from './format';
import { flightDelta, n2, popFlightFrames } from './popFlight';
import type { ChainHudEvent, ChainHudLink, ChainHudState } from './types';

/** 'CHAIN BROKEN'을 띄워 두는 시간(초). */
const BROKEN_HOLD = 1.2;
/** 확정 +총점이 튀어나와 니트로 게이지까지 날아가는 시간(ms). */
const POP_MS = 1400;
const FLY_FROM = 0.42;
/** 최근 기술 줄 수. */
const MAX_LINES = 3;
/** 여유가 이보다 적으면 서두르라는 표시. */
const HURRY = 0.3;
/** 총점 숫자가 굴러 올라가는 빠르기(1/s). */
const COUNT_RATE = 12;

export interface SkillChainLinks {
  /** 확정 +총점이 날아갈 곳(니트로 게이지)의 화면 사각형. */
  target: () => DOMRect | null;
  /** +총점이 게이지에 닿았을 때. */
  arrive: () => void;
}

/**
 * 오른쪽 위(순위 배지 아래) 스킬 체인 계기: 드리프트 계기와 같은 흑연 판·배수 색 단계로
 * 배수(×1~×5), 굴러 올라가는 총점, 다음 기술까지 남은 여유 막대, 아래로 최근 기술 3줄(NEAR MISS +620 …)을 보여 준다.
 * 확정되면 +총점이 니트로 게이지로 날아가고(×2 이상), 크게 부딪혀 끊기면 빨간 CHAIN BROKEN을 잠깐 띄운다.
 */
export class SkillChainMeter {
  private readonly links: SkillChainLinks;
  private readonly body: HTMLDivElement;
  private readonly flash: HTMLElement;
  private readonly badge: HTMLSpanElement;
  private readonly feed: HTMLDivElement;
  private readonly pop: HTMLDivElement;
  private readonly popGrade: HTMLSpanElement;
  private readonly popGain: HTMLSpanElement;
  private readonly live: ClassSlot;
  /** 확정된 뒤 다음 체인까지. 총점 판이 서서히가 아니라 바로 비켜나 같은 자리의 +총점과 겹치지 않는다. */
  private readonly banked: ClassSlot;
  private readonly broken: ClassSlot;
  private readonly hurry: ClassSlot;
  private readonly holding: ClassSlot;
  private readonly mult: AttrSlot;
  private readonly tag: TextSlot;
  private readonly score: TextSlot;
  private readonly x: TextSlot;
  private readonly grace: AttrSlot;
  private brokenTimer = 0;
  private lastMult = 1;
  private shown = 0;
  private isLive = false;
  private popAnims: Animation[] = [];
  /** 떠 있는 +총점이 게이지로 날아가는 중인가(닿으면 게이지가 빛난다). */
  private popFlies = false;

  constructor(parent: HTMLElement, links: SkillChainLinks) {
    this.links = links;
    const root = h('div', 'hud-sc', parent);
    root.dataset.mult = '1';
    root.setAttribute('aria-hidden', 'true');
    this.live = new ClassSlot(root, 'is-live');
    this.banked = new ClassSlot(root, 'is-banked');
    this.broken = new ClassSlot(root, 'is-broken');
    this.hurry = new ClassSlot(root, 'is-hurry');
    this.holding = new ClassSlot(root, 'is-holding');
    this.mult = new AttrSlot(root, 'data-mult');

    this.body = h('div', 'hud-sc__body', root);
    const slab = h('div', 'hud-sc__slab hud-panel', this.body);
    this.flash = h('i', 'hud-sc__flash', slab);
    const head = h('div', 'hud-sc__head', slab);
    this.tag = new TextSlot(h('span', 'hud-sc__tag', head));
    this.tag.set('SKILL CHAIN');
    this.badge = h('span', 'hud-sc__x hud-num', head);
    this.x = new TextSlot(this.badge);
    this.x.set('×1');
    this.score = new TextSlot(h('div', 'hud-sc__score hud-num', slab));
    const grace = h('i', 'hud-sc__grace', slab);
    const fill = h('i', 'hud-sc__grace-fill', grace);
    fill.setAttribute('style', 'transform:scaleX(1)');
    this.grace = new AttrSlot(fill, 'style');
    this.feed = h('div', 'hud-sc__feed', this.body);

    this.pop = h('div', 'hud-sc__pop', root);
    this.pop.hidden = true;
    this.popGrade = h('span', 'hud-sc__grade hud-wide', this.pop);
    this.popGain = h('span', 'hud-sc__gain hud-num', this.pop);
  }

  /** 매 프레임. 체인이 없거나 총점이 0이면(끊김 표시 중이 아니면) 숨긴다. */
  update(chain: ChainHudState | undefined, dt: number): void {
    if (chain && chain.total > 0) {
      this.brokenTimer = 0;
      this.broken.set(false);
      this.tag.set('SKILL CHAIN');
      this.endPop();
      this.banked.set(false);
      this.live.set(true);
      this.isLive = true;
      const m = chain.multiplier;
      this.mult.set(String(m));
      this.x.set(`×${m}`);
      if (m > this.lastMult) this.multUp();
      this.lastMult = m;
      // 총점은 굴러 올라간다(배수가 오르는 순간 크게 뛰는 것이 보이게).
      this.shown += (chain.total - this.shown) * (1 - Math.exp(-COUNT_RATE * dt));
      if (Math.abs(chain.total - this.shown) < 1) this.shown = chain.total;
      this.score.set(formatPoints(this.shown));
      this.grace.set(`transform:scaleX(${n2(clamp(chain.grace, 0, 1))})`);
      this.holding.set(chain.holding);
      this.hurry.set(!chain.holding && chain.grace < HURRY);
      return;
    }
    this.lastMult = 1;
    this.shown = 0;
    this.isLive = false;
    this.hurry.set(false);
    this.holding.set(false);
    if (this.brokenTimer > 0) {
      this.brokenTimer -= dt;
      if (this.brokenTimer > 0) return;
      this.broken.set(false);
      this.clearFeed();
    }
    this.live.set(false);
  }

  /** 기술 하나를 이었다: 맨 위에 이름과 +점수 줄을 붙이고 판을 번쩍인다. */
  link(l: ChainHudLink): void {
    // 새 체인의 첫 기술이면 지난 체인의 +총점을 바로 끝내고 줄을 지운다: 점수 두 개가 한자리에 포개지지 않게.
    this.endPop();
    if (!this.isLive && this.brokenTimer <= 0) this.clearFeed();
    const line = h('div', 'hud-sc__line');
    h('span', 'hud-sc__label', line, l.label);
    h('span', 'hud-sc__pts hud-num', line, `+${formatPoints(l.points)}`);
    this.feed.prepend(line);
    while (this.feed.childElementCount > MAX_LINES) this.feed.lastElementChild!.remove();
    if (this.reducedMotion()) return;
    line.animate(
      [
        { opacity: 0, transform: 'translateX(18px) scale(1.12)', filter: 'brightness(2)' },
        { opacity: 1, transform: 'translateX(0) scale(1)', filter: 'brightness(1)' },
      ],
      { duration: 320, easing: 'cubic-bezier(.2,.9,.25,1)' },
    );
    this.flash.animate([{ opacity: 0.45 }, { opacity: 0 }], { duration: 380, easing: 'ease-out' });
  }

  /** 체인이 끝난 순간(확정 → +총점, 끊김 → 빨간 경고). */
  event(e: ChainHudEvent): void {
    if (e.kind === 'broken') this.fail(e.points);
    else this.bank(e.points, e.multiplier);
  }

  private reducedMotion(): boolean {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  private clearFeed(): void {
    this.feed.replaceChildren();
  }

  private multUp(): void {
    if (this.reducedMotion()) return;
    this.badge.animate(
      [
        { transform: 'scale(1.55)', filter: 'brightness(2)' },
        { transform: 'scale(1)', filter: 'brightness(1)' },
      ],
      { duration: 460, easing: 'cubic-bezier(.2,.9,.25,1)' },
    );
  }

  private fail(points: number): void {
    this.brokenTimer = BROKEN_HOLD;
    this.banked.set(false);
    this.broken.set(true);
    this.live.set(true);
    this.hurry.set(false);
    this.holding.set(false);
    this.tag.set('CHAIN BROKEN');
    this.score.set(formatPoints(points));
    this.grace.set('transform:scaleX(0)');
    this.flash.animate([{ opacity: 0.75 }, { opacity: 0 }], { duration: 700, easing: 'ease-out' });
    if (this.reducedMotion()) return;
    this.body.animate(
      [
        { transform: 'translateX(0)' },
        { transform: 'translateX(-12px)' },
        { transform: 'translateX(10px)' },
        { transform: 'translateX(-6px)' },
        { transform: 'translateX(3px)' },
        { transform: 'translateX(0)' },
      ],
      { duration: 440, easing: 'ease-out' },
    );
  }

  private bank(points: number, multiplier: number): void {
    this.endPop();
    this.banked.set(true);
    this.live.set(false);
    this.isLive = false;
    this.brokenTimer = 0;
    this.broken.set(false);
    this.popGain.textContent = `+${formatPoints(points)}`;
    this.popGrade.textContent = multiplier > 1 ? `SKILL CHAIN ×${multiplier}` : 'SKILL CHAIN';
    this.pop.hidden = false;
    // ×1이면 니트로 보너스가 없으므로 제자리에서 사라진다.
    const to = multiplier > 1 && !this.reducedMotion() ? this.links.target() : null;
    const { dx, dy } = flightDelta(this.popGain, to);
    this.popFlies = dx !== 0 || dy !== 0;
    const timing: KeyframeAnimationOptions = { duration: POP_MS, fill: 'forwards' };
    const main = this.pop.animate(popFlightFrames(dx, dy, FLY_FROM), timing);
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
      this.endPop();
      if (!this.isLive) this.clearFeed();
    };
  }

  /** 떠 있는 +총점을 끝낸다(다 날아갔거나, 그사이 새 체인이 시작됐다). 날아가던 것이면 게이지에 닿은 것으로 친다. 없으면 아무 일도 없다. */
  private endPop(): void {
    if (this.popAnims.length === 0) return;
    this.cancelPop();
    this.pop.hidden = true;
    if (this.popFlies) this.links.arrive();
  }

  private cancelPop(): void {
    for (const a of this.popAnims) {
      a.onfinish = null;
      a.cancel();
    }
    this.popAnims = [];
  }

  dispose(): void {
    this.cancelPop();
  }
}
