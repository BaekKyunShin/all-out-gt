import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CARS } from '../../../data/cars';
import type { BoardQuery } from '../../../online/api';
import type { TimeOfDay, Weather } from '../../../data/conditions';
import { TRACKS } from '../../../data/tracks';
import { CITY_CIRCUIT } from '../../../data/tracks/city';
import { PROVING_GROUND } from '../../../data/tracks/proving';
import type { TrackDef } from '../../../data/tracks/types';
import type { GhostEntry, GhostStore } from '../../../save/ghostStore';
import { STILL_MOTION, testGhosts } from '../../../save/ghostTestKit';
import { MemStorage } from '../../../save/storageTestKit';
import { SaveStore, type SaveData } from '../../../save/store';
import { SIM_VERSION } from '../../../sim/version';
import '../../styles/global.css';
import { FocusScope } from '../../kit/focus';
import { stagger } from '../../kit/parts';
import { Menu, PAINTS, type MenuContext, type MenuHandlers, type MenuOnline, type MenuScreen, type ScreenHandle } from '../Menu';
import type { MenuRecords, RivalView } from '../types';
import { memberAccount, raceAt, testRace, testRival, type TestRival } from './screenTestKit';
import { createSetup } from './setup';
import { icon, type IconName } from './setupIcons';
import { selectableTracks } from './setupModel';

let host: HTMLDivElement;
let menus: Menu[] = [];

beforeEach(async () => {
  await page.viewport(1280, 720);
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0';
  document.body.append(host);
});

afterEach(() => {
  for (const m of menus) m.hide();
  menus = [];
  host.remove();
});

interface Calls {
  conditions: [TimeOfDay, Weather][];
  tracks: string[];
  start: number;
  startChallenge: number;
  went: MenuScreen[];
}

/** copy = 지금 계정 사본(없으면 로그인 전). */
function handlers(calls: Calls, copy?: MenuRecords, online?: MenuOnline): MenuHandlers {
  return {
    online,
    preview: () => {},
    start: () => calls.start++,
    startChallenge: () => calls.startChallenge++,
    records: () => copy,
    restart: () => {},
    backToMenu: () => {},
    resume: () => {},
    canPause: () => false,
    pause: () => {},
    stage: () => {},
    previewConditions: (t, w) => calls.conditions.push([t, w]),
    previewTrack: (id) => calls.tracks.push(id),
  };
}

/** 그 트랙에서 그 차·조건으로 완주한 레이스 한 판이 있는 지금 계정 사본. */
function bestOn(trackId: string, lapMs: number, carId: string, timeOfDay: TimeOfDay, weather: Weather): MenuRecords {
  const race = testRace(new MemStorage());
  race.add(raceAt(trackId, lapMs, { carId, timeOfDay, weather }));
  return { ghosts: testGhosts(new MemStorage()), race };
}

/** 실제 메뉴로 띄운 설정 화면(트랙 하나 — 지금 게임 그대로). copy = 지금 계정 사본(없으면 로그인 전 — 기록 없음). */
function open(prepare?: (d: SaveData) => void, copy?: MenuRecords): { menu: Menu; save: SaveStore; calls: Calls } {
  const calls: Calls = { conditions: [], tracks: [], start: 0, startChallenge: 0, went: [] };
  const save = new SaveStore(null);
  prepare?.(save.data);
  const menu = new Menu(host, save, handlers(calls, copy));
  menus.push(menu);
  menu.show('setup');
  return { menu, save, calls };
}

/** 트랙 목록을 넣어 화면 모듈만 띄운다(트랙이 여럿일 때의 모습). 메뉴가 하는 일(틀·진입 차례·포커스)을 그대로 따라 한다. */
function mount(
  tracks: readonly TrackDef[],
  prepare?: (d: SaveData) => void,
  copy?: MenuRecords,
): { view: HTMLElement; save: SaveStore; focus: FocusScope; calls: Calls; handle: ScreenHandle } {
  const calls: Calls = { conditions: [], tracks: [], start: 0, startChallenge: 0, went: [] };
  const save = new SaveStore(null);
  prepare?.(save.data);
  const root = document.createElement('div');
  root.className = 'mn k-root';
  root.dataset.screen = 'setup';
  host.append(root);
  const view = document.createElement('section');
  view.className = 'mn-screen mn-screen--setup';
  root.append(view);
  const focus = new FocusScope(root);
  const ctx: MenuContext = {
    save,
    on: handlers(calls, copy),
    focus,
    car: CARS.find((c) => c.id === save.data.last.carId) ?? CARS[0]!,
    carIndex: 0,
    preparing: 'race',
    accountIntent: { kind: 'login' },
    boardCourse: undefined,
    go: (s) => calls.went.push(s),
    openAccount: () => {},
    closeAccount: () => {},
    openLeaderboard: () => {},
    openChallenge: () => {},
    back: () => {},
    redraw: () => {},
    carDone: () => {},
    selectCar: () => {},
    selectPaint: () => {},
    startRace: () => calls.start++,
    startChallenge: () => calls.startChallenge++,
    restart: () => {},
    toMenu: () => {},
    toSetup: () => {},
    resume: () => {},
    setPrompts: () => {},
  };
  const handle = createSetup(tracks)(ctx, view);
  stagger(view);
  focus.reset(view, handle.focus);
  return { view, save, focus, calls, handle };
}

const COAST: TrackDef = { ...PROVING_GROUND, id: 'coast', name: { ko: '해안 순환로', en: 'Coast Loop' }, theme: 'coastal' };

const root = (): HTMLElement => host.querySelector<HTMLElement>('.mn')!;
const q = (sel: string): HTMLElement => root().querySelector<HTMLElement>(sel)!;
const all = (sel: string): HTMLElement[] => [...root().querySelectorAll<HTMLElement>(sel)];
const text = (sel: string): string => q(sel).textContent ?? '';
const focused = (): HTMLElement | null => root().querySelector<HTMLElement>('.is-focus');
const group = (label: string): HTMLElement => q(`[role="radiogroup"][aria-label="${label}"]`);
const option = (label: string, name: string): HTMLElement => [...group(label).querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!;
const checked = (label: string): string => group(label).querySelector('[aria-checked="true"]')?.textContent ?? '';
const press = (keys: string): Promise<void> => userEvent.keyboard(keys);

describe('레이스 설정 — E2E가 기대는 것', () => {
  it('제목은 "레이스 설정", 출발 버튼의 이름은 정확히 "출발"이고 누르면 출발한다', async () => {
    const { calls, menu } = open();
    expect(text('.mn-head')).toBe('레이스 설정');
    const go = all('button').filter((b) => b.textContent === '출발');
    expect(go).toHaveLength(1);
    expect(go[0]!.hasAttribute('aria-label')).toBe(false);
    await userEvent.click(go[0]!);
    expect(calls.start).toBe(1);
    expect(menu.visible).toBe(false);
  });
});

describe('레이스 설정 — 트랙 카드', () => {
  it('지도 + 길이·코너·고저차. 이름은 바로 위의 고르는 줄에 있어 카드에서 되풀이하지 않는다', () => {
    // 도심 서킷 카드(기본은 해안 코스라 도심을 고른 저장으로 연다).
    open((d) => (d.last.trackId = 'city'));
    for (const sel of ['.k-track__name', '.k-track__sub']) expect(q(`.mn-setup__track ${sel}`).getClientRects(), sel).toHaveLength(0);
    expect(q('.mn-setup__track .k-track__map').getAttribute('aria-label')).toBe('네오 시티 서킷 지도');
    expect(q('.mn-setup__track .k-track__road').getAttribute('d')).toMatch(/^M[\d. ]+L.+Z$/);
    expect(all('.mn-setup__facts .k-cell__k').map((e) => e.textContent)).toEqual(['길이', '코너', '고저차']);
    expect(all('.mn-setup__facts .k-cell__v').map((e) => e.textContent)).toEqual(['3.3 km', '10', '6 m']);
    // 코너 정점은 코너 수만큼.
    expect(all('.mn-setup__track .k-track__apex')).toHaveLength(10);
  });

  // 지도가 기준 크기보다 커지는 창에서 길의 끝부분이 덜 그려진 채 멈췄다(1920×1080에서 82%, 2560×1440에서 61%).
  it.each([
    [1366, 768],
    [1920, 1080],
    [2560, 1440],
    [3840, 2160],
  ] as const)('%i×%i: 지도의 길은 다 그려지면 한 바퀴가 이어진다', async (w, h) => {
    await page.viewport(w, h);
    open((d) => (d.last.trackId = 'canyon'));
    const road = root().querySelector<SVGPathElement>('.mn-setup__track .k-track__road')!;
    const missing = (): number => {
      const n = 60, len = road.getTotalLength();
      return Array.from({ length: n }, (_, i) => road.isPointInStroke(road.getPointAtLength((len * i) / n))).filter((on) => !on).length / n;
    };
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const draw = road.getAnimations()[0]!;
    // 그리는 동안: 처음에는 거의 비어 있고, 끝나기 바로 전에는 거의 다 이어져 있다(끝에서 갑자기 완성되지 않는다)
    const { delay = 0, duration } = draw.effect!.getTiming();
    draw.pause();
    draw.currentTime = delay + Number(duration) * 0.1;
    expect(missing()).toBeGreaterThan(0.8);
    draw.currentTime = delay + Number(duration) * 0.97;
    expect(missing()).toBeLessThan(0.05);
    draw.finish();
    expect(missing()).toBe(0);
  });

  it('트랙이 하나면 고르는 줄이 없다(카드만)', () => {
    mount([CITY_CIRCUIT]);
    expect(root().querySelector('[role="radiogroup"][aria-label="트랙"]')).toBeNull();
    // 고르는 줄이 없으니 이름은 카드가 보인다
    expect(q('.mn-setup__track .k-track__name').getClientRects()).toHaveLength(1);
    expect(all('.mn-setup__row').map((r) => r.querySelector('.mn-setup__k')?.textContent)).toEqual(['시간대', '날씨', '랩 수', '상대 차']);
  });

  it.each([
    [1024, 768],
    [1280, 720],
    [1920, 1080],
    [2560, 1440],
  ] as const)('%i×%i: 어느 트랙이나 지도가 수치와 겹치지 않고(옆으로 긴 알프스도), 서킷을 넘겨도 수치는 제자리다', async (w, h) => {
    await page.viewport(w, h);
    const lefts: number[] = [];
    for (const t of selectableTracks(TRACKS)) {
      host.replaceChildren();
      open((d) => (d.last.trackId = t.id));
      await document.fonts.ready;
      const map = q('.mn-setup__track .k-track__bed').getBoundingClientRect();
      const facts = q('.mn-setup__facts').getBoundingClientRect();
      expect(map.width, t.id).toBeGreaterThan(40);
      expect(facts.left - map.right, t.id).toBeGreaterThan(8);
      const last = document.createRange();
      last.selectNodeContents(q('.mn-setup__facts .k-cell:last-child .k-cell__v'));
      expect(last.getBoundingClientRect().right, t.id).toBeLessThanOrEqual(q('.mn-setup').getBoundingClientRect().right);
      lefts.push(facts.left);
    }
    for (const x of lefts) expect(x).toBeCloseTo(lefts[0]!, 0);
  });

  it('트랙이 여럿이면 이름 칸으로 고른다: 카드·총 거리·최고 랩이 바뀌고 저장된다(화면은 그대로)', () => {
    const { view, save, focus } = mount([CITY_CIRCUIT, COAST], (d) => (d.last.trackId = 'city'), bestOn('coast', 71234, 'mazda-rx7', 'day', 'clear'));
    const tiles = [...group('트랙').querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(tiles.map((t) => t.getAttribute('aria-label'))).toEqual(['네오 시티 서킷', '해안 순환로']);
    // 칸에는 짧은 이름(「서킷」을 뺀 것), 읽어 주는 이름은 정식 이름. 모양은 위 카드의 큰 지도가 보인다.
    expect(tiles.map((t) => t.textContent)).toEqual(['네오 시티', '해안 순환로']);
    expect(group('트랙').querySelector('svg')).toBeNull();
    expect(tiles[0]!.getAttribute('aria-checked')).toBe('true');
    expect(text('.mn-setup__best-v')).toBe('아직 없음');
    const head = q('.mn-head');
    const road = q('.k-track__road');

    // 출발에서 아래로 돌면 맨 위 줄(트랙)의 지금 값, 오른쪽으로 옮기면 바로 바뀐다.
    focus.move('down');
    expect(focus.current).toBe(tiles[0]);
    focus.move('right');
    expect(focus.current).toBe(tiles[1]);
    expect(save.data.last.trackId).toBe('coast');
    expect(q('.k-track__map').getAttribute('aria-label')).toBe('해안 순환로 지도');
    expect(all('.mn-setup__facts .k-cell__v')[0]!.textContent).toMatch(/^2\.\d km$/);
    expect(text('.mn-setup__best-v')).toBe('1:11.234');
    expect(text('.mn-setup__best-k')).toBe('최고 랩 · 낮 · 맑음');
    expect(text('.mn-setup__best-m')).toBe('RX-7 Spirit R');
    expect(q('.mn-setup__aside-v').textContent).toMatch(/^8\.\d km$/);
    // 지도는 새로 그리고(그려지는 연출이 다시 돈다) 나머지 화면은 그대로다.
    expect(q('.k-track__road')).not.toBe(road);
    expect(q('.mn-head')).toBe(head);
    expect(view.querySelectorAll('.k-plate.is-on')).toHaveLength(1);
  });

  it('트랙 칸을 옮기면 previewTrack으로 배경에 알린다(고른 차례대로, 마지막이 지금 값)', () => {
    const { focus, calls } = mount([CITY_CIRCUIT, COAST], (d) => (d.last.trackId = 'city'));
    // 화면을 열면 배경을 보여 주는 트랙에 맞춘다(기록 화면에서 다른 트랙을 골라 들어온 경우).
    expect(calls.tracks).toEqual(['city']);
    focus.move('down');
    focus.move('right');
    focus.move('left');
    focus.move('right');
    expect(calls.tracks).toEqual(['city', 'coast', 'city', 'coast']);
  });

  it('저장된 트랙으로 열면 배경도 그 트랙으로 맞춘다', () => {
    const { calls } = mount([CITY_CIRCUIT, COAST], (d) => (d.last.trackId = 'coast'));
    expect(calls.tracks).toEqual(['coast']);
  });

  it('저장된 트랙이 고를 수 없는 것이면 첫 트랙을 보여 준다', () => {
    mount([CITY_CIRCUIT, COAST], (d) => (d.last.trackId = 'proving'));
    expect(q('.k-track__map').getAttribute('aria-label')).toBe('네오 시티 서킷 지도');
  });

  it('트랙이 여섯이어도 고르는 줄이 단 밖으로 나가지 않는다', () => {
    const six = [CITY_CIRCUIT, ...['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...COAST, id }))];
    mount(six);
    const body = q('.mn-setup').getBoundingClientRect();
    const tiles = [...group('트랙').querySelectorAll<HTMLElement>('[role="radio"]')].map((t) => t.getBoundingClientRect());
    expect(tiles).toHaveLength(6);
    expect(tiles.at(-1)!.right).toBeLessThanOrEqual(body.right + 0.5);
    for (const t of tiles) expect(t.width).toBeGreaterThan(40);
  });

  const WINDOWS = [
    [1920, 1080],
    [1366, 768],
    [1366, 657],
    [1280, 720],
    [1280, 650],
    [1024, 768],
  ] as const;

  it.each(WINDOWS)('%i×%i: 서킷 이름이 제목과 카드 사이 한 줄에 모두 서고, 포커스 판이 받쳐도 글자가 칸에 꽉 끼지 않는다', async (w, h) => {
    await page.viewport(w, h);
    open();
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    const tiles = [...group('트랙').querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(tiles.map((t) => t.textContent)).toEqual(['크레센트 베이', '알프스 밸리', '레드 캐니언', '네오 시티']);
    const boxes = tiles.map((t) => t.getBoundingClientRect());
    tiles.forEach((t, i) => {
      const name = document.createRange();
      name.selectNodeContents(t);
      const r = name.getBoundingClientRect();
      expect(r.left - boxes[i]!.left, t.textContent!).toBeGreaterThanOrEqual(8);
      expect(boxes[i]!.right - r.right, t.textContent!).toBeGreaterThanOrEqual(8);
      expect(boxes[i]!.top, t.textContent!).toBeCloseTo(boxes[0]!.top, 1);
      if (i > 0) expect(boxes[i]!.left).toBeGreaterThanOrEqual(boxes[i - 1]!.right);
    });
    // 단의 폭을 다 쓴다(양 끝이 가는 줄과 맞는다).
    const rule = q('.mn-setup__rule').getBoundingClientRect();
    expect(boxes[0]!.left).toBeCloseTo(rule.left, 0);
    expect(boxes.at(-1)!.right).toBeCloseTo(rule.right, 0);
    expect(boxes[0]!.top).toBeGreaterThanOrEqual(q('.mn-head').getBoundingClientRect().bottom);
    expect(boxes[0]!.bottom).toBeLessThanOrEqual(q('.mn-setup__track').getBoundingClientRect().top);
  });

  it.each(WINDOWS)('%i×%i: ↑↓는 항목만 옮긴다 — 어느 서킷에서든 ↓는 서킷을 바꾸지 않고 시간대로, ↑는 그 서킷으로 돌아온다', async (w, h) => {
    await page.viewport(w, h);
    for (const t of selectableTracks(TRACKS)) {
      host.replaceChildren();
      const { save, calls } = open((d) => (d.last.trackId = t.id));
      await userEvent.click(option('트랙', t.name.ko));
      calls.tracks.length = 0;
      await press('{ArrowDown}');
      expect(focused(), t.id).toBe(option('시간대', '노을'));
      await press('{ArrowUp}');
      expect(focused(), t.id).toBe(option('트랙', t.name.ko));
      expect(save.data.last.trackId).toBe(t.id);
      expect(calls.tracks).toEqual([]);
    }
  });

  it('←→는 넷을 차례로 고르고 양 끝에서 멈춘다', async () => {
    const { save } = open();
    await userEvent.click(option('트랙', '크레센트 베이 서킷'));
    const seen: (string | undefined)[] = [];
    for (const key of ['{ArrowRight}', '{ArrowRight}', '{ArrowRight}', '{ArrowRight}', '{ArrowLeft}']) {
      await press(key);
      seen.push(save.data.last.trackId);
    }
    expect(seen).toEqual(['alpine', 'canyon', 'city', 'city', 'canyon']);
  });
});

describe('레이스 설정 — 시간대·날씨', () => {
  it('칸마다 아이콘이 있고 이름은 글자 그대로다', () => {
    open();
    const names = (label: string): (string | null)[] => [...group(label).querySelectorAll('[role="radio"]')].map((b) => b.textContent);
    expect(names('시간대')).toEqual(['낮', '노을', '밤']);
    expect(names('날씨')).toEqual(['맑음', '비', '안개', '눈']);
    const icons = [...group('시간대').querySelectorAll('svg'), ...group('날씨').querySelectorAll('svg')];
    expect(icons.map((i) => (i as SVGElement).dataset.icon)).toEqual(['day', 'sunset', 'night', 'clear', 'rain', 'fog', 'snow']);
    for (const i of icons) expect(i.getAttribute('aria-hidden')).toBe('true');
  });

  it('날씨를 옮기면 주행에 주는 영향이 한 줄로 바뀐다(접지력이 줄면 그 숫자만 주의색)', async () => {
    const { save, calls } = open((d) => {
      d.last.timeOfDay = 'day';
      d.last.weather = 'clear';
    });
    expect(text('.mn-setup__effect')).toBe('마른 노면 · 접지력 최대');
    expect(q('.mn-setup__effect-v').classList.contains('is-reduced')).toBe(false);
    await userEvent.click(option('날씨', '맑음'));
    await press('{ArrowRight}');
    expect(save.data.last.weather).toBe('rain');
    expect(calls.conditions).toEqual([['day', 'rain']]);
    expect(text('.mn-setup__effect')).toBe('젖은 노면 · 접지력 −18%');
    expect(text('.mn-setup__effect-v')).toBe('−18%');
    expect(q('.mn-setup__effect-v').classList.contains('is-reduced')).toBe(true);
    expect(q('.mn-setup__gripfill').style.getPropertyValue('--v')).toBe('0.82');
    await press('{ArrowRight}');
    expect(text('.mn-setup__effect')).toBe('가시거리 짧음 · 접지력 최대');
    await press('{ArrowRight}');
    expect(text('.mn-setup__effect')).toBe('눈 덮인 노면 · 접지력 −32%');
  });

  it('시간대를 옮기면 바로 배경에 알린다', async () => {
    const { save, calls } = open();
    await userEvent.click(option('시간대', '노을'));
    expect(calls.conditions).toEqual([]);
    await press('{ArrowRight}');
    expect(save.data.last.timeOfDay).toBe('night');
    expect(calls.conditions).toEqual([['night', 'clear']]);
  });
});

describe('레이스 설정 — 랩·상대', () => {
  it('숫자만 보이고(단위는 이름에만) 고른 값에서 총 거리·출전 대수가 나온다', async () => {
    const { save } = open((d) => (d.last.trackId = 'city'));
    expect(checked('랩 수')).toBe('3랩');
    expect(option('랩 수', '3랩').querySelector('.mn-setup__n')?.textContent).toBe('3');
    const asides = (): string[] => all('.mn-setup__aside').map((a) => a.textContent ?? '');
    expect(asides()).toEqual(['총9.9 km', '출전8대']);

    await userEvent.click(option('랩 수', '5랩'));
    expect(save.data.last.laps).toBe(5);
    expect(asides()[0]).toBe('총16.5 km');

    await userEvent.click(option('상대 차', '0대'));
    expect(save.data.last.opponents).toBe(0);
    expect(asides()[1]).toBe('연습 주행');
    await userEvent.click(option('상대 차', '3대'));
    expect(asides()[1]).toBe('출전4대');
  });
});

describe('레이스 설정 — 차 · 최고 랩', () => {
  it('고른 차의 옆모습 그림과 이름', async () => {
    open((d) => (d.last.carId = 'mazda-rx7'));
    await expect.poll(() => q('.mn-setup__thumb').dataset.shown).toBe('mazda-rx7');
    // 장식 그림이다: 이름은 옆의 글자가 읽어 준다
    expect(q('.mn-setup__thumb').getAttribute('aria-hidden')).toBe('true');
    expect(text('.mn-setup__brand')).toBe('Mazda');
    expect(text('.mn-setup__model')).toBe('RX-7 Spirit R');
  });

  it('타는 차에 고른 색으로 보인다. 색 이름은 화면에 쓰지 않고 읽어 주기만 한다', async () => {
    open((d) => {
      d.last.carId = 'mazda-rx7';
      d.paints = { 'mazda-rx7': PAINTS[1]!.color!, 'bmw-m4-csl': PAINTS[2]!.color! };
    });
    await expect.poll(() => q('.mn-setup__thumb').dataset.shown).toBe('mazda-rx7:b5121b');
    expect(['role', 'aria-label', 'aria-hidden'].map((a) => q('.mn-setup__thumb').getAttribute(a))).toEqual(['img', '레드', null]);
    expect(text('.mn-setup__who')).toBe('MazdaRX-7 Spirit R');
  });

  it('최고 랩이 없으면 빈 상태 문구', () => {
    open();
    expect(text('.mn-setup__best-k')).toBe('최고 랩');
    expect(text('.mn-setup__best-v')).toBe('아직 없음');
    expect(q('.mn-setup__best-v').classList.contains('is-empty')).toBe(true);
    expect(text('.mn-setup__best-m')).toBe('완주하면 여기에 남습니다');
  });

  it('최고 랩이 있으면 기록과 그때의 차·조건', () => {
    open((d) => (d.last.trackId = 'city'), bestOn('city', 83184, 'porsche-911-gt3-rs', 'night', 'rain'));
    expect(text('.mn-setup__best-k')).toBe('최고 랩 · 밤 · 비');
    expect(text('.mn-setup__best-v')).toBe('1:23.184');
    expect(text('.mn-setup__best-m')).toBe('911 GT3 RS');
  });
});

describe('레이스 설정 — 포커스 흐름', () => {
  it('↑↓는 항목, ←→는 값: 출발에서 위로 상대 → 랩 → 날씨 → 시간대 → 트랙, 한 번 더 올라가면 출발로 돈다', async () => {
    open();
    expect(focused()?.textContent).toBe('출발');
    // 트랙 칸은 짧은 이름이 적혀 있고 정식 이름은 이름표(aria-label)에 있다.
    const name = (): string => focused()?.getAttribute('aria-label') ?? focused()?.textContent ?? '';
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      await press('{ArrowUp}');
      seen.push(name());
    }
    // 트랙 칸의 지금 값 = 기본(1번) 트랙인 해안 코스.
    expect(seen).toEqual(['7대', '3랩', '맑음', '노을', '크레센트 베이 서킷', '출발']);
    // 아래로 돌면 맨 위 줄의 지금 값.
    await press('{ArrowDown}');
    expect(name()).toBe('크레센트 베이 서킷');
  });

  it('흰 판은 하나, 빨강(주 행동)은 출발 하나뿐', async () => {
    open();
    await press('{ArrowUp}');
    expect(all('.k-plate.is-on')).toHaveLength(1);
    expect(all('.is-focus')).toHaveLength(1);
    expect(all('.k-btn--go')).toHaveLength(1);
  });

  it('진입 연출은 문서 순서대로 한 번(값을 바꿔도 다시 돌지 않는다)', async () => {
    open();
    const order = all('.mn-screen .k-enter:not(.k-plate)').map((el) => el.style.getPropertyValue('--i'));
    expect(order.length).toBeGreaterThanOrEqual(9);
    expect(order).toEqual(order.map((_, i) => String(i)));
    const before = all('.mn-screen .k-enter:not(.k-plate)');
    await press('{ArrowUp}');
    await press('{ArrowLeft}');
    expect(all('.mn-screen .k-enter:not(.k-plate)')).toEqual(before);
  });
});

describe('레이스 설정 — Enter와 조작 안내 줄(쓰여 있는 대로 한다)', () => {
  const bar = (): string => text('.mn-bar');
  const holdEnter = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', repeat: true, bubbles: true, cancelable: true }));
  const VALUE_ROW = '↑↓항목←→값 바꾸기Enter출발 준비Esc뒤로';
  const BUTTON_ROW = '↑↓항목←→이동Enter선택Esc뒤로';

  it('버튼 줄(처음 포커스 = 출발): ←→ 이동 · Enter 선택', async () => {
    open();
    expect(bar()).toBe(BUTTON_ROW);
    await press('{ArrowRight}');
    expect(focused()?.textContent).toBe('차 바꾸기');
    expect(bar()).toBe(BUTTON_ROW);
  });

  it('값 줄: ←→ 값 바꾸기 · Enter 출발 준비 — Enter·Space가 출발 버튼으로 포커스를 옮긴다(출발하지도 값을 바꾸지도 않는다)', async () => {
    const { calls, menu, save } = open();
    const before = JSON.stringify(save.data.last);
    for (let i = 0; i < 3; i++) await press('{ArrowUp}');
    expect(focused()?.textContent).toBe('맑음');
    expect(bar()).toBe(VALUE_ROW);
    await press('{Enter}');
    expect(focused()?.textContent).toBe('출발');
    expect(document.activeElement).toBe(focused());
    expect(all('.k-plate.is-on')).toHaveLength(1);
    expect(bar()).toBe(BUTTON_ROW);
    await press('{ArrowUp}');
    expect(focused()?.textContent).toBe('7대');
    await press(' ');
    expect(focused()?.textContent).toBe('출발');
    expect(calls.start).toBe(0);
    expect(menu.visible).toBe(true);
    expect(JSON.stringify(save.data.last)).toBe(before);
    // 그다음 Enter가 출발이다.
    await press('{Enter}');
    expect(calls.start).toBe(1);
  });

  it('값 줄에서 Enter를 누르고 있어도(반복 입력) 포커스가 옮겨 가지 않고, 옮겨 간 뒤에도 출발하지 않는다', async () => {
    const { calls, menu } = open();
    await press('{ArrowUp}');
    holdEnter();
    expect(focused()?.textContent).toBe('7대');
    await press('{Enter}');
    expect(focused()?.textContent).toBe('출발');
    for (let i = 0; i < 5; i++) holdEnter();
    expect(calls.start).toBe(0);
    expect(menu.visible).toBe(true);
  });

  it('마우스로 올려 두기만 한 값: Enter 선택 — 그 값을 고르고, 고른 뒤에는 다시 출발 버튼으로', async () => {
    const { save } = open();
    await userEvent.hover(option('시간대', '밤'));
    expect(focused()).toBe(option('시간대', '밤'));
    expect(bar()).toBe('↑↓항목←→값 바꾸기Enter선택Esc뒤로');
    await press('{Enter}');
    expect(save.data.last.timeOfDay).toBe('night');
    expect(focused()).toBe(option('시간대', '밤'));
    expect(bar()).toBe(VALUE_ROW);
    await press('{Enter}');
    expect(focused()?.textContent).toBe('출발');
  });

  it('마우스로 값을 눌러 고르면 안내도 고른 값의 것으로 바뀐다', async () => {
    const { save } = open();
    await userEvent.click(option('날씨', '비'));
    expect(save.data.last.weather).toBe('rain');
    expect(bar()).toBe(VALUE_ROW);
  });

  it('트랙 줄(트랙이 여럿일 때)도 값 줄이다: Enter는 출발 버튼으로', () => {
    const { view, focus, calls, handle } = mount([CITY_CIRCUIT, PROVING_GROUND]);
    const go = [...view.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === '출발')!;
    const tile = view.querySelector<HTMLElement>('[role="radiogroup"][aria-label="트랙"] [aria-checked="true"]')!;
    focus.focus(tile);
    // 화면 모듈만 띄운 틀이라 키 분배(메뉴가 하는 일)를 직접 한다.
    const e = new KeyboardEvent('keydown', { code: 'Enter', cancelable: true });
    expect(handle.onKey?.(e)).toBe(true);
    expect(focus.current).toBe(go);
    expect(calls.start).toBe(0);
    // 버튼에서는 공통 처리(누르기)에 맡긴다.
    expect(handle.onKey?.(e)).toBe(false);
  });
});

describe('레이스 설정 — 배치(1280×720)', () => {
  const rect = (el: Element): DOMRect => el.getBoundingClientRect();

  it('본문은 화면 왼쪽 38% 안에 있고 조작 안내 줄과 겹치지 않는다', () => {
    open();
    // 진입 연출(떠오르는 이동)이 끝난 자리를 잰다.
    for (const a of document.getAnimations()) a.finish();
    const body = rect(q('.mn-setup'));
    expect(body.right).toBeLessThanOrEqual(1280 * 0.38 + 1);
    const lastRow = rect(q('.mn-setup__actions'));
    expect(lastRow.bottom).toBeLessThanOrEqual(rect(q('.mn-bar')).top - 8);
    expect(rect(group('트랙')).top).toBeGreaterThanOrEqual(rect(q('.mn-head')).bottom);
    // 덩어리들이 서로 겹치지 않는다(위에서 아래로).
    const blocks = [group('트랙'), q('.mn-setup__track'), q('.mn-setup__rows'), q('.mn-setup__foot')].map(rect);
    for (let i = 1; i < blocks.length; i++) expect(blocks[i - 1]!.bottom).toBeLessThan(blocks[i]!.top);
  });

  it('모든 줄의 칸이 세로로 맞고, 오른쪽 수치가 칸과 겹치지 않는다', () => {
    open();
    const lefts = (label: string): number[] => [...group(label).querySelectorAll('[role="radio"]')].map((b) => Math.round(rect(b).left));
    const weather = lefts('날씨');
    expect(lefts('시간대')).toEqual(weather.slice(0, 3));
    expect(lefts('랩 수')).toEqual(weather);
    expect(lefts('상대 차')).toEqual(weather);
    for (const label of ['랩 수', '상대 차']) {
      const aside = rect(group(label).parentElement!.querySelector('.mn-setup__aside')!);
      expect(aside.left).toBeGreaterThanOrEqual(rect(group(label)).right + 4);
      expect(aside.right).toBeLessThanOrEqual(rect(q('.mn-setup')).right + 0.5);
    }
  });

  it('총 거리가 가장 길어도(해안 10랩 35.1 km) 오른쪽 수치가 칸과 겹치지 않는다', () => {
    open((d) => (d.last.laps = 10));
    const aside = rect(group('랩 수').parentElement!.querySelector('.mn-setup__aside')!);
    expect(q('.mn-setup__aside-v').textContent).toMatch(/^35\.\d km$/);
    expect(aside.left).toBeGreaterThanOrEqual(rect(group('랩 수')).right + 4);
    expect(aside.right).toBeLessThanOrEqual(rect(q('.mn-setup')).right + 0.5);
  });

  it('최고 랩 칸은 차 이름이 길어도 버튼과 겹치지 않는다', () => {
    open((d) => (d.last.trackId = 'city'), bestOn('city', 83184, 'ford-mustang-gt500', 'sunset', 'fog'));
    const buttons = all('.mn-setup__actions .k-btn').map(rect);
    for (const part of ['.mn-setup__best-k', '.mn-setup__best-v', '.mn-setup__best-m']) {
      expect(rect(q(part)).left, part).toBeGreaterThanOrEqual(Math.max(...buttons.map((b) => b.right)) + 4);
      expect(rect(q(part)).right, part).toBeLessThanOrEqual(rect(q('.mn-setup')).right + 0.5);
    }
  });

  it('글자는 12px 이상', () => {
    open((d) => (d.paints = { [d.last.carId]: PAINTS[1]!.color! }));
    const texts = all('.mn-screen *').filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '') && !el.classList.contains('mn-setup__sr'));
    expect(texts.length).toBeGreaterThan(20);
    for (const el of texts) expect(parseFloat(getComputedStyle(el).fontSize), el.className).toBeGreaterThanOrEqual(12);
  });
});

// ── 기록 도전 설정(createSetup(tracks, 'challenge')) ─────────────────────────

const ghostEntry = (over: Partial<GhostEntry> = {}): GhostEntry => ({
  format: 1,
  sim: SIM_VERSION,
  trackId: 'coast',
  surface: 'dry',
  carId: 'porsche-911-gt3-rs',
  paint: -1,
  timeOfDay: 'day',
  weather: 'clear',
  assists: 0,
  lapMs: 92410,
  date: '2026-12-05T00:00:00.000Z',
  motion: STILL_MOTION,
  inputs: 'AAAA',
  marks: '',
  ...over,
});

/** 실제 메뉴로 띄운 기록 도전 설정. ghosts를 주지 않으면 빈 메모리 저장소(저장할 수 있는 상태). online을 주면 온라인 기록판이 있다. */
function openChallenge(
  prepare?: (d: SaveData) => void,
  ghosts: GhostStore = testGhosts(new MemStorage()),
  online?: MenuOnline,
): { menu: Menu; save: SaveStore; calls: Calls; ghosts: GhostStore } {
  const calls: Calls = { conditions: [], tracks: [], start: 0, startChallenge: 0, went: [] };
  const save = new SaveStore(null);
  save.update((d) => {
    d.last.carId = 'mazda-rx7';
    d.last.trackId = 'coast';
    d.last.timeOfDay = 'day';
    d.last.weather = 'clear';
  });
  prepare?.(save.data);
  const menu = new Menu(host, save, handlers(calls, { ghosts, race: testRace(new MemStorage()) }, online));
  menus.push(menu);
  menu.show('challenge');
  return { menu, save, calls, ghosts };
}

const rowLabels = (): string[] => all('.mn-setup__row .mn-setup__k').map((k) => k.textContent ?? '');

describe('기록 도전 설정 — 레이스 설정과 같은 부품, 랩·상대 없음', () => {
  it('제목 「기록 도전」, 서킷 이름 아래 줄은 시간대 · 날씨 · 목표(랩·상대 수 없음)', () => {
    openChallenge();
    expect(text('.mn-head')).toBe('기록 도전');
    expect(group('트랙')).not.toBeNull();
    expect(rowLabels()).toEqual(['시간대', '날씨', '목표']);
    expect(root().querySelector('[role="radiogroup"][aria-label="랩 수"]')).toBeNull();
    expect(root().querySelector('[role="radiogroup"][aria-label="상대 차"]')).toBeNull();
    // 트랙 카드·차·출발은 레이스 설정과 같다. 레이스 최고 랩 칸은 없다(기록 도전은 따로 센다).
    expect(q('.mn-setup__track .k-track__map').getAttribute('aria-label')).toBe('크레센트 베이 서킷 지도');
    expect(text('.mn-setup__model')).toBe('RX-7 Spirit R');
    expect(root().querySelector('.mn-setup__best')).toBeNull();
  });

  it('출발은 기록 도전으로(레이스 출발이 아니다), 메뉴는 숨는다', async () => {
    const { calls, menu } = openChallenge();
    const go = all('button').filter((b) => b.textContent === '출발');
    expect(go).toHaveLength(1);
    expect(focused()).toBe(go[0]!);
    await press('{Enter}');
    expect(calls.startChallenge).toBe(1);
    expect(calls.start).toBe(0);
    expect(menu.visible).toBe(false);
  });

  it('시간대 옆에는 설명 줄이 없다(고르는 데 필요 없는 글은 덜어 낸다)', () => {
    openChallenge();
    const row = group('시간대').parentElement!;
    expect(row.querySelector('.mn-setup__aside')).toBeNull();
  });

  it('날씨 옆: 접지력 줄 대신 어느 노면 기록에 도전하는지 한 문장 — 값을 옮기면 바로 바뀐다(안개도 한 줄)', async () => {
    const { save } = openChallenge();
    expect(root().querySelector('.mn-setup__effect')).toBeNull();
    const surface = (): string[] => all('.mn-setup__surface > span').map((e) => e.textContent ?? '');
    expect(surface()).toEqual(['마른 노면 기록에 도전합니다']);
    await userEvent.click(option('날씨', '맑음'));
    await press('{ArrowRight}');
    expect(save.data.last.weather).toBe('rain');
    expect(surface()).toEqual(['젖은 노면 기록에 도전합니다']);
    await press('{ArrowRight}');
    expect(surface()).toEqual(['안개 속에서도 마른 노면 기록에 도전합니다']);
    await press('{ArrowRight}');
    expect(surface()).toEqual(['눈 덮인 노면 기록에 도전합니다']);
  });

  it('↑↓는 항목: 출발에서 위로 날씨 → 시간대 → 트랙 → 출발(목표 줄은 읽기만 한다)', async () => {
    openChallenge();
    const name = (): string => focused()?.getAttribute('aria-label') ?? focused()?.textContent ?? '';
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      await press('{ArrowUp}');
      seen.push(name());
    }
    expect(seen).toEqual(['맑음', '낮', '크레센트 베이 서킷', '출발']);
    expect(root().querySelector('.mn-setup__goal .k-f')).toBeNull();
  });
});

describe('기록 도전 설정 — L 랭킹', () => {
  const bar = (): string => text('.mn-bar');
  /** 순위표를 묻기만 하는(답하지 않는) 온라인 기록판. 물은 것은 boards에. */
  function fakeOnline(boards: BoardQuery[]): MenuOnline {
    const never = <T,>(): Promise<T> => new Promise<T>(() => {});
    return {
      api: { nickname: never, signup: never, login: never, logout: never, deleteAccount: never, board: (q) => (boards.push(q), never()) },
      account: memberAccount(),
      loggedIn: () => {},
      accountDeleted: () => {},
      resultShown: () => false,
      onResult: () => () => {},
      challengeCourse: () => undefined,
      onUploaded: () => () => {},
      rival: { choose: () => {}, view: () => undefined, subscribe: () => () => {} },
    };
  }

  it('조작 안내 줄 「Esc 뒤로」 앞에 「L 랭킹」 — L을 누르면 지금 고른 트랙 × 날씨의 노면 랭킹 화면, Esc로 이 화면(출발에 포커스)', async () => {
    const boards: BoardQuery[] = [];
    openChallenge(undefined, undefined, fakeOnline(boards));
    expect(bar()).toBe('↑↓항목←→이동Enter선택L랭킹Esc뒤로');
    await press('l');
    expect(root().dataset.screen).toBe('leaderboard');
    expect(boards).toEqual([{ trackId: 'coast', surface: 'dry' }]);
    await press('{Escape}');
    expect(root().dataset.screen).toBe('challenge');
    expect(focused()?.textContent).toBe('출발');
  });

  it('값 줄로 옮겨도 L은 그대로, 날씨를 바꾸면 그 노면의 순위(비 = 젖은 노면)', async () => {
    const boards: BoardQuery[] = [];
    const { save } = openChallenge(undefined, undefined, fakeOnline(boards));
    await userEvent.click(option('날씨', '맑음'));
    await press('{ArrowRight}');
    expect(save.data.last.weather).toBe('rain');
    expect(bar()).toBe('↑↓항목←→값 바꾸기Enter출발 준비L랭킹Esc뒤로');
    await press('l');
    expect(boards).toEqual([{ trackId: 'coast', surface: 'wet' }]);
  });

  it('꾹 누른 L(반복 입력)로는 열지 않는다', () => {
    openChallenge(undefined, undefined, fakeOnline([]));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyL', repeat: true, bubbles: true, cancelable: true }));
    expect(root().dataset.screen).toBe('challenge');
  });

  it('온라인 기록판이 없으면 L이 없다(눌러도 아무 일 없음)', async () => {
    openChallenge();
    expect(bar()).not.toContain('랭킹');
    await press('l');
    expect(root().dataset.screen).toBe('challenge');
  });

  it('레이스 설정에는 L이 없다(랭킹은 기록 도전의 것)', async () => {
    const calls: Calls = { conditions: [], tracks: [], start: 0, startChallenge: 0, went: [] };
    const menu = new Menu(host, new SaveStore(null), handlers(calls, undefined, fakeOnline([])));
    menus.push(menu);
    menu.show('setup');
    expect(bar()).not.toContain('랭킹');
    await press('l');
    expect(root().dataset.screen).toBe('setup');
  });
});

describe('기록 도전 설정 — 목표 줄', () => {
  const goal = (): string => text('.mn-setup__goal-v');
  const notes = (): string[] => all('.mn-setup__goal-note').map((n) => n.textContent ?? '');

  it('기록이 없으면 첫 기록이 된다는 한 줄뿐(레이스 기록과 따로 센다는 설명 줄은 없다)', () => {
    openChallenge();
    expect(goal()).toBe('이번 주행이 첫 기록이 됩니다');
    expect(q('.mn-setup__goal-v').classList.contains('is-empty')).toBe(true);
    expect(notes()).toEqual([]);
    expect(root().querySelector('.mn-setup__about')).toBeNull();
    expect(root().querySelector('.mn-warn')).toBeNull();
  });

  it('기록이 있으면 목표 시각(숫자 글꼴·최고 기록 색) + 다른 차로 세운 기록이면 그 차', () => {
    const ghosts = testGhosts(new MemStorage());
    ghosts.submit(ghostEntry());
    openChallenge(undefined, ghosts);
    expect(text('.mn-setup__goal-k')).toBe('목표');
    expect(goal()).toBe('1:32.410');
    expect(getComputedStyle(q('.mn-setup__goal-v')).fontFamily).toContain('Barlow Semi Condensed');
    expect(notes()).toEqual(['Porsche 911 GT3 RS로 세운 기록']);
    // 맥락이 한 줄이면 목표 시각과 같은 기준선(글자 밑선이 1px 안).
    const base = (el: HTMLElement): number => {
      const probe = document.createElement('span');
      probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      el.append(probe);
      const y = probe.getBoundingClientRect().top;
      probe.remove();
      return y;
    };
    expect(Math.abs(base(q('.mn-setup__goal-v')) - base(q('.mn-setup__goal-note .mn-setup__goal-rest')))).toBeLessThan(1.5);
  });

  it('같은 차·같은 보조면 맥락 없음, 보조가 다르면 그 단계 이름, 물리 버전이 다르면 「업데이트 전 기록」', () => {
    const ghosts = testGhosts(new MemStorage());
    ghosts.submit(ghostEntry({ carId: 'mazda-rx7', assists: 2, sim: SIM_VERSION + 1 }));
    openChallenge(undefined, ghosts);
    expect(notes()).toEqual(['주행 보조 ‘끔’으로 세운 기록', '업데이트 전 기록']);
    expect(q('.mn-setup__goal-note.is-minor').textContent).toBe('업데이트 전 기록');
  });

  it('날씨·트랙을 바꾸면 그 칸의 목표로 바뀐다(안개는 맑은 날과 같은 칸)', async () => {
    const ghosts = testGhosts(new MemStorage());
    ghosts.submit(ghostEntry({ carId: 'mazda-rx7' }));
    openChallenge(undefined, ghosts);
    expect(goal()).toBe('1:32.410');
    await userEvent.click(option('날씨', '비'));
    expect(goal()).toBe('이번 주행이 첫 기록이 됩니다');
    await userEvent.click(option('날씨', '안개'));
    expect(goal()).toBe('1:32.410');
    await userEvent.click(option('트랙', '네오 시티 서킷'));
    expect(goal()).toBe('이번 주행이 첫 기록이 됩니다');
  });
});

describe('기록 도전 설정 — 상대 목표 줄(1-c 설계 2-2·2-3: 그리기 · 바뀔 때 다시 그리기 · 지우는 때)', () => {
  const goal = (): string => text('.mn-setup__goal-v');
  const notes = (): string[] => all('.mn-setup__goal-note').map((n) => n.textContent ?? '');
  const warns = (): string[] => all('.mn-setup__goal .mn-setup__goal-note.is-warn').map((n) => n.textContent ?? '');
  const color = (sel: string): string => getComputedStyle(q(sel)).color;
  const PAPER = 'rgb(244, 245, 241)';
  const BEST = 'rgb(180, 92, 255)';
  const CAUTION = 'rgb(255, 210, 63)';
  const CHOICE = { trackId: 'coast', surface: 'dry' as const, nickname: '달리는거북이', lapMs: 72_420.4 };
  /** 지금 고른 상대가 view인 온라인 기록판(그 밖은 쓰지 않는다). rival을 주면 그것이 게임의 상대(고르기 · 알림 — testRival). */
  function withRival(view: RivalView | undefined, rival: MenuOnline['rival'] = { choose: () => {}, view: () => view, subscribe: () => () => {} }): MenuOnline {
    const never = <T,>(): Promise<T> => new Promise<T>(() => {});
    return {
      api: { nickname: never, signup: never, login: never, logout: never, deleteAccount: never, board: never },
      account: memberAccount(),
      loggedIn: () => {},
      accountDeleted: () => {},
      resultShown: () => false,
      onResult: () => () => {},
      challengeCourse: () => undefined,
      onUploaded: () => () => {},
      rival,
    };
  }
  /** 내 최고 기록(1:32.410 — 이 칸)이 있는 사본. */
  const mine = (): GhostStore => {
    const ghosts = testGhosts(new MemStorage());
    ghosts.submit(ghostEntry());
    return ghosts;
  };

  it('받는 중: 목표 시각 자리에 빈 막대(내 최고 기록이 있어도 그것을 쓰지 않는다 — 막대는 헤어라인만큼 밝아 구멍처럼 보이지 않는다) + 맥락은 닉네임', () => {
    openChallenge(undefined, mine(), withRival({ choice: CHOICE, state: 'loading' }));
    expect(q('.mn-setup__goal-v').querySelector('.k-skel')).not.toBeNull();
    // 막대 바탕의 가장 옅은 곳이 헤어라인(.14) — 킷 기본(.06)은 왼쪽 단 가림막 위에서 바탕과 같아 보였다(UI/UX 검토)
    expect(getComputedStyle(q('.mn-setup__goal-v .k-skel')).backgroundImage).toContain('rgba(244, 245, 241, 0.14)');
    expect(q('.mn-setup__goal-body').getAttribute('aria-busy')).toBe('true');
    expect(notes()).toEqual(['달리는거북이']);
    expect(warns()).toEqual([]);
  });

  it('준비: 받은 기록의 시각(숫자 글꼴 · 흰색 — 보라는 내 최고 기록 전용) + 맥락 한 줄 「닉네임 · 차의 짧은 이름」(닉네임만 흰 글자 600 · 14u, 차는 흐리게)', () => {
    openChallenge(undefined, mine(), withRival({ choice: CHOICE, state: 'ready', lapMs: 72_420.4, carId: 'ferrari-812-competizione' }));
    expect(text('.mn-setup__goal-k')).toBe('목표');
    expect(goal()).toBe('1:12.420');
    expect(q('.mn-setup__goal-v').classList.contains('k-num')).toBe(true);
    expect(color('.mn-setup__goal-v')).toBe(PAPER);
    expect(q('.mn-setup__goal-body').hasAttribute('aria-busy')).toBe(false);
    expect(notes()).toEqual(['달리는거북이 · Ferrari 812']);
    const who = getComputedStyle(q('.mn-setup__goal-who'));
    expect([q('.mn-setup__goal-who').textContent, who.color, who.fontWeight]).toEqual(['달리는거북이', PAPER, '600']);
    expect(parseFloat(who.fontSize)).toBeCloseTo(Math.max(13, 14 * 0.75), 0);
    const car = q('.mn-setup__goal-note .mn-setup__goal-rest');
    expect(car.textContent).toBe(' · Ferrari 812');
    expect(parseFloat(getComputedStyle(car).fontSize)).toBeLessThan(parseFloat(who.fontSize));
    expect(getComputedStyle(car).color).not.toBe(PAPER);
    expect(warns()).toEqual([]);
  });

  it('못 받음: 내 최고 기록이 목표(보라) + 맥락 줄 자리에 주의 글자 한 줄 「상대 기록을 불러오지 못해 내 최고 기록과 겨룹니다」(내 기록의 맥락은 뺀다 — 줄이 늘지 않게) — 내 기록도 없으면 「상대 기록을 불러오지 못했습니다」', () => {
    const failed: RivalView = { choice: CHOICE, state: 'failed' };
    openChallenge(undefined, mine(), withRival(failed));
    expect(goal()).toBe('1:32.410');
    expect(color('.mn-setup__goal-v')).toBe(BEST);
    expect(notes()).toEqual(['상대 기록을 불러오지 못해 내 최고 기록과 겨룹니다']);
    expect(warns()).toEqual(['상대 기록을 불러오지 못해 내 최고 기록과 겨룹니다']);
    expect(color('.mn-setup__goal-note.is-warn')).toBe(CAUTION);
    expect(root().querySelector('.mn-setup__goal p.mn-warn')).toBeNull();
    // 목표 시각 옆(맥락 칸)에 선다
    const v = q('.mn-setup__goal-v').getBoundingClientRect();
    const w = q('.mn-setup__goal-note.is-warn').getBoundingClientRect();
    expect(w.left).toBeGreaterThan(v.right);
    for (const m of menus) m.hide();
    host.replaceChildren();
    openChallenge(undefined, undefined, withRival(failed));
    expect(goal()).toBe('이번 주행이 첫 기록이 됩니다');
    expect(warns()).toEqual(['상대 기록을 불러오지 못했습니다']);
  });

  for (const [w, h] of [
    [1920, 1080],
    [1280, 720],
    [1024, 768],
  ] as const) {
    it(`${w}×${h}: 상대 판 동안 목표 줄 높이가 늘 같다(받는 중 → 준비 · 못 받음 — 위 줄들이 튀지 않는다, 긴 닉네임도) · 받는 중 빈 막대는 시각 글자 폭이라 준비돼도 닉네임이 옆으로 튀지 않는다`, async () => {
      await page.viewport(w, h);
      try {
        const heights: Record<string, number> = {};
        /** 맥락 줄(닉네임)의 왼쪽 끝. */
        const lefts: Record<string, number> = {};
        const views: [string, RivalView, GhostStore | undefined][] = [
          ['loading', { choice: CHOICE, state: 'loading' }, mine()],
          ['ready', { choice: CHOICE, state: 'ready', lapMs: 72_420.4, carId: 'ferrari-812-competizione' }, mine()],
          ['long', { choice: { ...CHOICE, nickname: '오늘도한계를넘는드라이버' }, state: 'ready', lapMs: 72_420.4, carId: 'mercedes-amg-gt-black-series' }, mine()],
          ['failed', { choice: CHOICE, state: 'failed' }, mine()],
          ['failed-first', { choice: CHOICE, state: 'failed' }, undefined],
        ];
        for (const [name, view, ghosts] of views) {
          for (const m of menus) m.hide();
          host.replaceChildren();
          openChallenge(undefined, ghosts, withRival(view));
          for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().iterations !== Infinity) a.finish();
          heights[name] = Math.round(q('.mn-setup__goal').getBoundingClientRect().height);
          lefts[name] = q('.mn-setup__goal-note').getBoundingClientRect().left;
          // 글이 단 밖으로 넘치지 않는다
          const body = q('.mn-setup__goal-body').getBoundingClientRect();
          for (const n of all('.mn-setup__goal-note')) expect(n.getBoundingClientRect().right, name).toBeLessThanOrEqual(body.right + 1);
        }
        const ready = heights.ready!;
        expect(heights).toEqual({ loading: ready, ready, long: ready, failed: ready, 'failed-first': ready });
        expect(Math.abs(lefts.loading! - lefts.ready!), `받는 중 ${lefts.loading} · 준비 ${lefts.ready}`).toBeLessThanOrEqual(1);
      } finally {
        await page.viewport(1280, 720);
      }
    });
  }

  it('다른 코스(노면)를 고른 상대는 이 설정의 목표가 아니다(내 최고 기록) — 날씨를 그 노면으로 바꿔도 사람이 코스를 바꾼 것이라 지운다', async () => {
    const live = testRival({ choice: { ...CHOICE, surface: 'wet' }, state: 'ready', lapMs: 79_001, carId: 'mclaren-720s' });
    openChallenge(undefined, mine(), withRival(undefined, live.rival));
    expect(goal()).toBe('1:32.410');
    await userEvent.click(option('날씨', '비'));
    expect(live.chosen).toEqual([undefined]);
    expect(goal()).toBe('이번 주행이 첫 기록이 됩니다');
  });

  it('상대가 없으면 지금과 같다(내 최고 기록 — 보라 · 경고 없음)', () => {
    openChallenge(undefined, mine(), withRival(undefined));
    expect(goal()).toBe('1:32.410');
    expect(color('.mn-setup__goal-v')).toBe(BEST);
    expect(warns()).toEqual([]);
  });

  const READY: RivalView = { choice: CHOICE, state: 'ready', lapMs: 72_420.4, carId: 'ferrari-812-competizione' };
  /** 게임의 상대(testRival — 고르기 · 알림)가 있는 기록 도전 설정. 내 최고 기록은 1:32.410(이 칸). */
  const openLive = (view?: RivalView): { live: TestRival; save: SaveStore } => {
    const live = testRival(view);
    const { save } = openChallenge(undefined, mine(), withRival(undefined, live.rival));
    return { live, save };
  };

  it('상대 상태가 바뀌면(subscribe) 목표 줄만 다시 그린다: 받는 중 → 준비 → 못 받음 — 포커스는 그 자리 그대로', async () => {
    const { live } = openLive({ choice: CHOICE, state: 'loading' });
    expect(q('.mn-setup__goal-v').querySelector('.k-skel')).not.toBeNull();
    await press('{ArrowUp}');
    const at = focused();
    expect(at?.textContent).toBe('맑음');
    live.set(READY);
    expect(goal()).toBe('1:12.420');
    expect(notes()).toEqual(['달리는거북이 · Ferrari 812']);
    expect(q('.mn-setup__goal-body').hasAttribute('aria-busy')).toBe(false);
    expect(focused()).toBe(at);
    live.set({ choice: CHOICE, state: 'failed' });
    expect(goal()).toBe('1:32.410');
    expect(warns()).toEqual(['상대 기록을 불러오지 못해 내 최고 기록과 겨룹니다']);
    expect(focused()).toBe(at);
    // 지우면(랭킹에서 내 줄 · 계정이 바뀜) 내 최고 기록 그대로
    live.set(undefined);
    expect(goal()).toBe('1:32.410');
    expect(warns()).toEqual([]);
    expect(q('.mn-setup__goal-body').classList.contains('is-rival')).toBe(false);
  });

  it('화면이 닫히면 그만 듣는다(차고에 갔다 오면 다시 하나만)', async () => {
    const { live } = openLive(READY);
    expect(live.listening).toBe(1);
    const menu = menus.at(-1)!;
    menu.go('garage');
    expect(live.listening).toBe(0);
    await press('{Escape}');
    expect(root().dataset.screen).toBe('challenge');
    expect(live.listening).toBe(1);
    menu.hide();
    expect(live.listening).toBe(0);
  });

  it('사람이 트랙을 바꾸면 상대를 지운다 — 그 트랙으로 돌아와도 내 최고 기록과 겨룬다', async () => {
    const { live } = openLive(READY);
    expect(goal()).toBe('1:12.420');
    await userEvent.click(option('트랙', '네오 시티 서킷'));
    expect(live.chosen).toEqual([undefined]);
    expect(live.rival.view()).toBeUndefined();
    await userEvent.click(option('트랙', '크레센트 베이 서킷'));
    expect(goal()).toBe('1:32.410');
    expect(q('.mn-setup__goal-body').classList.contains('is-rival')).toBe(false);
  });

  it('사람이 날씨를 바꿔 노면이 바뀔 때만 지운다: 맑음 ↔ 안개(같은 마른 노면)는 남고, 비(젖은 노면)로 바꾸면 지운다 — 돌아와도 내 최고 기록', async () => {
    const { live, save } = openLive(READY);
    await userEvent.click(option('날씨', '안개'));
    await userEvent.click(option('날씨', '맑음'));
    expect(live.chosen).toEqual([]);
    expect(goal()).toBe('1:12.420');
    await userEvent.click(option('날씨', '비'));
    expect(save.data.last.weather).toBe('rain');
    expect(live.chosen).toEqual([undefined]);
    await userEvent.click(option('날씨', '맑음'));
    expect(goal()).toBe('1:32.410');
  });

  it('시간대를 바꿔도 남는다(기록과 상관없다)', async () => {
    const { live } = openLive(READY);
    await userEvent.click(option('시간대', '밤'));
    expect(live.chosen).toEqual([]);
    expect(goal()).toBe('1:12.420');
  });
});

describe('기록 도전 설정 — 저장 경고', () => {
  it('저장할 수 없는 브라우저면 기록 화면과 같은 경고', () => {
    openChallenge(undefined, testGhosts(null));
    expect(text('.mn-warn')).toBe('이 브라우저에서는 기록을 저장할 수 없어 창을 닫으면 사라집니다');
  });

  it('로그인 전이면(계정 사본 없음) 경고 없이 첫 기록', () => {
    const calls: Calls = { conditions: [], tracks: [], start: 0, startChallenge: 0, went: [] };
    const menu = new Menu(host, new SaveStore(null), handlers(calls));
    menus.push(menu);
    menu.show('challenge');
    expect(root().querySelector('.mn-warn')).toBeNull();
    expect(text('.mn-setup__goal-v')).toBe('이번 주행이 첫 기록이 됩니다');
  });

  it('깨진 기록을 버렸으면 한 번만 알린다(보인 뒤 다시 열면 없다)', () => {
    const ghosts = testGhosts(new MemStorage());
    ghosts.dropped = true;
    const first = openChallenge(undefined, ghosts);
    expect(all('.mn-warn').map((w) => w.textContent)).toEqual(['저장된 기록을 읽지 못해 지웠습니다']);
    expect(ghosts.dropped).toBe(false);
    first.menu.show('challenge');
    expect(root().querySelector('.mn-warn')).toBeNull();
  });
});

describe('기록 도전 설정 — 차 바꾸기', () => {
  it('기록 화면에서 연 설정이면, 차를 다 고르고 와도 Esc는 기록 화면으로', async () => {
    const { menu } = openChallenge();
    menu.show('records');
    menu.go('challenge');
    menu.go('garage');
    await press('{Enter}{Enter}');
    expect([root().dataset.screen, focused()?.textContent]).toEqual(['challenge', '출발']);
    await press('{Escape}');
    expect(root().dataset.screen).toBe('records');
  });

  it('갔다 Esc로 돌아오면 이 화면(차 바꾸기에 포커스), 색까지 고르고 와도 이 화면(출발에 포커스)', async () => {
    openChallenge();
    await press('{ArrowRight}');
    expect(focused()?.textContent).toBe('차 바꾸기');
    await press('{Enter}');
    expect(root().dataset.screen).toBe('garage');
    await press('{Escape}');
    expect(root().dataset.screen).toBe('challenge');
    expect(focused()?.textContent).toBe('차 바꾸기');
    await press('{Enter}');
    await press('{Enter}');
    await press('{Enter}');
    expect(root().dataset.screen).toBe('challenge');
    expect(text('.mn-head')).toBe('기록 도전');
    expect(focused()?.textContent).toBe('출발');
  });
});

describe('기록 도전 설정 — 배치(긴 경우: 안개 + 차·보조 한 줄 + 업데이트 전, 가장 긴 차 이름)', () => {
  const rect = (el: Element): DOMRect => el.getBoundingClientRect();

  /** 안개 + 다른 차(가장 긴 이름)·다른 보조(한 줄)·업데이트 전 기록. warn이면 저장 경고 둘까지(저장 못 함 + 깨진 기록 비움). */
  function openLong(warn: boolean): void {
    const ghosts = testGhosts(warn ? null : new MemStorage());
    ghosts.submit(ghostEntry({ carId: 'mercedes-amg-gt-black-series', assists: 1, sim: SIM_VERSION + 1, weather: 'fog' }));
    if (warn) ghosts.dropped = true;
    openChallenge((d) => {
      d.last.weather = 'fog';
      d.settings.assists = 2;
    }, ghosts);
    for (const a of document.getAnimations()) a.finish();
    expect(all('.mn-setup__goal-note').map((n) => n.textContent)).toEqual(['Mercedes-AMG GT Black Series · 주행 보조 ‘드리프트만’으로 세운 기록', '업데이트 전 기록']);
    expect(all('.mn-warn')).toHaveLength(warn ? 2 : 0);
  }

  /** 단 안에 들어가고 덩어리가 겹치지 않으며 출발 줄이 조작 안내 줄 위에 선다. */
  function fits(w: number): void {
    const body = rect(q('.mn-setup'));
    expect(body.right).toBeLessThanOrEqual(w * 0.38 + 1);
    const blocks = [q('.mn-setup__track'), q('.mn-setup__rows'), q('.mn-setup__foot')].map(rect);
    expect(blocks[0]!.top).toBeGreaterThanOrEqual(rect(q('.mn-head')).bottom);
    expect(blocks[0]!.bottom).toBeLessThan(blocks[1]!.top);
    expect(blocks[1]!.bottom).toBeLessThan(blocks[2]!.top);
    expect(rect(q('.mn-setup__actions')).bottom).toBeLessThanOrEqual(rect(q('.mn-bar')).top - 8);
    // 글자는 단 오른쪽 끝을 넘지 않는다(긴 차 이름도 줄 안에서 접힌다).
    for (const el of [...all('.mn-setup__goal *'), ...all('.mn-setup__surface > span'), ...all('.mn-setup__aside')]) {
      expect(rect(el).right, el.className).toBeLessThanOrEqual(body.right + 0.5);
    }
    // 목표 시각과 맥락은 겹치지 않는다(맥락은 숫자 오른쪽).
    expect(rect(q('.mn-setup__goal-notes')).left).toBeGreaterThanOrEqual(rect(q('.mn-setup__goal-v')).right + 4);
    for (const el of all('.mn-setup__goal *, .mn-setup__surface > span, .mn-setup__aside, .mn-warn')) {
      expect(parseFloat(getComputedStyle(el).fontSize), el.className).toBeGreaterThanOrEqual(12);
    }
  }

  it.each([
    [1280, 650],
    [1366, 657],
    [1280, 720],
    [1920, 1080],
  ] as const)('%i×%i: 노트북 창에서도 출발 줄이 조작 안내 줄 위에 선다', async (w, h) => {
    await page.viewport(w, h);
    openLong(false);
    fits(w);
  });

  it.each([
    [1280, 650],
    [1366, 657],
    [1280, 720],
    [1920, 1080],
  ] as const)('%i×%i: 저장 경고 둘까지 붙어도 같다(경고가 출발 줄·조작 안내 줄과 겹치지 않는다)', async (w, h) => {
    await page.viewport(w, h);
    openLong(true);
    fits(w);
    const overlap = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const others = [q('.mn-setup__actions'), q('.mn-setup__car'), q('.mn-bar')].map(rect);
    for (const warn of all('.mn-warn')) {
      for (const o of others) expect(overlap(rect(warn), o), warn.textContent ?? '').toBe(false);
    }
  });
});

describe('기록 도전 설정 — 차·보조가 둘 다 다르면 두 줄(「차 이름 ·」 / 「주행 보조 …로 세운 기록」)', () => {
  const rect = (el: Element): DOMRect => el.getBoundingClientRect();
  const overlap = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const LONG_CAR = 'Mercedes-AMG GT Black Series';

  /** 가장 긴 차 이름 + 다른 보조. long이면 안개 줄 + 업데이트 전 기록 + 저장 경고 둘까지. */
  function openCarAssist(long: boolean): void {
    const ghosts = testGhosts(long ? null : new MemStorage());
    ghosts.submit(ghostEntry({ carId: 'mercedes-amg-gt-black-series', assists: 1, sim: long ? SIM_VERSION + 1 : SIM_VERSION, weather: long ? 'fog' : 'clear' }));
    if (long) ghosts.dropped = true;
    openChallenge((d) => {
      d.settings.assists = 2;
      if (long) d.last.weather = 'fog';
    }, ghosts);
    for (const a of document.getAnimations()) a.finish();
  }

  const note = (): HTMLElement => all('.mn-setup__goal-note')[0]!;
  const line1 = (): HTMLElement => note().querySelector<HTMLElement>('.mn-setup__goal-line')!;
  const line2 = (): HTMLElement => note().querySelector<HTMLElement>('.mn-setup__goal-rest')!;
  const car = (): HTMLElement => note().querySelector<HTMLElement>('.mn-setup__goal-car')!;

  /** 두 줄이다: 첫 줄은 차 이름 + 「·」, 둘째 줄은 그 아래 같은 왼쪽 끝에서 「주행 보조」로 시작한다. */
  function twoLines(): void {
    expect(line1().textContent).toBe(`${LONG_CAR} ·`);
    expect(line2().textContent).toBe('주행 보조 ‘드리프트만’으로 세운 기록');
    expect(line2().textContent!.trimStart().startsWith('·')).toBe(false);
    expect(rect(line2()).top).toBeGreaterThanOrEqual(rect(line1()).bottom - 1);
    expect(Math.abs(rect(line2()).left - rect(line1()).left)).toBeLessThan(0.5);
    // 읽어 주는 글·마우스를 올리면 보이는 글은 온전한 한 문장.
    expect(note().textContent).toBe(`${LONG_CAR} · 주행 보조 ‘드리프트만’으로 세운 기록`);
    expect(note().title).toBe(`${LONG_CAR} · 주행 보조 ‘드리프트만’으로 세운 기록`);
  }

  /** 맥락 글자가 출발 버튼·차 줄·조작 안내 줄과 겹치지 않는다(저장 경고까지). */
  function clearOfFoot(): void {
    const others = [q('.mn-setup__actions'), q('.mn-setup__car'), q('.mn-bar')].map(rect);
    for (const el of [...all('.mn-setup__goal-note'), ...all('.mn-warn')]) {
      for (const o of others) expect(overlap(rect(el), o), el.textContent ?? '').toBe(false);
    }
    expect(rect(q('.mn-setup__actions')).bottom).toBeLessThanOrEqual(rect(q('.mn-bar')).top - 8);
  }

  it.each([
    [1280, 650],
    [1366, 657],
    [1280, 720],
    [1920, 1080],
  ] as const)('%i×%i: 두 줄로 놓이고 출발·차 줄·조작 안내 줄과 겹치지 않는다', async (w, h) => {
    await page.viewport(w, h);
    openCarAssist(false);
    twoLines();
    clearOfFoot();
    // 맥락이 두 줄이면 목표 시각과 가운데로 맞춘다(한 줄일 때만 기준선 — is-single).
    expect(q('.mn-setup__goal-body').classList.contains('is-single')).toBe(false);
    const mid = (r: DOMRect): number => (r.top + r.bottom) / 2;
    expect(Math.abs(mid(rect(q('.mn-setup__goal-notes'))) - mid(rect(q('.mn-setup__goal-v'))))).toBeLessThan(1.5);
  });

  it.each([
    [1280, 720],
    [1920, 1080],
  ] as const)('%i×%i: 차 이름이 줄지 않고 다 보인다', async (w, h) => {
    await page.viewport(w, h);
    openCarAssist(false);
    expect(car().scrollWidth).toBeLessThanOrEqual(car().clientWidth);
    expect(rect(line1()).right).toBeLessThanOrEqual(rect(q('.mn-setup')).right + 0.5);
  });

  it.each([
    [1280, 650],
    [1366, 657],
    [1280, 720],
    [1920, 1080],
  ] as const)('%i×%i: 안개 줄·업데이트 전 기록·저장 경고 둘까지 붙어도 겹치지 않는다', async (w, h) => {
    await page.viewport(w, h);
    openCarAssist(true);
    expect(all('.mn-warn')).toHaveLength(2);
    expect(all('.mn-setup__goal-note').map((n) => n.textContent)).toEqual([`${LONG_CAR} · 주행 보조 ‘드리프트만’으로 세운 기록`, '업데이트 전 기록']);
    twoLines();
    clearOfFoot();
    if (w >= 1280 && h >= 720) expect(car().scrollWidth).toBeLessThanOrEqual(car().clientWidth);
  });

  it('차만 다르면 한 줄 그대로(나눔표 없음) — 좁은 창에서는 차 이름만 줄인다', async () => {
    await page.viewport(1280, 650);
    const ghosts = testGhosts(new MemStorage());
    ghosts.submit(ghostEntry({ carId: 'mercedes-amg-gt-black-series' }));
    openChallenge(undefined, ghosts);
    for (const a of document.getAnimations()) a.finish();
    expect(note().querySelector('.mn-setup__goal-line')).toBeNull();
    expect(note().textContent).toBe(`${LONG_CAR}로 세운 기록`);
    const lineHeight = parseFloat(getComputedStyle(note()).lineHeight);
    expect(rect(note()).height).toBeLessThan(lineHeight * 1.5);
    expect(q('.mn-setup__goal-body').classList.contains('is-single')).toBe(true);
  });
});

describe('레이스 설정 — 낮은 창(높이 810px 미만)', () => {
  it.each([
    [1280, 650],
    [1366, 657],
  ] as const)('%i×%i: 출발 줄이 조작 안내 줄을 덮지 않는다', async (w, h) => {
    await page.viewport(w, h);
    open();
    for (const a of document.getAnimations()) a.finish();
    const r = (sel: string): DOMRect => q(sel).getBoundingClientRect();
    expect(r('.mn-setup__actions').bottom).toBeLessThanOrEqual(r('.mn-bar').top - 8);
    expect(r('.mn-setup__track').top).toBeGreaterThanOrEqual(r('.mn-head').bottom);
    expect(r('.mn-setup__rows').bottom).toBeLessThan(r('.mn-setup__foot').top);
  });
});

describe('레이스 설정 — 좁지만 높은 창(높이 810px 이상)은 줄이지 않는다', () => {
  // 낮은 창에서 줄이는 최솟값(칸 30 · 타일 42 · 지도 88px)은 높이 810px 미만(--squeeze)에서만. 폭이 좁아도 높이가 넉넉하면 원래 최솟값.
  it.each([
    [1024, 900],
    [960, 1000],
  ] as const)('%i×%i: 랩 수 칸 34px · 시간대 타일 52px · 지도 104px 이상', async (w, h) => {
    await page.viewport(w, h);
    open();
    for (const a of document.getAnimations()) a.finish();
    const height = (el: Element): number => el.getBoundingClientRect().height;
    expect(height(q('.mn-setup__nums .k-seg__opt'))).toBeGreaterThanOrEqual(34);
    expect(height(q('.mn-setup__cond .k-seg__opt'))).toBeGreaterThanOrEqual(52);
    expect(height(q('.mn-setup__track .k-track__map'))).toBeGreaterThanOrEqual(104);
  });
});

describe('setupIcons', () => {
  it('시간대·날씨 일곱 가지 모두 선 그림이 있다', () => {
    const names: IconName[] = ['day', 'sunset', 'night', 'clear', 'rain', 'fog', 'snow'];
    for (const name of names) {
      const el = icon(name);
      expect(el.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(el.querySelectorAll('path, circle').length).toBeGreaterThan(0);
      expect(el.dataset.icon).toBe(name);
    }
  });
});
