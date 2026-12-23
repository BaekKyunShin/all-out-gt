import './aiChip.css';
import './carTags.css';
import { clamp } from '../../core/math';
import { h } from '../kit/dom';
import { layoutTags, tagged, type TagRoom, type TagSlot } from './carTagLayout';
import { check, crown } from './roomMarks';

/** 이름표를 달 차. 화면 자리는 0~1(왼쪽 위가 0). */
export interface TagCar {
  readonly key: string;
  readonly human: boolean;
  readonly name: string;
  readonly mine: boolean;
  readonly host: boolean;
  readonly ready: boolean;
  readonly ahead: number;
  readonly shown: boolean;
  readonly arrived: boolean;
  readonly changedAt: number;
  readonly x: number;
  readonly half: number;
  readonly roof: number;
  readonly floor: number;
  readonly depth: number;
}

export interface TagFrame extends TagRoom {
  readonly cars: readonly TagCar[];
  /** 창(CSS px)과 목록이 끝나는 곳(px). */
  readonly width: number;
  readonly height: number;
  readonly left: number;
  /** 장면을 가린 정도(0~1). */
  readonly shade: number;
}

interface TagEl extends TagSlot {
  el: HTMLElement;
  said: string;
  at: string;
  /** 뗀 시각(달려 있으면 Infinity). */
  offAt: number;
  /** 차에서 이름까지(px, 지붕이나 범퍼의 가운데에서). */
  dx: number;
  dy: number;
}

/** 서서히 나오고 사라지는 시간(초, carTags.css의 transition). */
const FADE = 0.2;
/** 비킬 자리가 바뀌면 이만큼(초, 시정수)에 걸쳐 미끄러져 간다: 이름이 튀지 않게. */
const GLIDE = 0.12;

/** 대기실의 차 위에 뜨는 이름표들. 매 프레임 update — 바뀐 값만 DOM에 쓴다. 목록에 같은 내용이 있어 화면 읽기에서는 뺀다. */
export class CarTags {
  private readonly root: HTMLElement;
  private readonly tags = new Map<string, TagEl>();
  private readonly sizes: ResizeObserver;
  private opacity = '';
  private last = 0;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'car-tags');
    parent.prepend(this.root); // 메뉴 아래: 가림막과 글이 그 위에 온다
    this.root.setAttribute('aria-hidden', 'true');
    // 크기는 레이아웃이 끝난 뒤에 받는다: 프레임마다 재면 그때마다 레이아웃을 다시 하게 된다
    this.sizes = new ResizeObserver((entries) => {
      for (const e of entries)
        for (const t of this.tags.values())
          if (t.el === e.target) {
            t.w = e.borderBoxSize[0]!.inlineSize;
            t.h = e.borderBoxSize[0]!.blockSize;
          }
    });
  }

  setVisible(on: boolean): void {
    if (this.root.hidden === on) this.root.hidden = !on;
  }

  update({ cars, width, height, left, shade, ...room }: TagFrame): void {
    const { humans, now } = room;
    for (const [key, t] of this.tags)
      if (!cars.some((c) => c.key === key)) {
        this.sizes.unobserve(t.el);
        t.el.remove();
        this.tags.delete(key);
      }
    const slots: TagEl[] = [];
    for (const c of cars) {
      const t = this.tagOf(c, humans), { on, under } = tagged(c, room);
      t.x = c.x * width;
      t.half = c.half * width;
      t.roof = c.roof * height;
      t.floor = c.floor * height;
      t.depth = c.depth;
      // 지붕 위와 범퍼 아래를 오갈 때는 뗐다가 다시 단다: 이름이 차를 가로질러 건너뛰지 않게
      if (shade === 1 || now - t.offAt >= FADE) t.under = under;
      t.on = false;
      if (on && t.under === under) slots.push(t);
    }
    layoutTags(slots, { left, right: width, unit: clamp(Math.min(0.000521 * width, 0.000926 * height), 0.75, 2) });
    const ease = 1 - Math.exp(-Math.max(0, now - this.last) / GLIDE);
    this.last = now;
    for (const t of this.tags.values()) {
      const was = t.offAt === Infinity;
      if (was !== t.on) {
        t.el.classList.toggle('is-on', t.on);
        t.offAt = t.on ? Infinity : now;
      }
      if (!t.on) continue;
      // 차를 따라가는 것은 바로, 비키는 것만 서서히
      const y = t.under ? t.floor : t.roof, k = was && shade < 1 ? ease : 1;
      t.dx += (t.left - t.x - t.dx) * k;
      t.dy += (t.top - y - t.dy) * k;
      const at = `translate(${(t.x + t.dx).toFixed(1)}px, ${(y + t.dy).toFixed(1)}px)`;
      if (at !== t.at) t.el.style.transform = t.at = at;
    }
    const opacity = String(Math.round((1 - shade) * 100) / 100);
    if (opacity !== this.opacity) this.root.style.opacity = this.opacity = opacity;
  }

  dispose(): void {
    this.sizes.disconnect();
    this.root.remove();
  }

  private tagOf(c: TagCar, humans: number): TagEl {
    let t = this.tags.get(c.key);
    if (!t) {
      const el = h('div', 'car-tag', this.root);
      t = { el, said: '', at: '', x: 0, half: 0, roof: 0, floor: 0, depth: 0, under: false, w: 0, h: 0, left: 0, top: 0, on: false, offAt: -Infinity, dx: 0, dy: 0 };
      this.tags.set(c.key, t);
      this.sizes.observe(el);
    }
    // 혼자 있는 방에서 왕관은 알릴 것이 없다
    const mark = c.host ? (humans > 1 ? 'crown' : '') : c.ready ? 'check' : '';
    const said = `${mark}|${c.name}`;
    if (said !== t.said) {
      t.said = said;
      t.el.classList.toggle('is-ai', !c.human);
      t.el.replaceChildren();
      if (!c.human) h('span', 'rm-ai', t.el, 'AI');
      h('span', '', t.el, c.name);
      if (mark === 'crown') crown(t.el);
      if (mark === 'check') check(t.el);
    }
    return t;
  }
}
