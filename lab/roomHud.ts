import './aiChip.css';
import './roomHud.css';
import { CinemaOverlay } from '../src/ui/hud/Cinema';
import { h } from '../src/ui/hud/dom';
import { formatLapTime } from '../src/ui/hud/format';
import { Hud } from '../src/ui/hud/Hud';
import { formatGap } from '../src/ui/hud/Results';
import { stripeColor } from '../src/ui/hud/teamColor';
import { keycap } from '../src/ui/kit/promptBar';

/**
 * 친구 방 HUD 시안: 주행과 결승은 진짜 부품이 그리고, 여기서는 아직 부품이 없는 채워지는 결과표만 얹는다. 상태 화면(lab/hudRoom.ts)과 출발 영상(scripts/docs/race-start-video.mjs)이 같이 쓴다.
 */

export interface ResultLine {
  id: string;
  name: string;
  car: string;
  color: string;
  /** 사람끼리의 정해진 순위. 없으면 AI이거나 아직 달리는 중 · 완주 못 함 · 더 빠른 기록이 올 수 있음. */
  rank?: number;
  ai?: boolean;
  me?: boolean;
  timeMs?: number;
  bestMs?: number;
  /** 아직 달린다: 결승선까지 남은 거리(m). */
  leftM?: number;
  /** 아직 들어오지 않았는데 소식이 끊겼다. */
  lost?: boolean;
  /** 완주 못 함. */
  out?: boolean;
}

export interface ResultBoard {
  title: string;
  sub: string;
  /** 정해진 내 순위(채워지는 동안에도 나보다 빠른 기록이 더 나올 수 없으면)와 사람 수. */
  place?: number;
  total: number;
  rows: readonly ResultLine[];
  /** 채워지는 동안: 남은 초. */
  clock?: number;
  /** 다 찬 뒤: 대기실까지 남은 초. */
  back?: number;
}

const SLIDE_MS = 420;

const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
const clockText = (s: number): string => `0:${String(Math.max(0, Math.ceil(s))).padStart(2, '0')}`;

/** 줄을 순서대로 세우고, 자리가 바뀐 줄은 옛 자리에서 미끄러진다. */
function reorder(list: HTMLElement, els: readonly HTMLElement[]): void {
  const before = new Map([...list.children].map((el) => [el, (el as HTMLElement).offsetTop]));
  const same = els.length === list.children.length && els.every((el, i) => list.children[i] === el);
  if (same) return;
  list.replaceChildren(...els);
  if (still()) return;
  for (const el of els) {
    const was = before.get(el);
    if (was !== undefined && was !== el.offsetTop) {
      el.animate([{ transform: `translateY(${was - el.offsetTop}px)` }, { transform: 'none' }], { duration: SLIDE_MS, easing: 'cubic-bezier(.2,.9,.25,1)' });
    }
  }
}

export class RoomHud {
  readonly hud: Hud;
  readonly root: HTMLElement;
  readonly cinema: CinemaOverlay;
  private readonly board: HTMLElement;
  private readonly boardRows = new Map<string, HTMLElement>();
  private table: HTMLElement | undefined;
  private boardKey = '';

  constructor(parent: HTMLElement) {
    this.hud = new Hud(parent);
    this.root = parent.querySelector<HTMLElement>('.hud')!;
    this.board = h('div', 'hud-results hud-panel hud-frost hr-res', this.root);
    this.board.hidden = true;
    this.cinema = new CinemaOverlay(parent);
  }

  setBoard(b: ResultBoard | undefined): void {
    this.board.hidden = !b;
    if (b) {
      this.cinema.clear();
      this.hud.setCinema(true);
    }
    if (!b) {
      this.boardRows.clear();
      this.table = undefined;
      this.boardKey = '';
      return;
    }
    const key0 = JSON.stringify({ ...b, clock: b.clock && Math.ceil(b.clock), back: b.back && Math.ceil(b.back) });
    if (key0 === this.boardKey) return;
    this.boardKey = key0;
    const table = this.table ?? (this.table = h('div', 'hud-results__table'));
    this.board.classList.toggle('is-gold', b.place === 1);
    const head = h('div', 'hud-results__head');
    if (b.place !== undefined) {
      const place = h('div', 'hud-results__place hud-wide', head);
      place.append(String(b.place));
      h('span', 'hud-results__unit', place, '위');
      h('span', 'hud-results__of hud-num', place, `/${b.total}`);
    }
    const titles = h('div', 'hud-results__titles', head);
    h('div', 'hud-results__title hud-wide', titles, b.title);
    h('div', 'hud-results__sub', titles, b.sub);
    const cols = h('div', 'hud-results__cols');
    for (const c of ['순위', '닉네임 · 차', '기록', '최고 랩']) h('span', '', cols, c);

    const done = b.rows.filter((r) => !r.ai && r.timeMs !== undefined);
    const top = done.length ? Math.min(...done.map((r) => r.timeMs!)) : undefined;
    const bests = b.rows.flatMap((r) => (r.bestMs === undefined || r.ai ? [] : [r.bestMs]));
    const fastest = bests.length ? Math.min(...bests) : undefined;
    const els = b.rows.map((r, i) => {
      let el = this.boardRows.get(r.id);
      if (!el) {
        el = h('div', '');
        el.style.setProperty('--i', String(i));
        this.boardRows.set(r.id, el);
      }
      const key = JSON.stringify([r, top, fastest]);
      if (el.dataset.key === key) return el;
      const word = r.out ? '완주 못 함' : r.lost ? '끊김' : r.leftM === undefined ? '' : `${Math.max(10, Math.ceil(r.leftM / 10) * 10).toLocaleString('ko-KR')}m 남음`;
      const open = word !== '' && !r.out;
      const landed = el.dataset.open === '1' && !open;
      el.dataset.key = key;
      el.dataset.open = open ? '1' : '0';
      el.className = `hud-results__row${r.me ? ' is-player' : ''}${r.ai ? ' is-ai' : ''}${open ? ' is-running' : ''}${r.out ? ' is-out' : ''}`;
      el.replaceChildren();
      // 순위는 사람끼리만: AI는 순위 칸을 비우고 이름 앞에 칩을 단다(사용자 2026-12-23).
      h('span', 'hud-results__pos hud-num', el, r.rank === undefined ? '' : String(r.rank));
      const name = h('span', 'hud-results__name is-driver', el);
      const band = h('i', 'hud-results__team', name);
      if (!r.me) band.style.background = stripeColor(r.color);
      const driver = h('span', 'hud-results__driver', name);
      if (r.ai) h('span', 'rm-ai', driver, 'AI');
      driver.append(r.name);
      h('span', 'hud-results__car', name, r.car);
      // 1등(사람)과 그보다 빠른 AI는 기록, 나머지는 1등과의 차이 — 지금 레이스의 결과표와 같다.
      const time = word || (r.timeMs === undefined ? '' : top === undefined || r.timeMs <= top ? formatLapTime(r.timeMs) : formatGap(r.timeMs - top));
      h('span', `hud-results__time hud-num${word ? ' is-word' : ''}`, el, time);
      const best = r.ai || r.bestMs === undefined ? '' : formatLapTime(r.bestMs);
      h('span', `hud-results__best hud-num${best && r.bestMs === fastest ? ' is-fastest' : ''}`, el, best);
      // 방금 들어온 줄은 잠깐 밝아진다.
      if (landed && !still()) el.animate([{ backgroundColor: 'rgba(244, 245, 241, 0.34)' }, { backgroundColor: 'rgba(244, 245, 241, 0)' }], { duration: 1100, easing: 'ease-out' });
      return el;
    });
    const foot = h('div', 'hr-foot');
    if (b.clock !== undefined) {
      const c = h('span', `hr-foot__when${b.clock <= 10 ? ' is-late' : ''}`, foot, '종료까지 ');
      h('b', 'hud-num', c, clockText(b.clock));
    } else if (b.back !== undefined) {
      const c = h('span', 'hr-foot__when', foot);
      h('b', 'hud-num', c, String(Math.ceil(b.back)));
      c.append('초 뒤 대기실로 돌아갑니다.');
      const go = h('span', 'hr-foot__go', foot);
      keycap(go, 'Enter');
      go.append('지금 돌아가기');
    }
    if (!table.isConnected) {
      this.board.replaceChildren(head, cols, table, foot);
      table.replaceChildren(...els);
    } else {
      this.board.children[0]!.replaceWith(head);
      this.board.children[3]!.replaceWith(foot);
      reorder(table, els);
    }
  }
}
