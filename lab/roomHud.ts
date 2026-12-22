import './roomHud.css';
import { CinemaOverlay } from '../src/ui/hud/Cinema';
import { h } from '../src/ui/hud/dom';
import { formatLapTime } from '../src/ui/hud/format';
import { Hud, type HudState, type MinimapMarker } from '../src/ui/hud/Hud';
import { formatGap } from '../src/ui/hud/Results';
import { stripeColor } from '../src/ui/hud/teamColor';
import { SHOW } from '../src/app/showtime';
import { keycap } from '../src/ui/kit/promptBar';
import { markPlace } from './placeMark';

/**
 * 친구 방 주행 HUD 시안: 지금 레이스 HUD(src/ui/hud) 위에 방에서만 필요한 것만 얹는다 — 닉네임 타워 · 이름표 · 위 가운데 한 줄(종료 시계 · 끊김 · 포기) ·
 * 채워지는 결과표. 결승 순간은 지금 레이스의 연출 자막(Cinema.ts)을 그대로 쓰고 한 문장만 더한다. 상태 화면(lab/hudRoom.ts)과 출발 영상(scripts/docs/race-start-video.mjs)이 같이 쓴다.
 */

/** 타워의 한 줄(사람만 — AI는 결과표에만 있다). */
export interface TowerRow {
  id: string;
  name: string;
  color: string;
  rank: number;
  /** 나와의 차(ms, 부호 없이). 내 줄이거나 모르면 비운다. */
  gapMs?: number;
  /** 차이 대신: 완주 · 끊김(돌아올 수 있다) · 나감(돌아오지 않는다). */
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
}

/** 화면의 네모(px). */
export interface Box {
  l: number;
  r: number;
  t: number;
  b: number;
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

/** 결승 순간. place가 있으면(내 순위가 정해졌다) 지금 레이스의 결승 자막, 없으면 낱말만. */
export interface FinishCard {
  word: 'FINISH' | 'TIME UP';
  place?: number;
  total: number;
  timeMs?: number;
  bestMs?: number;
  /** 한 문장: 가까운 사람과의 공식 차이 · 누구의 기록을 기다리는지 · 완주하지 못함. */
  line?: string;
}

export interface ResultLine {
  id: string;
  name: string;
  car: string;
  color: string;
  /** 사람끼리의 정해진 순위. 없으면 AI이거나 아직 달리는 중 · 완주 못 함 · 더 빠른 기록이 올 수 있음. */
  rank?: number;
  ai?: boolean;
  /** AI를 사람 아래로 모은 표의 AI 줄, 그 가운데 첫 줄(위에 가는 줄). */
  aiBelow?: boolean;
  aiFirst?: boolean;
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

/** 이름표는 가까운 세 대까지. */
const TAGS = 3;
/** 이보다 멀면 뗀다(기록 도전과 같다). 가까운 쪽 한계(15m)는 없다 — 방에서는 바로 앞 차가 누군지가 가장 궁금하다. */
const TAG_FAR = 120;
/** 겹친 이름표는 두 층까지만 쌓는다. */
const TAG_LAYERS = 2;
/** 뗀 이름표는 이만큼(u) 떨어져야 다시 붙는다(경계에서 깜빡이지 않게). */
const TAG_BACK = 8;
/** OVERTAKE 판이 다 들어온 때(ms, OvertakePop의 앞 12%). */
const POP_IN = 0.12 * 1700;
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
  private readonly cinema: CinemaOverlay;
  private readonly cine: HTMLElement;
  private readonly board: HTMLElement;
  private readonly boardRows = new Map<string, HTMLElement>();
  private table: HTMLElement | undefined;
  private topKey = '';
  private finishKey = '';
  /** 떠 있는 OVERTAKE 판에 모인 수. */
  private passes = 0;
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
    this.board = h('div', 'hud-results hud-panel hud-frost hr-res', this.root);
    this.board.hidden = true;
    this.cinema = new CinemaOverlay(parent);
    this.cine = parent.querySelector<HTMLElement>('.cine')!;
  }

  update(state: HudState, markers: readonly MinimapMarker[], colors: readonly (string | undefined)[], dt: number, quiet = false): void {
    this.hud.update(state, markers, dt);
    markPlace(this.root.querySelector<HTMLElement>('.hud-pos')!, state.totalCars ?? 0);
    // 친구가 나가서 오른 순위는 내가 해낸 것이 아니다 → 번쩍이지 않는다.
    if (quiet) for (const a of this.root.querySelector('.hud-pos__flash')!.getAnimations()) a.cancel();
    // 미니맵 점: 사람은 타워 띠와 같은 색, AI는 지금의 검은 구슬을 조금 작게.
    this.root.querySelectorAll<SVGCircleElement>('.hud-map__marker.is-rival circle').forEach((c, i) => {
      const color = colors[i];
      c.style.fill = color ? stripeColor(color) : '';
      c.style.stroke = color ? 'var(--ink)' : '';
      c.setAttribute('r', color ? '5.6' : '3.4');
    });
  }

  /** quiet: 친구가 나가서 바뀐 순위(번쩍이지 않는다). */
  setTower(rows: readonly TowerRow[], quiet = false): void {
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
      const word = r.state && { done: '완주', lost: '끊김', left: '나감' }[r.state];
      el.className = `hud-stand__row${r.me ? ' is-player' : ''}${r.state === 'lost' || r.state === 'left' ? ' is-away' : ''}`;
      team!.hidden = !!r.me;
      team!.style.background = stripeColor(r.color);
      pos!.textContent = String(r.rank);
      name!.textContent = r.name;
      gap!.textContent = r.me ? '' : (word ?? (r.gapMs === undefined ? '' : (r.gapMs / 1000).toFixed(1)));
      gap!.classList.toggle('is-leader', !!word);
      return el;
    });
    const mine = rows.find((r) => r.me)?.rank;
    const el = els[rows.findIndex((r) => r.me)];
    if (!quiet && this.myRank !== undefined && mine !== undefined && mine !== this.myRank) {
      el?.animate([{ backgroundColor: mine < this.myRank ? '#2fe07a' : '#ff3b30' }, { backgroundColor: '#f4f5f1' }], { duration: 900, easing: 'ease-out' });
    }
    this.myRank = mine;
    reorder(this.tower, els);
  }

  /**
   * 가까운 것부터 제자리에, 겹치면 먼 것을 한 층 위로 올리고 꼬리를 늘인다. 셋째 층이 될 것과 내 차(mine)에 닿는 것은 뗀다.
   * all: 카운트다운 — 모두에게 붙이고 층도 막지 않는다(서 있는 동안은 읽을 틈이 있다).
   */
  setTags(tags: readonly Tag[], mine?: Box, all = false): void {
    const near = tags.filter((t) => t.d <= TAG_FAR).sort((a, b) => a.d - b.d).slice(0, all ? undefined : TAGS);
    const u = parseFloat(getComputedStyle(this.tagLayer).fontSize);
    const placed: (Box & { layer: number })[] = [];
    const keep = new Set<string>();
    for (const t of near) {
      let el = this.tagEls.get(t.id);
      const back = el ? 0 : TAG_BACK * u;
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
      el.classList.toggle('is-ahead', t.aheadMs !== undefined);
      el.style.setProperty('--c', stripeColor(t.color));
      el.querySelector<HTMLElement>('.hr-tag__name')!.textContent = t.name;
      gap.textContent = t.lost ? '끊김' : t.aheadMs === undefined ? '' : `${(t.aheadMs / 1000).toFixed(1)}초`;
      gap.hidden = gap.textContent === '';
      const w = plate.offsetWidth;
      const ph = plate.offsetHeight;
      let stem = 14 * u;
      let layer = 1;
      const box = (): Box => ({ l: t.x - w / 2, r: t.x + w / 2, t: t.y - stem - ph, b: t.y - stem });
      const hits = (p: Box, pad: number): boolean => {
        const b = box();
        return b.l < p.r + pad && b.r > p.l - pad && b.b > p.t - pad && b.t < p.b + pad;
      };
      for (const p of placed) {
        if (!hits(p, 5 * u)) continue;
        stem = t.y - p.t + 5 * u;
        layer = p.layer + 1;
      }
      if (!all && (layer > TAG_LAYERS || (mine && hits(mine, back)))) continue;
      keep.add(t.id);
      placed.push({ ...box(), layer });
      // 가까운 이름표가 먼 이름표의 꼬리 위로 온다.
      el.style.zIndex = String(near.length - placed.length);
      el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px)`;
      el.style.setProperty('--stem', `${stem.toFixed(1)}px`);
    }
    for (const [id, el] of this.tagEls) {
      if (keep.has(id)) continue;
      el.remove();
      this.tagEls.delete(id);
    }
  }

  /** 내가 앞질렀다. 판이 떠 있는 동안 또 앞지르면 판은 그대로 두고 ×2, ×3으로 올리고 이름은 마지막 사람만. */
  overtake(name: string): void {
    const pop = this.root.querySelector<HTMLElement>('.hud-ot')!;
    if (pop.hidden) {
      this.passes = 1;
      this.hud.overtake(name, false);
      return;
    }
    const tag = pop.querySelector<HTMLElement>('.hud-ot__tag')!;
    tag.replaceChildren('OVERTAKE ');
    const n = h('b', 'hr-ot__n', tag, `×${++this.passes}`);
    pop.querySelector('.hud-ot__name')!.textContent = name;
    for (const a of pop.getAnimations()) a.currentTime = POP_IN;
    if (!still()) n.animate([{ transform: 'scale(1.5)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.25,1)' });
  }

  /** 추월당했다: 초록 판을 바로 끄고, 앞지른 사람의 이름표가 0.6초 번쩍인다(글 없음 — 배지와 내 줄이 빨강으로 말한다). */
  passedBy(id: string): void {
    const pop = this.root.querySelector<HTMLElement>('.hud-ot')!;
    for (const a of pop.getAnimations()) a.finish();
    pop.hidden = true;
    const plate = this.tagEls.get(id)?.firstElementChild;
    plate?.animate(
      [
        { backgroundColor: '#f4f5f1', color: '#0b0d11' },
        { backgroundColor: '#f4f5f1', color: '#0b0d11', offset: 0.65 },
        { backgroundColor: 'rgba(11, 13, 17, 0.76)', color: '#f4f5f1' },
      ],
      { duration: 600 },
    );
  }

  /** 시계는 늘 가운데 한자리에 서고, 누가 들어왔는지 · 알림은 그 아래 줄에 붙는다(시계의 숫자가 튀지 않게). */
  setTop(t: TopLine): void {
    const key = JSON.stringify([t.clock === undefined ? null : clockText(t.clock), t.first, t.offline, t.quit !== undefined]);
    if (key !== this.topKey) {
      this.topKey = key;
      this.top.replaceChildren();
      if (t.clock !== undefined) {
        const el = h('div', `hr-clock hud-panel${t.clock <= 10 ? ' is-late' : ''}`, this.top);
        h('span', 'hr-clock__k', el, '종료까지');
        h('span', 'hr-clock__n hud-num', el, clockText(t.clock));
      }
      if (t.first) {
        const who = h('div', 'hr-who hud-panel', this.top);
        h('i', 'hr-band', who).style.background = stripeColor(t.first.color);
        h('span', '', who, `${t.first.name} 완주`);
      }
      if (t.offline) {
        const el = h('div', 'hr-note hud-panel is-offline', this.top);
        h('b', '', el, '계속 달리세요');
        h('span', '', el, '다시 연결하는 중입니다.');
      }
      if (t.quit !== undefined) {
        const el = h('div', 'hr-note hud-panel is-quit', this.top);
        keycap(el, 'Esc');
        h('b', '', el, '한 번 더 누르면 포기하고 대기실로 갑니다.');
        h('i', 'hr-note__left', el);
      }
    }
    if (t.quit !== undefined) this.top.querySelector<HTMLElement>('.hr-note__left')!.style.transform = `scaleX(${t.quit.toFixed(3)})`;
  }

  /** 결승 순간: 주행 HUD를 모두 걷고(지금 레이스와 같다) 왼쪽 아래 자막만. 순위가 정해지면 1 · 2 · 3위는 색종이도. */
  setFinish(card: FinishCard | undefined): void {
    const key = JSON.stringify(card) ?? '';
    if (key === this.finishKey) return;
    this.finishKey = key;
    this.hud.setCinema(!!card);
    if (!card) return this.cinema.clear();
    this.cinema.update({ letterbox: SHOW.finishBars, title: 0, fade: 0, skippable: false });
    const cap = this.cine.querySelector<HTMLElement>('.cine-cap')!;
    const time = card.timeMs === undefined ? '' : formatLapTime(card.timeMs);
    if (card.place === undefined) {
      cap.className = 'cine-cap';
      cap.replaceChildren();
      h('div', 'hr-cap__word', cap, card.word);
      if (time) h('b', '', h('div', 'cine-cap__time', cap), time);
      requestAnimationFrame(() => cap.classList.add('is-on'));
    } else {
      this.cinema.showFinish(card.place, card.total, time, card.bestMs === undefined ? undefined : formatLapTime(card.bestMs));
      markPlace(cap.querySelector<HTMLElement>('.cine-cap__place')!, card.total);
      if (card.place <= 3) this.cinema.celebrate(card.place);
    }
    // 문장이 없어도 한 줄을 비워 둔다: 낱말에서 순위로 바뀔 때 기록이 위아래로 움직이지 않게.
    h('div', 'hr-cap__line', cap, card.line ?? '');
  }

  setBoard(b: ResultBoard | undefined): void {
    this.board.hidden = !b;
    if (b) {
      this.setFinish(undefined);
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
      h('span', 'hud-results__p', place, 'P');
      place.append(String(b.place));
      h('span', 'hud-results__of hud-num', place, `/${b.total}`);
      markPlace(place, b.total);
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
      el.className = `hud-results__row${r.me ? ' is-player' : ''}${r.ai ? ' is-ai' : ''}${r.aiFirst ? ' is-ai-first' : ''}${open ? ' is-running' : ''}${r.out ? ' is-out' : ''}`;
      el.replaceChildren();
      h('span', 'hud-results__pos hud-num', el, r.ai ? 'AI' : r.rank === undefined ? '' : String(r.rank));
      const name = h('span', 'hud-results__name is-driver', el);
      const band = h('i', 'hud-results__team', name);
      if (!r.me) band.style.background = stripeColor(r.color);
      h('span', 'hud-results__driver', name, r.name);
      h('span', 'hud-results__car', name, r.car);
      // 1등(사람)과 그보다 빠른 AI는 기록, 나머지는 1등과의 차이 — 지금 레이스의 결과표와 같다. 아래로 모은 AI는 저희끼리 견줄 기준이 없어 기록.
      const time = word || (r.timeMs === undefined ? '' : top === undefined || r.timeMs <= top || r.aiBelow ? formatLapTime(r.timeMs) : formatGap(r.timeMs - top));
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
