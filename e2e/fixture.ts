import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import type { Submission } from '../src/online/submission';

/** E2E 여러 시험이 같이 쓰는 것: 키보드 한 바퀴 고정본과 그 올리기 몸통 · 페이지 오류 모으기 · 메뉴로 시작해 메인까지. */

/** 메뉴로 시작하는 주소(레이스 파라미터 없음 — 낮은 품질, 품질 안내 끔). */
export const MENU = '/play/?quality=low&perfcheck=0';

/** 키보드 한 바퀴 조작 고정본(src/sim/race/lapFixture.slow.test.ts가 만든다 — 해안 코스·마른 노면·911 GT3 RS·보조 0). */
type LapFixture = Pick<Submission, 'sim' | 'trackId' | 'carId' | 'surface' | 'assists' | 'inputs'> & { lapMs: number };
export const fixture = JSON.parse(readFileSync('src/sim/race/lapFixture.json', 'utf8')) as LapFixture;

/** 게임이 /api/records로 보내는 몸통 — 고정본의 칸과 조작 기록. Submission의 모양이 바뀌면 타입 검사가 여기를 가리킨다. */
export const submission: Submission = {
  trackId: fixture.trackId,
  surface: fixture.surface,
  carId: fixture.carId,
  assists: fixture.assists,
  sim: fixture.sim,
  inputs: fixture.inputs,
  clientLapMs: fixture.lapMs,
};

/** 페이지 오류와 콘솔 오류를 모은다(시험 끝에 빈 배열인지 본다). */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

/** 타이틀 → 메인. */
export async function toMain(page: Page): Promise<void> {
  await page.goto(MENU);
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn-title')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '기록 도전', exact: true })).toBeVisible();
}
