import { describe, expect, it } from 'vitest';
import { MemStorage } from '../save/storageTestKit';
import type { StorageLike } from '../save/store';
import { QUICK_START_KEY, markQuickStart, takeQuickStart } from './quickStart';

const broken: StorageLike = {
  getItem: () => {
    throw new Error('막힘');
  },
  setItem: () => {
    throw new Error('막힘');
  },
  removeItem: () => {},
};

describe('quickStart', () => {
  it('표시하면 다음 한 번만 그 종류(기본 레이스), 읽자마자 지운다', () => {
    const s = new MemStorage();
    expect(takeQuickStart(s)).toBeNull();
    markQuickStart(s);
    expect(s.map.get(QUICK_START_KEY)).toBe('1');
    expect(takeQuickStart(s)).toBe('race');
    expect(takeQuickStart(s)).toBeNull();
  });
  it('기록 도전에서 품질을 낮췄으면 다시 열린 뒤 기록 도전으로 출발한다', () => {
    const s = new MemStorage();
    markQuickStart(s, 'challenge');
    expect(takeQuickStart(s)).toBe('challenge');
    expect(takeQuickStart(s)).toBeNull();
  });
  it('방에서 품질을 낮췄으면 다시 열린 뒤 한 번만 그 방으로 돌아간다', () => {
    const s = new MemStorage();
    markQuickStart(s, { room: '482913' });
    expect(s.map.get(QUICK_START_KEY)).toBe('room:482913');
    expect(takeQuickStart(s)).toEqual({ room: '482913' });
    expect(takeQuickStart(s)).toBeNull();
  });
  it('설정에서 품질을 바꾸고 나왔으면 다시 열린 뒤 한 번만 메인의 떠날 때 자리로 돌아간다', () => {
    const s = new MemStorage();
    markQuickStart(s, { main: { index: 4, count: 7 } });
    expect(takeQuickStart(s)).toEqual({ main: { index: 4, count: 7 } });
    expect(takeQuickStart(s)).toBeNull();
    markQuickStart(s, { main: null });
    expect(takeQuickStart(s)).toEqual({ main: null });
  });
  it('모르는 값은 지우고 무시한다(메뉴로 연다)', () => {
    const s = new MemStorage();
    for (const v of ['x', 'room:', 'room:48291', 'room:482913x', 'main:4', 'main:a/b', 'main:4/7x']) {
      s.setItem(QUICK_START_KEY, v);
      expect(takeQuickStart(s), v).toBeNull();
      expect(s.map.has(QUICK_START_KEY), v).toBe(false);
    }
  });
  it('저장소가 없거나 막혀 있으면 조용히 null(그냥 메뉴로 연다)', () => {
    markQuickStart(null);
    markQuickStart(broken);
    expect(takeQuickStart(null)).toBeNull();
    expect(takeQuickStart(broken)).toBeNull();
  });
});
