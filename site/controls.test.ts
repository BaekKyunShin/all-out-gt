import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DRIVE_HINTS } from '../src/ui/hud/ControlsHint';

/** 조작이 바뀌었을 때 게임 밖의 안내만 옛말로 남지 않게: Space의 설명은 어디서나 게임 안 조작 안내와 같은 말이다. */
it.each([
  ['첫 화면', 'site/index.html', (what: string) => `<dt><kbd>Space</kbd></dt><dd>${what}</dd>`],
  ['README', 'README.md', (what: string) => `| <kbd>Space</kbd> | ${what} |`],
  ['AI 검색용 소개', 'public/llms.txt', (what: string) => `- Space: ${what}\n`],
])('%s의 Space 설명이 게임 안 조작 안내와 같다', (_name, file, line) => {
  const what = DRIVE_HINTS.find((h) => h.keys[0] === 'Space')!.label;
  expect(what).toBe('누르는 동안 드리프트');
  expect(readFileSync(file, 'utf8')).toContain(line(what));
});
