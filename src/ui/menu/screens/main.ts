import './main.css';
import { LOGO_NAME, LOGO_SIZE } from '../../../core/brand/logo';
import { logoUrl } from '../../../core/brand/logoImage';
import { CARS } from '../../../data/cars';
import { TRACKS } from '../../../data/tracks';
import type { SaveData } from '../../../save/store';
import { h } from '../../kit/dom';
import { TRACK_MAP_H, cells, menuList, panel, skelText, trackHead } from '../../kit/parts';
import { nextRace, type RaceBests } from '../model';
import type { MenuContext, ScreenRender } from '../types';
import { MOVE_V, SELECT, backPrompt, fullscreenPrompt, isGuest, watchRecordsLoad } from './common';
import { trackHeadData } from './setupModel';

/**
 * 메인: 상자 없는 큰 글자 목록(왼쪽 정렬선) + 오른쪽 아래 "다음 레이스" 요약. 가운데·오른쪽 위는 비운다.
 * 조작 안내 줄의 C는 크레딧(에셋 출처와 라이선스).
 */
export const main: ScreenRender = (ctx, root) => {
  // 작은 상표(왼쪽 위): 타이틀과 같은 로고.
  const brand = h('div', 'mn-brand k-enter', root);
  const logo = h('img', '', brand);
  logo.alt = LOGO_NAME;
  logo.setAttribute('width', String(LOGO_SIZE.w));
  logo.setAttribute('height', String(LOGO_SIZE.h));
  logo.src = logoUrl();

  const nav = h('nav', 'mn-main__nav', root);
  nav.setAttribute('aria-label', '메인 메뉴');
  const list = menuList(
    nav,
    [
      { label: '레이스 시작', hint: '시간대·날씨·랩을 정하고 출발', onSelect: () => ctx.go('setup') },
      { label: '기록 도전', hint: '내 최고 기록과 한 바퀴 대결', onSelect: () => ctx.go('challenge') },
      { label: '차고', hint: `차 ${CARS.length}대와 색상`, onSelect: () => ctx.go('garage') },
      { label: '기록', hint: '트랙별 최고 기록과 통계', onSelect: () => ctx.go('records') },
      { label: '설정', hint: '그래픽·주행 보조·소리', onSelect: () => ctx.go('settings') },
    ],
    { enter: true },
  );

  // 다음 레이스: 마지막으로 고른 설정 그대로 출발하면 달리게 되는 것. 최고 랩 칸은 nextBest(손님 · 받는 중 · 못 받음 · 사본).
  // 「내 기록」 받기가 바뀌거나 사본에 답이 합쳐져 이 트랙 최고 랩이 바뀌면 조용히 다시 그린다(기록 화면과 같은 규칙).
  nextRaceCard(root, ctx.save.data, nextBest(ctx));
  const offLoad = watchRecordsLoad(ctx, (copy) => nextRace(ctx.save.data, copy?.race).bestLap ?? '');

  // 크레딧(에셋 출처)은 큰 목록에 넣지 않고 조작 안내 줄의 한 칸으로 둔다: 메인 목록(다섯)의 바닥에 일시정지 화면이 맞춰져 있다(pause.css).
  const toCredits = (): void => ctx.go('credits');

  return {
    prompts: [MOVE_V, SELECT, backPrompt(ctx, '타이틀'), { keys: ['C'], label: '크레딧', action: toCredits }, ...fullscreenPrompt(ctx)],
    focus: list.items[0],
    onKey(e) {
      if (e.code !== 'KeyC') return false;
      if (!e.repeat) toCredits();
      return true;
    },
    dispose: offLoad,
  };
};

/**
 * 「다음 레이스」 카드의 최고 랩 칸: 사본의 값(그 트랙 기록이 없으면 「아직 없음」) · 받는 중(빈 막대) · 없음.
 * 없음 = 손님(기록을 남기지 않는다 — 계정 기록 설계 4절) 또는 「내 기록」을 못 받았는데 이 PC에 사본도 없을 때(모르는 것을 「아직 없음」이라 하지 않는다).
 */
export type NextBest = { kind: 'copy'; race: RaceBests | undefined } | { kind: 'loading' } | { kind: 'none' };

/**
 * 지금 메인 카드의 최고 랩 칸(nextBest): 손님(온라인 기록판이 없으면 — 시험·옛 경로 — 로그인할 길이 없어 손님으로 치지 않는다: isGuest)이면 없음,
 * 「내 기록」 받기(이 PC에 사본이 없을 때만 — on.recordsLoad)가 받는 중이면 빈 막대, 못 받았으면 없음, 아니면 사본.
 */
function nextBest(ctx: MenuContext): NextBest {
  if (isGuest(ctx.on)) return { kind: 'none' };
  const load = ctx.on.recordsLoad?.()?.state;
  if (load === 'loading') return { kind: 'loading' };
  if (load === 'failed') return { kind: 'none' };
  return { kind: 'copy', race: ctx.on.records?.()?.race };
}

/**
 * 「다음 레이스」 카드(메인 오른쪽 아래): 트랙 머리 → 조건 칸 → 차 │ 최고 랩. 최고 랩 칸은 best(NextBest) — 사본이면 그 트랙의 레이스 최고 랩,
 * 받는 중이면 그 자리에 빈 막대(랩 글자 줄 그대로 — 답이 와도 카드 높이가 같다), 없음이면 칸째로 없다.
 */
export function nextRaceCard(parent: Element, data: SaveData, best: NextBest): HTMLElement {
  const next = nextRace(data, best.kind === 'copy' ? best.race : undefined);
  const card = panel(parent, 'mn-next k-enter');
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', '다음 레이스');
  h('div', 'k-label mn-next__label', card, '다음 레이스');
  // 트랙 머리(지도 + 이름 + 영문·길이): 기록·레이스 설정과 같은 부품.
  const track = TRACKS.find((t) => t.id === data.last.trackId);
  if (track) trackHead(card).set(trackHeadData(track, TRACK_MAP_H.sm));
  else h('div', 'k-track__name', card, next.track);
  cells(card, next.cells, 'mn-next__cells');
  const foot = h('div', 'mn-next__foot', card);
  const car = h('div', 'mn-next__car', foot);
  h('span', 'k-label', car, next.carBrand);
  h('span', 'mn-next__model k-wide', car, next.carModel);
  if (best.kind === 'none') return card;
  const cell = h('div', 'mn-next__best', foot);
  h('span', 'k-label', cell, '최고 랩');
  if (best.kind === 'loading') {
    cell.setAttribute('aria-busy', 'true');
    skelText(cell, 'mn-next__lap', 'mn-next__skel');
  } else h('span', `mn-next__lap k-num${next.bestLap ? '' : ' is-empty'}`, cell, next.bestLap ?? '아직 없음');
  return card;
}
