import { describe, expect, it } from 'vitest';
import { qualitySettings } from '../../../render/core/quality';
import { FULL_ASSISTS, NO_ASSISTS } from '../../../sim/vehicle/types';
import { ASSIST_SETS, accountPrompts, assistDetail, qualityDetail, volumeDetail } from './settingsModel';

describe('assistDetail — 주행 보조 단계가 켜는 장치', () => {
  it('단계별 장치 구성은 게임(ASSIST_LEVELS)과 같다: 전체 · ABS+드리프트 · 없음', () => {
    expect(ASSIST_SETS[0]).toEqual(FULL_ASSISTS);
    expect(ASSIST_SETS[1]).toEqual({ ...NO_ASSISTS, abs: true, drift: true });
    expect(ASSIST_SETS[2]).toEqual(NO_ASSISTS);
  });

  it('네 장치를 늘 같은 순서로 내고 켜짐만 바뀐다', () => {
    const on = (level: 0 | 1 | 2): Record<string, boolean> => Object.fromEntries(assistDetail(level).systems.map((s) => [s.key, s.on]));
    expect(assistDetail(0).systems.map((s) => s.name)).toEqual(['ABS', '구동력 제어', '자세 제어', '드리프트 보조']);
    expect(on(0)).toEqual({ abs: true, traction: true, stability: true, drift: true });
    expect(on(1)).toEqual({ abs: true, traction: false, stability: false, drift: true });
    expect(on(2)).toEqual({ abs: false, traction: false, stability: false, drift: false });
  });

  it('단계마다 설명이 다르고, 장치마다 무엇을 돕는지 한 줄이 있다', () => {
    const summaries = ([0, 1, 2] as const).map((l) => assistDetail(l).summary);
    expect(new Set(summaries).size).toBe(3);
    for (const s of assistDetail(0).systems) expect(s.what.length).toBeGreaterThan(8);
  });

  /*
   * 키보드로 달리는 사람의 말(2026-12-20 문구 다듬기): 「핸드브레이크」「브레이크 탭」「가속 페달」「조향이 듣다」 같은 운전 용어·번역투 없이.
   * 드리프트는 Space(누르고 있어도 된다)로 늘 걸리고, 드리프트 보조가 켜져 있으면 브레이크를 짧게 눌러도 걸린다(vehicle.ts BRAKE_DRIFT — assists.drift).
   * 두 문장이면 문장마다 한 줄(\n — 화면이 pre-line으로 나눈다).
   */
  it('문구: 조작 안내와 같은 말로 — 운전 용어·페달 비유 없이', () => {
    const texts = [
      ...([0, 1, 2] as const).map((l) => assistDetail(l).summary),
      ...assistDetail(0).systems.map((s) => s.what),
    ];
    for (const t of texts) expect(t).not.toMatch(/핸드브레이크|브레이크 탭|페달|조향이 듣/);
    const what = Object.fromEntries(assistDetail(0).systems.map((s) => [s.key, s.what]));
    expect(what.abs).toBe('급제동해도 바퀴가 잠기지 않아 방향을 틀 수 있습니다');
    expect(what.drift).toBe('드리프트 각을 잡아 주고, 브레이크를 짧게 눌러도 드리프트가 걸립니다');
    expect(assistDetail(0).summary).toBe('제동·가속·코너에서 차가 미끄러지지 않게 모두 잡아 줍니다.');
    expect(assistDetail(1).summary).toBe('구동력 제어와 자세 제어를 끄고, 드리프트 각은 그대로 잡아 줍니다.\n코너에서 가속하면 뒤가 미끄러질 수 있습니다.');
    expect(assistDetail(2).summary).toBe('보조 없이 달립니다.\n급제동하면 바퀴가 잠기고, 미끄러진 차는 직접 잡아야 합니다.');
  });
});

describe('qualityDetail — 그래픽 품질 단계의 실제 수치', () => {
  it('네 줄(해상도 · 계단 제거 · 그림자 · 장식 밀도)의 수치는 품질 표에서 읽는다', () => {
    for (const level of ['low', 'medium', 'high'] as const) {
      const q = qualitySettings(level);
      const lines = qualityDetail(level, 2).lines;
      expect(lines.map((l) => l.name)).toEqual(['해상도', '계단 제거', '그림자', '장식 밀도']);
      const value = Object.fromEntries(lines.map((l) => [l.name, l.value]));
      expect(value['그림자']).toBe(String(q.shadowMapSize));
      expect(value['장식 밀도']).toBe(`${Math.round(q.sceneryDensity * 100)}%`);
      expect(value['계단 제거']).toBe(q.msaa > 0 ? `MSAA ${q.msaa}×` : '끔');
      for (const l of lines) expect(l.what.length).toBeGreaterThan(6);
    }
  });

  it('해상도 줄: 화면 배율과 품질 상한 중 작은 값', () => {
    const res = (level: 'low' | 'medium' | 'high', dpr: number): string => qualityDetail(level, dpr).lines.find((l) => l.name === '해상도')!.value;
    expect(res('high', 2)).toBe('최대 1.5×');
    expect(res('medium', 2)).toBe('최대 1.25×');
    expect(res('low', 2)).toBe('1×');
    expect(res('high', 1)).toBe('1×');
  });

  it('자동 조절이 실제로 도는 단계에서만 60 fps 유지를 말한다', () => {
    expect(qualityDetail('high', 2).auto).toBe(true);
    expect(qualityDetail('medium', 2).auto).toBe(true);
    // 높음은 화면 배율이 1이어도 MSAA를 낮추는 단계가 있다.
    expect(qualityDetail('high', 1).auto).toBe(true);
    expect(qualityDetail('medium', 1).auto).toBe(false);
    expect(qualityDetail('low', 2).auto).toBe(false);
    expect(qualityDetail('high', 2).summary).toContain('60 fps');
    expect(qualityDetail('low', 2).summary).not.toContain('60 fps');
  });

  it('문구: 단계 설명은 쉬운 말(AO 같은 약어 없이), 표의 설명 칸은 한 꼴(「얼마나 …지」)', () => {
    // 문장마다 한 줄: 단계 설명 \n 자동 조절 문장
    expect(qualityDetail('low', 2).summary).toBe('그림자와 장식을 줄여 PC 부담이 가장 적습니다.\n해상도는 자동으로 바뀌지 않습니다.');
    expect(qualityDetail('medium', 2).summary.startsWith('화질과 부드러움의 균형을 맞춥니다.\n')).toBe(true);
    expect(qualityDetail('high', 2).summary.startsWith('가장 선명합니다.\n')).toBe(true);
    for (const level of ['low', 'medium', 'high'] as const) {
      expect(qualityDetail(level, 2).summary).not.toMatch(/AO|주변 그림자/);
      for (const l of qualityDetail(level, 2).lines) expect(l.what, l.name).toMatch(/^[^.]*얼마나 [^.]*지$/);
    }
    expect(qualityDetail('high', 2).lines.map((l) => l.what)).toEqual([
      '화면을 얼마나 촘촘히 그리는지',
      '물체 가장자리가 얼마나 매끄러운지',
      '그림자 경계가 얼마나 또렷한지',
      '건물·가로수·소품을 얼마나 많이 세우는지',
    ]);
  });

  it('무엇을 낮추는지도 사실대로: 해상도 단계가 있으면 해상도, MSAA 단계뿐이면 계단 제거', () => {
    expect(qualityDetail('high', 2).summary).toContain('해상도를 자동으로 낮춰');
    expect(qualityDetail('high', 1).summary).toContain('계단 제거를 자동으로 낮춰');
    expect(qualityDetail('high', 1).summary).not.toContain('해상도를 자동으로 낮춰');
  });
});

describe('volumeDetail', () => {
  it('크기를 백분율로', () => {
    expect(volumeDetail(0.8).percent).toBe(80);
    expect(volumeDetail(0.4).percent).toBe(40);
    expect(volumeDetail(1).percent).toBe(100);
  });

  it('0이면 끈다고 말한다', () => {
    expect(volumeDetail(0).percent).toBe(0);
    expect(volumeDetail(0).summary).not.toBe(volumeDetail(0.8).summary);
  });

  it('단계마다 한 줄: 이름 · 크기(0~1) · 백분율, 지금 단계만 켜짐', () => {
    expect(volumeDetail(0.8).steps).toEqual([
      { name: '끔', level: 0, value: '0%', on: false },
      { name: '작게', level: 0.4, value: '40%', on: false },
      { name: '보통', level: 0.8, value: '80%', on: true },
      { name: '크게', level: 1, value: '100%', on: false },
    ]);
    expect(volumeDetail(0).steps.filter((s) => s.on).map((s) => s.name)).toEqual(['끔']);
  });
});

describe('accountPrompts — 「계정」 줄에 포커스했을 때 조작 안내 줄(Esc 뒤로 앞까지)', () => {
  const line = (prompts: readonly { keys: readonly string[]; label: string }[]): string => prompts.map((p) => `${p.keys.join('')} ${p.label}`).join(' · ');
  const me = { kind: 'member', nickname: '달리는거북이' } as const;

  it('로그인 전: ↑↓ 항목 · Enter 로그인(줄에 단추가 하나라 ←→가 없다)', () => {
    expect(line(accountPrompts({ kind: 'guest' }, 'login'))).toBe('↑↓ 항목 · Enter 로그인');
  });

  it('로그인: ↑↓ 항목 · ←→ 이동 · Enter <포커스한 단추>', () => {
    expect(line(accountPrompts(me, 'logout'))).toBe('↑↓ 항목 · ←→ 이동 · Enter 로그아웃');
    expect(line(accountPrompts(me, 'remove'))).toBe('↑↓ 항목 · ←→ 이동 · Enter 계정 지우기');
  });

  it('로그아웃 확인 상태: Enter 로그아웃 · ↑↓ 취소(일시정지 화면의 두 번 누르기와 같은 줄)', () => {
    expect(line(accountPrompts({ ...me, armed: true }, 'logout'))).toBe('Enter 로그아웃 · ↑↓ 취소');
    // 실패 한 줄이 떠 있어도 확인 상태면 Enter 한 번에 다시 보낸다
    expect(line(accountPrompts({ ...me, armed: true, error: '로그아웃하지 못했습니다.' }, 'logout'))).toBe('Enter 로그아웃 · ↑↓ 취소');
  });

  it('보내는 중: Enter가 아무 일도 하지 않으니 빼고, 취소도 없다(이미 보냈다)', () => {
    expect(line(accountPrompts({ ...me, armed: true, busy: true }, 'logout'))).toBe('↑↓ 항목 · ←→ 이동');
  });
});
