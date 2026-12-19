// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Results, type ResultRow, formatGap, resultCells, resultDriver } from './Results';
import { stripeColor } from './teamColor';

describe('결과표 1위와의 차', () => {
  it('1분 아래는 초.밀리초', () => {
    expect(formatGap(1234)).toBe('+1.234');
    expect(formatGap(59_999)).toBe('+59.999');
  });

  it('지나지 않은 시간을 보이지 않게 버린다', () => {
    expect(formatGap(1234.9)).toBe('+1.234');
  });

  it('1분이 넘으면 분:초', () => {
    expect(formatGap(62_345)).toBe('+1:02.345');
  });
});

describe('결과표 이름 칸', () => {
  it('상대 줄은 드라이버 이름(없으면 약칭)을 앞세운다', () => {
    expect(resultDriver({ driver: 'Kai Velasco', tag: 'VEL', isPlayer: false })).toBe('Kai Velasco');
    expect(resultDriver({ tag: 'VEL', isPlayer: false })).toBe('VEL');
  });

  it('드라이버 정보가 없으면 차 이름만 쓴다', () => {
    expect(resultDriver({ isPlayer: false })).toBeUndefined();
    expect(resultDriver({ driver: '', tag: '', isPlayer: false })).toBeUndefined();
  });

  it('내 줄의 드라이버 칸은 "나"다(드라이버 정보가 와도)', () => {
    expect(resultDriver({ driver: 'Me', tag: 'YOU', isPlayer: true })).toBe('나');
    expect(resultDriver({ isPlayer: true })).toBe('나');
  });
});

describe('결과표 줄의 열 — resultCells', () => {
  const row = (over: Partial<ResultRow>): ResultRow => ({ position: 1, name: 'Nissan GT-R NISMO', isPlayer: false, ...over });

  it('상대에게 드라이버 정보가 있으면 모든 줄이 같은 열 구조다: 내 줄도 드라이버 칸("나") + 차 칸', () => {
    const cells = resultCells([
      row({ name: 'Porsche Taycan Turbo GT', driver: 'M. Tarsik', tag: 'TAR', color: '#00a19c' }),
      row({ name: 'Porsche 911 GT3 RS', color: '#123456', isPlayer: true }),
    ]);
    expect(cells).toEqual([
      { driver: 'M. Tarsik', car: 'Porsche Taycan Turbo GT', stripe: '#00a19c' },
      // 내 줄의 띠는 팀 색이 아니다(흰 판에 맞는 색을 CSS가 칠한다).
      { driver: '나', car: 'Porsche 911 GT3 RS', stripe: '' },
    ]);
  });

  it('어두운 팀 색 띠는 밝기 바닥까지 올린다', () => {
    const [cell] = resultCells([row({ driver: 'E. Halden', color: '#0b3d91' })]);
    expect(cell!.stripe).toBe(stripeColor('#0b3d91'));
    expect(cell!.stripe).not.toBe('#0b3d91');
  });

  it('드라이버 정보가 없는 상대 줄도 차 이름은 차 칸에 둔다(드라이버 칸은 비운다)', () => {
    const cells = resultCells([row({ driver: 'K. Velasco' }), row({ name: 'Audi R8 V10 performance' })]);
    expect(cells[1]).toEqual({ driver: '', car: 'Audi R8 V10 performance', stripe: '' });
  });

  it('상대에게 드라이버 정보가 하나도 없으면(연습 주행 등) 드라이버 칸 없이 차 이름만', () => {
    const cells = resultCells([row({ name: 'A' }), row({ name: 'Porsche 911 GT3 RS', driver: 'Me', isPlayer: true })]);
    expect(cells).toEqual([
      { car: 'A', stripe: '' },
      { car: 'Porsche 911 GT3 RS', stripe: '' },
    ]);
  });
});

describe('결과표 아래 한 줄(note)', () => {
  const rows: ResultRow[] = [
    { position: 1, name: 'Nissan GT-R NISMO', timeMs: 300_000, isPlayer: false },
    { position: 2, name: 'Porsche 911 GT3 RS', timeMs: 301_000, isPlayer: true },
  ];

  it('주면 표 아래(판의 맨 끝)에 한 줄, 다시 그릴 때 주지 않으면 없다', () => {
    const host = document.createElement('div');
    const results = new Results(host);
    results.show(rows, undefined, { note: '로그인하면 기록이 남습니다' });
    const panel = host.querySelector('.hud-results')!;
    const note = panel.querySelector('.hud-results__note');
    expect(note?.textContent).toBe('로그인하면 기록이 남습니다');
    expect(panel.lastElementChild).toBe(note);
    results.show(rows);
    expect(host.querySelector('.hud-results__note')).toBeNull();
  });

  it('setNote: 떠 있는 결과표의 한 줄만 바꾼다(로그인하면 없애고 로그아웃하면 다시 — 표는 다시 그리지 않는다), 숨어 있으면 아무것도 하지 않는다', () => {
    const host = document.createElement('div');
    const results = new Results(host);
    results.show(rows, undefined, { note: '로그인하면 기록이 남습니다' });
    const row = host.querySelector('.hud-results__row');
    results.setNote(undefined);
    expect(host.querySelector('.hud-results__note')).toBeNull();
    expect(host.querySelector('.hud-results__row')).toBe(row);
    results.setNote('다시');
    expect(host.querySelectorAll('.hud-results__note')).toHaveLength(1);
    expect(host.querySelector('.hud-results__note')?.textContent).toBe('다시');
    expect(host.querySelector('.hud-results')!.lastElementChild?.textContent).toBe('다시');
    results.hide();
    results.setNote('숨은 판');
    expect(host.querySelector('.hud-results__note')?.textContent).toBe('다시');
  });
});
