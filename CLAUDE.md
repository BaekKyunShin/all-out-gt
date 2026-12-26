# CLAUDE.md

ALL OUT GT — Three.js(WebGL) 기반 브라우저 3D 레이싱 게임(2026-12-12 APEX OVERDRIVE에서 이름 변경. 저장 키 `apex-overdrive:*`·`window.__apex`는 옛 이름 그대로 둔다 — 바꾸면 플레이어 기록이 사라진다). 순수 TypeScript + DOM/CSS UI(프레임워크 없음), Vite.

- **지금 어디까지 왔고 다음에 무엇을 하는지는 [`docs/STATUS.md`](docs/STATUS.md)를 먼저 본다.**
- 원 설계: [`docs/plans/2026-10-23-racing-game-design.md`](docs/plans/2026-10-23-racing-game-design.md). 마일스톤별 계획은 같은 폴더. 각 문서 맨 위 「현재 상태」 메모가 원 계획과 달라진 점이다.

## 명령어

| 명령 | 내용 |
|---|---|
| `npm run dev` | 개발 서버 `http://localhost:5173` (포트 고정 — 바뀌면 localStorage 출처가 달라져 저장 기록이 안 보인다). `/api`도 배포와 같은 처리기로 받는다(DB는 PGlite `.pglite/`, `server/devApi.ts`) |
| `npm test` | 단위 테스트(vitest `unit`, node) — `src/**/*.test.ts` · `site/**/*.test.ts` · `server/**/*.test.ts` |
| `npm run test:browser` | 실제 크로미움에서 WebGL·셰이더·DOM — `*.browser.test.ts`. 파일은 순서대로 돈다(`fileParallelism: false` — 동시에 돌리면 GPU 경합으로 매번 다른 시험이 시간 초과) |
| `npm run test:slow` | 긴 시뮬레이션(AI 완주 등) — `*.slow.test.ts` + 게임 전체를 짓는 브라우저 시험(트랙 바꾸기) — `*.browser.slow.test.ts`(다른 브라우저 시험과 같이 돌면 탭 메인 스레드를 막아 그쪽이 시간 초과) |
| `npm run test:engines` | 엔진 간 결정론 — `*.engines.test.ts`를 크로미움·WebKit·파이어폭스에서 돌려 Node가 만든 기준과 비트까지 견준다(같은 파일을 `npm test`가 Node에서도 돈다) |
| `npm run test:e2e` | Playwright. 직접 `vite build && vite preview`(4173)를 띄운다. 크로미움 전체 + WebKit은 `@smoke`만. 꼬리표 `@gpu`(실제 키 한 바퀴 — 함정 절)는 맥 GPU가 있어야 도는 시험이라는 표시일 뿐 거르는 설정은 없다(빼려면 `--grep-invert @gpu`) |
| `npm run typecheck` / `npm run build` | 타입 검사(`tsconfig.json`·`tsconfig.node.json`·서버용 `tsconfig.server.json`) / 타입 검사 + 빌드. 배포 빌드는 `npm run build:vercel`(배포 절) |
| `npm --prefix worker test` / `run typecheck` | 방 서버(Cloudflare, `worker/` — 자기 `package.json`·`node_modules`)의 시험 / 타입 검사. 처음 한 번 `npm --prefix worker ci`(공유 `node_modules`와 섞이지 않는다) |

CI(`.github/workflows/ci.yml`, GitHub Actions 리눅스): PR·main 푸시마다 타입 검사·`npm test`·방 서버(`worker/`) 시험·`test:engines`·랜딩과 빌드 E2E(`e2e/site.spec.ts`·`build.spec.ts`, 크로미움). GPU가 필요한 `test:browser`·레이스 E2E는 돌리지 않는다(로컬 맥에서).

성능 측정(배포 빌드엔 안 들어감): `npx vite build --mode perf --outDir dist-perf` → 주소에 `lab=1`(또는 `off=shadow,probe,…`)이면 성능 실험실(`src/app/perfLab`, `window.__apexLab`)이 붙는다. `scripts/perf/{profile,shots,compareBuilds,reveal,start,handover,room,trackLoad,flicker}.mjs` — 각 파일 첫 주석에 실행법(`start`는 「게임 시작」을 누른 뒤 타이틀까지, `handover`는 랜딩에서 이어받은 게임과 바로 연 게임의 프레임 비용, `trackLoad`는 서킷마다 첫 로딩·서킷 바꾸기 시간과 받은 양, `flicker`는 한 번 고른 것이 두 번 바뀌거나 번쩍이는 곳 찾기). 이 맥에서는 GPU 타이머 대신 직렬 일(프레임마다 GPU 기다림)·상한 없는 간격으로 잰다.

개발용 페이지(배포 빌드엔 안 들어감): `lab/{car,city,crowd,facade,ghost,hud,leaderboard,props,room,roomEntry,roomGarage,roomPhone,roomScene,roomSetup,thumbs,track,trees,water}.html` — dev 서버에서 `/lab/car.html` 식으로 연다. `room*.html`은 친구 방 시안(사용자가 확정한 모습 — `room` 대기실 · `roomEntry` 들어가기와 오류 · `roomSetup` 레이스 설정 · `roomGarage` 차고 · `roomPhone` 휴대폰 안내, `?state=`. 배경은 `lab/plates/room-*.jpg` — `scripts/docs/room-plates.mjs`), `roomScene.html`은 대기실 장면을 실제 차로, 주행·결승·결과표 시안은 `hud.html?room=<상태>`. 친구 없이 방을 볼 때는 개발 서버에 봇을 앉힌다: `node scripts/room/bots.mjs --code <코드> --n 3`(`--code`를 빼면 봇이 방장이고, 그때만 `--ai`·`--pass`·`--tod` 같은 방 설정을 고른다. 봇도 같은 판을 달려 부딪힌다). `water.html`은 바다 확인용(고정 시점·시간대·날씨·시간 정지·품질, `?track=`, 스크린샷 스크립트는 `window.__water`). `ghost.html`은 보통 차와 반투명한 차를 나란히(`?car=`·`tod`·`weather`·`view`, 스크립트는 `window.__ghost`, 자유 시점 `__ghost.look()`), `hud.html?challenge=ahead|behind|first`는 기록 도전 HUD(`&rival=<닉네임>`이면 상대와 겨루는 판). `leaderboard.html`은 온라인 기록판·계정 기록·상대 겨루기 시안(`?state=` — 없으면 상태 목록, `focus`·`tod`·`from`·`arrive`·`fail`, 배경은 `lab/plates/`의 실제 게임 사진).

## URL 파라미터 (`src/app/launchParams.ts`)

레이스 파라미터(`car`·`paint`·`tod`·`weather`·`laps`·`ai`·`track`·`timescale`·`devmodel`·`mode`, 또는 `autostart`·`autopilot`)가 하나라도 있으면 메뉴를 건너뛰고 바로 달린다(`skipsMenu`, `src/app/App.ts`). 단 로그인 전에 사람이 여는 기록 도전(`mode=challenge`, 자동 주행 아님)은 메뉴의 로그인 문(계정 화면)부터.

| 키 | 값 | 내용 |
|---|---|---|
| `car` | 차 id(`src/data/cars.ts`, 예 `porsche-911-gt3-rs`) | 플레이어 차 |
| `paint` | 여섯 자리 16진수(예 `2366c4`) | 플레이어 차 색 |
| `track` | `coast`(기본·1번, 크레센트 베이 — 쉬운 해안 코스) · `alpine`(2번, 알프스 밸리 — 산악 코스) · `city`(3번, 네오 시티) · `proving`(시험 트랙) | `src/data/tracks/index.ts`. 메뉴로 시작하면 마지막에 고른 트랙(`save.last.trackId`) |
| `tod` / `weather` | `day`·`sunset`·`night` / `clear`·`rain`·`fog`·`snow` | 시간대·날씨 |
| `laps` / `ai` | 1~10 / 0~7 | 랩 수 / AI 상대 수 |
| `mode` | `race`(기본)·`challenge` | `challenge`면 기록 도전(혼자 정지 출발 한 바퀴 + 내 최고 기록의 반투명한 차, 랩·상대 수 무시)을 주소의 차·트랙·조건으로 바로 시작. 로그인 전이면 메뉴를 띄우고 계정 화면부터(로그인하면 기록 도전 설정 — 주소의 차·트랙은 쓰지 않는다), 자동 주행이면 저장하지 않는 메모리 사본으로 바로. 모르는 값은 `race` |
| `seed` | 정수 | 장면·레이스 시드(기본 7) |
| `autopilot` | 플래그 | 플레이어 차를 AI가 운전(시험·데모) |
| `timescale` | 1~8 | 시뮬레이션 배속(시험용) |
| `keepinputs` | 플래그 | 자동 주행 기록 도전 판도 조작 기록을 남긴다(시험용 — 개발 서버·vitest에서만, 배포 빌드는 무시. `src/app/challengeReplay.browser.slow.test.ts`가 그 기록을 새 `SoloRun`으로 다시 달려 Game 루프가 차를 직접 건드리지 않는지 본다) |
| `autostart` | 플래그 | 메뉴 없이 바로 시작 |
| `hud` | `0` | 캔버스 위 UI(HUD·조작 안내·자막·메뉴)를 모두 숨긴다 — 소개용 게임 화면 캡처(`scripts/docs/landing-shots.mjs`). 메뉴도 안 보이므로 레이스 파라미터와 같이 쓴다 |
| `debug` | 플래그 | 디버그 오버레이(F3로도 토글, 해상도 자동 조절 단계 `RES …` 줄 포함) |
| `quality` | `low`·`medium`·`high`(기본) | 그래픽 품질(`src/render/core/quality.ts`). 없으면 설정 메뉴에 저장된 값. E2E는 `low` |
| `drs` | `0` | 해상도 자동 조절 끄기(맨 위 단계 고정: 측정·화질 비교용, `src/render/core/dynamicResolution.ts`) |
| `perfcheck` | `0`·`slow` | 출발 전 저사양 품질 안내: `0`이면 끔, `slow`면 재지 않고 느린 PC로 친다(E2E). 메뉴를 건너뛰거나 주소에 `quality`가 있으면 원래 묻지 않는다(`src/app/qualityAdvice.ts`, 측정값은 `window.__apex.perf`) |
| `comfort` | 0~1 | 속도감 번짐·흔들림 배수(멀미 방지, `src/app/speedFeel.ts`) |
| `cine` | `0`·`1` | 출발 전 시네마틱 강제 끔/켬(기본: 자동 주행·배속이면 생략, `src/app/showtime.ts`) |
| `fullscreen` | 플래그 | 랜딩의 「게임 시작」 버튼이 붙인다(`/play/?fullscreen=1`). 전체 화면은 누른 순간 랜딩이 켠다(아래 「랜딩 사이트」). 그때 켜지 못했으면(새로 고침 · 브라우저가 거절) 타이틀에서 처음 시작할 때(그 키·클릭 안에서) 한 번 켠다. 그 전에 F로 직접 켜고 껐으면 켜지 않는다(`StartFullscreen`, `src/app/fullscreen.ts`). 레이스 옵션이 아니라 메뉴를 건너뛰지 않는다 |
| `room` | 숫자 여섯 자리 | 친구 방 초대 링크(`/?room=482913` → PC에서는 `/play/?room=…`, 휴대폰·터치 전용 기기에서는 랜딩의 초대 안내 한 장). 로그인 전이면 계정 화면을 먼저 지나 그 방으로. 방에 있는 동안 주소에 남기고(새로 고침이 돌아올 길이 이것뿐이다) 나가거나 방이 끝나면 지운다. 읽는 법은 `src/online/room/invite.ts` 한 곳. 레이스 옵션이 아니라 메뉴를 건너뛰지 않는다 |
| `devmodel` | 플래그 | 모든 차를 개발 확인용 모델로(`public/dev-assets`, 배포 안 함) |
| `screen` | `account` | 메뉴로 시작할 때 타이틀 대신 메인 위에 계정 화면(이 기기가 처음이어도 로그인 탭, 이미 로그인했으면 메인). 랜딩의 로그인 단추는 랜딩의 로그인 창을 열고, 이 주소는 스크립트가 없을 때의 길이다(2026-12-20). 레이스 옵션이 아니라 메뉴를 건너뛰지 않는다. 모르는 값은 무시 |

예: `/play/?laps=1&ai=7&autopilot=1&timescale=8&quality=low&tod=day&weather=clear` (E2E가 쓰는 조합). 배포·preview에서 게임은 `/play/`, 첫 화면 `/`는 랜딩이다(아래 「랜딩 사이트」). 개발 서버는 예전처럼 `/`가 게임이다. 첫 화면 주소에 게임 키가 붙어 오면(`/?track=city`) 랜딩이 그리기 전에 `/play/?track=city`로 넘긴다 — **키를 새로 만들면 `site/params.ts`에도 더한다**(`site/params.test.ts`가 src에서 키를 찾아 빠진 것을 알려 준다).

## 랜딩 사이트 (`site/`)

검색으로 들어오는 첫 화면. 배포에서 `/` = 랜딩(`site/index.html`), `/play/` = 게임(`index.html`, `noindex`). 개발 서버에서 랜딩은 `/site/`. 검색용 파일은 `public/`의 `robots.txt`·`sitemap.xml`·`llms.txt`(AI 검색용 소개, 랜딩과 같은 사실만, 저장소 링크 없이).

- 빌드: `vite.config.ts`의 두 입력(`game`·`site`) + `site/plugin.ts`(`landingSite`)가 끝에 HTML 두 장의 자리를 바꾸고(`dist/index.html` = 랜딩, `dist/play/index.html` = 게임), 랜딩에 차고 카드(`src/data/cars.ts`에서)·빌드 날짜·게임 키 목록·게임 첫 화면 JS·CSS 목록(`#game-assets`, 미리 받기용)을 채운다.
- 랜딩 사진: `scripts/site/images.mjs`가 `docs/screenshots`에서 잘라 `public/site/*.webp`를 만든다(첫 주석에 실행법. `docs/screenshots/landing/`의 원본은 메인 체크아웃에만 있다). 새로 찍을 때는 `docs/plans/2026-12-25-landing-photos/`의 `pose.mjs`(차를 서킷의 정한 자리에 놓고 찍는다)·`shots.json`(지금 쓰는 사진의 값). 조작법 사진은 `docs/plans/2026-12-26-guide-photo/`의 `shoot.mjs`(실제로 레이스를 달리다가 드리프트·부스트를 걸고, 계기판 있는 화면과 없는 화면을 같은 순간에 찍는다). 차 사진은 게임의 차 썸네일을 그대로 쓴다.
- 내 기록은 계정에서 받는다(`site/auth.ts`): 게임의 로그인 기억(`apex-overdrive:account`)이 있을 때만 「내 기록」(`GET /api/records` — 랩만, 닉네임과 서킷마다 레이스 최고 랩·기록 도전 최고)을 한 번 묻는다(없으면 `/api` 요청 0 — 그리기 전 인라인 스크립트가 같은 판정으로 받는 중 꼴을 먼저 단다). 게임 저장에서는 지난번 차(`apex-overdrive:save`의 `last.carId`, `site/returning.ts`)만 읽는다. `localStorage`에 쓰는 것은 로그인 기억뿐이다(「게임 시작」을 누른 순간의 사진 이름은 이 탭의 `sessionStorage`에 — 아래 덮개) — 로그인 창에서 로그인하면 게임과 같은 `AccountState.set`으로 쓰고(마지막 닉네임 포함), 로그아웃(`POST /api/logout` 성공) 때 지운다.
- 「로그인」(머리띠 · 내 기록 카드)은 게임을 띄우지 않고 랜딩의 로그인 창(`<dialog data-login-dialog>` — `site/loginDialog.ts` 창, `site/login.ts` 상태·규칙)을 연다(사용자 결정 2026-12-20 — 포털·게임 런처 사이트처럼). 로그인 · 계정 만들기 두 탭, 말·규칙은 게임 계정 카드와 같다(`src/ui/online/accountModel.ts`의 순수 함수 — 문구를 바꾸면 둘 다 바뀐다). 늘 로그인 탭으로 열고(그래서 로그인이 앞 칸 — 게임 카드는 「계정 만들기 | 로그인」) 마지막 닉네임을 미리 채운다. 성공하면 같은 출처의 로그인 쿠키(`Path=/api`)와 로그인 기억이 남아 「게임 시작」을 누르면 게임도 로그인한 채로 열린다(`e2e/site.spec.ts`가 본다). 스크립트가 없으면 두 단추는 게임의 계정 화면(`/play/?screen=account`)으로 가는 링크다. 휴대폰·터치 전용 기기에는 시작 버튼·내 기록·로그인이 없고 「PC에서 검색해 보세요」 한 줄 안내다.
- 친구 방 초대 안내(`site/invite.ts` + `site/index.html`의 `data-invite-page` 틀): 휴대폰·터치 전용 기기로 `/?room=`이나 `/play/?room=`을 열면 그리기 전에 랜딩을 가리고 코드와 갈 곳만 보인다. 기기 판정은 `site/index.html`·`index.html`·`site/device.ts` 세 곳이 같아야 한다(`site/invite.test.ts`가 지킨다). 초대 링크를 카카오톡에 붙이면 뜨는 카드가 방 코드를 잃지 않게 **두 HTML 모두 `og:url`을 두지 않는다**.
- 버그 제보(`site/info.ts` `mountBugForm`, `#info-bug`, 설계 [`docs/plans/2026-12-25-bug-report-design.md`](docs/plans/2026-12-25-bug-report-design.md)): 입구는 머리띠 메뉴의 끝(PC — 로그인 옆이 아니라 다른 게임 사이트의 「고객지원」 자리)과 바닥 둘이고 게임 안에는 두지 않는다(사용자 결정 2026-12-25). 창의 말은 로그인 창처럼 「-습니다」체다(시험이 지킨다). 접수되면 같은 창에서 폼 자리가 접수 안내로 바뀐다. 첨부하는 브라우저 정보는 `browserLabel` 한 곳 — 보이는 값과 보내는 값이 같다. 받는 곳은 Formspree 무료 폼(`.env.production`)이고 한 달 50건이 넘으면 쌓이기만 하고 메일이 오지 않는다.
- 말투와 마침표(사용자 결정 2026-12-25, `site/tone.test.ts`가 지킨다): 사실·규칙을 알리는 글(자주 묻는 질문의 답 · 알림 · 창)은 「-습니다」체, 가볍게 권하는 짧은 글(조작법 · 빈 자리 · 단추 옆)은 「-해요」체 — 한 묶음 안에서는 섞지 않는다. 마침표는 제목 · 단추 · 한 줄 알림 · 빈 자리를 채우는 짧은 말에는 없고, 설명하는 글과 두 문장이 넘는 글에는 있다. 자주 묻는 질문의 답을 고치면 구조화 데이터(FAQPage) · `README.md` · `public/llms.txt`도 같이 고친다.
- 소식(`site/news.ts`의 `NEWS` 한 곳): 첫 화면은 탭마다 최근 다섯 줄까지, 모두는 「지난 소식 모두 보기」 창에(두 해에 걸치면 해마다 나눈다). 부드러운 스크롤(Lenis, `site/motion.ts`)은 휠을 가로채므로 창(`<dialog>`) 위에서는 `prevent`로 브라우저에 맡긴다 — 빠지면 긴 창이 휠로 내려가지 않는다.
- 「게임 시작」 덮개(`site/launch.ts`, `[data-launch]`): 누르면 떠 있던 히어로 사진·로고가 그 자리에서 화면 가득 펼쳐지고(띠가 거의 안 보이거나 사진이 넘어가는 중이면 서서히) 0.24초 뒤 그 밑에 게임이 선다(아래 「이어받기」). 로딩 화면은 세 장 — 누른 순간의 사진 이름을 `sessionStorage`(`apex-overdrive:boot-photo`)로 넘기고 게임 `index.html`의 인라인 스크립트가 그 사진으로 연다(없으면 첫 장, 사용자 결정 2026-12-25). 첫 화면 사진을 바꾸면 그 이름 목록도 고친다. 끝 모습이 게임 첫 로딩 화면(`#boot-art`·`#boot`)과 같아야 한다 — 사진 후보·맞춤·그늘·로고·막대를 `site/launch.test.ts`가 원본 파일끼리 견주니 게임 쪽을 바꾸면 덮개도 바꾼다. 막대 조각은 벽시계에 맞춰 흘러(`--boot-phase`) 게임이 이어받아도 이어진다. 누르자마자 전체 화면이 되므로 펼치는 중에 화면 크기가 바뀐다 — 사진 상자는 `fitLaunch`가, 다 펼친 뒤에는 CSS가 맞춘다.
- **이어받기 — 「게임 시작」은 페이지를 옮기지 않는다**(`site/handover.ts`, 사용자 요청 2026-12-26 「누르면 바로 전체 화면」, 설계 [`docs/plans/2026-12-26-exit-fullscreen-design.md`](docs/plans/2026-12-26-exit-fullscreen-design.md)): 문서가 바뀌면 브라우저가 전체 화면을 반드시 끄므로, 누른 순간 전체 화면을 켜고 게임 HTML(`/play/`)을 받아 **랜딩 문서를 그 자리에서 게임으로 갈아 끼운다**. 주소는 `pushState`로 `/play/?fullscreen=1`. 어느 단계든 실패하거나 8초 안에 받지 못하면 예전처럼 페이지를 옮긴다.
  - 게임은 `/play/`를 바로 연 것과 똑같이 돈다: 랜딩이 남기는 것은 0이어야 한다(사용자 조건 「성능이 절대로 떨어지면 안 된다」). 창·문서에 거는 리스너는 `site/life.ts`가 저절로 거두고, **랜딩에 관찰자 · 타이머 · 프레임마다 도는 것을 새로 만들면 `onEnd`로 거둔다**. `e2e/site.spec.ts`의 「하나도 남지 않는다」가 `/play/`를 바로 연 것과 문서 · 리스너 · 도는 것을 견준다.
  - 게임 `index.html`의 인라인 스크립트는 이 길에서도 돈다(새 요소로 옮겨 붙인다) — 로딩 사진을 고르고 받는 셋(`data-direct`)만 빼고: 사진은 덮개에 떠 있던 요소를 그대로 물려준다(새로 받거나 풀면 한순간 빈다). `load` · `DOMContentLoaded`는 이미 지나간 뒤라 기다리면 안 된다.
  - 랜딩과 게임이 한 문서의 두 주소라 뒤로 · 앞으로 가기는 주소만 바꾼다(게임을 새로 고친 뒤에도) → 두 쪽 다 제 주소가 아니게 되면 새로 연다(`index.html` 인라인 · `site/main.ts`).
  - 게임의 무거운 시작(주 스레드 1~3초)은 화면이 다 커진 뒤에 한다 — 커지는 중에 멈추면 가장자리가 빈다. 시간 재기는 `scripts/perf/start.mjs`(누른 뒤 타이틀까지), 레이스 프레임 비용은 `scripts/perf/handover.mjs`.
- 디자인은 게임 UI 문법(Pit Wall)을 따른다: 주 행동은 옅은 판 + 왼쪽 빨간 띠, 고른 것은 흰 막대, 포커스·마우스는 흰 판. 꽉 찬 빨강 판·기울임은 쓰지 않는다 — 예외는 「게임 시작」(머리띠 오른쪽 끝 블록·첫 화면 시작 버튼, 왼쪽 변이 기운 빨간 블록)과 기울어 흐르는 게임 화면 사진 띠뿐이다(2026-12-13 5인 검토 결정, `site/site.css` 주석 — 로고처럼 확정 디자인).
- 링크 미리보기(OG) 태그는 랜딩·게임 HTML 두 장에 같은 값으로 있다(`e2e/build.spec.ts`가 둘 다 본다).

## 조작키

주행: ↑ 가속 · ↓ 브레이크·후진 · ← → 조향 · Space 드리프트(코드 이름은 `handbrake`, 안내 문구는 「누르는 동안 드리프트」 — 방향키로 꺾으며 누르는 동안만 미끄러지고, 떼면 0.6초 안에 풀린다. 브레이크 톡 드리프트는 없다. 사용자 결정 2026-12-24) · Shift 부스트(코드 이름은 `nitro`, 게이지는 계기 왼쪽 바깥 호 + 계기 아래 틈의 %) · C 카메라 · R 트랙 복귀(부스트 게이지는 그대로) · Esc 일시정지 · F 전체 화면(메뉴·레이스 어디서나, `src/app/fullscreen.ts`) (`src/input/keyboard.ts`, `KeyboardEvent.code` 기준이라 한글 자판에서도 동작). 한 가지 일에 키 하나(사용자 결정 2026-12-02): 주행에는 WASD·N·P·Q/E·B가 없고, 변속은 언제나 자동이다.

메뉴: ↑↓←→/WASD 포커스 이동 · Enter/Space 선택 · Esc/Backspace 뒤로(온 화면으로) · Tab 다음 칸 · 차고 Q/E 등급 · 메인 C 크레딧 · 메인 맨 끝 「게임 종료」와 타이틀 Esc(두 번 — `AskTwice`) = 랜딩으로(`src/app/leave.ts`, 일시정지에는 두지 않는다 — 「메뉴로」 다음에 메인에서. 이름은 사용자 결정 2026-12-26 — 「나가기」는 친구 방에서 나갈 때만 쓴다) · F 전체 화면(타이틀·메인·일시정지 조작 안내 줄 끝 칸 + 레이스 조작 안내 아래 줄 끝 — 켜져 있으면 「전체 화면 끄기」, 지원 안 하는 브라우저면 숨김). 창이 포커스를 잃으면 레이스는 자동 일시정지(자동 주행 제외). 글을 쓰는 칸(계정 화면의 닉네임·비밀번호)에서는 Esc·Enter·Tab·↑↓만 메뉴가 받는다(글자·Space·⌫·←→·F는 칸의 것, 한글 조합 중이면 모두 칸의 것 — `isFieldKey`). 계정 화면은 Esc로만 닫고, 입력칸 밖의 ⌫는 아무 일도 하지 않는다. 설정의 「계정」 줄: 로그인 전 「로그인」 → 계정 화면, 로그인하면 「로그아웃」(두 번 누르기 — 단추를 떠나면 취소) · 「계정 지우기」 → 계정 화면. 일시정지의 「소리 크기」 줄은 ←→로 네 단계를 바로 바꾼다(Enter는 아무 일도 하지 않고, 조작 안내 줄은 그 줄에서만 「값 바꾸기」 — 그래픽·주행 보조·계정은 메인 「설정」에만, 사용자 결정 2026-12-24). 로그인 문: 로그인 전에 기록 도전·내 기록·L 랭킹을 고르면(어느 길로 오든 — `Menu.open` 한 곳) 계정 화면이 대신 열리고(맨 위 까닭 한 줄) 로그인하면 가려던 화면으로, Esc는 연 화면으로(뒤로는 로그인해야 열리는 화면을 건너뛴다).

레이스 중: H 조작 안내(매 레이스 카운트다운 동안 화면 가운데에 크게 → 출발하면 아래로 내려가 10초 더, H로 켜고 끈 값은 그 페이지 동안 다음 레이스에도 이어진다) · F3 디버그 오버레이. 개발 키(`[` `]` 차 변경 · T 주행 보조 · 1 낮 2 노을 3 밤 · 4 맑음 5 비 6 안개 7 눈 · F4 튜닝 패널)는 **dev 서버에서만, 카운트다운·경주 중에만** 듣는다(메뉴·일시정지·시네마틱·결과에서는 무시, 배포 빌드에는 없음). T로 넘긴 보조 단계는 그 레이스 동안만이고, 다음 레이스는 설정 메뉴 값으로 돌아간다. 레이스 결과 화면은 R 다시 시작 · M 메뉴로, 로그인 전이면 L 로그인도(결과표 아래 한 줄 「로그인하면 다음 레이스부터 기록이 남습니다」. L은 결과 화면 위에 계정 화면을 연다 — 카드가 떠 있는 동안 결과표를 감추고 그 한 줄이 카드 맨 위 까닭 줄이 되며, Esc나 로그인하면 돌아온다. 로그인하면 한 줄도 L도 사라지고 그 판은 기록하지 않는다).

기록 도전: ⌫ 다시 시작(키캡은 맥이면 `delete`, 그 밖에는 `Backspace` — `src/ui/kit/platform.ts`) — 카운트다운·주행·일시정지·결과 화면 어디서나 한 번에(확인 없음, 키 반복 무시). 일시정지에서 뒤로(계속하기)는 Esc만. 반투명한 차가 처음 나오는 판의 안내 카드는 Enter(또는 클릭)로 닫으면 신호등이 시작된다(카드가 떠 있는 동안 ⌫는 무시). 결과 화면은 ⌫ 다시 시작 · M 트랙·차 바꾸기(기록 도전 설정으로) · L 랭킹(어떤 판이든 → 이 판 코스의 랭킹 화면, Esc로 결과 화면에)만 듣는다(Enter·Esc·R 무시). 기록 도전 설정·기록 화면의 기록 도전 줄에서도 L 랭킹(기록 도전 설정은 그 트랙 × 지금 고른 날씨의 노면, 기록 화면은 그 트랙에서 내 기록이 있는 노면 — 지금 날씨의 노면 먼저, 없으면 마름 → 젖음 → 눈, 하나도 없으면 지금 날씨) — 랭킹 화면은 ↑↓ 상대 · Enter 도전 · ←→·Q/E 등급 · Esc·⌫ 뒤로(결과 화면에서 열었어도 ⌫는 다시 시작이 아니라 결과 화면으로 — 메뉴 공통 규칙, 사용자 결정 2026-12-13). Enter는 포커스한 줄 끝 칩 「[Enter] 도전」이 알린다(조작 안내 줄에는 Enter 칸이 없다) → 그 코스의 기록 도전 설정(남의 줄이면 그 사람이 상대, 내 줄이면 상대를 지우고 내 최고 기록과 — 랭킹은 이력에서 빠지고 설정이 그 자리에 선다). 처음 포커스는 내 바로 위 사람(내가 1위면 내 줄, 그 탭에 내 기록이 없으면 1위 — 탭을 바꿔도 같다)이고, 고를 줄이 하나뿐이면 조작 안내 줄에 ↑↓ 칸이 없다. 결과 화면에서 연 랭킹 화면이 떠 있는 동안은 결과 판을 감춘다(계정 카드에서는 둔다).

친구 방: 대기실은 ↑↓←→ · Enter와 T 채팅(적는 동안 Enter 보내기 · Esc 닫기, 휠로 지난 말), Esc 나가기(두 번 — 되묻기). 레이스 중에는 멈추지 않는다: Esc는 포기(두 번 — 첫 번은 묻기만, `src/ui/kit/askTwice.ts`), 창을 가려도 계속 달린다. 방의 결과표는 Enter 지금 돌아가기 · 8초 뒤 저절로 대기실. 레이스에서 대기실로 막 선 0.5초는 Enter를 듣지 않는다(결과표의 Enter가 「출발」·「준비」까지 누르지 않게).

## 구조

```
src/app      App(저장소→Game→Menu) · Game(주행 장면·게임 루프) · Rivals(AI 차) · lineup(상대 드라이버 배정) · menuStage(메뉴 화면별 카메라 구도 — 랭킹은 창 크기에 맞춰 판을 비켜 둔다, 결과 화면 위에서 연 계정·랭킹은 구도 없음)
             settingsLink(설정 → 게임) · pageGuard(자동 일시정지·떠나기 확인) · speedFeel(속도감 세기) · launchParams · fixedStep(120Hz)
             enterFullscreen(전체 화면 켜기 — 랜딩의 「게임 시작」과 같이 쓴다) · fullscreen(F · 켜고 끄기 · 다시 열 때 잇기) · leave(나가면 가는 곳)
             저사양 품질 안내: perfProbe(메뉴 rAF 간격 표본) · framePeriod(화면 주기) · qualityAdvice(판정) · quickStart(다시 열고 바로 출발)
             기록 도전: challengeSession(한 판 묶음 — SoloRun·기록기·목표 재생·저장) · challengeOutcome(결과 종류·문구) · challengeMode(신호등 길이·연출 등 Game 접착 규칙) · challengeRank(결과 판의 온라인 순위 상태)
             계정 기록: accountRecords(계정 번호마다 이 PC 사본 하나 · 계정 지우기 · 저장 공간 freeSpace · 로그인 전 기록 도전(자동 주행 등)은 메모리 사본 memory) · ghostRebuild(조작 기록만 있는 기록을 조각으로 다시 달려 움직임 짓기)
             · rebuildQueue(되살리기 차례 — 조작 기록이 없으면 그 코스 최고부터 받기 · 메뉴 쉬는 프레임 · 출발 붙잡기) · recordsWait(출발 전 「내 기록」 받기 기다림, `RECORDS_WAIT_MS`)
             상대 겨루기: rivalGhost(랭킹에서 고른 남의 줄 받기 → 되살리기 — 상대 기록은 페이지 메모리에만, 계정 사본에 쓰지 않는다)
             room/(친구 방 — 서버가 아니라 PC가 하는 일): roomLink(연결 하나를 쥔다 — App) · roomSession(한 판을 묶는다: 방 시계 `roomClock` · 되감는 레이스 `roomRewind` · 내 조작 보내기 `keySender` · 화면의 몸 `roomBodies` · 달린 거리 `distanceBook` · 순위 `roomOrder` · 내 곁의 차 `roomNear`)
             · raceStart(어느 판에 나갈지 `RaceDoor`) · roomRivals(달리는 친구 차와 AI의 반투명한 몸 — 단단한 몸 ↔ 반투명한 몸 맞바꾸기 `carMix`) · roomFinish(결승·결과표에 넘길 값) · roomScene/roomCars/roomShot/roomSpots(대기실 장면·구도) · startTurn/roomDepart(대기실 카메라 → 신호등)
             · roomAi(방의 AI 뽑기) · roomTune(차 물리값을 대기실에서 미리 맞추기) · roomNetKit(시험용 흉내 낸 인터넷)
src/sim      순수 시뮬레이션 — vehicle(물리·타이어·파워트레인·스탯 보정) · track(곡선·위치 조회·노면) · collision · math(detMath 결정론 수학 `DMath`)
             race(progress 체크포인트·섹터·역주행 · standings · session · slipstream · drift) · ai(racingLine 곡률 최소화 · driver · stepAi AI 차 한 틱 · keyboardDriver 키보드 각본 운전자 — 고정본·기준값·보고 시험과 방의 자동 주행)
             room(친구 방의 레이스: roomWorld 사람과 AI 모두의 한 틱 · copyState 스냅숏 · keys 키 여섯 비트 · keyDrive 자동 주행과 봇)
             race 기록 도전: soloRun(한 대 한 틱) · ghostRecorder(조작 변화·30Hz 움직임) · ghostCodec(바이트) · ghostPlayback(재생·표지 시각) · soloReplay(조작 기록으로 다시 달리기 — `LogPlayer`는 나눠서)
             · inputLogCheck(조작 기록 검사 — 올리기 전 브라우저와 서버 검증이 같이 쓴다) · lapFixture.json(키보드 한 바퀴 조작 고정본)
             step(`SIM_STEP` 120Hz·`MARK_M` 10m 표지) · version(`SIM_VERSION`) · versionGuard(기준 파일 다시 만들기 규칙) · track/catmullRom(자체 곡선)
src/render   core(pipeline·후처리·motionBlur·speedEffect·quality) · env(사진 하늘·PMREM 반사맵) · car(실사 모델 로더 modelCar/carModels + 파라메트릭 차체 · lampSide 뒤 램프 속 빛 표시 · ghostCar 반투명한 차 · ghostTail 미등 덮개 무늬)
             track(도로·지형, seaside(바다 쪽 낮은 방호벽·유리 난간 구간), scenery/: city·cityPlan·venue·propsPlan/streetProps·trees·massing/rooftops/storefront·buildingMaterial·skylineMaterial·farShore)
             water(바다: waves 거스트너 파·seaState·shoreField·oceanGrid·ocean 재질·seawall 안벽/방파석) · fx · weather · camera(chase·cinematic)
src/audio    AudioEngine · engineSynth(코드 합성 엔진음) · passBy(스치는 휙 소리) · driftVoice(타이어 비명)
src/ui       kit(디자인 토큰 tokens.css · 부품 kit.css/parts.ts · 방향키 포커스 focus.ts · 조작 안내 줄 · askTwice 두 번 누르기 · platform 맥 키캡) · hud(타이밍 타워·속도계·미니맵·드리프트 계기·배너·결과표·시네마틱 자막
             · 기록 도전 ChallengeIntro 안내 카드 · ChallengeResult 결과 판 · GhostTag 이름표) · copy.ts(여러 화면이 같이 쓰는 문구) · online(시안에서 확정한 계정 카드·계정 줄·순위 판·순위 줄·메달 + 뷰모델(로그인 문 까닭 줄 `LOGIN_REASON` 등) — 메뉴 화면·결과 판이 같이 쓴다)
             menu(Menu.ts 화면 전환·이력·로그인 문 `loginGate` · model.ts 뷰모델 · screens/ 화면별 모듈: 타이틀·메인·차고·레이스 설정(기록 도전 설정 겸, challengeModel)·기록·설정·크레딧·일시정지·결과·계정(로그인·계정 만들기·계정 지우기 — `ctx.openAccount`)·랭킹(코스 하나 — `ctx.openLeaderboard`, leaderboardModel) · 친구 방(friends 들어가기 · room 대기실 · roomSetup — 둘 중 무엇을 열지는 `roomPlace.ts`))
src/save     store(메인 저장 `apex-overdrive:save`, 저장 버전 4 — 설정·마지막 고른 것·본 안내만, 손상 시 `:backup-<시각>`으로 옮기고 기본값 · 한도면 비우며 다시 쓰기 setItemFreeing · 다른 탭 듣기 listenOtherTabs)
             · accountKeys(계정별 사본 키 — 짓고 읽는 곳은 여기뿐) · deferredWriter(주행 중 저장소 쓰기 미루기) · ghostStore(계정 하나의 기록 도전 사본: 칸 `트랙:노면`마다 최고 기록 하나 + 차별 최고의 조작 기록·올림 상태,
               서버 줄(랩만) 합치기 applyServer · 코스 최고의 조작 기록 채우기 applyCourseBest · 움직임 없는 기록 되살리기 restoreBest, 여러 탭 합치기, 저장 꼴 3) · raceStore(레이스 사본: 서버 트랙별 줄 + 못 보낸 판 대기열) · raceCopy(그 꼴·순수 합치기, 저장 꼴 2)
             · 시험 도구 storageTestKit(메모리 저장소 MemStorage · storage 이벤트 FakeWindow) · ghostTestKit
src/data     차 12종 스펙 · 트랙 · 시간대·날씨 · 기록 도전 노면 칸(challenge) · 가상 드라이버 명단(drivers) · 차 썸네일 경로(carThumbs) · 에셋 출처 읽기(credits) · 에셋 메타 JSON(스크립트가 생성)
             · 차고 핸들링 스탯(handling — 게임 속 선회 한계를 실차 수준 g로 환산, `handlingMeta.json`은 slow 시험이 생성)
src/online/room  친구 방의 규칙과 연결(방 서버·개발 서버·브라우저가 같이 쓴다 — DOM·Node·Cloudflare에 기대지 않는다): step(순수 상태 기계 `step(room, event, now)`) · race(판의 규칙) · state · protocol(전송 규칙·`CLOSE` 코드·`ROOM_PROTOCOL`)
             · roomHost(소켓·저장소와 규칙 사이) · client(브라우저 연결 — 다시 잇기) · serverTime(방 시각) · sheet(조작 장부 `SheetBook`) · sheetCodec(그 바이트) · ticket(입장권 서명) · invite(코드·링크 읽기) · version(`ROOM_RULES`)
src/online   온라인 브라우저 쪽 — api(클라이언트 — 던지지 않고 ApiResult) · account(로그인 기억 `{nickname, id}` · 다른 탭 따라가기 · 답의 계정으로 바로잡기 setIf)
             · recordSync(「내 기록」 받기 → 못 보낸 레이스 판 보내기 → 기록 도전 올리기) · uploader(기록 도전 올리기 — 결승 직후·로그인 뒤)
             서버·랜딩과 같이 쓰는 것: types(서버 답·요청 꼴) · submission(올리기 한 건) · raceResult(레이스 판 검사 checkRaceResult) · nickname·bannedWords(닉네임 규칙·욕설) · password(길이)
             · 랜딩만 더: account(asAccount) · json(답·기억 읽기 도우미)
server/      서버 전용(`src`·`lab`은 `server/`·`api/`를 가져오지 않는다 — boundary.test. 거꾸로 서버는 `src/sim`·`src/online`·`src/data`·`src/core`를 쓴다)
             — db(접점 `query` · 배포 Neon · 개발·시험 PGlite · schema.ts 표 여섯: players·sessions·records·race_results·limits·rooms · applySchema·url) · auth(scrypt · 로그인 열쇠 쿠키 `aog_session` · 가입 브라우저 쿠키 `aog_device`)
             · accounts(가입·로그인·지우기·닉네임 확인) · records(기록 도전 올리기·순위·상대 기록 읽기) · myRecords(내 기록 — 랩만, 질의 2번 · 코스 최고 + 조작 기록 · 레이스 판 쌓기) · verify(칸 → soloStart → replayLog)
             · rooms(친구 방 코드·입장권) · devRoom(개발·미리보기 서버의 방 서버) · roomBots(화면 없는 참가자)
             · limits(횟수 제한) · origin(공개 출처) · outcome(결과 꼴) · http(경로 처리기 handlers · env 환경 변수) · devApi·devEntry(개발·미리보기 서버의 `/api` 플러그인) · testKit(서버 시험 도구 — 시험 DB·몸통)
worker/      친구 방 서버(Cloudflare Workers + Durable Objects) — src/index(앞단: 거르기) · room(방 객체 — `RoomHost`를 끼우는 얇은 어댑터) · budget(하루 예산) · front/(바깥 문 Pages). 규칙은 `../src/online/room`을 그대로 가져온다
api/         Vercel 함수 9개 — signup·login·logout(POST) · me(DELETE 계정 지우기) · nickname(GET 닉네임 확인) · records(GET 내 기록 — 랩만, `?track=&surface=`면 그 코스의 내 최고 + 조작 기록 · POST 기록 도전 올리기)
             · race(POST 레이스 판) · board(GET 랭킹 · `?track=&surface=&class=&rival=<닉네임>`이면 그 줄의 조작 기록 — 상대 받기, 새 함수 없이) · room(친구 방 — GET 방 찾기 · POST 만들기·들어가기 → 입장권) — 모두 `handle(경로)`만 부른다
```

- `src/sim`은 렌더링과 분리된 순수 TS(120Hz 고정 스텝 + 렌더 보간, 시드 RNG로 결정론). 렌더러·오디오는 시뮬레이션 상태를 **읽기만** 한다. 날씨 그립 배수만 시뮬레이션으로 넘긴다.
- AI 차는 플레이어와 같은 `Vehicle` 물리를 쓰고 입력(조향·가속·제동·니트로)만 만든다.
- 기록 도전(`Game`의 `challenge` 종류, 설계 [`docs/plans/2026-12-05-time-trial-design.md`](docs/plans/2026-12-05-time-trial-design.md) — 화면 문구·키는 2절이 기준): AI 없이 정지 출발 한 바퀴를 내 최고 기록의 반투명한 차와 겨룬다. 칸은 트랙 × 노면(마름·젖음·눈). 기록은 움직임(반투명한 차 재생)과 조작(온라인 기록판 1-b의 서버 검증용)을 함께 남긴다. 다시 시작은 장면을 다시 짓지 않는다. 화면에는 '타임 트라이얼'·'고스트'를 쓰지 않는다(코드 이름만 `challenge`·`ghost`).
- 온라인 기록판(1-b, 설계 [`docs/plans/2026-12-12-online-leaderboard-design.md`](docs/plans/2026-12-12-online-leaderboard-design.md) — 맨 위 메모가 바뀐 점): 닉네임 + 비밀번호로 로그인한 채로 기록 도전에서 (지금 물리 버전에서) 그 차의 내 최고를 내면 결승 순간 자동으로 올린다. 서버는 브라우저가 보낸 랩을 믿지 않고 같은 `SIM_VERSION`의 조작 기록만 `soloStart` → `replayLog`로 다시 달려 그 랩으로 코스(트랙 × 노면)마다 순위를 낸다(등급 탭). 주행 보조 단계로는 나누지 않고 화면에도 보이지 않는다(서버 기록에만 — 사용자 결정 2026-12-13). 올림 상태는 계정 사본마다 둔다(계정 단위).
- 계정 기록(설계 [`docs/plans/2026-12-14-account-records-design.md`](docs/plans/2026-12-14-account-records-design.md), 계획 [`docs/plans/2026-12-14-account-records.md`](docs/plans/2026-12-14-account-records.md) 맨 위 「현재 상태」가 바뀐 점): 로그인해야 기록이 남는다. 손님은 레이스만 하고(최고 랩·통산을 남기지 않는다 — 결과표 아래 한 줄 + L 로그인), 기록 도전·기록·랭킹은 로그인 문을 지난다. 원본은 서버(기록 도전 = `records`, 레이스 = 판마다 한 줄 `race_results` — 트랙별 최고·통산은 판에서 세고, 레이스 기록은 랭킹에 쓰지 않는다), PC에는 계정별 사본(바로 뜨기 · 끊겨도 나중에 보내기). 동기화(`RecordSync`)는 늘 받기 → 보내기 → 올리기 순이고, 시작(메뉴면 첫 화면 공개 뒤, 바로 달리면 첫 프레임 뒤) · 계정이 바뀔 때(로그인·다른 탭) · 레이스 결승 때 돈다. 「내 기록」은 랩만 싣는다 — 다른 PC에서 받은 기록 도전 칸 최고는 그 칸의 반투명한 차가 이 PC에서 처음 필요할 때 그 코스 최고(조작 기록)를 받아 브라우저가 다시 달려 되살린다(색은 차의 기본 색, 받은 조작 기록은 사본에 남아 PC마다 칸마다 한 번). 로그아웃하면 그 계정 사본은 저장소에 남지만 화면에는 나오지 않는다. 설정·마지막 고른 것·본 안내는 PC마다(동기화하지 않음). 메인 화면에는 로그인한 닉네임이 작게 보인다(PC방에서 누구 계정인지 — 사용자 결정 2026-12-19).
- 상대 겨루기(1-c, 설계 [`docs/plans/2026-12-21-rival-ghost-design.md`](docs/plans/2026-12-21-rival-ghost-design.md), 계획 [`docs/plans/2026-12-21-rival-ghost.md`](docs/plans/2026-12-21-rival-ghost.md) 맨 위 「현재 상태」가 바뀐 점): 랭킹에 보이는 남의 줄(탭마다 상위 10명 + 내 바로 위)을 골라 기록 도전에서 그 사람의 반투명한 차(그 사람의 차 모양 · 기본 색 · 닉네임 이름표) 한 대와 겨룬다. 내 최고 기록의 차는 띄우지 않고, 결과 판도 상대와 견준다(`rivalOutcomeView`). 서버는 그 줄의 조작 기록만 주고(`GET /api/board?…&rival=<닉네임>` — 로그인 필수, 받을 수 있는 줄 = 랭킹 답에 싣는 줄 `SHOWN`) 브라우저가 다시 달려 움직임을 짓는다(`RivalGhost` — `Game`에 살고 받기 함수 `FetchRival`은 App이 넣는다. 메뉴 쉬는 프레임 3.5ms · 출발 붙잡기 8ms, 「내 기록」 받기와 합쳐 길어야 8초). 상대 기록은 페이지 메모리에만 둔다(계정 사본에 쓰지 않는다 — 같은 상대·같은 랩이면 다시 묻지도 달리지도 않는다. 되살린 기록은 최근에 쓴 4개만 두고 버린 것을 다시 고르면 다시 받는다, 되살릴 수 없음 표시는 모두 둔다). 상대는 이번 도전 안에서 남고(⌫ · 결과 M · 차 바꾸기 · 랭킹 ↔ 설정), 설정에서 트랙이나 노면을 바꿀 때 · 기록 도전 밖 화면(타이틀·메인·기록 화면 — `Menu.open` 한 곳)에 닿을 때 · 계정이 바뀔 때 지운다.
- 친구 방(2-a 통과 → 2-b 충돌, 설계 [`docs/plans/2026-12-22-friend-rooms-design.md`](docs/plans/2026-12-22-friend-rooms-design.md), 계획 [`docs/plans/2026-12-22-friend-rooms.md`](docs/plans/2026-12-22-friend-rooms.md) 맨 위 「현재 상태」가 바뀐 점): 로그인한 아는 친구 2~8명이 초대 링크나 여섯 자리 코드로 모여 달린다. 랭킹·계정 기록에는 넣지 않는다.
  - **모든 PC가 같은 레이스를 돈다**(2-b, 설계 [`docs/plans/2026-12-23-car-contact-design.md`](docs/plans/2026-12-23-car-contact-design.md), 계획 [`docs/plans/2026-12-23-car-contact.md`](docs/plans/2026-12-23-car-contact.md) 맨 위 「현재 상태」가 바뀐 점): 사람마다 누른 키만 방에 보내고, 방 서버는 그것을 조작 장부(`SheetBook`)에 이어 모두에게 돌려준다. PC마다 장부로 사람과 AI의 차를 모두 달리게 하고(`RoomWorld` — 조작이 같으면 비트까지 같다), 늦게 온 키는 그때의 스냅숏으로 되감아 다시 돈다(`RoomRewind`). 방 서버는 물리를 모른다(잇기 · 너무 늦은 조작 가리기 · 앉은 사람 · 준비 · 출발 시각 · 결승 기록만). 모두의 시각은 방 시계 하나(`RoomClock` — 출발 신호가 틱 0). 두 PC의 결과가 다르면 콘솔에 「레이스가 어긋났다」 — 허용값을 늘리지 말고 원인을 찾는다.
  - **단단한 차는 부딪히고 반투명한 차는 지나간다**: 방장이 레이스 설정에서 「친구 차 — 부딪힘 | 통과」를 고른다(`RoomConfig.bump`, 처음 값 부딪힘). 부딪히는 방에서도 소식이 늦은 차 · R 복귀 뒤 3초 · 역주행이나 오래 선 차 · 끝난 차는 잠시 지나간다(그동안 반투명하다). AI 차는 어느 방에서나 부딪힌다. 순위는 사람끼리만 매기고 AI는 결과표에서 순위 칸을 비운다.
  - 게임을 배포한 뒤의 옛 탭: 전송 규칙(`ROOM_PROTOCOL`)이 다르면 방에 못 들어오고 새로 고침 안내를 받는다. 물리(`SIM_VERSION`)나 방 규칙(`ROOM_RULES`)만 다르면 들어오되 자리에 「새로 고침 필요」로 보이고 출발이 막힌다. 랩 세는 법·출발 자리·판의 시각·부딪히는 규칙과 모양(`src/data/carOutlineMeta.json`)·AI의 운전(운전자·상대 실력 `rivalPace`·주행선 `RIVAL_LINE`)을 바꾸거나 방에서 고를 수 있는 트랙을 더하면(옛 탭은 그 트랙을 모른다) `ROOM_RULES`(`src/sim/room/roomWorld.engines.test.ts`가 지킨다 — 버전을 그대로 두면 기준 `roomWorld.golden.json`을 다시 만들기도 거절한다), 메시지 꼴을 바꾸면 `ROOM_PROTOCOL`(이날은 방 서버와 게임을 잇달아 올린다), 저장되는 방의 꼴을 바꾸면 `RoomCore`의 `v`를 올린다.
  - 한도: 방은 30분 쉬면 · 만든 지 6시간이면 닫히고, 하루 무료 몫의 70%에서 새 방, 85%에서 새 레이스, 95%에서 입장을 막는다(한국 시각 오전 9시에 풀린다). 화면에는 서버·사용량 같은 말을 쓰지 않는다.
- 트랙: `TrackDef.scenery`(`zoning`·`overpass?`·`seaside?`)가 있으면 도시 배경 생성기를 쓴다(도심·해안 공용, 바다는 "각 x열에서 가장 남쪽 도로 가장자리보다 남쪽"). 실행 중 트랙 바꾸기는 `Game.setTrack` → `loadTrack`(옛 장면·반사 프로브·가로등 불빛·수면 반사 수신자를 버리고 새로 짓는다, 약 0.3초 + 첫 프레임 0.6~0.9초 → 메뉴에서는 가림막 아래서). `TrackDef.introAerial`이 있으면 출발 전 시네마틱 맨 앞에 항공 컷. 메뉴 배경 구도를 트랙마다 달리하려면 `menuStage.ts`의 `TRACK_SHOTS`(없는 화면은 공통 구도, `alone`이면 상대 차를 세우지 않는다).
- 알프스 배경(`src/render/track/scenery/alpine/` — `mountains` 먼 산 · `ground` 가까운 땅과 길옆 · `rail` 가드레일 · `atlas*` 워커에서 텍스처를 BC1·BC5로 압축): 산 그림자와 하늘빛은 시간대마다 미리 구운 것을 읽는다(차·가드레일 그림자만 실시간, 가까운 땅에). 받아 두지 않은 빛으로 바뀌면(가림막 아래) 뒤늦게 끼우고 `onChange`로 환경맵·반사 프로브를 다시 굽는다(`Game.ts`). 해 자리·공기층은 `TrackDef`가 코스마다 따로 갖는다(`src/data/tracks/alpine.ts`).
- 늦게 받는 배경(알프스): 열 가지 자료를 저마다 받고(끊기면 한 번 다시), 다 오거나 17초(`PATIENCE_MS`)가 지나면 온 것으로 세우고 나머지는 오는 대로 붙인다. 땅이 없으면 `spareLand.ts`의 땅으로 달린다. 화면은 `scenery.ready`·`loaded`를 보고 연다(`Game.watchScene`, 상한 `SCENE_WAIT_MS` 20초 — `PATIENCE_MS`보다 길어야 한다): 첫 화면은 `FirstReveal`의 `scene`, 서킷 바꾸기·출발은 가림막, 주소로 바로 달리기는 첫 프레임. 장면을 버리면 받던 것을 끊는다(`AbortController`) — 새 자료를 더하면 `signal`을 넘긴다.
- **한 번 고른 것은 한 프레임에 한 번만 바뀐다**(`docs/STATUS.md` 3-31절): 시간대·날씨 미리보기는 `ReadyPreview`(`src/app/readyPreview.ts`)가 쓸 것을 먼저 받고(`Environment.prepare` 하늘 사진 · `TrackScene.prepare` 산의 빛 — 끼우지는 않는다, 상한 10초) 다 온 뒤 `setConditions`를 부른다. 조건마다 따로 받는 자료를 새로 만들면 `prepare`에 넣는다 — 안 넣으면 유니폼(눈·안개)이 먼저 바뀌고 그 자료는 뒤늦게 바뀐다. 서킷 배경에 늦게 붙는 것(그림·모델)은 붙이는 데까지의 약속을 `sceneLoad`(`src/render/core/pendingLoads.ts`)에 넘긴다: `TrackScene.loaded`가 이것과 하늘까지 세고, 첫 화면·서킷 바꾸기·출발은 그 뒤에 열린다. 출발은 설 차들의 실사 모델도 기다린다(`Game.gatherCast`). 보이는 화면에서 바뀐 프레임은 `Game.drawScene`이 두 번 그린다(차·젖은 길의 반사는 앞 프레임을 읽는다. 덮여 있으면 한 번 — 느린 PC의 첫 프레임). 확인은 `scripts/perf/flicker.mjs`.
- 차 화면: 파라메트릭 차체를 먼저 띄우고 실사 GLB가 도착하면 바꿔 끼운다. 메뉴(차고) 미리보기에서는 지금 차를 보여 주다가 새 실사 모델이 준비되면 바꾼다. AI 차는 가벼운 버전(`lite`)을 쓰고, 메뉴 배경에서는 모두 실사로 바뀔 때까지 세우지 않는다.
- 첫 그림: `index.html`의 인라인 로딩 화면(`#boot` — 랜딩 첫 장 사진 `#boot-art`(랜딩과 같은 srcset이라 랜딩에서 오면 캐시) + 타이틀 그늘 + 타이틀 자리 로고 + 흐르는 막대, `src/ui/bootScreen.ts`)이 JS보다 먼저 선다. 타이틀이 로고를 같은 자리에서 넘겨받고, 사진은 장면 가림막 위에서 장면이 밝아지기 시작할 때 빠진다(걷는 때는 `App.ts` `bootEnd`, 설계 `docs/plans/2026-12-20-boot-loading-screen.md`). 새 문서는 사진을 캐시에 두고도 첫 한두 프레임에 못 그려(랜딩 덮개에서 오면 어두운 화면이 끼었다) 페이지 바탕과 `#boot-art` 바탕에 문서 안의 흐린 작은 사진(`--boot-lqip`)을 깐다 — 로딩 사진(세 장)을 바꾸면 `node scripts/site/boot-lqip.mjs`(`src/ui/bootLqip.test.ts`가 닮았는지 본다).
- 첫 화면(메뉴로 시작할 때): 플레이어 차 실사 모델·하늘 사진이 자리 잡을 때까지 장면을 페이지 배경색 판으로 가리고(로고는 위에 먼저 선다) 카메라가 다가오며 밝힌다(`src/app/firstReveal.ts`·`src/ui/sceneVeil.ts`·`MenuStage.arrive`, 최대 20초 기다림). 상대 차 원본은 플레이어 차를 받은 뒤에 받는다(`LoadGate`). 처음 온 사람의 기본 차는 람보르기니 SVJ(`defaultSave`), 그 뒤로는 마지막으로 고른 차다.
- UI 디자인 규칙("Pit Wall": 글꼴 세 벌 Wanted Sans·Zalando Sans SemiExpanded·Barlow Semi Condensed, 흰 포커스 판, 가림막·세그먼트·숫자 단위·언어 규칙)은 [`docs/plans/2026-11-12-ui-redesign-design.md`](docs/plans/2026-11-12-ui-redesign-design.md) 3절·8절. 새 화면·부품은 `src/ui/kit`의 토큰과 부품만 쓴다(기울임·skew·평행사변형 금지 — 로고 그림만 예외, 확정 디자인). 트랙 간판·노면 글자(캔버스 텍스처)는 Saira를 쓴다.

## 규칙

- **TDD**: 물리·트랙·레이스·AI·저장·UI 로직·지오메트리·배치 규칙·오디오 DSP는 테스트 먼저. 픽셀 결과는 스크린샷으로 직접 확인(자동 합격 기준 아님).
- **UI/UX 검토**: 화면·HUD·메뉴·문구를 바꾸면 코드 리뷰와 별도로 UI/UX 전문 서브에이전트에게 실제 스크린샷과 설계 문서로 검토를 받는다. 지적은 비판적으로 따져 타당한 것만 반영하고(무조건 수용 금지), 버린 지적은 이유를 남긴다. 취향이 갈리는 것만 사용자에게 묻는다. 복잡한 화면은 피로하다 — 설명 줄·라벨·판을 더하기보다 덜어 내서 직관적으로 만들고, 검토자에게도 뺄 것을 찾게 한다. 화면 문구는 이해하기 쉬운 한국어로 매끄럽게 윤문한다(번역투·어색한 주어·명사 나열 금지)(사용자 결정 2026-12-05).
- **버전 고정**: three `0.186.1`, postprocessing `6.39.5` 등 `package.json`의 정확한 버전. three r187은 반사맵 구조가 바뀌므로 올리지 않는다.
- **셰이더 재컴파일 방지**: 광원 수·후처리 효과 목록은 만들 때 고정하고 세기만 바꾼다(끄는 대신 0). 가로등 불빛은 대부분 도로 셰이더에서 계산하고, 밤에 차 주변 몇 개만 고정 개수의 실제 점광원으로 켠다(`src/render/track/lampLights.ts`).
- **tsconfig `erasableSyntaxOnly`**: enum·생성자 매개변수 속성(`constructor(private x)`) 금지 → const 객체·유니온, 필드 직접 선언.
- **커밋**: 한국어 `type: 요약`(명사형 종결·마침표 없음·35자 이내), 본문은 필요할 때만. `git add`는 파일 경로를 하나씩.
- **CI**: PR은 GitHub Actions 검사가 모두 초록일 때만 합친다(`gh pr checks <번호> --watch`). 랜딩(`site/`)이나 화면 구성을 바꾸면 그 E2E 기대값도 같은 PR에서 고친다(낡은 기대값이 쌓여 랜딩 E2E가 여러 개 깨진 채 합쳐진 적이 있다 — 2026-12-13).
- **결정론 수학**: `src/sim`(과 거기서 값으로 가져오는 파일 전부)에서는 `Math.sin`·`cos`·`tan`·`atan`·`atan2`·`pow`·`exp`·`log`·`hypot` 같은 초월 함수·`**`·`Math.random`과 three 같은 패키지를 쓰지 않고 `DMath`(`src/sim/math/detMath.ts`)·자체 Catmull-Rom(`src/sim/track/catmullRom.ts`)을 쓴다. 엔진·OS·Node 빌드마다 마지막 자리가 달라(맥 Node와 리눅스 Node도 다르다) 기준값 시험과 온라인 기록판 검증(서버가 조작 기록을 다시 달려 브라우저와 비트까지 같은 랩을 내야 한다)이 갈린다. 사칙연산·`Math.sqrt`·`fround`·반올림류는 그대로 된다. 구문 트리 지킴 시험 `src/sim/math/detGuard.test.ts`가 막고(예외 목록 없음, `Math` 별칭도 실패), `npm run test:engines`가 엔진마다 같은지 본다.
- **웹 배포는 사용자 승인 후**에만. 푸시·배포를 임의로 하지 않는다.
- **비밀값**: Sketchfab 토큰은 `.env.local`(`SKETCHFAB_TOKEN`, gitignore)에 있다. 값을 읽어 출력하거나 문서·커밋에 쓰지 않는다.
- **라이선스**: 차 모델 10종이 비상업(NC) 라이선스라 판매 불가, 파생물도 같은 조건. 새 에셋은 반드시 `credits.json`에 출처를 남긴다 — 게임 안 크레딧 화면(메인에서 C)이 이 파일을 그대로 읽어 보여 준다(출처 표기 의무).

## 에셋 파이프라인

- 스크립트: `scripts/assets/*.mjs` — 각 파일 첫 줄 주석에 하는 일과 실행법이 있다(`node scripts/assets/<이름>.mjs`). 공용 도구는 `lib.mjs`(`download`·`addCredit`·`localEnv`).
- 원본 캐시 `.assets-cache/`(gitignore) → 게임용 결과 `public/assets/**`(커밋) + 메타 `src/data/*Meta.json`. 출처 목록 `public/assets/credits.json`.
- 출처: Poly Haven API(HDRI 하늘·텍스처·모델, CC0) · ambientCG(CC0) · Sketchfab API(차 12종).
- 차: `cars.mjs`(Sketchfab에서 받아 구조 요약) → `optimize-car.mjs`(삼각형·텍스처 축소, meshopt 압축, deflate로 담기) → `public/assets/cars/<id>.glb.z` + `src/data/carPacks.json`(담기 전의 크기와 지문 — 풀면 바이트까지 같은지 시험이 본다). 담는 까닭은 배포 용량이다(12종 44 → 24MB, 잃는 것 없음). 게임은 `src/render/core/packed.ts`로 받아 푼다. 재질 이름 규칙·바퀴 찾기는 `src/render/car/carModels.ts`.
- 차 썸네일: `car-thumbs.mjs`가 게임과 같은 로더로 12종 옆모습(960×320, 투명 배경, 같은 축척·접지선)을 굽는다 → `public/assets/cars/thumbs/<id>.webp` + `src/data/carThumbsMeta.json`. 차 모델·재질 규칙을 바꾸면 다시 굽는다. 확인은 `/lab/thumbs.html`.
- 가로수: `trees.mjs`가 헤드리스 크로미움에서 임포스터(시점별 색·노멀 아틀라스)를 굽는다(`treeBake.browser.js`).
- 관중: `crowd.mjs`가 Sketchfab 인물 스캔 8종(CC BY)을 자세 6가지 × 5방향 임포스터로 굽는다(`crowdBake.browser.js`, 토큰 필요). 확인은 `/lab/crowd.html`.
- 링크 미리보기(OG): `public/og-coast-sunset.jpg`(1200×630, 로고까지 합친 파일). 로고 없는 원본은 `docs/screenshots/og-coast-sunset.jpg`, 다시 만드는 도구는 `docs/plans/2026-12-25-og-refresh/`의 `pose.mjs`(게임에서 장면 찍기) → `compose.mjs`(로고 얹기). 태그는 `index.html`·`site/index.html` 두 장이 같은 값이다(이미지는 공개 주소의 절대 경로). 카카오톡 카드는 2:1이라 위아래 15px이 잘린다 — 로고와 차는 그 안쪽에. 이미지를 바꾸면 파일 이름도 바꾼다(카카오톡 캐시). `e2e/build.spec.ts`가 태그·크기·아이콘 링크를 지킨다.
- 로고: 원본은 `public/assets/brand/logo.svg`(확정 디자인, 어두운 바탕용 — 글자는 Saira(OFL) 윤곽, 자체 제작물이라 `credits.json` 항목 없음). 타이틀·메인은 `<img>`, 트랙 자사 간판은 캔버스에 그림으로 그린다(`src/core/brand/logo.ts`·`logoImage.ts`, 그림이 오면 간판 아틀라스를 다시 그린다 `whenSignsReady`). 파비콘·`logo-1600.png`도 완성본 파일. `brand.mjs`는 원본이 `logo.ts`의 크기·이름과 맞는지 보고 밝은 바탕용 `logo-plate.svg`(먹색 판 위)만 만든다.
- 차끼리 부딪히는 모양: `car-outlines.mjs`가 게임과 같은 로더로 12종을 불러 높이 0.2~0.7m에서 위에서 본 볼록한 윤곽을 잰다(`src/render/car/bodyOutline.ts`) → `src/data/carOutlineMeta.json`. 차 모델이나 크기를 바꾸면 다시 잰다(`bodyOutline.browser.test.ts`가 낡은 값을 알려 준다).
- 방파석: `rocks.mjs`가 Poly Haven 바위 2종(CC0)을 가장 긴 변 1m·삼각형 520개 GLB + 텍스처(`public/assets/props/rock_*`)로 줄인다(`src/data/rockMeta.json`, 크레딧 자동).
- 알프스 땅·산: `alps.mjs <단계…>`(차례는 파일의 `STAGES`, 단계 설명은 `scripts/assets/alps/*.mjs` 첫 주석)가 swisstopo 지형·항공사진에서 메시·색·시간대별 빛을 구워 `public/assets/alps/` + `src/data/alpsMeta.json`을 쓴다. 계산은 `src/render/track/scenery/alpine/bake/*.ts`(단위 시험 — Node가 바로 돌리므로 서로 `.ts`를 붙여 import). 원본·중간 결과는 `.assets-cache/alps/`에만(커밋 금지). 출처 표기 「© swisstopo」는 CC가 아니라 자체 조건이다(`credits.json`). **코스 모양이나 해 자리, 출발 전 영상의 카메라 길(`introAerial` — 그 높이에서만 보이는 땅은 `view-air`가 따로 찾는다)을 바꾸면 다시 굽는다** — `src/data/alpsMeta.test.ts`가 깨지며 돌릴 단계를 알려 준다. 해 자리만 바꿨으면 `lit far-paint near-paint write`(약 1분 30초). 받는 양은 조건마다 12MB 이하(`alpsMeta.test.ts`)다: 메시는 `meshCodec.ts`가 손실 없이 줄이고(열별 차이 + deflate), 산 그림은 메시가 읽는 칸만 남긴다(`bake/used.ts`) → 산 메시를 바꾸면 `write-meshes`가 아니라 `write`로 그림도 다시 쓴다.
- 바다 수면: `ocean.mjs`가 이음매 없는 수면 법선맵(바다 스펙트럼 FFT, 1024², OpenGL 방식·바람 = +u)과 물거품 무늬(셀룰러 잡음, 512² 회색조)를 굽는다 → `public/assets/water/`. 계산은 `src/render/water/oceanBake.ts`(단위 시험). 자체 제작물이라 `credits.json` 항목 없음.
- `dev-model.mjs`의 모델은 라이선스 확인 불가 → `public/dev-assets/`(gitignore)에만, 배포 금지. 빌드가 끝나면 `vite.config.ts`의 `drop-dev-assets`가 결과물(`dist/dev-assets`)에서 지우고, `e2e/build.spec.ts`가 지킨다.

## 저장소

깃헙 <https://github.com/BaekKyunShin/all-out-gt> (공개, 원격 `origin`. 2026-12-12 `apex-overdrive`에서 이름 변경 — 옛 주소는 깃헙이 넘겨 준다). 코드·직접 만든 콘텐츠는 CC BY-NC-SA 4.0(`LICENSE`), 외부 에셋은 각자의 라이선스(`credits.json`). **푸시도 사용자 승인 후.** README 사진은 `docs/readme/`(맨 위 배너는 `docs/screenshots/sunset-coast-lambo-rear-34.jpg` + 로고, 갤러리는 `docs/screenshots`의 장면). `docs/images/`는 예전 README·랜딩 사진으로, 2026-12-25부터 쓰는 곳이 없다(다시 찍기는 `scripts/docs/readme-shots.mjs`).

## 배포

공개 주소 <https://alloutgt.com> (Vercel, 사용자 개인 계정의 프로젝트 `all-out-gt`. 도메인도 Vercel에서 샀고 `www`는 프로젝트의 Domains 설정이 `www` 없는 주소로 넘긴다). 옛 주소 `all-out-gt.vercel.app`·`apex-overdrive-five.vercel.app`은 `vercel.json`의 리디렉트로 경로·쿼리 그대로 새 주소로 영구 이동한다 — 검색 평가와 퍼진 링크를 넘겨주니 지우지 않는다. 새로 여는 페이지만 옮기고(`missing`의 `sec-fetch-mode`) 열려 있던 옛 탭의 파일·`/api/` 요청은 옛 주소가 마저 받는다 — 다른 출처로 넘어간 요청은 브라우저가 막는다. 브라우저 저장은 주소별이라 넘어가지 않는다. 옮긴 차례는 [`docs/plans/2026-12-26-custom-domain.md`](docs/plans/2026-12-26-custom-domain.md). 주소가 적힌 자리는 `site/address.test.ts`가 지킨다. **다시 배포할 때도 사용자 승인을 먼저 받는다.** git과 연결하지 않아 자동 배포는 없다. 메인 체크아웃에서:

```
vercel pull --yes --environment=production   # 프로젝트 설정을 .vercel/project.json으로 받는다
npm run build:vercel                         # vercel build(npm run build → .vercel/output) + API 함수 묶기(scripts/build/functions.mjs)
vercel deploy --prebuilt --prod --yes        # 만든 결과물만 올린다
rm .vercel/.env.production.local             # pull이 남긴 운영 비밀값(평문)을 지운다
```

- `vercel pull`은 운영 환경 변수(`DATABASE_URL`·`LIMIT_SALT` 등)를 `.vercel/.env.production.local`에 평문으로 남긴다(빌드가 읽는다) → 배포가 끝나면 그 파일을 지운다.
- `vercel build`만 따로 돌려 올리지 않는다: Vercel Node 빌더는 `api/*.ts`를 묶지 않아(확장자 없는 import) 그대로 올리면 API 함수가 `ERR_MODULE_NOT_FOUND`로 뜨지 않는다 → `functions.mjs`가 함수마다 한 파일로 묶고, 불러 확인한 뒤에야 바꿔 끼운다(실패하면 0이 아닌 코드 — 올리지 않는다).
- 배포는 메인 체크아웃에서만: 워크트리에서 `vercel build`(`npm run build:vercel` 포함)를 돌리면 설치 단계가 심볼릭 링크 `node_modules`를 지우고 그 자리에 새로 설치한다. 워크트리에서 함수 묶기를 시험할 때는 이미 있는 `.vercel/output`에 `node scripts/build/functions.mjs`만 다시 돌린다.
- `vercel build`가 `Found invalid or discontinued Node.js Version: "26.x"`로 멈추면: 프로젝트 기본값(26.x)을 CLI(53.2.0)가 모른다 → `.vercel/project.json`의 `settings.nodeVersion`을 `24.x`로 고치고 다시 빌드한다(`vercel pull`을 하면 되돌아간다. API 함수가 이 버전 — nodejs24.x — 으로 돈다).
- API 함수의 환경 변수(`DATABASE_URL`·`LIMIT_SALT`·`ALLOWED_ORIGINS`)는 `server/http/env.ts` 주석. 올린 뒤 첫 POST(가입 등)가 403 `origin`이면 앞단 머리글로 본 공개 출처가 예상과 다른 것이다 → Vercel 환경 변수 `ALLOWED_ORIGINS=https://alloutgt.com`을 넣고 다시 올린다.
- 친구 방 서버(Cloudflare 무료 계정, 사용자 소유 — 2026-12-23 처음 올렸다. 바깥 주소 `https://all-out-gt-room.pages.dev`, 답과 하루 한도는 `.github/workflows/room-status.yml`이 30분마다 `/status`로 본다. 처음 차례는 계획 [`docs/plans/2026-12-22-friend-rooms.md`](docs/plans/2026-12-22-friend-rooms.md) Task 5.7): 방 서버 `npm --prefix worker run deploy`(Worker `all-out-gt-room-server`, 바깥 주소 없음) → 바깥 문 `npm --prefix worker run deploy:front`(Pages `all-out-gt-room` — `workers.dev`는 한국에서 미국으로 돌아가서 `pages.dev`를 쓴다). 게임과 따로 올리며, 달리던 방은 옛 코드로 마저 돈다. 이것도 **사용자 승인 후**에만.
  - Vercel 환경 변수 셋: `ROOM_URL`(`wss://…pages.dev`, 끝에 `/` 없음) · `ROOM_SECRET`(32자 이상, Worker에 `wrangler secret put`으로 둔 값과 같게, 앞뒤 빈칸·줄바꿈 없이) · `ROOM_OFF`(1이면 방만 끈다 — 되돌리기는 이것 하나). 빠지거나 틀려도 방만 닫히고 나머지는 그대로 돈다.
  - 두 서버의 비밀값이 어긋나면 `GET /api/room`은 멀쩡해 보이고 입장만 안 된다 → 올린 뒤 방 하나를 만들어 끝까지 들어가 보고, 함수 로그에 「방 서버 확인 실패」가 없는지 본다.
- DB는 Neon Postgres(Vercel Marketplace로 프로젝트에 연결 — 사용자가 대시보드에서, 연결하면 `DATABASE_URL`이 들어온다). 함수 지역이 `vercel.json`의 `regions: ["sin1"]`(싱가포르)이라 Neon도 Singapore에 만든다(요청마다 DB를 여러 번 오간다). 연결할 때 붙는 환경 변수 이름이 정확히 `DATABASE_URL`인지 확인한다(`server/http/env.ts`는 이 이름만 읽는다 — 다르면 모든 API가 500). `LIMIT_SALT`는 16자 이상 무작위 비밀값(값을 출력·기록하지 않는다). 스키마는 `server/db/schema.ts`의 `SCHEMA` 한 곳이고, 처음 올리기 전과 표를 더하거나 고친 배포 전에 적용한다(아래). 함수 9개가 요금제 상한 안인지(첫 배포 때 8개, 친구 방으로 하나 늘었다) 문서로 확인한다(넘으면 처리기 하나로 묶는다).
- 스키마 적용(처음 올리기 전과 `SCHEMA`가 바뀐 배포 전 — 친구 방의 `rooms` 표도. 다시 돌려도 된다): `vercel env pull .vercel/.env.schema --environment=production --yes && node scripts/db/apply-schema.mjs .vercel/.env.schema` — 이름이 `.env.schema`인 파일만 받아 읽자마자 지우고 접속 문자열은 찍지 않는다. `DATABASE_URL`이 Sensitive라 받지 못하면 `node scripts/db/apply-schema.mjs --print`의 출력을 Neon 콘솔 SQL Editor에 붙여 넣는다.
- 올리는 양: `npm run build:vercel` 끝에 결과물 크기가 나온다(2026-12-26 배포 78.6MB). Vercel 문서의 무료 요금제 상한은 CLI로 올리는 파일 합계 100MB이고, 만든 결과물만 올릴 때도 같은지는 적혀 있지 않다 → 에셋을 더하면 먼저 이 줄을 본다.
- 올리기 전에 `.vercel/output/static/dev-assets`가 없는지 본다. 올린 뒤에는 공개 주소에서 랜딩(`/`, 휴대폰으로도 한 번)과 게임(`/play/` — 메뉴·크레딧·레이스 한 번)을 확인한다. 함수 응답이 압축되는지도 본다: 로그인 쿠키를 실어 `curl -sI -H 'accept-encoding: br, gzip' …/api/records`의 `content-encoding`(다 찬 계정의 「내 기록」은 압축 전 약 16KB, 코스 최고 한 칸은 4~18KB — 2026-12-19 랩만으로 바꾸기 전에는 「내 기록」이 약 880KB였다).
- `vercel.json`: 함수 지역 `regions`, `/play` → `/play/` 영구 이동, 이름에 해시가 붙은 `/assets/*.js|css|woff2`만 1년 캐시(랜딩 사진·차 모델은 하루 + 백그라운드 갱신). 알프스 자료(`/assets/alps`)에는 캐시 규칙을 두지 않는다: 땅을 다시 구워 올렸을 때 JS 안의 새 `alpsMeta.json`과 캐시된 옛 파일이 어긋나면 산이 깨진다(두려면 주소에 구운 버전을 붙인다).
- `.vercel/`은 로컬 전용(gitignore). 로그인은 `vercel login`(사용자가 직접, 개인 계정).
- `vercel.json` 리디렉트의 `source`는 `/(…)` 꼴로 쓴다: `/:path*`는 첫 화면 `/`와 맞지 않아 그 주소만 이동하지 않는다(`site/address.test.ts`가 지킨다).

## 함정

- 양자화(quantized) glTF 메시는 변환 행렬을 굽기 전에 float로 바꿔야 한다(`toFloat`, `modelCar.ts`·`streetProps.ts`).
- `DataArrayTexture`는 flipY가 안 된다 → 행을 직접 뒤집는다(`src/render/core/textureArray.ts`).
- N8AO는 투명 물체를 두 번 그린다 → 제외할 메시는 `userData.treatAsOpaque = true`(예: `airStreaks.ts`). 지금은 파이프라인이 `transparencyAware`를 꺼 두었다(그때마다 그림자맵까지 다시 그려 비싸고, 화면 차이가 없다).
- 해상도 자동 조절이 주행 중 캔버스·합성기 크기를 바꾼다(`pipeline.setRenderLevel`). 다음 프레임이 읽는 화면 크기 버퍼(예: 젖은 노면 반사)를 가진 패스는 `setSize`에서 옛 버퍼를 한 프레임 남겨야 깜빡이지 않는다(`ssr.ts`).
- 캔버스는 항상 알파 채널을 가진다(three r186은 `alpha` 옵션과 무관하게 `alpha: true`로 만든다). 최종 출력 알파가 1 미만이면 사파리가 그 픽셀로 페이지 배경을 비춘다 → 마무리 효과(`finishEffect.ts`)가 알파를 1로 고정한다. 젖은 노면은 반사 표시로 장면 알파에 음수를 적으므로(`ssrState.ts`) 장면 알파를 화면까지 넘기지 않는다. 페이지 배경이 거의 검정이라 크롬에서는 티가 안 나니 `e2e/conditions.spec.ts`의 자홍 배경 시험(크로미움·WebKit)으로 본다.
- 카메라 모션 블러는 깊이로 움직임을 구한다 → 깊이를 쓰지 않는 가는 빛줄기(불꽃 `src/render/fx/sparkRenderer.ts`)는 뒤 노면의 움직임으로 한 번 더 번져 널빤지처럼 넓어진다. 이미 움직인 만큼 늘여 그린 것은 재질에 `SHARP`(`src/render/core/motionBlur.ts` — 알파 1000을 적는 혼합)를 펼쳐 넣어 블러가 건너뛰게 한다.
- 소품 `BatchedMesh`는 `WEBGL_multi_draw` 확장을 쓴다.
- 전체 화면과 Esc: 크롬·엣지는 키보드 잠금(`navigator.keyboard.lock(['Escape'])`)으로 Esc가 게임의 일시정지로 오고, 나가려면 F나 Esc 길게. 사파리·파이어폭스는 브라우저가 Esc로 먼저 끈다 → `FullscreenControl`이 'browserexit'를 알려 `pageGuard`가 레이스를 멈추고, 400ms 안에 뒤따른 Esc는 창 캡처 단계 리스너(`fullscreen.ts`의 `listenFullscreenKeys` — App이 붙인다)가 삼킨다(안 그러면 일시정지 화면의 Esc = 계속하기로 바로 풀린다). F·Esc 삼키기는 창 캡처 단계라 다른 keydown 리스너보다 먼저 돈다. 페이지를 다시 열면(품질 낮추기) 전체 화면이 풀리므로 다시 열린 뒤 첫 누름에 되살린다(`resumeFullscreen` — 이미 달리는 중이면 켜지 않는다).
- 전체 화면을 시험할 때: 헤드리스 크로미움은 켜지는 순간 창이 800×600이 되어 화면 방송(screencast)이 잘려 찍힌다 → 그림을 볼 때는 `requestFullscreen`을 흉내로 바꾼다. 진짜 창도 Playwright가 붙어 화면을 캡처하는 동안에는 탭 안에서만 켜진다(크기가 안 바뀐다) → 실제로 커지는 순간은 브라우저를 직접 띄우고 CDP로만 다룬다(`--use-mock-keychain`이 없으면 맥이 키체인을 물으며 멈춘다).
- Vite: `cacheDir: '.vite-cache'` + `optimizeDeps.include`에 three 부가 모듈을 미리 넣어 three가 두 벌 실리지 않게 한다. three 부가 모듈을 새로 import하면 이 목록에도 넣는다.
- 헤드리스 크로미움 기본은 SwiftShader(CPU, 1fps 미만). 맥에서는 `--use-angle=metal --enable-gpu --ignore-gpu-blocklist`(`playwright.config.ts`).
- E2E는 `reuseExistingServer: true` — 4173에 이미 떠 있는 preview가 있으면 그걸 쓴다(낡은 빌드로 시험할 수 있음). 미리보기의 `/api`는 켤 때마다 빈 메모리 DB다. 시험이 만든 계정·기록은 afterEach가 지우지만 가입 한도는 남는다: 한 시간에 브라우저 쿠키(`aog_device`)당 5번 + 접속 주소당 30번(`server/limits.ts`). 개발·미리보기 서버엔 접속 주소 머리글이 없어 모든 요청이 한 주소이고, 시험은 컨텍스트마다 쿠키가 새로 생겨 주소 30번 쪽에 걸린다 → 같은 4173 서버로 여러 번 돌려 가입이 429면(`SIGNUP_LIMITED`) 4173을 끄고 다시 돌린다.
- E2E 실제 키 한 바퀴(`e2e/accountRecords.spec.ts`의 `@gpu`): 무엇을 누를지는 Node의 그림자 판(`e2e/keyboardLap.ts` — `soloStart` + `keyboardDriver`)이 정하고 `page.keyboard`로 누른다. 게임 시계는 `page.clock`으로 출발 전에 멈추고 한 프레임씩 밀며, 타워 시각으로 게임이 돈 틱 수를 읽어 그림자 판을 따라 돌린다(결정론이라 그림자 판의 차가 곧 게임의 차). 그림자 판은 Vite `runnerImport`로만 부른다 — `src/data`의 JSON import를 Playwright 로더가 읽지 못한다.
- 사용자 전역 dcg 훅이 `rm -rf`·`git checkout --`를 막는다. 우회하지 말고 다른 방법을 쓴다.
- 개발 서버의 `/api` DB(PGlite, `.pglite/` — `server/devApi.ts`)는 프로세스 사이 잠금이 없다 → 같은 체크아웃에서 개발 서버 둘을 동시에 띄우지 않는다(같은 폴더를 둘이 열면 DB가 깨질 수 있다. 워크트리는 각자 `.pglite/`). 서버 코드(`server/`와 서버가 쓰는 `src/sim`·`src/online`·`src/data`·`src/core`)를 고치면 개발 서버를 다시 켜야 `/api`에 반영된다(설정 파일 의존으로 묶지 않으려고 첫 요청 때 따로 불러온다). 친구 방(`src/online/room`)도 같고, 다시 켜면 열려 있던 방이 사라진다. 인터넷이 느린 때를 흉내 내려면 `ROOM_LAG=80,30 npm run dev`(한 방향 지연 80ms ± 30ms). 가입 한도 기록은 `.pglite/`에 남아 다시 켜도 한 시간 간다.
- 서브에이전트 워크트리는 `.claude/worktrees/`(gitignore). 각자 커밋하지 않는 `vite.agent.config.ts`(`mergeConfig(base, { cacheDir: '.vite-agent-cache', server: { fs: { allow: ['<저장소 루트>'] } } })`)로 캐시를 나눈다. `fs.allow`가 없으면 심볼릭 링크된 `node_modules`의 글꼴 파일이 403으로 막혀 화면이 시스템 글꼴로 찍힌다. 브라우저 시험도 같은 까닭으로 `vitest.agent.config.ts`(커밋하지 않음, `./vitest.config`에 같은 `fs.allow`)를 `--config`로 준다. 메인 체크아웃은 병합 전용으로 두고 작업은 워크트리에서 한다.
- 메뉴 전용 배경 흐림 패스는 세기 0이면 합성기가 건너뛴다(레이스 중 비용 0). 메뉴에서는 하늘 사진을 띠로 나눠 미리 올려 둔다(`src/render/env/warmQueue.ts`) — 한 번에 올리면 8192×2048 한 장에 76ms 멈춘다.
- 도시 전체를 덮는 장식을 칸으로 나눌 때(`scenery/tiles.ts`): 작은 것까지 잘게 나누면 그리기 횟수(CPU)가 덜 그리는 정점보다 비싸다(삼각형 5만 개 이상·3×3칸 이하만). 나눈 칸은 반사 프로브 선택을 원본 기준으로 물려받는다(`userData.probeWorthy`).
- 출발 신호 대기 시간은 장면을 지을 때 `Math.random`으로 뽑는다 → 물체 수가 바뀌면(three UUID) 고정 시드 스크린샷도 출발 뒤가 어긋난다. 그런 비교는 `shots.mjs`의 시네마틱 장면으로.
- 물리(접지·관성·조향·안정성 보조)를 바꾸면 차고 핸들링 스탯 원본이 낡는다 → `src/data/handling.slow.test.ts`가 깨지고, `UPDATE_HANDLING_META=1 npx vitest run --project slow src/data/handling.slow.test.ts`로 다시 만든다(약 10초).
- 차끼리는 실제 차체 윤곽으로(`src/sim/collision/outline.ts`), 벽에는 네모(`halfLength`·`halfWidth`)로 부딪힌다. 벽까지 윤곽으로 바꾸면 기록 도전의 물리가 달라져 `SIM_VERSION`을 올려야 하고 랭킹이 새로 시작한다. 윤곽은 다른 차가 없는 기록 도전에 쓰이지 않아 물리 입력 지문에서 뺐다 → 바꾸면 `SIM_VERSION`이 아니라 `ROOM_RULES`를 올린다.
- 물리·충돌·진행 판정 코드나 주행에 닿는 데이터(차 스펙·노면 접지 `SURFACE_GRIP`·보조 묶음·트랙 모양·출발 자리)를 바꾸면 기준 파일이 깨진다(물리 입력 지문 `src/sim/simFingerprint.test.ts`·기록 도전 기준값 `src/sim/race/soloGolden.test.ts` 등) → `src/sim/version.ts`의 `SIM_VERSION`을 올리고 넷을 차례로 다시 만든다(한 줄 명령은 `src/sim/versionGuard.ts`의 `REGEN_BASELINES`, 실패 문장에도 나온다): 물리 입력 지문·기록 도전 기준값(`UPDATE_SIM_FINGERPRINT=1 UPDATE_SOLO_GOLDEN=1`, unit) → 키보드 한 바퀴 조작 고정본(`UPDATE_LAP_FIXTURE=1`, slow `lapFixture.slow.test.ts`) → 엔진 간 기준(`UPDATE_ENGINE_GOLDEN=1`, unit `determinism.engines.test.ts`). AI 운전자나 방의 레이스(`src/sim/room`)를 바꾸면(물리는 그대로여도) `ROOM_RULES`를 올리고 방 기준도 다시 만든다: `UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/sim/room/roomWorld.engines.test.ts`. 버전을 그대로 두면 다시 만들기도 거절한다 — 저장된 조작이 다른 물리로 검증되지 않게. 올리면 온라인 순위표도 새로 시작한다(옛 버전 기록은 DB에 남고 안 보임 — 공개 뒤에는 물리 변경을 모아 한 번에). 내 기록(서버·계정 사본)은 지우지 않고 「업데이트 전 기록」으로 둔다(사용자 결정으로 지운 때는 두 번 — 1 → 2, 그리고 드리프트를 바꾼 2 → 4(3은 배포하지 않았다): 두 사본의 저장 꼴을 올려 못 보낸 옛 판까지 버리고, 서버 표는 배포하는 날 사용자가 비운다). 기준값 시험이 어떤 환경에서만 끝자리가 다르게 깨지면 물리가 아니라 `src/sim`에 엔진 `Math` 함수가 다시 들어온 것이다(위 「결정론 수학」).
- 친구 방의 가장 큰 시험들(`src/app/room/*.browser.slow.test.ts`)은 진짜 App을 진짜 방 규칙에 잇고 인터넷과 시계만 가짜다(`roomAppTestKit.ts`). `requestAnimationFrame`은 진짜라, 그 뒤에 켜지는 화면(결승 자막 등)은 진짜 프레임을 한 번 기다린 뒤 읽는다.
- 친구 방의 판에서 차는 두 벌이다: 판의 차(`RoomSession.world.cars` — 되감으면 다른 물체로 바뀌니 쥐고 있지 않는다)와 화면의 몸(`RoomBodies` — 판 내내 같은 물체, 되감아 달라진 만큼을 0.2초에 메운다). 그리기 · 카메라 · 소리 · HUD는 몸만 읽는다. 판의 차를 바꾸는 길은 조작 장부뿐이다: 부스트 보너스도 `vehicle.nitro`를 바꾸지 말고 `RoomSession.boost`로, R은 `requestRecover`로(안 그러면 그 PC만 다른 레이스를 달린다). 랩 · 결승은 모두의 조작이 확정된 뒤에 방에 알린다(그 전에는 되감으면 달라질 수 있다).
- 통과 방에서는 대기실에서 카메라가 도는 동안 친구의 불투명한 차가 반투명한 차로 바뀐다(`roomDepart.ts` — 두 차의 때를 한 곳에서 정한다). 부딪히는 방에서는 서 있던 차를 그 프레임에 달릴 차로 바로 바꾼다. 처음 그리는 셰이더로 멈추지 않게 대기실에서 미리 한 번씩 그려 두고, 덜 끝났으면(`RoomCars.settled`) 카메라를 돌리지 않고 짧은 어둠으로 떠난다.
- 자동 주행(`autopilot`) 판은 온라인 순위에 오르지 않는다: 기본으로는 조작 기록을 남기지 않고(`keepinputs`는 개발용), 남겨도 AI의 아날로그 조향이라 조작 기록 검사(`inputLogCheck` — 키보드 값만)에 걸려 이 기기에서 보내지 않는다. 실제 게임 흐름으로 순위까지 보려면 개발 서버에서 초기화 스크립트로 `AiDriver.prototype.update`를 `keyboardDriver`로 바꿔 끼운다(911이면 고정본과 같은 1:13.232).
- 저장 키(접두어는 옛 이름 그대로): 메인 저장 `apex-overdrive:save`(`SaveStore` v4 — 설정·마지막 고른 것·본 안내만, 그보다 옛 저장의 records·stats는 읽지 않아 다음에 쓸 때 사라진다) · 로그인 기억 `apex-overdrive:account`(`{nickname, id}` — 랜딩도 읽는다)·`:last-nickname` · 계정별 사본 `apex-overdrive:acct:<id>:ghosts`·`:race`(닉네임이 아니라 계정 번호 — 지운 계정의 닉네임을 다른 사람이 다시 쓸 수 있다. 키는 `src/save/accountKeys.ts`에서만 짓는다 — `accountKeys.test.ts`가 src를 훑어 지킨다). 옛 공용 기록 도전 키 `apex-overdrive:ghosts`(+`:backup`)는 시작마다 지운다(`dropSharedGhosts`). 사본 쓰기는 모두 `DeferredWriter`를 거쳐, 주행 중(`Game.racing` — 시네마틱·카운트다운·경주·일시정지)에는 미뤘다가 결승·메뉴로·페이지를 떠날 때 한 번에 한다. 새 쓰기도 이 쓰개로.
- 기록 도전 반투명한 차 되살리기: 다른 PC에서 받은 칸 최고는 처음에 랩뿐이다(「내 기록」은 조작 기록을, 서버는 움직임을 보내지 않는다). `RebuildQueue`가 지금 트랙의 칸만, 조작 기록이 없으면(`needsInputs`) 메뉴의 쉬는 프레임에 그 코스 최고(`GET /api/records?track=&surface=` — 그 사본이 지금 계정 사본일 때만, 계정 번호 머리글 `x-aog-account`)를 한 번에 하나 비동기로 받아 사본에 합치고(`applyCourseBest` — 그사이 서버에 더 빠른 판이 올라왔으면 그 판이 칸 최고), 쉬는 프레임마다 3.5ms씩 다시 달려(`GhostRebuild`) 사본에 채운다. 출발 때 아직이면 신호등을 붙잡고 프레임마다 8ms로 마저 하고, 그 판 사본이 서버 답을 아직 못 받았는데 받는 중이면 먼저 답을 기다린다(「내 기록」 받기 · 코스 최고 받기를 합쳐 길어야 `RECORDS_WAIT_MS` 8초, 프레임 시각 기준 — 「내 기록」을 못 받고 넘기면 목표 없이 출발하고 결과도 「첫 기록」이라 단정하지 않는다(`targetUnknown`), 코스 최고만 못 받고 넘기면 반투명한 차 없이 출발하되 칸 최고 랩은 알아 결과 판정은 그대로이고 타워에 「첫 기록」 메모도 없다(`firstRun`)). 두 붙잡기는 한 문(`Game.targetHold`)이고, 1초 넘게 붙잡으면 신호등 자리에 「내 기록을 불러오는 중」. 못 받았거나(끊김 · 한도 · 계정 다름 · 서버에 없음) 되살리지 못하면(다시 달린 랩이 다르다 = 결정론이 깨졌다 · 깨진 기록) 경고 한 번 남기고 목표 없이 겨루며, 그 페이지 동안 그 기록은 다시 하지 않는다.
- 차별 최고의 올릴 차례(`ghostStore`): 서버 「내 기록」 줄은 조작 기록 없는 올림 항목(서버가 가진 그 차 최고 랩)이다 — 이 PC의 판은 그 랩보다 엄격히 빠를 때만 올릴 차례로 남는다(같은 랩이면 서버가 먼저 올린 것을 지킨다). 같은 시각의 칸 최고는 움직임 있음 > 조작 기록만 > 서버 줄 그대로 순(받은 조작 기록·되살린 움직임을 다음 서버 답이 덮지 않게).
- 서버 상한·한도(`server/limits.ts` · `src/sim/race/inputLogCheck.ts`): 조작 변화 3,000개(`MAX_CHANGES` — 키보드 운전자 432판 실측 최대 660의 약 4.5배, 10분 내내 초당 5번) · 복귀 1,000번 → 한 줄 최대 121,352자, 몸통 상한 `MAX_BODY` 125,000자. 기록 도전 올리기 선수 150·주소 450번/시간(한 사람이 다 찬 108판을 한꺼번에 올릴 만큼 · 그런 사람 넷 — 트랙을 더하면 같이 올린다, `server/limits.test.ts`가 알려 준다). 「내 기록」 받기 선수 60·주소 600번/시간 · 조작 기록 받기 — 코스 최고 받기 선수 60번/시간(`myInputs` — 「내 기록」과 따로) · 상대 기록 받기(랭킹 `?rival=`) 선수 60번/시간(`rival` — 코스 최고 받기와 따로), 접속 주소 600번/시간은 두 길이 한 몫(`inputsIp` — 큰 줄을 내주는 두 길이라 따로 세면 한 주소가 두 배를 받아 DB 송신을 빨리 쓴다, 주소를 먼저 센다). 접속 주소 한도의 IPv6는 앞 56비트로 묶는다(/56 — 회선 하나가 /64 256개를 바꿔 가며 한도를 피하지 못하게, IPv4 사상 주소는 IPv4로).
- 사본 크기: 다 찬 계정(트랙 3 × 노면 3 × 차 12 = 108판)을 그 PC에서 모두 달려 올린 사본은 약 2.4M자(키보드 운전자 108판의 조작 기록 크기를 재서 셈한 값 — 두 트랙일 때 같은 셈 1.56M자, 실측 1.53M자. 조작 기록은 판당 해안 3.6~26K · 알프스 7~18K · 도심 12~18K자. 다른 PC에서 받은 사본은 차 항목에 조작 기록이 없어 칸 최고 아홉(움직임 + 받은 조작 기록)이 대부분이다)이고 localStorage는 출처당 약 5M자라, 한 PC에 다 찬 계정이 둘이면 거의 한도다(PC방). 쓰기가 한도에 걸리면 `setItemFreeing`이 `freeSpace`(`AccountRecords`)로 서버에 못 보낸 기록이 없는 다른 계정 사본만 번호 순으로 하나씩 지우며 다시 쓴다(사본은 캐시라 다시 로그인하면 서버에서 받는다). 못 보낸 것이 있는 사본과 지금 계정 사본은 지우지 않고, 더 비울 것이 없으면 메모리에만 둔다.
- 드리프트(`src/sim/vehicle/vehicle.ts` `updateDrift`): 누르는 동안(`driftMode`)은 각을 붙잡고(`DRIFT_HOLD`) 진행 방향에 수직인 안쪽 힘으로 도는 폭을 그냥 돌 때에 맞춘다. 떼면 `driftExit`가 1 → 0(`DRIFT_EXIT`)으로 줄며 풀고, 그 뒤에 자세 제어가 넘겨받는다. 자세·구동력 제어가 없는 「드리프트만」은 Space 없이도 ↑ + 방향키로 미끄러지고 그때도 각을 붙잡는다(안 붙잡으면 여러 차가 돌아 버린다). 뒤로 밀려갈 때는 보조를 끄고(각과 회전의 관계가 뒤집혀 회전을 키운다), 충돌로 속도가 바뀌면 `refreshSpeed`가 지난 미끄럼각도 같이 옮긴다(안 그러면 벽에 닿은 다음 틱에 머리가 홱 돈다). 값을 바꾸면 `holdDrift.test.ts`와 `docs/plans/2026-12-24-hold-drift/accept.ts`(12종 × 속도 × 노면 표)로 본다. AI는 핸드브레이크를 쓰지 않아 이 값에 영향을 받지 않는다.
- 차 모델의 고정 부품(캘리퍼 등)을 따로 떼면 재질별 합치기에서 빠져 그리기 횟수가 폭증한다(911 한 대 1000회) → `modelCar.browser.test.ts`의 차별 그리기 횟수 상한이 지킨다.
- 기록 도전 중 차 상태(위치·속도·부스트 게이지·드리프트)는 `SoloRun.tick`만 바꾼다. Game이 직접 건드리면 조작 기록만으로 같은 주행이 다시 나오지 않는다 → `src/app/challengeReplay.browser.slow.test.ts`가 지킨다. R 트랙 복귀도 `requestRecover`로 다음 틱 시작에 한다(조작 기록의 복귀 틱과 맞춘다). `placeAt`·`recover`는 부스트 게이지 말고 새 차 상태(rpm·드리프트 포함)로 되돌린다.
- 공유 `node_modules`: 워크트리는 메인 체크아웃의 `node_modules`를 심볼릭 링크로 같이 쓴다. 의존성이 다른 브랜치(예: 온라인 기록판)의 워크트리가 있을 때 메인에서 `npm install`을 하면 메인 `package.json`에 없는 그 브랜치의 패키지를 지운다(2026-12-13). 메인에서 깔기 전에 다른 워크트리의 `package.json`과 견주고, 지워졌으면 정확한 버전으로 `npm install --no-save <패키지>@<버전>`. 배포 빌드(`npm run build:vercel`)도 API 함수를 묶으며 설치를 돌려 똑같이 지운다(`.vercel/project.json`의 `installCommand`를 바꿔도 막지 못한다, 2026-12-26) → 배포 뒤에 확인한다. 워크트리에서 의존성을 바꿀 때는 `npm install --package-lock-only --ignore-scripts`로 잠금 파일만 고친다(설치는 공유 폴더를 건드린다).
- 차 렌즈는 재질 이름으로 고르지만, 한 재질을 여러 부품이 같이 쓰는 모델이 있다(RX-7 투명 렌즈 = 앞 전조등 + 뒤 램프 덮개·후진등, 빨간 렌즈 = 미등 + 범퍼 반사판). 렌즈 메시는 `placeLenses`가 자리(뒤 투명 → `coverLens`)와 `ModelFit.reflector`(메시 이름 → `reflector`)로 다시 나눠 복제 재질을 끼운다. 빛나지 않는 렌즈 아래의 뒤 램프 속은 빨간 렌즈 뒤만 붉게 빛나고 나머지는 꺼짐 표시 `LAMP_OFF`(−2, ±1 밖에 둬야 앞·뒤를 잇는 면이 안 꺼진다)를 굽는다(`lampSide.ts` — 빛나지 않는 렌즈가 없는 차는 예전 규칙 그대로).
- 반투명한 차 재질은 만들 때 고정한다(깊이 먼저 쓰고 같은 면만 색). 시간대·날씨·불투명도·미등 같은 모습은 유니폼으로만 바꾼다(`GhostCar.apply`·`update`, 셰이더 재컴파일 금지).
- 전조등(SpotLight 둘)의 세기는 먼 노면에 맞춰져 있어 코앞의 차에는 수십 배로 세다 → **차에 쓰는 재질은 모두** `softenHeadlight`(`src/render/core/nearLight.ts`)로 25m 안쪽 밝기를 누른다(도로·벽은 그대로). 반사 프로브의 다른 차 대역도 같이 눌러야 한다 — 안 그러면 앞차가 아니라 내 차 윤곽이 빛난다. `nearLight.browser.test.ts`는 RX-7(플레이어·상대 차)과 직접 만든 차체·프로브 대역만 훑으니, 다른 데서 차 재질을 새로 만들면 직접 부른다. 차를 다른 스포트라이트로 비추는 차 썸네일 굽기는 이 표시(`NEAR_LIGHT_FLAG`)를 떼고 굽는다.
