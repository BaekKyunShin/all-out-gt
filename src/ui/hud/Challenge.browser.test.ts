/// <reference types="@vitest/browser-playwright" />
// ↑ cdp()의 send 타입(플레이우라이트 제공자가 vitest/browser의 CDPSession을 넓힌다 — 움직임 줄이기 흉내).
import '../styles/fonts';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { outcomeView, rivalOutcomeView } from '../../app/challengeOutcome';
import type { SubmitResult } from '../../save/ghostStore';
import { HOLD_NOTE, MY_BEST_LABEL } from '../copy';
import { ControlsHint } from './ControlsHint';
import { Hud } from './Hud';
import { RANK_LATE_ROLL_MS } from '../online/rankLine';
import { RANK_TEXT } from '../online/rankLineModel';
import type { HudState, MinimapMarker, RankState } from './types';

// 기록 도전 HUD(설계 docs/plans/2026-12-05-time-trial-design.md 2-2·2-3·2-4): 타워·이름표·미니맵 고리·안내 카드·결과 판·다시 시작 키.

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
    totalLaps: 1,
    lapTimeMs: 0,
    ...over,
  };
}

const submit = (o: Partial<SubmitResult>): SubmitResult => ({ newBest: false, carBest: false, prevBestMs: undefined, prevCarBestMs: undefined, ...o });

let host: HTMLDivElement;
let hud: Hud;
const q = <T extends Element = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const text = (sel: string): string => q(sel).textContent ?? '';
/** 실제로 화면에 그려지는가(조상까지 display: none이 아니고 크기가 있다). */
const shownEl = (el: HTMLElement): boolean => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};
const shown = (sel: string): boolean => {
  const el = host.querySelector<HTMLElement>(sel);
  return el !== null && shownEl(el);
};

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

describe('기록 도전 타워(setSolo)', () => {
  it('순위표·순위 배지·스킬 체인·니어미스 번쩍임을 숨기고, 타워 머리를 「기록 도전」으로, 「최고」를 「목표」로, 「직전」 칸은 뺀다', () => {
    hud.setStandings([{ id: 'p', position: 1, name: '911 GT3 RS', gapMs: 0, isPlayer: true }], [null, null, null]);
    hud.update(state({ position: 1, totalCars: 8 }), [], DT);
    expect(shown('.hud-stand')).toBe(true);
    expect(shown('.hud-pos')).toBe(true);
    expect(text('.hud-lap__head .hud-k')).toBe('랩');

    hud.setSolo(true);
    hud.update(state({ position: 1, totalCars: 8, bestLapMs: 92410 }), [], DT);
    expect(host.querySelector('.hud')!.classList.contains('is-solo')).toBe(true);
    expect(shown('.hud-stand')).toBe(false);
    expect(shown('.hud-pos')).toBe(false);
    expect(getComputedStyle(q('.hud-sc')).display).toBe('none');
    expect(getComputedStyle(q('.hud-edge')).display).toBe('none');
    expect(text('.hud-lap__head .hud-k')).toBe('기록 도전');
    expect(q('.hud-lap__count').hidden).toBe(true);
    expect(q('.hud-lap__total').hidden).toBe(true);
    // 아래 줄은 「목표 …」만(레이스 타워의 「직전」은 기록 도전에서 뺀다).
    const splits = (): (string | null)[] => [...host.querySelectorAll<HTMLElement>('.hud-lap__split')].filter((e) => shownEl(e)).map((e) => e.querySelector('.hud-k')!.textContent);
    expect(splits()).toEqual(['목표']);
    // 속도계·부스트는 그대로
    expect(shown('.hud-cluster')).toBe(true);

    hud.setSolo(false);
    expect(text('.hud-lap__head .hud-k')).toBe('랩');
    expect(q('.hud-lap__count').hidden).toBe(false);
    expect(splits()).toEqual(['최고', '직전']);
    expect(shown('.hud-stand')).toBe(true);
  });

  it('차이 딱지: 앞서면 초록 −0.42, 뒤지면 노랑 +0.31', () => {
    hud.setSolo(true);
    hud.update(state({ deltaMs: -420 }), [], DT);
    expect(q('.hud-delta').hidden).toBe(false);
    expect(text('.hud-delta')).toBe('−0.42');
    expect(q('.hud-delta').classList.contains('is-ahead')).toBe(true);
    hud.update(state({ deltaMs: 310 }), [], DT);
    expect(text('.hud-delta')).toBe('+0.31');
    expect(q('.hud-delta').classList.contains('is-behind')).toBe(true);
  });

  it('첫 판 메모: 차이 딱지 자리에 글자, 차이 숫자는 숨긴다. undefined면 되돌린다', () => {
    hud.setSolo(true);
    hud.setLapNote('첫 기록');
    hud.update(state({ deltaMs: -420 }), [], DT);
    expect(shown('.hud-lap__note')).toBe(true);
    expect(text('.hud-lap__note')).toBe('첫 기록');
    expect(shown('.hud-delta')).toBe(false);
    hud.setLapNote(undefined);
    hud.update(state({ deltaMs: -420 }), [], DT);
    expect(shown('.hud-lap__note')).toBe(false);
    expect(shown('.hud-delta')).toBe(true);
  });

  it('견줄 목표가 없으면(첫 판) 목표 줄을 숨긴다 — 「첫 기록」 메모가 이미 말한다. 레이스 타워의 빈 최고 줄은 그대로', () => {
    hud.setSolo(true);
    hud.setLapNote('첫 기록');
    hud.update(state({ lapTimeMs: 4210 }), [], DT);
    expect(shown('.hud-lap__splits'), '첫 판: 목표 줄 없음').toBe(false);
    expect(shown('.hud-lap__note')).toBe(true);
    expect(shown('.hud-lap__time')).toBe(true);

    hud.setLapNote(undefined);
    hud.update(state({ lapTimeMs: 4210, bestLapMs: 92410 }), [], DT);
    expect(shown('.hud-lap__splits'), '목표가 있으면 목표 줄').toBe(true);
    expect(text('.hud-lap__split.is-best')).toBe('목표1:32.410');

    // 레이스 타워: 첫 랩 전에도 「최고 --:--.---」·「직전 --:--.---」 줄은 그대로.
    hud.setSolo(false);
    hud.update(state({ lapTimeMs: 4210 }), [], DT);
    expect(shown('.hud-lap__splits')).toBe(true);
    expect(text('.hud-lap__best')).toBe('--:--.---');
    hud.setSolo(true);
    hud.update(state({ lapTimeMs: 4210 }), [], DT);
    expect(shown('.hud-lap__splits')).toBe(false);
  });

  it('상대 판: 아래 줄 이름표 「목표」 자리에 닉네임(setOpponentName), undefined면 「목표」 — setSolo(true)를 다시 불러도 그대로, 레이스 타워는 「최고」', () => {
    const label = (): string => text('.hud-lap__split.is-best .hud-k');
    hud.setSolo(true);
    hud.update(state({ bestLapMs: 92410 }), [], DT);
    expect(label()).toBe('목표');
    hud.setOpponentName('달리는거북이');
    expect(label()).toBe('달리는거북이');
    expect(text('.hud-lap__split.is-best')).toBe('달리는거북이1:32.410');
    hud.setSolo(true);
    expect(label()).toBe('달리는거북이');
    hud.setSolo(false);
    expect(label()).toBe('최고');
    hud.setOpponentName('rivalB');
    expect(label(), '레이스 타워에서는 「최고」 그대로').toBe('최고');
    hud.setSolo(true);
    expect(label()).toBe('rivalB');
    hud.setOpponentName(undefined);
    expect(label()).toBe('목표');
  });

  it('setSolo(false)는 기록 도전에서만 쓰는 것(메모·이름표·안내 카드·결과 판)을 모두 걷는다', () => {
    hud.setSolo(true);
    hud.setLapNote('첫 기록');
    hud.setGhostTag({ x: 640, y: 300, scale: 1 });
    hud.showChallengeIntro('⌫ delete', () => {});
    hud.showChallengeResult(outcomeView(submit({ newBest: true, carBest: true }), 92410));
    hud.setSolo(false);
    hud.update(state({ deltaMs: -420 }), [], DT);
    expect(shown('.hud-delta')).toBe(true);
    expect(text('.hud-delta')).toBe('−0.42');
    expect(shown('.hud-lap__note')).toBe(false);
    expect(shown('.hud-ghost')).toBe(false);
    expect(shown('.hud-ci')).toBe(false);
    expect(shown('.hud-cr')).toBe(false);
  });

  it('매 프레임 불러도 되도록: 같은 값으로 다시 부르면 DOM을 건드리지 않는다', () => {
    const calls: [string, () => void][] = [
      ['setSolo(true)', () => hud.setSolo(true)],
      ['setLapNote(메모)', () => hud.setLapNote('첫 기록')],
      ['setLapNote(undefined)', () => hud.setLapNote(undefined)],
      ['setGhostTag(자리)', () => hud.setGhostTag({ x: 10, y: 20, scale: 0.8 })],
      ['setGhostTag(null)', () => hud.setGhostTag(null)],
      ['setOpponentName(닉네임)', () => hud.setOpponentName('달리는거북이')],
      ['setOpponentName(undefined)', () => hud.setOpponentName(undefined)],
      ['setHoldNote(true, rival)', () => hud.setHoldNote(true, 'rival')],
      ['setHoldNote(false)', () => hud.setHoldNote(false)],
      ['hideChallengeIntro()', () => hud.hideChallengeIntro()],
      ['hideResults()', () => hud.hideResults()],
      ['setSolo(false)', () => hud.setSolo(false)],
    ];
    const watch = new MutationObserver(() => {});
    for (const [name, call] of calls) {
      call();
      watch.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
      call();
      const changed = watch.takeRecords();
      watch.disconnect();
      expect(changed.map((m) => `${m.type} ${(m.target as Element).className ?? ''} ${m.attributeName ?? ''}`), name).toEqual([]);
    }
  });

  it('메모가 타워 머리 글자·랩 시간과 겹치지 않는다', async () => {
    await document.fonts.ready;
    hud.setSolo(true);
    hud.setLapNote('첫 기록');
    hud.update(state({ lapTimeMs: 92410 }), [], DT);
    const note = q('.hud-lap__note').getBoundingClientRect();
    const label = q('.hud-lap__head .hud-k').getBoundingClientRect();
    const time = q('.hud-lap__time').getBoundingClientRect();
    const tower = q('.hud-tower').getBoundingClientRect();
    expect(note.left).toBeGreaterThan(label.right);
    expect(note.bottom).toBeLessThanOrEqual(time.top + 1);
    expect(note.right).toBeLessThanOrEqual(tower.right);
  });
});

describe('기록 도전 타워: 차이는 랩 시간 오른쪽에 크게(시안 B)', () => {
  const initialViewport = { width: window.innerWidth, height: window.innerHeight };
  afterAll(() => page.viewport(initialViewport.width, initialViewport.height));
  const box = (sel: string): DOMRect => q(sel).getBoundingClientRect();

  for (const [w, h] of [
    [1280, 720],
    [1280, 650],
    [1366, 657],
  ] as const) {
    it(`${w}×${h}: 딱지가 랩 시간과 같은 줄 오른쪽(겹치지 않고 타워 안), 글자 약 24px, 나타나고 사라져도 타워 폭이 그대로`, async () => {
      await page.viewport(w, h);
      host.style.cssText = 'position:fixed;inset:0';
      hud.setSolo(true);
      hud.update(state({ lapTimeMs: 92410, bestLapMs: 92410, lastLapMs: 93105 }), [], DT);
      await document.fonts.ready;
      const before = box('.hud-tower').width;
      hud.update(state({ lapTimeMs: 92410, bestLapMs: 92410, lastLapMs: 93105, deltaMs: -420 }), [], DT);
      const delta = box('.hud-delta');
      const time = box('.hud-lap__time');
      const tower = box('.hud-tower');
      expect(q('.hud-delta').parentElement).toBe(q('.hud-lap__main'));
      expect(delta.left).toBeGreaterThan(time.right);
      // 같은 줄: 딱지 가운데가 랩 시간 높이 안
      expect((delta.top + delta.bottom) / 2).toBeGreaterThan(time.top);
      expect((delta.top + delta.bottom) / 2).toBeLessThan(time.bottom);
      expect(delta.right).toBeLessThanOrEqual(tower.right - 8);
      expect(parseFloat(getComputedStyle(q('.hud-delta')).fontSize)).toBeCloseTo(24, 0);
      expect(tower.width).toBeCloseTo(before, 0);
      // 아래 줄은 「목표 …」 하나: 랩 시간과 같은 왼쪽 정렬선, 직전 칸은 그리지 않는다(값을 받아도).
      const goal = box('.hud-lap__split.is-best');
      expect(goal.left).toBeCloseTo(time.left, 0);
      expect(goal.top).toBeGreaterThanOrEqual(time.bottom - 1);
      expect(goal.bottom).toBeLessThanOrEqual(tower.bottom);
      expect(shown('.hud-lap__last')).toBe(false);
      // 뒤질 때(+, 노랑)도 같은 자리
      hud.update(state({ lapTimeMs: 92410, bestLapMs: 92410, lastLapMs: 93105, deltaMs: 310 }), [], DT);
      expect(box('.hud-delta').left).toBeCloseTo(delta.left, 0);
      expect(box('.hud-tower').width).toBeCloseTo(before, 0);
    });
  }

  for (const [w, h] of [
    [1920, 1080],
    [1280, 720],
    [1024, 768],
  ] as const) {
    it(`${w}×${h}: 상대 판 아래 줄 — 12자 닉네임(가장 긴 닉네임)도 줄이지 않고 타워 폭은 「목표」일 때와 같다. 규칙 밖의 긴 글은 말줄임으로 줄여 타워가 넓어지지 않는다`, async () => {
      await page.viewport(w, h);
      host.style.cssText = 'position:fixed;inset:0';
      hud.setSolo(true);
      hud.update(state({ lapTimeMs: 92410, bestLapMs: 92410, deltaMs: -420 }), [], DT);
      await document.fonts.ready;
      const label = (): HTMLElement => q('.hud-lap__split.is-best .hud-k');
      const width = box('.hud-tower').width;
      for (const name of ['번개', '오늘도한계를넘는드라이버', 'WWWWWWWWWWWW', '레드라인브레이커King']) {
        hud.setOpponentName(name);
        expect(label().scrollWidth, name).toBeLessThanOrEqual(label().clientWidth);
        expect(box('.hud-tower').width, name).toBeCloseTo(width, 0);
        // 이름과 목표 시각이 겹치지 않는다(같은 줄)
        expect(label().getBoundingClientRect().right, name).toBeLessThanOrEqual(box('.hud-lap__best').left);
      }
      hud.setOpponentName('가나다라마바사아자차카타파하가나다라마바사아자차카타');
      expect(label().scrollWidth).toBeGreaterThan(label().clientWidth);
      expect(getComputedStyle(label()).textOverflow).toBe('ellipsis');
      expect(box('.hud-tower').right).toBeLessThanOrEqual(box('.hud-tower').left + width * 1.25);
    });
  }

  it('레이스 타워는 그대로: 딱지는 머리 줄(랩 1/3) 오른쪽 끝에 작게 떠 있다', async () => {
    await page.viewport(1280, 720);
    host.style.cssText = 'position:fixed;inset:0';
    hud.update(state({ lap: 2, totalLaps: 3, lapTimeMs: 62410, deltaMs: -420 }), [], DT);
    await document.fonts.ready;
    const delta = box('.hud-delta');
    const time = box('.hud-lap__time');
    const tower = box('.hud-tower');
    expect(getComputedStyle(q('.hud-delta')).position).toBe('absolute');
    expect(delta.top).toBeLessThan(time.top);
    // 위 13u · 오른쪽 20u(1280에서 u = 0.75px)
    expect(delta.top - tower.top).toBeCloseTo(9.75, 0);
    expect(tower.right - delta.right).toBeCloseTo(15, 0);
    expect(parseFloat(getComputedStyle(q('.hud-delta')).fontSize)).toBe(15);
  });
});

describe('반투명한 차 이름표(setGhostTag)', () => {
  it('「내 최고 기록」(앞 고리 없이)을 준 화면 좌표 위에 띄우고, null이면 숨긴다', () => {
    hud.setGhostTag({ x: 640, y: 300, scale: 1 });
    expect(shown('.hud-ghost')).toBe(true);
    expect(text('.hud-ghost')).toBe('내 최고 기록');
    expect(host.querySelector('.hud-ghost__ring')).toBeNull();
    const box = host.getBoundingClientRect();
    const r = q('.hud-ghost').getBoundingClientRect();
    // 이름표 아래 가운데(가는 꼬리 끝)가 그 좌표에 닿는다.
    expect(Math.abs((r.left + r.right) / 2 - box.left - 640)).toBeLessThan(1.5);
    expect(Math.abs(r.bottom - box.top - 300)).toBeLessThan(1.5);
    hud.setGhostTag({ x: 640, y: 300, scale: 0.6 });
    const small = q('.hud-ghost').getBoundingClientRect();
    expect(small.width).toBeCloseTo(r.width * 0.6, 0);
    expect(Math.abs(small.bottom - box.top - 300)).toBeLessThan(1.5);
    hud.setGhostTag(null);
    expect(shown('.hud-ghost')).toBe(false);
  });
});

describe('반투명한 차 이름표 글자(setOpponentName)', () => {
  it('처음은 「내 최고 기록」, 상대 판이면 닉네임으로 바꾸고 undefined면 다시 「내 최고 기록」으로 — 꼬리 끝 자리는 글자가 바뀌어도 그 좌표', () => {
    hud.setGhostTag({ x: 640, y: 300, scale: 1 });
    expect(text('.hud-ghost')).toBe(MY_BEST_LABEL);
    hud.setOpponentName('달리는거북이');
    expect(text('.hud-ghost')).toBe('달리는거북이');
    const box = host.getBoundingClientRect();
    const r = q('.hud-ghost').getBoundingClientRect();
    expect(Math.abs((r.left + r.right) / 2 - box.left - 640)).toBeLessThan(1.5);
    expect(Math.abs(r.bottom - box.top - 300)).toBeLessThan(1.5);
    hud.setOpponentName(undefined);
    expect(text('.hud-ghost')).toBe('내 최고 기록');
  });
});

describe('미니맵 반투명한 차 고리', () => {
  it('kind ghost는 고리이고(속은 지도 바탕색으로 채워 흰 트랙 선이 고리 속으로 비치지 않는다 — 금지 표시로 읽혔다) 플레이어 화살 아래 층에 놓인다', () => {
    const xs: number[] = [];
    const zs: number[] = [];
    for (let i = 0; i < 400; i++) {
      xs.push(Math.cos((i / 400) * Math.PI * 2) * 100);
      zs.push(Math.sin((i / 400) * Math.PI * 2) * 100);
    }
    hud.setTrack({ xs, zs }, 0);
    const markers: MinimapMarker[] = [
      { x: 100, z: 0, yaw: 0, kind: 'player' },
      { x: 99, z: 8, yaw: 0, kind: 'ghost' },
    ];
    hud.update(state(), markers, DT);
    const ghost = q<SVGGElement>('.hud-map__marker.is-ghost');
    expect(ghost.hasAttribute('hidden')).toBe(false);
    const ring = ghost.querySelector('circle:last-child')!;
    expect(getComputedStyle(ring).fill).toBe('none');
    expect(getComputedStyle(ring).stroke).not.toBe('none');
    // 아래 판(먹색 테)이 속을 불투명한 지도 바탕색(--ink)으로 채운다: 그 위를 지나는 트랙 선이 가려진다.
    const base = ghost.querySelector('circle:first-child')!;
    expect(base).not.toBe(ring);
    const fill = getComputedStyle(base).fill;
    expect(fill).toBe('rgb(11, 13, 17)');
    expect(Number(getComputedStyle(base).fillOpacity)).toBe(1);
    // 내 차(화살 — 흰 면)와 모양이 다르다.
    expect(q('.hud-map__marker.is-player').querySelector('path')).not.toBeNull();
    expect(ghost.querySelector('path')).toBeNull();
    const player = q('.hud-map__marker.is-player');
    expect(ghost.compareDocumentPosition(player) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    hud.update(state(), [markers[0]!], DT);
    expect(ghost.hasAttribute('hidden')).toBe(true);
  });
});

describe('처음 안내 카드(showChallengeIntro)', () => {
  it('설계 2-2의 네 줄(숫자 예시 둘) + 다시 시작 키캡(받은 글자) + 아래 「Enter 시작」(헤어라인 없이 여백만)', () => {
    hud.showChallengeIntro('⌫ delete', () => {});
    expect(shown('.hud-ci')).toBe(true);
    const lines = [...host.querySelectorAll('.hud-ci__line')].map((e) => e.textContent);
    expect(lines).toEqual([
      '앞에 보이는 반투명한 차는 내가 가장 빨랐던 주행 그대로 달립니다',
      '이 차보다 먼저 들어오면 새 기록이 됩니다',
      '왼쪽 위 숫자−0.42앞서는 중+0.31뒤지는 중',
      '⌫ delete언제든 다시 시작',
    ]);
    // 첫 줄은 뜻 단위로 「…차는 / 내가 가장 빨랐던 주행 그대로 달립니다」에서 꺾는다(어느 폭에서든 「주행 / 그대로」로 갈리지 않게).
    const lead = host.querySelector('.hud-ci__lead')!;
    expect(lead.querySelectorAll('br')).toHaveLength(1);
    expect(lead.firstChild?.textContent).toBe('앞에 보이는 반투명한 차는 ');
    expect(text('.hud-ci__line:nth-child(4) kbd')).toBe('⌫ delete');
    expect(text('.hud-ci__line:nth-child(4) .hud-ci__label')).toBe('언제든 다시 시작');
    expect(text('.hud-ci__foot kbd')).toBe('Enter');
    expect(text('.hud-ci__foot .hud-ci__label')).toBe('시작');
    // 아래 「Enter 시작」 위에는 선이 없다(숫자 예시 위 헤어라인 하나로 카드를 나눈다).
    expect(getComputedStyle(q('.hud-ci__foot')).borderTopStyle).toBe('none');
    const lastRow = q('.hud-ci__line:nth-child(4)').getBoundingClientRect();
    expect(q('.hud-ci__foot').getBoundingClientRect().top - lastRow.bottom).toBeGreaterThanOrEqual(12);
    // 예시 숫자는 타워의 차이 딱지와 같은 모양·색(앞섬 초록 · 뒤짐 노랑)
    const [ahead, behind] = [...host.querySelectorAll<HTMLElement>('.hud-ci .hud-delta')];
    expect(ahead!.classList.contains('is-ahead')).toBe(true);
    expect(getComputedStyle(ahead!).color).toBe('rgb(47, 224, 122)'); // --gain
    expect(behind!.classList.contains('is-behind')).toBe(true);
    expect(getComputedStyle(behind!).color).toBe('rgb(255, 210, 63)'); // --caution
  });

  it('1280×650: 카드가 화면 안에 들고, 숫자 예시 줄·다시 시작 줄은 한 줄', async () => {
    const before = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1280, 650);
    host.style.cssText = 'position:fixed;inset:0';
    try {
      hud.showChallengeIntro('Backspace', () => {});
      await document.fonts.ready;
      for (const a of q('.hud-ci').getAnimations()) a.finish();
      const card = q('.hud-ci').getBoundingClientRect();
      expect(card.top).toBeGreaterThanOrEqual(0);
      expect(card.bottom).toBeLessThanOrEqual(650);
      expect(card.left).toBeGreaterThanOrEqual(0);
      expect(card.right).toBeLessThanOrEqual(1280);
      for (const row of host.querySelectorAll<HTMLElement>('.hud-ci__row')) {
        const tops = [...row.children].map((c) => Math.round((c.getBoundingClientRect().top + c.getBoundingClientRect().bottom) / 2));
        expect(Math.max(...tops) - Math.min(...tops), row.textContent ?? '').toBeLessThanOrEqual(2);
        expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(card.right);
      }
    } finally {
      await page.viewport(before.width, before.height);
    }
  });

  it('화면 가운데에 뜬다', () => {
    hud.showChallengeIntro('Backspace', () => {});
    const box = host.getBoundingClientRect();
    const r = q('.hud-ci').getBoundingClientRect();
    expect(Math.abs((r.left + r.right) / 2 - (box.left + box.right) / 2)).toBeLessThan(2);
    expect(Math.abs((r.top + r.bottom) / 2 - (box.top + box.bottom) / 2)).toBeLessThan(box.height * 0.08);
    expect(r.width).toBeLessThan(box.width * 0.7);
    expect(text('.hud-ci__line:nth-child(4) kbd')).toBe('Backspace');
  });

  it('카드를 누르면(실제 포인터 — HUD는 포인터를 통과시키지만 카드는 받는다) 한 번만 닫힌다, hideChallengeIntro는 onClose 없이 숨긴다', async () => {
    const onClose = vi.fn();
    hud.showChallengeIntro('⌫ delete', onClose);
    await userEvent.click(q('.hud-ci'));
    // 닫힌 뒤 늦게 도착한 클릭은 무시한다.
    q('.hud-ci').click();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(shown('.hud-ci')).toBe(false);
    const other = vi.fn();
    hud.showChallengeIntro('⌫ delete', other);
    hud.hideChallengeIntro();
    expect(other).not.toHaveBeenCalled();
    expect(shown('.hud-ci')).toBe(false);
  });
});

describe('결과 판(showChallengeResult)', () => {
  it('제목 아래 작은 글로 어느 서킷의 기록인지 적는다: 찍어 올린 화면만 보고도 알게. 판 폭을 넘지 않는다', () => {
    hud.showChallengeResult({ ...outcomeView(submit({ newBest: true, carBest: true, prevBestMs: 92410 }), 91990), subtitle: '크레센트 베이 서킷 · 노을 · 안개' });
    const sub = q('.hud-cr__sub');
    expect(sub.textContent).toBe('크레센트 베이 서킷 · 노을 · 안개');
    expect(sub.previousElementSibling!.className).toContain('hud-cr__title');
    expect(sub.scrollWidth).toBeLessThanOrEqual(sub.clientWidth);
    expect(sub.getBoundingClientRect().height).toBeLessThan(parseFloat(getComputedStyle(sub).fontSize) * 1.8); // 한 줄
    // 제목이 없는 판(그냥 진 판)에는 맨 위에 선다
    hud.showChallengeResult({ ...outcomeView(submit({ prevBestMs: 90000 }), 95000), subtitle: '네오 시티 서킷 · 낮 · 맑음' });
    expect(q('.hud-cr').firstElementChild!.className).toBe('hud-cr__sub');
  });

  it('신기록: NEW BEST(보라 판 + 먹색 글자) · 이번(보라) · 이전 최고 · 차이(초록), 안내 줄 없음, hideResults로 사라진다', () => {
    hud.showChallengeResult(outcomeView(submit({ newBest: true, carBest: true, prevBestMs: 92410 }), 91990));
    expect(shown('.hud-cr')).toBe(true);
    expect(text('.hud-cr__title')).toBe('NEW BEST');
    // 레이스 NEW BEST LAP 알림과 같은 말: 보라 판 위 먹색 글자.
    const title = getComputedStyle(q('.hud-cr__title'));
    expect(title.backgroundColor).toBe('rgb(180, 92, 255)'); // --best
    expect(title.color).toBe('rgb(11, 13, 17)'); // --ink
    const rows = [...host.querySelectorAll('.hud-cr__row')].map((r) => [r.querySelector('.hud-cr__k')!.textContent, r.querySelector('.hud-cr__v')!.textContent]);
    expect(rows).toEqual([
      ['이번', '1:31.990'],
      ['이전 최고', '1:32.410'],
      ['차이', '−0.420'],
    ]);
    const [now, , diff] = [...host.querySelectorAll('.hud-cr__v')];
    expect(getComputedStyle(now!).color).toBe('rgb(180, 92, 255)'); // --best
    expect(getComputedStyle(diff!).color).toBe('rgb(47, 224, 122)'); // --gain
    // 신기록이면 차이 숫자가 1.5초 크게 떴다가 돌아온다(움직임 줄이기 설정이 아니면). 이번 시각은 뜨지 않는다.
    expect(q('.hud-cr').dataset.kind).toBe('best');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      expect(diff!.getAnimations().map((a) => (a as CSSAnimation).animationName)).toContain('hud-cr-pop');
      expect(now!.getAnimations().map((a) => (a as CSSAnimation).animationName)).not.toContain('hud-cr-pop');
    }
    expect(host.querySelector('.hud-cr__note')).toBeNull();
    hud.hideResults();
    expect(shown('.hud-cr')).toBe(false);
  });

  it('못 깸(0.2초 안): 한글 제목, 차이는 노랑, 안내 없음 / 그냥 못 깸: 제목 없음', () => {
    hud.showChallengeResult(outcomeView(submit({ prevBestMs: 90000, prevCarBestMs: 90000 }), 90080));
    expect(text('.hud-cr__title')).toBe('거의 다 왔습니다');
    expect(q('.hud-cr__v.is-behind').getAnimations().map((a) => (a as CSSAnimation).animationName)).not.toContain('hud-cr-pop');
    expect(host.querySelectorAll('.hud-cr__v')[2]!.classList.contains('is-behind')).toBe(true);
    expect(host.querySelector('.hud-cr__note')).toBeNull();
    hud.showChallengeResult(outcomeView(submit({ prevBestMs: 90000 }), 95000));
    expect(host.querySelector('.hud-cr__title')).toBeNull();
    expect(host.querySelectorAll('.hud-cr__row')).toHaveLength(3);
  });

  it('못 깼지만 바로 전 판보다 빨랐으면 같은 안내 자리에 「직전보다 …초 빨라졌습니다」(제목 없음)', () => {
    hud.showChallengeResult(outcomeView(submit({ prevBestMs: 90000, prevCarBestMs: 90000 }), 93000, true, 93350));
    expect(host.querySelector('.hud-cr__title')).toBeNull();
    expect(host.querySelectorAll('.hud-cr__row')).toHaveLength(3);
    expect(text('.hud-cr__note')).toBe('직전보다 0.35초 빨라졌습니다');
    // 이전 판 안내가 다음 판에 남지 않는다.
    hud.showChallengeResult(outcomeView(submit({ prevBestMs: 90000, prevCarBestMs: 90000 }), 93000, true, 92000));
    expect(host.querySelector('.hud-cr__note')).toBeNull();
  });

  it('같은 시각: 차이는 색 없는 ±0.000(흰 글자), 제목은 판 없이', () => {
    hud.showChallengeResult(outcomeView(submit({ prevBestMs: 90000, prevCarBestMs: 90000 }), 90000));
    const diff = host.querySelectorAll('.hud-cr__v')[2]!;
    expect(diff.textContent).toBe('±0.000');
    expect(getComputedStyle(diff).color).toBe('rgb(244, 245, 241)'); // --paper
    expect(getComputedStyle(q('.hud-cr__title')).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  it('첫 기록: 제목·이번 한 줄·안내', () => {
    hud.showChallengeResult(outcomeView(submit({ newBest: true, carBest: true }), 92410));
    expect(text('.hud-cr__title')).toBe('첫 기록');
    expect(host.querySelectorAll('.hud-cr__row')).toHaveLength(1);
    expect(text('.hud-cr__note')).toBe('다음 판부터는 방금 달린 그대로 함께 달리는 차와 겨룹니다');
  });

  it('연출 중(is-cinema)에도 결과 판은 남는다', () => {
    hud.showChallengeResult(outcomeView(submit({ newBest: true, carBest: true }), 92410));
    hud.setCinema(true);
    // 들어오는 연출을 끝까지 돌려 둔다(처음 프레임은 투명).
    for (const a of q('.hud-cr').getAnimations({ subtree: true })) a.finish();
    for (const a of q('.hud-tower').getAnimations()) a.finish();
    expect(getComputedStyle(q('.hud-cr')).opacity).toBe('1');
    expect(getComputedStyle(q('.hud-tower')).opacity).toBe('0');
  });
});

describe('결과 판 — 상대와 견준 판(1-c 설계 2-5)', () => {
  const RIVAL = { name: '달리는거북이', lapMs: 92410 };
  const pops = (el: Element): boolean => el.getAnimations().some((a) => (a as CSSAnimation).animationName === 'hud-cr-pop');
  const reduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rows = (): string[][] =>
    [...host.querySelectorAll('.hud-cr__row')].map((r) => [r.querySelector('.hud-cr__k')!.textContent ?? '', r.querySelector('.hud-cr__v')!.textContent ?? '']);

  it('이김: 한글 제목은 판 없이(보라 판은 내 신기록 NEW BEST만), 차이는 초록이고 신기록처럼 1.5초 크게 떴다가 돌아온다', () => {
    hud.showChallengeResult(rivalOutcomeView(submit({ prevBestMs: 90000, prevCarBestMs: 90000 }), 91990, RIVAL));
    expect(q('.hud-cr').dataset.kind).toBe('rivalWin');
    expect(text('.hud-cr__title')).toBe('상대를 이겼습니다');
    expect(getComputedStyle(q('.hud-cr__title')).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(rows()).toEqual([
      ['이번', '1:31.990'],
      ['달리는거북이', '1:32.410'],
      ['차이', '−0.420'],
    ]);
    const [now, , diff] = [...host.querySelectorAll('.hud-cr__v')];
    expect(getComputedStyle(now!).color).toBe('rgb(244, 245, 241)'); // 내 신기록이 아니면 흰 글자
    expect(getComputedStyle(diff!).color).toBe('rgb(47, 224, 122)'); // --gain
    if (!reduced()) {
      expect(pops(diff!)).toBe(true);
      expect(pops(now!)).toBe(false);
    }
  });

  it('이김 + 내 신기록: 이번 시각은 보라, 안내 한 줄 「내 최고 기록을 …초 줄였습니다」 — 제목은 그대로 판 없이', () => {
    hud.showChallengeResult(rivalOutcomeView(submit({ newBest: true, carBest: true, prevBestMs: 92790 }), 91990, RIVAL));
    expect(getComputedStyle(host.querySelector('.hud-cr__v')!).color).toBe('rgb(180, 92, 255)'); // --best
    expect(text('.hud-cr__note')).toBe('내 최고 기록을 0.800초 줄였습니다');
    expect(getComputedStyle(q('.hud-cr__title')).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  it('졌지만 내 신기록: 제목 「내 최고 기록 경신」은 내 신기록 판과 같은 보라 판 + 먹색 글자, 안내 줄은 줄인 양만 — 이번 시각은 보라, 노란 차이는 크게 뜨지 않는다', () => {
    hud.showChallengeResult(rivalOutcomeView(submit({ newBest: true, carBest: true, prevBestMs: 94534 }), 93734, RIVAL));
    expect(q('.hud-cr').dataset.kind).toBe('rivalLose');
    expect(text('.hud-cr__title')).toBe('내 최고 기록 경신');
    const title = getComputedStyle(q('.hud-cr__title'));
    expect(title.backgroundColor).toBe('rgb(180, 92, 255)'); // --best
    expect(title.color).toBe('rgb(11, 13, 17)'); // --ink
    expect(text('.hud-cr__note')).toBe('0.800초 줄였습니다');
    expect(getComputedStyle(host.querySelector('.hud-cr__v')!).color).toBe('rgb(180, 92, 255)');
    expect(pops(host.querySelectorAll('.hud-cr__v')[2]!)).toBe(false);
    // 보라 판은 짐 판의 내 신기록만: 거의 + 내 신기록은 판 없는 제목 그대로, 다음 판에 남지 않는다.
    hud.showChallengeResult(rivalOutcomeView(submit({ newBest: true, carBest: true, prevBestMs: 93390 }), 92590, RIVAL));
    expect(text('.hud-cr__title')).toBe('거의 따라잡았습니다');
    expect(getComputedStyle(q('.hud-cr__title')).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    hud.showChallengeResult(rivalOutcomeView(submit({ prevBestMs: 90000 }), 95000, RIVAL));
    expect(q('.hud-cr').dataset.mine).toBeUndefined();
  });

  it('짐 + 이 코스 첫 기록: 제목 「첫 기록」은 판 없는 흰 글자(내 기록 판의 첫 기록과 같은 말), 안내 줄 없음 — 이번 시각은 흰색', () => {
    hud.showChallengeResult(rivalOutcomeView(submit({ newBest: true, carBest: true }), 93734, RIVAL));
    expect([q('.hud-cr').dataset.kind, q('.hud-cr').dataset.mine]).toEqual(['rivalLose', 'first']);
    expect(text('.hud-cr__title')).toBe('첫 기록');
    const title = getComputedStyle(q('.hud-cr__title'));
    expect(title.backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(title.color).toBe('rgb(244, 245, 241)');
    expect(host.querySelector('.hud-cr__note')).toBeNull();
    expect(getComputedStyle(host.querySelector('.hud-cr__v')!).color).toBe('rgb(244, 245, 241)');
  });

  it('같음(색 없는 ±) · 거의(노랑, 제목) · 짐(노랑, 제목 없음): 차이는 크게 뜨지 않는다', () => {
    hud.showChallengeResult(rivalOutcomeView(submit({ prevBestMs: 90000 }), 92410, RIVAL));
    expect(text('.hud-cr__title')).toBe('상대와 같은 기록입니다');
    expect(getComputedStyle(host.querySelectorAll('.hud-cr__v')[2]!).color).toBe('rgb(244, 245, 241)');
    hud.showChallengeResult(rivalOutcomeView(submit({ prevBestMs: 90000 }), 92590, RIVAL));
    expect(text('.hud-cr__title')).toBe('거의 따라잡았습니다');
    expect(host.querySelectorAll('.hud-cr__v')[2]!.classList.contains('is-behind')).toBe(true);
    expect(pops(host.querySelectorAll('.hud-cr__v')[2]!)).toBe(false);
    hud.showChallengeResult(rivalOutcomeView(submit({ prevBestMs: 90000 }), 95000, RIVAL));
    expect(host.querySelector('.hud-cr__title')).toBeNull();
    expect(pops(host.querySelectorAll('.hud-cr__v')[2]!)).toBe(false);
  });

  it('닉네임 줄은 사람 이름 꼴(흰 글자 600 — 랭킹 줄의 닉네임과 같다): 닉네임이 「차이」·「이번」이어도 이름표와 갈린다', () => {
    hud.showChallengeResult(rivalOutcomeView(submit({ prevBestMs: 90000 }), 95000, { name: '차이', lapMs: 92410 }));
    const [k0, k1, k2] = [...host.querySelectorAll<HTMLElement>('.hud-cr__k')];
    expect([...host.querySelectorAll('.hud-cr__row')].map((r) => r.classList.contains('is-name'))).toEqual([false, true, false]);
    expect(k0!.textContent).toBe('이번');
    expect(getComputedStyle(k1!).color).toBe('rgb(244, 245, 241)'); // --paper
    expect(getComputedStyle(k1!).fontWeight).toBe('600');
    expect(getComputedStyle(k2!).fontWeight).toBe('500');
  });

  for (const [w, h] of [
    [1920, 1080],
    [1280, 720],
    [1024, 768],
  ] as const) {
    it(`${w}×${h}: 한글 12자 닉네임(닉네임 최대)도 줄이지 않고 한 줄 — 더 넓은 이름(라틴 W 12자)은 말줄임, 어느 쪽도 시각과 겹치지 않는다`, async () => {
      await page.viewport(w, h);
      host.style.cssText = 'position:fixed;inset:0';
      await document.fonts.ready;
      for (const name of ['오늘도한계를넘는드라이버', '레드라인브레이커King', 'apex_hunter7', 'WWWWWWWWWWWW']) {
        hud.showChallengeResult(rivalOutcomeView(submit({ prevBestMs: 90000 }), 95000, { name, lapMs: 92410 }));
        for (const a of q('.hud-cr').getAnimations({ subtree: true })) a.finish();
        const k = q('.hud-cr__row.is-name .hud-cr__k');
        const v = host.querySelectorAll<HTMLElement>('.hud-cr__v')[1]!;
        if (name !== 'WWWWWWWWWWWW') expect(k.scrollWidth, name).toBeLessThanOrEqual(k.clientWidth);
        expect(k.getBoundingClientRect().right, name).toBeLessThanOrEqual(v.getBoundingClientRect().left);
        expect(v.scrollWidth, name).toBeLessThanOrEqual(v.clientWidth + 1);
        expect(k.getBoundingClientRect().height, name).toBeLessThan(parseFloat(getComputedStyle(k).fontSize) * 2);
      }
    });
  }
  afterAll(() => page.viewport(1280, 720));
});

describe('결과 판 순위 줄(온라인 기록판 — 시각 줄들 바로 아래, 첫 기록·신기록만)', () => {
  const BEST = outcomeView(submit({ newBest: true, carBest: true, prevBestMs: 92410 }), 91990);
  const FIRST = outcomeView(submit({ newBest: true, carBest: true }), 92410);
  const CAR_BEST = outcomeView(submit({ carBest: true, prevBestMs: 92410, prevCarBestMs: 95612 }), 95200);
  const UP: RankState = { kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91990 };
  const line = (): HTMLElement => q('.ol-rank');
  const part = (sel: string): string | undefined => host.querySelector(`.ol-rank ${sel}`)?.textContent ?? undefined;
  /** 신기록 차이 숫자의 1.5초 크게 뜨기(움직임 줄이기면 없다). */
  const popOf = (): Animation | undefined => q('.hud-cr__v.is-gain').getAnimations().find((a) => (a as CSSAnimation).animationName === 'hud-cr-pop');
  /** 순위가 차이 연출이 끝난 뒤에 온 것처럼(늦춤 없이 바로 그린다). */
  const settlePop = (): void => popOf()?.finish();
  /** 순위 줄(빈 막대)이 이미 나타난 뒤처럼: 줄 자체의 들어오는 연출을 끝낸다. */
  const seeLine = (): void => {
    for (const a of line().getAnimations()) a.finish();
  };

  it('자리: 시각 줄들 바로 다음, 안내 한 줄 위', () => {
    hud.showChallengeResult({ ...FIRST, online: { kind: 'failed' } });
    const panel = q('.hud-cr');
    expect(q('.hud-cr__rows').nextElementSibling).toBe(line());
    expect(line().nextElementSibling).toBe(q('.hud-cr__note'));
    expect(line().parentElement).toBe(panel);
  });

  it('안내 한 줄 · 숫자 없는 순위 줄은 이름표(「랭킹」)와 같은 밝기(종이색 .8)이고 안내 줄은 순위 줄 글자와 같은 크기(fs-16) — 작고 흐려 안 보였다(3.5 사용자 지적)', () => {
    hud.showChallengeResult({ ...FIRST, online: { kind: 'failed' } });
    const note = getComputedStyle(q('.hud-cr__note'));
    const rank = getComputedStyle(q('.ol-rank__text'));
    expect(note.color).toBe('rgba(244, 245, 241, 0.8)');
    expect(rank.color).toBe('rgba(244, 245, 241, 0.8)');
    expect(note.fontSize).toBe(rank.fontSize);
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    expect(getComputedStyle(q('.ol-rank__label')).color, '이름표와 같은 값').toBe('rgba(244, 245, 241, 0.8)');
  });

  it('확인 중: 「랭킹」 + 숫자 자리의 빈 막대(숫자 없음)', () => {
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    expect(shown('.ol-rank')).toBe(true);
    expect(line().dataset.kind).toBe('pending');
    expect(part('.ol-rank__label')).toBe('랭킹');
    expect(shown('.ol-rank__skel')).toBe(true);
    expect(host.querySelector('.ol-rank__n')).toBeNull();
  });

  it('순위: 「전체 12위」 + 인원, 오름은 「37위 → 12위 ▲25」, 처음은 「12위 NEW」(▲ 딱지 자리에 초록 NEW)', () => {
    hud.showChallengeResult({ ...BEST, online: { kind: 'rank', rank: 12, prevRank: 12, total: 1284, lapMs: 91990 } });
    expect(line().dataset.kind).toBe('rank');
    expect(part('.ol-rank__total')).toBe('1,284명');
    expect(part('.ol-rank__now')).toBe('12위');
    expect(host.querySelector('.ol-rank__from')).toBeNull();
    expect(host.querySelector('.ol-rank__by')).toBeNull();

    hud.showChallengeResult({ ...BEST, online: UP });
    expect([part('.ol-rank__from'), part('.ol-rank__arrow'), part('.ol-rank__now'), part('.ol-rank__by')]).toEqual(['37위', '→', '12위', '▲25']);
    expect(getComputedStyle(q('.ol-rank__by')).color).toBe('rgb(47, 224, 122)'); // 오름 초록(--gain — 타워의 앞섬 딱지와 같은 모양)

    hud.showChallengeResult({ ...FIRST, online: { kind: 'rank', rank: 12, total: 1284, lapMs: 92410 } });
    expect(part('.ol-rank__now')).toBe('12위');
    expect(q('.ol-rank__now').getAttribute('aria-label')).toBe('12위, 랭킹 처음 진입');
    expect(host.querySelector('.ol-rank__from')).toBeNull();
    expect(host.querySelector('.ol-rank__by')).toBeNull();
    // NEW는 오름의 ▲ 딱지가 서는 바로 그 자리(값 칸 맨 끝)에, 같은 모양(초록 딱지)으로 — 읽어 주는 글은 aria-label이 맡는다.
    const tag = q('.ol-rank__new');
    expect(tag.textContent).toBe('NEW');
    expect(q('.ol-rank__v').lastElementChild).toBe(tag);
    expect(tag.getAttribute('aria-hidden')).toBe('true');
    expect(getComputedStyle(tag).color).toBe('rgb(47, 224, 122)'); // --gain
    expect(getComputedStyle(tag).position).toBe('static'); // 타워 딱지처럼 떠 있지 않고 줄 안에
  });

  it('NEW 딱지는 ▲ 딱지와 크기가 같다(높이·글자 크기)', () => {
    hud.showChallengeResult({ ...BEST, online: UP });
    const by = q('.ol-rank__by').getBoundingClientRect();
    const byFont = parseFloat(getComputedStyle(q('.ol-rank__by')).fontSize);
    hud.showChallengeResult({ ...FIRST, online: { kind: 'rank', rank: 12, total: 1284, lapMs: 92410 } });
    const tag = q('.ol-rank__new');
    expect(Math.abs(tag.getBoundingClientRect().height - by.height)).toBeLessThanOrEqual(1);
    expect(parseFloat(getComputedStyle(tag).fontSize)).toBeLessThanOrEqual(byFont);
  });

  it('못 올림·새 버전·확인 안 됨: 숫자 없이 한 줄(키는 조작 안내 줄에만)', () => {
    const cases = [
      [{ kind: 'failed' }, 'note', RANK_TEXT.failed],
      [{ kind: 'version' }, 'note', RANK_TEXT.version],
      [{ kind: 'rejected' }, 'note', RANK_TEXT.rejected],
    ] as const;
    for (const [state, kind, words] of cases) {
      hud.showChallengeResult({ ...FIRST, online: state });
      expect(line().dataset.kind, state.kind).toBe(kind);
      expect(line().textContent, state.kind).toBe(words);
      expect(line().textContent, state.kind).not.toMatch(/\bL\b/);
    }
  });

  it('목표를 모르고 낸 판(첫 기록인지 모름): 제목·안내 없이 이번 시각 한 줄 + 순위 줄(순위가 그대로면 숫자만)', () => {
    hud.showChallengeResult({ ...outcomeView(submit({ newBest: true, carBest: true }), 92410, true, undefined, true), online: { kind: 'pending' } });
    expect(q('.hud-cr').dataset.kind).toBe('unknown');
    expect(host.querySelector('.hud-cr__title')).toBeNull();
    expect(host.querySelector('.hud-cr__note')).toBeNull();
    expect([...host.querySelectorAll('.hud-cr__row')].map((r) => r.textContent)).toEqual(['이번1:32.410']);
    expect(shown('.ol-rank')).toBe(true);
    hud.setChallengeRank({ kind: 'rank', rank: 12, prevRank: 12, total: 1284, lapMs: 92410 });
    expect(part('.ol-rank__now')).toBe('12위');
  });

  it('이 차로만 빠른 판·못 깬 판은 순위 상태가 있어도 줄이 없다(올리기는 뒤에서)', () => {
    hud.showChallengeResult({ ...CAR_BEST, online: { kind: 'pending' } });
    expect(shown('.ol-rank')).toBe(false);
    hud.setChallengeRank({ kind: 'rank', rank: 12, prevRank: 12, total: 1284, lapMs: 95200 });
    expect(shown('.ol-rank')).toBe(false);
    hud.showChallengeResult({ ...outcomeView(submit({ prevBestMs: 90000 }), 95000), online: { kind: 'failed' } });
    expect(shown('.ol-rank')).toBe(false);
  });

  it('상대와 견준 판: 내 첫 기록·신기록·첫 기록인지 모름이면 순위 줄이 선다(올리기는 상대와 상관없다), 내 최고를 못 깼으면 없다', () => {
    const RIVAL = { name: '달리는거북이', lapMs: 92410 };
    // 상대에게 졌지만 내 신기록
    hud.showChallengeResult({ ...rivalOutcomeView(submit({ newBest: true, carBest: true, prevBestMs: 96000 }), 95000, RIVAL), online: { kind: 'pending' } });
    expect(q('.hud-cr').dataset.kind).toBe('rivalLose');
    expect(shown('.ol-rank')).toBe(true);
    hud.setChallengeRank(UP);
    expect(part('.ol-rank__now')).toBe('12위');
    hud.setChallengeRank({ kind: 'failed' });
    expect(line().textContent).toBe(RANK_TEXT.failed);
    hud.setSignedIn(false);
    expect(line().textContent).toBe(RANK_TEXT.signedOut);
    hud.setSignedIn(true);
    // 이 코스 첫 기록 · 첫 기록인지 모름
    hud.showChallengeResult({ ...rivalOutcomeView(submit({ newBest: true, carBest: true }), 91990, RIVAL), online: { kind: 'pending' } });
    expect(shown('.ol-rank')).toBe(true);
    hud.showChallengeResult({ ...rivalOutcomeView(submit({ newBest: true, carBest: true }), 91990, RIVAL, true, undefined, true), online: { kind: 'pending' } });
    expect(shown('.ol-rank')).toBe(true);
    // 상대는 이겼지만 내 최고는 못 깸(이 차로만 빠름 — 올리기는 뒤에서 그대로)
    hud.showChallengeResult({ ...rivalOutcomeView(submit({ carBest: true, prevBestMs: 90000, prevCarBestMs: 99000 }), 91990, RIVAL), online: { kind: 'pending' } });
    expect(q('.hud-cr').dataset.kind).toBe('rivalWin');
    expect(shown('.ol-rank')).toBe(false);
    hud.setChallengeRank(UP);
    expect(shown('.ol-rank')).toBe(false);
  });

  it('순위 상태 없이 띄운 결과 판(올리지 않는 판)에는 줄도 data-rank도 없다 — 앞 판의 상태가 남지 않는다', () => {
    hud.showChallengeResult({ ...FIRST, online: { kind: 'failed' } });
    expect(q('.hud-cr').dataset.rank).toBe('failed');
    hud.showChallengeResult(FIRST);
    expect(q('.hud-cr').dataset.rank).toBeUndefined();
    expect(shown('.ol-rank')).toBe(false);
  });

  it('늦게 온 순위(setChallengeRank)는 줄만 바꾼다: 결과 판의 다른 칸·들어오는 연출은 그대로, 줄 자체도 다시 들어오지 않는다', () => {
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    settlePop();
    const root = q('.hud-cr');
    const rankEl = line();
    const inLine = (n: Node): boolean => rankEl.contains(n);
    const outside = [...root.querySelectorAll('*')].filter((el) => !inLine(el));
    const words = outside.map((el) => el.textContent);
    const outsideAnims = root.getAnimations({ subtree: true }).filter((a) => !inLine((a.effect as KeyframeEffect).target!) || (a.effect as KeyframeEffect).target === rankEl);
    const watch = new MutationObserver(() => undefined);
    watch.observe(root, { attributes: true, childList: true, subtree: true, characterData: true });
    hud.setChallengeRank(UP);
    const records = watch.takeRecords();
    watch.disconnect();
    // 바뀐 곳은 결과 판 루트의 data-rank와 줄 안뿐
    for (const r of records) {
      if (r.target === root) expect(r.attributeName).toBe('data-rank');
      else expect(inLine(r.target)).toBe(true);
    }
    expect(root.dataset.rank).toBe('rank');
    expect(line()).toBe(rankEl);
    expect(part('.ol-rank__now')).toBe('12위');
    expect([...root.querySelectorAll('*')].filter((el) => !inLine(el))).toEqual(outside);
    expect(outside.map((el) => el.textContent)).toEqual(words);
    // 결과 판·시각 줄·차이 숫자·줄 자체의 들어오는 연출은 같은 것이 이어진다(처음부터 다시 돌지 않는다)
    const after = root.getAnimations({ subtree: true }).filter((a) => !inLine((a.effect as KeyframeEffect).target!) || (a.effect as KeyframeEffect).target === rankEl);
    expect(after).toHaveLength(outsideAnims.length);
    expect(after.every((a, i) => a === outsideAnims[i])).toBe(true);
  });

  it('못 올림 줄은 로그인 여부로 문구를 고르고(setSignedIn), 결과 판이 떠 있는 동안 로그인 상태가 바뀌면 그 줄만 다시 쓴다', () => {
    hud.setSignedIn(false);
    hud.showChallengeResult({ ...BEST, online: { kind: 'failed' } });
    expect(part('.ol-rank__text')).toBe('로그아웃되어 랭킹에 올리지 못했습니다\n다시 로그인하면 올립니다');
    const root = q('.hud-cr');
    const rows = q('.hud-cr__rows');
    hud.setSignedIn(true);
    expect(part('.ol-rank__text')).toBe('랭킹에 올리지 못했습니다\n나중에 다시 올립니다');
    expect(q('.hud-cr')).toBe(root);
    expect(q('.hud-cr__rows')).toBe(rows);
    expect(root.dataset.rank).toBe('failed');
    // 같은 값이면 줄을 다시 짓지 않는다
    const text = q('.ol-rank__text');
    hud.setSignedIn(true);
    expect(q('.ol-rank__text')).toBe(text);
    hud.setSignedIn(false);
    expect(part('.ol-rank__text')).toBe('로그아웃되어 랭킹에 올리지 못했습니다\n다시 로그인하면 올립니다');
    // 다시 로그인해 올라간 순위가 오면 순위(로그인 여부와 상관없이)
    settlePop();
    hud.setChallengeRank(UP);
    hud.setSignedIn(true);
    expect(part('.ol-rank__now')).toBe('12위');
  });

  it.each([
    [1920, 1080],
    [1024, 768],
  ] as const)('%i×%i: 두 문장 안내는 늘 두 줄 — 문장마다 한 줄(마침표 없이 이어지지 않게, 문장 가운데서 감기지 않게)', async (w, h) => {
    await page.viewport(w, h);
    hud.setSignedIn(false);
    for (const state of [{ kind: 'failed' }, { kind: 'version' }] as const) {
      hud.showChallengeResult({ ...BEST, online: state });
      const text = q('.ol-rank__text');
      const line = parseFloat(getComputedStyle(text).lineHeight);
      const height = text.getBoundingClientRect().height;
      expect(height, state.kind).toBeGreaterThan(line * 1.5);
      expect(height, state.kind).toBeLessThan(line * 2.5);
    }
  });

  it('같은 상태가 다시 와도 줄을 다시 짓지 않는다(연출이 처음부터 다시 돌지 않게)', () => {
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    settlePop();
    hud.setChallengeRank(UP);
    const now = q('.ol-rank__now');
    hud.setChallengeRank({ ...UP });
    expect(q('.ol-rank__now')).toBe(now);
  });

  it('오름 연출: 새 순위가 아래에서 올라오고 오른 폭 딱지가 톡 튄다', () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    settlePop();
    hud.setChallengeRank(UP);
    const names = (sel: string): string[] => q(sel).getAnimations().map((a) => (a as CSSAnimation).animationName);
    expect(names('.ol-rank__now')).toContain('ol-rank-roll');
    expect(names('.ol-rank__by')).toContain('ol-rank-pop');
    // 처음 진입의 NEW 딱지도 같은 톡
    hud.showChallengeResult({ ...FIRST, online: { kind: 'rank', rank: 12, total: 1284, lapMs: 92410 } });
    expect(names('.ol-rank__new')).toContain('ol-rank-pop');
  });

  /** 줄 안 칸들의 등장 지연(초). */
  const delays = (): Record<string, number> =>
    Object.fromEntries(
      ['total', 'from', 'arrow', 'now', 'by', 'new']
        .map((k) => [k, host.querySelector<HTMLElement>(`.ol-rank .ol-rank__${k}`)] as const)
        .filter(([, el]) => el)
        .map(([k, el]) => [k, parseFloat(getComputedStyle(el!).animationDelay)]),
    );

  /*
   * 빈 막대 뒤에 온 순위(5.8 검토): 예전에는 빈 막대가 사라진 뒤 숫자가 결과 판 첫 등장의 차례(인원 0.4 · 이전 순위 0.55 · 새 순위 0.6초)대로
   * 들어와 0.4~0.6초 동안 줄이 텅 비었다. 빈 막대가 그 순간까지 자리를 지켰으니 인원·이전 순위는 바로, 화살표·새 순위는 짧게 뒤따른다.
   */
  it('빈 막대 뒤에 온 순위는 앞당긴 차례: 인원·이전 순위는 바로, 화살표 → 새 순위(RANK_LATE_ROLL_MS — rankLine.css와 같다) → ▲ 딱지', () => {
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    settlePop();
    seeLine();
    hud.setChallengeRank(UP);
    expect(line().dataset.late).toBe('');
    const d = delays();
    expect(d.total).toBe(0);
    expect(d.from).toBe(0);
    expect(d.now).toBe(RANK_LATE_ROLL_MS / 1000);
    expect(d.arrow).toBeGreaterThan(0);
    expect(d.arrow).toBeLessThanOrEqual(d.now!);
    expect(d.by).toBeGreaterThan(d.now!);
    // 첫 기록(「N위 NEW」)도 같은 길 — NEW 딱지는 ▲ 딱지와 같은 때
    hud.showChallengeResult({ ...FIRST, online: { kind: 'pending' } });
    seeLine();
    hud.setChallengeRank({ kind: 'rank', rank: 12, total: 1284, lapMs: 92410 });
    expect(line().dataset.late).toBe('');
    expect(delays()).toEqual({ total: 0, now: RANK_LATE_ROLL_MS / 1000, new: d.by });
  });

  /*
   * 결과 판이 막 떠 순위 줄(빈 막대)이 아직 나타나기 전(줄의 들어오는 연출 0.36초 기다림 안)에 온 순위는 빈 막대를 본 적이 없다 —
   * 앞당긴 차례로 그리면 위 시각 줄들보다 먼저 든다. 그래서 결과 판 첫 등장의 차례 그대로.
   */
  it('결과 판이 막 떠 순위 줄이 아직 나타나기 전에 온 순위는 원래 차례(시각 줄보다 먼저 들지 않는다)', () => {
    hud.showChallengeResult({ ...FIRST, online: { kind: 'pending' } });
    hud.setChallengeRank({ kind: 'rank', rank: 12, total: 1284, lapMs: 92410 });
    expect(line().dataset.late).toBeUndefined();
    expect(delays()).toEqual({ total: 0.4, now: 0.6, new: 1 });
    // 신기록 판은 차이 연출이 끝날 때까지 미뤄 그때(줄이 보인 뒤) 앞당긴 차례로 — 아래 늦춤 시험
  });

  it('결과 판이 처음 뜰 때 이미 순위가 있으면 등장 차례는 그대로(결과 판과 함께 — 인원 0.4 · 이전 순위 0.4 · 화살표 0.55 · 새 순위 0.6 · ▲ 1초)', () => {
    hud.showChallengeResult({ ...BEST, online: UP });
    expect(line().dataset.late).toBeUndefined();
    expect(delays()).toEqual({ total: 0.4, from: 0.4, arrow: 0.55, now: 0.6, by: 1 });
  });

  /*
   * 신기록은 차이 숫자가 1.5초 크게 떴다가 돌아온다(바로 위 줄). 순위가 일찍 오면 둘이 겹쳐 — 차이가 1.5배인 채로 큰 순위 숫자가 올라오고,
   * 차이가 줄어드는 동안 순위가 올라온다 — 눈이 두 곳으로 갈린다(프레임으로 확인 2026-12-13). 차이 연출이 끝나는 때에 순위가 오르기 시작하게
   * 그때까지 빈 막대를 둔다.
   */
  it('신기록: 순위가 차이 연출 중에 오면 빈 막대를 두었다가 차이가 제자리로 돌아오는 때에 오르기 시작한다', async () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    const pop = popOf()!;
    const end = Number(pop.effect!.getComputedTiming().endTime);
    // 차이 연출이 끝나기 (구르기 지연 + 100)ms 전에 순위가 온다 → 100ms 동안은 빈 막대
    pop.currentTime = end - RANK_LATE_ROLL_MS - 100;
    hud.setChallengeRank(UP);
    expect(q('.hud-cr').dataset.rank).toBe('rank');
    expect(line().dataset.kind).toBe('pending');
    expect(host.querySelector('.ol-rank__now')).toBeNull();
    await expect.poll(() => part('.ol-rank__now'), { timeout: 2000 }).toBe('12위');
    // 그린 때 차이 연출은 거의 끝(남은 시간 ≈ 순위가 오르기 시작할 때까지 — 차이가 제자리로 돌아오는 때에 구르기 시작)
    expect(end - Number(pop.currentTime)).toBeLessThanOrEqual(RANK_LATE_ROLL_MS + 30);
    expect(line().dataset.late).toBe('');
  });

  it('신기록이라도 차이 연출이 끝난 뒤에 온 순위·첫 기록(크게 뜨기 없음)·숫자 없는 줄은 바로 그린다', () => {
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    settlePop();
    hud.setChallengeRank(UP);
    expect(part('.ol-rank__now')).toBe('12위');
    hud.showChallengeResult({ ...FIRST, online: { kind: 'pending' } });
    hud.setChallengeRank({ kind: 'rank', rank: 12, total: 1284, lapMs: 92410 });
    expect(part('.ol-rank__now')).toBe('12위');
    expect(part('.ol-rank__new')).toBe('NEW');
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    hud.setChallengeRank({ kind: 'failed' });
    expect(line().textContent).toBe(RANK_TEXT.failed);
  });

  it('기다리는 동안 결과 판이 바뀌거나(다시 시작·다음 판) 다른 상태가 오면 늦춘 순위를 그리지 않는다', async () => {
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    hud.setChallengeRank(UP);
    hud.showChallengeResult({ ...FIRST, online: { kind: 'version' } });
    hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
    hud.setChallengeRank(UP);
    hud.setChallengeRank({ kind: 'failed' });
    await new Promise((r) => setTimeout(r, 2100));
    expect(line().dataset.kind).toBe('note');
    expect(line().textContent).toBe(RANK_TEXT.failed);
    expect(q('.hud-cr').dataset.rank).toBe('failed');
  });

  it('움직임 줄이기 설정이면 순위 줄은 투명도만(미끄러짐·튀기·빛 지나감 없음 — 결과 판과 같은 규칙)', async () => {
    const session = cdp();
    await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    try {
      expect(matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true);
      hud.showChallengeResult({ ...BEST, online: { kind: 'pending' } });
      expect(q('.ol-rank__skel').getAnimations()).toEqual([]);
      hud.setChallengeRank(UP);
      const names = new Set(q('.hud-cr').getAnimations({ subtree: true }).map((a) => (a as CSSAnimation).animationName));
      // 결과 판(hud-ci-fade)·순위 줄(ol-fade) 모두 투명도만 — 신기록 차이 숫자의 크게 뜨기도 없다
      expect([...names].sort()).toEqual(['hud-ci-fade', 'ol-fade']);
      // 처음 진입의 NEW 딱지도 톡 튀지 않고 투명도만
      hud.showChallengeResult({ ...FIRST, online: { kind: 'rank', rank: 12, total: 1284, lapMs: 92410 } });
      expect(q('.ol-rank__new').getAnimations().map((a) => (a as CSSAnimation).animationName)).toEqual(['ol-fade']);
    } finally {
      await session.send('Emulation.setEmulatedMedia', { features: [] });
    }
  });
});

describe('결과 판이 뜨면 미니맵·속도계·타워를 걷는다', () => {
  const initialViewport = { width: window.innerWidth, height: window.innerHeight };
  afterAll(() => page.viewport(initialViewport.width, initialViewport.height));
  /** 화면 전체의 움직임(들어오는 연출·투명도 전환)을 끝까지 돌린다. */
  const settle = (): void => {
    for (const a of document.getAnimations()) a.finish();
  };
  /** 조상까지 곱한 투명도(host 안). */
  const opacity = (el: Element): number => {
    let o = 1;
    for (let p: Element | null = el; p && p !== host; p = p.parentElement) o *= Number(getComputedStyle(p).opacity);
    return o;
  };
  /** 미니맵·계기에서 실제로 보이는 요소(크기가 있고 투명하지 않다)의 사각형. */
  const visibleParts = (): DOMRect[] =>
    [...host.querySelectorAll('.hud-map, .hud-map *, .hud-cluster, .hud-cluster *')]
      .filter((el) => getComputedStyle(el).visibility !== 'hidden' && opacity(el) > 0.01)
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
  const overlap = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  // 노트북 크기 창: --u가 0.75px에서 더 줄지 않아 결과 판이 계기를 최대 35px 덮었다(2026-12-05 HUD 재검토).
  for (const [w, h] of [
    [1366, 657],
    [1280, 650],
  ] as const) {
    it(`${w}×${h}: 결과 판이 보이는 미니맵·계기와 겹치지 않고, hideResults·setSolo(false)로 돌아온다`, async () => {
      await page.viewport(w, h);
      host.style.cssText = 'position:fixed;inset:0';
      hud.setSolo(true);
      hud.update(state({ speedKmh: 287, gear: 6, rpm: 7600, nitro: 0.6 }), [], DT);
      hud.showChallengeResult(outcomeView(submit({ newBest: true, carBest: true, prevBestMs: 92410 }), 91990));
      await document.fonts.ready;
      settle();
      const panel = q('.hud-cr').getBoundingClientRect();
      expect(panel.width).toBeGreaterThan(0);
      expect(q('.hud').classList.contains('is-result')).toBe(true);
      expect(visibleParts().filter((r) => overlap(r, panel))).toEqual([]);
      expect(opacity(q('.hud-map'))).toBe(0);
      expect(opacity(q('.hud-cluster'))).toBe(0);
      // 타워도 걷는다: 남기면 같은 숫자(이번·목표·차이)가 결과 판과 두 번 보인다.
      expect(opacity(q('.hud-tower'))).toBe(0);

      hud.hideResults();
      settle();
      expect(q('.hud').classList.contains('is-result')).toBe(false);
      expect(opacity(q('.hud-map'))).toBe(1);
      expect(opacity(q('.hud-cluster'))).toBe(1);
      expect(opacity(q('.hud-tower'))).toBe(1);

      hud.showChallengeResult(outcomeView(submit({ prevBestMs: 90000 }), 95000));
      hud.setSolo(false);
      settle();
      expect(q('.hud').classList.contains('is-result')).toBe(false);
      expect(opacity(q('.hud-cluster'))).toBe(1);
    });
  }
});

describe('조작 안내: 다시 시작 키(setRetryKey)', () => {
  const rows = (): [string[], string][][] =>
    [...host.querySelectorAll('.ctl-hint .keys')].map((row) =>
      [...row.querySelectorAll('.keys__item')].map((it) => [
        [...it.querySelectorAll('kbd')].map((k) => k.textContent ?? ''),
        it.querySelector('.keys__label')!.textContent ?? '',
      ]),
    );

  it('아래 줄 「트랙으로 복귀」 다음에 「[키] 다시 시작」을 넣고 빼며, 두 번 넣어도 하나', () => {
    const hint = new ControlsHint(host, { fullscreen: true });
    hint.setRetryKey('⌫ delete');
    hint.setRetryKey('⌫ delete');
    expect(rows()[1]).toEqual([
      [['C'], '시점 바꾸기'],
      [['R'], '트랙으로 복귀'],
      [['⌫ delete'], '다시 시작'],
      [['Esc'], '일시정지'],
      [['H'], '안내 숨기기'],
      [['F'], '전체 화면'],
    ]);
    expect(q('.ctl-hint').classList.contains('is-retry')).toBe(true);
    hint.setRetryKey('Backspace');
    expect(rows()[1]![2]).toEqual([['Backspace'], '다시 시작']);
    hint.setRetryKey(undefined);
    expect(rows()[1]!.some(([, label]) => label === '다시 시작')).toBe(false);
    expect(rows()[1]).toHaveLength(5);
    expect(q('.ctl-hint').classList.contains('is-retry')).toBe(false);
  });

  it('1280×720에서 다시 시작·전체 화면까지 넣은 아래 줄도 한 줄에 들어간다(Backspace 키캡)', async () => {
    const before = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1280, 720);
    const wide = document.createElement('div');
    wide.style.cssText = 'position:fixed;inset:0';
    document.body.appendChild(wide);
    try {
      const hint = new ControlsHint(wide, { fullscreen: true });
      hint.setRetryKey('Backspace');
      hint.setLayout('normal');
      await document.fonts.ready;
      const tops = [...wide.querySelectorAll('.keys--sub .keys__item')].map((el) => Math.round(el.getBoundingClientRect().top));
      expect(tops).toHaveLength(6);
      expect(new Set(tops).size).toBe(1);
    } finally {
      wide.remove();
      await page.viewport(before.width, before.height);
    }
  });
});

describe('신호등을 붙잡는 동안의 한 줄(setHoldNote)', () => {
  it('「내 기록을 불러오는 중」 글자만 옅게 숨쉰다(불투명도 0.6 ↔ 0.9, 약 1.6초 — 길게 붙잡아도 멈춘 것처럼 보이지 않게). 판은 그대로', () => {
    hud.setHoldNote(true);
    const words = q('.hud-hold__text');
    expect(words.textContent).toBe(HOLD_NOTE.mine);
    expect(q('.hud-hold').textContent).toBe(HOLD_NOTE.mine);
    expect(HOLD_NOTE.mine).toBe('내 기록을 불러오는 중');
    const [breathe] = words.getAnimations() as CSSAnimation[];
    expect(breathe?.animationName).toBe('hud-hold-breathe');
    const timing = breathe!.effect!.getComputedTiming();
    expect(timing.iterations).toBe(Infinity);
    expect(Number(timing.duration) * (timing.direction === 'alternate' ? 2 : 1)).toBeCloseTo(1600, -2);
    const opacities = (breathe!.effect as KeyframeEffect).getKeyframes().map((k) => Number(k.opacity));
    expect(Math.min(...opacities)).toBeCloseTo(0.6, 2);
    expect(Math.max(...opacities)).toBeCloseTo(0.9, 2);
    expect(q('.hud-hold').getAnimations()).toEqual([]);
  });

  it('무엇을 기다리는지 고른다: 내 기록(기본) · 상대 기록(1-c) — 숨겼다 다시 켜도 그때 고른 글자', () => {
    hud.setHoldNote(true, 'rival');
    expect(text('.hud-hold')).toBe(HOLD_NOTE.rival);
    expect(HOLD_NOTE.rival).toBe('상대 기록을 불러오는 중');
    hud.setHoldNote(false);
    expect(shown('.hud-hold')).toBe(false);
    hud.setHoldNote(true);
    expect(text('.hud-hold')).toBe(HOLD_NOTE.mine);
  });

  it('움직임 줄이기 설정이면 숨쉬지 않는다', async () => {
    const session = cdp();
    await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    try {
      hud.setHoldNote(true);
      expect(q('.hud-hold__text').getAnimations()).toEqual([]);
    } finally {
      await session.send('Emulation.setEmulatedMedia', { features: [] });
    }
  });
});
