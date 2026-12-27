import './credits.css';
import { CREDITS_URL, fetchCredits } from '../../../data/credits';
import { h } from '../../kit/dom';
import { dirFromCode } from '../../kit/focusNav';
import type { MenuContext, ScreenRender } from '../types';
import { backPrompt, frame } from './common';
import { creditGroups, type CreditGroup } from './creditsModel';
import { makerSignature } from './makerSignature';

/** 방향키 한 번에 목록이 움직이는 거리(px). */
const SCROLL_STEP = 96;

/** 머리말: 무엇을 가져다 썼고 무엇을 바꿨는지, 어떤 조건인지(출처 표기 라이선스가 요구하는 내용). */
const NOTE =
  '이 게임의 차·관중·하늘·건물은 아래 제작자들이 공개한 모델과 사진으로 만들었습니다. ' +
  '차 모델은 게임에 맞게 삼각형 수와 재질 이미지 크기를 줄였고, 관중·나무·덤불·산골 집은 원본 모델을 여러 방향에서 찍은 그림으로 바꿔 씁니다. ' +
  '차 모델로 만든 그림도 원본과 같은 조건을 따릅니다. 비상업 라이선스 에셋이 들어 있어 이 게임은 판매하지 않습니다.';

/** 만든 사람(맨 위): 한 일 · 이름, 같은 밑줄의 오른쪽 끝에 서명. 서명은 이 PC에서 처음 볼 때 한 번만 써진다. */
function maker(ctx: MenuContext, body: Element): void {
  const el = h('div', 'mn-credits__maker k-enter', body);
  h('span', 'mn-credits__role', el, '기획·개발');
  h('span', 'mn-credits__name', el, '신백균');
  const sign = makerSignature(el, 'mn-credits__sign');
  if (ctx.save.data.seen.signature) return;
  sign.classList.add('is-writing');
  ctx.save.update((d) => (d.seen.signature = true));
}

function fill(list: Element, groups: readonly CreditGroup[]): void {
  for (const g of groups) {
    const sec = h('section', 'mn-credits__sec', list);
    const head = h('h2', 'mn-credits__group', sec);
    h('span', '', head, g.label);
    h('span', 'mn-credits__count k-num', head, String(g.rows.length));
    const rows = h('ul', 'mn-credits__rows', sec);
    for (const r of g.rows) {
      const li = h('li', 'mn-credit', rows);
      const main = h('div', 'mn-credit__main', li);
      // 제목이 원본으로 가는 링크다(새 탭). 키보드 포커스는 받지 않는다 — 이 화면은 읽고 스크롤만 한다.
      const a = h('a', 'mn-credit__title', main, r.title);
      a.href = r.link;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.tabIndex = -1;
      h('span', 'mn-credit__by', main, r.by);
      h('span', 'mn-credit__license', li, r.license);
    }
  }
}

/**
 * 크레딧: 왼쪽 단의 읽는 목록 — 만든 사람 + 머리말 + 종류별 에셋 출처(제목 · 제작자 · 라이선스). 그릇은 기록·설정과 같다.
 * 내용은 출처 파일(`public/assets/credits.json`)을 받아 그대로 그린다: 에셋이 늘면 화면도 따라 는다.
 * 읽는 화면이라 포커스 판이 없다. ↑↓는 스크롤, Esc는 뒤로. 제목은 마우스로 누르면 원본 페이지가 새 탭에 열린다.
 */
export const credits: ScreenRender = (ctx, root) => {
  const body = frame(root, '크레딧');
  body.classList.add('mn-credits');
  maker(ctx, body);
  h('p', 'mn-credits__note k-enter', body, NOTE);
  const list = h('div', 'mn-credits__list k-scroll k-enter', body);
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', '에셋 출처');

  // 위아래로 더 있는 쪽 끝을 흐리게 지운다(끝까지 가면 걷힌다).
  const fade = (): void => {
    list.classList.toggle('is-less', list.scrollTop > 1);
    list.classList.toggle('is-more', list.scrollTop + list.clientHeight < list.scrollHeight - 1);
  };
  list.addEventListener('scroll', fade, { passive: true });

  const fail = (): void => {
    h('p', 'mn-credits__error mn-warn', list, `출처 목록을 불러오지 못했습니다. 같은 내용이 ${CREDITS_URL} 파일에 있습니다.`);
  };
  // 화면을 떠난 뒤에 도착한 응답은 버린다.
  let alive = true;
  fetchCredits().then(
    (items) => {
      if (!alive) return;
      if (items.length === 0) fail();
      else fill(list, creditGroups(items));
      fade();
    },
    () => {
      if (alive) fail();
    },
  );

  return {
    prompts: [{ keys: ['↑', '↓'], label: '스크롤' }, backPrompt(ctx)],
    onKey(e) {
      const dir = dirFromCode(e.code);
      if (dir !== 'up' && dir !== 'down') return false;
      list.scrollTop += dir === 'down' ? SCROLL_STEP : -SCROLL_STEP;
      return true;
    },
    dispose: () => {
      alive = false;
    },
  };
};
