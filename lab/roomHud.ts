import './roomHud.css';
import { h } from '../src/ui/hud/dom';
import { formatLapTime } from '../src/ui/hud/format';
import { Hud, type HudState, type MinimapMarker } from '../src/ui/hud/Hud';
import { formatGap } from '../src/ui/hud/Results';
import { stripeColor } from '../src/ui/hud/teamColor';
import { keycap } from '../src/ui/kit/promptBar';

/**
 * 친구 방 주행 HUD 시안: 지금 레이스 HUD(src/ui/hud) 위에 방에서만 필요한 것만 얹는다 — 닉네임 타워 · 이름표 · 위 가운데 한 줄(종료 시계 · 끊김 · 포기) ·
 * 결승 판 · 채워지는 결과표. 상태 화면(lab/hudRoom.ts)과 출발 영상(scripts/docs/race-start-video.mjs)이 같이 쓴다.
 */

/** 타워의 한 줄. 사람은 순위 숫자, AI는 그 자리에 「AI」. */
export interface TowerRow {
  id: string;
  name: string;
  color: string;
  /** 사람끼리의 순위. 없으면 AI. */
  rank?: number;
  /** 사람 선두와의 차(ms). 모르면 비운다. */
  gapMs?: number;
  /** 간격 대신: 완주 · 끊김(돌아올 수 있다) · 나감(돌아오지 않는다). */
  state?: 'done' | 'lost' | 'left';
  me?: boolean;
}

/** 차 위 이름표. x · y = 화면 px(차 지붕 위 한 점), d = 카메라 거리(m). */
export interface Tag {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  d: number;
  /** 바로 앞사람이면 그 사람과의 시간 차(ms). */
  aheadMs?: number;
  /** 끊겨 사라지는 중. */
  lost?: boolean;
  /** 내 차와 겹쳤다: 이름표가 내 차 위에 얹혀 앞을 가리니 뗀다. */
  over?: boolean;
}

/** 위 가운데: 종료 시계 · 알림 한 줄. */
export interface TopLine {
  /** 남은 초(올림). 없으면 시계가 없다. */
  clock?: number;
  /** 시계가 왜 떴는지(처음 몇 초만): 먼저 들어온 사람. */
  first?: { name: string; color: string };
  /** 내 인터넷이 끊겼다. */
  offline?: boolean;
  /** Esc를 한 번 눌렀다. 남은 몫(1 → 0). */
  quit?: number;
}

export interface FinishCard {
  word: 'FINISH' | 'TIME UP';
  timeMs?: number;
  /** 한 문장(가까운 사람과의 공식 차이 · 지금 순위). */
  line: string;
}

export interface ResultLine {
  id: string;
  name: string;
  car: string;
  color: string;
  /** 사람끼리의 순위. 없으면 AI이거나 아직 달리는 중. */
  rank?: number;
  ai?: boolean;
  me?: boolean;
  timeMs?: number;
  bestMs?: number;
  /** 아직 달린다: 「2/2랩」. */
  running?: string;
  /** 완주 못 함. */
  out?: boolean;
}

export interface ResultBoard {
  /** 모두 끝나 순위가 정해졌는가. 정해지기 전에는 큰 순위 · 우승을 쓰지 않는다. */
  final: boolean;
  title: string;
  sub: string;
  /** 확정된 내 순위(완주했을 때만)와 사람 수. */
  place?: number;
  total: number;
  rows: readonly ResultLine[];
  /** 채워지는 동안: 남은 초. */
  clock?: number;
  /** 다 찬 뒤: 대기실까지 남은 초. */
  back?: number;
}

/** 이름표는 가까운 세 대까지. */
const TAGS = 3;
/** 이보다 멀면 뗀다(기록 도전과 같다). 가까운 쪽 한계(15m)는 없다 — 방에서는 옆에 선 차와 바로 앞 차가 누군지가 가장 궁금하다. */
const TAG_FAR = 120;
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
  private readonly tower: HTMLElement;
  private readonly towerRows = new Map<string, HTMLElement>();
  private readonly tagLayer: HTMLElement;
  private readonly tagEls = new Map<string, HTMLElement>();
  private readonly top: HTMLElement;
  private readonly fin: HTMLElement;
  private readonly board: HTMLElement;
  private readonly boardRows = new Map<string, HTMLElement>();
  private table: HTMLElement | undefined;
  private topKey = '';
  private boardKey = '';
  private myRank: number | undefined;

  constructor(parent: HTMLElement) {
    this.hud = new Hud(parent);
    this.root = parent.querySelector<HTMLElement>('.hud')!;
    this.root.classList.add('is-room');
    // 이름표는 장면 위 글자라 다른 판들 아래에 깐다.
    this.tagLayer = h('div', 'hr-tags');
    this.root.prepend(this.tagLayer);
    this.tower = h('div', 'hr-list', this.root.querySelector<HTMLElement>('.hud-stand')!);
    this.top = h('div', 'hr-top', this.root);
    this.fin = h('div', 'hr-fin', this.root);
    this.fin.hidden = true;
    this.board = h('div', 'hud-results hud-panel hud-frost hr-res', this.root);
    this.board.hidden = true;
  }

  update(state: HudState, markers: readonly MinimapMarker[], colors: readonly (string | undefined)[], dt: number): void {
    this.hud.update(state, markers, dt);
    // 미니맵 점: 사람은 타워 띠와 같은 색, AI는 지금의 검은 구슬을 조금 작게.
    this.root.querySelectorAll<SVGCircleElement>('.hud-map__marker.is-rival circle').forEach((c, i) => {
      const color = colors[i];
      c.style.fill = color ? stripeColor(color) : '';
      c.style.stroke = color ? 'var(--ink)' : '';
      c.setAttribute('r', color ? '5.6' : '3.4');
    });
  }

  setTower(rows: readonly TowerRow[]): void {
    const els = rows.map((r) => {
      let el = this.towerRows.get(r.id);
      if (!el) {
        el = h('div', 'hud-stand__row');
        h('i', 'hud-stand__team', el);
        h('span', 'hud-stand__pos hud-num', el);
        h('span', 'hud-stand__name', el);
        h('span', 'hud-stand__gap hud-num', el);
        this.towerRows.set(r.id, el);
      }
      const [team, pos, name, gap] = [...el.children] as HTMLElement[];
      const word = r.state === 'done' ? '완주' : r.state === 'lost' ? '끊김' : r.state === 'left' ? '나감' : r.rank === 1 ? '선두' : '';
      el.className = `hud-stand__row${r.me ? ' is-player' : ''}${r.rank === undefined ? ' is-ai' : ''}${r.state === 'lost' || r.state === 'left' ? ' is-away' : ''}`;
      team!.hidden = !!r.me;
      team!.style.background = stripeColor(r.color);
      pos!.textContent = r.rank === undefined ? 'AI' : String(r.rank);
      name!.textContent = r.name;
      gap!.textContent = word || (r.gapMs === undefined || r.rank === undefined ? '' : `+${(r.gapMs / 1000).toFixed(1)}`);
      gap!.classList.toggle('is-leader', word !== '');
      return el;
    });
    const mine = rows.find((r) => r.me)?.rank;
    const el = els[rows.findIndex((r) => r.me)];
    if (this.myRank !== undefined && mine !== undefined && mine !== this.myRank) {
      el?.animate([{ backgroundColor: mine < this.myRank ? '#2fe07a' : '#ff3b30' }, { backgroundColor: '#f4f5f1' }], { duration: 900, easing: 'ease-out' });
    }
    this.myRank = mine;
    reorder(this.tower, els);
  }

  /** 가까운 것부터 제자리에, 겹치면 먼 것을 위로 올리고 꼬리를 늘인다. */
  setTags(tags: readonly Tag[]): void {
    const near = tags.filter((t) => !t.over && t.d <= TAG_FAR).sort((a, b) => a.d - b.d).slice(0, TAGS);
    const keep = new Set(near.map((t) => t.id));
    for (const [id, el] of this.tagEls) {
      if (keep.has(id)) continue;
      el.remove();
      this.tagEls.delete(id);
    }
    const u = parseFloat(getComputedStyle(this.tagLayer).fontSize);
    const placed: { l: number; r: number; t: number; b: number }[] = [];
    for (const t of near) {
      let el = this.tagEls.get(t.id);
      if (!el) {
        el = h('div', 'hr-tag', this.tagLayer);
        const plate = h('span', 'hr-tag__plate', el);
        h('i', 'hr-tag__band', plate);
        h('span', 'hr-tag__name', plate);
        h('span', 'hr-tag__gap', plate);
        h('i', 'hr-tag__stem', el);
        this.tagEls.set(t.id, el);
      }
      const plate = el.firstElementChild as HTMLElement;
      const gap = el.querySelector<HTMLElement>('.hr-tag__gap')!;
      el.classList.toggle('is-lost', !!t.lost);
      el.style.setProperty('--c', stripeColor(t.color));
      el.querySelector<HTMLElement>('.hr-tag__name')!.textContent = t.name;
      gap.textContent = t.lost ? '연결 끊김' : t.aheadMs === undefined ? '' : `${(t.aheadMs / 1000).toFixed(1)}초`;
      gap.hidden = gap.textContent === '';
      const w = plate.offsetWidth;
      const ph = plate.offsetHeight;
      let stem = 14 * u;
      const box = (): { l: number; r: number; t: number; b: number } => ({ l: t.x - w / 2, r: t.x + w / 2, t: t.y - stem - ph, b: t.y - stem });
      for (const p of placed) {
        const b = box();
        if (b.l < p.r + 6 * u && b.r > p.l - 6 * u && b.b > p.t - 5 * u && b.t < p.b) stem = t.y - p.t + 5 * u;
      }
      placed.push(box());
      // 가까운 이름표가 먼 이름표의 꼬리 위로 온다.
      el.style.zIndex = String(TAGS - placed.length);
      el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px)`;
      el.style.setProperty('--stem', `${stem.toFixed(1)}px`);
    }
  }

  setTop(t: TopLine): void {
    const key = JSON.stringify([t.clock === undefined ? null : clockText(t.clock), t.first, t.offline, t.quit !== undefined]);
    if (key !== this.topKey) {
      this.topKey = key;
      this.top.replaceChildren();
      if (t.clock !== undefined) {
        const el = h('div', `hr-clock hud-panel${t.clock <= 10 ? ' is-late' : ''}`, this.top);
        if (t.first) {
          const who = h('span', 'hr-clock__who', el);
          h('i', 'hr-band', who).style.background = stripeColor(t.first.color);
          h('span', 'hr-clock__nick', who, t.first.name);
          who.append(' 완주');
        }
        h('span', 'hr-clock__k', el, '종료까지');
        h('span', 'hr-clock__n hud-num', el, clockText(t.clock));
      }
      if (t.offline) {
        const el = h('div', 'hr-note hud-panel is-offline', this.top);
        h('b', '', el, '연결이 끊겼습니다');
        h('span', '', el, '다시 연결하는 중이니 계속 달리세요');
      }
      if (t.quit !== undefined) {
        const el = h('div', 'hr-note hud-panel is-quit', this.top);
        keycap(el, 'Esc');
        h('b', '', el, '한 번 더 누르면 레이스를 포기합니다');
        h('i', 'hr-note__left', el);
      }
    }
    if (t.quit !== undefined) this.top.querySelector<HTMLElement>('.hr-note__left')!.style.transform = `scaleX(${t.quit.toFixed(3)})`;
  }

  setFinish(card: FinishCard | undefined): void {
    this.fin.hidden = !card;
    if (!card) return;
    this.fin.replaceChildren();
    h('div', 'hr-fin__word hud-wide', this.fin, card.word);
    const body = h('div', 'hr-fin__body hud-panel', this.fin);
    if (card.timeMs !== undefined) h('div', 'hr-fin__time hud-num', body, formatLapTime(card.timeMs));
    h('div', 'hr-fin__line', body, card.line);
  }

  setBoard(b: ResultBoard | undefined): void {
    this.board.hidden = !b;
    this.root.classList.toggle('is-cinema', !!b);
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
    this.board.classList.toggle('is-gold', b.final && b.place === 1);
    const head = h('div', 'hud-results__head');
    if (b.final && b.place !== undefined) {
      const place = h('div', 'hud-results__place hud-wide', head);
      h('span', 'hud-results__p', place, 'P');
      place.append(String(b.place));
      h('span', 'hud-results__of hud-num', place, `/${b.total}`);
    }
    const titles = h('div', 'hud-results__titles', head);
    h('div', 'hud-results__title hud-wide', titles, b.title);
    h('div', 'hud-results__sub', titles, b.sub);
    const cols = h('div', 'hud-results__cols');
    for (const c of ['순위', '닉네임 · 차', '기록', '1등과 차이', '최고 랩']) h('span', '', cols, c);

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
      const landed = el.dataset.running === '1' && !r.running;
      el.dataset.key = key;
      el.dataset.running = r.running ? '1' : '0';
      el.className = `hud-results__row${r.me ? ' is-player' : ''}${r.ai ? ' is-ai' : ''}${r.running ? ' is-running' : ''}${r.out ? ' is-out' : ''}`;
      el.replaceChildren();
      h('span', 'hud-results__pos hud-num', el, r.ai ? 'AI' : r.rank === undefined ? '' : String(r.rank));
      const name = h('span', 'hud-results__name is-driver', el);
      const band = h('i', 'hud-results__team', name);
      if (!r.me) band.style.background = stripeColor(r.color);
      h('span', 'hud-results__driver', name, r.name);
      h('span', 'hud-results__car', name, r.car);
      const time = r.running ?? (r.out ? '완주 못 함' : r.timeMs === undefined ? '' : formatLapTime(r.timeMs));
      h('span', `hud-results__time hud-num${r.running || r.out ? ' is-word' : ''}`, el, time);
      const gap = r.timeMs === undefined || top === undefined || r.ai || r.timeMs - top < 1 ? '' : formatGap(r.timeMs - top);
      h('span', 'hud-results__gap hud-num', el, gap);
      h('span', `hud-results__best hud-num${r.bestMs !== undefined && r.bestMs === fastest ? ' is-fastest' : ''}`, el, r.bestMs === undefined ? '' : formatLapTime(r.bestMs));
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
      c.append('초 뒤 대기실로 돌아갑니다');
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
