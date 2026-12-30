import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CARS } from '../../../data/cars';
import { SaveStore, paintFor } from '../../../save/store';
import '../../styles/fonts';
import { Menu, type MenuHandlers } from '../Menu';

const P911 = 'porsche-911-gt3-rs';
const GUARDS_RED = 0xb5121b;

let host: HTMLDivElement;
let menus: Menu[] = [];
/** 시험 창 크기를 바꿔 가며 재므로 끝나면 처음 크기로 돌려놓는다. */
const initialViewport = { width: window.innerWidth, height: window.innerHeight };

beforeEach(async () => {
  await page.viewport(1280, 720);
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;background:#20242b';
  document.body.append(host);
});

afterEach(() => {
  for (const m of menus) m.hide();
  menus = [];
  host.remove();
});

afterAll(() => page.viewport(initialViewport.width, initialViewport.height));

interface Made {
  menu: Menu;
  save: SaveStore;
  previews: [string, number | undefined][];
}

function make(): Made {
  const previews: [string, number | undefined][] = [];
  const noop = (): void => {};
  const handlers: MenuHandlers = {
    preview: (id, paint) => previews.push([id, paint]),
    start: noop,
    startChallenge: noop,
    restart: noop,
    backToMenu: noop,
    resume: noop,
    canPause: () => false,
    pause: noop,
    stage: noop,
    previewConditions: noop,
    previewTrack: noop,
  };
  const save = new SaveStore(null);
  // 기본 차(처음 온 사람의 차)와 무관하게 911에서 시작한다: 띠 순서·이웃 차·등급을 이 차 기준으로 적었다.
  save.update((d) => {
    d.last.carId = P911;
  });
  const menu = new Menu(host, save, handlers);
  menus.push(menu);
  return { menu, save, previews };
}

function open(): Made {
  const made = make();
  made.menu.show('garage');
  return made;
}

const root = (): HTMLElement => host.querySelector<HTMLElement>('.mn')!;
const q = <T extends HTMLElement = HTMLElement>(sel: string): T => root().querySelector<T>(sel)!;
const all = <T extends HTMLElement = HTMLElement>(sel: string): T[] => [...root().querySelectorAll<T>(sel)];
const screen = (): string | undefined => root().dataset.screen;
const focused = (): HTMLElement | null => root().querySelector<HTMLElement>('.is-focus');
const press = (keys: string): Promise<void> => userEvent.keyboard(keys);
const carButtons = (): HTMLButtonElement[] => all<HTMLButtonElement>('.mn-strip__car');
const carButton = (id: string): HTMLButtonElement => q<HTMLButtonElement>(`.mn-strip__car[data-car="${id}"]`);
const modelName = (): string => q('.mn-garage__model').textContent ?? '';
const stateText = (): string => q('.mn-garage__state').textContent ?? '';
const barText = (): string => q('.mn-bar').textContent ?? '';
const deltas = (): string[] => all('.k-stat__d').map((d) => d.textContent ?? '');
const platesOn = (): HTMLElement[] => all('.k-plate.is-on');
/** 화면 가운데에 보이는 버튼(이름 아래 · 견본 끝)의 글자. 언제나 하나다. */
const steps = (): string[] => all('.mn-garage__action, .mn-garage__done').filter((b) => b.checkVisibility({ visibilityProperty: true })).map((b) => b.textContent ?? '');
/** 조작 안내 줄의 칸들. */
const bar = (): string[] => all('.mn-bar .k-prompt').map((p) => p.textContent ?? '');
const paintNow = (): string | null => focused()!.getAttribute('aria-label');

describe('차 고르기 — 썸네일 띠', () => {
  it('12종이 등급 B → A → S 순서로 한 줄에 서고, 등급마다 이름표가 있다', () => {
    open();
    expect(carButtons().map((b) => b.dataset.car)).toEqual(CARS.map((c) => c.id));
    expect(all('.mn-strip__group').map((g) => g.dataset.class)).toEqual(['B', 'A', 'S']);
    expect(all('.mn-strip__tag').map((t) => t.textContent)).toEqual(['B 등급', 'A 등급', 'S 등급']);
    expect(all('.mn-strip__group').map((g) => g.querySelectorAll('.mn-strip__car').length)).toEqual([3, 4, 5]);
    const tops = carButtons().map((b) => Math.round(b.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
  });

  it('썸네일은 같은 크기·같은 접지선으로 놓여 차 크기 차이가 그대로 보인다', async () => {
    open();
    const imgs = all('.mn-strip__img');
    expect(imgs).toHaveLength(CARS.length);
    await expect.poll(() => imgs.map((i) => i.dataset.shown)).toEqual(CARS.map((c) => c.id));
    const boxes = imgs.map((i) => i.getBoundingClientRect());
    expect(new Set(boxes.map((b) => Math.round(b.width))).size).toBe(1);
    expect(new Set(boxes.map((b) => Math.round(b.height))).size).toBe(1);
    expect(new Set(boxes.map((b) => Math.round(b.bottom))).size).toBe(1);
    // 장식 그림이다: 이름은 버튼이 읽어 준다.
    expect(imgs.every((i) => i.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(carButton(P911).getAttribute('aria-label')).toContain('Porsche 911 GT3 RS');
  });

  it('첫 포커스는 지금 타는 차이고, 흰 판은 그 차 이름 밑에 하나뿐이다', () => {
    open();
    expect(focused()).toBe(carButton(P911));
    expect(document.activeElement).toBe(carButton(P911));
    expect(platesOn()).toHaveLength(1);
    expect(platesOn()[0]!.parentElement).toBe(q('.mn-strip__track'));
    expect(carButton(P911).classList.contains('is-owned')).toBe(true);
    expect(all('.mn-strip__car.is-owned')).toHaveLength(1);
    expect(all('.mn-strip__car.is-selected')).toEqual([carButton(P911)]);
  });

  it('←→로 옮기면 배경 차와 정보가 바로 바뀌지만, 타는 차는 그대로다(둘러보기)', async () => {
    const { menu, save, previews } = open();
    await press('{ArrowRight}');
    expect(focused()).toBe(carButton('mercedes-amg-gt-black-series'));
    expect(previews.at(-1)).toEqual(['mercedes-amg-gt-black-series', undefined]);
    expect(q('.mn-garage__brand').textContent).toBe('Mercedes-AMG');
    expect(modelName()).toBe('GT Black Series');
    expect(q('.mn-garage__class').textContent).toBe('S 등급');
    expect(stateText()).toBe('둘러보는 중');
    expect(save.data.last.carId).toBe(P911);
    expect(menu.car.id).toBe(P911);
    expect(carButton(P911).classList.contains('is-owned')).toBe(true);
    await press('{ArrowLeft}');
    expect(focused()).toBe(carButton(P911));
    expect(stateText()).toBe('지금 타는 차');
    await expect.poll(() => previews.at(-1)).toEqual([P911, undefined]);
  });

  it('A·D로도 옮기고, 양끝에서는 머문다', async () => {
    const { previews } = open();
    await press('a');
    expect(focused()).toBe(carButton('audi-r8-v10'));
    for (let i = 0; i < 12; i++) await press('d');
    expect(focused()).toBe(carButton('bugatti-chiron-super-sport'));
    await expect.poll(() => previews.at(-1)![0]).toBe('bugatti-chiron-super-sport');
    for (let i = 0; i < 13; i++) await press('{ArrowLeft}');
    expect(focused()).toBe(carButton('mazda-rx7'));
  });

  it('잇달아 옮기면(키를 누르고 있으면) 화면은 바로 따라가고 배경 차는 멈춘 뒤에 한 번만 바꾼다', async () => {
    const { previews } = open();
    const right = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', repeat: true, bubbles: true, cancelable: true }));
    for (let i = 0; i < 4; i++) right();
    expect(focused()).toBe(carButton('lamborghini-aventador-svj'));
    expect(modelName()).toBe('Aventador SVJ');
    // 첫 걸음은 바로, 나머지는 건너뛴다.
    expect(previews.map((p) => p[0])).toEqual(['mercedes-amg-gt-black-series']);
    await expect.poll(() => previews.map((p) => p[0])).toEqual(['mercedes-amg-gt-black-series', 'lamborghini-aventador-svj']);
  });

  it('배경 차를 바꾸기 전에 나가면 늦게 바꾸지 않고 타는 차로 되돌린다', async () => {
    const { previews } = open();
    const right = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true, cancelable: true }));
    right();
    right();
    await press('{Escape}');
    expect(screen()).toBe('main');
    expect(previews.map((p) => p[0])).toEqual(['mercedes-amg-gt-black-series', P911]);
    await new Promise((r) => setTimeout(r, 250));
    expect(previews).toHaveLength(2);
  });

  it('배경 차를 바꾸기 전에 결정해도 그 차가 한 번만 뜬다', async () => {
    const { save, previews } = open();
    const right = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true, cancelable: true }));
    right();
    right();
    await press('{Enter}');
    expect(save.data.last.carId).toBe('ferrari-812-competizione');
    expect(previews.map((p) => p[0])).toEqual(['mercedes-amg-gt-black-series', 'ferrari-812-competizione']);
    await new Promise((r) => setTimeout(r, 250));
    expect(previews).toHaveLength(2);
    // 나갈 때 되돌릴 것이 없다.
    await press('{Escape}');
    expect(previews).toHaveLength(2);
  });

  it('Q/E로 등급을 건너뛴다: 그 등급의 첫 차로(끝에서는 돈다)', async () => {
    const { previews } = open();
    await press('e');
    expect(focused()).toBe(carButton('mercedes-amg-gt-black-series'));
    expect(previews.at(-1)![0]).toBe('mercedes-amg-gt-black-series');
    expect(all('.mn-strip__group.is-current').map((g) => g.dataset.class)).toEqual(['S']);
    await press('e');
    expect(focused()).toBe(carButton('mazda-rx7'));
    await press('q');
    expect(focused()).toBe(carButton('mercedes-amg-gt-black-series'));
    await press('q');
    expect(focused()).toBe(carButton('porsche-taycan-turbo-gt'));
    expect(all('.mn-strip__group.is-current').map((g) => g.dataset.class)).toEqual(['A']);
  });

  it('색상 줄에서는 Q/E를 듣지 않는다(안내에도 없다)', async () => {
    open();
    await press('{Enter}');
    expect(paintNow()).toBe('기본 색');
    await press('eq');
    expect(paintNow()).toBe('기본 색');
    expect(modelName()).toBe('911 GT3 RS');
    expect(barText()).not.toContain('등급');
  });

  it('띠가 화면보다 길면 포커스한 차가 보이게 민다', async () => {
    await page.viewport(900, 720);
    open();
    const strip = q('.mn-strip').getBoundingClientRect();
    const inView = (id: string): boolean => {
      const r = carButton(id).getBoundingClientRect();
      return r.left >= strip.left - 1 && r.right <= strip.right + 1;
    };
    expect(q('.mn-strip__track').scrollWidth).toBeGreaterThan(strip.width);
    await expect.poll(() => inView(P911)).toBe(true);
    for (let i = 0; i < 5; i++) await press('{ArrowRight}');
    await expect.poll(() => inView('bugatti-chiron-super-sport')).toBe(true);
    expect(q('.mn-strip').dataset.more).toBe('left');
    for (let i = 0; i < 11; i++) await press('{ArrowLeft}');
    await expect.poll(() => inView('mazda-rx7')).toBe(true);
    expect(q('.mn-strip').dataset.more).toBe('right');
  });
});

describe('차 고르기 — 둘러보기와 결정', () => {
  it('둘러보는 차에서 Enter를 누르면 그 차로 바뀌어 저장되고 색상 줄로 간다', async () => {
    const { menu, save } = open();
    await press('{ArrowRight}');
    expect(barText()).toContain('이 차로 바꾸기');
    // 둘러보는 동안에는 이름 아래에 결정 버튼이 뜬다: 킷 버튼 모양(테두리)이고 눌리는 것으로 보인다. 포커스 판 대상은 아니다.
    const action = q<HTMLButtonElement>('.mn-garage__action');
    expect(stateText()).toBe('둘러보는 중');
    expect(action.textContent).toBe('Enter이 차로 바꾸기');
    expect(getComputedStyle(action).display).not.toBe('none');
    expect(action.classList.contains('k-btn')).toBe(true);
    expect(getComputedStyle(action).boxShadow).not.toBe('none');
    expect(getComputedStyle(action).cursor).toBe('pointer');
    expect(action.classList.contains('k-f')).toBe(false);
    await press('{Enter}');
    expect(screen()).toBe('garage');
    expect(save.data.last.carId).toBe('mercedes-amg-gt-black-series');
    expect(menu.car.id).toBe('mercedes-amg-gt-black-series');
    expect(all('.mn-strip__car.is-owned')).toEqual([carButton('mercedes-amg-gt-black-series')]);
    expect(stateText()).toBe('지금 타는 차');
    // 이름 아래 버튼은 숨고, 다음 할 일은 색 견본 끝에 뜬다.
    expect(getComputedStyle(action).display).toBe('none');
    expect(steps()).toEqual(['Enter완료']);
    expect(bar()).toEqual(['←→색상', 'Enter완료', 'Esc차 다시 고르기']);
    expect(paintNow()).toBe('기본 색');
    expect(document.activeElement).toBe(focused());
  });

  it('방향키로 잇달아 옮겨도 이름 아래 버튼은 "이 차로 바꾸기" 그대로다(조작 안내 줄과 같은 말)', async () => {
    open();
    const actionText = (): string => q('.mn-garage__action').textContent ?? '';
    const enterCell = (): string => all('.mn-bar button.k-prompt').find((b) => b.textContent?.startsWith('Enter'))?.textContent ?? '';
    // → 네 번, 등급 건너뛰기, ← — 둘러보는 내내 두 곳이 같은 말이다.
    for (const keys of ['{ArrowRight}', '{ArrowRight}', '{ArrowRight}', '{ArrowRight}', 'q', '{ArrowLeft}', 'e']) {
      await press(keys);
      await Promise.resolve();
      expect(stateText()).toBe('둘러보는 중');
      expect(actionText(), keys).toBe('Enter이 차로 바꾸기');
      expect(enterCell(), keys).toBe('Enter이 차로 바꾸기');
    }
    // 꾹 눌러 훑어도(반복 입력) 같다.
    const left = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', repeat: true, bubbles: true, cancelable: true }));
    for (let i = 0; i < 3; i++) left();
    await Promise.resolve();
    expect(actionText()).toBe('Enter이 차로 바꾸기');
    expect(enterCell()).toBe('Enter이 차로 바꾸기');
  });

  it('타는 차에서도 Enter는 색상 줄로 간다: 할 일이 이름 아래에 쓰여 있고, 한 번 더 누르면 레이스 설정의 출발', async () => {
    const { save } = open();
    expect(steps()).toEqual(['Enter색상 고르기']);
    expect(bar()).toEqual(['←→차', 'Enter색상 고르기', 'QE등급', 'Esc뒤로']);
    await press('{Enter}');
    expect([screen(), paintNow()]).toEqual(['garage', '기본 색']);
    await press('{Enter}');
    expect(screen()).toBe('setup');
    expect(focused()!.textContent).toBe('출발');
    expect([save.data.last.carId, paintFor(save.data, save.data.last.carId)]).toEqual([P911, undefined]);
  });

  it('색상 줄로 가면 포커스는 첫 칸이 아니라 그 차에 고른 색에 선다', async () => {
    const { save } = open();
    save.update((d) => (d.paints = { 'mercedes-amg-gt-black-series': GUARDS_RED }));
    await press('{ArrowRight}{Enter}');
    expect(paintNow()).toBe('레드');
    await press('{Escape}{ArrowLeft}{Enter}');
    expect(paintNow()).toBe('기본 색');
  });

  it('색상 줄에서 Esc·⌫는 띠의 그 차로 돌아가고(바꾼 차와 색은 남는다), 띠에서 한 번 더 누르면 나간다', async () => {
    const { save } = open();
    await press('{ArrowLeft}{Enter}{ArrowRight}{Escape}');
    expect(screen()).toBe('garage');
    expect(focused()).toBe(carButton('audi-r8-v10'));
    expect(steps()).toEqual(['Enter색상 고르기']);
    expect([save.data.last.carId, paintFor(save.data, save.data.last.carId)]).toEqual(['audi-r8-v10', GUARDS_RED]);
    await press('{Enter}{Backspace}');
    expect(focused()).toBe(carButton('audi-r8-v10'));
    await press('{Escape}');
    expect(screen()).toBe('main');
  });

  it('꾹 누른 Enter·Esc(반복 입력)로는 바꾸지도 넘어가지도 않는다', async () => {
    const { save } = open();
    const held = (code: string): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code, repeat: true, bubbles: true, cancelable: true }));
    await press('{ArrowLeft}');
    held('Enter');
    expect(save.data.last.carId).toBe(P911);
    expect(screen()).toBe('garage');
    await press('{Enter}');
    held('Enter');
    held('Escape');
    expect([screen(), paintNow()]).toEqual(['garage', '기본 색']);
  });

  it('결정하지 않고 Esc로 나가면 타는 차는 그대로고 배경도 그 차로 돌아간다', async () => {
    const { menu, save, previews } = open();
    await press('{ArrowRight}');
    await press('{ArrowRight}');
    await expect.poll(() => previews.at(-1)![0]).toBe('ferrari-812-competizione');
    await press('{Escape}');
    expect(screen()).toBe('main');
    expect(save.data.last.carId).toBe(P911);
    expect(menu.car.id).toBe(P911);
    expect(previews.at(-1)).toEqual([P911, undefined]);
  });

  it('둘러보는 동안에만 지금 타는 차와의 차이(부호 숫자만 — 단위는 수치 칸에 한 번, 화살표 없음)와 비교 기준이 보인다', async () => {
    open();
    expect(deltas().every((d) => d === '')).toBe(true);
    expect(q('.mn-garage__compare').textContent).toBe('');
    await press('{ArrowLeft}{ArrowLeft}');
    // GT-R(312 km/h · 3.0초 · 1.24 g · 33 m) 대 911 GT3 RS(300 · 3.6 · 1.36 · 31). 핸들링은 게임 속 선회 한계(handlingMeta.json).
    expect(deltas()).toEqual(['+12', '−0.6', '−0.12', '+2']);
    // 단위는 줄마다 수치 칸에 한 번만 찍힌다("+20 km/h  320 km/h"처럼 되풀이하지 않는다).
    expect(all('.k-stat__u').map((u) => u.textContent)).toEqual(['km/h', '초', 'g', 'm']);
    expect(all('.k-stat__v').map((v) => v.textContent)).toEqual(['312km/h+12', '3.0초−0.6', '1.24g−0.12', '33m+2']);
    // 좋음·나쁨은 색과 굵기로: 빨라진 가속(−0.6)은 좋음, 줄어든 핸들링(−0.12)과 길어진 제동(+2)은 나쁨.
    const marks = all('.k-stat__d').map((d) => (d.classList.contains('is-better') ? 'better' : d.classList.contains('is-worse') ? 'worse' : ''));
    expect(marks).toEqual(['better', 'better', 'worse', 'worse']);
    const weight = (i: number): number => Number(getComputedStyle(all('.k-stat__d')[i]!).fontWeight);
    expect(weight(1)).toBeGreaterThan(weight(2));
    expect(q('.mn-garage__compare').textContent).toBe('지금 타는 911 GT3 RS 대비');
    await press('{Enter}');
    expect(deltas().every((d) => d === '')).toBe(true);
    expect(q('.mn-garage__compare').textContent).toBe('');
    // 이제 기준은 새로 고른 차다.
    await press('{Escape}{ArrowLeft}');
    expect(q('.mn-garage__compare').textContent).toBe('지금 타는 GT-R NISMO 대비');
  });

  it('차를 바꿔도 화면을 다시 그리지 않는다', async () => {
    open();
    const view = q('.mn-screen');
    const name = q('.mn-garage__model');
    await press('{ArrowRight}');
    await press('{Enter}');
    await press('e');
    expect(q('.mn-screen')).toBe(view);
    expect(q('.mn-garage__model')).toBe(name);
  });

  it('조작 안내 줄의 Enter 칸을 눌러도 같은 일을 한다', async () => {
    const { save } = open();
    await press('{ArrowRight}');
    await userEvent.click(all<HTMLButtonElement>('.mn-bar button').find((b) => b.textContent?.includes('이 차로 바꾸기'))!);
    expect(save.data.last.carId).toBe('mercedes-amg-gt-black-series');
    expect(screen()).toBe('garage');
    // Enter 칸은 같은 자리에 남아 거듭 눌러도 다른 칸을 누르지 않는다.
    const enter = all<HTMLButtonElement>('.mn-bar button').find((b) => b.textContent === 'Enter완료')!;
    await userEvent.click(enter);
    expect(screen()).toBe('setup');
  });
});

describe('차 고르기 — 마우스', () => {
  it('올리면 포커스만 옮겨 가고, 누르면 그 차를 본다(둘러보기)', async () => {
    const { save, previews } = open();
    const r8 = carButton('audi-r8-v10');
    await userEvent.hover(r8);
    expect(focused()).toBe(r8);
    expect(previews).toHaveLength(0);
    expect(modelName()).toBe('911 GT3 RS');
    await userEvent.click(r8);
    expect(previews.at(-1)).toEqual(['audi-r8-v10', undefined]);
    expect(modelName()).toBe('R8 V10 performance');
    expect(stateText()).toBe('둘러보는 중');
    expect(save.data.last.carId).toBe(P911);
  });

  it('같은 차를 거듭 눌러도(세 번 · 더블클릭) 둘러보기뿐이다: 차를 바꾸지도 차고를 떠나지도 않는다', async () => {
    const { menu, save, previews } = open();
    const r8 = carButton('audi-r8-v10');
    for (let i = 0; i < 3; i++) await userEvent.click(r8);
    await userEvent.dblClick(r8);
    expect(screen()).toBe('garage');
    expect(save.data.last.carId).toBe(P911);
    expect(menu.car.id).toBe(P911);
    expect(stateText()).toBe('둘러보는 중');
    expect(barText()).toContain('이 차로 바꾸기');
    expect(previews.map((p) => p[0])).toEqual(['audi-r8-v10']);
    // 지금 타는 차를 거듭 눌러도 레이스 설정으로 넘어가지 않는다.
    const owned = carButton(P911);
    for (let i = 0; i < 3; i++) await userEvent.click(owned);
    expect(screen()).toBe('garage');
    expect(stateText()).toBe('지금 타는 차');
  });

  it('마우스만으로 끝낸다: 차를 눌러 보고 → 이름 아래 버튼으로 바꾸고 → 색을 누르고 → 견본 끝의 완료', async () => {
    const { save } = open();
    await userEvent.click(carButton('audi-r8-v10'));
    expect(steps()).toEqual(['Enter이 차로 바꾸기']);
    await userEvent.click(q('.mn-garage__action'));
    expect(steps()).toEqual(['Enter완료']);
    await userEvent.click(all('.k-swatch')[1]!);
    expect([save.data.last.carId, paintFor(save.data, save.data.last.carId)]).toEqual(['audi-r8-v10', GUARDS_RED]);
    expect(paintNow()).toBe('레드');
    await userEvent.click(q('.mn-garage__done'));
    expect(screen()).toBe('setup');
    expect(focused()!.textContent).toBe('출발');
  });

  it('둘러보던 차에서 색을 누르면 그 차로 바꾸고 칠한다(타던 차에 몰래 칠하지 않는다)', async () => {
    const { save, previews } = open();
    await userEvent.click(carButton('audi-r8-v10'));
    await userEvent.click(all('.k-swatch')[1]!);
    expect([save.data.last.carId, paintFor(save.data, save.data.last.carId)]).toEqual(['audi-r8-v10', GUARDS_RED]);
    expect(previews.at(-1)).toEqual(['audi-r8-v10', GUARDS_RED]);
    expect([stateText(), paintNow(), ...steps()]).toEqual(['지금 타는 차', '레드', 'Enter완료']);
  });

  it('지금 단계가 아닌 줄은 지나가기만 해서는 포커스를 받지 않는다. 누르면 그 단계로 간다', async () => {
    open();
    await userEvent.hover(all('.k-swatch')[3]!);
    expect(focused()).toBe(carButton(P911));
    expect(steps()).toEqual(['Enter색상 고르기']);
    await press('{Enter}');
    await userEvent.hover(carButton('nissan-gtr-nismo'));
    expect(paintNow()).toBe('기본 색');
    expect(steps()).toEqual(['Enter완료']);
    // 타는 차 그대로를 눌러도 띠로 돌아간다.
    await userEvent.click(carButton(P911));
    expect(focused()).toBe(carButton(P911));
    expect(steps()).toEqual(['Enter색상 고르기']);
    await userEvent.click(all('.k-swatch')[0]!);
    expect(paintNow()).toBe('기본 색');
    expect(steps()).toEqual(['Enter완료']);
  });

  it('견본을 눌렀다가 밖에서 떼어도(클릭이 아니다) 화면의 안내와 실제 Enter가 어긋나지 않는다', async () => {
    open();
    // 누르는 순간 브라우저가 실제 포커스만 옮긴다.
    all<HTMLButtonElement>('.k-swatch')[0]!.focus();
    await Promise.resolve();
    expect(paintNow()).toBe('기본 색');
    expect(steps()).toEqual(['Enter완료']);
    await press('{Escape}');
    expect(steps()).toEqual(['Enter색상 고르기']);
    // 둘러보는 차의 견본은 포커스를 받지 않는다. 그대로 Enter를 누르면 그 차로 바꾸고 색상 단계가 선다.
    await press('{ArrowRight}');
    all<HTMLButtonElement>('.k-swatch')[0]!.focus();
    await press('{Enter}');
    expect([stateText(), paintNow(), ...steps()]).toEqual(['지금 타는 차', '기본 색', 'Enter완료']);
  });

  it('조작 안내 줄만으로도 끝낸다: Enter 칸으로 바꾸고 → 한 번 더 눌러 레이스 설정으로', async () => {
    const { save } = open();
    await userEvent.click(carButton('audi-r8-v10'));
    const enterCell = (): HTMLButtonElement => all<HTMLButtonElement>('.mn-bar button.k-prompt').find((b) => b.textContent?.startsWith('Enter'))!;
    await userEvent.hover(enterCell());
    expect(enterCell().textContent).toBe('Enter이 차로 바꾸기');
    await userEvent.click(enterCell());
    expect(save.data.last.carId).toBe('audi-r8-v10');
    expect(screen()).toBe('garage');
    expect(enterCell().textContent).toBe('Enter완료');
    await userEvent.click(enterCell());
    expect(screen()).toBe('setup');
  });

  it('보지 않은 차에 올려 두면 조작 안내 줄만 "이 차 보기"로 바뀐다 — 이름 아래 버튼은 위에 적힌 차의 행동 그대로', async () => {
    open();
    expect(barText()).toContain('Enter색상 고르기');
    await userEvent.hover(carButton('nissan-gtr-nismo'));
    expect(barText()).toContain('Enter이 차 보기');
    expect(barText()).not.toContain('색상 고르기');
    expect(steps()).toEqual(['Enter색상 고르기']);
    // 둘러보는 중: 다른 차에 올려 두어도 버튼은 "이 차로 바꾸기"(위에 적힌 차를 가리킨다), 조작 안내 줄만 "이 차 보기".
    await press('{Enter}');
    expect(modelName()).toBe('GT-R NISMO');
    expect(barText()).toContain('Enter이 차로 바꾸기');
    expect(q('.mn-garage__action').textContent).toBe('Enter이 차로 바꾸기');
    await userEvent.hover(carButton('audi-r8-v10'));
    expect(barText()).toContain('Enter이 차 보기');
    expect(barText()).not.toContain('이 차로 바꾸기');
    expect(q('.mn-garage__action').textContent).toBe('Enter이 차로 바꾸기');
    // 올려 둔 채 방향키로 옮기면 그 차를 보게 되고, 두 곳 모두 "이 차로 바꾸기"로 돌아온다.
    await press('{ArrowRight}');
    await Promise.resolve();
    expect(modelName()).toBe('911 GT3 RS');
    await press('{ArrowRight}');
    await Promise.resolve();
    expect(barText()).toContain('Enter이 차로 바꾸기');
    expect(q('.mn-garage__action').textContent).toBe('Enter이 차로 바꾸기');
  });

  it('포인터가 띠를 떠나면 포커스가 보고 있는 차로 돌아오고, Enter 안내도 그 차의 것으로 돌아온다', async () => {
    const { save } = open();
    await userEvent.hover(carButton('nissan-gtr-nismo'));
    expect(focused()).toBe(carButton('nissan-gtr-nismo'));
    await userEvent.hover(q('.mn-head'));
    expect(focused()).toBe(carButton(P911));
    expect(document.activeElement).toBe(carButton(P911));
    expect(platesOn()).toHaveLength(1);
    expect(barText()).toContain('Enter색상 고르기');
    expect(q('.mn-garage__action').textContent).toBe('Enter색상 고르기');
    // 그래서 화면의 Enter 안내를 누르면 쓰여 있는 대로 한다.
    await userEvent.click(carButton('audi-r8-v10'));
    await userEvent.hover(carButton('nissan-gtr-nismo'));
    await userEvent.click(q('.mn-garage__action'));
    expect(save.data.last.carId).toBe('audi-r8-v10');
    expect(screen()).toBe('garage');
  });

  it('띠를 휠로 밀어도 포커스와 보고 있는 차는 그대로다', async () => {
    await page.viewport(900, 720);
    const { previews } = open();
    const track = q('.mn-strip__track');
    const before = track.style.getPropertyValue('--x');
    const wheel = new WheelEvent('wheel', { deltaY: -400, bubbles: true, cancelable: true });
    q('.mn-strip').dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(track.style.getPropertyValue('--x')).not.toBe(before);
    expect(focused()).toBe(carButton(P911));
    expect(modelName()).toBe('911 GT3 RS');
    expect(previews).toHaveLength(0);
  });

  it('올려 둔(아직 보지 않은) 차에서 Enter는 바꾸지 않고 먼저 그 차를 본다', async () => {
    const { save } = open();
    await userEvent.hover(carButton('nissan-gtr-nismo'));
    await press('{Enter}');
    expect(modelName()).toBe('GT-R NISMO');
    expect(save.data.last.carId).toBe(P911);
    expect(screen()).toBe('garage');
  });

  it('등급 이름표를 누르면 그 등급의 첫 차로 간다', async () => {
    open();
    // 911(A 등급)을 보고 있을 때 화면 안에 있는 이름표(S)를 누른다 — 띠가 화면보다 길어 B는 밀려나 있다.
    await userEvent.click(all('.mn-strip__tag')[2]!);
    expect(focused()).toBe(carButton('mercedes-amg-gt-black-series'));
    expect(modelName()).toBe('GT Black Series');
  });
});

describe('차 고르기 — 색상', () => {
  it('띠의 그림도 저마다 고른 색이고, 색을 고르면 타는 차의 그림만 바뀐다', async () => {
    const { save } = make();
    save.update((d) => (d.paints = { 'audi-r8-v10': 0xf2c000, 'mazda-rx7': GUARDS_RED }));
    menus.at(-1)!.show('garage');
    const shown = (): (string | undefined)[] => all('.mn-strip__img').map((i) => i.dataset.shown);
    const paints: Record<string, string> = { 'audi-r8-v10': ':f2c000', 'mazda-rx7': ':b5121b' };
    const want = (): string[] => CARS.map((c) => `${c.id}${paints[c.id] ?? ''}`);
    await expect.poll(shown).toEqual(want());
    await press('{Enter}{ArrowRight}');
    paints[P911] = ':b5121b';
    await expect.poll(shown).toEqual(want());
    await press('{ArrowLeft}');
    delete paints[P911];
    await expect.poll(shown).toEqual(want());
  });

  it('색상 단계에 들어서는 순간 그 차의 색 층을 미리 받는다(색을 고르면 배경 차와 띠의 그림이 같이 바뀌게). 둘러보기만 할 때는 받지 않는다', async () => {
    const asked: string[] = [];
    const real = window.fetch;
    const spy = vi.spyOn(window, 'fetch').mockImplementation((url, init) => (asked.push(String(url)), real(url, init)));
    open();
    await press('e'); // S 등급의 첫 차 — 이 파일의 다른 시험이 칠하지 않는 차까지 옮긴다
    await press('{ArrowRight}{ArrowRight}');
    expect(modelName()).toBe('720S');
    const tints = (): number => asked.filter((u) => u.includes('mclaren-720s.tint')).length;
    expect(tints()).toBe(0);
    await press('{Enter}');
    expect(tints()).toBe(1);
    spy.mockRestore();
  });

  it('색을 고르는 동안 띠에서 그 차의 그림만 또렷하다(고른 색이 거기에도 보인다)', async () => {
    open();
    await press('{Enter}');
    const seen = (id: string): number => {
      let o = 1;
      for (let el: Element | null = carButton(id).querySelector('.mn-strip__img'); el; el = el.parentElement) o *= Number(getComputedStyle(el).opacity);
      return o;
    };
    await expect.poll(() => seen('audi-r8-v10')).toBeLessThan(0.3);
    await expect.poll(() => seen(P911)).toBeGreaterThan(0.85);
  });

  it('원형 견본 9개. 위로 올라가면 지금 색에 포커스가 가고, 그 색 이름이 옆에 보인다', async () => {
    open();
    expect(all('.k-swatch')).toHaveLength(9);
    expect(q('.mn-garage__paint').textContent).toBe('기본 색');
    await press('{ArrowUp}');
    expect(focused()!.getAttribute('aria-label')).toBe('기본 색');
    expect(platesOn()).toHaveLength(1);
    expect(platesOn()[0]!.dataset.shape).toBe('ring');
  });

  it('좌우로 옮기면 지금 타는 차에 바로 칠해 저장한다(끝에서는 돌지 않고 멈춘다)', async () => {
    const { menu, save, previews } = open();
    await press('{ArrowUp}');
    await press('{ArrowRight}');
    expect(focused()!.getAttribute('aria-label')).toBe('레드');
    expect(q('.mn-garage__paint').textContent).toBe('레드');
    expect(paintFor(save.data, save.data.last.carId)).toBe(GUARDS_RED);
    expect(menu.paint).toBe(GUARDS_RED);
    // 배경 차는 한 번만 다시 띄운다.
    expect(previews).toEqual([[P911, GUARDS_RED]]);
    // 왼쪽 끝: 반대쪽 끝(블랙)으로 돌지 않는다.
    await press('{ArrowLeft}');
    await press('{ArrowLeft}');
    expect(focused()!.getAttribute('aria-label')).toBe('기본 색');
    expect(paintFor(save.data, save.data.last.carId)).toBeUndefined();
    // 오른쪽 끝에서도 멈춘다.
    for (let i = 0; i < 12; i++) await press('{ArrowRight}');
    expect(focused()!.getAttribute('aria-label')).toBe('블랙');
    expect(q('.mn-garage__paint').textContent).toBe('블랙');
    // 위아래는 돈다: 색상 줄 ↑ → 띠.
    await press('{ArrowUp}');
    expect(focused()).toBe(carButton(P911));
  });

  it('둘러보는 동안에는 방향키로 색상 줄에 가지 않는다(견본이 가라앉는다). 그 차로 바꾸면 켜진다', async () => {
    const { save, previews } = open();
    await press('{ArrowRight}');
    expect(q('.mn-garage__paints').classList.contains('is-locked')).toBe(true);
    expect(q('.mn-garage__paint').textContent).toBe('기본 색');
    await press('{ArrowUp}');
    expect(focused()).toBe(carButton('mercedes-amg-gt-black-series'));
    await press('{Enter}');
    expect(q('.mn-garage__paints').classList.contains('is-locked')).toBe(false);
    await press('{ArrowRight}');
    expect(paintFor(save.data, save.data.last.carId)).toBe(GUARDS_RED);
    expect(previews.at(-1)).toEqual(['mercedes-amg-gt-black-series', GUARDS_RED]);
  });

  it('색은 차마다다: 한 차에 칠해도 다른 차는 제 색 그대로다 — 배경 차 · 색 이름 · 견본 표시가 모두 보고 있는 차의 색', async () => {
    const { save, previews } = open();
    save.update((d) => (d.paints = { 'audi-r8-v10': 0xf2c000 }));
    const shown = (): (string | null)[] => [q('.mn-garage__paint').textContent, q('.k-swatch.is-selected').getAttribute('aria-label')];
    await press('{Enter}{ArrowRight}{Escape}');
    expect([paintFor(save.data, P911), ...shown()]).toEqual([GUARDS_RED, '레드', '레드']);
    // 기본 색인 차
    await press('{ArrowRight}');
    expect(shown()).toEqual(['기본 색', '기본 색']);
    await expect.poll(() => previews.at(-1)).toEqual(['mercedes-amg-gt-black-series', undefined]);
    // 전에 옐로로 칠해 둔 차. 바꾸면 그 색 그대로 탄다
    await press('{ArrowLeft}{ArrowLeft}');
    expect(shown()).toEqual(['옐로', '옐로']);
    await expect.poll(() => previews.at(-1)).toEqual(['audi-r8-v10', 0xf2c000]);
    await press('{Enter}');
    expect(paintNow()).toBe('옐로');
    expect(save.data.paints).toEqual({ [P911]: GUARDS_RED, 'audi-r8-v10': 0xf2c000 });
  });

  it('둘러보던 차에서 그 차에 이미 고른 색을 눌러도 그 차로 바꾼다', async () => {
    const { save } = open();
    save.update((d) => (d.paints = { 'audi-r8-v10': GUARDS_RED }));
    await userEvent.click(carButton('audi-r8-v10'));
    await userEvent.click(all('.k-swatch')[1]!);
    expect([save.data.last.carId, save.data.paints]).toEqual(['audi-r8-v10', { 'audi-r8-v10': GUARDS_RED }]);
  });

  it('결정하지 않고 나가면 배경은 타는 차의 제 색으로 돌아간다', async () => {
    const { save, previews } = open();
    save.update((d) => (d.paints = { [P911]: GUARDS_RED }));
    await press('{ArrowRight}');
    await expect.poll(() => previews.at(-1)).toEqual(['mercedes-amg-gt-black-series', undefined]);
    await press('{Escape}');
    expect(previews.at(-1)).toEqual([P911, GUARDS_RED]);
  });

  it('색상 줄에서 아래로 내려오면 보고 있던 차로 돌아온다', async () => {
    open();
    await press('{ArrowLeft}');
    await press('{Enter}');
    await press('{ArrowRight}');
    await press('{ArrowDown}');
    expect(focused()).toBe(carButton('audi-r8-v10'));
  });

  it('색상 줄에 포커스를 둔 채 다른 차를 고르면(마우스) 포커스가 띠로 옮겨 간다', async () => {
    open();
    await press('{ArrowUp}');
    carButton('audi-r8-v10').click();
    expect(modelName()).toBe('R8 V10 performance');
    expect(focused()).toBe(carButton('audi-r8-v10'));
    expect(document.activeElement).toBe(carButton('audi-r8-v10'));
  });

  it('고르지 않은 색에 올려 두면 Enter 안내가 "이 색 고르기"이고, Enter로 고르면 완료로 돌아온다', async () => {
    const { save } = open();
    await press('{Enter}');
    await userEvent.hover(all('.k-swatch')[1]!);
    expect(barText()).toContain('Enter이 색 고르기');
    await press('{Enter}');
    expect(paintFor(save.data, save.data.last.carId)).toBe(GUARDS_RED);
    expect(screen()).toBe('garage');
    expect(barText()).toContain('Enter완료');
    expect(focused()!.getAttribute('aria-label')).toBe('레드');
  });

  it('마우스를 올린 색은 이름만 미리 보이고, 떠나면 고른 색 이름으로 돌아온다', async () => {
    const { save } = open();
    await press('{Enter}');
    const swatches = all('.k-swatch');
    await userEvent.hover(swatches[3]!);
    expect(q('.mn-garage__paint').textContent).toBe('옐로');
    expect(paintFor(save.data, save.data.last.carId)).toBeUndefined();
    await userEvent.hover(carButton(P911));
    expect(q('.mn-garage__paint').textContent).toBe('기본 색');
  });

  it('흰색 견본에서도 고리가 보인다: 견본과 고리 사이에 어두운 틈이 있고, 고른 표시 점은 겹치지 않는다', async () => {
    open();
    await press('{Enter}');
    for (let i = 0; i < 6; i++) await press('{ArrowRight}');
    expect(paintNow()).toBe('화이트');
    const css = getComputedStyle(focused()!);
    expect(css.boxShadow).toMatch(/^rgb\((\d+), (\d+), (\d+)\) 0px 0px 0px 2px$/);
    expect(getComputedStyle(focused()!, '::after').display).toBe('none');
    expect(platesOn()[0]!.getBoundingClientRect().width).toBeGreaterThan(focused()!.getBoundingClientRect().width + 4);
  });
});

describe('차 고르기 — 접근성 역할(레이스 설정·설정의 세그먼트와 같다)', () => {
  it('띠는 radiogroup "차 고르기", 차는 radio이고 보고 있는 차가 checked다', async () => {
    open();
    const strip = q('.mn-strip');
    expect(strip.getAttribute('role')).toBe('radiogroup');
    expect(strip.getAttribute('aria-label')).toBe('차 고르기');
    expect(carButtons().every((b) => b.getAttribute('role') === 'radio')).toBe(true);
    const checked = (): (string | undefined)[] => carButtons().filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.dataset.car);
    expect(checked()).toEqual([P911]);
    await press('{ArrowRight}');
    expect(checked()).toEqual(['mercedes-amg-gt-black-series']);
    expect(carButtons().every((b) => b.getAttribute('aria-checked') !== null && !b.hasAttribute('aria-pressed'))).toBe(true);
    // radio는 radiogroup 바로 밑(역할 없는 틀만 사이에 둔다): 등급 틀은 묶음 역할을 갖지 않는다.
    expect(strip.querySelectorAll('[role="group"]')).toHaveLength(0);
  });

  it('차 이름표의 이름: 브랜드 모델, 등급(, 지금 타는 차)', async () => {
    open();
    expect(carButton(P911).getAttribute('aria-label')).toBe('Porsche 911 GT3 RS, A 등급, 지금 타는 차');
    expect(carButton('mazda-rx7').getAttribute('aria-label')).toBe('Mazda RX-7 Spirit R, B 등급');
    await press('{ArrowRight}');
    await press('{Enter}');
    expect(carButton(P911).getAttribute('aria-label')).toBe('Porsche 911 GT3 RS, A 등급');
    expect(carButton('mercedes-amg-gt-black-series').getAttribute('aria-label')).toBe('Mercedes-AMG GT Black Series, S 등급, 지금 타는 차');
  });

  it('radiogroup "차 고르기" 안에서 보조 기술에 보이는 조작부는 radio뿐이다: 등급 이름표는 숨기고 클릭은 그대로 받는다', async () => {
    open();
    const strip = q('.mn-strip');
    const exposed = [...strip.querySelectorAll<HTMLElement>('button, [role]')].filter((el) => !el.closest('[aria-hidden="true"]'));
    expect(exposed).toHaveLength(CARS.length);
    expect(exposed.every((el) => el.getAttribute('role') === 'radio')).toBe(true);
    // 이름표는 방향키·Tab 포커스 대상이 아니고(Q/E가 같은 일을 한다), 등급은 차 이름에 넣어 읽어 준다.
    const tags = all<HTMLButtonElement>('.mn-strip__tag');
    expect(tags).toHaveLength(3);
    expect(tags.every((t) => t.getAttribute('aria-hidden') === 'true' && t.tabIndex === -1)).toBe(true);
    expect(barText()).toContain('QE등급');
    // 눌러도 포커스가 숨긴 이름표에 남지 않는다: 그 등급의 첫 차로 간다.
    await userEvent.click(tags[2]!);
    expect(document.activeElement).toBe(carButton('mercedes-amg-gt-black-series'));
    expect(focused()).toBe(carButton('mercedes-amg-gt-black-series'));
  });

  it('색 견본은 radiogroup "색상", 견본은 radio이고 고른 색이 checked다', async () => {
    open();
    const group = q('.mn-garage__swatches');
    expect(group.getAttribute('role')).toBe('radiogroup');
    expect(group.getAttribute('aria-label')).toBe('색상');
    const swatches = all('.k-swatch');
    expect(swatches.every((b) => b.getAttribute('role') === 'radio' && !b.hasAttribute('aria-pressed'))).toBe(true);
    const checked = (): (string | null)[] => swatches.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('aria-label'));
    expect(checked()).toEqual(['기본 색']);
    await press('{ArrowUp}');
    await press('{ArrowRight}');
    expect(checked()).toEqual(['레드']);
  });
});

describe('차 고르기 — 배치', () => {
  const overflowX = (el: HTMLElement): number => el.scrollWidth - el.clientWidth;

  it.each([
    [1280, 720],
    [1600, 900],
    [2560, 1440],
  ])('%i×%i: 긴 모델명도 두 줄 안에서 왼쪽 단을 넘지 않고, 정보가 띠와 겹치지 않는다', async (w, h) => {
    await page.viewport(w, h);
    open();
    await document.fonts.ready;
    const info = q('.mn-garage');
    const name = q('.mn-garage__model');
    // 맨 앞 차(B 등급 첫 차)부터 →로 하나씩 본다.
    await press('q');
    for (const car of CARS) {
      if (car !== CARS[0]) await press('{ArrowRight}');
      expect(name.textContent, car.id).toBe(car.model);
      await expect.poll(() => overflowX(name), { message: `${car.id} 폭` }).toBeLessThanOrEqual(0);
      const lines = [...name.querySelectorAll<HTMLElement>('.mn-garage__line')];
      expect(lines.length, car.id).toBeLessThanOrEqual(2);
      for (const line of lines) expect(line.getBoundingClientRect().right, car.id).toBeLessThanOrEqual(info.getBoundingClientRect().right + 0.5);
      // 왼쪽 단은 화면 왼쪽 38% 안(차 자리 밖)에 머문다.
      expect(info.getBoundingClientRect().right, car.id).toBeLessThanOrEqual(w * 0.38 + 0.5);
      // 위 묶음(이름)과 아래 묶음(제원·스탯·색상)이 겹치지 않는다.
      expect(q('.mn-garage__hero').getBoundingClientRect().bottom, car.id).toBeLessThanOrEqual(q('.mn-garage__data').getBoundingClientRect().top + 0.5);
    }
    // 띠는 화면 아래 22% 안, 조작 안내 줄 위.
    const strip = q('.mn-strip').getBoundingClientRect();
    expect(strip.top).toBeGreaterThanOrEqual(h * 0.78 - 0.5);
    expect(strip.bottom).toBeLessThanOrEqual(q('.mn-bar').getBoundingClientRect().top);
    expect(info.getBoundingClientRect().bottom).toBeLessThanOrEqual(strip.top + 0.5);
  });

  it.each([
    [1920, 1080],
    [1280, 720],
    [1200, 720],
    [1093, 490],
    [1024, 768],
    [800, 600],
  ])('%i×%i: 색상 단계로 가도 이름 · 제원 · 견본이 제자리이고, 「완료」가 단 안에서 고리와 떨어져 선다(넓은 단은 견본과 같은 줄, 좁은 단은 색 이름 줄)', async (w, h) => {
    await page.viewport(w, h);
    open();
    await document.fonts.ready;
    const settle = (): void => document.getAnimations().forEach((a) => a.effect?.getComputedTiming().endTime !== Infinity && a.finish());
    const spots = (): number[][] => all('.mn-garage__brand, .mn-garage__model, .mn-garage__spec, .k-stat, .mn-garage__paint-head, .k-swatch, .mn-strip__car').map((el) => {
      const r = el.getBoundingClientRect();
      return [r.left, r.top].map(Math.round);
    });
    settle();
    const was = spots();
    await press('{Enter}');
    settle();
    expect(spots()).toEqual(was);
    for (let i = 0; i < 8; i++) await press('{ArrowRight}');
    expect(paintNow()).toBe('블랙');
    settle();
    const done = q('.mn-garage__done').getBoundingClientRect(), ring = platesOn()[0]!.getBoundingClientRect();
    const mid = (r: DOMRect): number => (r.top + r.bottom) / 2, name = q('.mn-garage__paint').getBoundingClientRect();
    expect(done.right).toBeLessThanOrEqual(q('.mn-garage').getBoundingClientRect().right + 0.5);
    if (![1200, 1024, 800].includes(w)) {
      expect(done.left).toBeGreaterThanOrEqual(ring.right + 2);
      expect(Math.abs(mid(done) - mid(ring))).toBeLessThanOrEqual(1);
    } else {
      expect(done.bottom).toBeLessThan(ring.top);
      expect(done.top).toBeGreaterThan(q('.mn-garage__paints').getBoundingClientRect().top + 2);
      expect(Math.abs(mid(done) - mid(name))).toBeLessThanOrEqual(2);
      expect(done.left).toBeGreaterThan(name.right);
    }
  });

  it('글자는 12px보다 작지 않다', async () => {
    open();
    const texts = all('.mn-screen *').filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== ''));
    expect(texts.length).toBeGreaterThan(20);
    for (const el of texts) expect(parseFloat(getComputedStyle(el).fontSize), el.className).toBeGreaterThanOrEqual(12);
  });

  it('진입 연출: 제목 → 이름 → 정보 → 띠 순서로 차례가 매겨진다', () => {
    open();
    const order = all('.mn-screen .k-enter:not(.k-plate)');
    expect(order.map((el) => el.style.getPropertyValue('--i'))).toEqual(order.map((_, i) => String(i)));
    expect(order[0]!.classList.contains('mn-head')).toBe(true);
    expect(order.at(-1)!.classList.contains('mn-strip')).toBe(true);
    expect(order.length).toBeGreaterThanOrEqual(6);
  });
});
