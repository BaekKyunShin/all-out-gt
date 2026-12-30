// 조작 안내 폭 시험이 게임과 같은 글꼴·상자 규칙으로 재도록 싣는다.
import '../styles/fonts';
import '../styles/global.css';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { SaveStore } from '../../save/store';
import { Menu, type MenuHandlers } from '../menu/Menu';
import { CinemaOverlay } from './Cinema';
import { ControlsHint } from './ControlsHint';
import { Hud } from './Hud';

let host: HTMLDivElement;
const q = <T extends Element = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;

beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:relative;width:1280px;height:720px';
  document.body.appendChild(host);
});

afterEach(() => {
  host.remove();
});

describe('연출 층(레터박스·타이틀·검은 화면)', () => {
  it('레터박스 두께와 검은 화면을 그대로 그린다', () => {
    const c = new CinemaOverlay(host);
    c.update({ letterbox: 1, title: 0, fade: 0.5, skippable: true });
    expect(q('.cine__bar--top').style.transform).toBe('scaleY(1)');
    expect(q('.cine__bar--bottom').style.transform).toBe('scaleY(1)');
    expect(q('.cine__fade').style.opacity).toBe('0.5');
    expect(q('.cine-skip').classList.contains('is-on')).toBe(true);
    c.update({ letterbox: 0, title: 0, fade: 0, skippable: false });
    expect(q('.cine__bar--top').style.transform).toBe('scaleY(0)');
    expect(q('.cine-skip').classList.contains('is-on')).toBe(false);
  });

  it('눈 오는 날의 타이틀 카드는 가림막이 제목 끝을 지나서까지 넓다(흰 눈밭 위에서도 읽힌다)', () => {
    const c = new CinemaOverlay(host);
    const wide = (weather: 'clear' | 'snow'): number => {
      c.setTitle({ name: 'Alps Valley Circuit', nameKo: '알프스 밸리 서킷', lengthKm: 3.7, laps: 3, cars: 8, timeOfDay: 'day', weather });
      return parseFloat(getComputedStyle(q('.cine-title'), '::before').width);
    };
    const [clear, snow] = [wide('clear'), wide('snow')];
    expect(snow).toBeGreaterThan(clear * 1.3);
    expect(snow * 0.8).toBeGreaterThan(q('.cine-title__name').getBoundingClientRect().right);
    expect(wide('clear')).toBe(clear);
  });

  it('타이틀 카드: 트랙 이름·시간대·날씨, 0.5를 넘으면 나타난다', () => {
    const c = new CinemaOverlay(host);
    c.setTitle({ name: 'Neo City Circuit', nameKo: '네오 시티 서킷', lengthKm: 3.36, laps: 3, cars: 8, timeOfDay: 'sunset', weather: 'rain' });
    const card = q('.cine-title');
    expect(card.textContent).toContain('Neo City Circuit');
    expect(card.textContent).toContain('네오 시티 서킷');
    expect(card.textContent).toContain('노을');
    expect(card.textContent).toContain('비');
    expect(card.textContent).toContain('3.4');
    c.update({ letterbox: 1, title: 0.6, fade: 0, skippable: true });
    expect(card.classList.contains('is-on')).toBe(true);
    c.update({ letterbox: 1, title: 0.2, fade: 0, skippable: true });
    expect(card.classList.contains('is-on')).toBe(false);
  });

  it('결승 자막: 1위는 금색과 WINNER, 축하 색종이를 뿌리고 clear로 모두 걷는다', () => {
    const c = new CinemaOverlay(host);
    c.showFinish(1, 8, '4:32.118', '1:28.402');
    const cap = q('.cine-cap');
    expect(cap.classList.contains('is-gold')).toBe(true);
    expect(q('.cine-cap__place').textContent).toBe('1위/8WINNER');
    // 「위」까지 순위의 색(금색)이다.
    expect(getComputedStyle(q('.cine-cap__unit')).color).toBe(getComputedStyle(q('.cine-cap__place')).color);
    expect(cap.textContent).toContain('4:32.118');
    c.celebrate(1);
    const pieces = host.querySelectorAll('.cine-confetti__piece').length;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) expect(pieces).toBeGreaterThan(20);
    c.clear();
    expect(host.querySelectorAll('.cine-confetti__piece')).toHaveLength(0);
    expect(cap.classList.contains('is-on')).toBe(false);
  });

  it.skipIf(matchMedia('(prefers-reduced-motion: reduce)').matches)('1위의 색종이는 처음에 쏟아진 뒤 결과표가 뜰 때(2.6초)까지 위에서 이어지고, 8초 안에 끝난다', () => {
    const c = new CinemaOverlay(host);
    c.celebrate(1);
    const times = [...host.querySelectorAll('.cine-confetti__piece')].map((p) => p.getAnimations()[0]!.effect!.getComputedTiming());
    const starts = times.map((t) => t.delay as number), ends = times.map((t) => t.endTime as number);
    expect(starts.filter((ms) => ms < 700).length).toBeGreaterThan(60);
    for (const from of [700, 1300, 1900]) expect(starts.filter((ms) => ms >= from && ms < from + 700).length).toBeGreaterThan(15);
    expect(Math.max(...starts)).toBeLessThanOrEqual(2600);
    expect(Math.max(...ends)).toBeLessThan(8000);
    c.clear();
  });

  it('결승 자막의 최고 랩 라벨은 한글, 순위 낱말은 영어 그대로', () => {
    const c = new CinemaOverlay(host);
    c.showFinish(2, 8, '4:32.118', '1:28.402');
    const cap = q('.cine-cap');
    expect(cap.textContent).toContain('최고 랩');
    expect(cap.textContent).not.toContain('BEST LAP');
    expect(cap.textContent).toContain('FINISH');
    expect(cap.textContent).toContain('2ND PLACE');
    expect(cap.textContent).toContain('1:28.402');
  });

  it('4위 이하는 축하 없이 순위만', () => {
    const c = new CinemaOverlay(host);
    c.showFinish(5, 8, '4:40.000');
    expect(q('.cine-cap__place').textContent).toBe('5위/8');
    expect(q('.cine-cap').className).not.toMatch(/is-(gold|silver|bronze)/);
    c.celebrate(5);
    expect(host.querySelectorAll('.cine-confetti__piece')).toHaveLength(0);
  });
});

describe('조작 안내 키캡', () => {
  /** 줄(.keys)마다 [키캡들, 설명] 목록. */
  const rows = (): [string[], string][][] =>
    [...host.querySelectorAll('.ctl-hint .keys')].map((row) =>
      [...row.querySelectorAll('.keys__item')].map((it) => [
        [...it.querySelectorAll('kbd')].map((k) => k.textContent ?? ''),
        it.querySelector('.keys__label')!.textContent ?? '',
      ]),
    );
  const px = (el: Element): number => parseFloat(getComputedStyle(el).fontSize);

  it('키캡을 만들고 켜고 끈다', () => {
    const hint = new ControlsHint(host);
    expect(hint.visible).toBe(false);
    hint.setVisible(true);
    expect(q('.ctl-hint').classList.contains('is-on')).toBe(true);
    hint.setVisible(false);
    expect(q('.ctl-hint').classList.contains('is-on')).toBe(false);
  });

  it('1280×720에서도 운전 키 줄이 한 줄에 들어간다(계기·미니맵과 겹치지 않는 폭 안에서)', async () => {
    const before = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1280, 720);
    try {
      const wide = document.createElement('div');
      wide.style.cssText = 'position:fixed;inset:0';
      document.body.appendChild(wide);
      const hint = new ControlsHint(wide);
      hint.setLayout('normal');
      await document.fonts.ready;
      const tops = [...wide.querySelectorAll('.keys--main .keys__item')].map((el) => Math.round(el.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
      // 「누르는 동안」·「드리프트로 채우는」은 「드리프트」·「부스트」 위에 작게 얹는다 — 두 줄이어도 키캡보다 높지 않다(줄이 두꺼워지지 않게).
      for (const [key, over] of [['Space', '누르는 동안'], ['Shift', '드리프트로 채우는']] as const) {
        const item = [...wide.querySelectorAll('.keys--main .keys__item')].find((el) => el.textContent?.startsWith(key))!;
        const [cap, label, lead] = ['.keys__cap', '.keys__label', '.keys__lead'].map((s) => item.querySelector(s)!.getBoundingClientRect());
        expect(item.querySelector('.keys__lead')!.textContent).toBe(over);
        expect(label!.height).toBeLessThanOrEqual(cap!.height);
        expect(lead!.bottom).toBeLessThan(label!.bottom - 8);
        expect(px(item.querySelector('.keys__lead')!)).toBeGreaterThanOrEqual(11);
      }
      // 판이 미니맵(왼쪽)과 계기(오른쪽)의 자리를 넘지 않는다
      const box = wide.querySelector('.ctl-hint')!.getBoundingClientRect();
      expect(box.width).toBeLessThanOrEqual(1280 - 800 * (1280 / 1920) + 1);
      wide.remove();
    } finally {
      await page.viewport(before.width, before.height);
    }
  });

  it('카운트다운용 큰 배치(big)는 가운데에 더 크게, 보통 배치는 아래에', () => {
    const hint = new ControlsHint(host);
    const el = q('.ctl-hint');
    el.style.transition = 'none';
    hint.setLayout('normal');
    expect(hint.visible).toBe(true);
    const normal = el.getBoundingClientRect();
    hint.setLayout('big');
    expect(hint.visible).toBe(true);
    expect(el.classList.contains('is-big')).toBe(true);
    const big = el.getBoundingClientRect();
    const box = host.getBoundingClientRect();
    expect(big.width).toBeGreaterThan(normal.width * 1.25);
    expect(Math.abs((big.top + big.bottom) / 2 - (box.top + box.bottom) / 2)).toBeLessThan(box.height * 0.08);
    expect(normal.bottom).toBeGreaterThan(box.bottom - box.height * 0.15);
    hint.setLayout('off');
    expect(hint.visible).toBe(false);
    expect(el.classList.contains('is-big')).toBe(false);
  });

  it('막혔거나 거꾸로 달리면 같은 판에 그때 누를 키만 남기고, 끝나면 원래 두 줄로 돌아온다', () => {
    const hint = new ControlsHint(host), el = q('.ctl-hint');
    el.style.transition = 'none';
    /** 지금 보이는 칸: [키, 설명]. */
    const shown = (): string[] => [...el.querySelectorAll<HTMLElement>('.keys__item')].filter((i) => i.offsetParent).map((i) => i.textContent!);
    hint.setLayout('normal');
    const both = shown(), wide = el.getBoundingClientRect();
    expect(both).toHaveLength(9);
    hint.setLayout('stuck');
    expect(hint.visible).toBe(true);
    expect(shown()).toEqual(['R트랙으로 복귀', '↓후진']);
    // 새 판이 아니라 같은 판이다: 자리는 그대로이고 좁아지기만 한다. 글자는 운전 키 줄처럼 크다.
    const small = el.getBoundingClientRect(), caps = [...el.querySelectorAll<HTMLElement>('.keys__label')].filter((i) => i.offsetParent);
    expect(small.bottom).toBeCloseTo(wide.bottom, 0);
    expect((small.left + small.right) / 2).toBeCloseTo((wide.left + wide.right) / 2, 0);
    expect(small.width).toBeLessThan(wide.width * 0.7);
    expect(px(caps[0]!)).toBeGreaterThanOrEqual(16);
    hint.setLayout('wrong');
    expect(shown()).toEqual(['R트랙으로 복귀']);
    // 걷히는 동안 두 줄짜리 안내가 비치지 않는다
    hint.setLayout('off');
    expect(hint.visible).toBe(false);
    expect(shown()).toEqual(['R트랙으로 복귀']);
    hint.setLayout('normal');
    expect(shown()).toEqual(both);
    hint.setLayout('big');
    expect(shown()).toEqual(both);
  });

  // 사용자 피드백(2026-12-02): 안내가 작고, 「핸드브레이크」「복귀」 같은 말이 어색하다 → 쉬운 말, 주행 키는 크게.
  it('위 줄은 운전 키, 아래 줄은 나머지 — 쉬운 말로', () => {
    new ControlsHint(host);
    expect(rows()).toEqual([
      [
        [['↑'], '가속'],
        [['↓'], '브레이크·후진'],
        [['←', '→'], '방향 전환'],
        [['Space'], '누르는 동안 드리프트'],
        [['Shift'], '드리프트로 채우는 부스트'],
      ],
      [
        [['C'], '시점 바꾸기'],
        [['R'], '트랙으로 복귀'],
        [['Esc'], '일시정지'],
        [['H'], '안내 숨기기'],
      ],
    ]);
  });

  // 사용자 제안(2026-12-03): 전체 화면 F도 레이스 처음 뜨는 안내에 — 위 줄(운전 키) 말고 아래 줄 끝에(메뉴 조작 안내 줄처럼).
  it('전체 화면을 지원하면 아래 줄 끝에 F 전체 화면, 아니면 없다', () => {
    new ControlsHint(host, { fullscreen: true });
    const [main, sub] = rows();
    expect(main!.some(([keys]) => keys.includes('F'))).toBe(false);
    expect(sub!.at(-1)).toEqual([['F'], '전체 화면']);
    host.replaceChildren();
    new ControlsHint(host, { fullscreen: false });
    expect(rows().flat().some(([keys]) => keys.includes('F'))).toBe(false);
  });

  it('1280×720에서 F까지 넣은 아래 줄도 한 줄에 들어간다', async () => {
    const before = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1280, 720);
    try {
      const wide = document.createElement('div');
      wide.style.cssText = 'position:fixed;inset:0';
      document.body.appendChild(wide);
      const hint = new ControlsHint(wide, { fullscreen: true });
      hint.setLayout('normal');
      await document.fonts.ready;
      const tops = [...wide.querySelectorAll('.keys--sub .keys__item')].map((el) => Math.round(el.getBoundingClientRect().top));
      expect(tops).toHaveLength(5);
      expect(new Set(tops).size).toBe(1);
      wide.remove();
    } finally {
      await page.viewport(before.width, before.height);
    }
  });

  it('운전 키 줄은 예전 한 줄(설명 14·키캡 12 단위)보다 크고, 아래 줄보다 크다', () => {
    new ControlsHint(host);
    const [main, extra] = [...host.querySelectorAll('.ctl-hint .keys')];
    const mainLabel = px(main!.querySelector('.keys__label')!);
    const extraLabel = px(extra!.querySelector('.keys__label')!);
    expect(mainLabel).toBeGreaterThanOrEqual(16);
    expect(mainLabel).toBeGreaterThan(extraLabel * 1.15);
    const capH = (row: Element): number => row.querySelector('.keys__cap')!.getBoundingClientRect().height;
    expect(capH(main!)).toBeGreaterThan(capH(extra!) * 1.25);
  });
});

describe('HUD 출발 신호등·결과표', () => {
  let hud: Hud;
  beforeEach(() => {
    hud = new Hud(host);
  });
  afterEach(() => hud.dispose());

  it('카운트다운 중에만 보이고, 3D 신호등이 화면에 보이면 흐리게 숨긴다', () => {
    hud.setStart(0, false, 1 / 60);
    expect(q('.hud-lights').hidden).toBe(true);
    hud.setStart(3, true, 1 / 60);
    expect(q('.hud-lights').hidden).toBe(false);
    expect(host.querySelectorAll('.hud-lights__lamp.is-on')).toHaveLength(3);
    expect(q('.hud-lights').classList.contains('is-subtle')).toBe(false);
    hud.setStart(3, true, 1 / 60, true);
    expect(q('.hud-lights').classList.contains('is-subtle')).toBe(true);
  });

  it('신호등이 모두 꺼지면 GO를 잠깐 보이고, 새 레이스면 지운다', () => {
    hud.setStart(5, true, 1 / 60);
    hud.setStart(0, false, 1 / 60);
    expect(q('.hud-lights__go').hidden).toBe(false);
    hud.resetStart();
    expect(q('.hud-lights__go').hidden).toBe(true);
    hud.setStart(0, false, 1 / 60);
    expect(q('.hud-lights__go').hidden).toBe(true);
  });

  it('결과표: 큰 순위, 1위와의 차, 전체 최고 랩 표시, 상위 3위 색', () => {
    hud.showResults(
      [
        { position: 1, name: 'A', timeMs: 270_000, bestLapMs: 88_000, isPlayer: false },
        { position: 2, name: 'Me', timeMs: 271_234, bestLapMs: 87_500, isPlayer: true },
        { position: 3, name: 'C', isPlayer: false },
      ],
      'RACE RESULT',
      { position: 2, total: 3, subtitle: '네오 시티 서킷 · 3랩' },
    );
    expect(host.querySelectorAll('.hud-results__row')).toHaveLength(3);
    expect(q('.hud-results').classList.contains('is-silver')).toBe(true);
    expect(q('.hud-results__place').textContent).toBe('2위/3');
    const times = [...host.querySelectorAll('.hud-results__time')].map((e) => e.textContent);
    expect(times).toEqual(['4:30.000', '+1.234', 'DNF']);
    expect(q('.hud-results__row.is-player .hud-results__best').classList.contains('is-fastest')).toBe(true);
  });

  it('결과표 제목: 4위 아래는 한글 기본 제목, 상위 3위는 영어 낱말', () => {
    const row = { position: 1, name: 'A', timeMs: 270_000, bestLapMs: 88_000, isPlayer: true };
    hud.showResults([row], undefined, { position: 4, total: 8 });
    expect(q('.hud-results__title').textContent).toBe('레이스 결과');
    hud.showResults([row], undefined, { position: 1, total: 8 });
    expect(q('.hud-results__title').textContent).toBe('VICTORY');
    hud.showResults([row]);
    expect(q('.hud-results__title').textContent).toBe('레이스 결과');
  });

  it('결과표 이름 칸: 모든 줄이 띠 + 드라이버 칸 + 작은 차 이름 — 내 줄은 드라이버 칸에 "나", 띠는 판에 맞는 색', () => {
    hud.showResults(
      [
        { position: 1, name: 'Nissan GT-R NISMO', driver: 'Kai Velasco', tag: 'VEL', color: 'rgb(255, 128, 0)', timeMs: 270_000, bestLapMs: 88_000, isPlayer: false },
        { position: 2, name: 'Porsche 911 GT3 RS', driver: 'Me', tag: 'YOU', color: 'rgb(1, 2, 3)', timeMs: 271_234, bestLapMs: 87_500, isPlayer: true },
        { position: 3, name: 'Nissan GT-R NISMO', tag: 'NOV', color: '#0b3d91', timeMs: 272_000, isPlayer: false },
        { position: 4, name: 'Audi R8 V10 performance', timeMs: 273_000, isPlayer: false },
      ],
      undefined,
      { position: 2, total: 4 },
    );
    const cells = [...host.querySelectorAll<HTMLElement>('.hud-results__name')];
    const el = (i: number, cls: string): HTMLElement | null => cells[i]!.querySelector<HTMLElement>(`.hud-results__${cls}`);
    const part = (i: number, cls: string): string | undefined => el(i, cls)?.textContent ?? undefined;
    expect(cells.every((c) => c.classList.contains('is-driver'))).toBe(true);
    expect([part(0, 'driver'), part(0, 'car')]).toEqual(['Kai Velasco', 'Nissan GT-R NISMO']);
    expect(getComputedStyle(el(0, 'team')!).backgroundColor).toBe('rgb(255, 128, 0)');
    // 내 줄도 같은 열 구조: 드라이버 칸에 "나", 차 이름은 차 칸에. 띠는 팀 색이 아니라 흰 판 위에서 보이는 먹색이다.
    expect([part(1, 'driver'), part(1, 'car')]).toEqual(['나', 'Porsche 911 GT3 RS']);
    expect(getComputedStyle(el(1, 'team')!).backgroundColor).toBe('rgb(11, 13, 17)');
    // 이름이 없으면 약칭. 어두운 팀 색(남색)은 밝혀서 칠한다.
    expect([part(2, 'driver'), part(2, 'car')]).toEqual(['NOV', 'Nissan GT-R NISMO']);
    expect(getComputedStyle(el(2, 'team')!).backgroundColor).not.toBe('rgb(11, 61, 145)');
    // 드라이버 정보가 없는 줄: 드라이버 칸은 비고 띠도 없다. 차 이름은 차 칸에.
    expect([part(3, 'driver'), part(3, 'car')]).toEqual(['', 'Audi R8 V10 performance']);
    expect(el(3, 'team')).toBeNull();
    expect(q('.hud-results__cols').textContent).toContain('드라이버');
  });

  it('결과표의 열이 줄마다 같은 자리에 선다: 드라이버 칸·차 칸·띠가 내 줄과 상대 줄에서 어긋나지 않는다', () => {
    hud.showResults(
      [
        { position: 1, name: 'Porsche Taycan Turbo GT', driver: 'K. Carter', color: '#00a19c', timeMs: 81_989, bestLapMs: 81_981, isPlayer: false },
        { position: 2, name: 'Audi R8 V10 performance', driver: 'B. Mitchell', color: '#5b2a86', timeMs: 85_189, bestLapMs: 85_154, isPlayer: false },
        { position: 3, name: 'Nissan GT-R NISMO', driver: 'O. Fairlight', color: '#1f7a3a', timeMs: 85_722, bestLapMs: 85_603, isPlayer: false },
        { position: 4, name: 'Porsche 911 GT3 RS', timeMs: 86_256, bestLapMs: 86_243, isPlayer: true },
      ],
      undefined,
      { position: 4, total: 4 },
    );
    // 줄이 미끄러져 들어오는 연출을 끝낸 자리에서 잰다.
    for (const a of document.getAnimations()) a.finish();
    const lefts = (sel: string): number[] => [...host.querySelectorAll<HTMLElement>(sel)].map((e) => Math.round(e.getBoundingClientRect().left));
    const same = (list: number[]): boolean => list.length === 4 && new Set(list).size === 1;
    expect(same(lefts('.hud-results__driver'))).toBe(true);
    expect(same(lefts('.hud-results__car'))).toBe(true);
    expect(same(lefts('.hud-results__team'))).toBe(true);
    // 차 칸은 가장 긴 드라이버 이름 뒤에서 시작한다(겹치지 않는다).
    const longest = Math.max(...[...host.querySelectorAll<HTMLElement>('.hud-results__driver')].map((e) => e.getBoundingClientRect().right));
    expect(lefts('.hud-results__car')[0]!).toBeGreaterThanOrEqual(Math.round(longest));
    // 차 이름은 줄마다 같은 크기·같은 굵기다(내 줄만 굵지 않다).
    const cars = [...host.querySelectorAll<HTMLElement>('.hud-results__car')].map((e) => getComputedStyle(e));
    expect(new Set(cars.map((c) => c.fontWeight)).size).toBe(1);
    expect(new Set(cars.map((c) => c.fontSize)).size).toBe(1);
    // 머리줄의 "드라이버 · 차"는 드라이버 칸과 같은 자리에서 시작하고, 기록·최고 랩 칸의 오른쪽 끝도 표와 맞는다.
    const heads = [...q('.hud-results__cols').children].map((c) => c.getBoundingClientRect());
    expect(Math.round(heads[1]!.left)).toBe(lefts('.hud-results__driver')[0]);
    const rights = (sel: string): number[] => [...host.querySelectorAll<HTMLElement>(sel)].map((e) => Math.round(e.getBoundingClientRect().right));
    expect(new Set([...rights('.hud-results__time'), Math.round(heads[2]!.right)]).size).toBe(1);
    expect(new Set([...rights('.hud-results__best'), Math.round(heads[3]!.right)]).size).toBe(1);
  });

  it('드라이버 정보가 없는 결과표는 지금처럼 차 이름 칸', () => {
    hud.showResults([{ position: 1, name: 'A', timeMs: 270_000, isPlayer: true }], undefined, { position: 1, total: 1 });
    expect([...q('.hud-results__cols').children].map((c) => c.textContent)).toEqual(['순위', '차', '기록', '최고 랩']);
  });

  it('결과표가 뜨면 레터박스를 걷고, 닫으면 돌려놓는다(아래 조작 안내 줄을 가리지 않게)', () => {
    const c = new CinemaOverlay(host);
    c.update({ letterbox: 0.55, title: 0, fade: 0, skippable: false });
    const bars = [q('.cine__bar--top'), q('.cine__bar--bottom')];
    const scale = (bar: HTMLElement): number => {
      // 걷히는 전환이 끝난 값을 본다(스타일을 한 번 읽어야 전환이 시작된다).
      void getComputedStyle(bar).transform;
      for (const a of bar.getAnimations()) a.finish();
      return new DOMMatrix(getComputedStyle(bar).transform).d;
    };
    for (const bar of bars) expect(scale(bar)).toBeCloseTo(0.55);
    hud.showResults([{ position: 1, name: 'A', timeMs: 270_000, isPlayer: true }], undefined, { position: 1, total: 1 });
    for (const bar of bars) expect(scale(bar)).toBe(0);
    hud.hideResults();
    for (const bar of bars) expect(scale(bar)).toBeCloseTo(0.55);
  });

  it('연출 중에는 결과표만 남기고 주행 HUD를 걷는다', () => {
    hud.setCinema(true);
    expect(q('.hud').classList.contains('is-cinema')).toBe(true);
    hud.setCinema(false);
    expect(q('.hud').classList.contains('is-cinema')).toBe(false);
  });
});

describe('건너뛰기 안내 — 조작 안내 줄과 같은 자리', () => {
  const initialViewport = { width: window.innerWidth, height: window.innerHeight };
  let menu: Menu | null = null;

  afterEach(() => {
    menu?.hide();
    menu = null;
  });
  afterAll(() => page.viewport(initialViewport.width, initialViewport.height));

  /** 화면을 꽉 채운 연출 층 + 결과 화면의 조작 안내 줄(같은 자리인지 견줄 기준). */
  async function stage(width: number, height: number): Promise<void> {
    await page.viewport(width, height);
    host.style.cssText = 'position:fixed;inset:0';
    const c = new CinemaOverlay(host);
    c.setTitle({ name: 'Neo City Circuit', nameKo: '네오 시티 서킷', lengthKm: 3.36, laps: 3, cars: 8, timeOfDay: 'sunset', weather: 'clear' });
    c.update({ letterbox: 1, title: 1, fade: 0, skippable: true });
    const noop = (): void => {};
    const handlers: MenuHandlers = { preview: noop, start: noop, startChallenge: noop, restart: noop, backToMenu: noop, resume: noop, canPause: () => false, pause: noop, stage: noop, previewConditions: noop, previewTrack: noop };
    menu = new Menu(host, new SaveStore(null), handlers);
    menu.show('results');
  }

  it('왼쪽 정렬선, 조작 안내 줄과 같은 높이에 같은 키캡으로 선다', async () => {
    await stage(1280, 720);
    const key = q('.cine-skip kbd');
    const ref = q('.mn-bar .k-key');
    const [a, b] = [key.getBoundingClientRect(), ref.getBoundingClientRect()];
    expect(Math.round(a.left)).toBe(Math.round(b.left));
    expect(Math.round(a.left)).toBe(Math.round(q('.cine-title').getBoundingClientRect().left));
    expect(Math.abs(a.bottom - b.bottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(0.5);
    const look = (el: HTMLElement): string[] => {
      const cs = getComputedStyle(el);
      return [cs.borderRadius, cs.boxShadow, cs.backgroundColor, cs.fontSize, cs.fontWeight, cs.fontFamily, cs.minWidth, cs.paddingLeft, cs.color];
    };
    expect(look(key)).toEqual(look(ref));
  });

  it.each([
    ['16:9', 1280, 720],
    ['21:9', 1680, 720],
    ['4:3', 1024, 768],
  ])('타이틀 카드와 겹치지 않는다(%s)', async (_name, width, height) => {
    await stage(width, height);
    const skip = q('.cine-skip').getBoundingClientRect();
    const title = q('.cine-title').getBoundingClientRect();
    expect(skip.top - title.bottom).toBeGreaterThanOrEqual(16);
    // 화면 밖으로 나가지 않는다.
    expect(skip.bottom).toBeLessThan(height);
    expect(title.top).toBeGreaterThan(0);
  });
});
