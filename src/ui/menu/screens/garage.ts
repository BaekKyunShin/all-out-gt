import './garage.css';
import { CARS } from '../../../data/cars';
import type { CarClass } from '../../../sim/vehicle/types';
import { h } from '../../kit/dom';
import { cells, statBar, swatch } from '../../kit/parts';
import { keycap, promptsKey, type Prompt } from '../../kit/promptBar';
import { classCapOf } from '../../online/classLimit';
import { setupDeskOf } from '../../online/setupDesk';
import { CLASS_LABEL, PAINTS, paintCss, statRows } from '../model';
import type { ScreenRender } from '../types';
import { backPrompt, frame, isSelectKey } from './common';
import {
  type CarStatus,
  type EnterLabels,
  type Hovered,
  type NameFit,
  browse,
  carStatus,
  decide,
  enterGarage,
  enterLabels,
  fitName,
  isBrowsing,
  jumpClass,
  previewDelay,
  primaryAction,
  specCells,
  TO_LOBBY,
} from './garageModel';
import { carStrip } from './garageStrip';

/** 둘러보는 동안 색 이름 자리에 뜨는 안내: 색은 지금 타는 차에만 칠하므로 그 차로 바꿔야 고를 수 있다(한 줄 힌트는 명사형). */
const PAINT_LOCKED = '이 차로 바꾸면 고를 수 있음';

/** 모델명이 쓸 수 있는 폭(왼쪽 단 폭에 대한 비율). */
const FIT_MARGIN = 0.985;

/** 차·상태가 바뀐 자리를 짧게 다시 띄운다(무엇이 바뀌었는지 보이게). 움직임 줄이기 설정이면 하지 않는다. */
function swapIn(el: HTMLElement): void {
  if (typeof el.animate !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.animate(
    [
      { opacity: 0, transform: 'translateY(0.35em)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
  );
}

/**
 * 차고: 왼쪽 단에 보고 있는 차(브랜드·모델명·등급 → 제원·스탯·색상), 아래에 12종 옆모습 띠. 차(3D)는 오른쪽 위에 선다.
 *
 * 둘러보기와 결정을 나눈다(`garageModel.ts`).
 * - 띠에서 ←→(Q/E는 등급 건너뛰기)로 옮기는 것은 둘러보기: 배경 차와 정보만 바뀌고, 스탯에 지금 타는 차와의 차이(부호 숫자 −0.6, 단위는 수치 칸에만)가 붙는다.
 * - Enter가 결정: 둘러보는 차면 그 차로 바꿔 저장하고, 이미 타는 차면 설정 화면(레이스 설정, 기록 도전에서 왔으면 기록 도전)으로 간다. 무엇을 하는지는
 *   조작 안내 줄에 늘 쓰여 있다. 결정하지 않고 나가면 타는 차는 그대로다.
 * - 마우스: 띠의 차를 누르는 것은 둘러보기뿐이다(같은 차를 거듭 눌러도 바꾸거나 떠나지 않는다). 결정은 Enter 안내로 한다
 *   — 조작 안내 줄의 Enter 칸, 그리고 둘러보는 동안 이름 아래에 뜨는 버튼("이 차로 바꾸기"). 지금 타는 차를 볼 때는
 *   이름 아래에 상태 글자만 둔다.
 * - Enter 안내 두 곳의 말(`enterLabels`): 이름 아래 버튼은 언제나 위에 적힌 차에 하는 일만 적는다("이 차로 바꾸기").
 *   보지 않은 차·고르지 않은 색에 올려 두기만 한 동안에는 Enter 키가 먼저 그것을 고르므로 조작 안내 줄만 그렇게 바뀐다
 *   ("이 차 보기"). 포인터가 떠나면 포커스는 보고 있는 차로 돌아온다.
 * - 색상은 지금 타는 차에만 칠한다(고르는 즉시 저장). 둘러보는 동안에는 견본이 꺼져 있고, 그 차로 바꾸면 켜진다
 *   — 차를 정한 뒤 색을 고르는 한 방향 흐름이라, 둘러보다 고른 색이 타는 차에 몰래 칠해지는 일이 없다.
 * 친구 방에서 왔으면(대기실의 「차 바꾸기」) 타는 차의 Enter와 Esc는 대기실로 돌아간다. 방장이 등급을 정한 방이면 고를 수 없는 차도 띠에 흐리게 남고
 * 둘러볼 수 있다 — 바꾸기 자리에 까닭 한 줄이 오고 색상과 Enter가 쉰다. 차고에 있는 동안 방장이 등급을 바꾸면 그 자리에서 따라간다.
 * 차·색을 바꿔도 화면을 다시 그리지 않고 바뀐 곳만 고친다. 배경 차 바꾸기는 무거워서, 키를 누른 채 훑을 때는
 * 화면(띠·이름·스탯)만 바로 따라가고 배경 차는 멈춘 뒤에 한 번만 바꾼다.
 */
export const garage: ScreenRender = (ctx, root) => {
  const room = ctx.preparing === 'room' ? ctx.on.online!.room! : undefined;
  const desk = room && setupDeskOf(room);
  room?.setGarage(true);
  /** 고를 수 있는 가장 높은 등급(null = 제한 없음). */
  const capNow = (): CarClass | null => classCapOf(desk?.config?.classes ?? null);
  let cap = capNow();
  let flow = enterGarage(ctx.carIndex, CARS, cap);
  const classes = CARS.map((c) => c.carClass);
  const paintOf = (): number | undefined => PAINTS[ctx.paintIndex]!.color;

  const statusNow = (): CarStatus => carStatus(flow, CARS, ctx.preparing, cap);
  /** 보고 있는 차를 이 방에서 고를 수 없다. */
  const offLimits = (): boolean => statusNow().action === null;
  /** 색을 고를 수 없다: 색은 지금 타는 차에만, 그 차를 이 방에서 탈 수 있을 때만 칠한다. */
  const paintLocked = (): boolean => isBrowsing(flow) || offLimits();

  // ── 배경 차: 쉬다가 옮기면 바로, 잇달아 옮기면 멈춘 뒤에 띄운다(garageModel.previewDelay) ──
  /** 지금 배경에 떠 있는 차. */
  let staged = flow.owned;
  let stagedAt = -Infinity;
  let stageTimer = 0;
  /** 메뉴가 방금 그 차를 띄웠다(차 결정·색 고르기): 기다리던 것은 버린다. */
  const settle = (index: number): void => {
    window.clearTimeout(stageTimer);
    staged = index;
    stagedAt = performance.now();
  };
  const stage = (): void => {
    ctx.on.preview(CARS[flow.viewing]!.id, paintOf());
    settle(flow.viewing);
  };
  const requestStage = (): void => {
    window.clearTimeout(stageTimer);
    const wait = previewDelay(performance.now(), stagedAt);
    if (wait === 0) stage();
    else stageTimer = window.setTimeout(stage, wait);
  };

  const body = frame(root, '차고');
  body.classList.add('mn-garage');

  // ── 보고 있는 차: 브랜드 · 등급 → 모델명 → 상태(둘러보는 중이면 결정 버튼) ──
  const hero = h('div', 'mn-garage__hero', body);
  const lead = h('div', 'mn-garage__lead k-enter', hero);
  const brand = h('span', 'mn-garage__brand', lead);
  const carClass = h('span', 'mn-garage__class', lead);
  const model = h('h2', 'mn-garage__model k-wide k-enter', hero);
  // 모델명 폭을 재는 조각(같은 글꼴, 기본 크기).
  const probe = h('span', 'mn-garage__probe k-wide', hero);
  probe.setAttribute('aria-hidden', 'true');
  const status = h('div', 'mn-garage__status k-enter', hero);
  // 결정(Enter)은 포커스를 옮기지 않으므로 바뀐 상태를 읽어 준다.
  status.setAttribute('aria-live', 'polite');
  const state = h('span', 'mn-garage__state', status);
  // 결정 버튼: 둘러보는 동안에만 보인다(garage.css) — 띠를 누르는 것은 둘러보기뿐이라 마우스로 결정할 곳이 필요하다.
  // 킷 버튼 모양이지만 방향키 포커스 대상은 아니다(Enter가 같은 일을 한다. 흰 판은 띠·색 견본에만 온다).
  const action = h('button', 'mn-garage__action k-btn k-prompt', status);
  action.type = 'button';
  action.tabIndex = -1;
  keycap(h('span', 'k-prompt__keys', action), 'Enter');
  const actionLabel = h('span', 'k-prompt__label', action);

  // ── 제원 · 스탯 · 색상(아래에 붙여 둔다: 모델명이 두 줄이 돼도 움직이지 않는다) ──
  const data = h('div', 'mn-garage__data', body);
  const spec = cells(data, [], 'mn-garage__spec k-enter');
  const stats = h('div', 'mn-garage__stats k-enter is-arming', data);
  const compare = h('div', 'mn-garage__compare', stats);
  const bars = statRows(CARS[flow.viewing]!).map(() => statBar(stats));

  const paintBox = h('div', 'mn-garage__paints k-enter', data);
  const paintHead = h('div', 'mn-garage__paint-head', paintBox);
  h('span', 'k-label', paintHead, '색상');
  const paintName = h('span', 'mn-garage__paint', paintHead);
  const swatches = h('div', 'mn-garage__swatches', paintBox);
  swatches.dataset.navGroup = '';
  swatches.dataset.navAuto = '';
  swatches.setAttribute('role', 'radiogroup');
  swatches.setAttribute('aria-label', '색상');
  const paintButtons = PAINTS.map((p, i) =>
    swatch(swatches, p.name, paintCss(p.color), () => {
      if (i === ctx.paintIndex) return;
      // 저장 + 타는 차(견본이 켜져 있을 때는 곧 보고 있는 차)에 칠해 보여 준다.
      ctx.selectPaint(i);
      settle(flow.owned);
      markPaint();
      syncPrompts();
    }),
  );
  for (const b of paintButtons) b.setAttribute('role', 'radio');
  const markPaint = (): void => {
    paintButtons.forEach((b, i) => {
      const on = i === ctx.paintIndex;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-checked', String(on));
    });
    showPaintName();
  };
  /** 색 이름: 견본에 포커스가 있으면 그 색, 아니면 고른 색. 둘러보는 동안에는 색을 고르는 방법, 고를 수 없는 차면 비운다. */
  const showPaintName = (): void => {
    const i = paintButtons.indexOf(document.activeElement as HTMLButtonElement);
    paintName.textContent = offLimits() ? '' : isBrowsing(flow) ? PAINT_LOCKED : PAINTS[i >= 0 ? i : ctx.paintIndex]!.name;
  };

  // ── 썸네일 띠 ──
  const strip = carStrip(root, {
    cars: CARS,
    limits: room !== undefined,
    // 누르는 것은 둘러보기뿐이다: 보고 있는 차를 거듭 눌러도 아무 일도 없다(결정은 Enter 안내로).
    onPick: (index) => view(index),
    onClass: (c) => viewAndFocus(classes.indexOf(c)),
  });

  // ── 모델명: 폭에 맞춰 한 줄 또는 두 줄, 넘치면 살짝 줄인다 ──
  let shown: NameFit | null = null;
  const measure = (text: string): number => {
    probe.textContent = text;
    return probe.getBoundingClientRect().width;
  };
  const fitModel = (): void => {
    const name = CARS[flow.viewing]!.model;
    // 여유를 조금 둔다: 줄인 글자의 폭이 잰 값에 정확히 비례하지는 않는다(글자 사이 반올림).
    const lines = Number(getComputedStyle(model).getPropertyValue('--name-lines'));
    const fit = fitName(name, model.clientWidth * FIT_MARGIN - 1, measure, lines);
    probe.textContent = '';
    if (shown && shown.scale === fit.scale && shown.lines.join('\n') === fit.lines.join('\n')) return;
    const changed = shown !== null && shown.lines.join(' ') !== name;
    shown = fit;
    model.style.setProperty('--fit', fit.scale.toFixed(4));
    model.replaceChildren();
    fit.lines.forEach((line, i) => {
      if (i > 0) model.append(' ');
      h('span', 'mn-garage__line', model, line);
    });
    if (changed) swapIn(model);
  };

  /** 마우스로 올려 두기만 한(아직 보지 않은 차·고르지 않은 색) 포커스인가. */
  const hovered = (): Hovered => {
    const cur = ctx.focus.current;
    if (!cur || cur.classList.contains('is-selected')) return null;
    return swatches.contains(cur) ? 'paint' : strip.el.contains(cur) ? 'car' : null;
  };
  /** Enter 안내 두 곳(이름 아래 버튼 · 조작 안내 줄)의 말. 띠의 표시(`strip.mark`)가 지금 상태로 고쳐진 뒤에 불러야 한다. */
  const enterNow = (): EnterLabels => enterLabels(statusNow(), hovered());

  const prompts = (enterText: string | null): Prompt[] => {
    const back = backPrompt(ctx, room ? TO_LOBBY : undefined);
    // 방에서 온 차고: 타는 차에서는 Enter도 Esc도 대기실로 간다 → 레이스 설정처럼 한 칸으로
    const leave: Prompt[] =
      enterText === null ? [back] : enterText === back.label ? [{ ...back, keys: ['Enter', 'Esc'] }] : [{ keys: ['Enter'], label: enterText, action: pressEnter }, back];
    const jump: Prompt = { keys: ['Q', 'E'], label: '등급' };
    // 포커스가 있는 줄에 따라 ←→ · ↑↓가 하는 일이 다르다.
    if (swatches.contains(ctx.focus.current)) return [{ keys: ['←', '→'], label: '색상' }, { keys: ['↑', '↓'], label: '차' }, jump, ...leave];
    // 둘러보는 동안과 고를 수 없는 차에서는 색상 줄에 갈 수 없다.
    const toPaint: Prompt[] = paintLocked() ? [] : [{ keys: ['↑', '↓'], label: '색상' }];
    return [{ keys: ['←', '→'], label: '차' }, ...toPaint, jump, ...leave];
  };
  /**
   * Enter 안내 두 곳을 지금 상태(포커스한 줄·둘러보기·올려 둔 것)에 맞춘다. 두 글자를 한 번에 받아 같이 찍는다.
   * 버튼 글자는 늘 다시 적고(싸다), 조작 안내 줄은 달라졌을 때만 갈아 끼운다(돌려준 값 = 지금 줄).
   */
  let shownPrompts = '';
  const syncPrompts = (): readonly Prompt[] => {
    const enter = enterNow();
    actionLabel.textContent = enter.button;
    const next = prompts(enter.bar);
    const key = promptsKey(next);
    if (key !== shownPrompts) {
      // 처음(화면을 만드는 중)에는 메뉴가 돌려받은 줄을 직접 건다.
      if (shownPrompts !== '') ctx.setPrompts(next);
      shownPrompts = key;
    }
    return next;
  };

  /** 보고 있는 차·상태에 맞춰 바뀐 곳만 고친다. */
  const draw = (): void => {
    const car = CARS[flow.viewing]!;
    const st = statusNow();
    brand.textContent = car.brand;
    carClass.textContent = CLASS_LABEL[car.carClass];
    fitModel();
    root.classList.toggle('is-browsing', st.browsing);
    root.classList.toggle('is-off-limits', st.action === null);
    state.textContent = st.state;
    spec.set(specCells(car));
    compare.textContent = st.compare;
    statRows(car, st.browsing ? CARS[flow.owned] : undefined).forEach((row, i) => bars[i]!.set(row));
    paintBox.classList.toggle('is-locked', paintLocked());
    for (const b of paintButtons) b.disabled = paintLocked();
    showPaintName();
    strip.mark(flow.viewing, flow.owned, cap);
    // Enter 안내는 맨 끝에: 띠의 표시가 고쳐진 뒤라야 '올려 두기만 한 차'를 바르게 가린다.
    syncPrompts();
  };

  /** 색상 줄에 있는데 견본이 꺼지면(마우스로 띠를 눌러 둘러보기 시작 · 방장이 등급을 바꿈) 포커스를 띠로 옮긴다. */
  const leavePaints = (): void => {
    if (paintLocked() && swatches.contains(ctx.focus.current)) ctx.focus.focus(strip.buttons[flow.viewing] ?? null);
  };

  /** 둘러보기: 그 차를 배경에 띄우고 정보를 바꾼다(저장하지 않는다). */
  const view = (index: number): void => {
    const next = browse(flow, index, CARS.length);
    if (next.viewing === flow.viewing) return;
    flow = next;
    requestStage();
    draw();
    swapIn(lead);
    leavePaints();
    syncPrompts();
  };

  const viewAndFocus = (index: number): void => {
    view(index);
    ctx.focus.focus(strip.buttons[flow.viewing] ?? null);
  };

  /** Enter: 둘러보는 차면 그 차로 바꾸고(저장), 이미 타는 차면 설정 화면(레이스 설정, 기록 도전에서 왔으면 기록 도전)이나 온 대기실로. */
  function primary(): void {
    if (offLimits()) return;
    if (primaryAction(flow) === 'setup') {
      if (room) return ctx.back();
      ctx.go(ctx.preparing === 'challenge' ? 'challenge' : 'setup');
      return;
    }
    ctx.selectCar(flow.viewing);
    settle(flow.viewing);
    flow = decide(flow);
    draw();
    swapIn(status);
  }

  /** Enter(키 · 조작 안내 줄의 Enter 칸): 올려 두기만 한 차·색이 있으면 먼저 그것을 고르고, 아니면 결정. */
  function pressEnter(): void {
    if (hovered()) ctx.focus.activate();
    else primary();
  }
  // 이름 아래 버튼은 적힌 대로만 한다: 위에 적힌 차로 바꾼다.
  action.addEventListener('click', primary);

  // 포커스가 옮겨 가면(방향키·마우스 올림 모두 실제 포커스를 옮긴다) 색 이름과 조작 안내를 맞춘다.
  // 조작 안내는 한 박자 뒤에: 방향키로 옮기면 곧바로 그 차를 보게 되므로(= 고른 칸), 그 뒤의 상태로 한 번만 고친다.
  let disposed = false;
  const onFocusIn = (): void => {
    showPaintName();
    queueMicrotask(() => {
      if (!disposed) syncPrompts();
    });
  };
  root.addEventListener('focusin', onFocusIn);

  // 진입 연출: 스탯 막대는 정보가 떠오른 뒤 0에서 제 값까지 자란다(한 번).
  const arm = (): void => stats.classList.remove('is-arming');
  stats.addEventListener('animationend', arm, { once: true });
  const armTimer = window.setTimeout(arm, 700);

  // 글꼴이 늦게 오거나 창 크기가 바뀌면 모델명을 다시 맞춘다(높이만 바뀌어도 — 낮은 창은 한 줄).
  const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fitModel);
  watch?.observe(root);
  document.fonts?.addEventListener?.('loadingdone', fitModel);

  // 방장이 등급을 바꾸면 보던 차 그대로 표시와 까닭만 고친다.
  const unwatch = desk?.watch(() => {
    const next = capNow();
    if (next === cap) return;
    const was = offLimits();
    cap = next;
    draw();
    if (offLimits() !== was) swapIn(status);
    leavePaints();
    syncPrompts();
  });

  // 고를 수 없는 차를 타고 왔으면 다른 차를 보며 시작한다.
  if (flow.viewing !== staged) stage();
  draw();
  markPaint();
  const firstPrompts = syncPrompts();

  return {
    prompts: firstPrompts,
    focus: strip.buttons[flow.viewing] ?? null,
    onKey(e) {
      if (e.code === 'KeyQ' || e.code === 'KeyE') {
        if (!e.repeat) viewAndFocus(jumpClass(classes, flow.viewing, e.code === 'KeyE' ? 1 : -1));
        return true;
      }
      if (!isSelectKey(e)) return false;
      if (!e.repeat) pressEnter();
      return true;
    },
    dispose() {
      disposed = true;
      window.clearTimeout(armTimer);
      window.clearTimeout(stageTimer);
      watch?.disconnect();
      strip.dispose();
      unwatch?.();
      document.fonts?.removeEventListener?.('loadingdone', fitModel);
      // 결정하지 않고 나가면 배경을 타는 차로 되돌린다.
      if (staged !== flow.owned) ctx.on.preview(CARS[flow.owned]!.id, paintOf());
      room?.setGarage(false);
    },
  };
};
