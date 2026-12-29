import './ui/styles/fonts';
import './ui/styles/global.css';
import { App } from './app/App';
import { drawAnyway, drawsAnyway, graphics } from './app/graphics';
import { parseLaunchParams } from './app/launchParams';
import { afterFirstPaint, artReady, BOOT_ART_ID, bootScreen, gameStyled } from './ui/bootScreen';
import { SOFTWARE_NOTICE } from './ui/copy';

// 게임 스크립트가 돌기 시작했다(여기까지 오기 전의 오류 — 받지 못함·읽지 못함 — 는 index.html의 오류 지킴이가 로딩 화면에 알린다).
bootScreen()?.running();

// 시작하다 오류가 나면 막대를 멈추고 안내(끝없이 도는 로딩 화면을 남기지 않는다) — 까닭이 3D를 못 그리는 브라우저면 새로 고침 대신 브라우저 안내.
const start = (): void => {
  try {
    const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas')!;
    const uiRoot = document.querySelector<HTMLDivElement>('#ui-root')!;
    const app = new App(canvas, uiRoot, parseLaunchParams(location.search), location.search);
    app.start();
  } catch (e) {
    bootScreen()?.fail(graphics() === 'none' ? 'webgl' : undefined);
    throw e;
  }
};

// 그래픽 가속이 꺼진 PC면 먼저 묻는다: 그대로 시작하면 까닭도 모른 채 1분 가까이 막대를 보고, 열려도 달릴 수 없다. 랜딩에서 이미 답했으면 바로 연다.
const open = (): void => {
  const boot = bootScreen();
  if (!boot || graphics() !== 'software' || drawsAnyway()) return start();
  boot.tell([SOFTWARE_NOTICE.title, ...SOFTWARE_NOTICE.lines], {
    label: SOFTWARE_NOTICE.act,
    run() {
      drawAnyway();
      boot.show();
      afterFirstPaint(start);
    },
  });
};

// 첫 화면 로딩(index.html의 #boot)이 한 번 그려지고 그 막대가 합성기에서 돌기 시작한 뒤에 무거운 시작(장면 짓기 — 주 스레드가 1~3초 멈춘다)을 한다.
// 사진(#boot-art)은 길어야 ART_WAIT_MS 기다려 그보다 먼저 그린다(무거운 시작 동안 도착하면 끝날 때까지 그려지지 않는다).
// 게임 CSS를 받지 못했으면 같은 안내를 하고 시작하지 않는다: 달리면 글자도 메뉴도 없이 차만 보인다.
if (gameStyled()) afterFirstPaint(open, { gate: artReady(document.querySelector<HTMLImageElement>(`#${BOOT_ART_ID} img`)) });
else bootScreen()?.fail();
