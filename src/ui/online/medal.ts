import './medal.css';
import { h, svg } from '../kit/dom';

/**
 * 순위 메달(사용자 결정 2026-12-13): 전체 순위 화면의 1~3위에만(결과 판에는 없다). 순위 숫자와 겹치지 않게 숫자 왼쪽에 따로 둔다.
 * 모양은 흔한 메달 아이콘(Lucide `medal`·Fluent Emoji 「1st place medal」의 V자 끈 + 원판, Tabler `medal`의 별)을 참고해 직접 그린
 * 작은 SVG — 위에서 두 갈래 끈이 내려와 원판에 모이고, 원판은 금속 그라데이션 + 밝은 테 + 눌러 찍은 짙은 별 하나(원판 안 장식은
 * 이것뿐 — 1024에서 원판이 15px이라 더 넣으면 뭉갠다). 끈은 세 메달 모두 중립 회색(먹·흰 섞음 — 금속을 섞으면 금 끈이 올리브색이 된다),
 * 금·은·동은 원판에만 싣는다. 색은 medal.css가 칠한다. 색만으로 구분하지 않는다 — 순위 숫자가 늘 옆에 보인다.
 */
export type MedalPlace = 1 | 2 | 3;

const NAME: Readonly<Record<MedalPlace, string>> = { 1: '금메달', 2: '은메달', 3: '동메달' };

/** viewBox 0 0 24 28: 원판 가운데 (12, 18), 반지름 9.5(끈을 짧게 — 원판 가운데가 순위 숫자 가운데 가까이 온다). */
const DISC = { cx: 12, cy: 18, r: 9.5 } as const;
/** 왼쪽 끈(뒤) · 오른쪽 끈(앞): 위 가장자리에서 원판 위쪽으로 모인다. */
const STRAPS = ['1.5,0 8,0 14.5,10.5 9.5,11.5', '16,0 22.5,0 14.5,11.5 9.5,10.5'] as const;

/** 다섯 꼭지 별(꼭짓점 위). */
function starPoints(cx: number, cy: number, outer: number, inner: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? inner : outer;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}
const STAR = starPoints(DISC.cx, DISC.cy + 0.3, 5.3, 2.2);

/** 그라데이션 id: 한 문서에 메달이 여럿이라 메달마다 새로 붙인다. */
let nextId = 0;

/** 메달 하나. */
export function medal(parent: Element, place: MedalPlace): HTMLElement {
  const el = h('span', 'ol-medal', parent);
  el.dataset.place = String(place);
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', NAME[place]);
  const root = svg('svg', { viewBox: '0 0 24 28', 'aria-hidden': 'true', focusable: 'false' }, el);
  const id = `ol-medal-g${nextId++}`;
  const grad = svg('linearGradient', { id, x1: 0.15, y1: 0, x2: 0.85, y2: 1 }, svg('defs', {}, root));
  for (const [offset, cls] of [
    [0, 'is-lit'],
    [0.48, 'is-base'],
    [1, 'is-shade'],
  ] as const) {
    svg('stop', { offset, class: `ol-medal__stop ${cls}` }, grad);
  }
  STRAPS.forEach((points, i) => svg('polygon', { points, class: `ol-medal__strap${i === 0 ? ' is-back' : ''}` }, root));
  svg('circle', { ...DISC, fill: `url(#${id})`, class: 'ol-medal__disc' }, root);
  svg('circle', { cx: DISC.cx, cy: DISC.cy, r: DISC.r - 1.2, class: 'ol-medal__rim' }, root);
  svg('polygon', { points: STAR, class: 'ol-medal__star' }, root);
  return el;
}
