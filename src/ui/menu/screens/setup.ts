import './setup.css';
import { CAR_THUMB, carThumbBox, carThumbUrl } from '../../../data/carThumbs';
import { surfaceOf } from '../../../data/challenge';
import type { TrackDef } from '../../../data/tracks/types';
import type { BoardCourse } from '../../../online/api';
import { STORAGE_WARNING } from '../../copy';
import { h, svg } from '../../kit/dom';
import { TRACK_MAP_H, button, cells, segmented, skelText, trackHead, type Choice, type PickHandle } from '../../kit/parts';
import { LAP_CHOICES, OPPONENT_CHOICES, PAINTS, TIME_CHOICES, WEATHER_CHOICES, paintCss } from '../model';
import type { Prompt } from '../../kit/promptBar';
import type { MenuContext, MenuRecords, RaceKind, ScreenRender } from '../types';
import { challengeTarget, rivalFailedTarget, rivalOn, rivalTarget, surfaceLine, type ChallengeTarget, type TargetNote } from './challengeModel';
import { MOVE_V, backPrompt, boardKey, boardPrompt, frame, isSelectKey, recordCell, watchAccount, watchRecordsLoad } from './common';
import { boardCourse } from './leaderboardModel';
import { setupKeys, type SetupSpot } from './setupFocus';
import { icon, type IconName } from './setupIcons';
import { bestLap, distanceCell, gridCell, selectableTracks, trackAspect, trackFactCells, trackFacts, trackHeadData, trackMap, weatherEffect } from './setupModel';

/** 가로세로 비가 이보다 큰(옆으로 긴) 트랙의 지도는 격자 두 칸 폭을 쓴다. */
const WIDE_TRACK = 0.95;
/** 트랙 고르기 칸의 작은 지도. */
const TILE_W = 60;
const TILE_H = 42;

/** 세그먼트 칸마다 글자 앞에 아이콘을 붙인다(이름은 글자가 그대로 준다). */
function withIcons<T extends IconName>(pick: PickHandle<T>, choices: readonly Choice<T>[]): void {
  pick.options.forEach((opt, i) => opt.prepend(icon(choices[i]!.value)));
}

/** 숫자만 크게 보이는 칸: 단위는 화면에서 숨기고 이름(읽어 주는 글자)에만 남긴다 — "3" + "랩". */
function asNumerals(pick: PickHandle<number>, choices: readonly Choice<number>[], unit: string): void {
  pick.options.forEach((opt, i) => {
    opt.textContent = '';
    h('span', 'mn-setup__n', opt, String(choices[i]!.value));
    h('span', 'mn-setup__sr', opt, unit);
  });
}

/** 깨진 기록을 버렸다는 알림(설계 문서 2-6). 저장 불가 경고는 기록 화면과 같은 문장(STORAGE_WARNING). */
const DROPPED_NOTE = '저장된 기록을 읽지 못해 지웠습니다';

/**
 * 목표 줄의 맥락 하나. 차만 다르면 한 줄: 좁은 창에서 긴 차 이름(「Mercedes-AMG GT Black Series로 세운 기록」)은 이름만 줄이고
 * 뒷말(「로 세운 기록」)은 남긴다. 차·보조가 둘 다 다르면 나눔표 뒤에서 두 줄(「차 이름 ·」 / 「주행 보조 ‘끔’으로 세운 기록」) —
 * 한 줄로는 1920 창에서도 차 이름이 잘렸다. 두 줄이면 목표 줄이 약 8px 늘지만 1280×650에서도 출발 줄이 조작 안내 줄 위에 남는다
 * (setup.browser.test가 지킨다). 차 이름은 단보다 길 때만 줄인다.
 * 온전한 글은 마우스를 올리면(title)·읽어 주는 글(textContent). 플레이에 영향이 없는 맥락(minor — 「업데이트 전 기록」)은 작게.
 * 상대 줄(who — 1-c)은 닉네임만 흰 글자로 도드라지게, 차 이름은 다른 맥락처럼. 경고(warn — 상대 기록을 못 받음)는 주의 글자로, 칸보다 길면 줄을 바꾼다.
 */
function goalNote(note: TargetNote): HTMLElement {
  const el = h('span', `mn-setup__goal-note${note.minor ? ' is-minor' : ''}${note.warn ? ' is-warn' : ''}`);
  el.title = note.text;
  const car = note.car;
  if (car?.sep !== undefined) {
    el.classList.add('is-split');
    const line = h('span', 'mn-setup__goal-line', el);
    h('span', 'mn-setup__goal-car', line, car.name);
    h('span', 'mn-setup__goal-sep', line, car.sep);
    // 줄 사이 빈칸: 화면에는 안 보이고(격자 칸 사이 공백은 그리지 않는다) 읽어 주는 글을 온전한 문장으로 잇는다.
    el.append(' ');
    h('span', 'mn-setup__goal-rest', el, car.rest);
  } else if (car) {
    h('span', 'mn-setup__goal-car', el, car.name);
    h('span', 'mn-setup__goal-rest', el, car.rest);
  } else if (note.who) {
    el.classList.add('is-who');
    h('span', 'mn-setup__goal-who', el, note.who.name);
    if (note.who.car !== undefined) h('span', 'mn-setup__goal-rest', el, ` · ${note.who.car}`);
  } else el.textContent = note.text;
  return el;
}

/**
 * 맥락이 화면에 차지하는 줄 수(두 줄로 놓는 차·보조 맥락은 2, 좁은 창에서 줄을 바꾸는 경고도 2로 센다). 한 줄일 때만 목표 시각과 기준선을 맞춘다
 * (두 줄 경고를 기준선에 맞추면 둘째 줄이 시각 아래로 처져 줄이 3px 높아진다 — 상대 판의 목표 줄 높이를 잡아 둔 것보다 커진다).
 */
const noteLines = (notes: readonly TargetNote[]): number => notes.reduce((n, note) => n + (note.car?.sep !== undefined || note.warn ? 2 : 1), 0);

/**
 * 기록 도전 설정의 저장 경고(설정 화면에서 미리 알린다 — 설계 2-6). 깨진 기록을 버렸다는 알림은 한 번만: 보인 뒤 내린다.
 */
function storageWarnings(ctx: MenuContext): string[] {
  const ghosts = ctx.on.records?.()?.ghosts;
  if (!ghosts) return [];
  const out: string[] = [];
  if (!ghosts.persistent) out.push(STORAGE_WARNING);
  if (ghosts.takeDropped()) out.push(DROPPED_NOTE);
  return out;
}

/**
 * 레이스 설정: 위에서 아래로 트랙 → 조건(시간대·날씨) → 형식(랩·상대) → 차 → 출발.
 * 조작은 한 가지다 — ↑↓로 항목, ←→로 값. 시간대·날씨는 값을 옮기는 즉시 뒤의 장면이 바뀐다.
 * 처음 포커스는 출발(메인에서 Enter 두 번이면 달린다). 값을 바꿀 때는 바뀐 글자만 고친다.
 * 값 줄에서 Enter·Space는 출발 버튼으로 포커스를 옮긴다(값은 ←→가 이미 골랐다) — 조작 안내 줄에 그렇게 쓰여 있다.
 *
 * tracks: 고를 수 있는 트랙. 둘 이상이면 "트랙" 줄(작은 지도 칸)이 생기고, 하나면 카드만 보인다.
 *
 * kind = 'challenge'면 기록 도전 설정(같은 부품, 설계 2-1): 제목 「기록 도전」, 랩·상대 줄과 레이스 최고 랩 칸이 없다.
 * 날씨 줄 아래 접지력 대신 어느 노면 기록에 도전하는지 한 문장, 그 아래 목표 줄
 * (이 칸의 최고 기록 + 다른 차·보조·업데이트 전이면 그 맥락 — 랭킹에서 이 코스의 상대를 골랐으면 그 사람 기록, 1-c 설계 2-3) + 저장 경고. 출발은 기록 도전으로.
 * 상대는 그 상태가 바뀔 때마다(받는 중 → 준비 · 못 받음 — online.rival.subscribe) 목표 줄만 다시 그리고, 사람이 트랙을 바꾸거나 날씨로 노면을 바꾸면
 * 지운다(다른 코스 — 1-c 설계 2-2. 맑음 ↔ 안개는 같은 코스라 남는다). 차를 바꿔도(차고) 남는다 — 기록 도전 밖(메인 · 기록 화면)에 닿을 때 지우는 것은 Menu.
 * 온라인 기록판이 있으면 L = 지금 고른 트랙 × 날씨의 노면 랭킹(조작 안내 줄 「L 랭킹」 — 「Esc 뒤로」 앞).
 * 「내 기록」을 처음 받는 중(이 PC에 사본이 없을 때 — 기록 화면과 같은 규칙)이면 레이스 최고 랩 · 목표 자리에 빈 막대, 못 받았는데 사본도 없으면
 * 그 칸을 감추고(손님 레이스 설정도 — 기록을 남기지 않는다, 메인 카드와 같은 recordCell), 받기 상태나 사본 값(watchRecordsLoad) · 로그인 상태(watchAccount)가 바뀌면 그 칸만 조용히 고친다. 받는 중에도 출발은 막지 않는다.
 * 고르는 데 필요 없는 설명(시간대가 기록에 영향이 없다, 레이스 기록과 따로 센다)은 쓰지 않는다(사용자 결정 2026-12-05).
 */
export function createSetup(tracks: readonly TrackDef[], kind: RaceKind = 'race'): ScreenRender {
  const challenge = kind === 'challenge';
  return (ctx, root) => {
    const save = ctx.save;
    const last = save.data.last;
    let track = tracks.find((t) => t.id === last.trackId) ?? tracks[0];

    const body = frame(root, challenge ? '기록 도전' : '레이스 설정');
    body.classList.add('mn-setup');
    if (challenge) body.classList.add('mn-setup--challenge');

    // ── 트랙 카드: 트랙 머리(큰 지도 + 이름, 킷 공용) + 수치 ───────────
    // 지도 칸의 폭은 아래 격자의 칸 수로 잡는다(setup.css) — 이름·수치의 왼쪽 끝이 격자의 칸 줄과 맞는다.
    const card = trackHead(body, { size: 'lg', cls: 'mn-setup__track k-enter' });
    const facts = cells(card.info, [], 'mn-setup__facts');

    h('div', 'mn-setup__rule k-enter', body);

    // ── 설정 줄: 이름표 · 조작부 · (오른쪽) 거기서 나오는 값 ───────────
    const rows = h('div', 'mn-setup__rows', body);
    const addRow = (label: string): HTMLElement => {
      const el = h('div', 'mn-setup__row k-enter', rows);
      // 이름은 조작부(radiogroup)의 aria-label이 준다. 보이는 이름표는 읽어 주지 않는다.
      h('span', 'mn-setup__k', el, label).setAttribute('aria-hidden', 'true');
      return el;
    };
    const addAside = (row: HTMLElement): { k: HTMLElement; v: HTMLElement } => {
      const el = h('div', 'mn-setup__aside', row);
      return { k: h('span', 'mn-setup__aside-k', el), v: h('span', 'mn-setup__aside-v k-num', el) };
    };

    if (tracks.length > 1 && track) {
      const pick = segmented(addRow('트랙'), {
        label: '트랙',
        cls: 'mn-setup__tracks',
        choices: tracks.map((t) => ({ value: t.id, label: t.name.ko })),
        value: track.id,
        onChange: (id) => {
          track = tracks.find((t) => t.id === id) ?? track;
          save.update((d) => (d.last.trackId = id));
          dropRival();
          ctx.on.previewTrack(id);
          drawTrack();
          redraw.forEach((draw) => draw());
        },
      });
      pick.options.forEach((opt, i) => {
        const t = tracks[i]!;
        opt.textContent = '';
        opt.setAttribute('aria-label', t.name.ko);
        opt.title = t.name.ko;
        const art = svg('svg', { class: 'mn-setup__tilemap', viewBox: `0 0 ${TILE_W} ${TILE_H}`, 'aria-hidden': 'true' }, opt);
        svg('path', { d: trackMap(t, TILE_W, TILE_H, 6).d }, art);
      });
    }

    // 배경을 이 화면이 보여 주는 트랙에 맞춘다(기록 화면에서 다른 트랙을 골라 들어왔을 때 등. 같은 트랙이면 게임이 무시한다).
    if (track) ctx.on.previewTrack(track.id);

    const preview = (): void => ctx.on.previewConditions(last.timeOfDay, last.weather);
    /** 트랙·날씨가 바뀌면 다시 그릴 것(레이스: 총 거리·최고 랩, 기록 도전: 노면 줄·목표). */
    const redraw: (() => void)[] = [];
    /** 사본 값을 보이는 칸(레이스: 최고 랩, 기록 도전: 목표 — 꼴은 recordCell) — 「내 기록」 받기가 바뀌면 이것만 다시 그린다. */
    const recordDraws: (() => void)[] = [];
    /** 기록 도전: 상대 상태 듣기를 끊는다(화면이 닫힐 때). */
    let offRival: (() => void) | undefined;
    /** 기록 도전: 고른 상대를 지운다 — 사람이 코스(트랙 × 노면)를 바꿨다. 레이스 설정에는 상대가 없다. */
    const dropRival = (): void => {
      if (challenge) ctx.on.online?.rival.choose(undefined);
    };
    /** 기록 도전 목표 줄에 보일 것: 사본(copy)에서 지금 고른 트랙 × 날씨의 노면 칸 최고 + 고른 차·보조와 다른 점. */
    const goalOf = (copy: MenuRecords | undefined): ChallengeTarget =>
      challengeTarget(track && copy?.ghosts.slot(track.id, surfaceOf(last.weather)), { carId: ctx.car.id, assists: save.data.settings.assists });

    const timeRow = addRow('시간대');
    withIcons(
      segmented(timeRow, {
        label: '시간대',
        cls: 'mn-setup__cond',
        choices: TIME_CHOICES,
        value: last.timeOfDay,
        onChange: (v) => {
          save.update((d) => (d.last.timeOfDay = v));
          preview();
        },
      }),
      TIME_CHOICES,
    );

    const weatherRow = addRow('날씨');
    withIcons(
      segmented(weatherRow, {
        label: '날씨',
        cls: 'mn-setup__cond',
        choices: WEATHER_CHOICES,
        value: last.weather,
        onChange: (v) => {
          const was = surfaceOf(last.weather);
          save.update((d) => (d.last.weather = v));
          if (surfaceOf(v) !== was) dropRival();
          preview();
          redraw.forEach((draw) => draw());
        },
      }),
      WEATHER_CHOICES,
    );
    if (challenge) addChallengeRows();
    else addRaceRows();

    function addRaceRows(): void {
      // 날씨가 주행에 주는 영향 한 줄: 노면 · "접지력" + 그 막대 + 값(막대는 제 이름 뒤에 온다).
      const effect = h('div', 'mn-setup__effect', weatherRow);
      effect.setAttribute('aria-live', 'polite');
      const effectText = h('span', 'mn-setup__effect-t', effect);
      const gripBar = h('span', 'mn-setup__grip', effect);
      gripBar.setAttribute('aria-hidden', 'true');
      const gripFill = h('span', 'mn-setup__gripfill', gripBar);
      const effectValue = h('span', 'mn-setup__effect-v', effect);

      const lapRow = addRow('랩 수');
      asNumerals(
        segmented(lapRow, {
          label: '랩 수',
          cls: 'mn-setup__nums',
          choices: LAP_CHOICES,
          value: last.laps,
          onChange: (v) => {
            save.update((d) => (d.last.laps = v));
            drawDistance();
          },
        }),
        LAP_CHOICES,
        '랩',
      );
      const distance = addAside(lapRow);

      const rivalRow = addRow('상대 차');
      asNumerals(
        segmented(rivalRow, {
          label: '상대 차',
          cls: 'mn-setup__nums',
          choices: OPPONENT_CHOICES,
          value: last.opponents,
          onChange: (v) => {
            save.update((d) => (d.last.opponents = v));
            drawGrid();
          },
        }),
        OPPONENT_CHOICES,
        '대',
      );
      const grid = addAside(rivalRow);

      function drawEffect(): void {
        const e = weatherEffect(last.weather, last.timeOfDay);
        gripFill.style.setProperty('--v', String(e.grip));
        effectText.textContent = `${e.surface} · 접지력 `;
        effectValue.textContent = e.gripValue;
        effectValue.className = `mn-setup__effect-v${e.reduced ? ' k-num is-reduced' : ''}`;
      }
      function drawDistance(): void {
        const c = distanceCell(last.laps, track ? trackFacts(track).lengthKm : 0);
        distance.k.textContent = c.k;
        distance.v.textContent = c.v;
      }
      function drawGrid(): void {
        const c = gridCell(last.opponents);
        grid.k.textContent = c.k;
        grid.v.textContent = c.v;
      }
      redraw.push(drawEffect, drawDistance);
      drawEffect();
      drawDistance();
      drawGrid();
    }

    /** 기록 도전: 날씨 줄 아래 노면 줄, 목표 줄(+ 저장 경고). 목표 줄은 읽기만 한다(포커스 대상 아님). */
    function addChallengeRows(): void {
      const surface = h('div', 'mn-setup__surface', weatherRow);
      surface.setAttribute('aria-live', 'polite');

      const goalRow = h('div', 'mn-setup__row mn-setup__goal k-enter', rows);
      goalRow.setAttribute('role', 'group');
      goalRow.setAttribute('aria-label', '목표');
      h('span', 'mn-setup__k mn-setup__goal-k', goalRow, '목표').setAttribute('aria-hidden', 'true');
      const goalBody = h('div', 'mn-setup__goal-body', goalRow);
      goalBody.setAttribute('aria-live', 'polite');
      let goalValue = h('span', 'mn-setup__goal-v', goalBody);
      const goalNotes = h('div', 'mn-setup__goal-notes', goalBody);
      for (const warn of storageWarnings(ctx)) h('p', 'mn-warn mn-setup__warn', goalBody, warn);

      function drawSurface(): void {
        surface.replaceChildren(h('span', '', undefined, surfaceLine(last.weather)));
      }
      /**
       * 목표 칸(이 칸의 최고 기록 + 맥락). 「내 기록」을 받는 중이면 목표 시각 자리에 빈 막대(첫 기록이라 말하지 않는다), 못 받았는데 사본도 없으면
       * 목표를 감춘다 — 받는 중과 같은 짜임에서 목표 글자만 보이지 않게 두어(.is-unknown) 받는 중 → 못 받음에 위 칸이 내려앉지 않는다(저장 경고는 보인다).
       * 이 코스의 상대를 골랐으면(ctx.on.online.rival) 그 사람 기록: 받는 중 = 빈 막대 + 닉네임, 준비 = 그 시각(흰색) + 「닉네임 · 차」,
       * 못 받음 = 내 목표 그대로 + 맥락 자리에 경고 한 줄(rivalFailedTarget). 상대가 있는 동안은 줄 높이를 잡아 둔다(.is-rival — 상태가 바뀌어도 위 줄이 튀지 않게).
       */
      function drawGoal(): void {
        const rival = track && rivalOn(ctx.on.online?.rival.view(), track.id, surfaceOf(last.weather));
        const theirs = rival ? rivalTarget(rival) : undefined;
        // 상대 목표가 서 있으면 내 사본 칸(받는 중 · 못 받음 · 내 목표)은 보지 않는다.
        const cell = theirs ? undefined : recordCell(ctx);
        goalRow.classList.toggle('is-unknown', cell === 'none');
        const mine = cell === 'copy' ? goalOf(ctx.on.records?.()) : undefined;
        const t = theirs ?? (rival ? rivalFailedTarget(mine) : mine);
        if (cell === 'loading' || t?.pending) goalBody.setAttribute('aria-busy', 'true');
        else goalBody.removeAttribute('aria-busy');
        const value =
          t && !t.pending
            ? h('span', `mn-setup__goal-v${t.time ? ' k-num' : ' is-empty'}${t.theirs ? ' is-theirs' : ''}`, undefined, t.time ?? t.goal)
            : skelText(goalBody, 'mn-setup__goal-v k-num', 'mn-setup__goal-skel');
        goalValue.replaceWith(value);
        goalValue = value;
        const notes = t?.notes ?? [];
        goalNotes.replaceChildren(...notes.map(goalNote));
        goalBody.classList.toggle('is-single', noteLines(notes) === 1);
        goalBody.classList.toggle('is-rival', rival !== undefined);
      }
      redraw.push(drawSurface, drawGoal);
      recordDraws.push(drawGoal);
      drawSurface();
      drawGoal();
      offRival = ctx.on.online?.rival.subscribe(drawGoal);
    }

    h('div', 'mn-setup__rule k-enter', body);

    // ── 차 + 출발 ──────────────────────────────────────────────────────
    const foot = h('div', 'mn-setup__foot', body);
    const carRow = h('div', 'mn-setup__car k-enter', foot);
    const thumbBox = h('div', 'mn-setup__thumbbox', carRow);
    const thumb = h('img', 'mn-setup__thumb', thumbBox);
    thumb.alt = '';
    thumb.decoding = 'async';
    thumb.width = CAR_THUMB.width;
    thumb.height = CAR_THUMB.height;
    // 그림 안의 빈 여백(차체 왼쪽·지붕 위·바퀴 아래)만큼 당겨, 차체가 정렬선과 줄 높이에 꼭 맞게 놓인다.
    const box = carThumbBox(ctx.car.id);
    thumb.style.setProperty('--crop-x', String((box?.x0 ?? 0) / CAR_THUMB.width));
    thumb.style.setProperty('--crop-top', String((box?.y0 ?? 0) / CAR_THUMB.height));
    thumb.style.setProperty('--crop-bottom', String((CAR_THUMB.height - CAR_THUMB.groundY) / CAR_THUMB.height));
    thumb.addEventListener('error', () => (thumbBox.hidden = true), { once: true });
    thumb.src = carThumbUrl(ctx.car.id);
    const who = h('div', 'mn-setup__who', carRow);
    h('span', 'mn-setup__brand', who, ctx.car.brand);
    h('span', 'mn-setup__model k-wide', who, ctx.car.model);
    const paint = PAINTS[ctx.paintIndex];
    const paintColor = paintCss(paint?.color);
    if (paint && paintColor) {
      // 썸네일은 모델 원래 색이라, 고른 색은 견본으로 알려 준다.
      const chip = h('span', 'mn-setup__paint', who);
      h('span', 'mn-setup__paintdot', chip).style.setProperty('--c', paintColor);
      h('span', '', chip, paint.name);
    }

    // 버튼 줄: 위의 설정 줄에서 내려오면 가까운 버튼이 아니라 출발이 포커스를 받는다.
    const actions = h('div', 'mn-setup__actions k-enter', foot);
    actions.dataset.navGroup = '';
    const go = button(actions, '출발', () => (challenge ? ctx.startChallenge() : ctx.startRace()), 'go');
    go.dataset.navEntry = '';
    button(actions, '차 바꾸기', () => ctx.go('garage'));
    // 이 트랙의 레이스 최고 랩(레이스만 — 기록 도전은 정지 출발 한 바퀴라 따로 센다, 목표 줄이 그 기록이다). 손님이면 칸이 없다.
    if (!challenge) {
      const best = h('div', 'mn-setup__best', actions);
      const drawBest = (): void => {
        const cell = recordCell(ctx);
        best.hidden = cell === 'none';
        best.replaceChildren();
        best.removeAttribute('aria-busy');
        if (cell === 'none') return;
        if (cell === 'loading') {
          // 받는 중: 이름표 + 시각 · 차 자리의 빈 막대(그 글자 줄 그대로 — 답이 와도 칸 높이가 같다)
          best.setAttribute('aria-busy', 'true');
          h('span', 'mn-setup__best-k', best, '최고 랩');
          skelText(best, 'mn-setup__best-v', 'k-skel--time');
          skelText(best, 'mn-setup__best-m', 'mn-setup__skel-m');
          return;
        }
        const lap = track ? bestLap(ctx.on.records?.()?.race, track.id) : null;
        // 기록이 있으면: 이름표 옆에 그때의 조건, 시간 아래에 그 차. 없으면 어떻게 생기는지 알려 준다.
        h('span', 'mn-setup__best-k', best, lap ? `최고 랩 · ${lap.conditions}` : '최고 랩');
        h('span', lap ? 'mn-setup__best-v k-num' : 'mn-setup__best-v is-empty', best, lap?.time ?? '아직 없음');
        h('span', 'mn-setup__best-m', best, lap?.car ?? '완주하면 여기에 남습니다');
      };
      redraw.push(drawBest);
      recordDraws.push(drawBest);
      drawBest();
    }

    // 「내 기록」 받기가 바뀌거나(받는 중 → 채움 · 못 받음) 사본에 답이 합쳐져 보이는 값(목표는 시각과 맥락 통째로)이 바뀌면 그 칸만 조용히 고친다.
    const shownRecord = (copy: MenuRecords | undefined): string => (!track ? '' : JSON.stringify(challenge ? goalOf(copy) : bestLap(copy?.race, track.id)));
    const drawRecords = (): void => recordDraws.forEach((draw) => draw());
    const offLoad = watchRecordsLoad(ctx, shownRecord, drawRecords);
    // 로그인 상태가 바뀌면(다른 탭) 그 칸만 다시 그린다 — 로그아웃 뒤 앞 계정의 최고 랩·목표가 남지 않게.
    const offAccount = watchAccount(ctx, drawRecords);

    // ── 바뀐 곳만 다시 그린다 ──────────────────────────────────────────
    function drawTrack(): void {
      if (!track) return;
      // 길이는 바로 아래 수치 칸에 있으니 영문 줄에는 이름만 둔다.
      card.set({ ...trackHeadData(track, TRACK_MAP_H.lg), sub: track.name.en });
      card.el.style.setProperty('--cols', trackAspect(track) > WIDE_TRACK ? '2' : '1');
      facts.set(trackFactCells(track));
    }
    drawTrack();

    // ── Enter와 조작 안내 줄: 포커스가 놓인 자리에 따라 ←→ · Enter가 하는 일이 다르다(setupFocus.ts) ──
    const spot = (): SetupSpot => {
      const cur = ctx.focus.current;
      if (!cur || !rows.contains(cur)) return 'action';
      // 고르지 않은 값에 포커스가 있는 것은 마우스로 올려 두기만 했을 때뿐이다(방향키는 옮기면서 고른다).
      return cur.classList.contains('is-selected') ? 'value' : 'candidate';
    };
    // 기록 도전: L = 지금 고른 코스(트랙 × 날씨의 노면)의 랭킹 — 누르는 순간의 값으로.
    const course = (): BoardCourse | undefined => (challenge && track ? boardCourse(track.id, last.weather) : undefined);
    const prompts = (at: SetupSpot): Prompt[] => {
      const keys = setupKeys(at);
      return [
        MOVE_V,
        { keys: ['←', '→'], label: keys.sides },
        { keys: ['Enter'], label: keys.enter },
        ...boardPrompt(ctx, course),
        backPrompt(ctx),
      ];
    };
    // 처음에는 버튼 줄(출발). 포커스가 옮겨 가거나 값을 눌러 고르면 한 박자 뒤(포커스·선택이 자리 잡은 뒤)에 맞춘다.
    let shown: SetupSpot = 'action';
    let disposed = false;
    const sync = (): void => {
      const at = spot();
      if (disposed || at === shown) return;
      shown = at;
      ctx.setPrompts(prompts(at));
    };
    const later = (): void => queueMicrotask(sync);
    root.addEventListener('focusin', later);
    rows.addEventListener('click', later);

    return {
      prompts: prompts(shown),
      focus: go,
      onKey(e) {
        if (boardKey(ctx, e, course)) return true;
        // 값 줄의 고른 값에서만: 그 밖(버튼, 마우스로 올려 둔 값)은 공통 처리가 그 항목을 누른다.
        if (!isSelectKey(e) || spot() !== 'value') return false;
        if (!e.repeat) ctx.focus.focus(go);
        return true;
      },
      dispose: () => {
        disposed = true;
        offLoad();
        offAccount();
        offRival?.();
      },
    };
  };
}

export const setup: ScreenRender = createSetup(selectableTracks());

/** 기록 도전 설정(메인의 「기록 도전」, 일시정지·결과의 「트랙·차 바꾸기」, 기록 화면의 기록 도전 줄). */
export const challenge: ScreenRender = createSetup(selectableTracks(), 'challenge');
