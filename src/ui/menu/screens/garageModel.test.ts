import { describe, expect, it } from 'vitest';
import { CARS } from '../../../data/cars';
import {
  type StripView,
  browse,
  carLabel,
  carStatus,
  clampStripOffset,
  decide,
  enterGarage,
  enterLabels,
  fitName,
  isBrowsing,
  jumpClass,
  previewDelay,
  primaryAction,
  specCells,
  stripEdges,
  stripOffset,
} from './garageModel';

const index = (id: string): number => CARS.findIndex((c) => c.id === id);
const P911 = index('porsche-911-gt3-rs');
const CHIRON = index('bugatti-chiron-super-sport');
const RX7 = index('mazda-rx7');

describe('둘러보기와 결정', () => {
  it('들어오면 지금 타는 차를 보고 있다: 둘러보는 중이 아니고 Enter는 레이스 설정으로 간다', () => {
    const flow = { owned: P911, viewing: P911 };
    expect(isBrowsing(flow)).toBe(false);
    expect(primaryAction(flow)).toBe('setup');
  });

  it('다른 차로 옮기면 둘러보는 중: 타는 차는 그대로고 Enter는 그 차로 바꾼다', () => {
    const flow = browse({ owned: P911, viewing: P911 }, CHIRON, CARS.length);
    expect(flow).toEqual({ owned: P911, viewing: CHIRON });
    expect(isBrowsing(flow)).toBe(true);
    expect(primaryAction(flow)).toBe('switch');
  });

  it('결정하면 보던 차가 타는 차가 되고, 그다음 Enter는 레이스 설정으로 간다', () => {
    const flow = decide({ owned: P911, viewing: CHIRON });
    expect(flow).toEqual({ owned: CHIRON, viewing: CHIRON });
    expect(primaryAction(flow)).toBe('setup');
  });

  it('타는 차로 돌아오면 다시 둘러보는 중이 아니다', () => {
    const flow = browse(browse({ owned: P911, viewing: P911 }, RX7, CARS.length), P911, CARS.length);
    expect(isBrowsing(flow)).toBe(false);
  });

  it('없는 번호로는 옮기지 않는다', () => {
    const flow = { owned: P911, viewing: CHIRON };
    expect(browse(flow, -1, CARS.length)).toBe(flow);
    expect(browse(flow, CARS.length, CARS.length)).toBe(flow);
    expect(browse(flow, 1.5, CARS.length)).toBe(flow);
  });
});

describe('enterGarage — 차고에 들어오면 보고 있는 차', () => {
  it('지금 타는 차. 방의 등급 제한에 걸리지 않으면 방에서도 그렇다', () => {
    expect(enterGarage(P911, CARS)).toEqual({ owned: P911, viewing: P911 });
    expect(enterGarage(P911, CARS, 'A')).toEqual({ owned: P911, viewing: P911 });
  });

  it('제한에 걸리는 차를 타고 왔으면 고를 수 있는 가장 높은 등급의 차(Enter 한 번이면 바뀐다)', () => {
    for (const cap of ['A', 'B'] as const) {
      const flow = enterGarage(CHIRON, CARS, cap);
      expect(flow.owned).toBe(CHIRON);
      expect(CARS[flow.viewing]!.carClass).toBe(cap);
      // 그 등급에서 맨 뒤(S 바로 앞) — 옆으로 옮기면 왜 못 고르는지가 보인다
      expect(CARS[flow.viewing + 1]!.carClass).not.toBe(cap);
    }
  });
});

describe('방의 차고', () => {
  it('타는 차의 Enter는 「대기실로」', () => {
    expect(carStatus({ owned: P911, viewing: P911 }, CARS, 'room').action).toBe('대기실로');
    expect(carStatus({ owned: P911, viewing: RX7 }, CARS, 'room').action).toBe('이 차로 바꾸기');
  });

  it('고를 수 없는 차를 보는 동안에는 까닭 한 줄이 서고 Enter가 할 일이 없다. 타던 차여도 그렇다', () => {
    const viewed = carStatus({ owned: P911, viewing: CHIRON }, CARS, 'room', 'A');
    expect(viewed).toEqual({ browsing: true, state: '이 방에서는 A 등급 이하 차만 고를 수 있습니다.', action: null, compare: '지금 타는 911 GT3 RS 대비' });
    expect(enterLabels(viewed, null)).toEqual({ button: '', bar: null });
    expect(enterLabels(viewed, 'car').bar).toBe('이 차 보기');
    expect(carStatus({ owned: P911, viewing: P911 }, CARS, 'room', 'B')).toEqual({ browsing: false, state: '이 방에서는 B 등급 차만 고를 수 있습니다.', action: null, compare: '' });
  });

  it('고를 수 있는 차는 제한이 있어도 똑같다', () => {
    for (const viewing of [P911, RX7]) expect(carStatus({ owned: P911, viewing }, CARS, 'room', 'A')).toEqual(carStatus({ owned: P911, viewing }, CARS, 'room'));
  });
});

describe('carStatus — 화면과 조작 안내 줄에 찍는 말', () => {
  it('지금 타는 차: 상태와 Enter가 하는 일(다음 화면)', () => {
    expect(carStatus({ owned: P911, viewing: P911 }, CARS)).toEqual({ browsing: false, state: '지금 타는 차', action: '레이스 설정', compare: '' });
  });

  it('기록 도전 설정에서 왔으면 타는 차의 Enter는 「기록 도전」(그 화면으로 돌아간다)', () => {
    expect(carStatus({ owned: P911, viewing: P911 }, CARS, 'challenge').action).toBe('기록 도전');
    expect(carStatus({ owned: P911, viewing: CHIRON }, CARS, 'challenge').action).toBe('이 차로 바꾸기');
  });

  it('둘러보는 중: 바꾸는 방법과 비교 기준(지금 타는 차의 모델명)', () => {
    expect(carStatus({ owned: P911, viewing: CHIRON }, CARS)).toEqual({
      browsing: true,
      state: '둘러보는 중',
      action: '이 차로 바꾸기',
      compare: '지금 타는 911 GT3 RS 대비',
    });
  });
});

describe('enterLabels — Enter 안내 두 곳(이름 아래 버튼 · 조작 안내 줄)', () => {
  const owned = carStatus({ owned: P911, viewing: P911 }, CARS);
  const browsing = carStatus({ owned: P911, viewing: CHIRON }, CARS);

  it('포커스가 보고 있는 차(또는 고른 색)에 있으면 두 곳 모두 그 차의 주 행동', () => {
    expect(enterLabels(owned, null)).toEqual({ button: '레이스 설정', bar: '레이스 설정' });
    expect(enterLabels(browsing, null)).toEqual({ button: '이 차로 바꾸기', bar: '이 차로 바꾸기' });
  });

  it('마우스로 다른 차에 올려 두기만 했으면 조작 안내 줄만 "이 차 보기"다 — 버튼은 위에 적힌 차의 행동 그대로', () => {
    expect(enterLabels(owned, 'car')).toEqual({ button: '레이스 설정', bar: '이 차 보기' });
    expect(enterLabels(browsing, 'car')).toEqual({ button: '이 차로 바꾸기', bar: '이 차 보기' });
  });

  it('고르지 않은 색에 올려 두었으면 조작 안내 줄은 그 색을 고른다고 적는다', () => {
    expect(enterLabels(owned, 'paint')).toEqual({ button: '레이스 설정', bar: '이 색 고르기' });
  });
});

describe('carLabel — 띠의 차 이름표를 읽어 주는 이름', () => {
  it('브랜드 + 모델 + 등급, 지금 타는 차면 그것까지', () => {
    expect(carLabel(CARS[P911]!, false)).toBe('Porsche 911 GT3 RS, A 등급');
    expect(carLabel(CARS[P911]!, true)).toBe('Porsche 911 GT3 RS, A 등급, 지금 타는 차');
    expect(carLabel(CARS[RX7]!, false)).toBe('Mazda RX-7 Spirit R, B 등급');
    expect(carLabel(CARS[P911]!, true, 'B')).toBe('Porsche 911 GT3 RS, A 등급, 지금 타는 차, 고를 수 없음');
    expect(carLabel(CARS[P911]!, false, 'A')).toBe('Porsche 911 GT3 RS, A 등급');
  });
});

describe('previewDelay — 배경 차를 언제 바꿀지', () => {
  it('쉬다가 옮기면 바로 바꾼다', () => {
    expect(previewDelay(1000, -Infinity, 90)).toBe(0);
    expect(previewDelay(1000, 700, 90)).toBe(0);
    expect(previewDelay(1000, 910, 90)).toBe(0);
  });

  it('방금 바꿨는데 또 옮기면(키를 누르고 있을 때) 멈출 때까지 기다린다', () => {
    expect(previewDelay(1000, 1000, 90)).toBe(90);
    expect(previewDelay(1000, 960, 90)).toBe(90);
    expect(previewDelay(1000, 911, 90)).toBe(90);
  });

  it('기다리는 시간의 기본값이 있다(키 반복 간격보다 길고, 한 번씩 누르는 간격보다 짧다)', () => {
    const rest = previewDelay(0, 0);
    expect(rest).toBeGreaterThan(50);
    expect(rest).toBeLessThanOrEqual(120);
  });
});

describe('jumpClass — Q/E 등급 건너뛰기', () => {
  const classes = CARS.map((c) => c.carClass);

  it('E: 다음 등급의 첫 차로', () => {
    expect(CARS[jumpClass(classes, P911, 1)]!.id).toBe('mercedes-amg-gt-black-series');
    expect(CARS[jumpClass(classes, RX7, 1)]!.id).toBe('porsche-taycan-turbo-gt');
  });

  it('Q: 이전 등급의 첫 차로', () => {
    expect(CARS[jumpClass(classes, P911, -1)]!.id).toBe('mazda-rx7');
    expect(CARS[jumpClass(classes, CHIRON, -1)]!.id).toBe('porsche-taycan-turbo-gt');
  });

  it('끝에서는 반대쪽 끝 등급으로 돈다', () => {
    expect(CARS[jumpClass(classes, CHIRON, 1)]!.id).toBe('mazda-rx7');
    expect(CARS[jumpClass(classes, RX7, -1)]!.id).toBe('mercedes-amg-gt-black-series');
  });

  it('차가 없는 등급은 건너뛴다', () => {
    expect(jumpClass(['B', 'B', 'S', 'S'], 0, 1)).toBe(2);
    expect(jumpClass(['B', 'B', 'S', 'S'], 3, 1)).toBe(0);
    expect(jumpClass(['B', 'B', 'S', 'S'], 2, -1)).toBe(0);
  });

  it('등급이 하나뿐이면 그 등급의 첫 차', () => {
    expect(jumpClass(['A', 'A', 'A'], 2, 1)).toBe(0);
    expect(jumpClass(['A', 'A', 'A'], 2, -1)).toBe(0);
  });

  it('번호가 범위를 벗어나면 그대로 돌려준다', () => {
    expect(jumpClass(classes, -1, 1)).toBe(-1);
    expect(jumpClass([], 0, 1)).toBe(0);
  });
});

describe('stripOffset — 썸네일 띠 밀기', () => {
  /** 화면 1000, 띠 2400, 포커스한 칸 양옆으로 100은 더 보이게. */
  const view: StripView = { viewport: 1000, content: 2400, peek: 100 };

  it('띠가 화면보다 짧으면 밀지 않는다', () => {
    expect(stripOffset(0, { start: 700, end: 900 }, { viewport: 1000, content: 900, peek: 100 })).toBe(0);
    expect(stripOffset(250, { start: 700, end: 900 }, { viewport: 1000, content: 1000, peek: 100 })).toBe(0);
  });

  it('포커스한 칸이 이미 여유 있게 보이면 그대로 둔다', () => {
    expect(stripOffset(300, { start: 600, end: 800 }, view)).toBe(300);
    expect(stripOffset(300, { start: 400, end: 600 }, view)).toBe(300);
    expect(stripOffset(300, { start: 1000, end: 1200 }, view)).toBe(300);
  });

  it('오른쪽으로 벗어나면 그 칸의 오른쪽에 여유를 두고 보일 만큼만 민다', () => {
    expect(stripOffset(0, { start: 1000, end: 1200 }, view)).toBe(300);
    expect(stripOffset(300, { start: 1200, end: 1400 }, view)).toBe(500);
  });

  it('왼쪽으로 벗어나면 그 칸의 왼쪽에 여유를 두고 보일 만큼만 민다', () => {
    expect(stripOffset(900, { start: 800, end: 1000 }, view)).toBe(700);
    expect(stripOffset(900, { start: 950, end: 1150 }, view)).toBe(850);
  });

  it('양끝을 넘겨 밀지 않는다: 첫 칸은 맨 앞, 마지막 칸은 맨 끝', () => {
    expect(stripOffset(600, { start: 50, end: 250 }, view)).toBe(0);
    expect(stripOffset(0, { start: 2150, end: 2350 }, view)).toBe(1400);
  });

  it('칸이 화면보다 넓어도(아주 좁은 창) 칸의 앞쪽을 보여 준다', () => {
    const narrow: StripView = { viewport: 300, content: 2400, peek: 100 };
    expect(stripOffset(0, { start: 1000, end: 1400 }, narrow)).toBe(900);
  });

  it('소수 픽셀이 아니라 정수로 돌려준다(흐릿한 글자 방지)', () => {
    expect(stripOffset(0, { start: 1000.4, end: 1200.6 }, view)).toBe(301);
  });
});

describe('clampStripOffset · stripEdges', () => {
  const view: StripView = { viewport: 1000, content: 2400, peek: 100 };

  it('휠로 민 위치를 띠 범위 안으로 자른다', () => {
    expect(clampStripOffset(-40, view)).toBe(0);
    expect(clampStripOffset(700.4, view)).toBe(700);
    expect(clampStripOffset(5000, view)).toBe(1400);
    expect(clampStripOffset(120, { viewport: 1000, content: 800, peek: 0 })).toBe(0);
  });

  it('가려진 차가 있는 쪽만 알려 준다(그쪽 가장자리를 흐린다)', () => {
    expect(stripEdges(0, view)).toEqual({ left: false, right: true });
    expect(stripEdges(700, view)).toEqual({ left: true, right: true });
    expect(stripEdges(1400, view)).toEqual({ left: true, right: false });
    expect(stripEdges(0, { viewport: 1000, content: 800, peek: 0 })).toEqual({ left: false, right: false });
  });
});

describe('fitName — 긴 모델명', () => {
  /** 글자 하나 = 10px인 가짜 글꼴. */
  const measure = (text: string): number => text.length * 10;

  it('한 줄에 들어가면 그대로', () => {
    expect(fitName('911 GT3 RS', 200, measure)).toEqual({ lines: ['911 GT3 RS'], scale: 1 });
    expect(fitName('720S', 200, measure)).toEqual({ lines: ['720S'], scale: 1 });
  });

  it('조금 넘치면 한 줄을 지키고 글자를 살짝 줄인다', () => {
    const fit = fitName('Aventador SVJ', 120, measure);
    expect(fit.lines).toEqual(['Aventador SVJ']);
    expect(fit.scale).toBeCloseTo(120 / 130, 5);
  });

  it('많이 넘치면 두 줄로: 긴 쪽이 가장 짧아지는 낱말 경계에서 나눈다', () => {
    expect(fitName('Mustang Shelby GT500', 130, measure)).toEqual({ lines: ['Mustang', 'Shelby GT500'], scale: 1 });
    expect(fitName('Chiron Super Sport', 130, measure)).toEqual({ lines: ['Chiron', 'Super Sport'], scale: 1 });
    expect(fitName('GT Black Series', 100, measure)).toEqual({ lines: ['GT Black', 'Series'], scale: 1 });
    expect(fitName('R8 V10 performance', 130, measure)).toEqual({ lines: ['R8 V10', 'performance'], scale: 1 });
  });

  it('두 줄로도 넘치면 긴 줄이 들어갈 만큼 줄인다', () => {
    const fit = fitName('812 Competizione', 100, measure);
    expect(fit.lines).toEqual(['812', 'Competizione']);
    expect(fit.scale).toBeCloseTo(100 / 120, 5);
  });

  it('낮은 창(한 줄만)에서는 많이 넘쳐도 나누지 않고 줄인다', () => {
    expect(fitName('Mustang Shelby GT500', 130, measure, 1)).toEqual({ lines: ['Mustang Shelby GT500'], scale: 0.65 });
    expect(fitName('911 GT3 RS', 200, measure, 1)).toEqual({ lines: ['911 GT3 RS'], scale: 1 });
  });

  it('나눌 곳이 없는 긴 낱말은 줄이기만 한다(바닥 아래로는 줄이지 않는다)', () => {
    expect(fitName('Competizione', 90, measure)).toEqual({ lines: ['Competizione'], scale: 0.75 });
    expect(fitName('Competizione', 30, measure).scale).toBe(0.5);
  });

  it('잴 수 없을 때(폭 0)는 손대지 않는다', () => {
    expect(fitName('Chiron Super Sport', 0, measure)).toEqual({ lines: ['Chiron Super Sport'], scale: 1 });
    expect(fitName('Chiron Super Sport', 100, () => 0)).toEqual({ lines: ['Chiron Super Sport'], scale: 1 });
  });

  it('차 12종 모두 두 줄 안에, 줄마다 폭 안에 들어간다', () => {
    for (const car of CARS) {
      const fit = fitName(car.model, 130, measure);
      expect(fit.lines.length).toBeLessThanOrEqual(2);
      expect(fit.lines.join(' ')).toBe(car.model);
      for (const line of fit.lines) expect(measure(line) * fit.scale).toBeLessThanOrEqual(130 + 1e-6);
    }
  });
});

describe('specCells — 제원 4칸(등급은 따로 보여 준다)', () => {
  it('출력·무게·구동·엔진', () => {
    expect(specCells(CARS[P911]!)).toEqual([
      { k: '출력', v: '525마력' },
      { k: '무게', v: '1450 kg' },
      { k: '구동', v: 'RR · RWD' },
      { k: '엔진', v: '4.0L Flat-6' },
    ]);
  });
});
