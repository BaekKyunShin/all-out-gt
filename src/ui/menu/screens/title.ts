import './title.css';
import { LOGO_NAME, LOGO_SIZE } from '../../../core/brand/logo';
import { logoUrl } from '../../../core/brand/logoImage';
import { h } from '../../kit/dom';
import type { ScreenRender } from '../types';
import { fullscreenPrompt, isSelectKey } from './common';

/**
 * 타이틀: 로고(ALL OUT GT, 확정 디자인 파일)가 왼쪽 아래에 선다(차를 가리지 않는다). 설명 문구는 두지 않는다.
 * 진입 연출은 한 번: 그림을 다 받은 뒤 로고 전체가 짧게 올라오며 나타난다(title.css).
 */
export const title: ScreenRender = (ctx, root) => {
  const start = (): void => {
    ctx.on.titleStart?.();
    ctx.go('main');
  };

  const box = h('div', 'mn-title', root);
  const logo = h('h1', 'mn-title__logo', box);
  // 이름은 제목 요소가 갖고, 그 안의 그림은 장식으로 둔다(두 번 읽히지 않게).
  logo.setAttribute('aria-label', LOGO_NAME);
  const img = h('img', '', logo);
  img.alt = '';
  // 그림 비율(받기 전에도 자리를 잡는다).
  img.setAttribute('width', String(LOGO_SIZE.w));
  img.setAttribute('height', String(LOGO_SIZE.h));
  // 그림이 늦게 와도 연출이 다 끝난 뒤 툭 나타나지 않게, 받은 뒤에 연출을 시작한다(못 받아도 자리는 연다).
  const show = (): void => logo.classList.add('is-in');
  img.addEventListener('load', show, { once: true });
  img.addEventListener('error', show, { once: true });
  img.src = logoUrl();

  // 화면 어디를 눌러도 시작.
  root.addEventListener('click', start);

  return {
    prompts: [{ keys: ['Enter'], label: '시작', action: start }, ...fullscreenPrompt(ctx)],
    onKey(e) {
      if (!isSelectKey(e)) return false;
      if (!e.repeat) start();
      return true;
    },
  };
};
