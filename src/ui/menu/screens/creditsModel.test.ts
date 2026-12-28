import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCredits, type CreditItem } from '../../../data/credits';
import { creditGroups, licenseCode } from './creditsModel';

const item = (over: Partial<CreditItem> = {}): CreditItem => ({
  key: 'car-audi-r8-v10',
  title: '2019 Audi R8 V10',
  authors: ['Ddiaz Design'],
  source: 'https://sketchfab.com/3d-models/audi',
  license: 'CC Attribution-NonCommercial-ShareAlike',
  ...over,
});

describe('licenseCode — 라이선스 이름을 짧은 표기로', () => {
  it.each([
    ['CC Attribution-NonCommercial-ShareAlike', 'CC BY-NC-SA'],
    ['CC Attribution-NonCommercial', 'CC BY-NC'],
    ['CC Attribution', 'CC BY'],
    ['CC0', 'CC0'],
  ])('%s → %s', (name, code) => {
    expect(licenseCode(name)).toBe(code);
  });

  it('파생물 항목은 "원본과 같은 조건"으로 줄인다', () => {
    expect(licenseCode('원본 모델과 같은 조건(car-<id> 항목: CC Attribution 2)')).toBe('원본과 같은 조건');
  });

  it('모르는 이름은 그대로 둔다', () => {
    expect(licenseCode('MIT')).toBe('MIT');
  });
});

describe('parseCredits — 출처 파일 읽기', () => {
  it('배열이 아니면 빈 목록', () => {
    expect(parseCredits({ a: 1 })).toEqual([]);
    expect(parseCredits(null)).toEqual([]);
  });

  it('모양이 틀린 항목은 버리고 나머지는 남긴다', () => {
    const good = item();
    expect(parseCredits([good, { key: 'x' }, 'text', { ...good, authors: 'one' }])).toEqual([good]);
  });
});

describe('creditGroups — 종류별 묶음', () => {
  it('정해진 순서(차 → 관중 → 하늘 → …)와 한글 이름으로 묶고, 묶음 안은 파일 순서를 지킨다', () => {
    const groups = creditGroups([
      item({ key: 'texture-asphalt_02', title: 'asphalt_02', license: 'CC0' }),
      item({ key: 'sky-day', title: 'kloofendal', license: 'CC0' }),
      item({ key: 'car-b', title: 'B' }),
      item({ key: 'crowd-in3d-body', title: 'scan', license: 'CC Attribution' }),
      item({ key: 'car-a', title: 'A' }),
    ]);
    expect(groups.map((g) => g.label)).toEqual(['차 모델', '관중', '하늘 사진', '노면·벽 재질']);
    expect(groups[0]!.rows.map((r) => r.title)).toEqual(['B', 'A']);
  });

  it('받아 온 소리도 제 묶음에 넣는다(출처 표기가 필요하다)', () => {
    expect(creditGroups([item({ key: 'sound-start-go', license: 'CC Attribution' })])[0]!.label).toBe('소리');
  });

  it('줄에는 제목 · 제작자(쉼표로 이음) · 짧은 라이선스 표기가 들어간다', () => {
    const [group] = creditGroups([item({ authors: ['Greg Zaal', 'Jarod Guest'] })]);
    expect(group!.rows[0]).toEqual({
      title: '2019 Audi R8 V10',
      by: 'Greg Zaal, Jarod Guest',
      license: 'CC BY-NC-SA',
      link: 'https://sketchfab.com/3d-models/audi',
    });
  });

  it('출처가 웹 주소가 아닌 항목(우리가 만든 파생물 기록)은 목록에 넣지 않는다', () => {
    expect(creditGroups([item({ source: 'scripts/assets/car-thumbs.mjs' })])).toEqual([]);
    expect(creditGroups([item({ source: 'javascript:alert(1)' })])).toEqual([]);
  });

  it('모르는 종류는 맨 뒤 "기타"로 모은다', () => {
    const groups = creditGroups([item({ key: 'video-engine' }), item()]);
    expect(groups.map((g) => g.label)).toEqual(['차 모델', '기타']);
  });

  it('실제 출처 파일: 밖에서 가져온 항목이 모두 한 번씩 들어가고 "기타"로 빠지는 종류가 없다', () => {
    const items = parseCredits(JSON.parse(readFileSync('public/assets/credits.json', 'utf8')));
    const external = items.filter((it) => it.source.startsWith('https://'));
    expect(external.length).toBeGreaterThan(0);
    const groups = creditGroups(items);
    expect(groups.flatMap((g) => g.rows)).toHaveLength(external.length);
    // 차 모델은 게임의 차 12종과 수가 같다.
    expect(groups[0]!.rows).toHaveLength(12);
    expect(groups.map((g) => g.label)).not.toContain('기타');
  });
});
