import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isMac, reloadKeys, retryKeyLabel } from './platform';

describe('platform', () => {
  it('맥을 알아본다(userAgentData 우선, 없으면 platform)', () => {
    expect(isMac({ userAgentData: { platform: 'macOS' }, platform: '' })).toBe(true);
    expect(isMac({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' })).toBe(false);
    expect(isMac({ platform: 'MacIntel' })).toBe(true);
    expect(isMac({ platform: 'Win32' })).toBe(false);
    expect(isMac({ platform: 'iPhone' })).toBe(false);
    expect(isMac({})).toBe(false);
  });

  it('다시 시작 키캡: 맥은 그림과 글자를 함께(자판에 따라 ⌫ 그림만 있거나 delete라고만 적혀 있다 — 웹은 어느 쪽인지 모른다), 그 밖은 Backspace', () => {
    expect(retryKeyLabel(true)).toBe('⌫ delete');
    expect(retryKeyLabel(false)).toBe('Backspace');
  });

  it('브라우저의 새로 고침 키: 맥은 ⌘R(F5는 다른 일을 한다), 그 밖은 F5', () => {
    expect(reloadKeys(true)).toEqual(['⌘', 'R']);
    expect(reloadKeys(false)).toEqual(['Ctrl', 'R']); // F5는 Fn을 함께 눌러야 하는 노트북이 많다
  });

  it('랜딩의 조작법과 README도 같은 이름을 쓴다', () => {
    const file = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
    expect(file('site/index.html')).toContain(`<kbd><span class="k-pc">${retryKeyLabel(false)}</span><span class="k-mac">${retryKeyLabel(true)}</span></kbd>`);
    expect(file('README.md')).toContain(`<kbd>${retryKeyLabel(false)}</kbd> | 기록 도전 다시 시작 (맥은 <kbd>${retryKeyLabel(true)}</kbd>)`);
  });
});
