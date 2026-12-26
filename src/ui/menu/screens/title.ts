import './title.css';
import { LOGO_NAME, LOGO_SIZE } from '../../../core/brand/logo';
import { logoUrl } from '../../../core/brand/logoImage';
import { bootScreen } from '../../bootScreen';
import { AskTwice, CONFIRM_MS, DEAF_MS } from '../../kit/askTwice';
import { h } from '../../kit/dom';
import type { Prompt } from '../../kit/promptBar';
import type { ScreenRender } from '../types';
import { fullscreenPrompt, isSelectKey } from './common';

/**
 * 타이틀: 로고(ALL OUT GT, 확정 디자인 파일)가 왼쪽 아래에 선다(차를 가리지 않는다). 설명 문구는 두지 않는다.
 * 진입 연출은 한 번: 그림을 다 받은 뒤 로고 전체가 짧게 올라오며 나타난다(title.css). 첫 화면 로딩(index.html의 #boot)이 같은 자리에
 * 로고를 세워 두었으면 연출 없이 그 로고(와 그늘)를 넘겨받는다(자리가 같아 움직이지 않는다). 로딩 화면이 같은 그림을 이미 받아 두었으면
 * load를 기다리지 않고 이 작업 안에서 넘겨받는다 — 그 사이 한 프레임이라도 그려지면 그늘이 두 겹(로딩 화면 + 타이틀)으로 짙어진다.
 * 로딩 막대는 장면이 밝아지기 시작할 때(App) 또는 타이틀을 떠날 때 걷힌다.
 *
 * Esc는 게임 종료(첫 페이지로). 전체 화면에서는 브라우저의 뒤로 단추가 보이지 않아 첫 화면에도 나가는 길을 둔다. 하위 화면에서 Esc를
 * 여러 번 누르다 튕겨 나가지 않게 두 번 눌러야 하고, 닿은 직후 0.5초는 듣지 않는다(대기실의 나가기와 같은 규칙 — AskTwice).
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
  // 그림이 늦게 와도 연출이 다 끝난 뒤 툭 나타나지 않게, 받은 뒤에 연출을 시작한다(못 받아도 자리는 연다). 한 번만.
  const show = (): void => {
    if (logo.classList.contains('is-in')) return;
    if (bootScreen()?.handOffLogo()) logo.classList.add('is-handoff');
    logo.classList.add('is-in');
  };
  img.addEventListener('load', show, { once: true });
  img.addEventListener('error', show, { once: true });
  img.src = logoUrl();
  // 이미 받아 둔 그림(로딩 화면이 같은 그림을 받았다)은 주소를 넣는 순간 다 받은 상태다 — load(다음 작업)를 기다리지 않는다.
  if (img.complete) show();

  // 화면 어디를 눌러도 시작.
  root.addEventListener('click', start);

  const ask = new AskTwice();
  const hearsAt = performance.now() + DEAF_MS;
  let calm: ReturnType<typeof setTimeout> | undefined;
  const leave = (): void => {
    const now = performance.now();
    if (now < hearsAt) return;
    const asked = ask.left(now) !== undefined;
    if (ask.press(now)) return ctx.on.leave!();
    if (asked) return;
    ctx.setPrompts([{ keys: ['Esc'], label: '한 번 더 누르면 게임을 종료합니다.', action: leave }]);
    calm = setTimeout(stopAsking, CONFIRM_MS);
  };
  const stopAsking = (): void => {
    if (calm === undefined) return;
    clearTimeout(calm);
    calm = undefined;
    ask.cancel();
    ctx.setPrompts(prompts);
  };
  const prompts: Prompt[] = [
    { keys: ['Enter'], label: '시작', action: start },
    ...(ctx.on.leave ? [{ keys: ['Esc'], label: '게임 종료', action: leave }] : []),
    ...fullscreenPrompt(ctx),
  ];

  return {
    prompts,
    onKey(e) {
      if (e.code === 'Escape' && ctx.on.leave) {
        // 꾹 누르는 것은 크롬에서 전체 화면을 끄는 손짓이다: 물은 것을 거둔다.
        if (e.repeat) stopAsking();
        else leave();
        return true;
      }
      if (!isSelectKey(e)) return false;
      if (!e.repeat) start();
      return true;
    },
    dispose() {
      clearTimeout(calm);
      // 밝아지기 전에 떠나면 로딩 막대도 걷는다(다음 화면은 그 자리에 다른 것을 세운다).
      bootScreen()?.finish();
    },
  };
};
