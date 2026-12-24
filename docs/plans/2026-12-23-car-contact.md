# 친구 차끼리 충돌(2-b) Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 친구 방에서 친구 차끼리 부딪히게 한다. 두 화면에서 같은 충돌이 같은 결과로 보인다.

**Architecture:** 사람마다 누른 키만 방에 보내고, 방 서버는 그것을 장부에 이어 모두에게 돌려준다. 모든 PC가 장부로 같은 레이스(`RoomWorld`)를 계산하고, 늦게 온 키는 그때로 되감아 다시 돈다(`RoomRewind`). 화면은 판의 차를 0.2초 이내로 뒤따르는 몸(`RoomBodies`)을 그린다.

**Tech Stack:** TypeScript · Vitest · Playwright · Three.js 0.186.1 · Cloudflare Durable Objects(`worker/`)

**설계:** [`2026-12-23-car-contact-design.md`](2026-12-23-car-contact-design.md) — 규칙과 값은 그 문서가 기준이다. 먼저 1절 · 3절 · 6절을 읽는다.

---

## 현재 상태 (2026-12-24)

- **배포 끝(Task 1~16, 2026-12-24 사용자 승인)**: PR #36으로 병합(`61e1775`)하고 방 서버(`876398d6`) → 게임(`game-JN84aCY_.js`)을 잇달아 올렸다. 바깥 문(Pages)과 DB 표는 바뀐 것이 없어 그대로다. 랜딩 소식에는 넣지 않았다(사용자 결정).
- 공개 주소에서 본 것: 다른 계정 둘이 방 만들기 → 초대 링크로 들어오기 → 옆구리를 부딪히기(두 창에 같은 때 같은 자리의 충돌과 불꽃) → 두 바퀴 완주. 두 창의 결과표가 1/1000초까지 같고(2:18.073 · +0.200) 콘솔 0줄 · 「어긋났다」 0. 시험 계정은 지웠다. 두 창은 같은 맥이라 인터넷 사정이 같은 판이다. 랜딩(PC · 휴대폰) · 크레딧 · 혼자 하는 레이스(결과표 8줄)도 오류 0, `/dev-assets/` 404.
- 확인 결과:
  - 단위 5,950 · 긴 시뮬레이션 149 · 엔진 셋 · 브라우저 1,430 · 앱 전체 117 · E2E 113 · 방 서버 55개 모두 통과, 타입 검사와 빌드 통과(차체 모양과 main의 전조등 수정까지 넣은 뒤).
  - 인터넷을 느리게(`ROOM_LAG=80,30` · `140,40`) 하고 창 두 개와 봇이 한 판씩(차체 모양으로 바꾼 뒤 해안 · 도심에서 다시): 두 창의 결과표가 1/1000초까지 같고, 콘솔에 「어긋났다」도 다른 경고도 없다.
  - 4배 느린 PC 흉내에서 판을 도는 시간은 100번에 99번 3.6~3.9ms(목표 4ms). 보통 프레임은 혼자 하는 레이스보다 4~5ms 길다(설계 3-9절). 차체 모양으로 바꾸기 전과 후를 세 번씩 번갈아 잰 값은 같다(다른 일이 도는 맥에서 전 4.5 · 5.3 · 5.1, 후 4.3 · 4.6 · 5.3ms).
  - 코드 검토 넷(레이스와 방 서버 · 화면과 게임 · 불꽃 · 차체 모양)과 UI/UX 검토를 받아 고쳤다(설계 8절).
- 원 계획과 달라진 점(값과 까닭은 설계 3-6 · 3-9 · 8절)
  - 되감기의 한 프레임 몫 3ms → 2ms, 0.1초 넘게 밀리면 8ms.
  - 결승 보고는 확정을 길어야 2.5초 기다린다.
  - 부딪히는 방의 첫 프레임부터 친구 차를 자리에 세운다(`RoomRivals.place` → `stand`). 추월 연출은 다투는 차(`RoomSession.contends`)만 센다.
  - 50점 아래의 드리프트는 알리지 않는다(`DRIFT_MIN`) — 부딪혀 잠깐 미끄러진 것이 「DRIFT +0」으로 크게 떴다. 혼자 하는 레이스와 기록 도전도 같다.
  - 이름표: 옆에서 맞붙은 차는 4.5m 뒤까지 두고, 내 차 그림과 속도계에 닿으면 그 위로 올린다(설계 6절). 시안에서는 맞닿으면 떨어졌다.
  - 봇 방장이 방의 조건을 고른다(`scripts/room/bots.mjs`의 `--ai` · `--pass` · `--tod` · `--weather`).
  - 스스로 달리는 차(봇 · 방의 자동 주행)는 2초 동안 꼼짝 못 하면 R을 누른다(`keyDrive`) — 부딪혀 벽을 보고 선 봇이 끝까지 서 있어 봇 시험이 네 판에 한 번 깨졌다.
  - 친구 방과 혼자 하는 레이스를 견주는 측정 스크립트 `scripts/perf/room.mjs`.
- 충돌 불꽃을 새로 만들었다(계획에 없던 일, 사용자 2026-12-24 — 설계 8절 「불꽃」).
- 차끼리는 네모가 아니라 실제 차체 윤곽으로 부딪힌다(계획에 없던 일, 사용자 2026-12-24 — 설계 8절 「차체 모양」). `ROOM_RULES` 3.
- 설계 때 만든 딸림 코드(`car-contact-code/`)는 저장소로 옮기고 지웠다. 아래 Task의 `$C`는 커밋 `2ea30af`에서 볼 수 있다.
- 못 본 것: 실제 사람 둘이 실제 인터넷으로 달린 느낌(끌려감 · 반투명해지는 잦기) · 윈도우 저사양 PC. 설계 9절 3의 네 값은 첫 레이스 뒤에 고친다.

### 지킬 것

- TDD. 딸림 코드에 시험이 있으면 **시험 먼저 옮겨 실패를 보고**, 그다음 구현을 옮긴다.
- 커밋: 한국어 `type: 요약`(35자 이내), `git add`는 파일 하나씩.
- Task 6~9 동안은 전체 타입 검사가 빨갛다(옛 길을 걷어 내는 중). 커밋마다 그 작업의 시험은 초록이어야 하고, Task 9 끝에 전체가 초록이어야 한다.
- 느린 시험은 나눠서 나란히 돌린다. 브라우저 시험끼리는 나란히 돌리지 않는다(GPU 경합).
- `src/sim`에서는 `DMath`만(CLAUDE.md 「결정론 수학」). 차의 물리는 바꾸지 않는다 → `SIM_VERSION`은 2 그대로다.
- 배포 · 푸시는 사용자 승인 뒤.

아래에서 `C=docs/plans/car-contact-code`(지금은 커밋 `2ea30af`에만 있다).

---

### Task 1: AI 한 틱과 결승 뒤 서기를 `src/sim`으로

**Files:**
- Create: `src/sim/ai/stepAi.ts`, `src/sim/ai/coolDown.ts` (`$C`에서)
- Modify: `src/app/carPack.ts`(`stepAi`를 지우고 가져온다), `src/app/Rivals.ts:16`, `src/app/Game.ts:84`, `src/app/room/roomSession.ts:19`, `src/app/room/aiRun.ts`, `src/app/room/aiPack.ts`
- Move: `src/app/cooldown.test.ts` → `src/sim/ai/coolDown.test.ts`, `src/app/carPack.test.ts`의 `stepAi` 시험 → `src/sim/ai/stepAi.test.ts`
- Delete: `src/app/cooldown.ts`

**Step 1:** 두 시험을 옮기고 가져오는 경로만 바꾼다.
**Step 2:** `npx vitest run --project unit src/sim/ai/coolDown.test.ts src/sim/ai/stepAi.test.ts` → FAIL(모듈 없음)
**Step 3:** `cp $C/src/sim/ai/{stepAi,coolDown}.ts src/sim/ai/`, 옛 정의를 지우고 가져오는 곳을 바꾼다.
**Step 4:** `npm run typecheck && npx vitest run --project unit src/sim src/app/carPack.test.ts src/app/room` → PASS. `detGuard.test.ts`가 새 파일도 본다.
**Step 5:** 커밋 `refactor(물리): AI 한 틱과 감속을 sim으로 이동`

### Task 2: 판 — `RoomWorld`

**Files:**
- Create: `src/sim/room/{copyState,keys,keyDrive,roomWorld}.ts`, 시험 `worldTestKit.ts`·`keys.test.ts`·`roomWorld.test.ts`·`roomWorld.engines.test.ts`, 기준 `roomWorld.golden.json`(만든다)

**Step 1:** 시험 파일 넷을 옮긴다. `keyDrive`의 시험을 하나 쓴다: 같은 자리의 차를 사본으로 바꿔 끼워도 조작이 이어진다(300틱 뒤 자리가 바꾸지 않은 판과 같다).
**Step 2:** `npx vitest run --project unit src/sim/room` → FAIL
**Step 3:** 구현 넷을 옮긴다. `copyState.ts`는 `Vehicle`과 `RaceProgress`의 상태 칸을 모두 옮겨야 한다: 칸이 늘면 시험이 알아채는지(`roomWorld.test.ts`의 「사본을 떠서 달려도 같다」) 확인한다.
**Step 4:** `UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/sim/room/roomWorld.engines.test.ts` → 기준 파일이 생긴다. 이어서 `npx vitest run --project unit src/sim/room` → PASS, `npm run test:engines` → 세 브라우저 PASS.
**Step 5:** 커밋 `feat(방): 모두가 같이 도는 레이스 판 추가`

> 기준 파일은 방 버전(`ROOM_BUILD`)을 적는다. Task 5에서 `ROOM_RULES`를 올리면 같은 명령으로 다시 만든다.

### Task 3: 조작 장부

**Files:** Create: `src/online/room/{sheet,sheetCodec}.ts`와 시험 둘

**Step 1:** 시험을 옮긴다 → **Step 2:** `npx vitest run --project unit src/online/room/sheet` → FAIL → **Step 3:** 구현을 옮긴다 → **Step 4:** PASS
이 두 파일은 방 서버의 묶음에 들어간다. `sim`을 값으로 가져오지 않는다.
**Step 5:** 커밋 `feat(방): 조작 장부 추가`

### Task 4: 되감기 · 보내기 · 거리 · 흉내 낸 인터넷

**Files:**
- Create: `src/app/room/{roomRewind,keySender,distanceBook}.ts`와 시험 셋, `roomNetKit.ts`, `roomNet.slow.test.ts`
- Modify: `src/app/room/roomOrder.ts`(`patches/2-order.patch` — 간격 이름만)

**Step 1:** 시험 셋을 옮기고 실패를 본다.
**Step 2:** 구현과 패치를 넣는다. `npx vitest run --project unit src/app/room/{roomRewind,keySender,distanceBook,roomOrder}.test.ts` → PASS
**Step 3:** `roomNetKit.ts`와 `roomNet.slow.test.ts`를 옮긴다. 나란히 셋으로 나눠 돌린다:

```bash
for p in "ms 넷|여덟|도심" "통과 방|멎는다|끊긴다|버린다" "다시 시작|그만두게|늦게 들어온다|한 바퀴"; do
  npx vitest run --project slow src/app/room/roomNet.slow.test.ts -t "$p" & done; wait
```

기대: 5 + 4 + 5 = 14개 PASS. 확정된 거리의 「다름」은 어느 조건에서도 0이다. 0이 아니면 값을 늘리지 말고 까닭을 찾는다.
**Step 4:** 커밋 `feat(방): 되감기와 조작 보내기 추가`

### Task 5: 방 규칙과 방 서버

**Files:**
- Modify: `src/online/room/{protocol,parse,state,race,version,roomHost,roomTestKit}.ts` — `patches/1-room.patch` 가운데 `client.ts`를 뺀 것(`git apply --3way --exclude='src/online/room/client.ts' $C/patches/1-room.patch`)
- Modify: `worker/src/budget.ts:15`(`ROOM_LIMIT` 15_000 → 25_000), `server/boundary.test.ts:21`(`ROOM_HELPERS`에서 `core/math.ts` · `sim/math/detMath.ts` · `sim/race/ghostCodec.ts`를 뺀다)
- Modify(글자로 쓴 시험 값): `poseHz: 10,`을 지운다

```bash
grep -rl 'poseHz: 10' src lab server worker/test scripts e2e --include='*.ts' --include='*.mjs' | xargs sed -i '' -E 's/ ?poseHz: 10,//'
grep -rn 'poseHz' src lab server worker scripts e2e --include='*.ts' --include='*.mjs'   # 남은 것은 손으로
```

- Test: `src/online/room/{parse,hello,race,roomFuzz,roomHost}.test.ts`

**Step 1:** 시험을 고쳐 실패를 본다.
- `parse.test.ts` · `hello.test.ts`: 설정에 `bump`. `bump`가 없거나 불리언이 아니면 설정을 받지 않는다.
- `race.test.ts`: `poseHz` 시험을 지운다.
- `roomHost.test.ts`: 자세 · AI 장부 시험(지금 379~500 · 574~660 · 744 · 932 · 967행 근처)을 조작으로 바꾼다. 지킬 행동:
  - 조작 묶음은 **보낸 사람까지** 모두에게 간다. 저장 0번 · 첨부 쓰기 0번 · 알람 0번.
  - 달리지 않는 사람의 묶음과 대기실의 묶음은 조용히 버린다(통에서는 뺀다).
  - 들어오거나 다시 이으면 환영 뒤에 장부를 통째로 받는다. 대기실에서는 받지 않는다. 결과 단계에서는 받는다.
  - 포기 · 나감 · 마감으로 멈춘 사람의 장에 「끝」이 적혀 모두에게 간다. 이미 끝난 장에는 아무 일도 없다.
  - 방이 다시 시작하면(새 `RoomHost`, 같은 저장): 달리는 판은 모두에게 `gathering` 장부를 주고, 3초 동안 조작을 받지 않으며, 가장 큰 `seq`의 장부로 바꾼다. 3초 뒤에 온 장부에는 그 사람에게만 지금 것을 준다. 결과 단계에서 잃었으면 만들지 않는다.
  - 다음 판의 장부는 비어 있다.
  - 달리는 판이면 AI가 없어도 쉬지 않는다(`stayUp`). 대기실 · 결과에서는 끈다.
  - 조작은 400개까지 몰아 보낼 수 있고 초당 22개씩 찬다. 12초 멎었다 풀린 몫(240개)과 결승이 한꺼번에 와도 하나도 버리지 않는다.
  - 바이트 512KB, 글자 64KB를 넘으면 도배다.
- `roomFuzz.test.ts`: `poseHz` 자리를 지우고 `bump`를 섞는다.
- `worker/test/budget.test.ts`는 `ROOM_LIMIT`을 이름으로 읽어 그대로다.

**Step 2:** 패치를 넣고 `npx vitest run --project unit src/online/room --exclude '**/client*.test.ts'`와 `npx vitest run --project unit server/boundary.test.ts` → PASS
**Step 3:** `UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/sim/room/roomWorld.engines.test.ts`(방 버전 `2.2`)
**Step 4:** 커밋 `feat(방): 방 서버가 조작 장부를 잇도록 변경`

### Task 6: 브라우저 연결 `RoomClient`

**Files:** Modify: `src/online/room/client.ts`(1-room.patch의 나머지), `client.test.ts`, `clientTestKit.ts` · `clientWorld.ts`(설정에 `bump`)

**Step 1:** `client.test.ts`에서 `sendPoses` · `onPoses` · `aiLog` 시험(578 · 779 · 887~970행 근처)을 바꾼다. 지킬 행동:
- `sendKeys`는 이어져 있고, 내가 달리는 판이고, 쌓인 바이트가 512 이하일 때만 보내고 true. 결승한 뒤에도 보낸다(확정될 때까지). `sendBook`은 쌓인 바이트를 보지 않는다.
- 장면을 짓는 동안 온 소식은 모였다가 `onSheets`로 듣는 순간 온 차례대로 온다. 그 뒤로는 바로 온다.
- 새 판(`go`)이 시작되면 앞 판을 듣던 쪽에는 아무것도 가지 않는다. 놓친 출발을 `welcome`으로 알았을 때도 같다.
- 내가 달리지 않는 판의 소식은 모으지 않는다. 듣는 쪽이 끊은 뒤에도 모으지 않는다.
- 깨진 바이트는 버린다.

**Step 2:** 패치를 넣고 `npx vitest run --project unit src/online/room` → PASS. **Step 3:** 커밋 `feat(방): 브라우저 연결을 조작 장부로 변경`

### Task 7: 화면의 몸과 곁의 차

**Files:** Create: `src/app/room/{roomBodies,carMix,roomNear}.ts`, 시험 `roomBodies.test.ts` · `carMix.test.ts`(옮긴다) · `roomNear.test.ts`(쓴다)

`roomNear.test.ts`가 지킬 것: 번호는 AI가 먼저고 친구가 뒤다 · 통과 방에는 친구가 없다 · 앞차 바로 뒤에서 `slip > 0`이고 `lead`가 그 번호다 · 서로 지나가는 차(복귀 3초)는 바람도 스침도 없다 · 부딪힌 차를 앞질러도 스친 것이 아니다.

실패 → 구현 → `npx vitest run --project unit src/app/room/{roomBodies,carMix,roomNear}.test.ts` PASS → 커밋 `feat(방): 화면의 차와 곁의 차 추가`

### Task 8: `RoomSession` 갈아 끼우기

**Files:**
- Replace: `src/app/room/roomSession.ts`(`$C`에서), `roomSession.test.ts`(다시 쓴다)
- Create: `src/app/room/roomTogether.slow.test.ts`(`$C`에서)
- Delete: `src/app/room/{aiBook,aiPack,aiRewind,aiRun,livePoseBuffer,poseSender,wallHold}.ts`와 그 시험, `aiTestKit.ts` · `livePoseTestKit.ts` · `sameAi.test.ts` · `roomAi.engines.test.ts` · `roomAi.golden.json`, `src/online/room/{ledger,poseCodec,aiEntry}.ts`와 그 시험

`createGhostPose` · `frameOf` · `motionLerp`는 기록 도전이 쓰므로 남긴다. `roomAi.engines.test.ts`가 지키던 것(운전자 · 상대 실력 · 주행선이 엔진마다 같다)은 `roomWorld.engines.test.ts`가 AI를 넣어 대신한다 — 그 시험의 판(`worldTestKit.ts`)이 `rivalPace`와 `RIVAL_LINE`으로 AI를 세운다.

**Step 1:** `roomSession.test.ts`를 새로 쓴다. PC 하나, 시각은 시험이 민다. 방은 진짜 `SheetBook`(보낸 묶음을 그 자리에서 이어 되돌려 주고, 친구의 장은 시험이 적는다). 지금 시험(커밋 `5b4c9a5`의 166~860행)의 행동 가운데 자세와 AI 장부를 빼고 모두 지킨다. 새로 지킬 것:
- 화면을 어떻게 나눠 그리든 같은 틱의 모든 차가 비트까지 같다.
- 부딪히는 방: 옆에서 밀면 친구 차의 길이 바뀐다. 통과 방: 바뀌지 않는다.
- 늦게 온 친구의 조작이 내 차를 밀면, 그 뒤 화면의 내 차는 0.2초 안에 판의 자리로 간다. 12m를 넘으면 바로 옮기고 `recovered`다.
- 랩 · 섹터(`gate`)는 되감아 그 선을 두 번 지나도, 다시 도는 동안에 지나도 한 번씩만 온다.
- 결승: 들어온 프레임에 `status`가 `finished`다. `finish`는 확정된 뒤에 한 번 간다. 그사이 고쳐지면 보낸 기록은 고친 값이다.
- 마감 틱에 멈췄는데 고쳐 보니 그 앞에서 들어왔으면 `stop`이 아니라 `finish`가 간다.
- 결승을 알리기 전에 방을 나가면 `stop()`이 짐작한 기록을 바로 알린다.
- `boost(양)`은 1/255 단위로 적힌다. 남은 끝수는 다음에 더한다.
- 30초 넘게 밀리면 한 번 `lost`이고, 그 뒤 프레임마다 240틱까지만 따라잡는다. 친구들의 순위는 계속 나온다.
- 판이 닫히면 못 들어온 AI의 기록이 프레임마다 조금씩 채워지고(그 전에는 null), 내 화면의 시간은 프레임당 2ms 남짓만 쓴다(`performance.now`를 가짜로 바꿔 본다).
- 처음 오는 장부가 나보다 모르면(`gathering`) 내 장부를 보낸다.
- 주행 보조 단계가 첫 묶음에 실린다.

**Step 2:** 실패를 보고 구현을 옮긴다. 어긋나는 것은 시험이 설계와 맞는지 먼저 따지고 고친다.
**Step 3:** `npx vitest run --project unit src/app/room` → `roomRivals` · `Game`에 기대는 것 말고 PASS. `roomTogether.slow.test.ts` → 7개 PASS(두 조각으로 나란히: `-t "제각각|통과하는|돌아온"` · `-t "가까운|나간|다시 시작|닫힌"`).
**Step 4:** 커밋 둘: `feat(방): 레이스 진행을 같은 판으로 교체` · `chore(방): 옛 자세와 AI 장부 코드 제거`

### Task 9: 게임에 잇기

**Files:**
- Modify: `src/app/Game.ts` · `src/app/room/{roomRivals,roomLink}.ts` · `lab/{raceStage,roomScene}.ts`(`patches/3-screen.patch`)
- Modify: `src/app/room/{roomRivals,roomFinish,roomOrder,raceStart,roomCars,roomScene,roomSpots,roomSetup,lobbyAi,comeBack,roomLink}.test.ts`, `roomRivals.browser.test.ts`, `src/ui/**` 시험의 방 설정(`bump: true`)
- Modify: `server/roomBots.ts` · `roomBots.test.ts` · `devRoom.test.ts`, `worker/test/{kit,room.test,cost.test}.ts`, `scripts/room/{room-bench,bots}.mjs`, `e2e/roomBot.ts` · `e2e/room.spec.ts`

패치가 하는 일(읽고 확인한다)
- 바람 · 스침은 `this.near`(방이면 `RoomNear`, 아니면 `CarPack`)에서 읽고, 상대 번호는 `rivalAt(i)`로 찾는다(AI 다음에 친구).
- 스침 · 추월 · 연속 기술의 부스트는 `reward(양)`: 방이면 `room.boost`, 아니면 `v.nitro`에 바로. 드리프트는 `RoomSession`이 스스로 한다.
- 통과 방에서만 `room.order.passed`로 앞지른 알림을 낸다. 부딪히는 방은 AI와 같은 길(`updateJuice`)이 낸다 → 알림이 두 번 뜨지 않는다.
- 랩 알림은 `gate`에서 낸다. 착지 흔들림은 판의 내 차를 읽는다.

**Step 1:** 시험을 고친다. `Game` 쪽 새 시험(`gameRoom.browser.slow.test.ts`): 부딪히는 방에서 친구를 스치면 부스트가 차고 그만큼 장부에 `boost` 줄이 적힌다 · 친구를 앞지르면 알림이 한 번 뜬다.
**Step 2:** 패치를 넣는다.
**Step 3:** 봇: `roomBots.ts`가 미리 달린 기록을 흘려보내지 않고, `RoomWorld` · `RoomRewind` · `KeySender`를 화면 없이 60Hz로 돌리며 `keyDrive`로 달린다(`roomNetKit.ts`의 `frame`이 본보기). 결승 · 랩은 `known(me)`까지 확정된 뒤 알린다. 서버 시험(`roomBots.test.ts`): 봇 셋과 한 판 → 모두 결승하고 장부 셋이 같다.
**Step 4:** `worker/test`의 자세 묶음을 조작 묶음(`encodeBatch`)으로, `cost.test.ts`의 한 시간 비용을 새 박자(여덟 명 초당 8.5개씩)로 다시 계산한다. `room-bench.mjs`는 조작 묶음의 왕복을 잰다.
**Step 5:** 전체를 나눠 돌린다: `npm run typecheck` · `npm test` · `npm --prefix worker test` · `npm --prefix worker run typecheck` → 모두 PASS. `grep -rn "poseCodec\|LivePose\|AiBook\|openLedger" src server worker scripts e2e lab` → 0줄.
**Step 6:** 커밋 `feat(방): 게임과 봇을 같은 판에 연결`

**여기서 한 번 달려 본다**: `npm run dev` + `node scripts/room/bots.mjs --code <코드> --n 3`. 친구 차는 아직 모두 반투명하지만 부딪혀야 한다. 콘솔에 「레이스가 어긋났다」가 없어야 한다.

### Task 10: 단단한 차와 반투명한 차

설계 6절. 부딪히는 방의 친구 차는 대기실에 서 있던 불투명한 차 그대로 달리고, `passing`인 동안만 반투명한 차로 바뀐다. AI 차도 같다.

**Files:** Modify: `src/app/room/roomRivals.ts` · `roomDepart.ts` · `roomCars.ts`, `src/app/Game.ts`, `src/app/Rivals.ts`; Test: `roomRivals.test.ts` · `roomRivals.browser.test.ts` · `roomCars.test.ts`

꼴
- `RoomRivals`의 차 하나가 몸을 둘 든다: `ghost`(지금의 `GhostCar`)와 `solid`(`createAiCar` — `sceneCar.ts`가 대기실에 쓰는 것과 같은 모델, `CarView`로 바퀴 · 등을 움직인다). 통과 방이면 `solid`를 만들지 않는다.
- 차마다 `CarMix`(`carMix.ts`). 매 프레임 `mix.update(look.passing(), dt, 옮겨졌나)` → `solid.melt(mix.ghost)`, 반투명한 몸의 짙기에 `mix.ghost × mix.rise`를 곱한다. `ghost`가 0이면 반투명한 몸을, 1이면 단단한 몸을 숨긴다. 재질 · 광원 수는 바꾸지 않는다(셰이더 재컴파일 금지).
- 소식이 끊겨 옅어지는 값(`look.fade()`)은 반투명한 몸에만 곱한다. 그때는 이미 `passing`이다.
- AI: 단단한 몸은 `Rivals`가 이미 그린다. `RoomRivals`가 AI의 반투명한 몸(팀 색)과 `CarMix`를 맡고, `Rivals`의 모델에 `melt`를 건다.
- 가까운 차의 원본 텍스처(`selectNear`)는 친구의 단단한 차와 AI를 **합쳐서** 고른다. 따로 고르면 두 배가 가까운 버전이 된다.
- 내 차를 가려 옅게 하던 규칙(`sight` · `between` · 가까우면 옅게)은 반투명한 몸에만 쓴다. 단단한 차는 AI처럼 그대로 보인다.
- 대기실에서 떠날 때: 부딪히는 방이면 친구의 단단한 차를 그 자리에서 바로 이어받는다(AI가 지금 하는 방식 — `RoomCars.depart`가 장면에서 뺀다). 녹이지 않는다. 통과 방은 지금 그대로다.
- 대기실에서 미리 그리기(`Rehearsal`): 부딪히는 방이면 친구 · AI의 단단한 차가 녹는 모습(`dots()`)과 반투명한 몸을 모두 한 번씩. 덜 끝났으면 지금처럼 짧은 어둠으로 떠난다.

**Step 1:** 시험을 쓴다.
- 부딪히는 방: 처음부터 단단하다 · `passing`이 되면 0.15초에 반투명해지고 풀리면 되돌아온다 · 통과 방은 늘 반투명하다.
- 바뀌는 0.15초 말고는 차 하나에 몸 하나만 보인다. 그리기 횟수: 친구 일곱이 단단할 때 AI 일곱의 레이스와 같다(브라우저 시험).
- 대기실을 떠난 뒤 처음 반투명해지는 프레임에 새 프로그램을 짓지 않는다(`renderer.info.programs` 수가 그대로다).
- 12m 넘게 옮겨진 차는 새 자리에서 0.2초에 떠오른다.
**Step 2:** 구현 → 시험 PASS.
**Step 3:** 눈으로 본다: 봇 셋과 달리며 맞댐 · R · 결승 · 밤비를 찍는다. 시안(`lab/hud.html?room=solid|bump|mixed|mixed-night|mine|solid-ai|solid-night`)과 견준다.
**Step 4:** 커밋 `feat(방): 부딪히는 친구 차를 단단하게 표시`

### Task 11: 레이스 설정과 대기실의 말

**Files:** Modify: `src/ui/menu/screens/roomSetup.ts`(`capRow` 다음) · `src/ui/online/setupDesk.ts` · `src/ui/online/roomModel.ts:27`(`aiHint`) · `setupOf`(약 325행) · 화면 CSS; Test: 같은 이름의 시험들과 `roomSetup.browser.test.ts`

- 줄 「친구 차 — 부딪힘 | 통과」. 시안 `lab/roomSetup.ts`의 `touchRow` 그대로. 설명 줄은 없다. 1024×768에 여섯 줄이 들어간다.
- 대기실 설정 줄: 통과일 때만 끝에 「친구 차 통과」. 통과 → 부딪힘으로 바뀐 2.4초 동안만 「친구 차 부딪힘」, 등급 제한을 푼 2.4초 동안만 「등급 제한 없음」(`ui.changed`가 있는 동안).
- AI 안내의 둘째 줄은 통과 방에서만.

시험 → 구현 → 브라우저 시험 PASS → 커밋 `feat(방): 친구 차 부딪힘 설정 추가`

### Task 12: 진짜 앱

**Files:** Modify: `src/app/room/{roomRace,roomResults,roomLeave,roomLobby}.browser.slow.test.ts` · `src/app/appRoom.browser.slow.test.ts` · `src/app/gameRoom.browser.slow.test.ts` · `roomAppTestKit.ts`, `e2e/room.spec.ts`

**Step 1:** 고칠 것을 고치고 하나를 더한다: 「두 PC가 옆구리를 부딪히면 둘 다 같은 자리에 있다」(두 App, 가짜 인터넷 왕복 80ms, 부딪힌 뒤 1초에 두 화면의 두 차 자리가 5cm 안).
**Step 2:** 파일 하나씩 차례로 `npx vitest run --project browser-slow <파일>` → PASS. `npm run test:e2e -- e2e/room.spec.ts` → PASS.
**Step 3:** 커밋 `test(방): 충돌하는 레이스를 앱 전체로 확인`

### Task 13: 빠르기

`npx vite build --mode perf --outDir dist-perf`, 크로미움 CPU 4배 느리게, 봇 일곱과 부딪히는 방.
- 되감기를 포함한 물리: 100번에 99번 4ms 안. 넘으면 `REDO_MS`를 줄이는 것이 먼저다.
- 프레임 간격: 혼자 하는 레이스(AI 일곱)와 견줘 나빠지지 않는다. 반투명으로 바뀌는 순간 튀지 않는다.
- 결과를 설계 3-9절에 적는다. 커밋 `docs(방): 충돌 레이스 성능 기록`

### Task 14: 전체 확인과 검토

1. 모두 돌린다(서로 기대지 않는 것은 나란히, 브라우저 시험은 차례로): `npm run typecheck` · `npm test` · `npm run test:slow` · `npm run test:engines` · `npm run test:browser` · `npm run test:e2e` · `npm --prefix worker test` · `npm run build`
2. 인터넷을 느리게: `ROOM_LAG=80,30 npm run dev`와 `ROOM_LAG=140,40 npm run dev`에서 창 두 개로 한 판씩. 콘솔에 「어긋났다」가 없다.
3. UI/UX 전문 서브에이전트에게 실제 화면으로 검토(CLAUDE.md 「UI/UX 검토」). 볼 것: 단단한 차와 반투명한 차가 한눈에 갈리나 · 깜빡이지 않나 · 부딪힌 뒤 끌려가는 느낌 · 말.
4. 코드 검토(superpowers:requesting-code-review). 특히 `RoomSession` · `RoomHost` · 되찾기.
5. superpowers:verification-before-completion

### Task 15: 문서와 딸림 폴더

- `CLAUDE.md`: 구조(`src/sim/room`, `src/app/room`, `src/online/room`), 친구 방 문단(「친구 차는 받은 자세를 이어 그린 반투명한 차」 · 「AI는 … 장부」를 새 방식으로), 버전 규칙(AI 운전 · 판의 규칙을 바꾸면 `ROOM_RULES`와 `roomWorld.golden.json`), 함정(판의 차와 화면의 몸 · `v.nitro`를 직접 바꾸지 않기 · 확정 뒤 보고).
- `docs/STATUS.md`, 설계와 이 계획의 「현재 상태」, 옛 설계의 대체 표시. 랜딩에는 고칠 글이 없다(「통과」를 쓴 곳이 없다). 소식(`site/news.ts`)에 한 줄 더할지는 사용자에게 묻는다.
- `docs/plans/car-contact-code/`를 지운다(코드가 저장소로 옮겨졌다).
- 커밋 `docs: 친구 차끼리 충돌 문서 정리`

### Task 16: 병합과 배포(사용자 승인 뒤)

1. PR → CI 초록 → 병합.
2. 사용자 승인 뒤 **방 서버 → 게임**을 잇달아 올린다(CLAUDE.md 「배포」). `ROOM_PROTOCOL`이 바뀌어 그 사이의 옛 탭은 새로 고침 안내를 받고, 열려 있던 방은 닫힌다. 새 표는 없다.
3. 공개 주소에서 창 두 개(다른 계정)로 방을 만들고 들어가 부딪혀 본다. 함수 로그에 「방 서버 확인 실패」가 없는지 본다.
4. 결과를 이 문서 맨 위에 적는다. 그다음이 사용자와 친구의 첫 레이스다(설계 9절 3).

되돌리기: `ROOM_OFF=1`이면 친구 방만 닫힌다.
