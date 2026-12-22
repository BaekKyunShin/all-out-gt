/**
 * 게임이 주소에서 읽는 키. 첫 화면(`/`)에 이 중 하나라도 붙어 오면 랜딩을 그리지 않고 게임(`/play/`)으로 넘긴다
 * (예전 링크·개발 습관 `/?track=city&car=…` 호환). 광고·검색 추적값(utm_*, gclid 등)만 붙은 주소는 랜딩에 남는다.
 *
 * 빌드가 site/index.html의 `%GAME_PARAMS%` 자리에 이 목록을 넣는다(site/plugin.ts).
 * 게임에 새 키가 생기면 여기에 더한다 — params.test.ts가 src에서 키를 찾아 빠진 것을 알려 준다.
 */
export const GAME_PARAMS = [
  // src/app/launchParams.ts
  'track',
  'car',
  'paint',
  'tod',
  'weather',
  'seed',
  'laps',
  'ai',
  'debug',
  'autostart',
  'screen',
  'room',
  'autopilot',
  'timescale',
  'devmodel',
  'cine',
  'quality',
  'drs',
  'perfcheck',
  'mode',
  'keepinputs',
  'fullscreen',
  'hud',
  // src/app/speedFeel.ts
  'comfort',
  // src/app/perfLab(개발·측정 빌드)
  'lab',
  'off',
] as const;
