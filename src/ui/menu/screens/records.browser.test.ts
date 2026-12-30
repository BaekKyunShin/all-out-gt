import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CARS } from '../../../data/cars';
import type { BoardQuery } from '../../../online/api';
import type { GhostEntry } from '../../../save/ghostStore';
import { STILL_MOTION } from '../../../save/ghostTestKit';
import { SIM_VERSION } from '../../../sim/version';
import type { MenuContext } from '../types';
import { memberAccount, mount, press, raceAt, repeatKey, testRace, type Mounted } from './screenTestKit';

let m: Mounted;
beforeEach(() => {
  m = mount();
});
afterEach(() => m.dispose());

/** 메뉴에서 고를 수 있는 트랙(기록 화면에 늘 나오는 칸), 차례대로. 이름은 「서킷」을 뗀다(랜딩의 내 기록 표와 같다 — 읽어 주는 이름에는 붙인다). */
const NAMES = ['크레센트 베이', '알프스 밸리', '레드 캐니언', '네오 시티'];
const TRACK_IDS = ['coast', 'alpine', 'canyon', 'city'] as const;

const lap = { carId: 'porsche-911-gt3-rs', timeOfDay: 'sunset', weather: 'rain' } as const;

/** 노면마다 그 노면이 되는 날씨. */
const SURFACE_WEATHER = [['dry', 'clear'], ['wet', 'rain'], ['snow', 'snow']] as const;

/** 기록 도전 기록 한 칸(해안 코스 마른 노면, 911). */
const ghost = (over: Partial<GhostEntry> = {}): GhostEntry => ({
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

describe('기록 — 빈 상태', () => {
  it('메뉴에서 고를 수 있는 트랙만, 레이스 기록이 없으면 큰 빈 시간 대신 한 줄 + 그리로 가는 버튼', async () => {
    m.menu.show('records');
    // 트랙 머리는 킷 부품(메인·레이스 설정과 같은 모양): 지도 + 이름. 영문 이름·길이는 여기 없다(기록이 아니다 — 레이스 설정에 있다).
    expect(m.texts('.mn-record .k-track__name')).toEqual(NAMES);
    expect(m.$$('.mn-record .k-track__sub').filter((el) => el.getClientRects().length > 0)).toHaveLength(0);
    expect(m.$$('.mn-record .k-track__map')).toHaveLength(4);
    expect(m.$('.mn-record__v')).toBeNull();
    // 아래 기록 도전 줄에 기록이 있을 수 있어 「싱글 레이스」 기록이 없다고 범위를 밝힌다. 설명 문장은 없다.
    expect(m.texts('.mn-record__lead')).toEqual(NAMES.map(() => '싱글 레이스 기록이 없습니다'));
    expect(m.texts('.mn-record__race')).toEqual(NAMES.map(() => '레이스 설정으로'));
    // 글은 이름 바로 아래, 버튼은 그 머리줄의 오른쪽 가운데(줄을 더 쓰지 않는다)
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    const box = (sel: string): DOMRect => m.$(sel)!.getBoundingClientRect();
    expect(box('.mn-record__lead').top).toBeGreaterThanOrEqual(box('.mn-record .k-track__name').bottom);
    expect(box('.mn-record__lead').left).toBeCloseTo(box('.mn-record .k-track__name').left, 0);
    const mid = (r: DOMRect): number => (r.top + r.bottom) / 2;
    expect(Math.abs(mid(box('.mn-record__head')) - mid(box('.mn-record__race')))).toBeLessThan(3);
    expect(box('.mn-record__race').right).toBeCloseTo(box('.mn-records').right, 0);
    expect(m.$('.mn-record__thumb')).toBeNull();
    expect(m.$('.mn-record__facts')).toBeNull();
  });

  it.each([
    ['레이스 기록이 하나도 없어도', []],
    ['한 트랙만 있어도', ['coast']],
    ['협곡에만 없어도', ['coast', 'alpine', 'city']],
    ['네 서킷 다 있어도', TRACK_IDS],
  ] as const)('1920×1080: %s 네 서킷 칸과 통산이 스크롤 없이 다 들어간다(목록 끝 흐림 없음)', async (_, done) => {
    await page.viewport(1920, 1080);
    for (const id of done) m.race.add(raceAt(id, 83184, lap, { won: true }));
    for (const trackId of TRACK_IDS) for (const [surface, weather] of SURFACE_WEATHER) m.ghosts.submit(ghost({ trackId, surface, weather }));
    m.menu.show('records');
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    const list = m.$('.mn-rec__list')!;
    expect(list.scrollHeight).toBeLessThanOrEqual(list.clientHeight + 1);
    expect(list.classList.contains('is-more')).toBe(false);
    expect(m.$$('.mn-record__chal')).toHaveLength(4);
    expect(m.$('.mn-rec__career')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 1);
    // 제목과 겹치지 않고, 빈 칸이 많아 낮아져도 제목에서 멀어지지 않는다(남는 높이는 서킷 사이에 고루 나눈다)
    const gap = m.$('.mn-record')!.getBoundingClientRect().top - m.$('.mn-screen h1, .mn-screen h2')!.getBoundingClientRect().bottom;
    expect(gap).toBeGreaterThan(24);
    expect(gap).toBeLessThan(80);
  });

  // 전체 화면이 아닌 1080p 창(브라우저 막대만큼 낮다)과 125% 배율의 노트북
  it.each([
    [1920, 950],
    [1600, 900],
    [1536, 864],
  ] as const)('%i×%i: 기록이 다 있어도 네 서킷과 통산이 스크롤 없이 보인다', async (w, h) => {
    await page.viewport(w, h);
    for (const id of TRACK_IDS) m.race.add(raceAt(id, 83184, lap, { won: true }));
    for (const trackId of TRACK_IDS) for (const [surface, weather] of SURFACE_WEATHER) m.ghosts.submit(ghost({ trackId, surface, weather }));
    m.menu.show('records');
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    const list = m.$('.mn-rec__list')!;
    expect(list.scrollHeight - list.clientHeight).toBeLessThanOrEqual(1);
    expect(list.classList.contains('is-more')).toBe(false);
  });

  it('권하는 버튼이 포커스를 받고(흰 판 하나), Enter로 그 트랙을 고른 채 레이스 설정으로 간다', async () => {
    m.save.update((d) => (d.last.trackId = 'proving'));
    m.menu.show('records');
    expect(m.focused()?.textContent).toBe('레이스 설정으로');
    expect(m.$$('.k-plate.is-on')).toHaveLength(1);
    // 판은 스크롤되는 목록 안에 있어 버튼과 함께 움직인다.
    expect(m.$('.k-plate')!.parentElement).toBe(m.$('.mn-rec__list'));
    await press('{Enter}');
    expect(m.screen()).toBe('setup');
    // 기록이 없는 첫 트랙 = 해안 코스.
    expect(m.save.data.last.trackId).toBe('coast');
  });

  it('통산 통계는 0으로 세 칸(승률은 없다)', () => {
    m.menu.show('records');
    expect(m.texts('.mn-rec__totals .k-cell__k')).toEqual(['레이스', '우승', '주행 거리']);
  });
});

describe('기록 — 기록이 있을 때', () => {
  beforeEach(() => {
    m.race.add(raceAt('coast', 83184, lap, { won: true }));
    m.race.add(raceAt('canyon', 84120, lap));
    m.race.add(raceAt('alpine', 82412, lap));
    m.race.add(raceAt('city', 64512, lap));
  });

  it('랩 타임 · 그 기록을 낸 차(이름 + 옆모습 그림) · 조건 한 줄을 보여 준다', () => {
    m.menu.show('records');
    const time = m.$('.mn-record__v')!;
    expect(time.textContent).toBe('1:23.184');
    expect(time.classList.contains('is-empty')).toBe(false);
    // 차는 바로 아래 기록 도전 칸 · 랭킹과 같은 짧은 이름(같은 차를 두 이름으로 부르지 않는다)
    expect(m.$('.mn-record__car')!.textContent).toBe('911 GT3 RS');
    // 아래 숫자 셋은 「기록 도전」이고, 큰 숫자는 싱글 레이스의 기록이다(메인 메뉴 · 랜딩의 내 기록 표와 같은 이름)
    expect(m.$('.mn-record__lap-k')!.textContent).toBe('싱글 레이스');
    expect(m.$<HTMLImageElement>('.mn-record__thumb')!.src).toContain('/assets/cars/thumbs/porsche-911-gt3-rs.webp');
    expect(m.$('.mn-record__facts')!.textContent).toMatch(/^노을 · 비 · 2026\.\d\d\.\d\d$/);
    expect(m.$('.mn-record__race')).toBeNull();
  });

  it('같은 차는 레이스와 기록 도전에서 같은 이름으로 나온다', () => {
    m.race.add(raceAt('coast', 80000, { ...lap, carId: 'mercedes-amg-gt-black-series' }));
    m.ghosts.submit(ghost({ carId: 'mercedes-amg-gt-black-series' }));
    m.menu.show('records');
    expect(m.$('.mn-record__car')!.textContent).toBe('AMG GT');
    expect(m.$('.mn-record__chal-car')!.textContent).toBe('AMG GT');
  });

  it.each([
    [1920, 1080],
    [1366, 768],
    [1280, 650],
    [1024, 768],
  ] as const)('%i×%i: 큰 숫자의 이름표는 숫자와 한 줄에 서고, 가장 긴 서킷 이름과 닿지 않는다', async (w, h) => {
    await page.viewport(w, h);
    m.menu.show('records');
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    expect(m.$$('.mn-record__lap-k')).toHaveLength(4);
    for (const [i, k] of m.$$('.mn-record__lap-k').entries()) {
      const label = k.getBoundingClientRect(), v = m.$$('.mn-record__v')[i]!.getBoundingClientRect();
      expect(label.right).toBeLessThan(v.left);
      expect(label.bottom).toBeGreaterThan(v.top);
      expect(label.top).toBeLessThan(v.bottom);
      const range = document.createRange();
      range.selectNodeContents(m.$$('.mn-record .k-track__name')[i]!);
      expect(label.left - range.getBoundingClientRect().right, NAMES[i]).toBeGreaterThan(8);
    }
  });

  it('트랙 이름은 지도 폭이 달라도 같은 세로 줄에서 시작한다', () => {
    m.menu.show('records');
    const left = m.$$('.mn-record .k-track__name').map((e) => e.getBoundingClientRect().left);
    expect(left).toHaveLength(4);
    for (const x of left) expect(x).toBeCloseTo(left[0]!, 0);
  });

  it('랩 타임이 이 화면에서 가장 큰 글자다', () => {
    m.menu.show('records');
    const size = (el: Element): number => parseFloat(getComputedStyle(el).fontSize);
    const lapSize = size(m.$('.mn-record__v')!);
    for (const el of m.$$('.mn-screen *')) {
      if (el.classList.contains('mn-record__v') || !el.textContent?.trim()) continue;
      expect(size(el), el.className).toBeLessThan(lapSize);
    }
  });

  it('통산 통계에 실제 값으로 계산한 승률이 들어간다', () => {
    m.menu.show('records');
    expect(m.texts('.mn-rec__totals .k-cell__k')).toEqual(['레이스', '우승', '승률', '주행 거리']);
    // 단위 띄어쓰기: %는 붙이고 라틴 단위는 한 칸 띄운다.
    expect(m.texts('.mn-rec__totals .k-cell__v')).toEqual(['4', '1', '25%', '39.6 km']);
  });

  it('읽는 화면이라 포커스 판이 없고, Enter는 레이스 설정으로 · Esc는 메인으로', async () => {
    m.menu.show('records');
    expect(m.focused()).toBeNull();
    expect(m.$$('.k-plate.is-on')).toHaveLength(0);
    expect(m.prompts()).toContain('레이스 설정');
    await press('{Enter}');
    expect(m.screen()).toBe('setup');
    m.menu.show('records');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('꾹 누른 Enter(메인에서 넘어올 때의 반복 입력)로는 넘어가지 않는다', () => {
    m.menu.show('records');
    repeatKey('Enter');
    expect(m.screen()).toBe('records');
  });

  it('조작 안내 줄의 "레이스 설정"을 눌러도 된다', async () => {
    m.menu.show('records');
    m.$$<HTMLButtonElement>('.mn-bar button').find((b) => b.textContent?.includes('레이스 설정'))!.click();
    expect(m.screen()).toBe('setup');
  });

  it('메뉴에서 고를 수 없는 트랙도 기록이 있으면 한 칸 더 나온다', () => {
    m.race.add(raceAt('proving', 61240, { carId: 'bugatti-chiron-super-sport', timeOfDay: 'night', weather: 'clear' }));
    m.menu.show('records');
    expect(m.texts('.mn-record .k-track__name')).toEqual([...NAMES, '프루빙 그라운드']);
    expect(m.texts('.mn-record__v')).toEqual(['1:23.184', '1:22.412', '1:24.120', '1:04.512', '1:01.240']);
  });
});

describe('기록 — 화면보다 길 때', () => {
  it('목록만 스크롤된다: 방향키로 줄을 옮기면 목록이 그 트랙 칸을 따라가고, 마지막 줄에서는 그 아래 통산까지 보인다', async () => {
    await page.viewport(1280, 800);
    for (const id of [...TRACK_IDS, 'proving']) m.race.add(raceAt(id, 83184, lap));
    // 낮은 화면: 다섯 칸이 다 들어가지 않고, 한 칸도 흐림 띠를 뺀 목록보다 크다.
    m.host.style.inset = '0 0 auto 0';
    m.host.style.height = '380px';
    m.menu.show('records');
    for (const a of document.getAnimations()) a.finish();
    const list = m.$('.mn-rec__list')!;
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    expect(m.prompts()).toContain('↑↓항목');
    expect(list.classList.contains('is-more')).toBe(true);
    const career = m.$('.mn-rec__career')!;
    expect(career.parentElement).toBe(list);
    const rows = m.$$('.mn-record__chal');
    const visible = (el: Element): boolean => {
      const a = list.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      return b.top >= a.top - 1 && b.bottom <= a.bottom + 1;
    };
    for (let i = 0; i < 5; i++) {
      await press('{ArrowDown}');
      expect(m.focused()).toBe(rows[i]);
      expect(visible(rows[i]!)).toBe(true);
    }
    const atLast = list.scrollTop;
    expect(atLast).toBeGreaterThan(0);
    expect(visible(career)).toBe(true);
    await new Promise((r) => requestAnimationFrame(r));
    expect(list.classList.contains('is-more')).toBe(false);
    // 끝에서 돌아 첫 줄로: 목록이 위로 돌아온다. 칸이 목록보다 크면 그 줄이 목록 바닥(아래에 더 있으니 흐림 띠 위)에 붙어 줄 위로 칸이 보인다.
    await press('{ArrowDown}');
    expect(m.focused()).toBe(rows[0]);
    expect(visible(rows[0]!)).toBe(true);
    expect(list.scrollTop).toBeLessThan(atLast);
    const floor = list.getBoundingClientRect().bottom - parseFloat(getComputedStyle(list).scrollPaddingBottom);
    expect(Math.abs(rows[0]!.getBoundingClientRect().bottom - floor)).toBeLessThan(2);
  });

  it('칸이 목록(아래 흐림 띠 위)에 다 들어가면 방향키로 옮긴 줄의 트랙 칸째로 보인다(트랙 이름부터)', async () => {
    await page.viewport(1280, 700);
    for (const id of [...TRACK_IDS, 'proving']) m.race.add(raceAt(id, 83184, lap));
    m.menu.show('records');
    for (const a of document.getAnimations()) a.finish();
    const list = m.$('.mn-rec__list')!;
    const names = m.$$('.mn-record .k-track__name');
    const visible = (el: Element): boolean => {
      const a = list.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      return b.top >= a.top - 1 && b.bottom <= a.bottom + 1;
    };
    for (let i = 0; i < 5; i++) {
      await press('{ArrowDown}');
      expect(visible(names[i]!), `트랙 ${i}`).toBe(true);
      expect(visible(m.focused()!)).toBe(true);
    }
  });

  // 노트북을 150%로 쓰면 1280×720이다: 셋째 서킷 바로 뒤에서 잘리면 넷째가 있는 줄 모른다.
  it.each([
    [1366, 768],
    [1280, 720],
  ] as const)('%i×%i: 네 서킷이 다 들어가지 않아도 넷째 서킷의 이름과 랩이 보여 아래에 더 있음을 안다', async (w, h) => {
    await page.viewport(w, h);
    for (const id of TRACK_IDS) m.race.add(raceAt(id, 83184, lap));
    for (const trackId of TRACK_IDS) for (const [surface, weather] of SURFACE_WEATHER) m.ghosts.submit(ghost({ trackId, surface, weather }));
    m.menu.show('records');
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    const bottom = m.$('.mn-rec__list')!.getBoundingClientRect().bottom;
    for (const sel of ['.mn-record .k-track__name', '.mn-record__v']) expect(m.$$(sel)[3]!.getBoundingClientRect().bottom, sel).toBeLessThan(bottom - 8);
  });

  /*
   * 좁은 창(3.6 검토): 목록이 그 줄을 따라가도 줄이 목록 바닥에 붙으면 아래에 더 있을 때 흐림 띠(96u)에 깔렸다 — 아래에 더 있으면
   * 띠 높이만큼 더 올려 포커스한 줄과 흰 판이 늘 흐림 위에 선다(끝까지 내려가 흐림이 걷히면 바닥까지).
   * 위로 스크롤돼 있으면 위끝에도 짧은 흐림 띠(잘린 조각을 지운다 — 3.6 다듬기 검토) — 줄과 흰 판은 그 아래에 선다. 위로 더 없으면 위 띠는 없다.
   */
  it.each([
    ['1024×768', 1024, 768, 0],
    ['낮은 화면(460px)', 1280, 800, 460],
  ] as const)('%s: 방향키로 옮긴 줄과 흰 판은 위·아래 흐림 띠에 깔리지 않는다', async (_, w, h, low) => {
    await page.viewport(w, h);
    for (const id of [...TRACK_IDS, 'proving']) m.race.add(raceAt(id, 83184, lap));
    if (low) {
      m.host.style.inset = '0 0 auto 0';
      m.host.style.height = `${low}px`;
    }
    m.menu.show('records');
    await document.fonts.ready;
    const list = m.$('.mn-rec__list')!;
    const frames = async (): Promise<void> => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (const a of document.getAnimations()) a.finish();
    };
    await frames();
    expect(list.classList.contains('is-more')).toBe(true);
    // 맨 위에서는 위 띠가 없다
    expect(list.classList.contains('is-above')).toBe(false);
    const band = Number(/calc\(100% - ([\d.]+)px\)/.exec(getComputedStyle(list).maskImage)?.[1]);
    expect(band).toBeGreaterThan(0);
    // 위 띠(마스크 한 장의 처음 「검정」 자리)와 같은 폭의 scroll-padding-top
    const top = parseFloat(getComputedStyle(list).scrollPaddingTop);
    expect(top).toBeGreaterThan(band / 5);
    expect(top).toBeLessThan(band / 2);
    const rows = m.$$('.mn-record__chal');
    let covered = 0;
    let above = 0;
    // 한 바퀴 돌고 첫 줄로(끝에서 돌아 위로 — 그때도 아래에 더 있다), Tab으로 옮겨도(킷 포커스의 스크롤) 같다
    for (const [key, i] of [['{ArrowDown}', 0], ['{ArrowDown}', 1], ['{ArrowDown}', 2], ['{ArrowDown}', 3], ['{ArrowDown}', 4], ['{ArrowDown}', 0], ['{Tab}', 1]] as const) {
      await press(key);
      await frames();
      expect(m.focused()).toBe(rows[i]);
      const area = list.getBoundingClientRect();
      // 흐림이 걷혔으면(끝까지 내려감) 바닥까지, 아니면 띠 위까지
      const floor = area.bottom - (list.classList.contains('is-more') ? band : 0);
      if (list.classList.contains('is-more')) covered++;
      // 위로 스크롤돼 있으면 위 띠 아래부터(마스크의 첫 「검정」이 그 폭에 선다)
      const isAbove = list.classList.contains('is-above');
      expect(isAbove, `줄 ${i} 위 띠`).toBe(list.scrollTop > 1);
      const ceiling = area.top + (isAbove ? top : 0);
      if (isAbove) {
        above++;
        expect(getComputedStyle(list).maskImage).toMatch(new RegExp(`rgb\\(0, 0, 0\\) ${top}px`));
      }
      const row = rows[i]!.getBoundingClientRect();
      // 흰 판은 정수 픽셀로 놓여(offsetTop · offsetHeight) 소수 높이인 줄보다 1px까지 더 나올 수 있다
      const plate = list.querySelector('.k-plate.is-on')!.getBoundingClientRect();
      expect(row.top, `줄 ${i} 위`).toBeGreaterThanOrEqual(ceiling - 1);
      expect(plate.top, `줄 ${i} 흰 판 위`).toBeGreaterThanOrEqual(ceiling - 2);
      expect(row.bottom, `줄 ${i} 아래`).toBeLessThanOrEqual(floor + 1);
      expect(plate.bottom, `줄 ${i} 흰 판`).toBeLessThanOrEqual(floor + 2);
    }
    // 흐림이 있는 채로 확인한 줄이 있다(시험이 늘 참이 아니게)
    expect(covered).toBeGreaterThan(0);
    expect(above).toBeGreaterThan(0);
  });

  it('다 들어가면 목록 끝 흐림이 없다', async () => {
    await page.viewport(1600, 1500);
    m.race.add(raceAt('city', 83184, lap));
    m.menu.show('records');
    expect(m.$('.mn-rec__list')!.classList.contains('is-more')).toBe(false);
  });

  /*
   * B10 검토: 해안 코스에만 기록이 있으면 목록이 마지막 트랙의 기록 도전 줄 하나만큼 넘치고, 자르는 자리가 줄 사이라
   * 흐림(아래 띠)이 바닥 여백만 덮어 더 있다는 것이 보이지 않았다. 흐림은 마지막으로 보이는 줄의 글자까지 닿아야 한다(그 글자가 6할 넘게 흐려진다).
   */
  it.each([
    [1024, 700],
    [1280, 690],
  ] as const)('%i×%i: 줄 사이에서 잘려도 흐림이 마지막으로 보이는 줄의 글자까지 닿는다', async (w, h) => {
    await page.viewport(w, h);
    m.race.add(raceAt('coast', 61804, { carId: 'porsche-911-gt3-rs', timeOfDay: 'day', weather: 'clear' }));
    m.ghosts.submit(ghost());
    m.menu.show('records');
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    const list = m.$('.mn-rec__list')!;
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    expect(list.classList.contains('is-more')).toBe(true);
    // 흐림 띠의 높이(마스크 그러데이션 「검정 calc(100% - 띠)」 → 투명)
    const band = Number(/calc\(100% - ([\d.]+)px\)/.exec(getComputedStyle(list).maskImage)?.[1]);
    expect(band).toBeGreaterThan(0);
    const box = list.getBoundingClientRect();
    // 목록 안에 조금이라도 보이는 마지막 글자 줄(줄 사이에서 잘리면 그 위 줄)과 그 보이는 부분의 가운데
    const lines = m.$$('.mn-rec__list .k-track__name, .mn-rec__list .mn-record__facts, .mn-rec__list .mn-record__lead, .mn-rec__list .k-label, .mn-rec__list .mn-record__chal-v, .mn-rec__list .mn-record__v');
    const last = lines.filter((el) => el.getBoundingClientRect().top < box.bottom - 1).at(-1)!;
    const r = last.getBoundingClientRect();
    const alpha = Math.min(1, (box.bottom - (r.top + Math.min(r.bottom, box.bottom)) / 2) / band);
    expect(alpha, last.textContent ?? '').toBeLessThan(0.6);
  });
});

describe('기록 — 기록 도전 줄', () => {
  const row = (i: number): HTMLElement => m.$$('.mn-record__chal')[i]!;
  const texts = (el: Element, sel: string): string[] => [...el.querySelectorAll(sel)].map((e) => e.textContent ?? '');

  it('트랙마다 한 줄: 노면 세 칸, 기록이 없으면 빈 시간(흐리게)', () => {
    m.menu.show('records');
    expect(m.$$('.mn-record__chal')).toHaveLength(4);
    for (let i = 0; i < 4; i++) {
      expect(row(i).querySelector('.mn-record__chal-k')?.textContent).toBe('기록 도전');
      expect(texts(row(i), '.mn-record__chal-s')).toEqual(['마른 노면', '젖은 노면', '눈 덮인 노면']);
      expect(texts(row(i), '.mn-record__chal-v')).toEqual(['--:--.---', '--:--.---', '--:--.---']);
      expect(row(i).querySelectorAll('.mn-record__chal-v.is-empty')).toHaveLength(3);
      expect(row(i).querySelector('.mn-record__chal-car')).toBeNull();
    }
    expect(row(0).getAttribute('aria-label')).toBe('크레센트 베이 서킷 기록 도전 — 마른 노면 기록 없음, 젖은 노면 기록 없음, 눈 덮인 노면 기록 없음');
  });

  it.each([
    [1920, 1080],
    [1536, 864],
    [1366, 768],
    [1280, 720],
    [1024, 768],
  ] as const)('%i×%i: 이름표 「기록 도전」은 한 줄이고 옆 칸과 닿지 않는다', async (w, h) => {
    await page.viewport(w, h);
    m.menu.show('records');
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    const range = document.createRange();
    range.selectNodeContents(row(0).querySelector('.mn-record__chal-k')!);
    expect(range.getClientRects()).toHaveLength(1);
    expect(row(0).querySelector('.mn-record__chal-cell')!.getBoundingClientRect().left - range.getBoundingClientRect().right).toBeGreaterThan(6);
  });

  it('한 노면에만 기록이 있으면 그 칸만 시각(숫자 글꼴) + 그 차(짧은 이름)', () => {
    m.ghosts.submit(ghost({ surface: 'wet', weather: 'rain', lapMs: 95120 }));
    m.menu.show('records');
    expect(texts(row(0), '.mn-record__chal-v')).toEqual(['--:--.---', '1:35.120', '--:--.---']);
    expect(texts(row(0), '.mn-record__chal-car')).toEqual(['911 GT3 RS']);
    const v = row(0).querySelectorAll('.mn-record__chal-v')[1]!;
    expect(v.classList.contains('is-empty')).toBe(false);
    expect(getComputedStyle(v).fontFamily).toContain('Barlow Semi Condensed');
    // 다른 트랙에는 섞이지 않는다.
    expect(texts(row(1), '.mn-record__chal-v')).toEqual(['--:--.---', '--:--.---', '--:--.---']);
    expect(row(0).getAttribute('aria-label')).toContain('젖은 노면 1:35.120 911 GT3 RS');
  });

  it('레이스 최고 랩이 이 화면에서 가장 큰 숫자다(기록 도전 줄은 그보다 작다)', () => {
    m.race.add(raceAt('coast', 83184, lap));
    m.ghosts.submit(ghost());
    m.menu.show('records');
    const size = (el: Element): number => parseFloat(getComputedStyle(el).fontSize);
    expect(size(row(0).querySelector('.mn-record__chal-v')!)).toBeLessThan(size(m.$('.mn-record__v')!));
  });

  it('그 줄에서 Enter → 그 트랙을 고른 채 기록 도전 설정, Esc는 기록으로(그 줄에 포커스)', async () => {
    m.race.add(raceAt('coast', 83184, lap));
    for (const id of ['alpine', 'canyon', 'city']) m.race.add(raceAt(id, 64512, lap));
    m.menu.show('records');
    // 읽는 화면(레이스 기록이 다 있다): 처음에는 포커스가 없고 Enter는 레이스 설정.
    expect(m.focused()).toBeNull();
    expect(m.prompts()).toContain('Enter레이스 설정');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    expect(m.focused()).toBe(row(1));
    expect(m.$$('.k-plate.is-on')).toHaveLength(1);
    expect(m.prompts()).toContain('Enter기록 도전');
    await press('{Enter}');
    expect(m.screen()).toBe('challenge');
    expect(m.save.data.last.trackId).toBe('alpine');
    await press('{Escape}');
    expect(m.screen()).toBe('records');
    expect(m.focused()).toBe(row(1));
  });

  it('마우스로 눌러도 같다(올리면 포커스)', async () => {
    m.menu.show('records');
    await userEvent.hover(row(1));
    expect(m.focused()).toBe(row(1));
    expect(m.prompts()).toContain('Enter기록 도전');
    await userEvent.click(row(1));
    expect(m.screen()).toBe('challenge');
    expect(m.save.data.last.trackId).toBe('alpine');
  });

  it('첫 트랙이 비어 있으면 처음 포커스는 여전히 그 트랙의 권하는 버튼(레이스 설정으로)', () => {
    m.race.add(raceAt('city', 83184, lap));
    m.menu.show('records');
    expect(m.focused()?.textContent).toBe('레이스 설정으로');
    expect(m.focused()?.closest('.mn-record')).toBe(m.$('.mn-record'));
    expect(m.prompts()).toContain('Enter레이스 설정');
  });

  it('뒤 트랙만 비어 있으면(목록 아래로 밀려 흐림에 덮일 수 있다) 처음에는 포커스가 없고, ↓로 간다', async () => {
    m.race.add(raceAt('coast', 83184, lap));
    m.menu.show('records');
    expect(m.focused()).toBeNull();
    await press('{ArrowDown}');
    expect(m.focused()).toBe(row(0));
    await press('{ArrowDown}');
    expect(m.focused()?.textContent).toBe('레이스 설정으로');
  });

  it.each([
    [1280, 650],
    [1366, 657],
    [1920, 1080],
  ] as const)('%i×%i: 긴 차 이름도 칸 안에서 줄이고, 줄은 단 밖으로 나가지 않는다', async (w, h) => {
    await page.viewport(w, h);
    for (const [surface, weather] of SURFACE_WEATHER) {
      m.ghosts.submit(ghost({ surface, weather, carId: 'mercedes-amg-gt-black-series', lapMs: 151234 }));
    }
    m.menu.show('records');
    for (const a of document.getAnimations()) a.finish();
    const body = m.$('.mn-records')!.getBoundingClientRect();
    const cells = [...row(0).querySelectorAll<HTMLElement>('.mn-record__chal-cell')].map((c) => c.getBoundingClientRect());
    for (let i = 1; i < cells.length; i++) expect(cells[i]!.left).toBeGreaterThanOrEqual(cells[i - 1]!.right);
    for (const el of row(0).querySelectorAll('*')) expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(body.right + 0.5);
    for (const car of row(0).querySelectorAll<HTMLElement>('.mn-record__chal-car')) {
      expect(car.getBoundingClientRect().right).toBeLessThanOrEqual(car.parentElement!.getBoundingClientRect().right + 0.5);
      expect(parseFloat(getComputedStyle(car).fontSize)).toBeGreaterThanOrEqual(12);
    }
  });
});

describe('기록 — 기록 도전 줄의 L 랭킹', () => {
  const row = (i: number): HTMLElement => m.$$('.mn-record__chal')[i]!;
  let boards: BoardQuery[];
  beforeEach(() => {
    boards = [];
    const never = <T,>(): Promise<T> => new Promise<T>(() => {});
    m.online = {
      api: {
        nickname: never,
        signup: never,
        login: never,
        logout: never,
        deleteAccount: never,
        board: (q) => {
          boards.push(q);
          return never();
        },
      },
      account: memberAccount(),
      loggedIn: () => {},
      accountDeleted: () => {},
      resultShown: () => false,
      onResult: () => () => {},
      challengeCourse: () => undefined,
      onUploaded: () => () => {},
      rival: { choose: () => {}, view: () => undefined, subscribe: () => () => {} },
    };
    m.race.add(raceAt('coast', 83184, lap));
    for (const id of ['alpine', 'canyon', 'city']) m.race.add(raceAt(id, 64512, lap));
  });

  it('기록 도전 줄에 포커스하면 조작 안내 줄에 「L 랭킹」 — 내 기록이 없는 트랙이면 L은 그 줄의 트랙 × 지금 고른 날씨의 노면 순위, Esc로 그 줄에', async () => {
    m.save.update((d) => (d.last.weather = 'rain'));
    m.menu.show('records');
    expect(m.prompts()).not.toContain('랭킹');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    expect(m.focused()).toBe(row(1));
    expect(m.prompts()).toBe('↑↓항목Enter기록 도전L랭킹Esc뒤로');
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    expect(boards).toEqual([{ trackId: 'alpine', surface: 'wet' }]);
    // 순위만 본다: 고른 트랙은 그대로
    expect(m.save.data.last.trackId).toBe('coast');
    await press('{Escape}');
    expect(m.screen()).toBe('records');
    expect(m.focused()).toBe(row(1));
    expect(m.prompts()).toBe('↑↓항목Enter기록 도전L랭킹Esc뒤로');
  });

  it('사본을 보는 중 답이 와 조용히 다시 그려도 기록 도전 줄의 포커스와 안내 줄(「Enter 기록 도전」·「L 랭킹」) 그대로 — L은 그 줄의 코스', async () => {
    m.save.update((d) => (d.last.weather = 'rain'));
    m.menu.show('records');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    expect(m.focused()).toBe(row(1));
    const sheet = m.$('.mn-rec__sheet');
    // 다른 PC에서 낸 알프스 최고 랩이 답에 들어와 합쳐졌다
    m.race.add(raceAt('alpine', 60001, lap));
    m.setLoad(undefined);
    expect(m.$('.mn-rec__sheet')).not.toBe(sheet);
    expect(m.focused()).toBe(row(1));
    // 안내 줄은 돌아온 포커스를 따라 고친다(포커스가 자리 잡은 한 박자 뒤 — 같은 작업 안이라 그 사이 화면에 그려지지 않는다)
    await expect.poll(() => m.prompts()).toBe('↑↓항목Enter기록 도전L랭킹Esc뒤로');
    await press('l');
    expect(boards).toEqual([{ trackId: 'alpine', surface: 'wet' }]);
  });

  it('조용히 다시 그린 화면의 짜임이 달라 포커스가 없어지면(답에 새 트랙 칸) 안내 줄도 포커스 없는 꼴 — 「Enter 레이스 설정」, L 없음', async () => {
    m.menu.show('records');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    expect(m.focused()).toBe(row(1));
    expect(m.prompts()).toBe('↑↓항목Enter기록 도전L랭킹Esc뒤로');
    // 메뉴에서 고를 수 없는 시험 트랙 기록이 답에 들어와 칸이 하나 늘었다(포커스할 줄 수가 달라 포커스 자리를 이어 받지 못한다)
    m.race.add(raceAt('proving', 61240, lap));
    m.setLoad(undefined);
    expect(m.$$('.mn-record')).toHaveLength(5);
    expect(m.focused()).toBeNull();
    expect(m.prompts()).toBe('↑↓항목Enter레이스 설정Esc뒤로');
    await press('l');
    expect(m.screen()).toBe('records');
    expect(boards).toEqual([]);
  });

  it('L은 그 트랙에서 내 기록이 있는 노면: 지금 날씨(비 = 젖은 노면)에 기록이 없고 마른 노면에만 있으면 마른 노면 순위', async () => {
    m.ghosts.submit(ghost({ trackId: 'alpine', surface: 'dry', weather: 'clear' }));
    m.save.update((d) => (d.last.weather = 'rain'));
    m.menu.show('records');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    expect(m.focused()).toBe(row(1));
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    expect(boards).toEqual([{ trackId: 'alpine', surface: 'dry' }]);
    // 고른 날씨는 그대로
    expect(m.save.data.last.weather).toBe('rain');
  });

  it('기록 도전 줄이 아니면(포커스 없음) L이 없다(눌러도 아무 일 없음)', async () => {
    m.menu.show('records');
    expect(m.focused()).toBeNull();
    await press('l');
    expect(m.screen()).toBe('records');
    expect(boards).toEqual([]);
  });

  it('꾹 누른 L(반복 입력)로는 열지 않는다', async () => {
    m.menu.show('records');
    await press('{ArrowDown}');
    repeatKey('KeyL');
    expect(m.screen()).toBe('records');
  });

  it('메뉴에서 고를 수 없는 트랙(시험 트랙)의 기록 도전 줄에는 L이 없다 — 순위표가 없다', async () => {
    m.race.add(raceAt('proving', 70000, lap));
    m.menu.show('records');
    const last = m.$$('.mn-record__chal').length - 1;
    for (let i = 0; i <= last; i++) await press('{ArrowDown}');
    expect(m.focused()).toBe(row(last));
    expect(m.prompts()).toBe('↑↓항목Enter기록 도전Esc뒤로');
    await press('l');
    expect(m.screen()).toBe('records');
  });

  it('온라인 기록판이 없으면 L이 없다', async () => {
    m.online = undefined;
    m.menu.show('records');
    await press('{ArrowDown}');
    expect(m.prompts()).toBe('↑↓항목Enter기록 도전Esc뒤로');
    await press('l');
    expect(m.screen()).toBe('records');
  });
});

describe('기록 — 기록 도전 칸의 차 이름', () => {
  // 모델 이름은 「812 Competi…」 「GT Black Ser…」처럼 잘리고 브랜드가 없어 알아보기 어려웠다 — 짧은 이름(shortName)을 쓴다.
  it.each([
    [1280, 650],
    [1366, 657],
    [1920, 1080],
  ] as const)('%i×%i: 12종 짧은 이름이 노면 세 칸 어디서나 말줄임 없이 든다', async (w, h) => {
    await page.viewport(w, h);
    m.race.add(raceAt('coast', 83184, lap));
    for (const [i, car] of CARS.entries()) {
      // 앞 차보다 빠른 기록이라 칸마다 이 차가 최고 기록이 된다.
      const lapMs = 200_000 - (i + 1) * 1000;
      for (const [surface, weather] of SURFACE_WEATHER) m.ghosts.submit(ghost({ surface, weather, carId: car.id, lapMs }));
      m.menu.show('records');
      await document.fonts.ready;
      for (const a of document.getAnimations()) a.finish();
      const names = [...m.$$('.mn-record__chal')[0]!.querySelectorAll<HTMLElement>('.mn-record__chal-car')];
      expect(names.map((e) => e.textContent)).toEqual([car.shortName, car.shortName, car.shortName]);
      for (const el of names) expect(el.scrollWidth, `${car.shortName} ${el.scrollWidth}px > ${el.clientWidth}px`).toBeLessThanOrEqual(el.clientWidth);
    }
  });
});

describe('기록 — 트랙끼리 세로 줄이 맞는다', () => {
  it.each([
    [1280, 650],
    [1366, 657],
    [1920, 1080],
  ] as const)('%i×%i: 최고 랩과 차 그림은 오른쪽 끝, 노면 세 칸은 트랙마다 같은 자리 — 이름·랩·차가 겹치거나 단 밖으로 나가지 않는다', async (w, h) => {
    await page.viewport(w, h);
    // 가장 긴 차 이름 · 가장 긴 조건 줄
    for (const trackId of TRACK_IDS) {
      m.race.add(raceAt(trackId, 151234, { carId: 'mercedes-amg-gt-black-series', timeOfDay: 'sunset', weather: 'fog' }));
      for (const [surface, weather] of SURFACE_WEATHER) m.ghosts.submit(ghost({ trackId, surface, weather, carId: 'mercedes-amg-gt-black-series', lapMs: 151234 }));
    }
    m.menu.show('records');
    await document.fonts.ready;
    for (const a of document.getAnimations()) a.finish();
    const secs = m.$$('.mn-record');
    const body = m.$('.mn-records')!.getBoundingClientRect();
    const box = (sec: Element, sel: string): DOMRect => sec.querySelector(sel)!.getBoundingClientRect();
    const first = [...secs[0]!.querySelectorAll('.mn-record__chal-s')].map((el) => el.getBoundingClientRect().left);
    // 서킷 이름 · 첫 노면 칸 · 통산의 첫 칸이 한 세로 줄에서 시작한다
    const line = box(secs[0]!, '.k-track__name').left;
    expect(first[0]!).toBeCloseTo(line, 0);
    expect(m.$('.mn-rec__totals .k-cell__k')!.getBoundingClientRect().left).toBeCloseTo(line, 0);
    for (const sec of secs) {
      expect(box(sec, '.mn-record__v').right).toBeCloseTo(body.right, 0);
      expect(box(sec, '.mn-record__thumb').right).toBeCloseTo(body.right, 0);
      [...sec.querySelectorAll('.mn-record__chal-s')].forEach((el, i) => expect(el.getBoundingClientRect().left).toBeCloseTo(first[i]!, 0));
      // 서킷 이름 · 차 이름 · 조건(글자 폭)은 저마다 한 줄이고 랩 · 차 그림에 닿지 않는다
      for (const sel of ['.k-track__name', '.mn-record__car', '.mn-record__facts']) {
        const el = sec.querySelector<HTMLElement>(sel)!;
        const text = document.createRange();
        text.selectNodeContents(el);
        expect(text.getBoundingClientRect().right, `${sel} ${el.textContent}`).toBeLessThan(box(sec, '.mn-record__lap').left - 6);
        expect(new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size, sel).toBe(1);
        expect(el.scrollWidth, `${sel} ${el.textContent}`).toBeLessThanOrEqual(el.clientWidth);
      }
      const cells = [...sec.querySelectorAll<HTMLElement>('.mn-record__chal-cell')];
      expect(cells.at(-1)!.getBoundingClientRect().right).toBeCloseTo(body.right, 0);
      for (const cell of cells) {
        for (const el of cell.querySelectorAll('*')) expect(el.getBoundingClientRect().right, el.textContent ?? '').toBeLessThanOrEqual(cell.getBoundingClientRect().right + 0.5);
      }
    }
  });

  it('통산이 큰 숫자여도 한 줄에 든다', async () => {
    await page.viewport(1280, 720);
    m.race.stats = () => ({ races: 1284, wins: 1016, distanceKm: 12345.6 });
    m.menu.show('records');
    await document.fonts.ready;
    const body = m.$('.mn-records')!.getBoundingClientRect();
    const cells = m.$$('.mn-rec__totals .k-cell__v').map((el) => el.getBoundingClientRect());
    expect(new Set(cells.map((c) => Math.round(c.top))).size).toBe(1);
    expect(cells.at(-1)!.right).toBeLessThanOrEqual(body.right + 0.5);
  });
});

describe('기록 — 저장할 수 없는 브라우저', () => {
  it('계정 사본을 남길 수 없으면 경고를 주의색으로 보여 준다(기록 도전 설정과 같은 문장, 마침표 없음)', () => {
    m.race = testRace(null);
    m.menu.show('records');
    const warn = m.$('.mn-warn')!;
    expect(warn.textContent).toBe('이 브라우저에서는 기록을 저장할 수 없어 창을 닫으면 사라집니다');
    expect(getComputedStyle(warn).color).toBe('rgb(255, 210, 63)');
  });
});

describe('기록 — 로그인 전', () => {
  it('계정 사본이 없으면 빈 기록(레이스·기록 도전·통산 0) — 저장 경고도 없다', () => {
    m.race.add(raceAt('coast', 83184, lap, { won: true }));
    m.ghosts.submit(ghost());
    m.race.persistent = false;
    m.guest = true;
    m.menu.show('records');
    expect(m.$('.mn-record__v')).toBeNull();
    expect(m.$$('.mn-record__chal-v.k-num')).toHaveLength(0);
    expect(m.texts('.mn-rec__totals .k-cell__v')).toEqual(['0', '0', '0.0 km']);
    expect(m.$('.mn-warn')).toBeNull();
  });
});

describe('기록 — 「내 기록」 받기(이 PC에 사본이 없을 때)', () => {
  it('처음 받는 중: 트랙 칸은 같은 짜임으로 서고 값 자리는 빈 막대뿐 — 숫자도 「기록 없음」도 없고, 포커스할 것이 없다', () => {
    m.load = { state: 'loading', retry: () => {} };
    m.menu.show('records');
    expect(m.texts('.mn-record .k-track__name')).toEqual(NAMES);
    expect(m.$('.mn-rec__list')!.getAttribute('aria-busy')).toBe('true');
    // 큰 랩 자리 · 기록 도전 칸(시각 · 차) · 통산이 모두 빈 막대
    expect(m.$$('.mn-record__lap .k-skel')).toHaveLength(4);
    expect(m.$$('.mn-record__chal .k-skel')).toHaveLength(24);
    expect(m.$$('.mn-rec__totals .k-skel').length).toBeGreaterThan(0);
    const text = m.$('.mn-records')!.textContent!;
    expect(text).not.toMatch(/\d:\d\d|아직|없습니다|–:––/);
    expect(m.$('.mn-record__race')).toBeNull();
    expect(m.$$('.mn-records .k-f')).toHaveLength(0);
    expect(m.focused()).toBeNull();
    expect(m.prompts()).toBe('Esc뒤로');
  });

  it('못 받음(사본도 없음): 한 줄 + 「다시 불러오기」(포커스 — 랭킹 화면의 못 불러옴과 같은 말) — Enter·클릭이 다시 받는다', async () => {
    let retried = 0;
    m.load = { state: 'failed', retry: () => retried++ };
    m.menu.show('records');
    expect(m.$('.mn-rec__fail p')!.textContent).toBe('기록을 불러오지 못했습니다');
    expect(m.$('.mn-record')).toBeNull();
    expect(m.$('.mn-rec__career')).toBeNull();
    expect(m.focused()?.textContent).toBe('다시 불러오기');
    expect(m.prompts()).toBe('Enter다시 불러오기Esc뒤로');
    // 한 줄 위에는 헤어라인이 없다(덩어리는 조작 안내 줄 바로 위 — 아래 헤어라인만).
    const fail = getComputedStyle(m.$('.mn-rec__fail')!);
    expect(fail.borderTopStyle).toBe('none');
    expect(fail.borderBottomStyle).toBe('solid');
    for (const a of document.getAnimations()) a.finish();
    expect(m.$('.mn-rec__fail')!.getBoundingClientRect().bottom).toBeCloseTo(m.$('.mn-records')!.getBoundingClientRect().bottom, 0);
    await press('{Enter}');
    expect(retried).toBe(1);
    m.$<HTMLButtonElement>('.mn-rec__fail .k-btn')!.click();
    expect(retried).toBe(2);
  });

  /** 진입 연출을 끝낸다(빈 막대의 빛 지나감은 끝이 없어 그대로 둔다). */
  const settle = async (): Promise<void> => {
    await document.fonts.ready;
    for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  };

  it.each([
    [1280, 720],
    [1920, 1080],
  ] as const)('%i×%i: 빈 막대는 그 자리 글자 줄과 같은 높이 — 답이 와 기록이 채워져도 헤어라인·칸이 그 자리 그대로', async (w, h) => {
    await page.viewport(w, h);
    /** 헤어라인을 그리는 것들(트랙 칸 사이 · 기록 도전 줄 위 · 통산 위)과 줄·칸들의 위·높이(0.1px). */
    const layout = async (mm: Mounted): Promise<number[]> => {
      mm.menu.show('records');
      await settle();
      const els = mm.$$('.mn-record, .mn-record__v, .mn-record__car, .mn-record__facts, .mn-record__thumb, .k-cell, .mn-record__chalwrap, .mn-record__chal-cell, .mn-rec__career');
      return els.flatMap((el) => {
        const r = el.getBoundingClientRect();
        return [Math.round(r.top * 10) / 10, Math.round(r.height * 10) / 10];
      });
    };
    m.load = { state: 'loading', retry: () => {} };
    const loading = await layout(m);
    m.dispose();
    // 네 서킷 모두 레이스 기록 + 기록 도전(노면마다 시각 + 차)
    m = mount();
    for (const trackId of TRACK_IDS) {
      m.race.add(raceAt(trackId, 83184, lap, { won: true }));
      for (const [surface, weather] of SURFACE_WEATHER) m.ghosts.submit(ghost({ trackId, surface, weather }));
    }
    const filled = await layout(m);
    expect(loading.length).toBeGreaterThan(0);
    expect(loading).toEqual(filled);
  });

  it('받는 중의 큰 랩 자리 막대는 숫자 줄보다 낮다(줄 높이의 6할 남짓 — 꺼진 단추·입력칸처럼 보이지 않게), 줄 안에 선다', async () => {
    await page.viewport(1280, 720);
    m.load = { state: 'loading', retry: () => {} };
    m.menu.show('records');
    await settle();
    const skel = m.$('.mn-record__lap .k-skel')!;
    const bar = skel.getBoundingClientRect();
    const line = skel.parentElement!.getBoundingClientRect();
    expect(bar.height / line.height).toBeGreaterThan(0.5);
    expect(bar.height / line.height).toBeLessThan(0.7);
    expect(bar.top).toBeGreaterThanOrEqual(line.top - 0.5);
    expect(bar.bottom).toBeLessThanOrEqual(line.bottom + 0.5);
  });

  it('사본이 있으면(받기 상태 없음) 늘 사본 그대로', () => {
    m.race.add(raceAt('coast', 83184, lap, { won: true }));
    m.menu.show('records');
    expect(m.$('.mn-record__v')!.textContent).toBe('1:23.184');
    expect(m.$('.k-skel')).toBeNull();
  });
});

describe('기록 — 받기 상태가 바뀌면 다시 그린다', () => {
  const loading = { state: 'loading', retry: () => {} } as const;

  it('받는 중 → 답이 와 사본이 채워지면 기록지로(같은 화면 · 이력 그대로 — Esc는 메인)', async () => {
    m.load = loading;
    m.menu.show('main');
    m.menu.go('records');
    expect(m.$$('.k-skel').length).toBeGreaterThan(0);
    m.race.add(raceAt('coast', 83184, lap, { won: true }));
    m.setLoad(undefined);
    expect(m.screen()).toBe('records');
    expect(m.$('.k-skel')).toBeNull();
    expect(m.$('.mn-rec__list')!.hasAttribute('aria-busy')).toBe(false);
    expect(m.$('.mn-record__v')!.textContent).toBe('1:23.184');
    expect(m.prompts()).toBe('↑↓항목Enter레이스 설정Esc뒤로');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('못 받음 → 다시 불러오기 → 받는 중(빈 막대, 포커스 없음) → 또 못 받음(다시 불러오기에 포커스) → 받으면 기록지', async () => {
    let retried = 0;
    const failed = { state: 'failed', retry: () => (retried++, m.setLoad(loading)) } as const;
    m.load = failed;
    m.menu.show('records');
    await press('{Enter}');
    expect(retried).toBe(1);
    expect(m.$('.mn-rec__fail')).toBeNull();
    expect(m.$$('.mn-record .k-skel').length).toBeGreaterThan(0);
    expect(m.focused()).toBeNull();
    expect(m.prompts()).toBe('Esc뒤로');
    m.setLoad(failed);
    expect(m.$('.mn-rec__fail p')!.textContent).toBe('기록을 불러오지 못했습니다');
    expect(m.focused()?.textContent).toBe('다시 불러오기');
    m.$<HTMLButtonElement>('.mn-rec__fail .k-btn')!.click();
    expect(retried).toBe(2);
    m.setLoad(undefined);
    expect(m.$('.k-skel')).toBeNull();
    expect(m.$('.mn-rec__fail')).toBeNull();
    expect(m.texts('.mn-record .k-track__name')).toEqual(NAMES);
  });

  it('트랙 지도: 처음 나타나는 기록지(못 받음 → 다시 불러오기 → 받는 중)에서는 그려지고, 받는 중 → 채움에는 다 그린 꼴 그대로', () => {
    const failed = { state: 'failed', retry: () => {} } as const;
    const drawing = (): string[] => m.$$('.mn-record .k-track__road').map((el) => getComputedStyle(el).animationName);
    m.load = failed;
    m.menu.show('records');
    expect(drawing()).toEqual([]);
    m.setLoad(loading);
    expect(drawing()).toEqual(NAMES.map(() => 'k-track-draw'));
    m.setLoad(undefined);
    expect(drawing()).toEqual(NAMES.map(() => 'none'));
    expect(m.$$('.mn-record .k-track__road').map((el) => getComputedStyle(el).strokeDashoffset)).toEqual(NAMES.map(() => '0px'));
  });

  it('트랙 지도: 받은 답에 트랙이 늘면 새 트랙의 지도만 그려지고 이미 보이던 지도는 그대로', () => {
    const drawing = (): string[] => m.$$('.mn-record .k-track__road').map((el) => getComputedStyle(el).animationName);
    m.load = loading;
    m.menu.show('records');
    expect(drawing()).toEqual(NAMES.map(() => 'k-track-draw'));
    // 메뉴에서 고를 수 없는 트랙도 기록이 있으면 한 칸 더(맨 끝)
    m.race.add(raceAt('proving', 61240, lap));
    m.setLoad(undefined);
    expect(m.texts('.mn-record .k-track__name')).toEqual([...NAMES, '프루빙 그라운드']);
    expect(drawing()).toEqual([...NAMES.map(() => 'none'), 'k-track-draw']);
  });

  it('그린 것과 같은 상태로 알리면 다시 그리지 않는다 — 사본을 보는 중이면 보이는 값이 그대로일 때 그대로', () => {
    m.load = loading;
    m.menu.show('records');
    const skeleton = m.$('.mn-rec__sheet');
    m.setLoad(loading);
    expect(m.$('.mn-rec__sheet')).toBe(skeleton);
    m.setLoad(undefined);
    const sheet = m.$('.mn-rec__sheet');
    expect(sheet).not.toBe(skeleton);
    m.setLoad(undefined);
    expect(m.$('.mn-rec__sheet')).toBe(sheet);
  });

  it('다시 그릴 때는 조용히: 처음 그릴 때만 항목이 떠오르고(.k-enter), 받는 중 → 채움에는 진입 연출이 없다', () => {
    m.load = loading;
    m.menu.show('records');
    expect(m.$$('.mn-screen .k-enter').length).toBeGreaterThan(0);
    m.race.add(raceAt('coast', 83184, lap, { won: true }));
    m.setLoad(undefined);
    expect(m.$('.mn-record__v.k-num')!.textContent).toBe('1:23.184');
    expect(m.$$('.mn-screen .k-enter')).toHaveLength(0);
  });

  it('사본을 보는 중 답이 와 보이는 값이 바뀌면 조용히 채운다 — 목록 스크롤 · 포커스 자리 그대로, 포커스 판도 다시 떠오르지 않는다', async () => {
    for (const id of [...TRACK_IDS, 'proving']) m.race.add(raceAt(id, 83184, lap));
    // 낮은 화면: 다섯 칸이 다 들어가지 않는다(맨 아래 트랙의 기록 도전 줄로 가면 목록이 스크롤된다)
    m.host.style.inset = '0 0 auto 0';
    m.host.style.height = '460px';
    m.menu.show('records');
    for (const a of document.getAnimations()) a.finish();
    for (let i = 0; i < 5; i++) await press('{ArrowDown}');
    expect(m.focused()).toBe(m.$$('.mn-record__chal')[4]);
    const scrolled = m.$('.mn-rec__list')!.scrollTop;
    expect(scrolled).toBeGreaterThan(0);
    const sheet = m.$('.mn-rec__sheet');
    // 받기 알림이 와도 보이는 값이 같으면 그대로
    m.setLoad(undefined);
    expect(m.$('.mn-rec__sheet')).toBe(sheet);
    // 서버 답이 합쳐져 시험 트랙 최고 랩이 빨라졌다
    m.race.add(raceAt('proving', 60001, lap));
    m.setLoad(undefined);
    expect(m.$('.mn-rec__sheet')).not.toBe(sheet);
    expect(m.texts('.mn-record__v.k-num')).toEqual(['1:23.184', '1:23.184', '1:23.184', '1:23.184', '1:00.001']);
    expect(m.$('.mn-rec__list')!.scrollTop).toBe(scrolled);
    expect(m.focused()).toBe(m.$$('.mn-record__chal')[4]);
    expect(m.$$('.mn-screen .k-enter, .k-plate.k-enter')).toHaveLength(0);
    // 기록 도전 칸이 바뀌어도
    const again = m.$('.mn-rec__sheet');
    m.ghosts.submit(ghost({ trackId: 'proving' }));
    m.setLoad(undefined);
    expect(m.$('.mn-rec__sheet')).not.toBe(again);
    expect(m.$$('.mn-record__chal')[4]!.querySelector('.mn-record__chal-v.k-num')?.textContent).toBe('1:32.410');
  });

  it('사본을 보다 로그아웃하면(다른 탭 — 사본이 없어진다) 보던 기록 그대로 둔다', () => {
    m.race.add(raceAt('coast', 83184, lap));
    m.menu.show('records');
    const sheet = m.$('.mn-rec__sheet');
    m.guest = true;
    m.setLoad(undefined);
    expect(m.$('.mn-rec__sheet')).toBe(sheet);
    expect(m.$('.mn-record__v.k-num')!.textContent).toBe('1:23.184');
  });

  it('메뉴가 숨어 있으면(레이스 중) 다시 그리지 않는다 — 레이스 위에 메뉴가 뜨지 않게', () => {
    m.menu.show('records');
    const ctx = (m.menu as unknown as { ctx: MenuContext }).ctx;
    m.menu.hide();
    ctx.redraw();
    expect(m.menu.visible).toBe(false);
    expect(m.$('.mn-screen')).toBeNull();
  });

  it('기록 화면을 떠나면 듣지 않는다(다시 그릴 때는 새 화면이 이어 듣는다)', async () => {
    m.load = loading;
    // 듣지 않는 화면(설정)에서 연다 — 메인도 「다음 레이스」 카드 때문에 듣는다
    m.menu.show('settings');
    m.menu.go('records');
    expect(m.loadListeners.size).toBe(1);
    m.setLoad(undefined);
    expect(m.loadListeners.size).toBe(1);
    await press('{Escape}');
    expect(m.screen()).toBe('settings');
    expect(m.loadListeners.size).toBe(0);
  });
});
