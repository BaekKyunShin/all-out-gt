import { describe, expect, it } from 'vitest';
import type { ScreenBox } from './types';
import { TAG_BACK, TAG_GAP, TAG_STEM, TagLayout, type Tag } from './tagLayout';

/** 폭 100 · 높이 28px 이름표. 자리는 화면 한가운데에서 dx만큼 옆. */
const tag = (distance: number, dx = 0, y = 400): Tag => ({ x: 900 + dx, y, distance, forward: distance, w: 100, h: 28, layer: 0, stem: 0, z: 0 });
const layers = (tags: readonly Tag[]): number[] => tags.map((t) => t.layer);
const box = (t: Tag): ScreenBox => ({ l: t.x - t.w / 2, r: t.x + t.w / 2, t: t.y - t.stem - t.h, b: t.y - t.stem });
const apart = (a: ScreenBox, b: ScreenBox): number => Math.max(a.l - b.r, b.l - a.r, a.t - b.b, b.t - a.b);
const place = (tags: readonly Tag[], mine?: ScreenBox, all = false): TagLayout => {
  const layout = new TagLayout(tags);
  layout.place(1, mine, all);
  return layout;
};

describe('어느 셋에 붙이나', () => {
  it('가까운 세 대까지만 붙인다', () => {
    const tags = [tag(60, -400), tag(10, -200), tag(90, 0), tag(30, 200), tag(20, 400)];
    place(tags);
    expect(layers(tags)).toEqual([0, 1, 0, 1, 1]);
  });

  it('120m 밖이거나 화면에 없는 차에는 붙이지 않는다', () => {
    const tags = [tag(121, -300), tag(Infinity), tag(NaN), tag(119, 300)];
    place(tags);
    expect(layers(tags)).toEqual([0, 0, 0, 1]);
  });

  it('아주 가까워도 붙인다(기록 도전의 15m 한계가 없다)', () => {
    const tags = [tag(6)];
    place(tags);
    expect(layers(tags)).toEqual([1]);
  });

  it('비슷하게 먼 두 차가 앞서거니 뒤서거니 해도 붙은 이름표를 바꾸지 않는다(1m 넘게 가까워져야 바꾼다)', () => {
    const tags = [tag(10, -300), tag(20, -100), tag(30, 100), tag(30.5, 300)];
    const layout = place(tags);
    tags[3]!.distance = 29.6;
    layout.place(1, undefined, false);
    expect(layers(tags)).toEqual([1, 1, 1, 0]);
    tags[3]!.distance = 28.9;
    layout.place(1, undefined, false);
    expect(layers(tags)).toEqual([1, 1, 0, 1]);
  });

  it('폭을 아직 재지 못한 이름표는 붙이지 않는다', () => {
    const tags = [{ ...tag(10), w: 0 }];
    place(tags);
    expect(layers(tags)).toEqual([0]);
  });
});

describe('내 차보다 카메라 쪽으로 온 차', () => {
  /** 내 차에서 본 앞뒤 거리(m, 뒤면 음수)를 차례로 지나며 붙어 있는지. */
  const along = (path: readonly number[], all = false): number[] => {
    const t = tag(5), layout = new TagLayout([t]);
    return path.map((forward) => {
      t.forward = forward;
      layout.place(1, undefined, all);
      return t.layer;
    });
  };

  it('제쳐서 뒤로 보내면 떼고, 나란한 동안은 둔다', () => {
    expect(along([4, 0, -1.9, -2.1, -20])).toEqual([1, 1, 1, 0, 0]);
  });

  it('추월당하면 옆에 오는 순간 다시 붙는다. 경계에서 깜빡이지 않게 1m 더 나와야 한다', () => {
    expect(along([-8, -1.9, -1.1, -0.9, -1.9, 3])).toEqual([0, 0, 0, 1, 1, 1]);
  });

  it('카운트다운에도 같다', () => {
    expect(along([0, -8], true)).toEqual([1, 0]);
  });

  it('세 자리를 차지하지 않는다: 그만큼 앞의 차에 붙인다', () => {
    const behind = { ...tag(3), forward: -4 }, tags = [behind, tag(10, -300), tag(20, -100), tag(30, 100), tag(40, 300)];
    place(tags);
    expect(layers(tags)).toEqual([0, 1, 1, 1, 0]);
  });
});

describe('겹치면', () => {
  it('떨어져 있으면 모두 제자리에 짧은 꼬리로', () => {
    const tags = [tag(10, -200), tag(20, 200)];
    place(tags);
    expect(tags.map((t) => t.stem)).toEqual([TAG_STEM, TAG_STEM]);
  });

  it('먼 것을 가까운 것 바로 위로 올린다', () => {
    const near = tag(10, 0, 420), far = tag(30, 40, 400);
    place([far, near]);
    expect([near.layer, far.layer]).toEqual([1, 2]);
    expect(box(near).t - box(far).b).toBeCloseTo(TAG_GAP);
  });

  it('셋째 층이 될 것은 뗀다', () => {
    const tags = [tag(10), tag(20, 10), tag(30, 20)];
    place(tags);
    expect(layers(tags)).toEqual([1, 2, 0]);
  });

  it('한 층 올린 자리에 다른 이름표가 있으면 그것과도 겹치지 않는다', () => {
    // 셋째는 첫째 때문에 올라가는데, 그 자리에는 화면에서 더 위에 있는 둘째가 있다.
    const a = tag(10, 0, 420), b = tag(20, 90, 385), c = tag(30, 30, 410);
    place([a, b, c], undefined, true);
    const all = [a, b, c].map(box);
    for (let i = 0; i < 3; i++) for (let j = 0; j < i; j++) expect(apart(all[i]!, all[j]!)).toBeGreaterThan(TAG_GAP - 0.1);
  });

  it('가까운 이름표가 먼 이름표의 꼬리보다 앞에 온다', () => {
    const near = tag(10), far = tag(30, 10);
    place([far, near]);
    expect(near.z).toBeGreaterThan(far.z);
  });

  it('겹치지 않으면 처음부터 나란히 붙는다', () => {
    const near = tag(10), far = tag(30, 100 + TAG_GAP + 1);
    place([near, far]);
    expect(layers([near, far])).toEqual([1, 1]);
  });

  it('셋째 층이라 뗀 이름표도 8u 더 떨어져야 다시 붙는다', () => {
    const tags = [tag(10), tag(20, -10), tag(30, 20)];
    const layout = place(tags);
    tags[2]!.x = tags[1]!.x + 100 + TAG_GAP + TAG_BACK - 1;
    layout.place(1, undefined, false);
    expect(layers(tags)).toEqual([1, 2, 0]);
    // 첫째와는 아직 겹쳐, 둘째 옆의 둘째 층에 선다.
    tags[2]!.x += 2;
    layout.place(1, undefined, false);
    expect(layers(tags)).toEqual([1, 2, 2]);
  });

  it('올라간 이름표는 8u 더 떨어져야 내려온다(경계에서 오르내리지 않게)', () => {
    const near = tag(10), far = tag(30, 100 + TAG_GAP - 1);
    const layout = place([near, far]);
    expect(far.layer).toBe(2);
    far.x = near.x + 100 + TAG_GAP + TAG_BACK - 1;
    layout.place(1, undefined, false);
    expect(far.layer).toBe(2);
    far.x += 2;
    layout.place(1, undefined, false);
    expect(far.layer).toBe(1);
    // 내려온 뒤에는 보통 여백까지 다시 붙어 있는다.
    far.x -= 8;
    layout.place(1, undefined, false);
    expect(far.layer).toBe(1);
  });
});

describe('내 차 그림', () => {
  const mine: ScreenBox = { l: 800, r: 1000, t: 500, b: 700 };

  it('닿으면 뗀다', () => {
    const tags = [tag(8, 0, 500 + TAG_STEM + 1), tag(12, 0, 300)];
    place(tags, mine);
    expect(layers(tags)).toEqual([0, 1]);
  });

  it('떼고 나면 8u 떨어져야 다시 붙는다', () => {
    const t = tag(8, 0, 500);
    const layout = place([t], mine);
    expect(t.layer).toBe(1); // 판 아래가 내 차 위 14u
    t.y = 500 + TAG_STEM + 1;
    layout.place(1, mine, false);
    expect(t.layer).toBe(0);
    t.y = 500 + TAG_STEM - TAG_BACK + 1;
    layout.place(1, mine, false);
    expect(t.layer).toBe(0);
    t.y -= 2;
    layout.place(1, mine, false);
    expect(t.layer).toBe(1);
    // 붙어 있는 동안에는 닿을 때까지 둔다.
    t.y = 500 + TAG_STEM - 1;
    layout.place(1, mine, false);
    expect(t.layer).toBe(1);
  });

  it('여백은 화면 크기(u)를 따른다', () => {
    const t = tag(8, 0, 500 + 2 * (TAG_STEM - TAG_BACK) + 1);
    const layout = new TagLayout([t]);
    layout.place(2, mine, false);
    expect(t.layer).toBe(0);
    t.y -= 2;
    layout.place(2, mine, false);
    expect(t.layer).toBe(1);
    expect(t.stem).toBe(2 * TAG_STEM);
  });
});

describe('카운트다운', () => {
  it('일곱 대 모두에게 붙이고 층도 막지 않는다. 서로 겹치지는 않는다', () => {
    const tags = Array.from({ length: 7 }, (_, i) => tag(8 + 9 * i, 20 * (i % 2), 500 - 12 * i));
    place(tags, { l: 800, r: 1000, t: 300, b: 700 }, true);
    expect(tags.every((t) => t.layer > 0)).toBe(true);
    const boxes = tags.map(box);
    for (let i = 0; i < 7; i++) for (let j = 0; j < i; j++) expect(apart(boxes[i]!, boxes[j]!)).toBeGreaterThan(TAG_GAP - 0.1);
  });

  it('출발하면 다시 가까운 셋만', () => {
    const tags = Array.from({ length: 7 }, (_, i) => tag(8 + 9 * i, 150 * (i - 3)));
    const layout = place(tags, undefined, true);
    layout.place(1, undefined, false);
    expect(layers(tags)).toEqual([1, 1, 1, 0, 0, 0, 0]);
  });
});

it('엉킨 자리에서도 끝나고, 붙은 것끼리는 겹치지 않는다', () => {
  let seed = 7;
  const rand = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 2000; n++) {
    const tags = Array.from({ length: 7 }, () => ({ ...tag(5 + 80 * rand(), 300 * (rand() - 0.5), 400 + 80 * rand()), w: 60 + 160 * rand() }));
    place(tags, undefined, n % 2 === 0);
    const on = tags.filter((t) => t.layer > 0).map(box);
    for (let i = 0; i < on.length; i++) for (let j = 0; j < i; j++) expect(apart(on[i]!, on[j]!)).toBeGreaterThan(TAG_GAP - 0.1);
  }
});
