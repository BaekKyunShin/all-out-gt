import { describe, expect, it } from 'vitest';
import { parseLaunchParams } from './launchParams';

describe('parseLaunchParams', () => {
  it('reads scene shortcuts from the query string', () => {
    const p = parseLaunchParams('?track=neo-city&car=porsche-911-gt3-rs&tod=night&weather=rain&seed=12&laps=2&ai=5&debug=1');
    expect(p).toEqual({
      track: 'neo-city',
      car: 'porsche-911-gt3-rs',
      timeOfDay: 'night',
      weather: 'rain',
      seed: 12,
      laps: 2,
      opponents: 5,
      debug: true,
      autostart: false,
      screen: undefined,
      autopilot: false,
      timeScale: 1,
      devModel: false,
      autoResolution: true,
      perfCheck: 'auto',
      mode: 'race',
      keepInputs: false,
      fullscreen: false,
      hud: true,
    });
  });

  it('ignores unknown or out-of-range values', () => {
    const p = parseLaunchParams('?tod=noon&weather=hail&laps=99&ai=-3&seed=abc');
    expect(p.timeOfDay).toBeUndefined();
    expect(p.weather).toBeUndefined();
    expect(p.laps).toBe(10);
    expect(p.opponents).toBe(0);
    expect(p.seed).toBeUndefined();
  });

  it('초대 주소의 방 코드(room): 공백과 하이픈은 빼고 숫자 여섯 자리만', () => {
    const room = (q: string): string | undefined => parseLaunchParams(q).room;
    expect(room('?room=482913')).toBe('482913');
    expect(room('?room=482%20913')).toBe('482913');
    expect(room('?room=482+913')).toBe('482913');
    expect(room('?room=482-913&quality=low')).toBe('482913');
    expect(room('?room=004201')).toBe('004201');
    for (const q of ['', '?room=', '?room', '?room=48291', '?room=4829131', '?room=48291a']) expect(room(q), q).toBeUndefined();
  });

  it('defaults to a plain launch', () => {
    const p = parseLaunchParams('');
    expect(p.debug).toBe(false);
    expect(p.autostart).toBe(false);
    expect(p.track).toBeUndefined();
  });

  it('treats autostart as a shortcut', () => {
    expect(parseLaunchParams('?autostart').autostart).toBe(true);
  });

  it('screen은 메뉴로 시작할 때 처음 열 화면 — 지금은 계정 화면(account)만, 모르는 값은 없음', () => {
    expect(parseLaunchParams('?screen=account').screen).toBe('account');
    expect(parseLaunchParams('?screen=garage').screen).toBeUndefined();
    expect(parseLaunchParams('').screen).toBeUndefined();
  });
});

describe('차 색', () => {
  it('paint는 여섯 자리 16진수 색(#은 있어도 없어도 된다)', () => {
    expect(parseLaunchParams('?paint=2366c4').paint).toBe(0x2366c4);
    expect(parseLaunchParams('?paint=%23B5121B').paint).toBe(0xb5121b);
    expect(parseLaunchParams('?paint=000000').paint).toBe(0);
  });

  it('없거나 색이 아니면 정하지 않는다(모델 원래 색)', () => {
    expect(parseLaunchParams('').paint).toBeUndefined();
    for (const bad of ['red', 'fff', '2366c4ff', '12345g', '']) expect(parseLaunchParams(`?paint=${bad}`).paint, bad).toBeUndefined();
  });
});

describe('그래픽 품질·해상도 자동 조절', () => {
  it('quality는 low·medium·high만 받는다(없거나 모르는 값은 정하지 않음 → 저장된 설정)', () => {
    expect(parseLaunchParams('?quality=medium').quality).toBe('medium');
    expect(parseLaunchParams('?quality=ultra').quality).toBeUndefined();
    expect(parseLaunchParams('').quality).toBeUndefined();
  });

  it('drs=0이면 해상도 자동 조절을 끈다(측정·비교용), 기본은 켬', () => {
    expect(parseLaunchParams('?drs=0').autoResolution).toBe(false);
    expect(parseLaunchParams('').autoResolution).toBe(true);
    expect(parseLaunchParams('?drs=1').autoResolution).toBe(true);
  });

  it('fullscreen=1(랜딩의 게임 시작 버튼)이면 타이틀에서 시작할 때 전체 화면을 켠다, 기본은 끔', () => {
    expect(parseLaunchParams('?fullscreen=1').fullscreen).toBe(true);
    expect(parseLaunchParams('').fullscreen).toBe(false);
    expect(parseLaunchParams('?fullscreen=0').fullscreen).toBe(false);
  });

  it('hud=0이면 화면 위 글자·계기를 모두 숨긴다(캡처용), 기본은 보임', () => {
    expect(parseLaunchParams('?hud=0').hud).toBe(false);
    expect(parseLaunchParams('?hud=false').hud).toBe(false);
    expect(parseLaunchParams('').hud).toBe(true);
    expect(parseLaunchParams('?hud=1').hud).toBe(true);
  });

  it('perfcheck: 없으면 auto, 0·off면 끔, slow면 느린 PC 흉내(시험용)', () => {
    expect(parseLaunchParams('').perfCheck).toBe('auto');
    expect(parseLaunchParams('?perfcheck=0').perfCheck).toBe('off');
    expect(parseLaunchParams('?perfcheck=off').perfCheck).toBe('off');
    expect(parseLaunchParams('?perfcheck=slow').perfCheck).toBe('slow');
    expect(parseLaunchParams('?perfcheck=1').perfCheck).toBe('auto');
  });
});

describe('출발·결승 연출 스위치', () => {
  it('cine=0이면 끄고 cine=1이면 켠다(없으면 정하지 않음)', () => {
    expect(parseLaunchParams('?cine=0').cinematic).toBe(false);
    expect(parseLaunchParams('?cine=1').cinematic).toBe(true);
    expect(parseLaunchParams('').cinematic).toBeUndefined();
  });
});

describe('레이스 시험용 옵션', () => {
  it('autopilot은 플래그, timescale은 1~8 정수', () => {
    const p = parseLaunchParams('?autopilot=1&timescale=4');
    expect(p.autopilot).toBe(true);
    expect(p.timeScale).toBe(4);
    expect(parseLaunchParams('?timescale=30').timeScale).toBe(8);
    expect(parseLaunchParams('').autopilot).toBe(false);
    expect(parseLaunchParams('').timeScale).toBe(1);
  });
});

describe('개발용 실사 시험 모델', () => {
  it('devmodel 플래그(기본 꺼짐)', () => {
    expect(parseLaunchParams('?devmodel=1').devModel).toBe(true);
    expect(parseLaunchParams('').devModel).toBe(false);
  });
});

describe('달리는 종류(mode)', () => {
  it('mode=challenge면 기록 도전, 없거나 모르는 값이면 레이스', () => {
    expect(parseLaunchParams('?mode=challenge').mode).toBe('challenge');
    expect(parseLaunchParams('').mode).toBe('race');
    expect(parseLaunchParams('?mode=race').mode).toBe('race');
    expect(parseLaunchParams('?mode=x').mode).toBe('race');
  });
});

describe('자동 주행 판의 조작 기록(keepinputs)', () => {
  it('keepinputs 플래그(기본 꺼짐) — 쓸지는 빌드가 정한다(keepsChallengeInputs)', () => {
    expect(parseLaunchParams('?keepinputs=1').keepInputs).toBe(true);
    expect(parseLaunchParams('?keepinputs=0').keepInputs).toBe(false);
    expect(parseLaunchParams('').keepInputs).toBe(false);
  });
});
