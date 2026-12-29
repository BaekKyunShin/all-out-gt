import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { CARS } from '../../data/cars';
import '../styles/fonts';
import '../styles/global.css'; // 게임과 같은 칸 셈(border-box)이어야 실제 자리가 나온다
import type { MenuScreen } from './Menu';
import type { BoardRow } from '../../online/types';
import { CODE, ME, mountRoom, roomOf, seat, type RoomBench } from './screens/roomScreenKit';
import { press, raceAt, type Mounted } from './screens/screenTestKit';

/**
 * 작은 창: 960×640보다 작으면 화면이 통째로 비례해 준다(tokens.css --px). 글자와 칸의 최소 크기가 px로 박혀 있을 때는
 * 윈도우 노트북의 창(1366×768 화면을 125%로 키우면 1093×490쯤)에서 메뉴 첫 항목이 로고에 덮이고 「출발」이 창 밖으로 나갔다.
 */
let bench: RoomBench;
let m: Mounted;
const initial = { width: window.innerWidth, height: window.innerHeight };
beforeEach(() => {
  // 로그인한 사람의 메뉴(항목 일곱 · 오른쪽 위 계정 줄 · F 전체 화면): 가장 붐비는 모습
  bench = mountRoom();
  bench.account.set(ME);
  m = bench.m;
  m.fullscreen = true;
});
afterEach(() => {
  m.dispose();
  vi.restoreAllMocks();
});
afterAll(() => page.viewport(initial.width, initial.height));

const SIZES = [
  [1366, 657],
  [1280, 700],
  [1280, 600],
  [1280, 552],
  [1093, 614],
  [1093, 490],
  [1024, 640],
  [960, 640],
  [960, 970],
  [800, 600],
  [800, 510],
  [640, 480],
] as const;

async function settle(): Promise<void> {
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
}

type Box = readonly [left: number, top: number, right: number, bottom: number];
const over = (a: Box, b: Box): boolean => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1.5 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1.5;
const boxOf = (e: Element): Box => {
  const r = e.getBoundingClientRect();
  return [r.left, r.top, r.right, r.bottom];
};

/** 스크롤 상자 밖으로 넘친 부분을 잘라 낸 자리. 하나도 보이지 않으면 null. */
function clipped(el: Element, [l, t, r, b]: Box): Box | null {
  for (let p: Element | null = el; p; p = p.parentElement) {
    if (getComputedStyle(p).overflowY === 'visible') continue;
    const q = boxOf(p);
    [l, t, r, b] = [Math.max(l, q[0]), Math.max(t, q[1]), Math.min(r, q[2]), Math.min(b, q[3])];
  }
  return r - l > 1 && b - t > 1 ? [l, t, r, b] : null;
}

/** 보이는 글자마다 글자가 실제로 차지하는 자리(줄 높이의 여백은 뺀다). 옆으로 흐르는 띠와 개발 서버에만 있는 키 안내는 보지 않는다. */
function texts(): { el: HTMLElement; text: string; box: Box }[] {
  const out: { el: HTMLElement; text: string; box: Box }[] = [];
  const walk = document.createTreeWalker(m.root(), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement!;
    const text = walk.currentNode.textContent!.trim();
    if (!text || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('.k-sr, .mn-setup__sr, .mn-strip')) continue;
    const range = document.createRange();
    range.selectNodeContents(walk.currentNode);
    const r = range.getBoundingClientRect();
    const size = parseFloat(getComputedStyle(el).fontSize);
    const half = Math.min(r.height, size * 0.8) / 2;
    const mid = (r.top + r.bottom) / 2;
    const box = clipped(el, [r.left, mid - half, r.right, mid + half]);
    if (box) out.push({ el, text, box });
  }
  return out;
}

/** 겹친 글자 · 판이나 로고에 덮인 글자 · 창 밖으로 나간 글자. */
function clashes(): string[] {
  for (const e of m.$$('.is-dev')) e.remove();
  const all = texts();
  const bad: string[] = [];
  all.forEach((a, i) => {
    for (const b of all.slice(i + 1)) if (a.el !== b.el && over(a.box, b.box)) bad.push(`「${a.text}」와 「${b.text}」가 겹친다`);
    if (a.box[0] < -1 || a.box[1] < -1 || a.box[2] > innerWidth + 1 || a.box[3] > innerHeight + 1) bad.push(`「${a.text}」가 창 밖에 있다`);
  });
  for (const solid of m.$$('.k-panel, .k-btn, .mn-brand img, .mn-strip__car, .mn-garage__swatches, .ol-lb, .rm-chat__input'))
    for (const t of all) if (!solid.contains(t.el) && solid.checkVisibility() && over(t.box, boxOf(solid))) bad.push(`「${t.text}」를 ${solid.className || '로고'}가 덮는다`);
  return bad;
}

describe.each(SIZES)('작은 창 %i×%i', (w, h) => {
  beforeEach(() => page.viewport(w, h));

  it.each(['title', 'main', 'setup', 'challenge', 'settings'] as const satisfies readonly MenuScreen[])('%s: 글자가 겹치거나 덮이거나 창 밖으로 나가지 않는다', async (screen) => {
    m.menu.show(screen);
    await settle();
    expect(clashes()).toEqual([]);
  });

  it('설정: 설명 표의 마지막 줄까지 잘리지 않고 보인다', async () => {
    m.menu.show('settings');
    await settle();
    const sheet = m.$('.mn-set__sheet')!;
    expect(sheet.scrollHeight - sheet.clientHeight).toBeLessThanOrEqual(1);
  });

  it.each(['race', 'challenge'] as const)('일시정지(%s): 조작 안내 판이 목록 · 항목 옆 한 줄 · 아래 안내 줄을 덮지 않는다', async (kind) => {
    // 전체 화면이 켜져 있으면 안내 줄의 끝이 「전체 화면 끄기」로 길어진다
    m.isFullscreen = true;
    m.raceInfo = { position: 4, total: 8, lap: 2, laps: 3, kind, bestMs: 83184, targetMs: 92410 } as Mounted['raceInfo'];
    m.menu.show('pause');
    await settle();
    const names = m.$$('.k-item').map((e) => e.firstChild!.textContent!);
    for (const [i, name] of names.entries()) {
      expect(clashes(), name).toEqual([]);
      // 레이스를 버리는 항목은 한 번 누르면 옆 한 줄이 되묻는 말로 길어진다
      if (kind === 'race' && ['다시 시작', '트랙·차 바꾸기', '메뉴로'].includes(name)) {
        await press('{Enter}');
        await settle();
        expect(clashes(), `${name} 되묻기`).toEqual([]);
      }
      if (i < names.length - 1) await press('{ArrowDown}');
      await settle();
    }
  });

  it('랭킹: 순위표가 다 차도 판이 조작 안내 줄을 덮지 않는다', async () => {
    const row = (rank: number, nickname: string, me = false): BoardRow => ({ rank, nickname, lapMs: 91_000 + rank * 137, carId: 'porsche-911-gt3-rs', assists: 1, me });
    const mine = row(12_345, ME.nickname, true);
    m.online!.api.board = () =>
      Promise.resolve({ ok: true, value: { top: Array.from({ length: 10 }, (_, i) => row(i + 1, '한밤중고속도로드리프트왕')), above: row(12_344, '새벽질주'), me: mine, total: 13_000 } });
    m.menu.show('main');
    m.menu.openLeaderboard({ trackId: 'coast', surface: 'dry' });
    await settle();
    await settle();
    expect(m.$$('.ol-lb__row')).toHaveLength(12);
    expect(clashes()).toEqual([]);
    expect(m.$('.mn-bar')!.getBoundingClientRect().top - m.$('.ol-lb')!.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(4);
  });

  it('내 기록 · 크레딧 · 친구와 레이스', async () => {
    m.race.add(raceAt('coast', 83_184, { carId: 'porsche-911-gt3-rs', timeOfDay: 'day', weather: 'clear' }));
    for (const screen of ['records', 'credits', 'friends'] as const) {
      m.menu.show(screen);
      await settle();
      expect(clashes(), screen).toEqual([]);
    }
  });

  it('친구 방: 여덟 명이 찬 대기실과 방장의 레이스 설정', async () => {
    const eight = Array.from({ length: 8 }, (_, k) => (k === 0 ? seat(ME.id, ME.nickname, { carClass: 'S' }) : seat(10 + k, '한밤중고속도로드리프트왕', { ready: true, wins: 9 })));
    m.menu.show('main');
    bench.room.enter(CODE);
    m.menu.go('room');
    await bench.stand(roomOf(eight, { hostId: ME.id, config: { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'snow', classes: ['A', 'B'], bump: true } }));
    bench.later();
    for (let k = 0; k < 6; k++) bench.socket.say({ t: 'chat', id: 11, nick: '한밤중고속도로드리프트왕', text: '다들 세팅 끝났어요? 이번 판은 진짜 이깁니다' });
    await settle();
    expect(clashes(), '대기실').toEqual([]);
    m.$$('.rm-actions .k-btn').find((e) => e.textContent === '레이스 설정')!.click();
    expect(m.screen()).toBe('setup');
    await settle();
    expect(clashes(), '레이스 설정').toEqual([]);
  });

  it('로그인 · 계정 만들기 카드', async () => {
    bench.account.clear();
    m.menu.show('main');
    m.menu.go('account');
    await settle();
    expect(m.screen()).toBe('account');
    expect(clashes(), '첫 탭').toEqual([]);
    for (const tab of m.$$('.ol-card [role="tab"], .ol-card .k-seg__opt')) {
      tab.click();
      await settle();
      expect(clashes(), tab.textContent!).toEqual([]);
    }
  });

  it('로그인 문으로 연 계정 만들기(까닭 한 줄까지 — 카드가 가장 높다): 카드가 아래 조작 안내 줄을 덮지 않는다', async () => {
    bench.account.clear();
    m.menu.show('main');
    m.menu.go('challenge');
    m.$$('.ol-card .k-seg__opt').find((e) => e.textContent === '계정 만들기')!.click();
    await settle();
    expect([m.screen(), m.$('.ol-card')!.dataset.mode, m.$('.ol-card__reason')!.hidden]).toEqual(['account', 'signup', false]);
    expect(clashes()).toEqual([]);
    const card = boxOf(m.$('.ol-card')!);
    for (const t of texts()) if (t.el.closest('.mn-bar')) expect(over(t.box, card), t.text).toBe(false);
  });

  it('차 고르기: 어느 차를 보든 이름이 제목에 닿지 않고, 색상 단계의 「완료」가 견본을 덮지 않는다', async () => {
    m.menu.show('garage');
    await press('{Enter}');
    await settle();
    expect(clashes(), '색상 단계').toEqual([]);
    const done = boxOf(m.$('.mn-garage__done')!);
    for (const s of m.$$('.k-swatch')) expect(over(boxOf(s), done), s.title).toBe(false);
    await press('{Escape}');
    await settle();
    for (let i = 0; i < CARS.length; i++) {
      expect(clashes(), m.$('.mn-garage__model')!.textContent!).toEqual([]);
      await press('{ArrowRight}');
      await settle();
    }
  });
});

describe('작은 창에서만 준다', () => {
  const look = (): number[][] => m.$$('.mn-screen *, .mn-bar *').map((e) => boxOf(e).map((v) => Math.round(v * 100) / 100));

  it('800×600은 960×720을 그대로 줄인 모습이다(메인)', async () => {
    await page.viewport(960, 720);
    m.menu.show('main');
    await settle();
    const wide = m.$$('.k-item').map((e) => boxOf(e));
    await page.viewport(800, 600);
    await settle();
    m.$$('.k-item').forEach((e, i) => boxOf(e).forEach((v, k) => expect(Math.abs(v - (wide[i]![k]! * 800) / 960)).toBeLessThan(1.5)));
    expect(look().length).toBeGreaterThan(20);
  });

  it('960×640 이상에서는 최소 크기가 예전 그대로다(가장 작은 글자 12px)', async () => {
    for (const [w, h] of [
      [960, 640],
      [960, 970],
      [1280, 720],
      [1366, 657],
    ] as const) {
      await page.viewport(w, h);
      for (const screen of ['main', 'garage', 'setup'] as const) {
        m.menu.show(screen);
        await settle();
        expect(Math.min(...texts().map((t) => parseFloat(getComputedStyle(t.el).fontSize))), `${screen} ${w}×${h}`).toBe(12);
      }
    }
  });

  it('차 고르기를 연 채 창의 높이만 줄여도 긴 이름이 한 줄로 바뀐다(다시 높이면 두 줄로)', async () => {
    const lines = (): number => m.$$('.mn-garage__line').length;
    m.save.update((d) => (d.last.carId = 'bugatti-chiron-super-sport'));
    await page.viewport(1024, 768);
    m.menu.show('garage');
    await settle();
    expect(lines()).toBe(2);
    await page.viewport(1024, 660);
    await settle();
    expect(lines()).toBe(1);
    expect(clashes()).toEqual([]);
    await page.viewport(1024, 768);
    await settle();
    expect(lines()).toBe(2);
  });

  it('차 고르기의 엔진 칸은 폭이 넉넉한 비율의 창이면 작아도 한 줄에 남는다', async () => {
    const row = (): number => new Set(m.$$('.mn-garage__spec .k-cell').map((c) => Math.round(c.getBoundingClientRect().top))).size;
    m.menu.show('garage');
    for (const [w, h, rows] of [
      [1280, 720, 1],
      [1280, 600, 1],
      [1093, 490, 1],
      [1024, 768, 2],
      [800, 600, 2],
    ] as const) {
      await page.viewport(w, h);
      await settle();
      expect(row(), `${w}×${h}`).toBe(rows);
    }
  });
});
