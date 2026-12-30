import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { GUEST_RACE_NOTE } from '../copy';
import type { Prompt } from '../kit/promptBar';
import { mount, type Mounted } from '../menu/screens/screenTestKit';
import '../styles/fonts';
import '../styles/global.css';
import { Hud } from './Hud';
import type { ResultRow } from './Results';

/**
 * 결과 판 맨 아래의 단추들(메뉴의 결과 화면이 정한다 — MenuHandlers.resultActions): 레이스 결과표는 한 줄, 폭이 좁은 기록 도전 결과 판은 세로로.
 * 메뉴가 HUD를 덮고 있어도 눌려야 한다.
 */
const ACTIONS = (key: string, action = vi.fn()): Prompt[] => [
  { keys: [key], label: '다시 시작', action },
  { keys: ['M'], label: '트랙·차 바꾸기', action },
  { keys: ['Esc'], label: '메뉴로', action },
];
const ROWS: ResultRow[] = Array.from({ length: 8 }, (_, i) => ({
  position: i + 1,
  name: 'Mercedes-AMG GT Black Series',
  driver: 'K. Carter',
  color: '#17a398',
  timeMs: 59_662 + i * 700,
  bestLapMs: 59_000 + i * 90,
  isPlayer: i === 4,
}));
const CHALLENGE = { title: '첫 기록', rows: [{ k: '이번', v: '0:55.546' }], note: '다음 판부터는 방금 달린 그대로\n함께 달리는 차와 겨룹니다', kind: 'first' as const };

const initial = { width: innerWidth, height: innerHeight };
let host: HTMLDivElement;
let hud: Hud;
beforeEach(() => {
  host = document.createElement('div');
  host.id = 'ui-root';
  document.body.append(host);
  hud = new Hud(host);
});
afterEach(() => host.remove());
afterAll(() => page.viewport(initial.width, initial.height));

const $ = (sel: string): HTMLElement => host.querySelector<HTMLElement>(sel)!;
const buttons = (panel: string): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>(`${panel} button`)];
const finish = (): void => {
  for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
};
const showRace = (note?: string): void => hud.showResults(ROWS, undefined, { position: 5, total: 8, subtitle: '크레센트 베이 서킷 · 1랩 · 노을 · 맑음', note });

describe('결과 판의 단추', () => {
  it('떠 있는 결과표의 맨 아래에 키캡과 이름으로 놓이고, 누르면 그 일을 한 번 한다', async () => {
    const act = vi.fn();
    showRace(GUEST_RACE_NOTE);
    hud.setResultActions(ACTIONS('⌫ delete', act));
    expect(buttons('.hud-results').map((b) => b.textContent)).toEqual(['⌫ delete다시 시작', 'M트랙·차 바꾸기', 'Esc메뉴로']);
    expect(buttons('.hud-results')[0]!.querySelector('kbd')!.textContent).toBe('⌫ delete');
    finish();
    expect($('.hud-results__note').getBoundingClientRect().bottom).toBeLessThanOrEqual(buttons('.hud-results')[0]!.getBoundingClientRect().top);
    await userEvent.click(buttons('.hud-results')[1]!);
    expect(act).toHaveBeenCalledTimes(1);
  });

  it('마우스를 올려도 흰 판이 되지 않는다: 흰 판은 방향키 포커스의 것이고, 이 단추에는 Enter가 듣지 않는다', async () => {
    showRace();
    hud.setResultActions(ACTIONS('⌫ delete'));
    finish();
    const first = buttons('.hud-results')[0]!;
    const plain = getComputedStyle(first).backgroundColor;
    await userEvent.hover(first);
    const css = getComputedStyle(first);
    expect(css.backgroundColor).not.toBe(plain);
    expect(Number(css.backgroundColor.match(/[\d.]+\)$/)?.[0].slice(0, -1))).toBeLessThan(0.3);
    expect(css.color).toBe('rgb(244, 245, 241)');
  });

  it('숨은 판에는 놓지 않는다', () => {
    showRace();
    hud.setResultActions(ACTIONS('⌫ delete'));
    expect(buttons('.hud-cr')).toHaveLength(0);
    hud.hideResults();
    hud.showChallengeResult(CHALLENGE);
    hud.setResultActions(ACTIONS('⌫ delete'));
    expect(buttons('.hud-cr')).toHaveLength(3);
  });

  it('같은 단추를 다시 놓아도 다시 그리지 않는다(결과 위에 연 계정 카드가 닫힐 때) · 판을 새로 띄우면 새로 놓는다', () => {
    showRace();
    hud.setResultActions(ACTIONS('⌫ delete'));
    const first = buttons('.hud-results')[0]!;
    hud.setResultActions(ACTIONS('⌫ delete'));
    expect(buttons('.hud-results')).toHaveLength(3);
    expect(buttons('.hud-results')[0]).toBe(first);
    showRace();
    expect(buttons('.hud-results')).toHaveLength(0);
  });

  it('아래 한 줄(손님 안내)이 나중에 생겨도 단추 위에 선다', () => {
    showRace();
    hud.setResultActions(ACTIONS('⌫ delete'));
    hud.setResultNote(GUEST_RACE_NOTE);
    expect($('.hud-results').lastElementChild).toBe(buttons('.hud-results')[0]!.parentElement);
    expect($('.hud-results__note').textContent).toBe(GUEST_RACE_NOTE);
  });
});

const SIZES = [
  [2560, 1440],
  [1920, 1080],
  [1366, 657],
  [1280, 720],
  [1280, 552],
  [1024, 768],
  [960, 640],
  [960, 970],
  [640, 480],
] as const;
describe.each(SIZES)('창 %i×%i', (w, h) => {
  beforeEach(() => page.viewport(w, h));

  it.each(['⌫ delete', 'Backspace'])('단추(%s)가 판 밖으로 넘치거나 글자가 감기지 않는다 — 레이스는 한 줄, 기록 도전은 세로로', async (key) => {
    await document.fonts.ready;
    for (const panel of ['.hud-results', '.hud-cr'] as const) {
      if (panel === '.hud-results') showRace(GUEST_RACE_NOTE);
      else hud.showChallengeResult(CHALLENGE);
      hud.setResultActions(ACTIONS(key));
      finish();
      const box = $(panel).getBoundingClientRect();
      const at = buttons(panel).map((b) => b.getBoundingClientRect());
      for (const [i, r] of at.entries()) {
        expect(r.left, `${panel} ${i}`).toBeGreaterThan(box.left);
        expect(r.right, `${panel} ${i}`).toBeLessThan(box.right);
        expect(r.bottom, `${panel} ${i}`).toBeLessThan(box.bottom);
        expect(r.height, `${panel} ${i}`).toBeCloseTo(at[0]!.height, 0);
        expect(buttons(panel)[i]!.scrollWidth).toBeLessThanOrEqual(buttons(panel)[i]!.clientWidth + 1);
      }
      expect(new Set(at.map((r) => Math.round(r.top))).size).toBe(panel === '.hud-results' ? 1 : 3);
      // 세로로 쌓으면 이름이 한 줄에 맞는다(키캡 폭이 저마다 달라도)
      const names = buttons(panel).map((b) => Math.round(b.lastElementChild!.getBoundingClientRect().left));
      if (panel === '.hud-cr') expect(new Set(names).size, String(names)).toBe(1);
      expect(box.top).toBeGreaterThanOrEqual(0);
      hud.hideResults();
    }
  });
});

describe('메뉴의 결과 화면 아래에서', () => {
  let m: Mounted;
  beforeEach(() => {
    m = mount();
    m.host.id = 'ui-root';
    host.remove();
    host = m.host;
    hud = new Hud(host);
    host.prepend($('.hud')); // 게임과 같은 차례: HUD가 먼저, 메뉴가 그 위
  });
  afterEach(() => m.dispose());

  it.each([
    ['race', '.hud-results', 'setup'],
    ['challenge', '.hud-cr', 'challenge'],
  ] as const)('%s: 메뉴가 덮고 있어도 판의 단추와 조작 안내 줄이 둘 다 눌린다', async (kind, panel, setup) => {
    m.kind = kind;
    const open = (): void => {
      if (kind === 'race') showRace();
      else hud.showChallengeResult(CHALLENGE);
      m.menu.show('results');
      hud.setResultActions(m.resultActions);
      finish();
    };
    open();
    await userEvent.click(buttons(panel)[1]!);
    expect(m.screen()).toBe(setup);
    open();
    await userEvent.click(m.$$('.mn-bar button').find((b) => b.textContent === 'Esc메뉴로')!);
    expect(m.screen()).toBe('main');
  });

  it.each(SIZES)('%i×%i: 결과 판이 아래 조작 안내 줄을 덮지 않는다', async (w, h) => {
    await page.viewport(w, h);
    await document.fonts.ready;
    for (const kind of ['race', 'challenge'] as const) {
      m.kind = kind;
      if (kind === 'race') showRace(GUEST_RACE_NOTE);
      else hud.showChallengeResult(CHALLENGE);
      m.menu.show('results');
      hud.setResultActions(m.resultActions);
      finish();
      const box = $(kind === 'race' ? '.hud-results' : '.hud-cr').getBoundingClientRect();
      for (const p of m.$$('.mn-bar .k-prompt')) {
        const r = p.getBoundingClientRect();
        expect(r.right <= box.left || r.top >= box.bottom, `${kind} ${p.textContent}`).toBe(true);
        expect(r.right).toBeLessThanOrEqual(innerWidth);
      }
      hud.hideResults();
    }
  });
});
