import '../styles/fonts';
import '../styles/global.css'; // 게임과 같은 칸 셈(border-box)이어야 실제 자리가 나온다
import '../menu/screens/account.css';
import '../menu/screens/leaderboard.css';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { outcomeView } from '../../app/challengeOutcome';
import { LOGO_NAME, SITE_HOST } from '../../core/brand/logo';
import { finishRace, inAt } from './finishTestKit';
import { Hud } from './Hud';
import { resultBoard } from './roomResultsModel';

const initial = { width: window.innerWidth, height: window.innerHeight };
let host: HTMLDivElement, hud: Hud;
const q = (sel: string): HTMLElement | null => host.querySelector<HTMLElement>(sel);
const mark = (): HTMLElement => q('.hud-mark')!;
const seen = (el: Element | null): boolean => el !== null && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });

const ACTIONS = [
  { keys: ['Backspace'], label: '다시 시작' },
  { keys: ['M'], label: '트랙·차 바꾸기' },
  { keys: ['Esc'], label: '메뉴로' },
];
/** 가장 긴 결과: 여덟 줄 · 로그인 안내 한 줄 · 단추 셋. */
function race(): void {
  const row = (i: number) => ({ position: i + 1, name: 'Mercedes-AMG GT Black Series', driver: 'Alessandro V.', tag: 'ALE', color: '#e33', timeMs: 270_000 + i * 1234, bestLapMs: 88_000 + i, isPlayer: i === 4 });
  hud.setCinema(true);
  hud.showResults(Array.from({ length: 8 }, (_, i) => row(i)), undefined, { position: 5, total: 8, subtitle: '레드 캐니언 서킷 · 3랩 · 노을 · 맑음', note: '로그인하면 다음 레이스부터 기록이 남습니다' });
  hud.setResultActions(ACTIONS);
}
function challenge(): void {
  hud.showChallengeResult(outcomeView({ newBest: true, carBest: true, prevBestMs: 73_010, prevCarBestMs: 73_010 }, 72_345));
  hud.setResultActions(ACTIONS);
}
function room(): void {
  hud.setCinema(true);
  hud.setRoomResults(resultBoard(finishRace([inAt(151_204), {}, {}, inAt(151_124)], { deadlineMs: 180_000 })));
}
const RESULTS = [['레이스', race, '.hud-results'], ['기록 도전', challenge, '.hud-cr'], ['친구 방', room, '.hud-results.is-room']] as const;

async function settle(): Promise<void> {
  await document.fonts.ready;
  await host.querySelector<HTMLImageElement>('.hud-mark img')?.decode().catch(() => undefined);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
}

beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0';
  document.body.appendChild(host);
  hud = new Hud(host);
});
afterEach(() => {
  hud.dispose();
  host.remove();
});
afterAll(() => page.viewport(initial.width, initial.height));

describe.each(RESULTS)('%s 결과 화면의 게임 이름', (_name, show, panel) => {
  it('결과가 떠 있는 동안만 로고와 주소가 보인다', async () => {
    await settle();
    expect(seen(mark())).toBe(false);
    show();
    await settle();
    expect(seen(mark())).toBe(true);
    expect(mark().querySelector('img')!.alt).toBe(LOGO_NAME);
    expect(mark().textContent).toBe(SITE_HOST);
    expect(mark().querySelector('img')!.naturalWidth).toBeGreaterThan(0);
    hud.hideResults();
    hud.setCinema(false);
    await settle();
    expect(seen(mark())).toBe(false);
  });

  it.each([[1920, 1080], [3440, 1440], [1366, 657], [1280, 552], [1093, 490], [1024, 640], [960, 970], [960, 640], [800, 510], [640, 480]])('%i×%i: 결과 판을 덮지 않고 창 안에 있다', async (w, h) => {
    await page.viewport(w, h);
    show();
    await settle();
    const a = mark().getBoundingClientRect(), b = q(panel)!.getBoundingClientRect();
    expect(a.left).toBeGreaterThanOrEqual(8);
    expect(a.top).toBeGreaterThanOrEqual(8);
    expect(a.height).toBeGreaterThan(18);
    const apart = a.right <= b.left || a.bottom <= b.top;
    expect(apart, `로고 ${Math.round(a.right)},${Math.round(a.bottom)} · 결과 판 ${Math.round(b.left)},${Math.round(b.top)}`).toBe(true);
  });
});

it.each([['계정', 'account', race], ['랭킹', 'leaderboard', challenge]] as const)('결과 위에 연 %s 화면에는 보이지 않는다', async (_name, screen, show) => {
  const menu = document.createElement('div');
  menu.className = 'mn';
  menu.dataset.screen = screen;
  host.append(menu);
  show();
  await settle();
  expect(seen(mark())).toBe(false);
  menu.hidden = true;
  await settle();
  expect(seen(mark())).toBe(true);
});
