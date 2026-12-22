import { describe, expect, it } from 'vitest';
import { tagNote } from './NameTags';
import { rankChange } from './RoomLayer';
import type { RoomRacer } from './types';

type State = RoomRacer['state'];
const ME = 0;
const change = (before: number[], after: number[], states: Record<number, State> = {}): { by: number; quiet: boolean } =>
  rankChange(before, after, ME, before.map((_, i) => ({ state: states[i] })));

describe('순위가 바뀐 까닭', () => {
  it('달리는 사람을 앞질렀으면 내가 해낸 것이다', () => {
    expect(change([1, 2, 0], [1, 0, 2])).toEqual({ by: -1, quiet: false });
  });

  it.each(['left', 'lost'] as const)('앞사람이 %s라서 오른 순위는 조용히', (state) => {
    expect(change([1, 2, 0], [1, 0, 2], { 2: state })).toEqual({ by: -1, quiet: true });
    expect(change([1, 2, 0, 3], [1, 0, 2, 3], { 2: state })).toEqual({ by: -1, quiet: true });
  });

  it('나간 사람과 달리는 사람을 함께 지났으면 해낸 것이다', () => {
    expect(change([1, 2, 0], [0, 1, 2], { 2: 'left' })).toEqual({ by: -1, quiet: false });
  });

  it('나를 앞지른 사람을 알려 준다. 여럿이면 바로 앞에 선 사람', () => {
    expect(change([1, 0, 2, 3], [1, 2, 0, 3])).toEqual({ by: 2, quiet: false });
    expect(change([1, 0, 2, 3], [1, 2, 3, 0])).toEqual({ by: 3, quiet: false });
  });

  it('나간 사람을 지났어도 다른 둘에게 지나쳐져 내려갔으면 조용하지 않다', () => {
    expect(change([3, 0, 1, 2], [1, 2, 0, 3], { 3: 'left' })).toEqual({ by: 2, quiet: false });
  });

  it('하나를 지나고 하나에게 지나쳐지면 둘 다다', () => {
    expect(change([1, 0, 2], [2, 0, 1])).toEqual({ by: 2, quiet: false });
  });

  it('다른 사람끼리 바뀐 것은 내 일이 아니다', () => {
    expect(change([1, 2, 0, 3], [2, 1, 0, 3], { 1: 'left' })).toEqual({ by: -1, quiet: false });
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
    expect(tagNote({ ...racer, state: 'done' }, true)).toBe('');
  });

  it('끊긴 사람은 누구든 「끊김」', () => {
    expect(tagNote({ ...racer, state: 'lost' }, false)).toBe('끊김');
    expect(tagNote({ ...racer, state: 'lost' }, true)).toBe('끊김');
  });
});
