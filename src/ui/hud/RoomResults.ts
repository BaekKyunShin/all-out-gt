import '../online/aiChip.css';
import { keycap } from '../kit/promptBar';
import { ClassSlot, h, HiddenSlot, TextSlot } from './dom';
import type { ResultBoard, ResultLine } from './roomResultsModel';
import { stripeColor } from './teamColor';

const SLIDE: KeyframeAnimationOptions = { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1)' };
/** 방금 들어온 줄이 밝아졌다 돌아오는 시간. */
const GLOW: KeyframeAnimationOptions = { duration: 1100, easing: 'ease-out' };

const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 한 사람(AI)의 줄. 판 내내 같은 요소를 두고 바뀐 칸만 고친다. */
class Row {
  readonly el: HTMLElement;
  slide: Animation | undefined;
  private readonly pos: TextSlot;
  private readonly time: TextSlot;
  private readonly best: TextSlot;
  private readonly word: ClassSlot;
  private readonly fastest: ClassSlot;
  private readonly running: ClassSlot;
  private readonly out: ClassSlot;
  private state: ResultLine['state'];

  constructor(table: HTMLElement, { name, car, color, me, ai, state }: ResultLine, at: number) {
    this.state = state;
    this.el = h('div', `hud-results__row${me ? ' is-player' : ''}${ai ? ' is-ai' : ''}`, table);
    this.el.style.setProperty('--i', String(at));
    this.pos = new TextSlot(h('span', 'hud-results__pos hud-num', this.el));
    const who = h('span', 'hud-results__name is-driver', this.el), band = h('i', 'hud-results__team', who);
    if (!me) band.style.background = ai ? stripeColor(color) : color; // 내 줄은 흰 판에 맞는 색을 CSS가 칠한다
    const driver = h('span', 'hud-results__driver', who);
    if (ai) h('span', 'rm-ai', driver, 'AI');
    driver.append(name);
    h('span', 'hud-results__car', who, car);
    const time = h('span', 'hud-results__time hud-num', this.el), best = h('span', 'hud-results__best hud-num', this.el);
    this.time = new TextSlot(time);
    this.word = new ClassSlot(time, 'is-word');
    this.best = new TextSlot(best);
    this.fastest = new ClassSlot(best, 'is-fastest');
    this.running = new ClassSlot(this.el, 'is-running');
    this.out = new ClassSlot(this.el, 'is-out');
  }

  set({ rank, state, time, word, best, fastest }: ResultLine): void {
    this.pos.set(rank === undefined ? '' : String(rank));
    this.time.set(time);
    this.word.set(word);
    this.best.set(best);
    this.fastest.set(fastest);
    this.running.set(state === 'running');
    this.out.set(state === 'out');
    if (state === 'in' && this.state !== 'in' && !still()) {
      this.el.animate([{ backgroundColor: 'rgba(244, 245, 241, 0.34)' }, { backgroundColor: 'rgba(244, 245, 241, 0)' }], GLOW);
    }
    this.state = state;
  }
}

/**
 * 친구 방의 결과표: 지금 레이스의 결과표(Results.ts)와 같은 칸에, 들어오는 대로 줄을 채운다.
 * 줄은 한 번 만들어 끝까지 쓰고, 순위가 바뀌면 보이던 자리에서 새 자리로 미끄러진다.
 */
export class RoomResults {
  private readonly root: HTMLElement;
  private readonly hidden: HiddenSlot;
  private readonly gold: ClassSlot;
  private readonly noPlace: HiddenSlot;
  private readonly place: TextSlot;
  private readonly total: TextSlot;
  private readonly title: TextSlot;
  private readonly sub: TextSlot;
  private readonly table: HTMLElement;
  private readonly until: HiddenSlot;
  private readonly untilText: TextSlot;
  private readonly late: ClassSlot;
  private readonly back: HiddenSlot;
  private readonly backText: TextSlot;
  private readonly go: HiddenSlot;
  private rows = new Map<string, Row>();

  constructor(parent: Element) {
    this.root = h('div', 'hud-results hud-panel hud-frost is-room', parent);
    this.root.hidden = true;
    this.hidden = new HiddenSlot(this.root);
    this.gold = new ClassSlot(this.root, 'is-gold');

    const head = h('div', 'hud-results__head', this.root), place = h('div', 'hud-results__place hud-wide', head);
    this.noPlace = new HiddenSlot(place);
    this.place = new TextSlot(place);
    h('span', 'hud-results__unit', place, '위');
    this.total = new TextSlot(h('span', 'hud-results__of hud-num', place));
    const titles = h('div', 'hud-results__titles', head);
    this.title = new TextSlot(h('div', 'hud-results__title hud-wide', titles));
    this.sub = new TextSlot(h('div', 'hud-results__sub', titles));

    const cols = h('div', 'hud-results__cols', this.root);
    for (const c of ['순위', '닉네임 · 차', '기록', '최고 랩']) h('span', '', cols, c);
    this.table = h('div', 'hud-results__table', this.root);

    const foot = h('div', 'hud-results__foot', this.root);
    const until = h('span', '', foot, '종료까지 ');
    this.until = new HiddenSlot(until);
    this.late = new ClassSlot(until, 'is-late');
    this.untilText = new TextSlot(h('b', 'hud-num', until));
    const back = h('span', '', foot);
    this.back = new HiddenSlot(back);
    this.backText = new TextSlot(h('b', 'hud-num', back));
    back.append('초 뒤 대기실로 돌아갑니다.');
    const go = h('span', 'hud-results__go', foot);
    this.go = new HiddenSlot(go);
    keycap(go, 'Enter');
    go.append('지금 돌아가기');
  }

  /** 매 프레임 불러도 된다(바뀐 것만 고친다). 없으면 걷고 비운다. */
  update(b: ResultBoard | undefined): void {
    this.hidden.set(!b);
    if (!b) {
      if (this.rows.size > 0) this.table.replaceChildren();
      this.rows.clear();
      return;
    }
    this.gold.set(b.place === 1);
    this.noPlace.set(b.place === undefined);
    if (b.place !== undefined) this.place.set(String(b.place));
    this.total.set(`/${b.total}`);
    this.title.set(b.title);
    this.sub.set(b.sub);
    this.arrange(b.rows);
    for (const line of b.rows) this.rows.get(line.key)!.set(line);
    this.drawFoot(b.foot);
  }

  /** 줄을 차례대로 세운다. 요소는 옮기지 않고 grid의 차례만 바꾼다 — 옮기면 등장 움직임이 다시 시작한다. */
  private arrange(lines: readonly ResultLine[]): void {
    const keys = [...this.rows.keys()];
    if (lines.length === keys.length && lines.every(({ key }, i) => key === keys[i])) return;
    const slide = keys.length > 0 && !still();
    const was = new Map(slide ? [...this.rows].map(([key, { el }]) => [key, el.getBoundingClientRect().top]) : []);
    const rows = new Map(lines.map((line, i) => [line.key, this.rows.get(line.key) ?? new Row(this.table, line, i)]));
    for (const [key, row] of this.rows) if (!rows.has(key)) row.el.remove();
    this.rows = rows;
    let at = 0;
    for (const row of rows.values()) {
      row.slide?.cancel();
      row.el.style.order = String(at++);
    }
    if (!slide) return;
    const now = [...rows].map(([key, { el }]) => [key, el.getBoundingClientRect().top] as const);
    for (const [key, top] of now) {
      const from = (was.get(key) ?? top) - top;
      if (Math.abs(from) > 0.5) rows.get(key)!.slide = rows.get(key)!.el.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], SLIDE);
    }
  }

  private drawFoot(foot: ResultBoard['foot']): void {
    const until = foot && 'until' in foot ? foot : undefined, back = foot && 'back' in foot ? foot : undefined;
    this.until.set(!until);
    if (until) {
      this.untilText.set(until.until);
      this.late.set(until.late);
    }
    this.back.set(!back);
    this.go.set(!back);
    if (back) this.backText.set(String(back.back));
  }
}
