import { describe, expect, it } from 'vitest';
import { MemStorage } from '../save/storageTestKit';
import type { StorageLike } from '../save/store';
import { QUICK_START_KEY, markQuickRoom, markQuickStart, takeQuickRoom, takeQuickStart } from './quickStart';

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
  it('방에서 품질을 낮췄으면 그 방의 코드를 남기고, 다시 열린 뒤 한 번만 읽는다', () => {
    const s = new MemStorage();
    expect(takeQuickRoom(s)).toBeNull();
    markQuickRoom(s, '482913');
    expect(s.map.get(QUICK_START_KEY)).toBe('room:482913');
    expect(takeQuickRoom(s)).toBe('482913');
    expect(s.map.has(QUICK_START_KEY)).toBe(false);
    expect(takeQuickRoom(s)).toBeNull();
  });
  it('방 표시와 출발 표시는 서로 지우지 않는다(어느 쪽을 먼저 읽어도 된다)', () => {
    const s = new MemStorage();
    markQuickRoom(s, '482913');
    expect(takeQuickStart(s)).toBeNull();
    expect(takeQuickRoom(s)).toBe('482913');
    for (const kind of ['race', 'challenge'] as const) {
      markQuickStart(s, kind);
      expect(takeQuickRoom(s)).toBeNull();
      expect(takeQuickStart(s)).toBe(kind);
    }
  });
  it('방 코드가 아니면 지우고 메뉴로 연다', () => {
    const s = new MemStorage();
    for (const v of ['room:', 'room:48291', 'room:482913x']) {
      s.setItem(QUICK_START_KEY, v);
      expect(takeQuickRoom(s), v).toBeNull();
      expect(s.map.has(QUICK_START_KEY), v).toBe(false);
    }
  });
  it('모르는 값은 무시한다(메뉴로 연다)', () => {
    const s = new MemStorage();
    s.setItem(QUICK_START_KEY, 'x');
    expect(takeQuickStart(s)).toBeNull();
    expect(s.map.has(QUICK_START_KEY)).toBe(false);
  });
  it('저장소가 없거나 막혀 있으면 조용히 null(그냥 메뉴로 연다)', () => {
    markQuickStart(null);
    markQuickStart(broken);
    markQuickRoom(null, '482913');
    markQuickRoom(broken, '482913');
    expect(takeQuickStart(null)).toBeNull();
    expect(takeQuickStart(broken)).toBeNull();
    expect(takeQuickRoom(null)).toBeNull();
    expect(takeQuickRoom(broken)).toBeNull();
  });
});
