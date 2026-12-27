import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderCredits, type Credit } from './credits';

const list = JSON.parse(readFileSync('public/assets/credits.json', 'utf8')) as Credit[];
const html = renderCredits(list);
const rows = [...html.matchAll(/<li>.*?<\/li>/g)].map((m) => m[0]);
const rowOf = (key: string): string => {
  const c = list.find((e) => e.key === key)!;
  return rows.find((r) => r.includes(`href="${c.source}"`))!;
};

describe('에셋 출처·라이선스 창의 목록', () => {
  it('「원본 모델과 같은 조건」은 게임 안에서 만든 것(웹 주소가 없는 항목)에만 적는다', () => {
    const own = list.filter((c) => !/^https:\/\//.test(c.source));
    const said = rows.filter((r) => r.includes('원본 모델과 같은 조건'));
    expect(said).toHaveLength(own.length);
    expect(said.every((r) => !r.includes('<a '))).toBe(true);
  });

  it('저작권이 풀린 사진과 정부 자료는 그렇다고, 따로 정한 조건은 그 조건을 적는다', () => {
    expect(rowOf('texture-canyon-wingate')).toContain(' · Public domain</span>');
    expect(rowOf('terrain-canyon-lidar')).toContain(' · Public domain</span>');
    expect(rowOf('terrain-swissimage')).toContain('source reference required');
  });

  it('지형과 항공사진은 「기타」가 아니라 제 이름의 묶음에 있다', () => {
    const land = /<h3>지형·항공사진<\/h3>.*?<\/section>/.exec(html)![0];
    expect(land.match(/<li>/g)).toHaveLength(list.filter((c) => c.key.startsWith('terrain-')).length);
  });
});
