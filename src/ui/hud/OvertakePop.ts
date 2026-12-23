import { h } from './dom';

/** 떠 있는 시간(ms). */
const DURATION = 1700;
/** 그 가운데 미끄러져 들어오는 몫. */
const ENTER = 0.12;

/** 잇단 추월을 한 판에 모은다: 판이 떠 있는 동안 또 앞지르면 하나씩 올리고, 사라졌거나 추월당하면 다시 1부터 센다. */
export class PassTally {
  private n = 0;
  private until = -Infinity;

  /** 추월 하나(at = 지금, ms). 판에 쓸 수를 돌려준다(1 = 새 판). 모인 판은 다 들어온 때부터 다시 머문다. */
  add(at: number): number {
    this.n = at < this.until ? this.n + 1 : 1;
    this.until = at + DURATION * (this.n === 1 ? 1 : 1 - ENTER);
    return this.n;
  }

  cut(): void {
    this.until = -Infinity;
  }
}

/**
 * 추월 팝업: 순위 배지 왼쪽으로 OVERTAKE(초록) 또는 SLIPSTREAM PASS(하늘색) 태그가 미끄러져 나오고,
 * 아래에 앞지른 차 이름을 작게 쓴다. 순위 배지 요소 안에 붙여 배지 폭에 맞춰 자리를 잡는다.
 */
export class OvertakePop {
  private readonly root: HTMLDivElement;
  private readonly tag: HTMLSpanElement;
  private readonly name: HTMLSpanElement;
  private readonly tally = new PassTally();
  private anims: Animation[] = [];

  constructor(badge: HTMLElement) {
    this.root = h('div', 'hud-ot', badge);
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.tag = h('span', 'hud-ot__tag hud-wide', this.root);
    this.name = h('span', 'hud-ot__name', this.root);
  }

  /** gather = 떠 있는 판에 모은다(친구 방): 판을 새로 들이지 않고 OVERTAKE ×2로 올리고, 이름은 마지막 사람만. */
  show(name: string, slipstream: boolean, gather = false): void {
    this.stop();
    const n = gather ? this.tally.add(performance.now()) : 1;
    const slip = slipstream && n === 1;
    this.root.classList.toggle('is-slip', slip);
    this.tag.textContent = slip ? 'SLIPSTREAM PASS' : 'OVERTAKE';
    this.name.textContent = name;
    this.root.hidden = false;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timing: KeyframeAnimationOptions = { duration: DURATION, fill: 'forwards' };
    const main = this.root.animate(
      still
        ? [{ opacity: 1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }]
        : [
            { opacity: 0, transform: 'translateX(28px)', easing: 'cubic-bezier(.2,.9,.25,1)' },
            { opacity: 1, transform: 'translateX(0)', offset: ENTER },
            { opacity: 1, transform: 'translateX(-4px)', offset: 0.82 },
            { opacity: 0, transform: 'translateX(-18px)', offset: 1 },
          ],
      timing,
    );
    this.anims = [main];
    if (n > 1) {
      main.currentTime = DURATION * ENTER;
      const count = h('b', 'hud-ot__n', this.tag, `×${n}`);
      if (!still) this.anims.push(count.animate([{ transform: 'scale(1.5)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.25,1)' }));
    } else if (!still) {
      // 태그가 들어오는 순간 한 번 번쩍인다.
      this.anims.push(this.tag.animate([{ filter: 'brightness(2.2)' }, { filter: 'brightness(1)' }], { duration: 420, easing: 'ease-out' }));
    }
    main.onfinish = () => {
      this.anims = [];
      this.root.hidden = true;
    };
  }

  /** 바로 끈다(추월당했다). */
  cut(): void {
    this.stop();
    this.tally.cut();
    this.root.hidden = true;
  }

  private stop(): void {
    for (const a of this.anims) {
      a.onfinish = null;
      a.cancel();
    }
    this.anims = [];
  }

  dispose(): void {
    this.stop();
  }
}
