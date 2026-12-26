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
import { MOVE_V, SELECT, backPrompt, fullscreenPrompt, recordCell, watchAccount, watchRecordsLoad } from './common';
import { trackHeadData } from './setupModel';

/**
 * 메인: 상자 없는 큰 글자 목록(왼쪽 정렬선) + 오른쪽 아래 "다음 레이스" 요약. 가운데는 비우고, 오른쪽 위에는 로그인했을 때만 계정 한 줄.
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

  // 로그인한 계정(오른쪽 위 한 줄 — PC방에서 앞사람이 로그아웃하지 않고 갔는지, 다른 PC에서 잘 들어왔는지 바로 알게). 손님이면 없다
  // (로그인 문 · 설정의 계정 줄이 있다). 눌러서 가는 곳은 없다(로그아웃은 설정에서).
  const account = ctx.on.online?.account;
  if (account?.nickname !== undefined) {
    const who = h('div', 'mn-who k-enter', root);
    h('span', 'k-label', who, '계정');
    h('span', 'mn-who__nick', who, account.nickname);
  }

  const nav = h('nav', 'mn-main__nav', root);
  nav.setAttribute('aria-label', '메인 메뉴');
  // 이름과 한 줄은 누구와 겨루는지를 말한다. 한 줄은 고른 항목 옆에만(글을 늘리지 않는다 — 상용 레이싱 게임과 같은 방식, 2026-12-24).
  const list = menuList(
    nav,
    [
      { label: '싱글 레이스', hint: '컴퓨터가 모는 차들과 순위 겨루기', onSelect: () => ctx.go('setup') },
      { label: '기록 도전', hint: '혼자 한 바퀴 달려 랭킹에 도전', onSelect: () => ctx.go('challenge') },
      ...(ctx.on.online?.room ? [{ label: '친구와 레이스', hint: '초대 링크로 모여 함께 달리기', onSelect: () => ctx.go('friends') }] : []),
      { label: '차고', hint: `차 ${CARS.length}대와 색상`, onSelect: () => ctx.go('garage') },
      { label: '내 기록', hint: '트랙별 최고 기록과 통계', onSelect: () => ctx.go('records') },
      { label: '설정', hint: '그래픽·주행 보조·소리', onSelect: () => ctx.go('settings') },
      // 일시정지에는 두지 않는다(「메뉴로」 다음에 여기).
      ...(ctx.on.leave ? [{ label: '게임 종료', hint: LEAVE_HINT, onSelect: () => quit?.press() }] : []),
    ],
    { enter: true },
  );
  const quit = ctx.on.leave && askToLeave(list.items.at(-1)!, nav, () => ctx.on.leave!());

  // 다음 레이스: 마지막으로 고른 설정 그대로 출발하면 달리게 되는 것. 최고 랩 칸은 nextBest(손님 · 받는 중 · 못 받음 · 사본).
  // 「내 기록」 받기가 바뀌거나 사본에 답이 합쳐져 이 트랙 최고 랩이 바뀌면 조용히 다시 그린다(기록 화면과 같은 규칙).
  const card = nextRaceCard(root, ctx.save.data, nextBest(ctx));
  const offLoad = watchRecordsLoad(ctx, (copy) => nextRace(ctx.save.data, copy?.race).bestLap ?? '');
  const offLift = liftOverPrompts(card, root);
  // 로그인 상태가 바뀌면 계정 줄과 카드의 손님 꼴이 달라진다: 조용히 다시 그린다(watchAccount).
  const offAccount = watchAccount(ctx, () => ctx.redraw());

  // 크레딧(에셋 출처)은 큰 목록에 넣지 않고 조작 안내 줄의 한 칸으로 둔다(목록은 하러 가는 곳만).
  const toCredits = (): void => ctx.go('credits');

  return {
    prompts: [MOVE_V, SELECT, backPrompt(ctx, '타이틀'), { keys: ['C'], label: '크레딧', action: toCredits }, ...fullscreenPrompt(ctx)],
    focus: list.items[0],
    onKey(e) {
      if (e.code !== 'KeyC') return false;
      if (!e.repeat) toCredits();
      return true;
    },
    dispose() {
      offLoad();
      offLift();
      offAccount();
      quit?.dispose();
    },
  };
};

const LEAVE_HINT = '홈페이지로 돌아가기';
const LEAVE_ASK = '한 번 더 누르면 게임을 종료합니다.';

/**
 * 「게임 종료」는 한 번 더 눌러야 한다(일시정지의 「메뉴로」와 같은 모양): 목록이 위아래로 돌아 첫 항목에서 ↑ 한 번이면 닿으므로, 잘못 눌러
 * 전체 화면이 풀리고 처음부터 다시 불러오지 않게. 첫 번은 옆 한 줄이 되묻는 말로 바뀌고, 다른 항목으로 옮기면(포커스가 떠나면) 풀린다.
 */
function askToLeave(item: HTMLElement, nav: HTMLElement, leave: () => void): { press(): void; dispose(): void } {
  const status = h('p', 'mn-main__status k-sr', nav);
  status.setAttribute('role', 'status');
  const arm = (on: boolean): void => {
    item.classList.toggle('is-armed', on);
    item.querySelector('.k-item__hint')!.textContent = on ? LEAVE_ASK : LEAVE_HINT;
    status.textContent = on ? LEAVE_ASK : '';
  };
  const armed = (): boolean => item.classList.contains('is-armed');
  const watch = new MutationObserver(() => armed() && !item.classList.contains('is-focus') && arm(false));
  watch.observe(item, { attributes: true, attributeFilter: ['class'] });
  return { press: () => (armed() ? leave() : arm(true)), dispose: () => watch.disconnect() };
}

/**
 * 좁은 창(1024)에서는 「다음 레이스」 카드의 왼쪽 끝이 조작 안내 줄의 끝(「F 전체 화면」)에 붙는다: 카드 왼쪽 끝이 안내 줄 마지막 칸에서 카드 안쪽 여백보다
 * 가까우면 카드를 안내 줄 위로 올린다(.is-lifted). 넓은 창(1280·1920)은 안내 줄과 같은 바닥 그대로(사용자가 확인한 배치).
 * 안내 줄은 화면을 그린 뒤에 채워지므로 크기 관찰(처음 한 번 + 창 크기가 바뀔 때마다)로 잰다 — 글꼴이 늦게 오면 안내 줄 폭만 바뀌니 글꼴을 받을 때마다(loadingdone) 한 번 더.
 * 올려도 가로 자리는 그대로라 잰 값이 흔들리지 않는다.
 */
function liftOverPrompts(card: HTMLElement, root: HTMLElement): () => void {
  const bar = root.parentElement?.querySelector('.mn-bar');
  if (!bar || typeof ResizeObserver === 'undefined') return () => {};
  const fit = (): void => {
    const end = Math.max(0, ...[...bar.querySelectorAll('.k-prompt')].map((p) => p.getBoundingClientRect().right));
    const clear = parseFloat(getComputedStyle(card).paddingLeft) || 0;
    card.classList.toggle('is-lifted', card.getBoundingClientRect().left - end < clear);
  };
  const watch = new ResizeObserver(fit);
  watch.observe(root);
  document.fonts?.addEventListener?.('loadingdone', fit);
  return () => {
    watch.disconnect();
    document.fonts?.removeEventListener?.('loadingdone', fit);
  };
}

/**
 * 「다음 레이스」 카드의 최고 랩 칸: 사본의 값(그 트랙 기록이 없으면 「아직 없음」) · 받는 중(빈 막대) · 없음.
 * 없음 = 손님(기록을 남기지 않는다 — 계정 기록 설계 4절) 또는 「내 기록」을 못 받았는데 이 PC에 사본도 없을 때(모르는 것을 「아직 없음」이라 하지 않는다).
 */
export type NextBest = { kind: 'copy'; race: RaceBests | undefined } | { kind: 'loading' } | { kind: 'none' };

/** 지금 메인 카드의 최고 랩 칸(recordCell — 손님 · 못 받음 + 사본 없음이면 없음, 받는 중이면 빈 막대, 아니면 사본). */
function nextBest(ctx: MenuContext): NextBest {
  const cell = recordCell(ctx);
  return cell === 'copy' ? { kind: 'copy', race: ctx.on.records?.()?.race } : { kind: cell };
}

/**
 * 「다음 레이스」 카드(메인 오른쪽 아래): 트랙 머리 │ 최고 랩 → 조건 칸 → 차. 최고 랩 칸은 best(NextBest) — 사본이면 그 트랙의 레이스 최고 랩,
 * 받는 중이면 그 자리에 빈 막대(랩 글자 줄 그대로 — 답이 와도 카드 높이가 같다), 없음이면 칸째로 없다.
 */
export function nextRaceCard(parent: Element, data: SaveData, best: NextBest): HTMLElement {
  const next = nextRace(data, best.kind === 'copy' ? best.race : undefined);
  const card = panel(parent, 'mn-next k-enter');
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', '다음 레이스');
  h('div', 'k-label mn-next__label', card, '다음 레이스');
  // 머리 줄: 트랙 머리(지도 + 이름 + 영문·길이 — 기록·레이스 설정과 같은 부품) + 오른쪽 끝에 그 트랙의 최고 랩.
  // 최고 랩은 트랙 기록이라(어느 차로 냈든) 트랙 줄에 둔다 — 차 이름 옆이면 고른 차의 기록처럼 읽힌다(B10a 검토).
  const head = h('div', 'mn-next__head', card);
  const track = TRACKS.find((t) => t.id === data.last.trackId);
  if (track) trackHead(head).set(trackHeadData(track, TRACK_MAP_H.sm));
  else h('div', 'k-track__name', head, next.track);
  if (best.kind !== 'none') {
    const cell = h('div', 'mn-next__best', head);
    h('span', 'k-label', cell, '최고 랩');
    if (best.kind === 'loading') {
      cell.setAttribute('aria-busy', 'true');
      skelText(cell, 'mn-next__lap', 'k-skel--time');
    } else h('span', `mn-next__lap k-num${next.bestLap ? '' : ' is-empty'}`, cell, next.bestLap ?? '아직 없음');
  }
  cells(card, next.cells, 'mn-next__cells');
  // 아래 줄: 차만.
  const car = h('div', 'mn-next__car', card);
  h('span', 'k-label', car, next.carBrand);
  h('span', 'mn-next__model k-wide', car, next.carModel);
  return card;
}
