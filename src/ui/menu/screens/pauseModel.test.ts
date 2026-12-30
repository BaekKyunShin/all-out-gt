import { describe, expect, it } from 'vitest';
import type { KeyHint } from '../../hud/ControlsHint';
import { controlGroups, pressAction, raceCells, volumeIndex, volumeStep, withRetry } from './pauseModel';

/** 일시정지 화면이 받는 목록과 같은 모양(주행 키 + 개발 키가 섞여 있다). */
const HINTS: readonly KeyHint[] = [
  { keys: ['↑'], label: '가속' },
  { keys: ['↓'], label: '브레이크·후진' },
  { keys: ['←', '→'], label: '방향 전환' },
  { keys: ['Space'], label: '누르는 동안 드리프트' },
  { keys: ['Shift'], label: '드리프트로 채우는 부스트' },
  { keys: ['C'], label: '시점 바꾸기' },
  { keys: ['R'], label: '트랙으로 복귀' },
  { keys: ['Esc'], label: '일시정지' },
  { keys: ['1', '2', '3'], label: '낮·노을·밤' },
  { keys: ['4', '5', '6', '7'], label: '맑음·비·안개·눈' },
  { keys: ['[', ']'], label: '차 바꾸기' },
  { keys: ['T'], label: '주행 보조' },
  { keys: ['H'], label: '주행 중 조작 안내' },
];

describe('controlGroups — 조작 안내를 주행 키와 개발 키로 나눈다', () => {
  it('배포 빌드에서는 주행 키만', () => {
    const groups = controlGroups(HINTS, false);
    expect(groups.map((g) => g.id)).toEqual(['drive']);
    expect(groups[0]!.label).toBe('주행 조작');
    expect(groups[0]!.hints.map((h) => h.label)).toEqual(['가속', '브레이크·후진', '방향 전환', '누르는 동안 드리프트', '드리프트로 채우는 부스트', '시점 바꾸기', '트랙으로 복귀', '일시정지', '주행 중 조작 안내']);
  });

  it('H(주행 중 조작 안내 켜고 끄기)는 플레이어 키다: 배포 빌드에서도 주행 묶음에 남는다', () => {
    for (const dev of [false, true]) {
      const [drive, devGroup] = controlGroups(HINTS, dev);
      expect(drive!.hints.some((h) => h.keys.includes('H'))).toBe(true);
      expect(devGroup?.hints.some((h) => h.keys.includes('H')) ?? false).toBe(false);
    }
  });

  it('개발 모드에서는 개발 키가 따로 한 묶음', () => {
    const groups = controlGroups(HINTS, true);
    expect(groups.map((g) => g.id)).toEqual(['drive', 'dev']);
    expect(groups[1]!.label).toBe('개발');
    expect(groups[1]!.hints.map((h) => h.keys.join(''))).toEqual(['123', '4567', '[]', 'T']);
  });

  it('부스트 칸은 Shift 하나뿐이다(대체 키를 붙이지 않는다)', () => {
    const boost = controlGroups(HINTS, false)[0]!.hints.find((h) => h.label.endsWith('부스트'))!;
    expect(boost.keys).toEqual(['Shift']);
  });

  it('빠뜨리거나 두 번 넣는 안내가 없다', () => {
    const all = controlGroups(HINTS, true).flatMap((g) => g.hints);
    expect(all.map((h) => h.label).sort()).toEqual(HINTS.map((h) => h.label).sort());
  });

  it('개발 키가 없으면 개발 묶음도 없다', () => {
    expect(controlGroups(HINTS.slice(0, 4), true).map((g) => g.id)).toEqual(['drive']);
  });
});

describe('withRetry — 기록 도전의 조작 안내에 「다시 시작」 키를 넣는다', () => {
  it('「트랙으로 복귀」(R) 바로 뒤에(주행 중 조작 안내와 같은 자리), 원래 목록은 그대로', () => {
    const out = withRetry(HINTS, '⌫ delete');
    const r = out.findIndex((h) => h.keys[0] === 'R');
    expect(out[r + 1]).toEqual({ keys: ['⌫ delete'], label: '다시 시작' });
    expect(out).toHaveLength(HINTS.length + 1);
    expect(HINTS.some((h) => h.label === '다시 시작')).toBe(false);
    // 주행 묶음에 들어간다(개발 키가 아니다).
    expect(controlGroups(out, true)[0]!.hints.map((h) => h.label)).toContain('다시 시작');
  });
});

describe('raceCells — 지금 레이스 한 줄(순위 · 랩 · 최고 랩)', () => {
  it('순위는 3위 / 8, 랩은 1 / 3, 최고 랩은 랩 시간 표기', () => {
    expect(raceCells({ position: 3, total: 8, lap: 1, laps: 3, bestLapMs: 87276 })).toEqual([
      { k: '순위', v: '3위 / 8' },
      { k: '랩', v: '1 / 3' },
      { k: '최고 랩', v: '1:27.276' },
    ]);
  });

  it('아직 한 랩도 돌지 않았으면 최고 랩은 빈 시간(빈 값 표시가 붙는다)', () => {
    const cells = raceCells({ position: 1, total: 1, lap: 1, laps: 5 });
    expect(cells[2]).toEqual({ k: '최고 랩', v: '--:--.---', empty: true });
    expect(cells.filter((c) => c.empty)).toHaveLength(1);
    // 값이 있으면 표시가 없다.
    expect(raceCells({ position: 1, total: 1, lap: 2, laps: 5, bestLapMs: 90000 }).some((c) => c.empty)).toBe(false);
  });

  it('랩은 1 ~ 전체 랩 안으로 맞춘다(출발 전 0, 결승선을 넘은 직후 전체 + 1)', () => {
    expect(raceCells({ position: 2, total: 4, lap: 0, laps: 3 })[1]!.v).toBe('1 / 3');
    expect(raceCells({ position: 2, total: 4, lap: 4, laps: 3 })[1]!.v).toBe('3 / 3');
  });
});

describe('raceCells — 기록 도전 한 줄(목표 · 차이)', () => {
  const C = { position: 1, total: 1, lap: 1, laps: 1, kind: 'challenge' as const };

  it('목표 시각(게임 표기) · 차이(HUD와 같은 표기 — 진짜 빼기 기호, 소수 두 자리). 앞서면 ahead, 뒤지면 behind', () => {
    expect(raceCells({ ...C, targetMs: 92410, gapMs: -420 })).toEqual([
      { k: '목표', v: '1:32.410' },
      { k: '차이', v: '\u22120.42', tone: 'ahead' },
    ]);
    expect(raceCells({ ...C, targetMs: 92410, gapMs: 310 })[1]).toEqual({ k: '차이', v: '+0.31', tone: 'behind' });
  });

  it('보이는 값이 0이면 색 없이 ±0.00', () => {
    expect(raceCells({ ...C, targetMs: 92410, gapMs: 3 })[1]).toEqual({ k: '차이', v: '\u00b10.00' });
  });

  it('아직 차이가 없으면(출발 전) 목표만', () => {
    expect(raceCells({ ...C, targetMs: 92410 })).toEqual([{ k: '목표', v: '1:32.410' }]);
  });

  it('목표가 없으면(첫 판) 칸이 없다 — 줄을 만들지 않는다(견줄 것이 없다)', () => {
    expect(raceCells({ ...C, gapMs: -500 })).toEqual([]);
    expect(raceCells(C)).toEqual([]);
  });
});

describe('pressAction — 레이스를 버리는 행동은 한 번 더 눌러야 한다', () => {
  it('계속하기는 바로 한다', () => {
    expect(pressAction(null, 'resume')).toEqual({ armed: null, run: 'resume' });
  });

  it('다시 시작·메뉴로는 처음엔 확인 상태가 되고, 같은 것을 한 번 더 누르면 한다', () => {
    expect(pressAction(null, 'restart')).toEqual({ armed: 'restart', run: null });
    expect(pressAction('restart', 'restart')).toEqual({ armed: null, run: 'restart' });
    expect(pressAction(null, 'menu')).toEqual({ armed: 'menu', run: null });
    expect(pressAction('menu', 'menu')).toEqual({ armed: null, run: 'menu' });
  });

  it('다른 행동을 누르면 확인 상태가 그쪽으로 옮겨 간다(앞의 것은 풀린다)', () => {
    expect(pressAction('restart', 'menu')).toEqual({ armed: 'menu', run: null });
    expect(pressAction('menu', 'resume')).toEqual({ armed: null, run: 'resume' });
  });
});

describe('volumeStep — 일시정지의 소리 크기(설정 화면과 같은 네 단계)', () => {
  it('한 단계씩 옮기고 양 끝에서 멈춘다', () => {
    expect(volumeStep(0.8, 1)).toBe(1);
    expect(volumeStep(1, 1)).toBe(1);
    expect(volumeStep(0.8, -1)).toBe(0.4);
    expect(volumeStep(0, -1)).toBe(0);
  });

  it('단계에 없는 값(옛 저장)은 가장 가까운 단계로 본다', () => {
    expect(volumeIndex(0.75)).toBe(2);
    expect(volumeStep(0.75, 1)).toBe(1);
  });
});
