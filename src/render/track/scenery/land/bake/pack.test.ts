import { describe, expect, it } from 'vitest';
import { courseMark } from './pack';

describe('courseMark(구운 땅이 지금 코스와 맞는지)', () => {
  const course = { points: [[0, 0, 0], [10, 0, 5]] };
  it('제어점이나 해 방위가 바뀌면 달라지고, 같으면 같다', () => {
    const a = courseMark(course, { sunAzimuthDeg: { day: 238 } });
    expect(courseMark({ points: [[0, 0, 0], [10, 0, 5]] }, { sunAzimuthDeg: { day: 238 } })).toBe(a);
    expect(courseMark({ points: [[0, 0, 0], [10, 0, 5.1]] }, { sunAzimuthDeg: { day: 238 } })).not.toBe(a);
    expect(courseMark(course, { sunAzimuthDeg: { day: 239 } })).not.toBe(a);
  });
});
