import { AttrSlot, ClassSlot, TextSlot, h, n1 } from './dom';
import { TagLayout, type Tag, type TagPanels } from './tagLayout';
import type { RoomHudState, RoomRacer, ScreenBox } from './types';

/** 앞지른 사람의 이름표를 번쩍일 수 있는 동안(초). 막 앞지른 순간에는 떼어져 있을 수 있어, 붙을 때까지 기다린다. */
const FLASH_WAIT = 1;

/** 속도계의 시프트 램프는 판 밖으로 이만큼(u) 나온다. */
const LEDS = 16;

/** 판이 차지한 자리(px). pad = 둘레의 여유. */
function seat(box: ScreenBox, { offsetLeft: l, offsetTop: t, offsetWidth: w, offsetHeight: h }: HTMLElement, pad: number): void {
  Object.assign(box, { l: l - pad, t: t - pad, r: l + w + pad, b: t + h + pad });
}

/** 이름표에 덧붙이는 말: 바로 앞사람이면 그 사람과의 시간 차(0.0초로 보일 만큼 붙었으면 쓰지 않는다), 끊긴 사람이면 「끊김」. */
export function tagNote(r: Pick<RoomRacer, 'gapMs' | 'state'>, ahead: boolean): string {
  if (r.state === 'lost') return '끊김';
  if (!ahead || r.state || r.gapMs === undefined) return '';
  const gap = (r.gapMs / 1000).toFixed(1);
  return gap === '0.0' ? '' : `${gap}초`;
}

interface TagView extends Tag {
  readonly color: string;
  readonly plate: HTMLElement;
  readonly note: TextSlot;
  readonly ahead: ClassSlot;
  readonly lost: ClassSlot;
  readonly on: ClassSlot;
  readonly style: AttrSlot;
}

/**
 * 친구 차 위의 이름표(친구 방): 닉네임 + 고른 색의 띠와 꼬리. 바로 앞사람에게만 시간 차를 붙이고 한 단계 크게 보인다.
 * 어디에 붙일지는 TagLayout이 정한다. 판의 크기는 ResizeObserver가 바뀔 때만 알려 준다(주행 중에 레이아웃을 읽지 않고, 늦게 온 글꼴도 놓치지 않는다).
 */
export class NameTags {
  private readonly root: HTMLElement;
  /** 폭이 100u인 빈 자: 1u가 몇 px인지 잰다. 글자 크기로 재면 브라우저의 「최소 글꼴 크기」 설정에 커진다. */
  private readonly ruler: HTMLElement;
  /** 덮지 않을 판의 자리(px). */
  private readonly panels: TagPanels = { tower: { l: 0, r: 0, t: 0, b: 0 }, gauge: { l: 0, r: 0, t: 0, b: 0 }, width: Infinity };
  private readonly sizes: ResizeObserver;
  private racers: readonly RoomRacer[] | undefined;
  private tags: TagView[] = [];
  private layout = new TagLayout([]);
  /** 1u의 px. */
  private u = 1;
  private flashing: TagView | undefined;
  private flashLeft = 0;

  private readonly tower: HTMLElement;
  private gauge: HTMLElement | undefined;

  /** tower = 이름표가 덮지 않을 판(타이밍 타워). parent 안에서의 자리를 읽는다. */
  constructor(parent: HTMLElement, tower: HTMLElement) {
    this.tower = tower;
    this.root = h('div', 'hud-tags', parent);
    this.root.setAttribute('aria-hidden', 'true');
    this.ruler = h('i', 'hud-tags__ruler', this.root);
    this.sizes = new ResizeObserver((entries) => {
      for (const { target, borderBoxSize } of entries) {
        const [size] = borderBoxSize, tag = this.tags.find((t) => t.plate === target);
        if (tag && size) Object.assign(tag, { w: size.inlineSize, h: size.blockSize });
        if (target === this.ruler && size) this.u = size.inlineSize / 100;
      }
      const { panels, gauge } = this;
      seat(panels.tower, this.tower, 0);
      if (gauge) seat(panels.gauge, gauge, LEDS * this.u);
      panels.width = this.root.offsetWidth;
    });
    for (const el of [this.ruler, this.root, tower]) this.sizes.observe(el);
  }

  /** 속도계도 덮지 않는다(이름표보다 나중에 만든다). */
  avoid(gauge: HTMLElement): void {
    this.gauge = gauge;
    this.sizes.observe(gauge);
  }

  /** 글자(시간 차 · 끊김)를 고친다. 숫자가 읽히도록 매 프레임이 아니라 순위표와 같은 때에 부른다. */
  write({ racers, me, order }: RoomHudState): void {
    if (racers !== this.racers) this.build(racers);
    const ahead = order[order.indexOf(me) - 1];
    this.tags.forEach((t, i) => {
      const r = racers[i]!, note = tagNote(r, i === ahead);
      t.note.set(note);
      t.lost.set(r.state === 'lost');
      t.ahead.set(i === ahead && r.gapMs !== undefined && !r.state);
    });
  }

  /** 매 프레임: 자리를 정해 옮긴다. */
  move({ racers, me, car, grid, offline }: RoomHudState, dt: number): void {
    const { tags } = this;
    for (let i = 0; i < tags.length; i++) {
      const t = tags[i]!, r = racers[i]!;
      t.x = r.tagX;
      t.y = r.tagY;
      t.forward = r.forward;
      // 나간 사람은 이 레이스에 없고, 내 인터넷이 끊기면 친구 차가 모두 사라진다
      t.distance = i === me || offline || r.state === 'left' ? Infinity : r.distance;
    }
    this.layout.place(this.u, car, grid, this.panels);
    for (const t of tags) {
      const { layer, x, y, stem, shift, z } = t;
      t.on.set(layer > 0);
      if (layer > 0) t.style.set(`--c:${t.color};--stem:${n1(stem)};--shift:${n1(shift)};z-index:${z};transform:translate(${n1(x)}px,${n1(y)}px)`);
    }
    this.flashLeft -= dt;
    if (this.flashing && (this.flashing.layer > 0 || this.flashLeft <= 0)) this.flash();
  }

  /** 나를 앞지른 사람(racers의 자리)의 이름표를 한 번 번쩍인다. */
  passedBy(i: number): void {
    this.flashing = this.tags[i];
    this.flashLeft = FLASH_WAIT;
  }

  /** 방 레이스가 끝났다. */
  clear(): void {
    this.build([]);
    this.racers = undefined;
  }

  dispose(): void {
    this.sizes.disconnect();
  }

  private flash(): void {
    const { layer, plate } = this.flashing!;
    this.flashing = undefined;
    if (layer > 0) plate.animate([{ backgroundColor: '#f4f5f1', color: '#0b0d11' }, { backgroundColor: '#f4f5f1', color: '#0b0d11', offset: 0.65 }], { duration: 600 });
  }

  private build(racers: readonly RoomRacer[]): void {
    this.racers = racers;
    this.flashing = undefined;
    for (const { plate } of this.tags) this.sizes.unobserve(plate);
    this.root.replaceChildren(this.ruler);
    this.tags = racers.map((r) => {
      const el = h('div', 'hud-tag', this.root);
      const plate = h('span', 'hud-tag__plate', el);
      h('i', 'hud-tag__band', plate);
      h('span', 'hud-tag__name', plate, r.name);
      const note = new TextSlot(h('span', 'hud-tag__gap', plate));
      h('i', 'hud-tag__stem', el);
      this.sizes.observe(plate);
      return {
        plate, note, color: r.color, ahead: new ClassSlot(el, 'is-ahead'), lost: new ClassSlot(el, 'is-lost'), on: new ClassSlot(el, 'is-on'), style: new AttrSlot(el, 'style'),
        x: 0, y: 0, distance: Infinity, forward: 0, w: 0, h: 0, layer: 0, stem: 0, shift: 0, lifted: false, z: 0,
      };
    });
    this.layout = new TagLayout(this.tags);
  }
}
