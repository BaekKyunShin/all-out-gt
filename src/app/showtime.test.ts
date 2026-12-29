import { describe, expect, it } from 'vitest';
import { AERIAL, INTRO, INTRO_DURATION } from '../render/camera/cinematic';
import type { RacePhase } from '../sim/race/session';
import { SHOW, Showtime, goPunch, hintLayout, showOptionsFor, slowMotion, type ShowEvent, type ShowOptions } from './showtime';

const FULL = { intro: true, finish: true };
const FAST = { intro: false, finish: false };

/** dt씩 seconds초 동안 돌리며 생긴 일을 모은다. */
function run(s: Showtime, seconds: number, race: RacePhase = 'countdown', dt = 1 / 60): ShowEvent[] {
  const all: ShowEvent[] = [];
  for (let t = 0; t < seconds - 1e-9; t += dt) all.push(...s.update(dt, race));
  return all;
}

describe('출발 전 시네마틱 단계', () => {
  it('시작하면 시네마틱부터, 그동안 카운트다운 시계는 멈춘다', () => {
    const s = new Showtime(FULL);
    expect(s.begin()).toBe('intro');
    expect(s.phase).toBe('intro');
    expect(s.clockRunning).toBe(false);
    expect(s.camera).toBe('intro');
  });

  it('시네마틱이 끝나면 한 번만 introEnd를 내고 그리드(카운트다운)로 넘어간다', () => {
    const s = new Showtime(FULL);
    s.begin();
    const events = run(s, INTRO_DURATION + 0.5);
    expect(events.filter((e) => e === 'introEnd')).toHaveLength(1);
    expect(s.phase).toBe('grid');
    expect(s.clockRunning).toBe(true);
    expect(s.camera).toBeNull();
  });

  it('레터박스는 시네마틱 내내 덮여 있다가 끝날 때 걷힌다', () => {
    const s = new Showtime(FULL);
    s.begin();
    run(s, 0.5);
    expect(s.letterbox).toBe(1);
    run(s, INTRO_DURATION - 1.5);
    expect(s.letterbox).toBe(1);
    run(s, 1.5);
    expect(s.letterbox).toBe(0);
  });

  it('타이틀 카드는 드론 샷에서 잠깐 뒤 나타났다가 영웅 샷으로 넘어가기 전 사라진다', () => {
    const s = new Showtime(FULL);
    s.begin();
    expect(s.title).toBe(0);
    run(s, 1.2);
    expect(s.title).toBe(1);
    run(s, INTRO.drone - 1.2);
    expect(s.title).toBe(0);
  });

  it('아무 키나 누르면 검은 화면으로 잠깐 닫혔다 열리며 바로 카운트다운', () => {
    const s = new Showtime(FULL);
    s.begin();
    run(s, 1);
    expect(s.skip()).toBe(true);
    // 두 번 눌러도 한 번만
    expect(s.skip()).toBe(false);
    const events = run(s, SHOW.dipIn + 0.02);
    expect(events).toContain('introEnd');
    expect(s.phase).toBe('grid');
    expect(s.fade).toBeGreaterThan(0.8);
    expect(s.title).toBe(0);
    expect(s.letterbox).toBe(0);
    run(s, SHOW.dipOut + 0.05);
    expect(s.fade).toBe(0);
  });

  it('검은 화면이 닫히는 동안은 아직 시네마틱 카메라', () => {
    const s = new Showtime(FULL);
    s.begin();
    run(s, 1);
    s.skip();
    run(s, SHOW.dipIn * 0.5);
    expect(s.phase).toBe('intro');
    expect(s.fade).toBeGreaterThan(0.3);
    expect(s.fade).toBeLessThan(1);
  });

  it('시네마틱이 아닐 때는 건너뛰기가 아무 일도 하지 않는다', () => {
    const s = new Showtime(FULL);
    s.begin();
    run(s, INTRO_DURATION + 0.1);
    expect(s.skip()).toBe(false);
    expect(s.fade).toBe(0);
  });

  it('시험·자동 주행(연출 끔)에서는 곧바로 그리드', () => {
    const s = new Showtime(FAST);
    expect(s.begin()).toBe('grid');
    expect(s.clockRunning).toBe(true);
    expect(s.letterbox).toBe(0);
    expect(s.skip()).toBe(false);
  });

  it('다시 시작하면 처음부터', () => {
    const s = new Showtime(FULL);
    s.begin();
    run(s, INTRO_DURATION + 1);
    run(s, 1, 'racing');
    s.begin();
    expect(s.phase).toBe('intro');
    expect(s.t).toBe(0);
  });

  it('다시 하기는 시네마틱 없이 검은 화면에서 열리며 곧바로 카운트다운', () => {
    const s = new Showtime(FULL);
    s.begin();
    run(s, INTRO_DURATION + 1);
    run(s, 3, 'racing');
    expect(s.begin(false)).toBe('grid');
    expect(s.clockRunning).toBe(true);
    expect(s.fade).toBe(1);
    run(s, SHOW.dipOut + 0.05);
    expect(s.fade).toBe(0);
    expect(s.letterbox).toBe(0);
  });
});

describe('출발(GO) 순간', () => {
  it('세션이 경주로 바뀌는 프레임에 go를 한 번 낸다', () => {
    const s = new Showtime(FULL);
    s.begin();
    run(s, INTRO_DURATION + 0.1);
    expect(run(s, 1, 'countdown')).not.toContain('go');
    const events = run(s, 1, 'racing');
    expect(events.filter((e) => e === 'go')).toHaveLength(1);
    expect(s.phase).toBe('race');
  });

  it('번쩍임은 바로 최대였다가 금방 사라지고, 카메라 밀림·화각은 잠깐 커졌다 돌아온다', () => {
    const p0 = goPunch(0);
    expect(p0.flash).toBeGreaterThan(0.15);
    expect(goPunch(0.35).flash).toBeLessThan(0.05);
    let maxPush = 0;
    let maxFov = 0;
    for (let t = 0; t < 0.4; t += 0.01) {
      maxPush = Math.max(maxPush, goPunch(t).push);
      maxFov = Math.max(maxFov, goPunch(t).fov);
    }
    expect(p0.push).toBeLessThan(0.05);
    expect(maxPush).toBeGreaterThan(0.4);
    expect(maxFov).toBeGreaterThan(3);
    const late = goPunch(2.5);
    expect(late.flash + late.push + late.fov + late.shake).toBeLessThan(0.02);
  });

  it('경주 단계가 아니면 펀치가 없다', () => {
    const s = new Showtime(FULL);
    s.begin();
    expect(s.punch().flash).toBe(0);
    run(s, INTRO_DURATION + 0.1);
    s.update(1 / 60, 'racing');
    expect(s.punch().flash).toBeGreaterThan(0.1);
  });
});

describe('방 시계를 따르는 출발(친구 방)', () => {
  const go = (sinceGo: number): Showtime => {
    const s = new Showtime(FAST);
    s.begin(false);
    expect([...s.update(0.016, 'racing', sinceGo)]).toEqual(['go']);
    return s;
  };

  it('제때 출발하면 레이스와 같은 번쩍임 · 카메라 밀림이 있다', () => {
    expect(go(0.008).punch().flash).toBeGreaterThan(0.15);
  });

  it('창을 떠나 있다 돌아오면 그사이 흐른 만큼 지나 있다: 늦은 GO 연출이 없고, 조작 안내도 그만큼 일찍 사라진다', () => {
    const late = go(6);
    expect(late.punch()).toEqual({ flash: 0, push: 0, fov: 0, shake: 0 });
    expect(late.t).toBe(6);
    late.update(0.1, 'racing', 20);
    expect(late.t).toBe(20);
  });
});

describe('결승', () => {
  function racing(opts: ShowOptions = FULL): Showtime {
    const s = new Showtime(opts);
    s.begin();
    run(s, INTRO_DURATION + 0.1);
    run(s, 2, 'racing');
    return s;
  }

  it('플레이어가 결승선을 지나면 finish → 잠시 뒤 results를 한 번씩 낸다', () => {
    const s = racing();
    const first = s.update(1 / 60, 'finished');
    expect(first).toEqual(['finish']);
    expect(s.phase).toBe('finish');
    expect(s.camera).toBe('finish');
    const events = run(s, SHOW.results + 0.2, 'finished');
    expect(events.filter((e) => e === 'results')).toHaveLength(1);
    expect(events).not.toContain('finish');
    expect(s.phase).toBe('results');
    // 결과표 뒤에도 회전 카메라는 계속 돈다
    expect(s.camera).toBe('finish');
  });

  it('결승 슬로모션: 빠르게 느려졌다가 결과표 즈음 원래 빠르기로', () => {
    const s = racing();
    s.update(1 / 60, 'finished');
    run(s, SHOW.slowIn + 0.1, 'finished');
    expect(s.simScale).toBeCloseTo(SHOW.slowScale, 5);
    run(s, SHOW.slowHold + SHOW.slowOut, 'finished');
    expect(s.simScale).toBe(1);
  });

  it('슬로모션 곡선은 끊김 없이 0.25~1 사이', () => {
    let prev = slowMotion(0);
    expect(prev).toBe(1);
    for (let t = 0; t < 4; t += 1 / 120) {
      const v = slowMotion(t);
      expect(v).toBeGreaterThanOrEqual(SHOW.slowScale - 1e-9);
      expect(v).toBeLessThanOrEqual(1);
      expect(Math.abs(v - prev)).toBeLessThan(0.06);
      prev = v;
    }
  });

  it('연출을 끄면 결승 프레임에 바로 결과표', () => {
    const s = racing(FAST);
    const events = s.update(1 / 60, 'finished');
    expect(events).toEqual(['finish', 'results']);
    expect(s.phase).toBe('results');
    expect(s.simScale).toBe(1);
    expect(s.camera).toBeNull();
  });

  describe('친구 방: 달리는 사람이 남아 있어 느려지지 않는다', () => {
    const LIVE = { intro: false, finish: 'live' } as const;

    it('회전 카메라 · 레터박스 · 결과의 차례는 같고 시간은 그대로 간다', () => {
      const s = racing(LIVE);
      expect(s.update(1 / 60, 'finished')).toEqual(['finish']);
      expect([s.phase, s.camera]).toEqual(['finish', 'finish']);
      for (let t = 0; t < SHOW.results + 1; t += 1 / 60) {
        s.update(1 / 60, 'finished');
        expect(s.simScale).toBe(1);
      }
      expect([s.phase, s.camera]).toEqual(['results', 'finish']);
      expect(s.letterbox).toBeCloseTo(SHOW.finishBars, 5);
    });

    it('연출의 시계는 방 시계로 내 판이 끝난 때부터다: 창을 떠난 사이에 끝났으면 돌아온 화면은 이미 결과표의 구도다', () => {
      const s = racing(LIVE);
      s.update(1 / 60, 'finished', 95, 0.004);
      expect(s.finishT).toBe(0.004);
      s.update(1 / 60, 'finished', 96, 1.004);
      expect(s.finishT).toBe(1.004);

      const late = racing(LIVE);
      expect([...late.update(1 / 60, 'finished', 120, 20)]).toEqual(['finish']);
      expect(late.finishT).toBe(20);
      expect(late.letterbox).toBeCloseTo(SHOW.finishBars, 5);
      expect([...late.update(1 / 60, 'finished', 120, 20.02)]).toEqual(['results']);
    });
  });

  it('결승 연출 중에는 레터박스가 얇게 들어온다', () => {
    const s = racing();
    expect(s.letterbox).toBe(0);
    s.update(1 / 60, 'finished');
    run(s, 1, 'finished');
    expect(s.letterbox).toBeGreaterThan(0.3);
    expect(s.letterbox).toBeLessThan(1);
  });
});

describe('연출을 켤지', () => {
  it('보통은 켜고, 자동 주행·배속 시험에서는 끈다', () => {
    expect(showOptionsFor({ autopilot: false, timeScale: 1 })).toEqual({ intro: true, finish: true });
    expect(showOptionsFor({ autopilot: true, timeScale: 1 })).toEqual({ intro: false, finish: false });
    expect(showOptionsFor({ autopilot: false, timeScale: 8 })).toEqual({ intro: false, finish: false });
  });

  it('cine 주소 값이 있으면 그것을 따른다', () => {
    expect(showOptionsFor({ autopilot: true, timeScale: 1, cinematic: true })).toEqual({ intro: true, finish: true });
    expect(showOptionsFor({ autopilot: false, timeScale: 1, cinematic: false })).toEqual({ intro: false, finish: false });
  });
});

describe('조작 안내', () => {
  const base = { phase: 'grid' as const, sinceGo: 0, manual: null };

  // 사용자 피드백(2026-12-02): 조작키가 게임 시작 때 나와야 한다 → 첫 레이스만이 아니라 매 레이스.
  // 출발 전에만 보이므로 카운트다운 동안은 가운데에 크게, 출발하면 아래로 내려가 10초 더.
  it('매 레이스 카운트다운 동안은 화면 가운데에 크게', () => {
    expect(hintLayout(base)).toBe('big');
  });

  it('출발하면 아래로 내려가 10초 동안 보이고 사라진다', () => {
    expect(SHOW.hintAfterGo).toBe(10);
    expect(hintLayout({ ...base, phase: 'race', sinceGo: 1 })).toBe('normal');
    expect(hintLayout({ ...base, phase: 'race', sinceGo: 9.9 })).toBe('normal');
    expect(hintLayout({ ...base, phase: 'race', sinceGo: 10.05 })).toBe('off');
  });

  it('출발하고도 ↑를 한 번도 누르지 않은 사람에게는 걷지 않는다(다른 키로 몰려는 사람이 안내마저 잃지 않게). H로 껐거나 조용한 판이면 없다', () => {
    const idle = { ...base, phase: 'race', sinceGo: 60, idle: true } as const;
    expect(hintLayout(idle)).toBe('normal');
    expect(hintLayout({ ...idle, room: true })).toBe('normal');
    expect(hintLayout({ ...idle, manual: false })).toBe('off');
    expect(hintLayout({ ...idle, quiet: true })).toBe('off');
    expect(hintLayout({ ...idle, phase: 'finish' })).toBe('off');
    expect(hintLayout({ ...idle, lost: 'wrong' })).toBe('wrong');
  });

  it('시네마틱·결승 연출 중에는 없다', () => {
    expect(hintLayout({ ...base, phase: 'intro' })).toBe('off');
    expect(hintLayout({ ...base, phase: 'finish' })).toBe('off');
  });

  it('H로 직접 켜고 끈 값이 우선', () => {
    expect(hintLayout({ ...base, manual: false })).toBe('off');
    expect(hintLayout({ ...base, phase: 'race', sinceGo: 30, manual: true })).toBe('normal');
    expect(hintLayout({ ...base, manual: true })).toBe('big');
  });

  it('친구 방: 신호등 앞에서도 아래 자리에 둔다 — 가운데는 옆에 선 친구들의 이름표 자리다', () => {
    const room = { ...base, room: true };
    expect(hintLayout(room)).toBe('normal');
    expect(hintLayout({ ...room, manual: true })).toBe('normal');
    expect(hintLayout({ ...room, manual: false })).toBe('off');
    expect(hintLayout({ ...room, phase: 'race', sinceGo: 9.9 })).toBe('normal');
    expect(hintLayout({ ...room, phase: 'race', sinceGo: 10.05 })).toBe('off');
  });

  it('친구 방: 켜 두었어도 내 판이 끝나면 걷는다. 결과표가 메뉴가 아니라 레이스 화면에 뜬다', () => {
    for (const phase of ['finish', 'results'] as const) expect(hintLayout({ ...base, room: true, phase, manual: true })).toBe('off');
  });

  it('달리다 막히거나 거꾸로 가면 그때 누를 키만 — H로 껐거나 조용한 판이어도. 달리는 중이 아니면 없다', () => {
    const late = { ...base, phase: 'race', sinceGo: 60 } as const;
    for (const lost of ['stuck', 'wrong'] as const) {
      expect(hintLayout({ ...late, lost })).toBe(lost);
      expect(hintLayout({ ...late, lost, sinceGo: 3 })).toBe(lost);
      expect(hintLayout({ ...late, lost, manual: false })).toBe(lost);
      expect(hintLayout({ ...late, lost, manual: true })).toBe(lost);
      expect(hintLayout({ ...late, lost, quiet: true })).toBe(lost);
      expect(hintLayout({ ...late, lost, room: true })).toBe(lost);
      for (const phase of ['intro', 'finish', 'results'] as const) expect(hintLayout({ ...late, lost, phase })).toBe('off');
      expect(hintLayout({ ...late, lost, phase: 'grid' })).toBe('big');
    }
  });

  it('조용한 판(기록 도전 다시 시작): 큰 안내 없이 끔, H로 켠 값은 따른다', () => {
    expect(hintLayout({ phase: 'grid', sinceGo: 0, quiet: true })).toBe('off');
    expect(hintLayout({ phase: 'race', sinceGo: 1, quiet: true })).toBe('off');
    expect(hintLayout({ phase: 'grid', sinceGo: 0, quiet: true, manual: true })).toBe('big');
    expect(hintLayout({ phase: 'race', sinceGo: 1, quiet: true, manual: true })).toBe('normal');
  });
});

describe('연출 옵션 바꾸기(기록 도전)', () => {
  it('setOptions({ intro: false, finish: false }) 뒤에는 시네마틱 없이 그리드, 결승 프레임에 바로 결과표(슬로모션·결승 카메라 없음)', () => {
    const s = new Showtime(FULL);
    s.setOptions(FAST);
    expect(s.begin(true)).toBe('grid');
    run(s, 1, 'racing');
    const events = s.update(1 / 60, 'finished');
    expect(events).toEqual(['finish', 'results']);
    expect(s.simScale).toBe(1);
    expect(s.camera).toBeNull();
    expect(s.letterbox).toBe(0);
  });

  it('다시 켜면 원래 연출', () => {
    const s = new Showtime(FAST);
    s.setOptions(FULL);
    expect(s.begin()).toBe('intro');
  });

  it('밖에서 넘긴 옵션 객체를 나중에 바꿔도 따라가지 않는다', () => {
    const opts = { intro: false, finish: false };
    const s = new Showtime(FULL);
    s.setOptions(opts);
    opts.intro = true;
    expect(s.begin()).toBe('grid');
  });
});

describe('다시 시작 암전', () => {
  it('begin(false, 길이, dip): 연출을 꺼도 dip초 동안 검은 화면에서 열린다', () => {
    const s = new Showtime(FAST);
    s.begin(false, INTRO_DURATION, SHOW.retryDip);
    expect(SHOW.retryDip).toBe(0.2);
    expect(s.phase).toBe('grid');
    expect(s.fade).toBe(1);
    run(s, 0.1);
    expect(s.fade).toBeGreaterThan(0.2);
    expect(s.fade).toBeLessThan(0.8);
    run(s, 0.12);
    expect(s.fade).toBe(0);
  });

  it('dip을 주지 않으면 전과 같다: 연출을 끄면 암전 없음, 켜면 다시 하기는 dipOut초', () => {
    const fast = new Showtime(FAST);
    fast.begin(false);
    expect(fast.fade).toBe(0);
    const full = new Showtime(FULL);
    full.begin(false);
    expect(full.fade).toBe(1);
    run(full, SHOW.dipOut * 0.6);
    expect(full.fade).toBeGreaterThan(0);
    run(full, SHOW.dipOut * 0.5);
    expect(full.fade).toBe(0);
  });
});

describe('트랙별 시네마틱 길이(항공 첫 컷)', () => {
  it('begin에 시네마틱 길이를 주면 그만큼 시네마틱이 이어지고 레터박스도 그 끝에서 걷힌다', () => {
    const s = new Showtime({ intro: true, finish: true });
    const length = INTRO_DURATION + AERIAL.duration;
    s.begin(true, length);
    s.update(INTRO_DURATION + 0.2, 'countdown');
    expect(s.phase).toBe('intro');
    expect(s.letterbox).toBe(1);
    const ev = s.update(AERIAL.duration, 'countdown');
    expect(ev).toContain('introEnd');
    expect(s.phase).toBe('grid');
  });
});
