import type { ScreenBox } from './types';

/** 이름표는 가까운 이만큼까지. 더 많으면 달리면서 읽지 못하고 길을 가린다. */
const TAGS = 3;
/** 이보다(m) 멀면 떼어 점처럼 작은 차에 글자만 떠 있지 않게 한다. 가까운 쪽 한계는 없다: 바로 앞 차가 누군지가 가장 궁금하다. */
const TAG_FAR = 120;
/** 붙어 있는 것은 이만큼(m) 더 멀어질 때까지 둔다. */
const FAR_HOLD = 5;
/**
 * 내 차보다 이만큼(m) 넘게 카메라 쪽으로 온 차는 뗀다. 지붕이 카메라 높이라 이름표가 내 차 너머 먼 배경에 떠, 앞에 있는 차처럼 읽힌다.
 * 차 반 대쯤 뒤처진 데까지는 나란한 것으로 본다.
 */
const TAG_BEHIND = 2;
/** 뗀 뒤에는 이만큼(m) 더 앞으로 나와야 다시 붙인다. 그래도 아직 나란한 자리라, 추월당하면 앞에 서기 전에 붙는다. */
const BEHIND_HOLD = 1;
/** 겹친 이름표는 이만큼까지만 쌓는다. */
const TAG_LAYERS = 2;
/** 이만큼(m) 넘게 가까워져야 더 가까운 차로 친다(나란히 달리는 두 차의 이름표가 번갈아 깜빡이지 않게). */
const NEAR_HOLD = 1;

// 아래 셋은 u.
/** 겹치지 않은 이름표의 꼬리 길이. */
export const TAG_STEM = 14;
/** 이름표 사이의 여백. */
export const TAG_GAP = 5;
/** 뗀 이름표는 이만큼 떨어져야 다시 붙고, 올린 이름표는 이만큼 더 떨어져야 내려온다. */
export const TAG_BACK = 8;

/** 꼬리 끝은 지붕 위 RISE(m)까지 뜬다. RISE_ZERO(m)에 있는 차는 지붕에 닿고, 더 가까우면 지붕 안쪽으로 내려온다. */
const RISE = 0.3, RISE_ZERO = 11, RISE_SLOPE = 0.035;

/**
 * 카메라에서 distance(m) 떨어진 차의 꼬리 끝을 지붕에서 얼마나(m) 띄우나. 이 높이의 점을 화면에 옮긴 것이 tagX · tagY다.
 * 늘 30cm 띄우면 옆에 선 차에서는 80px 가까이 떨어져, 그 뒤에 있는 다른 차의 이름표처럼 보인다.
 */
export const tagRise = (distance: number): number => Math.min(RISE, (distance - RISE_ZERO) * RISE_SLOPE);

/** 한 사람의 이름표. 같은 객체를 두고 값만 고쳐 쓴다. */
export interface Tag {
  /** 꼬리 끝(px)과 카메라까지의 거리(m, 화면에 없으면 Infinity). */
  x: number;
  y: number;
  distance: number;
  /** 카메라가 보는 쪽으로 내 차보다 앞선 거리(m, 뒤면 음수). */
  forward: number;
  /** 판의 크기(px). 아직 재지 못했으면 0이고, 그동안은 붙이지 않는다. */
  w: number;
  h: number;
  /** 결과: 몇 층인가(0 = 뗌, 1 = 제자리) · 꼬리 길이(px) · 순위표를 피해 판만 오른쪽으로 비킨 거리(px) · 쌓이는 앞뒤(클수록 앞). */
  layer: number;
  stem: number;
  shift: number;
  z: number;
}

/**
 * 이름표 자리 정하기: 가까운 차부터 제자리에 놓고, 겹치면 먼 것을 그 위로 올려 꼬리를 늘인다. 셋째 층이 될 것과 내 차 그림에 닿는 것은 뗀다.
 * 순위표에 닿으면 판만 오른쪽으로 비키고, 꼬리가 판을 벗어날 만큼 비켜야 하면 뗀다.
 * 경계에서 깜빡이지 않도록 앞 프레임의 결과(차례 · 층)를 이어 쓴다. 매 프레임 불러도 새로 만드는 것이 없다.
 */
export class TagLayout {
  private readonly tags: readonly Tag[];
  /** 가까운 차례. */
  private readonly near: number[];
  /** 이번에 붙인 것(가까운 것부터). */
  private readonly placed: Tag[] = [];

  constructor(tags: readonly Tag[]) {
    this.tags = tags;
    this.near = tags.map((_, i) => i);
  }

  /** u = 1u의 px, mine = 내 차 그림, tower = 순위표. all = 셋을 넘겨 모두에게 붙이고 층도 내 차도 막지 않는다(서 있는 동안은 읽을 틈이 있다). */
  place(u: number, mine: ScreenBox | undefined, all: boolean, tower?: ScreenBox): void {
    const { tags, near, placed } = this;
    this.sort();
    placed.length = 0;
    let seen = 0;
    for (let k = 0; k < near.length; k++) {
      const tag = tags[near[k]!]!;
      tag.z = near.length - k;
      const shown = tag.distance <= TAG_FAR + (tag.layer > 0 ? FAR_HOLD : 0) && tag.w > 0 && tag.forward >= (tag.layer > 0 ? -TAG_BEHIND : BEHIND_HOLD - TAG_BEHIND);
      if (shown && (seen++ < TAGS || all) && this.fit(tag, u, mine, all, tower)) placed.push(tag);
      else tag.layer = 0;
    }
  }

  /** 위에서부터 한 대씩, 처음으로 NEAR_HOLD 넘게 먼 차의 앞으로 옮긴다(RoomOrder.settle과 같은 법). */
  private sort(): void {
    const { tags, near } = this;
    for (let k = 1; k < near.length; k++) {
      const i = near[k]!, d = tags[i]!.distance;
      let at = 0;
      while (at < k && !(tags[near[at]!]!.distance - d > NEAR_HOLD)) at++;
      for (let j = k; j > at; j--) near[j] = near[j - 1]!;
      near[at] = i;
    }
  }

  private fit(tag: Tag, u: number, mine: ScreenBox | undefined, all: boolean, tower: ScreenBox | undefined): boolean {
    const back = TAG_BACK * u, gap = TAG_GAP * u, near = tag.layer > 0 ? 0 : back, aside = tag.shift > 0;
    tag.shift = 0;
    let layer = this.climb(tag, u, all);
    if (tower && overlaps(tag, tower.l, tower.r, tower.t, tower.b, gap, gap + (aside ? back : near))) {
      tag.shift = tower.r + gap - (tag.x - tag.w / 2);
      if (tag.shift > tag.w / 2 - back - near) return false;
      layer = this.climb(tag, u, all);
    }
    if (!all && (layer > TAG_LAYERS || (mine && overlaps(tag, mine.l, mine.r, mine.t, mine.b, near, near)))) return false;
    tag.layer = layer;
    return true;
  }

  /** 앞 프레임의 층에 따라 여백을 달리해 쌓는다: 뗀 것은 여백을 더 두고도 자리가 있어야 붙고, 올린 것은 더 떨어져야 내려온다. */
  private climb(tag: Tag, u: number, all: boolean): number {
    const back = TAG_BACK * u;
    if (!all && tag.layer !== 1) {
      const layer = this.stack(tag, u, back);
      // 여백까지 두면 셋째 층이 되더라도, 실제로 닿기 전에는 떼지 않는다(떼는 경계와 붙이는 경계가 같으면 깜빡인다)
      if (tag.layer === 0 ? layer > TAG_LAYERS : layer <= TAG_LAYERS) return layer;
    }
    return this.stack(tag, u, 0);
  }

  /** 앞서 붙인 것과 겹치지 않을 때까지 올리고 몇 층인지 답한다. more = 옆으로 더 둘 여백(px). */
  private stack(tag: Tag, u: number, more: number): number {
    const { placed } = this, gap = TAG_GAP * u;
    let layer = 1;
    tag.stem = TAG_STEM * u;
    for (let k = 0; k < placed.length; k++) {
      const p = placed[k]!, top = p.y - p.stem - p.h, above = tag.y - top + gap;
      if (tag.stem >= above || !overlaps(tag, p.x + p.shift - p.w / 2, p.x + p.shift + p.w / 2, top, p.y - p.stem, gap + more, gap)) continue;
      tag.stem = above;
      layer = Math.max(layer, p.layer + 1);
      k = -1; // 올라간 자리에서 처음부터 다시 견준다
    }
    return layer;
  }
}

/** 이름표의 판이 네모와 겹치나(옆으로 dx, 위아래로 dy만큼 여백을 두고). */
function overlaps(tag: Tag, l: number, r: number, t: number, b: number, dx: number, dy: number): boolean {
  const { w, h } = tag, x = tag.x + tag.shift, bottom = tag.y - tag.stem;
  return x - w / 2 < r + dx && x + w / 2 > l - dx && bottom - h < b + dy && bottom > t - dy;
}
