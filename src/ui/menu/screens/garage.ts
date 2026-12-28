import './garage.css';
import { CARS } from '../../../data/cars';
import { paintFor } from '../../../save/store';
import type { CarClass } from '../../../sim/vehicle/types';
import { h } from '../../kit/dom';
import { cells, statBar, swatch } from '../../kit/parts';
import { keycap, promptsKey, type Prompt } from '../../kit/promptBar';
import { classCapOf } from '../../online/classLimit';
import { deskOf } from '../../online/roomDesk';
import { setupDeskOf } from '../../online/setupDesk';
import { prepareTint } from '../carPicture';
import { CLASS_LABEL, PAINTS, paintCss, paintIndexOf, statRows } from '../model';
import type { ScreenRender } from '../types';
import { backPrompt, frame, isSelectKey } from './common';
import {
  type CarStatus,
  type EnterLabels,
  type Hovered,
  type NameFit,
  browse,
  carStatus,
  DONE,
  decide,
  enterGarage,
  enterLabels,
  fitName,
  isBrowsing,
  jumpClass,
  previewDelay,
  specCells,
  TO_LOBBY,
} from './garageModel';
import { carStrip } from './garageStrip';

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
 * 차 고르기(코드 이름은 garage — 2026-12-28에 메인의 「차고」를 없앴다): 설정 화면 · 대기실의 「차 바꾸기」로 다녀온다.
 * 왼쪽 단에 보고 있는 차(브랜드·모델명·등급 → 제원·스탯·색상), 아래에 12종 옆모습 띠. 차(3D)는 오른쪽 위에 선다.
 *
 * 두 단계다: 차(띠) → Enter → 색상 → Enter → 온 화면. 단계는 따로 적어 두지 않고 포커스가 있는 줄에서 읽는다(`painting`).
 * - 띠에서 ←→(Q/E는 등급 건너뛰기)로 옮기는 것은 둘러보기: 배경 차와 정보만 바뀌고, 스탯에 지금 타는 차와의 차이(부호 숫자 −0.6, 단위는 수치 칸에만)가 붙는다.
 * - 띠에서 Enter: 둘러보는 차면 그 차로 바꿔 저장하고, 어느 차든 색상 줄로 간다(같은 키가 차마다 다른 일을 하지 않게). 결정하지 않고 나가면 타는 차는 그대로다.
 * - 색상 줄에서 ←→는 고르는 즉시 칠해 저장하고, Enter면 끝난다(설정 화면의 「출발」 · 대기실의 주 버튼으로). Esc면 띠로 돌아간다. 차 띠를 가라앉혀 눈이 색으로 가게 한다.
 * - 지금 Enter가 하는 일은 늘 화면 가운데에 버튼 하나로 보인다(조작 안내 줄은 잘 보지 않는다 — 사용자): 띠에서는 이름 아래(「이 차로 바꾸기」 · 「색상 고르기」),
 *   색상 줄에서는 견본 끝(「완료」). 마우스도 이 버튼으로 끝낸다.
 * - 마우스: 띠의 차를 누르는 것은 둘러보기뿐이다(같은 차를 거듭 눌러도 바꾸거나 떠나지 않는다). 둘러보던 차에서 색을 누르면 그 차로 바꾸고 칠한다.
 *   지금 단계가 아닌 줄은 지나가기만 해서는 포커스를 받지 않는다(`data-nav-press`) — 단추로 가는 길에 단계가 바뀌지 않게.
 * - Enter 안내 두 곳의 말(`enterLabels`): 이름 아래 버튼은 언제나 위에 적힌 차에 하는 일만 적는다. 보지 않은 차·고르지 않은 색에 올려 두기만 한 동안에는
 *   Enter 키가 먼저 그것을 고르므로 조작 안내 줄만 그렇게 바뀐다("이 차 보기"). 포인터가 떠나면 포커스는 보고 있는 차로 돌아온다.
 * 친구 방에서 왔으면 끝낼 때도 「대기실로」다. 방장이 등급을 정한 방이면 고를 수 없는 차도 띠에 흐리게 남고 둘러볼 수 있다
 * — 바꾸기 자리에 까닭 한 줄이 오고 색상과 Enter가 쉰다. 보는 동안 방장이 등급을 바꾸면 그 자리에서 따라간다.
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
  /** 그 차에 고른 색(차마다 저장한다). 배경 차 · 색 이름 · 견본 표시는 모두 보고 있는 차의 색이고, 띠의 그림은 저마다 제 색이다. */
  const paintOf = (index: number): number | undefined => paintFor(ctx.save.data, CARS[index]!.id);
  const paintIndex = (): number => paintIndexOf(paintOf(flow.viewing));

  const statusNow = (): CarStatus => carStatus(flow, CARS, cap);
  /** 보고 있는 차를 이 방에서 고를 수 없다. */
  const offLimits = (): boolean => statusNow().action === null;
  /** 색상 단계가 아직 아니다(둘러보는 차 · 이 방에서 고를 수 없는 차): 방향키로는 색상 줄에 갈 수 없다. */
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
    ctx.on.preview(CARS[flow.viewing]!.id, paintOf(flow.viewing));
    settle(flow.viewing);
  };
  const requestStage = (): void => {
    window.clearTimeout(stageTimer);
    const wait = previewDelay(performance.now(), stagedAt);
    if (wait === 0) stage();
    else stageTimer = window.setTimeout(stage, wait);
  };

  const body = frame(root, '차 고르기');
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
  // 결정하면 포커스는 색상 줄로 가므로, 차가 바뀐 것은 여기서 읽어 준다.
  status.setAttribute('aria-live', 'polite');
  const state = h('span', 'mn-garage__state', status);
  // 결정 버튼: 차 단계에만 보인다(garage.css) — 띠를 누르는 것은 둘러보기뿐이라 마우스로 결정할 곳이 필요하다.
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
  const paintRow = h('div', 'mn-garage__paint-row', paintBox);
  const swatches = h('div', 'mn-garage__swatches', paintRow);
  // 완료 단추: 색상 단계에만, 견본 줄의 끝에(색을 고르는 자리 바로 옆 — 마우스도 여기서 끝낸다).
  const done = h('button', 'mn-garage__done k-btn', paintRow);
  done.type = 'button';
  done.tabIndex = -1;
  keycap(h('span', 'k-prompt__keys', done), 'Enter');
  h('span', 'k-prompt__label', done, room ? TO_LOBBY : DONE);
  swatches.dataset.navGroup = '';
  swatches.dataset.navAuto = '';
  swatches.setAttribute('role', 'radiogroup');
  swatches.setAttribute('aria-label', '색상');
  const paintButtons = PAINTS.map((p, i) =>
    swatch(swatches, p.name, paintCss(p.color), () => {
      // 둘러보던 차에서 색을 누르면 그 차로 바꾸고 칠한다(마우스 — 보이는 차에 보이는 색).
      if (isBrowsing(flow)) take();
      if (p.color !== paintOf(flow.owned)) {
        ctx.selectPaint(i);
        settle(flow.owned);
        markPaint();
      }
      ctx.focus.focus(paintButtons[i]!);
      syncPrompts();
    }),
  );
  for (const b of paintButtons) b.setAttribute('role', 'radio');
  const markPaint = (): void => {
    const at = paintIndex();
    paintButtons.forEach((b, i) => {
      const on = i === at;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-checked', String(on));
    });
    strip.paint(paintOf);
    showPaintName();
  };
  /** 색 이름: 견본에 포커스가 있으면 그 색, 아니면 보고 있는 차의 색. 고를 수 없는 차면 비운다(줄은 그대로). */
  const showPaintName = (): void => {
    const i = paintButtons.indexOf(document.activeElement as HTMLButtonElement);
    paintName.textContent = offLimits() ? '\u00a0' : PAINTS[i >= 0 ? i : paintIndex()]!.name;
  };

  // ── 썸네일 띠 ──
  const strip = carStrip(root, {
    cars: CARS,
    limits: room !== undefined,
    // 누르는 것은 둘러보기뿐이다: 보고 있는 차를 거듭 눌러도 아무 일도 없다(결정은 Enter 안내로).
    onPick: (index) => viewAndFocus(index),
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
  const enterNow = (): EnterLabels => enterLabels(statusNow(), hovered(), painting() ? (room ? TO_LOBBY : DONE) : null);
  /** 색상 단계: 포커스가 색상 줄에 있다(단계를 따로 적어 두지 않는다). */
  function painting(): boolean {
    return !paintLocked() && swatches.contains(ctx.focus.current);
  }
  // 실제 포커스가 이미 거기 있으면(견본을 눌렀다 밖에서 뗌) focusin이 오지 않으므로 안내를 직접 맞춘다.
  const toStrip = (): void => {
    ctx.focus.focus(strip.buttons[flow.viewing] ?? null);
    syncPrompts();
  };
  const toPaints = (): void => {
    // 색을 고르는 순간 배경 차와 띠의 그림이 같이 바뀌게, 그 차의 색 층을 미리 받아 둔다.
    void prepareTint(CARS[flow.viewing]!.id);
    ctx.focus.focus(paintButtons[paintIndex()] ?? null);
    swapIn(paintHead);
    syncPrompts();
  };

  const prompts = (enterText: string | null): Prompt[] => {
    const back = backPrompt(ctx, room ? TO_LOBBY : undefined);
    // Enter 칸은 두 단계에서 같은 자리다: 거듭 눌러도 다른 칸을 누르게 되지 않는다.
    const enter: Prompt[] = enterText === null ? [] : [{ keys: ['Enter'], label: enterText, action: pressEnter }];
    if (painting()) return [{ keys: ['←', '→'], label: '색상' }, ...enter, { keys: ['Esc'], label: '차 다시 고르기', action: toStrip }];
    return [{ keys: ['←', '→'], label: '차' }, ...enter, { keys: ['Q', 'E'], label: '등급' }, back];
  };
  /**
   * Enter 안내 두 곳을 지금 상태(포커스한 줄·둘러보기·올려 둔 것)에 맞춘다. 두 글자를 한 번에 받아 같이 찍는다.
   * 버튼 글자는 늘 다시 적고(싸다), 조작 안내 줄은 달라졌을 때만 갈아 끼운다(돌려준 값 = 지금 줄).
   */
  let shownPrompts = '';
  const syncPrompts = (): readonly Prompt[] => {
    const enter = enterNow();
    actionLabel.textContent = enter.button;
    const on = painting();
    root.classList.toggle('is-painting', on);
    root.classList.toggle('is-hovering', hovered() !== null);
    // 지금 단계가 아닌 줄은 마우스가 지나가기만 해서는 포커스를 받지 않는다(눌러야 옮긴다).
    swatches.toggleAttribute('data-nav-press', !on);
    strip.el.toggleAttribute('data-nav-press', on);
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
    swatches.toggleAttribute('data-nav-skip', paintLocked());
    for (const b of paintButtons) b.disabled = offLimits();
    markPaint();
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
    toStrip();
  };

  /** Enter: 띠에서는 (둘러보는 차면 그 차로 바꾸고) 색상 줄로, 색상 줄에서는 끝. */
  function primary(): void {
    if (offLimits()) return;
    if (painting()) return leave();
    if (isBrowsing(flow)) take();
    toPaints();
  }

  /** 보던 차로 바꾼다(저장). */
  function take(): void {
    ctx.selectCar(flow.viewing);
    settle(flow.viewing);
    flow = decide(flow);
    draw();
    swapIn(status);
  }

  /** 다 골랐다: 온 화면의 다음 할 일(설정 화면의 「출발」, 대기실의 주 버튼)로. */
  function leave(): void {
    if (room) deskOf(room, ctx.on.online!.roomAi!).carChosen();
    ctx.carDone();
  }

  /** Enter(키 · 조작 안내 줄의 Enter 칸): 올려 두기만 한 차·색이 있으면 먼저 그것을 고르고, 아니면 결정. */
  function pressEnter(): void {
    if (hovered()) ctx.focus.activate();
    else primary();
  }
  // 이름 아래 버튼은 적힌 대로만 한다: 위에 적힌 차로 바꾸고 색상 줄로.
  action.addEventListener('click', primary);
  done.addEventListener('click', leave);

  // 포커스가 옮겨 가면(방향키·마우스 올림 모두 실제 포커스를 옮긴다) 색 이름과 조작 안내를 맞춘다.
  // 조작 안내는 한 박자 뒤에: 방향키로 옮기면 곧바로 그 차를 보게 되므로(= 고른 칸), 그 뒤의 상태로 한 번만 고친다.
  let disposed = false;
  const onFocusIn = (): void => {
    showPaintName();
    queueMicrotask(() => {
      if (!disposed) syncPrompts();
    });
  };
  // 메뉴 뿌리에서 듣는다: 브라우저가 옮긴 포커스(마우스 누름)는 듣는 요소마다 한 박자가 끼어, 안쪽에서 들으면 FocusScope(뿌리)가 알기 전의 상태를 읽는다.
  const menuRoot = root.parentElement ?? root;
  menuRoot.addEventListener('focusin', onFocusIn);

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
  const firstPrompts = syncPrompts();

  return {
    prompts: firstPrompts,
    focus: strip.buttons[flow.viewing] ?? null,
    onKey(e) {
      if (e.code === 'KeyQ' || e.code === 'KeyE') {
        if (!e.repeat && !painting()) viewAndFocus(jumpClass(classes, flow.viewing, e.code === 'KeyE' ? 1 : -1));
        return true;
      }
      if ((e.code === 'Escape' || e.code === 'Backspace') && painting()) {
        if (!e.repeat) toStrip();
        return true;
      }
      if (!isSelectKey(e)) return false;
      if (!e.repeat) pressEnter();
      return true;
    },
    dispose() {
      disposed = true;
      menuRoot.removeEventListener('focusin', onFocusIn);
      window.clearTimeout(armTimer);
      window.clearTimeout(stageTimer);
      watch?.disconnect();
      strip.dispose();
      unwatch?.();
      document.fonts?.removeEventListener?.('loadingdone', fitModel);
      // 결정하지 않고 나가면 배경을 타는 차로 되돌린다.
      if (staged !== flow.owned) ctx.on.preview(CARS[flow.owned]!.id, paintOf(flow.owned));
      room?.setGarage(false);
    },
  };
};
