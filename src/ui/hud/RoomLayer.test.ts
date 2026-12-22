import { describe, expect, it } from 'vitest';
import { tagNote } from './NameTags';
import { rankChange } from './RoomLayer';

const ME = 0;
/** blind = 어디를 달리는지 모르던 사람들. */
const change = (before: number[], after: number[], blind: readonly number[] = []): { by: number; quiet: boolean } =>
  rankChange(before, after, ME, before.map((_, i) => blind.includes(i)));

describe('순위가 바뀐 까닭', () => {
  it('달리는 사람을 앞질렀으면 내가 해낸 것이다', () => {
    expect(change([1, 2, 0], [1, 0, 2])).toEqual({ by: -1, quiet: false });
  });

  it('앞사람이 나갔거나 끊겨서 오른 순위는 조용히', () => {
    expect(change([1, 2, 0], [1, 0, 2], [2])).toEqual({ by: -1, quiet: true });
    expect(change([1, 2, 0, 3], [1, 0, 2, 3], [2])).toEqual({ by: -1, quiet: true });
  });

  it('끊겼다 앞에서 돌아온 사람은 나를 추월한 것이 아니다', () => {
    expect(change([1, 0, 2], [1, 2, 0], [2])).toEqual({ by: -1, quiet: true });
    expect(change([1, 0, 2, 3], [1, 3, 2, 0], [2])).toEqual({ by: 3, quiet: false });
  });

  it('나간 사람과 달리는 사람을 함께 지났으면 해낸 것이다', () => {
    expect(change([1, 2, 0], [0, 1, 2], [2])).toEqual({ by: -1, quiet: false });
  });

  it('나를 앞지른 사람을 알려 준다. 여럿이면 바로 앞에 선 사람', () => {
    expect(change([1, 0, 2, 3], [1, 2, 0, 3])).toEqual({ by: 2, quiet: false });
    expect(change([1, 0, 2, 3], [1, 2, 3, 0])).toEqual({ by: 3, quiet: false });
  });

  it('나간 사람을 지났어도 다른 둘에게 지나쳐져 내려갔으면 조용하지 않다', () => {
    expect(change([3, 0, 1, 2], [1, 2, 0, 3], [3])).toEqual({ by: 2, quiet: false });
  });

  it('하나를 지나고 하나에게 지나쳐지면 둘 다다', () => {
    expect(change([1, 0, 2], [2, 0, 1])).toEqual({ by: 2, quiet: false });
  });

  it('다른 사람끼리 바뀐 것은 내 일이 아니다', () => {
    expect(change([1, 2, 0, 3], [2, 1, 0, 3], [1])).toEqual({ by: -1, quiet: false });
  });
});

describe('이름표에 덧붙이는 말', () => {
  const racer = { gapMs: 240, state: undefined };

  it('바로 앞사람에게만 시간 차를 쓴다', () => {
    expect(tagNote(racer, true)).toBe('0.2초');
    expect(tagNote(racer, false)).toBe('');
  });

  it('차이를 모르거나 이미 들어온 사람이면 쓰지 않는다', () => {
    expect(tagNote({ ...racer, gapMs: undefined }, true)).toBe('');
    expect(tagNote({ ...racer, gapMs: 49 }, true)).toBe(''); // 0.0초
    expect(tagNote({ ...racer, gapMs: 51 }, true)).toBe('0.1초');
    expect(tagNote({ ...racer, state: 'done' }, true)).toBe('');
  });

  it('끊긴 사람은 누구든 「끊김」', () => {
    expect(tagNote({ ...racer, state: 'lost' }, false)).toBe('끊김');
    expect(tagNote({ ...racer, state: 'lost' }, true)).toBe('끊김');
  });
});
