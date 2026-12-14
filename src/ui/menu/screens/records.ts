import './records.css';
import { carThumbBox, carThumbUrl } from '../../../data/carThumbs';
import { SURFACES } from '../../../data/challenge';
import { TRACKS } from '../../../data/tracks';
import type { BoardCourse } from '../../../online/api';
import type { GhostStore } from '../../../save/ghostStore';
import { RELOAD_LABEL, STORAGE_WARNING, SURFACE_NAME } from '../../copy';
import { h } from '../../kit/dom';
import { dirFromCode } from '../../kit/focusNav';
import { TRACK_MAP_H, button, focusable, trackHead } from '../../kit/parts';
import type { Prompt } from '../../kit/promptBar';
import { unitGap } from '../model';
import type { MenuContext, MenuRecords, RecordsLoad, ScreenHandle, ScreenRender } from '../types';
import { challengeCells, type ChallengeCell } from './challengeModel';
import { MOVE_V, backPrompt, boardKey, boardPrompt, frame, isSelectKey } from './common';
import { recordsBoardCourse } from './leaderboardModel';
import { CAREER_K, CELL_K, careerStats, recordEntries, type RecordEntry, type Stat } from './recordsModel';
import { trackHeadData } from './setupModel';

/** 기록 도전 기록이 없을 때(로그인 전 — 계정 사본이 없다) 쓰는 빈 저장소. */
const NO_GHOSTS: Pick<GhostStore, 'slot'> = { slot: () => undefined };
/** 레이스 기록이 없을 때(로그인 전)의 통산. */
const NO_STATS = { races: 0, wins: 0, distanceKm: 0 };

/** 이름표 + 값(+ 작은 단위) 칸 줄. 단위 띄어쓰기는 메뉴 공통 규칙(라틴 단위는 한 칸, %는 붙임). */
function statCells(parent: Element, stats: readonly Stat[], cls: string): HTMLElement {
  const row = h('div', `k-cells ${cls}`, parent);
  for (const s of stats) {
    const cell = h('div', 'k-cell', row);
    h('span', 'k-cell__k', cell, s.k);
    const v = h('span', 'k-cell__v k-num', cell, s.v);
    if (s.unit) h('span', 'mn-rec__unit', v, `${unitGap(s.unit)}${s.unit}`);
  }
  return row;
}

/**
 * 받는 중의 값 자리: 빈 막대(킷 .k-skel — 가짜 숫자 대신). 막대는 그 자리 값과 같은 글자 줄(line = 값의 클래스 — 글자 크기·줄 높이) 안에
 * 글자처럼 서서, 답이 와 값이 들어와도 칸 높이가 그대로다. bar로 막대 크기를 준다(records.css).
 */
function skel(parent: Element, line: string, bar: string): void {
  const el = h('span', `${line} mn-rec__skelline`, parent);
  el.setAttribute('aria-hidden', 'true');
  h('span', `k-skel ${bar}`, el);
}

/** 받는 중의 이름표 + 빈 막대 칸 줄(statCells와 같은 짜임). */
function skelCells(parent: Element, labels: readonly string[], cls: string): void {
  const row = h('div', `k-cells ${cls}`, parent);
  for (const k of labels) {
    const cell = h('div', 'k-cell', row);
    h('span', 'k-cell__k', cell, k);
    skel(cell, 'k-cell__v', 'mn-rec__skel');
  }
}

/**
 * 받는 중의 트랙 한 칸: 기록이 있는 칸(recordSection)과 같은 짜임 — 트랙 머리(실제 이름) · 최고 랩 · 차 그림 자리 · 조건 칸 · 기록 도전 줄.
 * 값 자리는 빈 막대뿐이다(숫자도 「기록 없음」도 말하지 않는다 — 아직 모른다). 기록 도전 줄은 포커스하지 않는다(답이 온 뒤에).
 */
function skeletonSection(parent: Element, e: RecordEntry): void {
  const sec = h('section', 'mn-record k-enter is-skel', parent);
  sec.setAttribute('aria-label', `${e.track} 최고 랩`);
  const head = h('div', 'mn-record__head', sec);
  const track = TRACKS.find((t) => t.id === e.trackId);
  if (track) trackHead(head).set(trackHeadData(track, TRACK_MAP_H.sm));
  else h('div', 'k-track__name', head, e.track);
  const hero = h('div', 'mn-record__hero', sec);
  const lap = h('div', 'mn-record__lap', hero);
  h('span', 'k-label', lap, '최고 랩');
  skel(lap, 'mn-record__v', 'mn-record__skel-v');
  // 차 그림 자리(비워 둔다 — 답이 와도 칸 높이가 그대로)
  h('span', 'mn-record__thumb', hero).setAttribute('aria-hidden', 'true');
  const table = h('div', 'mn-record__table', sec);
  skelCells(table, Object.values(CELL_K), 'mn-record__cells');
  const row = h('div', 'mn-record__chal', h('div', 'mn-record__chalwrap', table));
  h('span', 'k-label mn-record__chal-k', row, '기록 도전');
  for (const surface of SURFACES) {
    const cell = h('span', 'mn-record__chal-cell', row);
    h('span', 'mn-record__chal-s', cell, SURFACE_NAME[surface]);
    // 시각 · 그 차(두 줄 — 기록이 있는 칸과 같은 글자 줄)
    skel(cell, 'mn-record__chal-v', 'mn-record__skel-chal');
    skel(cell, 'mn-record__chal-car', 'mn-record__skel-car');
  }
}

/**
 * 못 받음(이 PC에 사본도 없다 — 계정 기록 설계 4절): 기록지 자리에 한 줄 + 「다시 불러오기」(처음 포커스). 랭킹 화면의 못 불러옴과 같은 말.
 */
function failedRecords(ctx: MenuContext, root: HTMLElement, load: RecordsLoad): ScreenHandle {
  const body = frame(root, '기록');
  body.classList.add('mn-records');
  const box = h('div', 'mn-rec__fail k-enter', body);
  box.dataset.plateHost = '';
  h('p', 'mn-rec__failline', box, '기록을 불러오지 못했습니다');
  const retry = button(box, RELOAD_LABEL, () => load.retry());
  return {
    prompts: [{ keys: ['Enter'], label: RELOAD_LABEL, action: () => load.retry() }, backPrompt(ctx)],
    focus: retry,
  };
}

/**
 * 「기록 도전」 한 줄(트랙 칸의 맨 아래): 이름표 + 노면 세 칸(시각 + 그 차). 포커스할 수 있는 줄이다 —
 * Enter·클릭이면 그 트랙의 기록 도전 설정(open). 빈 칸은 빈 시간(흐리게), 차는 짧은 이름(「Ferrari 812」 — 칸이 좁다).
 * 지금은 없는 차의 id처럼 긴 이름만 칸 안에서 말줄임표로 줄인다.
 */
function challengeRow(parent: Element, trackId: string, track: string, list: readonly ChallengeCell[], open: () => void): HTMLButtonElement {
  const wrap = h('div', 'mn-record__chalwrap', parent);
  const row = focusable(wrap, 'mn-record__chal', '', open);
  // L 랭킹이 이 줄의 트랙을 읽는다.
  row.dataset.track = trackId;
  // 읽어 주는 이름: 칸들을 이어 붙인 글자 대신 한 문장으로.
  const said = list.map((c) => (c.empty ? `${c.k} 기록 없음` : `${c.k} ${c.v}${c.car ? ` ${c.car}` : ''}`));
  row.setAttribute('aria-label', `${track} 기록 도전 — ${said.join(', ')}`);
  h('span', 'k-label mn-record__chal-k', row, '기록 도전');
  for (const c of list) {
    const cell = h('span', 'mn-record__chal-cell', row);
    h('span', 'mn-record__chal-s', cell, c.k);
    h('span', `mn-record__chal-v${c.empty ? ' is-empty' : ' k-num'}`, cell, c.v);
    if (c.car) h('span', 'mn-record__chal-car', cell, c.car);
  }
  return row;
}

/**
 * 트랙 한 칸: 지도·이름 → 최고 랩(가장 큰 숫자) + 그 기록을 낸 차 → 조건·평균 속도·날짜 → 기록 도전 줄.
 * 조건 칸과 기록 도전 줄은 한 4열 격자(.mn-record__table)에 선다(열이 위아래로 맞는다).
 * 레이스 기록이 없으면 큰 빈 시간 대신 한 줄(「아직 레이스 기록이 없습니다」) + 그리로 가는 버튼(race) — 칸이 짧아
 * 1080p에서도 둘째 트랙까지 한 화면에 들어간다.
 */
function recordSection(parent: Element, e: RecordEntry, race: () => void, challenge: (table: HTMLElement) => void): void {
  const sec = h('section', `mn-record k-enter${e.has ? '' : ' is-empty'}`, parent);
  sec.setAttribute('aria-label', `${e.track} 최고 랩`);

  const head = h('div', 'mn-record__head', sec);
  // 트랙 머리(지도 + 이름 + 영문·길이): 메인·레이스 설정과 같은 부품.
  const track = TRACKS.find((t) => t.id === e.trackId);
  if (track) trackHead(head).set(trackHeadData(track, TRACK_MAP_H.sm));
  else h('div', 'k-track__name', head, e.track);
  // 머리줄 오른쪽: 그 기록을 낸 차 이름(바로 아래 차 그림과 한 단을 이룬다).
  if (e.car) {
    const name = h('div', 'mn-record__carname', head);
    if (e.car.brand) h('span', 'k-label', name, e.car.brand);
    h('span', 'mn-record__model k-wide', name, e.car.model);
  }

  if (!e.car) {
    const invite = h('div', 'mn-record__invite', sec);
    // 아래 기록 도전 줄에는 기록이 있을 수 있다: 비어 있는 것은 레이스 기록이라고 밝힌다.
    h('p', 'mn-record__lead', invite, '아직 레이스 기록이 없습니다');
    button(invite, '레이스 설정으로', race);
    challenge(h('div', 'mn-record__table', sec));
    return;
  }

  const hero = h('div', 'mn-record__hero', sec);
  const lap = h('div', 'mn-record__lap', hero);
  h('span', 'k-label', lap, '최고 랩');
  h('span', 'mn-record__v k-num', lap, e.time);

  if (carThumbBox(e.car.id)) {
    const img = h('img', 'mn-record__thumb', hero);
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    // 그림을 못 받아도 이름은 남는다.
    img.addEventListener('error', () => img.remove());
    img.src = carThumbUrl(e.car.id);
  }
  const table = h('div', 'mn-record__table', sec);
  statCells(table, e.cells, 'mn-record__cells');
  challenge(table);
}

/**
 * 기록: 왼쪽 단의 기록지 — 가림막 위 맨 글자 + 헤어라인(차고와 같은 그릇). 위는 트랙별 최고 랩(+ 기록 도전 줄), 맨 아래 줄은 통산 통계.
 * 덩어리는 조작 안내 줄 바로 위에 붙는다: 글자가 장면의 조용한 아래쪽(노면)에 놓이고, 복잡한 위쪽(전광판)은 비운다.
 * 읽는 화면이라 기록이 있으면 처음에는 포커스 판이 없고 Enter는 레이스 설정으로(기록을 세우거나 깨러), Esc는 뒤로.
 * 첫 트랙이 비어 있으면 그 트랙의 권하는 버튼(레이스 설정으로)에 포커스. ↑↓는 포커스할 수 있는 줄(권하는 버튼·기록 도전 줄)을
 * 옮기고 목록이 그 트랙 칸을 따라간다. 기록 도전 줄에서 Enter는 그 트랙의 기록 도전 설정(조작 안내 줄의 Enter도 따라 바뀐다),
 * 온라인 기록판이 있으면 L은 그 트랙에서 내 기록이 있는 노면의 랭킹(「L 랭킹」 — 기록 도전 줄에 있을 때만, 지금 날씨의 노면 먼저).
 * 「내 기록」 받기(ctx.on.recordsLoad — 이 PC에 사본이 없을 때만): 받는 중이면 같은 짜임의 빈 막대(포커스 없음, Esc만),
 * 못 받았으면 한 줄 + 다시 불러오기(failedRecords). 받기 상태가 바뀌거나 사본에 답이 합쳐져 보이는 값이 바뀌면 조용히 다시 그린다(redrawOnLoad).
 */
export const records: ScreenRender = (ctx, root) => {
  const load = ctx.on.recordsLoad?.();
  const handle = load?.state === 'failed' ? failedRecords(ctx, root, load) : recordSheet(ctx, root, load?.state === 'loading');
  return redrawOnLoad(ctx, load?.state, handle);
};

/** 기록지에 보이는 사본 값의 지문: 트랙 칸(최고 랩·차·조건) · 기록 도전 칸 · 통산 · 저장 경고. */
function sheetPrint(copy: MenuRecords | undefined): string {
  const entries = recordEntries(copy?.race);
  const ghosts = copy?.ghosts ?? NO_GHOSTS;
  return JSON.stringify([
    entries,
    entries.map((e) => challengeCells(ghosts, e.trackId)),
    copy?.race.stats() ?? NO_STATS,
    copy ? copy.race.persistent && copy.ghosts.persistent : true,
  ]);
}

/**
 * 「내 기록」 받기 알림마다 그린 것과 견줘 조용히 다시 그린다(ctx.redraw — 진입 연출 없이 스크롤·포커스 자리 그대로):
 * 받기 상태(drawn — 받는 중 · 못 받음 · 없음 = 사본)가 달라졌으면(받는 중 → 채움, 못 받음 → 다시 불러오기 → 받는 중),
 * 사본을 보는 중이면 답이 합쳐져 보이는 값(sheetPrint)이 바뀌었을 때만(설계 9-2 「사본을 먼저 그리고 답이 오면 채운다」).
 * 사본을 보다 사본이 없어지면(다른 탭 로그아웃) 보던 기록 그대로 둔다.
 */
function redrawOnLoad(ctx: MenuContext, drawn: RecordsLoad['state'] | undefined, handle: ScreenHandle): ScreenHandle {
  const shown = drawn ? undefined : sheetPrint(ctx.on.records?.());
  const off = ctx.on.onRecordsLoad?.(() => {
    if (ctx.on.recordsLoad?.()?.state !== drawn) return ctx.redraw();
    const copy = ctx.on.records?.();
    if (!drawn && copy && sheetPrint(copy) !== shown) ctx.redraw();
  });
  return {
    ...handle,
    dispose() {
      handle.dispose?.();
      off?.();
    },
  };
}

/** 기록지(사본 — loading이면 같은 짜임의 빈 막대). */
function recordSheet(ctx: MenuContext, root: HTMLElement, loading: boolean): ScreenHandle {
  const data = ctx.save.data;
  const copy = ctx.on.records?.();
  const ghosts = copy?.ghosts ?? NO_GHOSTS;
  const body = frame(root, '기록');
  body.classList.add('mn-records');

  const sheet = h('div', 'mn-rec__sheet k-enter', body);
  const list = h('div', 'mn-rec__list k-scroll', sheet);
  // 포커스 판은 스크롤되는 목록 안에 둔다(빈 트랙의 버튼·기록 도전 줄과 함께 움직이게).
  list.dataset.plateHost = '';
  if (loading) list.setAttribute('aria-busy', 'true');
  for (const e of recordEntries(copy?.race)) {
    if (loading) {
      skeletonSection(list, e);
      continue;
    }
    // 그 트랙을 고른 채로 레이스 설정(또는 기록 도전 설정)을 연다.
    const open = (screen: 'setup' | 'challenge'): void => {
      ctx.save.update((d) => (d.last.trackId = e.trackId));
      ctx.go(screen);
    };
    recordSection(
      list,
      e,
      () => open('setup'),
      (table) => challengeRow(table, e.trackId, e.track, challengeCells(ghosts, e.trackId), () => open('challenge')),
    );
  }
  // 맨 아래 줄: 트랙과 상관없는 통산 통계(위 칸들과 같은 세로 줄에 맞춘다).
  const career = h('div', 'mn-rec__career k-enter', sheet);
  career.setAttribute('role', 'group');
  career.setAttribute('aria-label', '통산 통계');
  h('div', 'k-label mn-rec__careerhead', career, '통산');
  if (loading) skelCells(career, Object.values(CAREER_K), 'mn-rec__totals');
  else statCells(career, careerStats(copy?.race.stats() ?? NO_STATS), 'mn-rec__totals');

  // 계정 사본을 이 브라우저에 남기지 못할 때(로그인 전에는 남길 기록이 없다)
  if (copy && !(copy.race.persistent && copy.ghosts.persistent)) h('p', 'mn-warn mn-rec__warn k-enter', body, STORAGE_WARNING);

  const toSetup = (): void => ctx.go('setup');
  // Enter: 포커스한 줄의 일(권하는 버튼 = 그 트랙의 레이스 설정, 기록 도전 줄 = 그 트랙의 기록 도전 설정), 포커스가 없으면 레이스 설정.
  const onChallenge = (): boolean => ctx.focus.current?.classList.contains('mn-record__chal') === true;
  // L: 포커스한 기록 도전 줄의 트랙에서 내 기록이 있는 노면의 랭킹(지금 날씨의 노면 먼저 — leaderboardModel.recordsBoardCourse).
  // 고른 트랙·날씨는 바꾸지 않는다.
  const course = (): BoardCourse | undefined => {
    const track = onChallenge() ? ctx.focus.current?.dataset.track : undefined;
    return track ? recordsBoardCourse(track, data.last.weather, ghosts) : undefined;
  };
  // 받는 중: 할 수 있는 것은 뒤로뿐(Enter·L은 답이 온 뒤에).
  const prompts = (): Prompt[] =>
    loading
      ? [backPrompt(ctx)]
      : [
          MOVE_V,
          { keys: ['Enter'], label: onChallenge() ? '기록 도전' : '레이스 설정', action: () => void (ctx.focus.activate() || toSetup()) },
          ...boardPrompt(ctx, course),
          backPrompt(ctx),
        ];
  // 포커스가 옮겨 가면(방향키·마우스 올림) 조작 안내 줄의 Enter·L 칸을 맞춘다(바뀔 때만).
  const promptKey = (): string => `${onChallenge()}|${course() !== undefined}`;
  let shownKey = promptKey();
  let disposed = false;
  const syncPrompts = (): void => {
    if (disposed || promptKey() === shownKey) return;
    shownKey = promptKey();
    ctx.setPrompts(prompts());
  };
  root.addEventListener('focusin', () => queueMicrotask(syncPrompts));

  /**
   * 방향키로 옮긴 줄의 트랙 칸을 보인다: 칸이 목록에 다 들어가면 칸째로(트랙 이름부터), 아니면 그 줄을 목록 바닥에 붙여
   * 줄 위로 칸을 되도록 많이. 마우스로 올렸을 때는 움직이지 않는다(목록이 포인터 밑에서 미끄러지지 않게).
   */
  const reveal = (): void => {
    const row = ctx.focus.current;
    const sec = row?.closest<HTMLElement>('.mn-record');
    if (!row || !sec || !list.contains(sec)) return;
    const area = list.getBoundingClientRect();
    const box = sec.getBoundingClientRect();
    if (box.height > area.height) {
      list.scrollTop += row.getBoundingClientRect().bottom - area.bottom;
      return;
    }
    if (box.top < area.top) list.scrollTop -= area.top - box.top;
    else if (box.bottom > area.bottom) list.scrollTop += box.bottom - area.bottom;
  };

  // 목록이 넘치면 아래에 더 있을 때 목록 끝을 흐리게 지운다(끝까지 내리면 걷힌다). 진입 연출의 이동에 속지 않게 배치 높이로 잰다.
  const measure = (): boolean => {
    const last = list.lastElementChild as HTMLElement | null;
    return last !== null && last.offsetTop + last.offsetHeight > list.clientHeight + 1;
  };
  let overflowing = measure();
  const fade = (): void => {
    list.classList.toggle('is-more', overflowing && list.scrollTop + list.clientHeight < list.scrollHeight - 1);
  };
  fade();
  list.addEventListener('scroll', fade, { passive: true });
  const watch =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          overflowing = measure();
          fade();
        });
  watch?.observe(list);

  // 첫 트랙이 비어 있으면 처음 포커스는 그 권하는 버튼, 아니면 없음(읽는 화면). 뒤 트랙의 버튼은 목록 아래로 밀려
  // 흐림에 덮여 있을 수 있어 처음 자리로 삼지 않는다(↓로 간다).
  const invite = list.querySelector<HTMLElement>('.mn-record')?.querySelector<HTMLElement>('.mn-record__invite .k-f');

  return {
    prompts: prompts(),
    focus: invite ?? false,
    onKey(e) {
      if (loading) return isSelectKey(e);
      if (boardKey(ctx, e, course)) return true;
      if (isSelectKey(e)) {
        // 포커스한 줄이 있으면 그 줄이(그 트랙을 고르고) 처리한다.
        if (ctx.focus.current) return false;
        if (!e.repeat) toSetup();
        return true;
      }
      const dir = dirFromCode(e.code);
      // ↑↓는 공통 처리(포커스 이동 — 목록이 그 줄을 따라간다)에 맡기고, 옮긴 뒤 그 트랙 칸을 보인다.
      if (dir === 'up' || dir === 'down') queueMicrotask(reveal);
      return false;
    },
    dispose: () => {
      disposed = true;
      watch?.disconnect();
    },
  };
}
