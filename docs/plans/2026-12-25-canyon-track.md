# 레드 캐니언 서킷 구현 계획

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. 다만 세 작업마다 멈추지 않는다: 멈춰서 보여 주는 곳은 「관문」뿐이다.

> **현재 상태 (2026-12-25)** — 달라진 점은 이 메모가 본문보다 우선한다.
>
> **1단계 끝** → PR #57로 main에 병합했다(2026-12-25, `5bb6d39d`. 배포는 아직이다). 결과와 잰 값은 `docs/STATUS.md` 3-29절. 이 브랜치에도 들어 있다. 줄어드는 것은 사이트에 올리는 양이고, 플레이어가 받는 양은 거의 그대로다(공개 주소가 이미 압축해 보낸다).
>
> **2단계 끝**
> - 코스 데이터 · 기준 파일(협곡 몫만 더해졌다) · `ROOM_RULES` 5 · 서버 한도(200 · 600). 중심선과 높이는 설계 그대로다.
> - **상대 차가 벽을 스치던 까닭은 길옆이 아니었다.** 협곡 입구는 언덕 꼭대기에서 바로 꺾는 자리인데, 상대 차가 꼭대기에서 차가 가벼워지는 것을 모르고 너무 빨리 들어갔다. 길옆을 17m까지 넓혀도 닿았다 → 이 서킷에서만 꼭대기 앞에서 미리 줄인다(`TrackDef.crests` · `src/sim/ai/racingLine.ts`). 다른 서킷의 상대 차는 비트까지 그대로다. 길옆은 부탁받은 두 곳을 10m · 8m로 넓혔고, 12종 × 세 노면에서 벽 접촉 0, 길 밖으로 4m 안이다(`canyonLap.slow`).
> - 공용 코드는 `scenery/land/`. 옮기기 전후 화면은 같다(`shots.mjs` 평균 차이: 알프스 낮·노을·밤·비 0.000, 해안 0.038, 도심 0.000 / 255).
> - 남은 실패 둘(8단계에서 고친다): `site/auth.test.ts` · `site/tracklen.test.ts` — 랜딩에 서킷이 셋이다.
>
> **3 · 4단계 끝, 관문 ① 통과**(2026-12-25, 사용자 「좋아」 — 보여 준 페이지 <https://claude.ai/artifact/Nc5zXzJ4tNEVpBjUaS7zNM>). 처음부터 굽기: `node scripts/assets/canyon.mjs fetch surface grade mesh land ring soil soilFar unwrap paint detail brush plants plantsFar rocks skyline write credits`(받은 뒤로는 약 6분, `brush`는 Sketchfab 토큰이 있어야 한다). 무엇을 바꾸면 어디부터 돌리나: 메시 → `mesh ring unwrap paint write` · 먼 땅 → `land ring soilFar unwrap paint plantsFar write` · 색 → `paint write` · 흙 → `soil soilFar paint write` · 덤불의 그림 → `brush` · 자리 → `plants plantsFar rocks` · 해 자리 → `skyline` · 셰이더 → 굽지 않는다.
>
> 설계와 달라진 것
> - **그늘을 시간대마다 굽지 않는다.** 땅과 바위의 높이(1m · 먼 곳 8m)만 받아, 해가 놓인 자리에서 「이 높이 아래는 그늘」 그림을 게임이 셈한다(`shade.ts`). 그래서 어느 시간대든 받는 자료가 같다.
> - **노멀도 받지 않는다.** 색의 밝기에서 기울기를 어림한다(`land/relief.ts`, 워커에서). 금과 틈은 어둡고 모서리는 밝아서 맞아떨어진다.
> - 벽 조각은 면 하나하나가 아니라 **둘레 4m를 고른 방향**으로 모은다. 턱마다 따로 펴면 조각이 3만 개가 넘는다(지금 5,200개, 2048² 12층, 가장 촘촘한 한 칸 9cm).
> - 사진 조각은 벽에 **감아** 붙인다(`decals.ts` `wrapped`). 정면으로만 비추면 턱의 디딤과 밑에서 무늬가 머리카락처럼 늘어난다. 가까운 바위 결도 벽 그림이 아니라 세계에서 그 면을 바로 보는 쪽에서 비춘다(`cliffs.ts`).
> - 벽과 흙이 만나는 곳은 흙이 쌓인 것처럼 이어진다(`footOf`). 흙비탈의 작은 급경사는 절벽으로 치지 않는다(`specks`).
> - **비탈에도 바위 턱을 낸다**(`ledges.ts` `terrace` · `bareAt`): 단단한 층은 낮은 턱으로 서고 사이에는 흙이 깔린다. 높이 격자를 고치므로 그늘·메시·색이 모두 같은 턱을 본다.
> - 그늘의 밝기는 실제 사진에 맞췄다(볕의 2할, 하늘빛이 섞인 갈색 — `light.ts` `ROCK`). 시험 그림의 빨간 그늘보다 어둡다.
> - 항공사진은 그늘이 볕의 1할도 안 되게 어둡다. 밝혀서 쓰면 잡음이 푸른 얼룩으로, 작은 볕 자국이 주황 점으로 튄다 → `quiet` · `tame`이 누른다.
> - 공기를 맑게(`hazeM` 34km), 달빛과 노출은 이 서킷만 조금 다르다(`src/data/tracks/canyon.ts`).
>
> **5단계 끝, 관문 ② 통과**(2026-12-25, 사용자 「좋다」 — 보여 준 페이지 <https://claude.ai/artifact/8FaBfHUz1Uq5rQ2DZvhbQK>).
>
> 5단계에서 만든 것
> - 받는 자료를 손실 없이 줄였다(`land/rangeCoder.ts` · `surfaceCodec.ts` · `heightCodec.ts` — 엔진마다 같은 바이트, `landFile.engines.test.ts`). 워커 일 나누기는 `land/workPool.ts`.
> - 덤불과 풀(`brush.ts` · `brushParts.ts` · `bake/plants.ts`): 나무와 큰 덤불은 항공사진에서 찾은 자리, 사진에 안 찍히는 작은 것은 식생이 덮은 만큼. 코스 둘레 98,736 + 둘레 밖 3km까지 5,857(`plants_far.bin`). 그림판 재질은 알프스와 같이 쓴다(`land/impostor.ts`).
> - 바위 38,240개(`rocks.ts` · `rockParts.ts` · `bake/rocks.ts`): 길가의 큰 것만 메시(`land/rockBatch.ts` — 보는 쪽만 고른다), 나머지는 덤불과 같은 그림판. 자리는 실제가 아니라 규칙이다(절벽 밑 · 턱 아래).
> - 길가의 모래(`roadSand.ts` — 도로 · 연석 재질에 덧씌운다, `LandScenery.dress`), 붉은 먼지(`TrackDef.dust` · `carFx.ts` — 그 자리의 볕과 그늘을 받는다, `LandScenery.sunAt`), 라살 산맥(`skyline.ts` · `bake/skyline.ts`).
> - 멀리 있는 턱이 녹은 것처럼 보이던 것은 디딤에 굵은 결을 더해 줄였다(`cliffs.ts` `wBroad`, 26~320m).
>
> 5단계에서 알게 된 것(다시 겪지 않게)
> - **받치는 겹은 진짜 땅과 벽 속에 있어야 한다**(`under.bin` · `bake/tuck.ts`): 앞으로 나오면 벽에 얼룩이 지고 난간이 묻힌다. 반대로 **차에 비치는 풍경**(`probe.bin`)은 땅속에 들면 그늘로 셈해져 차 아래쪽이 검게 비친다. 둘을 한 자료로 쓰지 않는다. `canyonMeta.test.ts`가 둘 다 지킨다. 먼 땅 밑은 `floor.bin`(`bake/floor.ts`).
> - **차에 산그늘을 드리우는 막**(`land/hillShade.ts`)은 땅을 해 쪽으로 민 것이라, 민 거리보다 벽이 가까우면 볕 드는 벽을 가린다. 협곡은 길 둘레의 띠만 14m 민다(`shadeRibbon.ts`).
> - 고리의 레이저 점에는 공중의 잡티가 뭉쳐 있다: 땅의 점까지 뚫린 덩어리를 지운다(`restore.ts` `dropClouds`). 안 그러면 들판에 기둥이 선다.
> - 먼 산의 띠는 하늘 돔 **뒤에** 그린다(`renderOrder` 1001): 먼저 그리면 깊이가 거의 같아 흰 틈이 난다.
> - 화면을 견줄 때는 승인본(`.shots/final`)과 원래 크기로 맞댄다. 위의 얼룩 · 가짜 그늘 · 검은 반사는 줄인 그림에서 지나쳤다가 마지막에 찾았다.
>
> 5단계에서 잰 값(2026-12-25, 이 맥, 1080p, 상대 7대, 프레임마다 GPU를 기다린 일의 **가운데 값** ms, 같은 빌드에서 번갈아 — 6단계 것은 아래에):
>
> | | 도심 | 해안 | 알프스 | 협곡 | 도심의(관문 ① 때) |
> |---|---|---|---|---|---|
> | 높음 · 맑은 낮 | 12.2 · 12.2 · 12.3 | 12.4 | 10.5 | 10.9 · 10.8 · 11.2 | 89%(75%) |
> | 높음 · 비 오는 밤 | 12.8 | — | — | 11.5 | 90%(79%) |
> | 중간 · 맑은 낮 | 10.3 · 10.8 | 10.5 | 9.4 | 9.4 · 9.6 | 90%(86%) |
> | 낮음 · 맑은 낮 | 7.4 · 6.7 · 6.6 | 6.7 | 5.9 | 6.3 · 6.2 · 6.6 | 94%(83%) |
>
> 낮음은 짝마다 85~100%로 흔들려 도심과 거의 같다고 본다. 낮음에서는 메시 바위와 그림자를 드리우는 덤불의 폭을 줄였다(`LEAN`). 평균은 아래의 멈춤과 재는 방식을 바꾸는 첫 프레임(어느 서킷이나 약 100ms)이 섞여 쓰지 않는다. 내려받기는 높음·중간 11.33MB, 낮음 10.54MB(상한 12MB).
>
> 아직 모자란 것: 1km 밖 바위탑을 망원으로 당기면 흐리다 · 한 바퀴 전체와 저사양·윈도우 PC는 재지 않았다.
>
> **6단계 끝, 관문 ③ 통과**(2026-12-26, 사용자 「응」 — 보여 준 페이지 <https://claude.ai/artifact/4Q5vNjd2JXoLtWKyLQ5GCK>). 다음은 7단계이고, 새 세션에서 한다.
>
> 열두 조합 × 여덟 곳을 찍어 전(`.shots/s6-before/`)과 후(`.shots/s6-2/`, 비는 `.shots/s6-3/`)를 원래 크기로 맞대 봤다. 고친 것:
>
> | 보인 것 | 까닭 | 고침 |
> |---|---|---|
> | 밤에 바위 · 길 · 난간이 주황빛 | 반사맵을 투광등이 켜진 출발선에서 구워, 그 바닥빛이 코스 전체의 간접광이 됐다 | 굽는 동안 등을 끈다(`bakeProps.userData['lampsOff']` · `environment.ts`). 노을 그늘이 그만큼 어두워진 것은 `light.ts` `SIDEWAYS`로 되돌렸다 |
> | 맑은 밤에 땅만 조명을 켠 듯 뜬다 | 달빛 받은 모래에 견줘 하늘이 너무 어둡다 | 밤하늘을 밝히고 달빛을 바꿨다(`TrackLook.nightSky` · `moonIntensity`) |
> | 비 · 눈 오는 밤에 물보라와 눈보라가 하얗게 빛난다(밤비 약 10배, 밤눈 약 16배, 노을비 약 3.5배) | 연기 · 물보라의 밝기가 시간대마다 고정된 값이다 | 그 자리의 하늘빛 + 볕 + 투광등으로 셈한다(`TrackLook.airLight` → `Conditions.air`, `carFx.ts` · `precipitation.ts`). 비 · 눈 오는 밤에는 미등과 전조등의 되비침을 더한다(`AIR_LAMPS`) |
> | 물보라가 땅과 만나는 줄이 칼로 자른 듯하다 | 입자 판이 땅속으로 들어가며 잘린다 | 바닥 높이를 알려 녹인다(`particleRenderer.ts` `uMelt`) |
> | 빗길에서 차 밑에 하늘이 비쳐 차가 떠 보인다(빠를수록 넓어진다) | 노면은 지난 프레임의 반사를 읽는데, 그때 차 밑이거나 차에 가려 있던 자리는 비어 있다. 범퍼 밑으로 들어간 광선도 맞은 것이 없다고 친다 | 차 상자에 드는 광선은 어둡게(`reflectionMath.ts` `carEntry`), 빈 자리는 가장 가까운 노면의 반사로(`ssr.ts` `nearestRoad`). `TrackLook.darkUnderside`를 켠 서킷만 |
> | 밤에 라살 산맥이 하늘보다 밝다 | 공기층의 색이 그쪽 하늘보다 밝다 | 산 뒤쪽 하늘의 색으로 옅어진다(`skyline.ts` `AIR`) |
> | 바위탑 헤어핀이 밤에 캄캄하다 | 투광등 규칙이 짧은 굽이를 빼먹는다 | `HAIRPIN.length` 60 → 30. 등주 다섯(2008 · 2036 · 2064 · 2102 · 2137m), 알프스의 등주는 그대로 |
> | 눈이 벽과 흙의 경계에서 톱니로 끊긴다 | 두 재질이 눈을 쌓는 기준이 다르다 | 기준을 하나로(`light.ts` `canyonSnow`) |
>
> 다른 서킷
> - **알프스도 물보라 · 연기 · 눈보라의 밝기를 고쳤다**(사용자 2026-12-25 「알프스도 고쳐」 — 같은 문제가 화면으로도 보였다). 해 · 하늘 · 안개 · 노출 값은 그대로이고, 조건 값 열두 가지에서 `air`만 생겼다. 이 브랜치와 함께 나간다.
> - 해안 · 도심은 그대로다: 조건 값이 모두 같고, 마지막 빌드의 다섯 장면이 고치기 전과 평균 0.13/255 이하(넷은 0.000)다.
> - 빗길의 차 밑 빈틈은 알프스에서도 눈에 띈다(해안 · 도심은 두 곳씩 봤고 거의 안 보인다). 사용자가 알프스에도 넣기로 해(2026-12-26) `alpine.ts` `look`에 `darkUnderside: true`를 켰다. 해안 · 도심에는 켜지 않는다.
>
> 잰 값(2026-12-26, 같은 방법. 맥이 배터리로 돌아 위 표의 절대값과는 견주지 않는다. 다른 세션의 미리보기 서버와 Docker도 켜져 있었다 — 두 번씩 잰 값은 4% 안에서 맞지만 9단계에서 조용할 때 다시 잰다):
>
> | | 도심 | 해안 | 알프스 | 협곡 |
> |---|---|---|---|---|
> | 높음 · 맑은 낮 | 12.9 · 12.5 | 12.4 | 10.5 | 10.1 · 10.1 |
> | 높음 · 비 오는 밤 | 13.0 · 13.1 | — | — | 11.1 · 11.2 |
> | 높음 · 맑은 노을 | — | 12.7 | — | 10.6 |
> | 높음 · 맑은 밤 | — | — | — | 10.6 |
> | 중간 · 맑은 낮 | 10.6 · 10.2 | 10.3 | 9.0 | 9.5 · 9.4 |
> | 낮음 · 맑은 낮 | 6.4 · 6.6 | 6.9 | 5.6 | 5.8 · 5.8 |
>
> 중간에서는 협곡에만 136 · 155ms 멈칫이 하나씩 섞여 평균이 도심과 같아진다(협곡 10.6 · 11.1, 도심 10.8 · 10.6). 아래 「7단계에서 고칠 멈춤」으로 보인다 → **7단계에서 이것부터 고치고 평균도 다시 견준다.**
>
> 아직 모자란 것: **헤어핀 끝의 둥근 바위**(진행거리 2,070 ~ 2,120m의 왼쪽)는 무늬가 녹은 듯 뭉개져 보인다. 낮에도 그렇고 새 투광등 때문에 밤에도 눈에 띈다 — 벽 그림을 다시 구워야 하는 일이라 남겼다(7단계에서 함께 고치자고 관문 ③에 적었다) · 빗길을 시속 160km쯤으로 달리면 차 옆에 옅은 띠가 희미하게 보인다 · 멈춘 그림으로만 살폈다(차 밑 반사만 이어진 24프레임의 흔들림을 쟀다) · 중간과 낮은 품질은 여덟에서 열다섯 장면만 봤다 · 윈도우 · 저사양 PC는 보지 못했다.
>
> 6단계에서 알게 된 것
> - `shots.mjs`는 가끔 한 프레임 어긋나 찍는다(같은 빌드끼리도 평균 2~10). 차이가 크면 `align`으로 앞뒤 프레임과 견준다.
> - 찍는 도중에 소스를 고치면 개발 서버가 새로 고쳐 그림이 섞인다 → `pose.mjs`가 새로 고침 신호를 막는다. 고친 것은 다음에 띄운 페이지부터 들어간다.
> - 반사맵과 하늘을 만지면 밤만이 아니라 노을의 그늘도 달라진다. 승인본과 같은 자리의 평균 밝기를 견준다.
> - 노면의 반사는 지난 프레임의 것이라, 반사에 관한 시험은 차와 카메라를 함께 움직이며 몇 프레임을 그려야 실제 문제가 나온다(`ssr.browser.test.ts` `lit`). 세워 두고 보면 원인을 잘못 짚는다.
> - 랜딩 사진: 사용자가 「람보르기니는 랜딩에 자주 나오지 않나」라고 해 다시 제안했다(8장 참고). 목록은 `landing-shots.json`, 큰 그림은 `.shots/s6-landing/`. 내리막에 막 놓은 차는 20~40cm 떠 있다 → 1초쯤(`n: 78`) 달린 뒤 찍는다.
>
> **7단계에서 고칠 멈춤**: 주소로 바로 달리면 상대 차가 처음 화면에 드는 순간 0.1~0.35초 멈춘다(중간 품질에서 가장 길다). 차 재질의 셰이더를 그 자리에서 짓는다(`linkProgram` 바로 뒤 `getProgramInfoLog`가 하나에 150~235ms) — 미리 지은 것과 셰이더 열쇠가 달라진 것이다. 해안도 0.1초쯤 멈추지만 거기서는 미리 지어 둔 것을 기다릴 뿐이다. 미리 짓는 때와 조명이 붙는 때의 앞뒤부터 본다.
>
> **이어 가는 법**
> 1. `git fetch origin` 뒤 새것을 합친다(`5bb6d39d`까지는 합쳤다. 2026-12-26에 PR #58 · #59 `0e8aff29` — 랜딩 조작법 사진과 그 배포 기록 — 이 새로 들어왔고 아직 합치지 않았다. `fix/scene-double-draw`는 7.0을 본다).
> 2. 7 → 8 → 9. 7단계의 할 일 · 지금 모습 · 겹치는 다른 브랜치는 본문 7장에 풀어 썼다. 푸시 · PR · 병합은 그때마다 묻는다.
> 3. 지금 실패하는 시험(모두 서킷이 넷이 되어 생긴 것, 2단계부터 있었다 — 8단계에서 고친다): 단위 둘(`site/auth.test.ts` · `site/tracklen.test.ts`), **브라우저 44개**(`src/ui/menu/screens/`의 `records` · `setup` · `roomSetup.browser.test.ts`). 뒤의 것에는 기대값만이 아니라 진짜 배치 문제가 들어 있다 — 낮은 창(1280×650 등)에서 트랙 카드가 칸을 넘고 출발 줄이 조작 안내 줄과 겹친다. 이 목록 밖의 실패는 새로 생긴 것이다.
>
> **쓰던 도구**
> - 굽기: 위의 `canyon.mjs`. 지금 파일은 한 번에 구운 것이라 서로 맞다.
> - 찍기: `npx vite --config vite.agent.config.ts --port 5188 --strictPort`를 띄우고 `node docs/plans/2026-12-25-landing-photos/pose.mjs docs/plans/2026-12-25-canyon-track/gate-shots.json .shots/<폴더> --big [--only day-tower,court] [--quality low]`. 카메라 값은 승인한 시험 그림(`game-render/`)과 같고, `view` · `court` · `organ`은 실제 사진(`.assets-cache/canyon/ref/r10.jpg` · `pd/f27.jpg` · `pd2/full/b3.jpg`)과 견주는 자리다.
> - 속도: `npx vite build --mode perf --outDir dist-perf && npx vite preview --outDir dist-perf --port 4174 --strictPort` 뒤 `caffeinate -i node scripts/perf/profile.mjs --switches noop --serial-ab 1000 --record 6000 --warm 6000 --quality high --scenes cityDay,canyonDay,coastDay,canyonDay,cityDay`. 다른 무거운 일과 같이 돌리지 않는다.
> - 멈춤 찾기: `docs/plans/2026-12-25-canyon-track/hitch.mjs`.
> - 관문 페이지: 이 워크트리의 `.shots/gate1/`(커밋 안 함 — `build.py`가 그림을, `page.py`가 글을 만들고 `view.mjs`가 두 크기로 확인한다). 관문 ②는 `.shots/gate2/`(같은 짜임, 원래 크기는 `raw4/`)이고, 관문 ③의 「전」 그림은 그 `raw4/`다. 승인본 ①의 원래 크기는 `.shots/final/`.
> - 실험대: `docs/plans/2026-12-25-canyon-track/bench.mjs`(게임을 띄워 둔 채 자리 · 조건 · 값을 바꿔 가며 한 장에 1~2초로 찍는다. 첫 주석에 쓰는 법).
> - 견주기: `docs/plans/2026-12-25-canyon-track/crop.mjs`(원래 크기로 맞대기) · `sheet.mjs`(한눈에). 5단계에서 쓴 자리는 `stage5-shots.json`.
> - 구멍 찾기: `node docs/plans/2026-12-25-canyon-track/holes.mjs .shots/<폴더> --every 30 --part 0/3`(셋을 같이 돌린다. 속도선이 하늘을 가른 것도 세므로 나온 그림은 눈으로 본다).

**Goal:** 유타 아치스 국립공원의 실제 지형 위를 달리는 네 번째 서킷 「레드 캐니언 서킷」(`canyon`)을, 지금 서킷보다 느리지 않게 그리고 차와 한 화면으로 보이게 만든다.

**Architecture:** 시뮬레이션은 코스 데이터만 더한다(`SIM_VERSION` 4 그대로). 땅과 절벽의 모양은 USGS 레이저 원본 점에서, 절벽의 무늬는 저작권이 풀린 실제 사진에서 뽑아 **미리 굽는다**. 게임은 구운 색·노멀·그늘 높이를 한 번씩만 읽고, 해·하늘빛·안개·노출은 다른 재질과 똑같이 게임 것을 받는다.

**Tech Stack:** TypeScript · three r186 · Vite · vitest(unit/browser/slow/engines) · Playwright · sharp · meshoptimizer(있음) · Node 24(`.ts` 직접 실행) + `worker_threads`. **새 개발 의존성 하나**: `laz-perf` 0.0.7(점 구름 풀기, Apache-2.0).

설계: [`2026-12-25-canyon-track-design.md`](2026-12-25-canyon-track-design.md)(이하 「설계」. 우선하는 차례는 맨 위 「현재 상태」 → 설계 → 이 문서의 본문). 시험 코드 `2026-12-25-canyon-track/spike/`는 방법만 참고한다. 바로 앞 서킷의 과정은 [`2026-12-23-alpine-track.md`](2026-12-23-alpine-track.md).

---

## 우선순위 (사용자, 2026-12-25)

1. 사실성과 현실감이 아주 높아야 한다.
2. 차와 배경이 한 화면, 한 빛으로 보여야 한다.
3. 게임이 느려지면 안 된다 — 같은 날 번갈아 잰 도심·해안보다 느리면 합치지 않는다.

화질이나 해상도를 낮춰서 속도나 용량을 맞추지 않는다.

## 모든 작업의 완료 조건

1. **TDD**: 시험 먼저(실패 확인) → 최소 구현 → 통과 → 다듬기. 픽셀은 스크린샷으로 직접 본다.
2. **세 서킷은 그대로**: 공용 코드를 만지면 `scripts/perf/shots.mjs`로 전후 화면을 견준다(평균 차이 0.5/255 미만). 알프스는 사용자가 허락한 두 가지(물보라 · 눈보라의 밝기, 빗길의 차 밑)가 6단계에서 바뀌었으니, 이제 알프스의 「전」은 main이 아니라 이 브랜치의 6단계 끝(`cbcdd6a1`) 빌드다.
3. **굽는 계산은 순수 함수**(`src/render/track/scenery/canyon/bake/*.ts`, 서로 `.ts`를 붙여 가져온다). 게임 묶음에 들어가지 않는다.
4. **원본은 메인 체크아웃의 `.assets-cache/canyon/`에만.** 워크트리의 `.assets-cache`는 그 폴더로 가는 심볼릭 링크다(gitignore). 커밋하는 것은 `public/assets/canyon/`과 메타 JSON.
5. **커밋**: 한국어 `type: 요약`(35자 이내), `git add`는 파일을 하나씩(`vitest.agent.config.ts`를 넣지 않는다). 푸시 · PR 병합 · 배포는 그때마다 사용자 승인.
6. **명령**(워크트리 루트에서): 단위 `npx vitest run --project unit <파일>` · 브라우저 `npx vitest run --config vitest.agent.config.ts --project browser <파일>` · 타입 `npm run typecheck` · 개발 서버 `npx vite --config vite.agent.config.ts --port 5188 --strictPort`(5173 · 4173 금지).
7. 속도는 **같은 날 같은 빌드에서 네 서킷을 번갈아** 잰다(`scripts/perf/profile.mjs`, 다른 작업이 없는 틈).
8. 단계를 시작할 때마다 `git fetch origin && git log --oneline HEAD..origin/main`을 보고, 새것이 있으면 합친다.

## 설계를 구현으로 옮기며 정한 것

| 설계 | 이 계획 | 까닭 |
|---|---|---|
| 벽을 마주 보는 조각으로 펴서 굽는다 | **삼각형을 면 방향으로 모아 조각을 만든다**(`bake/patches.ts`). 알프스의 `charts.ts`는 위에서 본 네모를 쓴다 | 수직 벽은 위에서 보면 선이라 네모로 나눌 수 없다 |
| 노멀을 굽는다 | 꼭짓점 노멀에서 식으로 만드는 축(`bake/frame.ts`) 위의 기울기 두 값(BC5). 굽는 쪽과 셰이더가 같은 식을 쓴다 | 접선 속성이 필요 없고, 전조등·투광등도 요철을 받는다 |
| 무늬를 되풀이 없이 섞는다 | **사진 조각을 벽에 겹쳐 붙인다**(`bake/decals.ts`): 조각마다 그 자리의 벽을 정면으로 비추고, 가장자리는 들쭉날쭉한 좁은 경계로 잇는다. 세로 자리는 벽의 아래·가운데·위에 맞춘다 | 세계 좌표로 비추므로 텍스처 조각 경계에서도 무늬가 이어진다. 한 장을 반복해 까는 것보다 되풀이가 훨씬 덜 보인다 |
| 사진 조각 셋 | 붙이기 전에 **퍼블릭 도메인·CC0 사진을 더 찾아 열 조각 이상**으로 | 0.63km²에 셋이면 한 화면에 같은 금이 여러 번 보인다 |
| 하늘이 보이는 정도 | 꼭짓점에 1바이트 | 텍스처 읽기를 늘리지 않는다. 가는 틈의 그늘은 색에 굽는다 |
| 절벽·땅 | 메시 하나에서 갈라 **절벽(조각 그림)과 땅(위에서 본 그림)** 두 재질. 만나는 띠는 같은 색 함수로 굽는다 | 땅까지 조각으로 펴면 그림이 두 배가 된다 |

---

# 1. 차 모델 압축 · 버퍼 누적 (별도 PR — `feat/car-pack`)

### Task 1.1: 서킷을 바꿀 때 남는 버퍼

원인(2026-12-25 확인): 살아남은 버퍼가 **모두 `InstancedMesh`의 `instanceMatrix`·`instanceColor`**다(가로등·옥상·관중·깃발·가로수·방파석·반사 프로브의 차 대역). three는 이 둘을 지오메트리가 아니라 그 메시의 `dispose()`에서만 지운다. 높음 품질에서 한 바퀴(알프스 → 도심 → 해안) 돌 때마다 약 44개·1.5MB가 남는다.

**Files:** Modify `src/render/track/trackScene.ts`(dispose) · `src/render/env/reflectionProbe.ts`(dispose) · `src/render/track/scenery/alpine/index.ts`(같은 일을 따로 하던 줄 제거). Test `src/app/trackSwap.browser.slow.test.ts` · `src/render/env/reflectionProbe.browser.test.ts`.

**Step 1 — 실패하는 시험.** 살아 있는 GL 버퍼를 세는 도구를 시험에 넣고, 왕복 뒤 수가 처음과 같은지 본다.

```ts
/** 이 화면의 살아 있는 GPU 버퍼 수(three의 info에는 없다: 자리 버퍼는 지오메트리로 세지 않는다). */
function countBuffers(gl: WebGL2RenderingContext): () => number {
  const live = new Set<WebGLBuffer>();
  const { createBuffer, deleteBuffer } = gl;
  gl.createBuffer = () => { const b = createBuffer.call(gl); live.add(b); return b; };
  gl.deleteBuffer = (b) => { if (b) live.delete(b); deleteBuffer.call(gl, b); };
  return () => live.size;
}
```

**Step 2** `npx vitest run --config vitest.agent.config.ts --project browser-slow src/app/trackSwap.browser.slow.test.ts -t 도심` → FAIL(버퍼가 는다).

**Step 3 — 구현**

```ts
// trackScene.ts dispose() 맨 앞
// 자리·색 버퍼는 three가 InstancedMesh의 dispose에서만 지운다(지오메트리를 버려도 GPU에 남는다).
group.traverse((o) => { if (o instanceof InstancedMesh) o.dispose(); });
```

프로브는 `this.proxies?.dispose()`.

**Step 4** 통과. `spike/swap-leak.mjs`와 같은 방법으로 높음 품질 열두 번 왕복 → 버퍼 수가 처음 값으로 돌아온다. **Step 5** 커밋 `fix: 서킷을 바꿀 때 남던 버퍼 정리`.

### Task 1.2: 압축 풀기를 함께 쓰는 곳으로 — `src/render/core/packed.ts`

**Files:** Create `src/render/core/packed.ts` · `packed.test.ts`. Modify `src/render/track/scenery/alpine/meshCodec.ts`(`inflate` 제거) · `alpine/index.ts` · `meshCodec.test.ts`.

```ts
/** deflate(zlib)로 담은 것을 푼다. 브라우저에 풀기 기능이 없으면(사파리 16.3·파이어폭스 112까지) three에 든 fflate로. */
export async function inflate(body: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<Uint8Array<ArrayBuffer>>
/** 받아서 푼다. onProgress = 받은 몫(0~1), 서버가 크기를 알려 주지 않으면 부르지 않는다. 같은 파일을 한꺼번에 물으면 한 번만 받는다. */
export function fetchPacked(url: string, onProgress?: (done: number) => void): Promise<ArrayBuffer>
```

시험: 풀면 바이트까지 같다 · `DecompressionStream`이 없어도 같다 · 받은 몫이 0에서 1로 늘기만 한다 · 404와 깨진 자료는 거절한다(그다음 요청은 다시 받는다) · 동시에 둘이 물으면 `fetch`는 한 번. 커밋 `refactor: 압축 풀기를 공용으로 분리`.

### Task 1.3: 차 12종 담기

**Files:** Create `src/data/carFiles.ts`(`carModelFile(id)` = `assets/cars/<id>.glb.z`) · `src/data/carPacks.json`(차마다 푼 크기와 SHA-256) · `src/data/carPacks.test.ts`. Modify `scripts/assets/optimize-car.mjs`(출력이 `.glb.z`면 deflate 9로 담고 `carPacks.json`을 갱신, `--pack-only`는 이미 줄인 GLB를 담기만). Replace `public/assets/cars/<id>.glb` → `<id>.glb.z`.

시험: 12종 모두 푼 바이트의 SHA-256이 원본과 같다 · 합계가 25MB 아래다 · `.glb`가 남아 있지 않다. 원본 해시는 `git show origin/main:public/assets/cars/<id>.glb`에서 잰다. 커밋 `build: 차 모델 무손실 압축`.

### Task 1.4: 게임이 담은 모델을 읽는다

**Files:** Modify `src/render/car/carModels.ts` · `modelCar.ts`(`loadRig`) · `carModels.test.ts` · `src/data/stockPaints.test.ts` · `site/prefetch.ts` · `e2e/site.spec.ts` · `e2e/build.spec.ts` · 스크립트 첫 주석(`car-outlines`·`car-thumbs`·`optimize-car`) · `CLAUDE.md`.

- `fit.url`이 `.z`로 끝나면 `fetchPacked` → `loader.parseAsync`, 아니면(개발 모델) 지금처럼.
- three의 기본 로더 관리자(`pendingLoads.ts`가 본다)에 시작·끝을 알린다. 빠지면 서킷을 바꿀 때 가림막이 너무 일찍 걷힌다.
- 시험(브라우저): 담은 모델로 만든 차의 메시 수·재질 수가 전과 같다(`modelCar.browser.test.ts`가 이미 차마다 본다) · 진행률이 1까지 간다 · 못 받으면 거절한다.

커밋 `feat: 압축한 차 모델 읽기`.

### Task 1.5: 확인

| 볼 것 | 방법 | 기준 |
|---|---|---|
| 화면이 그대로 | `shots.mjs`로 main과 견줌(차 12종 썸네일 굽기 결과도) | 평균 차이 0.5/255 미만 |
| 올리는 양 | `npx vite build` 결과물 크기 전후 | 약 20MB 감소 |
| 첫 화면 시간 | `scripts/perf/trackLoad.mjs`를 전후 번갈아 | 느려지지 않는다 |
| 차를 넘길 때 멈칫 | 차고에서 12종을 넘기며 가장 긴 프레임 전후 | 늘지 않는다. 늘면 풀기를 워커로 |
| 옛 탭 | `.glb`가 404인 상태로 main 빌드를 열어 다른 차를 고른다 | 직접 만든 차체로 완주 |
| 시험 | 단위 · 브라우저 · 느린 시험 · E2E | 통과 |

코드 리뷰(`superpowers:requesting-code-review`) → **푸시와 PR은 사용자에게 묻는다.**

---

# 2. 코스 → 회색 땅에서 달리기

### Task 2.1: 코스 데이터와 시험

**Files:** Create `src/data/tracks/canyon.ts` · `canyonCourse.json`(설계 `course.json`의 `points` + 원점) · `canyon.test.ts`. Modify `types.ts`(`CanyonSceneryDef { kind: 'canyon' }`) · `index.ts`(차례 해안 · 협곡 · 알프스 · 도심).

시험(알프스와 같은 꼴): 길이 3.75~3.82km · 최소 반지름 33~40m · 겹침 0 · 20m 경사 ≤ 8% · 고저 차 85~95m · 출발 직선(200~440m) 곡률 ≤ 0.002·경사 ≤ 1.3% · 꼭대기 구심력 ≤ 중력의 65% · 길옆 노면 `dirt` · 레이싱 라인 최저 속도가 도심보다 높고 해안보다 낮다 · 제어점의 x·z가 `docs/plans/2026-12-25-canyon-track/course.json`과 같다(**코스 모양은 확정이다**).

좌표의 소수는 다시 계산하지 않는다(지문이 비트까지 본다).

### Task 2.2: 상대 차가 벽을 스치는 두 곳

진행거리 720~760m와 1,900~1,920m의 길옆을 6 → 8m로 넓힌다(제어점의 `runoffLeft`·`runoffRight`만, 중심선은 그대로). `src/sim/ai/canyonLap.slow.test.ts`를 먼저 쓴다: 시험 운전 12종 × 마름·젖음·눈과 상대 차 페이스 0.92의 12종 × 마름·젖음·눈이 **벽 접촉 0**. 넓힌 뒤에도 닿으면 그 자리만 1m씩 더 넓히고, 까닭을 이 문서에 적는다.

### Task 2.3: 기준 파일

`UPDATE_SIM_FINGERPRINT=1 UPDATE_SOLO_GOLDEN=1 …` → `UPDATE_ENGINE_GOLDEN=1 …`(한 줄 명령은 `src/sim/versionGuard.ts`). `git diff`로 **협곡 몫만 더해졌는지** 확인하고 `npm run test:engines`. `ROOM_RULES`를 하나 올리고 방 기준을 다시 만든다(협곡을 모르는 옛 탭 때문). 트랙이 셋이라고 적은 시험 가운데 깨지는 것만 고친다(메뉴·기록 화면·서버 한도는 8단계).

### Task 2.4: 실제 지형 배경의 공용 코드 — `scenery/land/`

`git mv`로 옮긴다: `atlas`·`atlas.worker`·`atlasPool` · `floodlights` · `hillShade` · `veil` · `rail` · `spareLand` · `meshCodec`(+ 각 시험), `shadedSunBegin`(`ground.ts`에서). 받기·기다리기·다시 묻기(`alpine/index.ts`의 `grab`·`within`·`hold`·`stand`)는 `land/loading.ts`로 떼고 시험을 먼저 쓴다(끊기면 한 번 더 · 상한이 지나면 온 것으로 · 버리면 멈춤). `spareLand`는 땅의 색을, `floodlights`는 등주 자리를 인자로 받는다. **알프스 화면이 옮기기 전후로 같은지** `shots.mjs`(낮·노을·밤·비)로 견준다.

### Task 2.5: 회색(붉은 흙) 땅에서 달리기

`trackScene.ts`의 알프스 분기와 `Game.ts`의 프로브 거리(`kind === 'alpine'`)를 「실제 지형 배경」으로 넓히고, `scenery/canyon/index.ts`가 우선 `spareLand`의 땅·가드레일·관중석·출발 게이트로 선다. `?track=canyon`으로 한 바퀴 완주, 화면 한 장 확인.

---

# 3. 레이저 점 → 바위 → 메시, 먼 땅

굽기 실행 `node scripts/assets/canyon.mjs <단계…>`. 중간 결과는 `.assets-cache/canyon/work/`. 저장·일꾼 도구는 `alps/store.mjs`·`workers.mjs`를 같이 쓰게 `scripts/assets/land/`로 옮긴다.

| 단계 | 하는 일 | 순수 함수(시험) |
|---|---|---|
| `fetch` | EPT 점 구름(코스 둘레는 가장 촘촘히, 먼 탑은 1m 간격 깊이까지) · 1m/4m 지형 · NAIP · 사진 · 스캔 | `bake/ept.ts`: 네모에 걸친 조각 고르기 · 웹 메르카토르 ↔ UTM 12N 왕복 오차 < 1cm(Karney 급수) |
| `surface` | 점 → 0.5m 칸의 가장 높은 점 → 8m 넘는 덩어리만 바위로 되살리기 | `bake/restore.ts`: 5m 나무는 지우고 8m 탑은 남긴다 · 외톨이 점은 버린다 · 되살린 가장자리가 매끄럽다 |
| `grade` | 도로에 맞춰 깎고 돋우기(벽 바깥 9m까지만), 얇은 층의 턱, 층 경계면(`contact`) | `bake/grade.ts`: 도로·길옆 위로 땅이 올라오지 않는다 · 9m 밖 절벽은 한 칸도 바뀌지 않는다 · 턱은 경계면 아래 띠에만 |
| `view` | 코스에서 보이는 곳과 화면 한 칸의 크기(알프스 `viewshed` 그대로) | 있음 |
| `mesh` | 부피에서 등위면 → 줄이기 → 절벽·땅 가르기 → 단계 셋(`full`·`lite`·`probe`) | `bake/isosurface.ts`: 수직 벽에 1m마다 꼭짓점 · 열린 변은 상자 가장자리뿐 · 위상이 닫혀 있다. `bake/reduce.ts`: 칸 경계에 틈이 없다 · 길에서 가까울수록 촘촘 |
| `far` | 코스 밖 땅(9km까지)과 먼 바위탑 | 탑의 폭 ÷ 높이가 점 구름과 ±15% — 피라미드가 아니다 |

- 줄이기는 `meshoptimizer`(있음). 한 칸 안을 줄일 때 테두리를 잠그고, 반 칸 비킨 칸으로 한 번 더 돌려 테두리를 줄인다.
- 목표 삼각형: `full` 45만 · `lite` 13만 · `probe` 1.5만(먼 땅 포함). 화면 밖은 256m 칸으로 거른다.
- 확인: 회색 재질로 게임에 올려 `shots-day.json`·`shots-sunset-rain.json`의 여섯 자리와 실제 사진의 윤곽을 견준다.

---

# 4. 절벽·땅 굽기, 그늘, 반사광 → 관문 ①

### Task 4.1: 벽 사진 모으기

위키미디어 공용에서 퍼블릭 도메인·CC0만(원본 페이지에서 조건을 다시 확인하고 `credits.json`에 적는다). 정면에 가깝게 찍힌 사암 벽을 네모로 잘라 원근을 편다 → 햇빛의 큰 얼룩을 나눠 없앤다 → 눈으로 하나씩 본다. 매끈한 벽 6 · 금이 많은 벽 3 · 꼭대기 2 · 발치의 얇은 층 2를 목표로 한다.

### Task 4.2: 조각 펴기 — `bake/patches.ts` · `bake/frame.ts`

```ts
export interface Patch { axis: V3; u: V3; v: V3; u0: number; v0: number; texel: number; w: number; h: number; layer: number; px: number; py: number; tris: Uint32Array }
export function planPatches(mesh: Mesh, need: Float32Array, o: { maxPixels: number; pad: number; finest: number }): Patch[]
export function wallFrame(n: V3): [V3, V3]   // 꼭짓점 노멀 → 기울기의 두 축. 셰이더(WALL_FRAME)와 같은 식
```

시험: 모든 삼각형이 정확히 한 조각에 든다 · 조각 안에서 겹치지 않는다(칸마다 한 번) · 축과의 각이 60° 안 · 촘촘함이 필요한 값 이상 · 층에 겹치지 않게 채워진다 · `wallFrame`은 위를 보는 면에서도 끊기지 않고 GLSL과 값이 같다(브라우저 시험).

### Task 4.3: 벽의 색과 요철 — `bake/decals.ts` · `bake/wall.ts`

- 사진 조각을 벽에 겹쳐 붙인다(위 표). 자리는 푸아송 원반, 방향은 그 둘레 벽의 평균, 좌우 뒤집기·크기 ±15%.
- 가까운 결(13m 사진)·발치의 얇은 층(`cliff_side`)·물 자국의 큰 얼룩은 같은 함수에서 더한다. 요철은 사진의 밝기에서.
- 깎은 벽(협곡 입구)에는 턱과 갈라진 틈을 메시와 노멀 모두에 넣는다.
- 시험: 어느 점에서도 덮인다 · 조각 경계에서 값이 튀지 않는다(이웃 칸 차이의 상한) · 같은 사진 자리가 60m 안에 두 번 나오지 않는다 · 평균색이 기준 색과 ±3%.

### Task 4.4: 땅의 색 — `bake/soil.ts`

NAIP의 그림자를 걷고 덤불·옛 도로를 지워 메운다(알프스 `fill.ts`). 붉은 흙으로 맞춘다. 덤불 자리 목록은 5단계가 쓴다. 시험: 그늘 경계 줄의 단차 ≤ 5% · 지운 자리의 색이 둘레와 ±4%.

### Task 4.5: 그늘 높이와 하늘 — `bake/shade.ts`

시간대마다 「이 높이 아래는 그늘」 한 장(낮 1m·노을 2m 칸, 16비트), 꼭짓점의 하늘이 보이는 정도. 시험: 높이 h인 벽의 그늘 길이 = h ÷ tan(고도) ±1칸 · 해를 마주 보는 벽은 볕 · 평지의 하늘 = 1, 좁은 협곡 바닥은 해석값 ±5%.

### Task 4.6: 게임에 넣기 — `cliffs.ts` · `ground.ts` · `shade.ts`

- 절벽: 색 1 + 노멀 1 + 그늘 1, 60m 안에서만 결 1. 땅: 색 1 + 그늘 1, 가까이서 결 1~2.
- 붉은 반사광(하늘이 덜 보일수록) · 젖음 · 눈(평평한 곳과 턱에만) · 안개(`veil`).
- 차·도로의 그늘은 `hillShade`와 투광등 그림의 G 채널(알프스와 같은 길).
- `TrackLook`: 낮 325°·노을 60°(고도 7°)·밤 330°, `countryside`.
- 반사 프로브·반사맵에 `probe` 메시.
- 브라우저 시험: 셰이더 오류 0 · 재질의 텍스처 읽기 상한 · 시간대를 바꿔도 프로그램 수 그대로 · 버리면 GPU 자원이 처음으로.

### Task 4.7: 내려받기

`src/data/canyonMeta.json` + 지문 시험 `canyonMeta.test.ts`(코스·부지·해 자리를 고치고 다시 굽지 않으면 실패하고 돌릴 단계를 알려 준다). 조건마다 12MB 이하.

### 관문 ① — 멈추고 보여 준다

1. **속도**: 덤불·바위 없이 직렬 일 ≤ 같은 때 도심의 92%(높음). 중간·낮음도 잰다.
2. **판정 넷**(설계 4-5): 능선과 탑이 실제 사진과 겹친다 · 되풀이와 늘어남이 없다 · 낮·노을·밤·비·눈 모두 차와 한 화면 · 벽 옆 5m에서도 뭉개지지 않는다.
3. 설계 4-5 「고칠 것」 표의 여섯 줄을 하나씩 확인한다(덤불은 5단계).
4. 아티팩트 한 장: 정할 것을 맨 위에 → 실제 사진과 같은 자리의 비교 → 승인한 시험 그림과 전후 → 모자란 점과 재지 못한 것. **승인한 시험 그림보다 못해 보이면 보여 주기 전에 고친다.**

---

# 5. 덤불·바위·모래 덮인 길가·먼지·먼 산맥 → 관문 ②

| Task | 무엇 | 시험 |
|---|---|---|
| 5.1 | 덤불 임포스터: `treeAtlas.mjs`로 회녹색 산쑥 · 마른 풀 · 짙은 향나무를 굽는다(가장 촘촘한 모델). 실제 자리(NAIP)에 세우고, 20m 안은 겹판. 알프스 `forest.ts`의 거리 단계·칸 나누기를 `land/`로 넓혀 쓴다 | 벽 3m 안에 없다 · 모든 덤불이 한 칸에 · 그리기 묶음 상한 |
| 5.2 | 바위: 큰 것 몇백 개만 메시, 나머지는 임포스터. 절벽 밑에 많고 들에는 드물게 | 도로·길옆을 침범하지 않는다 |
| 5.3 | 길가의 모래: 도로 재질에 가장자리 띠 하나(다른 서킷은 그대로) | 세 서킷 화면이 한 비트도 안 바뀐다 |
| 5.4 | 먼지: 길옆 흙을 밟으면 붉은 먼지(노면 색을 따른다) | 노면별 먼지 색 |
| 5.5 | 라살 산맥: 하늘에 붙이는 띠 그림. 실제 지형에서 능선을 뽑는다 | 방위·앙각이 지형과 ±0.2° |

**관문 ②**: 설계 6절 전부. 높음·중간·낮음에서 네 서킷을 번갈아 재어 **도심·해안보다 느리지 않다**(목표 도심의 95% 이하). 넘으면 작은 돌 → 먼 덤불 → 가까운 결 순으로 뺀다. 속도 숫자와 화면을 함께 보여 주고 멈춘다.

# 6. 시간대·날씨 열두 조합 → 관문 ③

목표: 낮 · 노을 · 밤 × 맑음 · 비 · 안개 · 눈, 열두 조합 모두에서 배경과 차가 한 화면, 한 빛으로 보인다. 지금까지는 맑은 낮 위주로 만들었고, 비·눈·안개는 낮의 협곡 한 곳만 봤다.

### 6.1 여덟 곳을 열두 조합으로 찍어 본다

카메라는 차 뒤에서 앞을 보는 게임 시점이다. 목록은 `2026-12-25-canyon-track/stage6-shots.json`, 그림 이름은 `<시간>-<날씨>-<곳>`(예 `night-rain-hairpin`).

| 곳 | 진행거리 | 보이는 것 |
|---|---|---|
| `start` | 422m | 출발 직선, 오른쪽 큰 절벽 |
| `entry` | 760m | 협곡 입구, 왼쪽 벽 바로 옆 |
| `gorge` | 960m | 협곡 속, 오른쪽 비탈과 첨탑 |
| `lower` | 1,500m | 협곡 아래쪽, 멀리 쌍둥이 바위탑 |
| `tower` | 1,780m | 바위탑으로 가는 굽이, 오른쪽 들판 |
| `hairpin` | 2,010m | 바위탑 헤어핀(가장 느린 곳), 정면에 바위탑 |
| `desert` | 2,560m | 트인 사막, 하늘 끝에 라살 산맥 |
| `east` | 3,060m | 동쪽 굽이, 노을에는 해를 마주 본다 |

개발 서버를 따로 띄워 두고(끝나면 끈다. 한 체크아웃에 하나만), 시간대 하나씩 네 날씨를 같이 찍는다. 조합 하나에 약 50초이고, 넷보다 많이 겹치지 않는다(자료가 덜 온 채 찍힐 수 있다). 명령 시간 제한은 5분쯤으로 넉넉히 준다.

```
npx vite --config vite.agent.config.ts --port 5188 --strictPort
```
```
D=docs/plans/2026-12-25-canyon-track; T=sunset        # T = day · sunset · night
for w in clear rain fog snow; do node docs/plans/2026-12-25-landing-photos/pose.mjs $D/stage6-shots.json .shots/s6-before --big --only "$T-$w-*" & done; wait
node $D/sheet.mjs .shots/s6-before/$T.jpg 4 640 360 .shots/s6-before/$T-{clear,rain,fog,snow}-*.jpg       # 한눈에
node $D/crop.mjs .shots/x.jpg 1 .shots/s6-before/sunset-clear-gorge.jpg:900,250,1500,600 .shots/s6-1/sunset-clear-gorge.jpg:900,250,1500,600   # 원래 크기로 맞대기
```

- **`.shots/s6-before`는 고치기 전의 모습이다. 여기에는 처음 한 번만 찍는다**(이미 `day-clear` · `night-clear` · `night-fog`가 들어 있다). 고친 뒤에는 `.shots/s6-1`, `.shots/s6-2`처럼 새 폴더에 찍는다. 도구가 있는 그림을 덮어쓰지 않고 멈춘다. 낮은 품질(`--quality low`)도 폴더를 따로 쓴다.
- 관문 ②의 `.shots/gate2/raw4/`는 카메라가 다르다. 그것과 견주려면 `gate-shots.json`과 `stage5-shots.json`을 새 폴더에 다시 찍는다.

조합마다 보는 것: 차와 벽 · 땅의 밝기와 색이 같은 빛에서 온 것처럼 보이는가 · 덤불과 바위가 벽과 같이 어두워지고 젖고 눈을 맞는가 · 먼지 · 연기 · 물보라가 땅의 색과 맞는가 · 먼 산맥과 하늘의 경계 · 길이 보여 달릴 수 있는가 · 구멍과 얼룩. 고칠 것을 표로 적고(곳 · 조합 · 무엇이 · 까닭 · 고침) 하나씩 고친 뒤 그 자리를 원래 크기로 다시 견준다.

> **공개된 세 서킷을 바꾸지 않는다.** 시간대 · 날씨의 빛은 같이 쓰는 코드가 많다. 특히 `src/data/conditions.ts`의 `COUNTRYSIDE_*`는 협곡과 알프스가 함께 쓰고, 그 시험은 범위만 보므로 알프스가 달라져도 시험은 통과한다. 협곡만 고칠 것은 `src/data/tracks/canyon.ts`의 `look`이나 `scenery/canyon/` 안에서 고친다. 공용 코드를 만졌으면 위 「모든 작업의 완료 조건」 2번대로 알프스 · 해안 · 도심의 전후 화면을 `scripts/perf/shots.mjs`로 견준다.

### 6.2 이미 알고 있는 것

- **바위탑 헤어핀에 투광등이 없다.** 투광등은 밤에 길을 비추는 큰 조명이다. 설계 5절은 출발 직선 · 협곡 입구 · 헤어핀에 세우기로 했는데, 지금은 관중석 지붕(진행거리 190~350m)과 기둥 여섯 개(5 · 45 · 84m = 언덕 S자 끝, 650 · 689 · 727m = 협곡 입구)뿐이다. `land/floodlights.ts`의 `HAIRPIN`이 반지름 62m보다 급하고 60m보다 길게 이어지는 굽이만 고르는데, 바위탑 헤어핀은 56m와 35m 두 굽이로 나뉘어 있다. 규칙을 바꿔 셈해 본 결과: `length`를 30으로 낮추면 헤어핀에 다섯 개(2008 · 2036 · 2064 · 2102 · 2137m)가 서고 **알프스는 그대로다**. `bridge`를 40으로 올려도 다섯 개가 서지만 알프스 기둥 다섯이 1~3m 옮겨 간다.
- **밤에 라살 산맥이 하늘보다 밝게 떠 보인다**(`night-clear-desert` · `night-clear-east` · 출발 직선에서 돌아본 쪽). 까닭은 아직 확인하지 않았다. 셈으로 어림하면 달빛보다 공기층의 색(`fogColor`)이 그쪽 하늘보다 밝은 탓이 커 보인다 — 산맥은 22km 떨어진 것처럼 옅어지므로 그 색을 절반쯤 받는다. 공기층은 알프스와 같이 쓰므로 `skyline.ts` 안에서 고친다.
- 흙먼지: 맑은 밤은 봤고 땅과 어울린다. 안개 낀 날의 밝기(`carFx.ts` `DUST_DULL`)는 어림값이고 보지 않았다. 비와 눈에는 먼지가 일지 않는다. 찍는 목록은 `stage6-dust.json`(`dust-<시간>-<날씨>-back` · `-front`).
- 한 번도 보지 않은 것: 노을과 밤의 비와 눈, 노을 안개, 낮은 품질의 노을과 밤.

### 6.3 랜딩 사진 후보

랜딩은 게임의 첫 소개 페이지다(`site/`). 이 서킷을 알리는 가로로 긴 띠 사진과 화면 갤러리에 쓸 후보를 열 장 안팎 찍는다. 시간대 · 날씨 · 장소 · 구도 · 차가 서로 다르게. 사용자는 차가 달리는 뒷모습의 영화 같은 구도를 좋아한다. 촬영 목록의 본보기는 `docs/plans/2026-12-25-landing-photos/shots.json`(같은 `pose.mjs`로 찍는다). `--big --width 3840`으로 찍으면 3840 × 2160이 나오고, 띠는 거기서 약 3.95:1(3840 × 972)로 잘라도 차와 바위탑이 살아 있어야 한다. 그림은 `.shots/s6-landing/`에 둔다. 고르는 것은 사용자가 하고, 랜딩에 넣는 일은 8단계다.

### 6.4 속도 다시 재기

위 「현재 상태」의 속도 명령으로 재고, 나온 글에서 「직렬」 줄의 **중앙값**으로 견준다. 세 품질의 맑은 낮은 `cityDay` · `canyonDay` · `coastDay` · `alpine`, 높음의 밤비는 `city` · `canyonRain`, 노을은 `coast` · `canyonSunset`. 맑은 밤(`canyonNight`)은 견줄 다른 서킷 장면이 없으니 협곡의 낮 · 밤비보다 느리지 않은지만 본다. 도심 · 해안보다 느리면 원인을 찾아 줄인다(해상도와 화질은 낮추지 않는다).

### 관문 ③ — 멈추고 보여 준다

관문은 사용자에게 화면을 보여 주고 승인받기 전에는 넘어가지 않는 지점이다. 아티팩트 한 장에: 정할 것(이대로 7단계로 갈지 · 랜딩 사진 고르기)을 맨 위에 → 열두 조합(조합마다 한두 장, 모두 스무 장 안팎) → 고친 것의 전후 → 랜딩 후보 → 속도 → 모자란 점.

만드는 법: `.shots/gate3/`에 관문 ②의 도구를 베껴 두었다(관문 ②의 페이지 `.shots/gate2/`는 승인본이니 건드리지 않는다). `build.py`가 그림을 줄여 `img/`에 넣고 `sizes.json`을 쓰고 → `page.py`가 `index.html`을 만들고 → `node .shots/gate3/view.mjs`가 컴퓨터와 휴대폰 크기로 확인한다. 안의 그림 목록과 글은 관문 ②의 것이니 바꿔 쓴다. 올릴 때는 claude-artifacts의 `publish_files`에 `index.html`과 페이지가 쓰는 `img/*.jpg`를 함께 준다.

# 7. 멈칫 · 둥근 바위 · 로딩 · 출발 전 영상 · 메뉴 구도 → 관문 ④

목표: 이 서킷을 고르고, 기다리고, 출발하는 동안에도 협곡이 제대로 보이고 멈칫하지 않는다. 바로 앞 서킷은 [`2026-12-23-alpine-track.md`](2026-12-23-alpine-track.md) 「# G」에서 같은 일을 했다(기록 화면 G7은 여기서는 8장이다).

지금 모습(2026-12-26, 고치기 전 그림 `.shots/s7-now/`):

| | 지금 |
|---|---|
| 달리는 중 | 중간 품질에서 0.14 ~ 0.15초 멈칫이 하나씩 있다. 도심 · 해안 · 알프스는 같은 때 없었다 |
| 처음 불러오기 | 첫 화면이 밝아지기까지 3.2 · 3.9초. 해안 2.6 · 2.8, 알프스 2.3 · 2.4, 도심 2.6 · 2.6(이 맥, 두 번씩, 다른 작업이 돌던 중이라 어림) |
| 서킷 바꾸기 | 재지 않았다 |
| 자료를 못 받았을 때 | `LateLoads`로 만들어 두었고 `canyon.browser.test.ts`가 본다(끊김 · 늦음). 고를 때마다의 화면은 보지 않았다 |
| 출발 전 영상 | 출발선 위에서만 돈다. 협곡이 한 번도 나오지 않는다(`introAerial` 없음) |
| 메뉴 배경 | 타이틀 · 메인 · 차고는 피트 건물, 설정은 아스팔트만 보인다. 레이스 설정은 절벽이 잘 보인다(`TRACK_SHOTS`에 `canyon` 없음) |

### 7.0 먼저: 다른 브랜치와 겹친다

`fix/scene-double-draw`(워크트리 `.claude/worktrees/scene-double-draw`, 다른 세션이 하는 일, 2026-12-26에 아직 main에 없다)가 **장면이 열리는 때**(늦게 붙는 그림까지 센다)와 **서킷 · 날씨를 바꿀 때의 번쩍임**을 고친다. 이 브랜치와 같은 파일을 고쳤다: `Game.ts` · `environment.ts` · `trackScene.ts` · `alpine/index.ts` · `precipitation.ts`(와 시험).

- 시작할 때 `git fetch origin` 뒤 main에 들어왔는지 본다. 들어왔으면 7.1보다 먼저 합치고, 협곡의 그림 받기(`canyon/index.ts` · `cliffs` · `soil` · `brush` · `skyline`)도 그 규칙을 따르게 한다.
- 아직이면 7.1 · 7.2 · 7.4 · 7.5를 먼저 하고 **7.3은 그 뒤로 미룬다**. 그쪽 워크트리는 읽기만 한다.
- 합친 뒤에는 6단계에서 고친 것(물보라의 빛 · 등 끄고 굽는 반사맵 · 차 밑 반사)이 살아 있는지 시험과 `night-rain-gorge` · `night-clear-lower`(`stage6-shots.json`) 두 자리로 본다.

### 7.1 멈칫 — 속도의 합격 기준에 걸린다

- 아는 것은 위 「현재 상태」의 「7단계에서 고칠 멈춤」. 찾는 도구는 `hitch.mjs`(측정 빌드에서 새로 짓는 셰이더의 이름과 막힌 시각을 적는다). 까닭을 먼저 확인하고 고친다.
- 합격: 세 품질에서 협곡의 가장 긴 프레임이 같은 때 잰 도심 · 해안보다 길지 않고, **평균도** 도심 · 해안보다 느리지 않다(지금 중간의 평균은 협곡 10.8, 도심 10.7ms).

### 7.2 헤어핀 끝의 둥근 바위

- 진행거리 2,070 ~ 2,120m의 왼쪽(정면) 바위와 그 아래 턱의 무늬가 녹은 밀랍처럼 뭉개져 있다. 낮에도 그렇다. 새 투광등이 옆에서 비춰 밤에 더 눈에 띈다. 보기: `bench.mjs`로 `s: 2090, v: 30, cam: 'l'`, 낮 맑음과 밤 맑음.
- 까닭은 확인하지 않았다. 볼 곳: 사진 조각을 둥근 면에 감는 `bake/decals.ts`(`wrapped`), 조각의 촘촘함(`bake/patches.ts` — 이 바위에 몇 cm가 돌아갔나), 밝기에서 기울기를 어림하는 `land/relief.ts`(뭉갠 무늬를 요철로 키우는지).
- 벽 그림을 다시 구우면 모든 벽이 바뀔 수 있다 → 구운 뒤 승인본(`.shots/s6-2/` · `.shots/gate2/raw4/`)과 여덟 곳을 원래 크기로 맞댄다. 받는 양은 상한 12MB(지금 11.33MB)이고 `canyonMeta.test.ts`가 본다.

### 7.3 처음 불러오기와 서킷 바꾸기

- 재기: `scripts/perf/trackLoad.mjs`(첫 주석에 쓰는 법). 서킷 목록 `TRACKS`가 셋이라 바꾸기(`--mode swap`)는 엉뚱한 칸을 누른다 → 메뉴 순서(해안 · 협곡 · 알프스 · 도심)대로 넷으로 고친다. 「알프스 전용 MB」 칸도 서킷마다로.
- 협곡이 다른 서킷보다 늦게 밝아지는 까닭(받기 · 풀기 · 셰이더 준비 가운데 무엇인지)을 재서 줄인다. 화질을 낮춰 맞추지 않는다.
- 시험: `trackSwap.browser.slow.test.ts`에 협곡(왕복 뒤 GPU 자원이 돌아온다). 네 서킷을 열두 번 왕복해도 늘지 않는다. 자료를 못 받았을 때의 화면을 한 번씩 눈으로 본다.

### 7.4 출발 전 영상 첫 컷 — `src/data/tracks/canyon.ts` `introAerial`

- 설계: 남쪽 사막 위에서 협곡 속으로. 약 3.4초이고 그 뒤 지금의 드론 컷으로 이어진다. 안개 낀 날은 뺀다(`blind`).
- **함정: 이 서킷의 땅 · 벽 · 덤불 · 바위는 코스에서 보이는 것만 구웠다.** 구울 때 본 눈은 길 위 1.7m, 그리고 14m · 32m 높이뿐이다(`scripts/assets/canyon/mesh.mjs` `eyes()`). 그보다 높거나 코스를 벗어난 카메라에는 구멍이 보일 수 있다 → 길을 그 안에서 고르거나, 카메라 길을 `eyes()`에 넣고 처음부터 다시 굽는다(`mesh`부터 약 6분, 받는 양을 다시 본다). 구멍은 `holes.mjs`와 눈으로 찾는다.
- 시험: `alpine/intro.test.ts`처럼 카메라가 바위 · 땅 · 구조물에서 떨어져 있는지 구운 높이로 본다. 열두 조합에서 한 번씩 눈으로 본다.

### 7.5 메뉴 구도 — `src/app/menuStage.ts` `TRACK_SHOTS`

- 타이틀 · 메인 · 차고에서 절벽이 보이게, 글만 읽는 화면은 같은 풍경을 흐리게. 본보기는 알프스의 값과 `menuStageAlpine.test.ts`. 왼쪽 목록과 오른쪽 아래 카드 자리는 비운다(1920×1080 · 1280×720에서).
- 화면을 바꾸면 `CLAUDE.md`의 규칙대로 UI/UX 검토를 따로 받고, 지적은 따져서 타당한 것만 넣는다.

### 관문 ④ — 멈추고 보여 준다

아티팩트 한 장: 정할 것(이대로 8단계로 갈지) → 출발 전 영상(몇 순간을 이어 붙인 그림이나 짧은 영상) → 메뉴 배경 전후 → 둥근 바위 전후 → 처음 불러오기 · 서킷 바꾸기 시간 → 달리는 속도(가운데 값과 평균, 가장 긴 멈칫) → 모자란 점. 만드는 법과 모양은 `.shots/gate3/`(`build.py` · `page.py` · `view.mjs` — 관문 ③의 승인본이니 새 폴더에 베껴 쓴다).

# 8. 기록 화면 · 서버 한도 · 랜딩 · 문서

- **방향키 이동부터**: 트랙이 넷이면 고르기가 두 줄이 된다. ↓가 다음 항목이 아니라 둘째 줄을 고르게 되는 문제를 먼저 정한다. 기록 화면은 1920×1080에 넷이 스크롤 없이. UI/UX 검토를 따로 받는다.
- 서버: 144판 → 기록 올리기 선수 200 · 주소 600번/시간(`server/limits.test.ts`). 다 찬 두 계정으로 `freeSpace`가 실제로 비우는지 본다.
- 랜딩: 서킷 띠 · 내 기록 표 · 버그 제보 목록 · 소식 · `llms.txt` · README · `CLAUDE.md`. main을 먼저 합친다.
- 랜딩 사진(2026-12-26에 다시 제안 — <https://claude.ai/artifact/2XuWFGut2jsHTEqSn3LMgC>, **답을 아직 듣지 못했다. 넣기 전에 확인한다**): 띠는 A(노을, 바위탑 앞의 파란 머스탱) · B(해를 향해) · C(쌍둥이 바위탑) 가운데 A를 권했다. 갤러리는 람보르기니(`day-lambo-front`) 자리에 D(밤의 페라리), 하나 더해 E(한낮의 민트색 타이칸). 까닭: 람보르기니는 첫 화면 · 조작법 · 갤러리에서 세 번 주인공이고, 머스탱 · 페라리 · 타이칸은 한 번도 없었다.
  - 그림은 `.shots/s6-landing/A-…` ~ `E-…`(띠 3840 × 2160, 갤러리 2560 × 1440), 찍는 값은 `landing-shots.json`의 앞 다섯. 띠는 3840 × 972로 자른다(위에서부터 A 620 · B 640 · C 600px).
  - 시험 삼아 끼워 본 값: 알프스 띠와 같은 높이, `object-position` 컴퓨터 `50% 45%` · 휴대폰 `42% 45%`. 원본은 관례대로 메인 체크아웃의 `docs/screenshots/landing/`에 두고(커밋 안 함) `scripts/site/images.mjs`의 `JOBS`에 더한다.

# 9. 전체 시험 · 리뷰 · 속도 → PR

단위 · 브라우저 · 느린 시험 · 엔진 · E2E · 방 서버. 코드 리뷰, UI/UX 검토. 네 서킷 × 세 품질 속도 비교. 올리는 양(`npm run build:vercel`은 메인 체크아웃에서만). **푸시 · 병합 · 배포는 각각 사용자 승인.**

---

## 위험과 대비

설계 13절에 더해:

| 위험 | 대비 |
|---|---|
| 사진 조각의 경계가 벽에 줄로 보인다 | 경계를 사진의 어두운 금을 따라 자른다. 그래도 보이면 넓은 색은 넓게, 잔결은 좁게 섞는다(두 단계 섞기) |
| 줄인 메시의 윤곽이 뾰족하게 각진다 | 하늘과 만나는 윤곽은 화면 한 칸 안으로 줄이기 상한을 따로 둔다 |
| 조각 그림이 12MB를 넘는다 | 읽지 않는 칸 메우기(`used.ts`) → 안 보이는 면 빼기 → 먼 벽의 촘촘함 순으로. 눈에 띄면 줄이지 않고 묻는다 |
| 공용 코드를 옮기다 알프스가 달라진다 | Task 2.4의 전후 화면 비교 |
