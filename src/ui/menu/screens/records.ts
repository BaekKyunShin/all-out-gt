import './records.css';
import { carThumbBox, carThumbUrl } from '../../../data/carThumbs';
import { SURFACES } from '../../../data/challenge';
import { trackById } from '../../../data/tracks';
import type { BoardCourse } from '../../../online/api';
import type { GhostStore } from '../../../save/ghostStore';
import { RELOAD_LABEL, STORAGE_WARNING, SURFACE_NAME } from '../../copy';
import { h } from '../../kit/dom';
import { scrollBand } from '../../kit/focus';
import { dirFromCode } from '../../kit/focusNav';
import { TRACK_MAP_H, button, focusable, skelText, trackHead } from '../../kit/parts';
import type { Prompt } from '../../kit/promptBar';
import { unitGap } from '../model';
import type { MenuContext, MenuRecords, RecordsLoad, ScreenHandle, ScreenRender } from '../types';
import { challengeCells, type ChallengeCell } from './challengeModel';
import { MOVE_V, backPrompt, boardKey, boardPrompt, frame, isSelectKey, watchRecordsLoad } from './common';
import { recordsBoardCourse } from './leaderboardModel';
import { CAREER_K, careerStats, recordEntries, type RecordEntry, type Stat } from './recordsModel';
import { shortTrackName, trackHeadData } from './setupModel';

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

/** 머리 오른쪽의 랩: 이름표 「싱글 레이스」(메인 메뉴의 이름) + 숫자 자리(아래 줄의 「기록 도전」과 짝 — 두 기록이 다른 까닭을 이름표가 말한다). */
function lapLine(end: Element): HTMLElement {
  const line = h('div', 'mn-record__lapline', end);
  h('span', 'mn-record__lap-k', line, '싱글 레이스');
  return line;
}

/**
 * 트랙 칸의 머리: 왼쪽에 지도 + 이름(info — 그 아래에 차와 조건을 잇는다), 오른쪽 끝에 랩이나 버튼(end). 지금은 없는 트랙이면 지도 없이 이름만.
 * 이름은 랜딩의 내 기록 표처럼 「서킷」을 뗀다 — 붙이면 작은 창에서 「싱글 레이스」에 닿는다.
 */
function recordHead(sec: Element, e: RecordEntry): { info: HTMLElement; end: HTMLElement } {
  const head = h('div', 'mn-record__head', sec);
  const track = trackById(e.trackId);
  let info: HTMLElement;
  if (track) {
    const { name, map } = trackHeadData(track, TRACK_MAP_H.sm);
    const top = trackHead(head);
    top.set({ name: shortTrackName(name), map });
    info = top.info;
  } else {
    info = h('div', 'k-track__info', head);
    h('div', 'k-track__name', info, shortTrackName(e.track));
  }
  return { info, end: h('div', 'mn-record__lap', head) };
}

/** 받는 중의 이름표 + 빈 막대 칸 줄(statCells와 같은 짜임 — 막대 크기는 records.css). */
function skelCells(parent: Element, labels: readonly string[], cls: string): void {
  const row = h('div', `k-cells ${cls}`, parent);
  for (const k of labels) {
    const cell = h('div', 'k-cell', row);
    h('span', 'k-cell__k', cell, k);
    skelText(cell, 'k-cell__v', 'mn-rec__skel');
  }
}

/**
 * 받는 중의 트랙 한 칸: 기록이 있는 칸(recordSection)과 같은 짜임 — 트랙 머리(실제 이름 · 차 이름과 조건 줄 | 최고 랩 · 차 그림 자리) · 기록 도전 줄.
 * 값 자리는 빈 막대뿐이다(숫자도 「기록 없음」도 말하지 않는다 — 아직 모른다). 기록 도전 줄은 포커스하지 않는다(답이 온 뒤에).
 */
function skeletonSection(parent: Element, e: RecordEntry): void {
  const sec = h('section', 'mn-record k-enter is-skel', parent);
  sec.setAttribute('aria-label', `${e.track} 최고 랩`);
  const { info, end } = recordHead(sec, e);
  skelText(info, 'mn-record__car', 'mn-record__skel-name');
  skelText(info, 'mn-record__facts', 'mn-record__skel-facts');
  skelText(lapLine(end), 'mn-record__v', 'mn-record__skel-v');
  // 차 그림 자리(비워 둔다 — 답이 와도 칸 높이가 그대로)
  h('span', 'mn-record__thumb', end).setAttribute('aria-hidden', 'true');
  const row = h('div', 'mn-record__chal', h('div', 'mn-record__chalwrap', sec));
  h('span', 'k-label mn-record__chal-k', row, '기록 도전');
  for (const surface of SURFACES) {
    const cell = h('span', 'mn-record__chal-cell', row);
    h('span', 'mn-record__chal-s', cell, SURFACE_NAME[surface]);
    // 시각 · 그 차(두 줄 — 기록이 있는 칸과 같은 글자 줄)
    skelText(cell, 'mn-record__chal-v', 'mn-record__skel-chal');
    skelText(cell, 'mn-record__chal-car', 'mn-record__skel-car');
  }
}

/**
 * 못 받음(이 PC에 사본도 없다 — 계정 기록 설계 4절): 기록지 자리에 한 줄 + 「다시 불러오기」(처음 포커스). 랭킹 화면의 못 불러옴과 같은 말.
 */
function failedRecords(ctx: MenuContext, root: HTMLElement, load: RecordsLoad): ScreenHandle {
  const body = frame(root, '내 기록');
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
 * 트랙 한 칸: 지도 · 이름 · 그 랩을 낸 차 · 조건 | 「싱글 레이스」 최고 랩(가장 큰 숫자) · 차 그림 → 기록 도전 줄.
 * 레이스 기록이 없으면 이름 아래에 그렇다는 한 줄, 랩 자리에 그리로 가는 버튼(race).
 * 네 서킷과 통산이 1080p와 흔한 노트북 창(1536×864부터)에서 스크롤 없이 한 화면에 들어가는 높이다(records.browser.test).
 * 그래서 기록이 아닌 것(영문 이름 · 길이 · 평균 속도)은 두지 않는다.
 */
function recordSection(parent: Element, e: RecordEntry, race: () => void, challenge: (sec: HTMLElement) => void): void {
  const sec = h('section', `mn-record k-enter${e.has ? '' : ' is-empty'}`, parent);
  sec.setAttribute('aria-label', `${e.track} 최고 랩`);
  const { info, end } = recordHead(sec, e);

  if (!e.car) {
    // 아래 기록 도전 줄에는 기록이 있을 수 있다: 비어 있는 것은 싱글 레이스 기록이라고 밝힌다.
    h('p', 'mn-record__lead', info, '싱글 레이스 기록이 없습니다');
    button(end, '레이스 설정으로', race).classList.add('mn-record__race');
    challenge(sec);
    return;
  }
  h('div', 'mn-record__car k-wide', info, e.car.name);
  h('p', 'mn-record__facts', info, e.facts.join(' · '));
  h('span', 'mn-record__v k-num', lapLine(end), e.time);
  if (carThumbBox(e.car.id)) {
    const img = h('img', 'mn-record__thumb', end);
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    // 그림을 못 받아도 이름은 남는다.
    img.addEventListener('error', () => img.remove());
    img.src = carThumbUrl(e.car.id);
  }
  challenge(sec);
}

/**
 * 기록: 왼쪽 단의 기록지 — 가림막 위 맨 글자 + 헤어라인(차고와 같은 그릇). 위는 트랙별 최고 랩(+ 기록 도전 줄), 맨 아래 줄은 통산 통계.
 * 제목 아래부터 조작 안내 줄 위까지를 다 쓴다: 남는 높이는 서킷 사이에 고루 나누고, 모자라면(낮은 창) 통산까지 한 목록으로 스크롤된다.
 * 읽는 화면이라 기록이 있으면 처음에는 포커스 판이 없고 Enter는 레이스 설정으로(기록을 세우거나 깨러), Esc는 뒤로.
 * 첫 트랙이 비어 있으면 그 트랙의 권하는 버튼(레이스 설정으로)에 포커스. ↑↓는 포커스할 수 있는 줄(권하는 버튼·기록 도전 줄)을
 * 옮기고 목록이 그 트랙 칸을 따라간다. 기록 도전 줄에서 Enter는 그 트랙의 기록 도전 설정(조작 안내 줄의 Enter도 따라 바뀐다),
 * 온라인 기록판이 있으면 L은 그 트랙에서 내 기록이 있는 노면의 랭킹(「L 랭킹」 — 기록 도전 줄에 있을 때만, 지금 날씨의 노면 먼저).
 * 「내 기록」 받기(ctx.on.recordsLoad — 이 PC에 사본이 없을 때만): 받는 중이면 같은 짜임의 빈 막대(포커스 없음, Esc만),
 * 못 받았으면 한 줄 + 다시 불러오기(failedRecords). 받기 상태가 바뀌거나 사본에 답이 합쳐져 보이는 값(sheetPrint)이 바뀌면 조용히 다시 그린다(watchRecordsLoad).
 */
export const records: ScreenRender = (ctx, root) => {
  const load = ctx.on.recordsLoad?.();
  const handle = load?.state === 'failed' ? failedRecords(ctx, root, load) : recordSheet(ctx, root, load?.state === 'loading');
  const off = watchRecordsLoad(ctx, sheetPrint);
  return {
    ...handle,
    dispose() {
      handle.dispose?.();
      off();
    },
  };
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

/** 기록지(사본 — loading이면 같은 짜임의 빈 막대). */
function recordSheet(ctx: MenuContext, root: HTMLElement, loading: boolean): ScreenHandle {
  const data = ctx.save.data;
  const copy = ctx.on.records?.();
  const ghosts = copy?.ghosts ?? NO_GHOSTS;
  const body = frame(root, '내 기록');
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
      (sec) => challengeRow(sec, e.trackId, e.track, challengeCells(ghosts, e.trackId), () => open('challenge')),
    );
  }
  // 목록의 끝: 트랙과 상관없는 통산 통계(위 칸들과 같은 세로 줄에 맞춘다). 목록 밖에 붙박아 두면 낮은 창에서 마지막 서킷이 설 자리를 뺏는다.
  const career = h('div', 'mn-rec__career k-enter', list);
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
   * 줄 위로 칸을 되도록 많이. 위·바닥은 목록 위끝·아래끝 흐림 띠의 안쪽(목록의 scroll-padding — 줄과 흰 판이 흐림에 깔리지 않게)이다.
   * 맨 위·끝까지 가 흐림이 걷히면 목록이 더 가지 않아 그 자리 그대로다. 마지막 줄이면 그 아래 통산(포커스할 것이 없다)까지 끝까지 내린다.
   * 마우스로 올렸을 때는 움직이지 않는다(목록이 포인터 밑에서 미끄러지지 않게).
   */
  const reveal = (): void => {
    const row = ctx.focus.current;
    const sec = row?.closest<HTMLElement>('.mn-record');
    if (!row || !sec || !list.contains(sec)) return;
    if (sec.nextElementSibling === career && row.matches('.mn-record__chal')) {
      list.scrollTop = list.scrollHeight;
      return;
    }
    const { top, bottom } = scrollBand(list);
    const box = sec.getBoundingClientRect();
    if (box.height > bottom - top) {
      // 줄 아래끝을 바닥에 — 아주 낮은 창에서 줄이 두 띠 사이에 다 들어가지 않으면 줄 위끝이 위 띠 아래에 남는 데까지만
      const r = row.getBoundingClientRect();
      list.scrollTop += Math.min(r.bottom - bottom, r.top - top);
      return;
    }
    if (box.top < top) list.scrollTop -= top - box.top;
    else if (box.bottom > bottom) list.scrollTop += box.bottom - bottom;
  };

  // 목록이 넘치면 아래에 더 있을 때 목록 끝을(끝까지 내리면 걷힌다), 위로 스크롤돼 있으면 위끝을 흐리게 지운다. 진입 연출의 이동에 속지 않게 배치 높이로 잰다.
  const measure = (): boolean => {
    const last = list.lastElementChild as HTMLElement | null;
    return last !== null && last.offsetTop + last.offsetHeight > list.clientHeight + 1;
  };
  let overflowing = measure();
  const fade = (): void => {
    list.classList.toggle('is-more', overflowing && list.scrollTop + list.clientHeight < list.scrollHeight - 1);
    list.classList.toggle('is-above', overflowing && list.scrollTop > 1);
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
  const invite = list.querySelector<HTMLElement>('.mn-record')?.querySelector<HTMLElement>('.mn-record__race');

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
