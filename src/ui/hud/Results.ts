import type { Prompt } from '../kit/promptBar';
import { formatLapTime } from './format';
import { h } from './dom';
import { RESULT_ACTIONS, drawResultActions } from './resultActions';
import { stripeColor } from './teamColor';

export interface ResultRow {
  position: number;
  name: string;
  /** 드라이버 이름·약칭과 팀 색(있으면 차 이름 앞에 보여 준다). */
  driver?: string;
  tag?: string;
  color?: string;
  /** 완주 시간(ms). 없으면 "+n랩"이나 DNF. */
  timeMs?: number;
  bestLapMs?: number;
  isPlayer: boolean;
}

/** 결과표 머리말(없으면 제목만). */
export interface ResultInfo {
  /** 플레이어 순위와 전체 차 수. */
  position?: number;
  total?: number;
  /** 트랙·랩·시간대·날씨 한 줄. */
  subtitle?: string;
  /** 표 아래(판의 맨 끝) 한 줄 — 로그인 전 레이스의 안내(GUEST_RACE_NOTE · 계정 기록 설계 4절). 없으면 줄도 없다. */
  note?: string;
}

const PLACE = ['is-gold', 'is-silver', 'is-bronze'];
/** 상위 3위의 제목은 순간 알림 낱말이라 영어 그대로, 그 밖의 기본 제목은 정보 라벨이라 한글. */
const HEAD = ['VICTORY', 'PODIUM', 'PODIUM'];
const DEFAULT_TITLE = '레이스 결과';

/** 내 줄의 드라이버 칸에 적는 말. */
const PLAYER_DRIVER = '나';

/** 드라이버 칸에 적을 이름: 상대 줄은 이름(없으면 약칭, 둘 다 없으면 없음), 내 줄은 "나". */
export function resultDriver(r: Pick<ResultRow, 'driver' | 'tag' | 'isPlayer'>): string | undefined {
  if (r.isPlayer) return PLAYER_DRIVER;
  return r.driver || r.tag || undefined;
}

/** 결과표 한 줄의 이름 쪽 열. */
export interface ResultCells {
  /** 드라이버 칸. 표에 드라이버 칸이 없으면(상대의 드라이버 정보가 하나도 없을 때) 없음 = 차 이름만 한 칸으로 쓴다. */
  driver?: string;
  /** 차 이름. */
  car: string;
  /** 줄 앞 띠에 칠할 팀 색(밝기 바닥 적용). 없으면 빈 글자 — 내 줄의 띠는 판에 맞는 색을 CSS가 칠한다. */
  stripe: string;
}

/**
 * 줄마다 이름 쪽 열에 넣을 것. 상대에게 드라이버 정보가 하나라도 있으면 모든 줄이 같은 열 구조다
 * (띠 + 드라이버 칸 + 차 칸 — 내 줄은 드라이버 칸에 "나"). 하나도 없으면(연습 주행 등) 차 이름만 쓴다.
 */
export function resultCells(rows: readonly ResultRow[]): ResultCells[] {
  const withDrivers = rows.some((r) => !r.isPlayer && resultDriver(r) !== undefined);
  return rows.map((r) => {
    if (!withDrivers) return { car: r.name, stripe: '' };
    return { driver: resultDriver(r) ?? '', car: r.name, stripe: r.isPlayer || !r.color ? '' : stripeColor(r.color) };
  });
}

/** 1위와의 차(+1.234, 1분 넘으면 +1:02.345). 랩 시간처럼 반올림 대신 버린다. */
export function formatGap(ms: number): string {
  const t = Math.floor(Math.max(0, ms));
  if (t < 60_000) return `+${Math.floor(t / 1000)}.${String(t % 1000).padStart(3, '0')}`;
  return `+${formatLapTime(t)}`;
}

/**
 * 레이스 결과표(완주 뒤 화면 오른쪽): 큰 순위 → 표(줄이 차례로 들어온다). 내 줄은 흰 판, 전체 최고 랩은 보라.
 * 드라이버 정보가 오면 모든 줄이 같은 열 구조다: 팀 색 띠 + 드라이버 이름 + 작은 차 이름. 내 줄도 드라이버 칸("나")과
 * 차 칸을 따로 써서 차 이름이 다른 줄과 같은 자리·같은 굵기로 선다(띠는 흰 판에 맞는 먹색).
 * 주행 중 순위표(`Standings.ts`)는 다르다 — 거기서는 내 줄이 차 이름이다.
 */
export class Results {
  private readonly root: HTMLElement;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'hud-results hud-panel hud-frost', parent);
    this.root.hidden = true;
  }

  /** title을 주지 않으면 기본 제목 "레이스 결과"(상위 3위는 VICTORY·PODIUM이 대신한다). */
  show(rows: readonly ResultRow[], title: string = DEFAULT_TITLE, info: ResultInfo = {}): void {
    this.root.replaceChildren();
    const pos = info.position;
    const podium = pos !== undefined && pos >= 1 && pos <= 3;
    this.root.className = `hud-results hud-panel hud-frost${podium ? ` ${PLACE[pos - 1]}` : ''}`;
    const head = h('div', 'hud-results__head', this.root);
    if (pos !== undefined) {
      const place = h('div', 'hud-results__place hud-wide', head);
      place.append(String(pos));
      h('span', 'hud-results__unit', place, '위');
      if (info.total) h('span', 'hud-results__of hud-num', place, `/${info.total}`);
    }
    const titles = h('div', 'hud-results__titles', head);
    h('div', 'hud-results__title hud-wide', titles, podium ? HEAD[pos - 1]! : title);
    if (info.subtitle) h('div', 'hud-results__sub', titles, info.subtitle);

    const cells = resultCells(rows);
    const cols = h('div', 'hud-results__cols', this.root);
    for (const c of ['순위', cells.some((c) => c.driver !== undefined) ? '드라이버 · 차' : '차', '기록', '최고 랩']) h('span', '', cols, c);

    const table = h('div', 'hud-results__table', this.root);
    const winner = rows.find((r) => r.timeMs !== undefined)?.timeMs;
    let fastest: number | undefined;
    for (const r of rows) if (r.bestLapMs !== undefined && (fastest === undefined || r.bestLapMs < fastest)) fastest = r.bestLapMs;
    rows.forEach((r, i) => {
      const row = h('div', `hud-results__row${r.isPlayer ? ' is-player' : ''}`, table);
      row.style.setProperty('--i', String(i));
      h('span', 'hud-results__pos hud-num', row, String(r.position));
      const cell = cells[i]!;
      if (cell.driver === undefined) {
        h('span', 'hud-results__name', row, cell.car);
      } else {
        const name = h('span', 'hud-results__name is-driver', row);
        // 띠는 순위와 이름 사이 틈에 놓인다(칸을 차지하지 않는다). 내 줄의 띠 색은 CSS가 판에 맞춰 칠한다.
        if (cell.stripe !== '') h('i', 'hud-results__team', name).style.background = cell.stripe;
        else if (r.isPlayer) h('i', 'hud-results__team', name);
        h('span', 'hud-results__driver', name, cell.driver);
        h('span', 'hud-results__car', name, cell.car);
      }
      const time = r.timeMs === undefined ? 'DNF' : i === 0 || winner === undefined ? formatLapTime(r.timeMs) : formatGap(r.timeMs - winner);
      h('span', 'hud-results__time hud-num', row, time);
      const best = h('span', 'hud-results__best hud-num', row, r.bestLapMs === undefined ? '--:--.---' : formatLapTime(r.bestLapMs));
      if (r.bestLapMs !== undefined && r.bestLapMs === fastest) best.classList.add('is-fastest');
    });
    if (info.note) h('p', 'hud-results__note', this.root, info.note).style.setProperty('--i', String(rows.length));
    this.root.hidden = false;
  }

  /**
   * 떠 있는 결과표의 아래 한 줄만 바꾼다(로그인하면 없애고 로그아웃하면 다시 — 표는 다시 그리지 않아 줄이 다시 떠오르지 않는다).
   * 숨어 있으면 아무것도 하지 않는다(다음 show가 info.note로 정한다).
   */
  setNote(note: string | undefined): void {
    if (this.root.hidden) return;
    const el = this.root.querySelector('.hud-results__note');
    if ((el?.textContent ?? undefined) === note) return;
    el?.remove();
    if (!note) return;
    const line = h('p', 'hud-results__note', this.root, note);
    this.root.querySelector(RESULT_ACTIONS)?.before(line);
  }

  /** 떠 있는 결과표의 맨 아래에 단추를 놓는다(resultActions.ts). 숨어 있으면 아무것도 하지 않는다. */
  setActions(actions: readonly Prompt[]): void {
    if (!this.root.hidden) drawResultActions(this.root, actions);
  }

  /** 이미 숨어 있으면 DOM을 건드리지 않는다(같은 값을 다시 써도 속성 변경이 일어난다). */
  hide(): void {
    if (!this.root.hidden) this.root.hidden = true;
  }
}
