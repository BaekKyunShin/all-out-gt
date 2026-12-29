// 순위 숫자 폭 시험이 실제 넓은 글꼴(숫자 폭이 제각각)로 재도록 싣는다.
import '@fontsource-variable/zalando-sans-semiexpanded/wght.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hud, type StandingRow } from './Hud';
import { rpmFraction, tachScale } from './gauge';
import type { HudState, MinimapMarker } from './types';

const DT = 1 / 60;

function state(over: Partial<HudState> = {}): HudState {
  return {
    speedKmh: 0,
    gear: 1,
    rpm: 900,
    idleRpm: 900,
    redlineRpm: 8000,
    electric: false,
    limiter: false,
    nitro: 1,
    nitroActive: false,
    gLong: 0,
    gLat: 0,
    drifting: false,
    driftAngleDeg: 0,
    lap: 1,
    totalLaps: 3,
    lapTimeMs: 0,
    ...over,
  };
}

function circle(n: number, r: number): { xs: number[]; zs: number[] } {
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i < n; i++) {
    xs.push(Math.cos((i / n) * Math.PI * 2) * r);
    zs.push(Math.sin((i / n) * Math.PI * 2) * r);
  }
  return { xs, zs };
}

let host: HTMLDivElement;
let hud: Hud;
const q = <T extends Element = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const text = (sel: string): string => q(sel).textContent ?? '';
const has = (sel: string, cls: string): boolean => q(sel).classList.contains(cls);

beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:relative;width:1280px;height:720px';
  document.body.appendChild(host);
  hud = new Hud(host);
});

afterEach(() => {
  hud.dispose();
  host.remove();
});

describe('Hud readouts', () => {
  it('shows speed, gear and the current lap', () => {
    hud.update(state({ speedKmh: 187.6, gear: 4, lap: 2, totalLaps: 3, lapTimeMs: 83456 }), [], DT);
    expect(text('.hud-speed__lead')).toBe('');
    expect(text('.hud-speed__value')).toBe('188');
    expect(text('.hud-gear')).toBe('4');
    expect(text('.hud-lap__count')).toBe('2');
    expect(text('.hud-lap__total')).toBe('/3');
    expect(text('.hud-lap__time')).toBe('1:23.456');
  });

  it('dims the leading zeros of a low speed', () => {
    hud.update(state({ speedKmh: 48 }), [], DT);
    expect(text('.hud-speed__lead')).toBe('0');
    expect(text('.hud-speed__value')).toBe('48');
  });

  it('shows best and last laps, with placeholders before the first lap is done', () => {
    hud.update(state(), [], DT);
    expect(text('.hud-lap__best')).toBe('--:--.---');
    expect(text('.hud-lap__last')).toBe('--:--.---');
    expect(has('.hud-lap__best', 'is-empty')).toBe(true);
    hud.update(state({ bestLapMs: 81002, lastLapMs: 82410 }), [], DT);
    expect(text('.hud-lap__best')).toBe('1:21.002');
    expect(text('.hud-lap__last')).toBe('1:22.410');
    expect(has('.hud-lap__best', 'is-empty')).toBe(false);
    expect(has('.hud-lap__last', 'is-empty')).toBe(false);
  });

  it('hides the position block until a position is known', () => {
    hud.update(state(), [], DT);
    expect(q('.hud-pos').hidden).toBe(true);
    hud.update(state({ position: 1, totalCars: 8 }), [], DT);
    expect(q('.hud-pos').hidden).toBe(false);
    expect(text('.hud-pos__value')).toBe('1');
    expect(text('.hud-pos__total')).toBe('/8');
    // 「P1」이 아니라 「1위」 — 처음 보는 사람도 바로 읽는다(사용자 결정 2026-12-23).
    expect(text('.hud-pos')).toBe('1위/8');
  });

  it('colours the live delta by sign and hides it without a delta', () => {
    hud.update(state(), [], DT);
    expect(q('.hud-delta').hidden).toBe(true);
    hud.update(state({ deltaMs: -420 }), [], DT);
    expect(q('.hud-delta').hidden).toBe(false);
    expect(text('.hud-delta')).toBe('−0.42');
    expect(has('.hud-delta', 'is-ahead')).toBe(true);
    hud.update(state({ deltaMs: 1200 }), [], DT);
    expect(has('.hud-delta', 'is-behind')).toBe(true);
    expect(has('.hud-delta', 'is-ahead')).toBe(false);
    // 비교할 기록이 비어 NaN이 와도 이상한 글자를 내보이지 않는다.
    hud.update(state({ deltaMs: Number.NaN }), [], DT);
    expect(q('.hud-delta').hidden).toBe(true);
  });

  it('shows the drift tag only while drifting', () => {
    hud.update(state(), [], DT);
    expect(has('.hud-drift', 'is-on')).toBe(false);
    hud.update(state({ drifting: true, driftAngleDeg: -33.6 }), [], DT);
    expect(has('.hud-drift', 'is-on')).toBe(true);
    expect(text('.hud-drift__angle')).toBe('34°');
  });

  it('fills the nitro arc and marks it active while boosting', () => {
    hud.update(state({ nitro: 0.5, nitroActive: true }), [], DT);
    expect(q('.hud-nitro__fill').getAttribute('stroke-dasharray')).toBe('500 1000');
    expect(has('.hud-nitro', 'is-active')).toBe(true);
    hud.update(state({ nitro: 0.25, nitroActive: false }), [], DT);
    expect(q('.hud-nitro__fill').getAttribute('stroke-dasharray')).toBe('250 1000');
    expect(has('.hud-nitro', 'is-active')).toBe(false);
  });
});

// 사용자 피드백(2026-12-02): 게이지가 잘 안 보인다 → 시안 6개 중 ③-b(계기 왼쪽을 따라 휜 세로 호 + 이름표).
describe('부스트 게이지', () => {
  it('이름표: 남은 양(%), 「부스트」, 쓰는 키 Shift', () => {
    hud.update(state({ nitro: 0.734 }), [], DT);
    expect(text('.hud-boost__pct')).toBe('73%');
    expect(text('.hud-boost__label')).toBe('부스트');
    expect(text('.hud-boost kbd')).toBe('Shift');
    hud.update(state({ nitro: 1 }), [], DT);
    expect(text('.hud-boost__pct')).toBe('100%');
    hud.update(state({ nitro: 0 }), [], DT);
    expect(text('.hud-boost__pct')).toBe('0%');
    expect(has('.hud-boost', 'is-empty')).toBe(true);
  });

  it('호는 계기 아래 틈이 아니라 계기 왼쪽 바깥에 세로로 서 있다', () => {
    hud.update(state({ nitro: 0.5 }), [], DT);
    const dial = q('.hud-tach').getBoundingClientRect();
    const arc = q('.hud-nitro').getBoundingClientRect();
    expect(arc.left).toBeLessThan(dial.left);
    expect(arc.right).toBeLessThan(dial.left + dial.width * 0.3);
    expect(arc.height).toBeGreaterThan(dial.height * 0.6);
  });

  // 이름표를 계기 밖(왼쪽 아래)에 두면 1280 화면에서 조작 안내와 맞닿는다 → 비어 있는 계기 아래 틈(기어 칸 밑)에.
  it('이름표는 계기 안 아래 틈 — 기어 칸 밑, 가운데', () => {
    hud.update(state({ nitro: 0.5 }), [], DT);
    const dial = q('.hud-tach').getBoundingClientRect();
    const gear = q('.hud-gear').getBoundingClientRect();
    const tag = q('.hud-boost').getBoundingClientRect();
    expect(tag.top).toBeGreaterThanOrEqual(gear.bottom);
    expect(tag.bottom).toBeLessThanOrEqual(dial.bottom);
    expect(Math.abs((tag.left + tag.right) / 2 - (dial.left + dial.right) / 2)).toBeLessThan(2);
  });

  it('드리프트 딱지·슬립스트림 표시는 부스트 호 바깥으로 비켜 선다', () => {
    hud.update(state({ drifting: true, driftAngleDeg: 30, slipstream: 0.7 }), [], DT);
    const arc = q('.hud-nitro').getBoundingClientRect();
    expect(q('.hud-drift').getBoundingClientRect().right).toBeLessThanOrEqual(arc.left);
    expect(q('.hud-ss').getBoundingClientRect().right).toBeLessThanOrEqual(arc.left);
  });
});

describe('Hud 글자 규칙(정보 라벨은 한글, 관례 기호는 영어)', () => {
  it('랩·최고·직전 라벨은 한글이고 자간이 없다', () => {
    hud.update(state(), [], DT);
    const labels = [...host.querySelectorAll<HTMLElement>('.hud-lap .hud-k')];
    expect(labels.map((l) => l.textContent)).toEqual(['랩', '최고', '직전']);
    for (const l of labels) expect(parseFloat(getComputedStyle(l).letterSpacing) || 0).toBe(0);
  });

  it('단위 km/h는 영어 그대로', () => {
    expect(text('.hud-speed__unit')).toBe('km/h');
  });
});

describe('Hud 순위 배지', () => {
  it('순위 숫자가 바뀌어도 칸 폭과 자리가 그대로다', async () => {
    // 글꼴 파일을 못 읽는 환경(작업 트리의 node_modules 링크)에서는 대체 글꼴로 같은 성질을 잰다.
    await document.fonts.load('700 40px "Zalando Sans SemiExpanded Variable"', '12345678').catch(() => undefined);
    const widths = new Set<number>();
    const lefts = new Set<number>();
    for (let p = 1; p <= 8; p++) {
      hud.update(state({ position: p, totalCars: 8 }), [], DT);
      // 숫자가 구르는 연출(transform)이 끝난 자리를 잰다.
      for (const a of q('.hud-pos').getAnimations({ subtree: true })) a.finish();
      const r = q('.hud-pos__value').getBoundingClientRect();
      widths.add(Math.round(r.width * 10) / 10);
      lefts.add(Math.round(r.left * 10) / 10);
    }
    expect([...widths]).toHaveLength(1);
    expect([...lefts]).toHaveLength(1);
  });

  it('「위」는 좁은 1 뒤에도 다른 숫자와 같은 사이로 붙고, 한 줄에 선다', async () => {
    await document.fonts.load('700 40px "Zalando Sans SemiExpanded Variable"', '12345678').catch(() => undefined);
    const gaps = new Set<number>();
    for (let p = 1; p <= 8; p++) {
      hud.update(state({ position: p, totalCars: 8 }), [], DT);
      for (const a of q('.hud-pos').getAnimations({ subtree: true })) a.finish();
      const digit = document.createRange();
      digit.selectNodeContents(q('.hud-pos__value'));
      const unit = q('.hud-pos__unit').getBoundingClientRect();
      gaps.add(Math.round(unit.left - digit.getBoundingClientRect().right));
      expect(unit.right).toBeLessThanOrEqual(q('.hud-pos__total').getBoundingClientRect().left);
    }
    expect([...gaps]).toHaveLength(1);
  });

  it('「위」는 숫자보다 작고 숫자와 같은 색이다(흐린 것은 전체 대수뿐)', () => {
    hud.update(state({ position: 3, totalCars: 8 }), [], DT);
    const unit = getComputedStyle(q('.hud-pos__unit'));
    const value = getComputedStyle(q('.hud-pos__value'));
    expect(parseFloat(unit.fontSize)).toBeLessThan(parseFloat(value.fontSize) * 0.6);
    expect(unit.color).toBe(value.color);
    expect(getComputedStyle(q('.hud-pos__total')).color).not.toBe(value.color);
  });
});

describe('Hud 타이밍 타워', () => {
  it('첫 랩 기록과 차이 딱지가 들어와도 타워 폭과 기록 칸 자리가 그대로다', () => {
    const box = (sel: string): number[] => {
      const r = q(sel).getBoundingClientRect();
      return [r.left, r.top, r.width].map((v) => Math.round(v * 10) / 10);
    };
    const boxes = (): number[][] => ['.hud-tower', '.hud-lap__time', '.hud-lap__best', '.hud-lap__last', '.hud-stand'].map(box);
    hud.update(state({ lapTimeMs: 4321 }), [], DT);
    const before = boxes();
    hud.update(state({ lapTimeMs: 4321, bestLapMs: 81002, lastLapMs: 82410, deltaMs: -420 }), [], DT);
    expect(q('.hud-delta').hidden).toBe(false);
    expect(boxes()).toEqual(before);
  });
});

describe('Hud 순위표', () => {
  const rows = (over: Partial<StandingRow>[] = []): StandingRow[] =>
    [
      { id: 'r0', position: 1, name: 'GT-R NISMO', gapMs: 0, isPlayer: false },
      { id: 'player', position: 2, name: '911 GT3 RS', gapMs: 1432, isPlayer: true },
      { id: 'r1', position: 3, name: 'GT-R NISMO', gapMs: 2710, isPlayer: false },
    ].map((r, i) => ({ ...r, ...over[i] }));
  const names = (): (string | null)[] => [...host.querySelectorAll('.hud-stand__name')].map((e) => e.textContent);
  const gaps = (): (string | null)[] => [...host.querySelectorAll('.hud-stand__gap')].map((e) => e.textContent);
  const stripe = (i: number): HTMLElement => host.querySelectorAll<HTMLElement>('.hud-stand__row')[i]!.querySelector<HTMLElement>('.hud-stand__team')!;

  it('선두 줄의 격차 칸은 한글 "선두", 나머지는 +초', () => {
    hud.setStandings(rows(), [null, null, null]);
    expect(gaps()).toEqual(['선두', '+1.4', '+2.7']);
  });

  it('약칭이 없으면 지금처럼 차 이름을 쓰고 팀 색 띠는 없다', () => {
    hud.setStandings(rows(), [null, null, null]);
    expect(names()).toEqual(['GT-R NISMO', '911 GT3 RS', 'GT-R NISMO']);
    expect(host.querySelectorAll('.hud-stand__row.is-tag')).toHaveLength(0);
    expect(stripe(0).hidden).toBe(true);
  });

  it('약칭·팀 색이 오면 상대 줄은 팀 색 띠 + 약칭, 내 줄만 차 이름(흰 판)', () => {
    hud.setStandings(rows([{ tag: 'VEL', color: 'rgb(255, 128, 0)' }, { tag: 'YOU', color: 'rgb(1, 2, 3)' }, { tag: 'NOV', color: 'rgb(0, 210, 190)' }]), [null, null, null]);
    expect(names()).toEqual(['VEL', '911 GT3 RS', 'NOV']);
    expect([...host.querySelectorAll('.hud-stand__row')].map((r) => r.classList.contains('is-tag'))).toEqual([true, false, true]);
    expect(stripe(0).hidden).toBe(false);
    expect(getComputedStyle(stripe(0)).backgroundColor).toBe('rgb(255, 128, 0)');
    expect(getComputedStyle(stripe(2)).backgroundColor).toBe('rgb(0, 210, 190)');
    expect(stripe(1).hidden).toBe(true);
    expect(host.querySelector('.hud-stand__row.is-player .hud-stand__name')!.textContent).toBe('911 GT3 RS');
  });

  it('약칭 줄이 되면 타이밍 타워가 차 이름 줄일 때보다 좁다', () => {
    const tower = q('.hud-tower');
    hud.setStandings(rows([{ name: 'Mustang Shelby GT500' }, {}, { name: 'Chiron Super Sport' }]), [null, null, null]);
    const wide = tower.getBoundingClientRect().width;
    hud.setStandings(rows([{ name: 'Mustang Shelby GT500', tag: 'VEL' }, {}, { name: 'Chiron Super Sport', tag: 'NOV' }]), [null, null, null]);
    // 얼마나 좁아지는지는 글꼴에 달렸다(아래 한계는 랩 시간·기록 줄 폭) — 줄어드는 것만 본다.
    expect(tower.getBoundingClientRect().width).toBeLessThan(wide);
  });

  it('줄은 차를 따라간다: 순위가 바뀌면 같은 줄 요소가 자리를 옮긴다', () => {
    const tagged = rows([{ tag: 'VEL' }, {}, { tag: 'NOV' }]);
    hud.setStandings(tagged, [null, null, null]);
    const mine = host.querySelector('.hud-stand__row.is-player')!;
    const swapped = [tagged[1]!, tagged[0]!, tagged[2]!].map((r, i) => ({ ...r, position: i + 1 }));
    hud.setStandings(swapped, [null, null, null]);
    expect(host.querySelectorAll('.hud-stand__row')[0]).toBe(mine);
    expect(names()).toEqual(['911 GT3 RS', 'VEL', 'NOV']);
  });

  it('같은 순위표를 다시 넘기면 DOM을 건드리지 않는다', () => {
    const tagged = rows([{ tag: 'VEL', color: '#ff8000' }, {}, { tag: 'NOV', color: '#00d2be' }]);
    hud.setStandings(tagged, ['purple', null, null]);
    const observer = new MutationObserver(() => {});
    observer.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
    hud.setStandings(tagged, ['purple', null, null]);
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });

  it('섹터 칸: 지나기 전에는 판도 글자도 없이 비어 있고, 지나면 색 판이 된다', () => {
    hud.setStandings(rows(), [null, null, null]);
    const cells = [...host.querySelectorAll<HTMLElement>('.hud-stand__sector')];
    expect(cells.map((c) => c.textContent)).toEqual(['S1', 'S2', 'S3']);
    expect(cells.map((c) => c.className)).toEqual(['hud-stand__sector', 'hud-stand__sector', 'hud-stand__sector']);
    expect(getComputedStyle(cells[0]!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(cells[0]!).color).toBe('rgba(0, 0, 0, 0)');
    hud.setStandings(rows(), ['purple', 'yellow', null]);
    expect(cells.map((c) => c.className)).toEqual(['hud-stand__sector is-purple', 'hud-stand__sector is-yellow', 'hud-stand__sector']);
    // 색이 번지는 전환이 끝난 값을 본다(스타일을 한 번 읽어야 전환이 시작된다).
    void getComputedStyle(cells[0]!).color;
    for (const a of cells[0]!.getAnimations()) a.finish();
    expect(getComputedStyle(cells[0]!).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(cells[0]!).color).not.toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(cells[2]!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });
});

describe('Hud 계기', () => {
  it('기본 HUD의 계기는 한 덩어리다: 곁다리 G 미터가 없다', () => {
    hud.update(state({ gLat: 1.2, gLong: -0.4 }), [], DT);
    expect(host.querySelector('.hud-g')).toBeNull();
    expect(q('.hud-cluster').querySelectorAll('.hud-panel')).toHaveLength(1);
  });
});

describe('Hud tachometer', () => {
  it('fills the rpm arc from idle to the dial end', () => {
    const fill = (): string | null => q('.hud-tach__fill').getAttribute('stroke-dasharray');
    hud.update(state({ rpm: 900 }), [], DT);
    expect(fill()).toBe('0 1000');
    hud.update(state({ rpm: 8000 }), [], DT);
    const f = rpmFraction(8000, tachScale(900, 8000));
    expect(fill()).toBe(`${Math.round(f * 10000) / 10} 1000`);
    hud.update(state({ rpm: 12000 }), [], DT);
    expect(fill()).toBe('1000 1000');
  });

  it('lights the red zone only for the part of the arc past the redline', () => {
    const red = (): string | null => q('.hud-tach__redfill').getAttribute('stroke-dasharray');
    hud.update(state({ rpm: 7900 }), [], DT);
    expect(red()).toBe('0 1000');
    // 다이얼 끝은 9000rpm: 8500이면 레드존의 절반이 켜진다.
    hud.update(state({ rpm: 8500 }), [], DT);
    expect(red()).toBe('500 1000');
    hud.update(state({ rpm: 12000 }), [], DT);
    expect(red()).toBe('1000 1000');
    // 전기차 출력 다이얼에는 레드존이 없다.
    hud.update(state({ electric: true, idleRpm: 0, redlineRpm: 16000, rpm: 16000 }), [], DT);
    expect(red()).toBe('0 1000');
  });

  it('switches to a power dial with gear D and no shift lights for electric cars', () => {
    hud.update(state(), [], DT);
    const ice = [...host.querySelectorAll('.hud-tach__label')].map((t) => t.textContent);
    expect(ice).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    hud.update(state({ electric: true, idleRpm: 0, redlineRpm: 16000, rpm: 8000, gear: 1 }), [], DT);
    expect(text('.hud-gear')).toBe('D');
    const ev = [...host.querySelectorAll('.hud-tach__label')].map((t) => t.textContent);
    expect(ev).toEqual(['0', '50', '100']);
    expect(q('.hud-leds').hidden).toBe(true);
    expect(q('.hud-tach__fill').getAttribute('stroke-dasharray')).toBe('500 1000');
  });

  it('lights the shift LEDs near the redline and flashes them on the limiter', () => {
    hud.update(state({ rpm: 3000 }), [], DT);
    expect(host.querySelectorAll('.hud-leds .is-on')).toHaveLength(0);
    hud.update(state({ rpm: 8000 }), [], DT);
    expect(host.querySelectorAll('.hud-leds .is-on')).toHaveLength(10);
    expect(has('.hud-leds', 'is-limiter')).toBe(false);
    hud.update(state({ rpm: 8000, limiter: true }), [], DT);
    expect(has('.hud-leds', 'is-limiter')).toBe(true);
  });

  it('holds the limiter flash briefly so a flickering flag does not strobe', () => {
    hud.update(state({ rpm: 8000, limiter: true }), [], DT);
    hud.update(state({ rpm: 7990, limiter: false }), [], DT);
    expect(has('.hud-leds', 'is-limiter')).toBe(true);
    for (let i = 0; i < 30; i++) hud.update(state({ rpm: 7000 }), [], DT);
    expect(has('.hud-leds', 'is-limiter')).toBe(false);
  });
});

describe('Hud minimap', () => {
  it('draws the track once and turns the map with the player', () => {
    const t = circle(3000, 300);
    hud.setTrack(t, 0);
    expect(q('.hud-map__track').getAttribute('d')!.length).toBeGreaterThan(50);
    expect(q('.hud-map__start').getAttribute('d')).toMatch(/^M/);
    const markers: MinimapMarker[] = [
      { x: -300, z: 0, yaw: 2, kind: 'rival' },
      { x: 300, z: 0, yaw: 0.3, kind: 'player' },
    ];
    hud.update(state(), markers, DT);
    expect(host.querySelectorAll('.hud-map__marker.is-player:not([hidden])')).toHaveLength(1);
    expect(host.querySelectorAll('.hud-map__marker.is-rival:not([hidden])')).toHaveLength(1);
    expect(q('.hud-map__marker.is-player').getAttribute('transform')).toMatch(/rotate\(0\)$/);
    expect(q('.hud-map__rot').getAttribute('transform')).toBe(`rotate(${Math.round(0.3 * (1800 / Math.PI)) / 10})`);
  });

  it('hides markers that are no longer reported', () => {
    hud.setTrack(circle(500, 100), 0);
    hud.update(state(), [{ x: 100, z: 0, yaw: 0, kind: 'player' }, { x: -100, z: 0, yaw: 0, kind: 'rival' }], DT);
    hud.update(state(), [{ x: 100, z: 0, yaw: 0, kind: 'player' }], DT);
    expect(host.querySelectorAll('.hud-map__marker.is-rival:not([hidden])')).toHaveLength(0);
  });
});

describe('Hud notifications', () => {
  it('shows a banner styled by kind', () => {
    hud.notify('NEW BEST LAP', 'record');
    expect(q('.hud-banner').hidden).toBe(false);
    expect(text('.hud-banner__text')).toBe('NEW BEST LAP');
    expect(has('.hud-banner', 'is-record')).toBe(true);
  });

  it('queues a banner that arrives while another is showing', async () => {
    hud.notify('FINAL LAP');
    hud.notify('WRONG WAY', 'warning');
    expect(text('.hud-banner__text')).toBe('FINAL LAP');
    for (const a of q('.hud-banner').getAnimations({ subtree: true })) a.finish();
    // 애니메이션 종료 알림은 비동기라, 고정 시간 대신 다음 배너가 뜰 때까지 기다린다(부하가 크면 30ms로는 모자람).
    await vi.waitFor(() => expect(text('.hud-banner__text')).toBe('WRONG WAY'));
    expect(has('.hud-banner', 'is-warning')).toBe(true);
    for (const a of q('.hud-banner').getAnimations({ subtree: true })) a.finish();
    await vi.waitFor(() => expect(q('.hud-banner').hidden).toBe(true));
  });
});

describe('거꾸로 달리는 동안의 판(setWarning)', () => {
  const finish = (): void => q('.hud-banner').getAnimations({ subtree: true }).forEach((a) => a.finish());

  it('같은 판이 풀릴 때까지 떠 있고, 풀리면 바로 사라진다', async () => {
    hud.setWarning('WRONG WAY');
    expect(text('.hud-banner__text')).toBe('WRONG WAY');
    expect(has('.hud-banner', 'is-warning')).toBe(true);
    finish();
    await new Promise((done) => setTimeout(done, 50));
    expect(q('.hud-banner').hidden).toBe(false);
    expect(Number(getComputedStyle(q('.hud-banner')).opacity)).toBe(1);
    // 프레임마다 불러도 처음부터 다시 펼치지 않는다
    const [first] = q('.hud-banner').getAnimations();
    hud.setWarning('WRONG WAY');
    expect(q('.hud-banner').getAnimations()[0]).toBe(first);
    hud.setWarning(null);
    expect(q('.hud-banner').hidden).toBe(true);
  });

  it('다른 알림이 떠 있으면 그 자리를 바로 넘겨받고, 그동안 온 알림은 풀린 뒤에 나온다', () => {
    hud.notify('FINAL LAP');
    hud.setWarning('WRONG WAY');
    expect(text('.hud-banner__text')).toBe('WRONG WAY');
    hud.notify('NEW BEST LAP', 'record');
    expect(text('.hud-banner__text')).toBe('WRONG WAY');
    hud.setWarning(null);
    expect(text('.hud-banner__text')).toBe('NEW BEST LAP');
    expect(has('.hud-banner', 'is-record')).toBe(true);
  });
});

describe('Hud lifecycle', () => {
  it('does not touch the DOM when nothing changes between frames', () => {
    hud.setTrack(circle(500, 100), 0);
    const s = state({ speedKmh: 120, rpm: 5000, gear: 3, lapTimeMs: 5000, position: 2, totalCars: 8, deltaMs: 300 });
    const m: MinimapMarker[] = [{ x: 100, z: 0, yaw: 0, kind: 'player' }];
    hud.update(s, m, DT);
    const observer = new MutationObserver(() => {});
    observer.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
    hud.update(s, m, DT);
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });

  it('can be hidden and shown again', () => {
    hud.setVisible(false);
    expect(has('.hud', 'is-hidden')).toBe(true);
    hud.setVisible(true);
    expect(has('.hud', 'is-hidden')).toBe(false);
  });

  it('removes itself on dispose, and a second dispose is harmless', () => {
    hud.notify('GO');
    hud.dispose();
    expect(host.querySelector('.hud')).toBeNull();
    expect(() => hud.dispose()).not.toThrow();
  });
});
