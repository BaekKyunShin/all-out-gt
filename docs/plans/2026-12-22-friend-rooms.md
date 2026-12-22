# 2단계 친구 초대 방(2-a 통과) 구현 계획

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

> **현재 상태 (2026-12-22)** — 계획 확인(사용자), **0부 끝 · 1부 진행 중**. 브랜치 `feat/friend-rooms`(워크트리 `.claude/worktrees/friend-rooms`, `origin/main` `4818b02` 위). 끝난 작업과 계획에서 달라진 점은 이 메모에 차례로 적는다 — **이 메모가 본문보다 우선**.
> - **0.2 반투명한 차 7대 — 끝**(`01a7c35`, `node scripts/room/ghost-cost.mjs`). M4 Pro · 낮음 품질 1280×720에서 7대 +3.7~4.3ms(프레임 하나 직렬 5.7~6.4ms)로 추측으로 적은 3ms를 넘었다. 지금 레이스의 AI 7대(+4.4~5.8ms)보다는 가볍다 → **합격 기준을 「낮음 품질에서 AI 7대보다 무겁지 않을 것」으로 바꾼다**. 높음 품질에서는 AI보다 0.5~0.8ms 무겁다. 비용은 픽셀이 아니라 삼각형이다(해상도를 1/4로 줄여도 같다. 깊이 · 색 두 번 그려 7대가 약 190만 개) → 더 줄여야 하면 먼 차의 삼각형을 줄인다. 셰이더 프로그램은 한 대 30 · 일곱 대 31로 같이 쓴다.
> - **0.3 브라우저 — 크로미움까지 끝**(`node scripts/room/hidden-tab.mjs`). 가린 탭: rAF는 멈춤 · `setInterval`은 1초에 한 번 · 전용 Web Worker 타이머는 약 0.14초(0.1초로 부탁) → 3.10의 방법(Worker 타이머)이 된다. 5분 넘게 가린 때의 더 센 제한은 재현하지 못했고(유예를 줄이는 옵션이 듣지 않았다), 사파리 · 파이어폭스는 재지 않았다 → 5.5 수동 점검표에서 본다. 전체 화면의 Esc: 사파리 · 파이어폭스에서는 첫 Esc가 전체 화면만 끄고 뒤따른 Esc는 지금 규칙이 삼킨다(코드로 확인) — 방에서는 `browserexit`에 멈추지 않기만 하면 된다. 메인 메뉴 여섯 항목은 1920 · 1280 · 1024 모두 들어간다(일시정지 화면은 바닥 정렬이 같아 그대로, `pause.css` 주석의 「다섯」만 고친다).
> - **0.1 메아리 방 — 끝**(`scripts/room/echo-bench.mjs`, 사용자 집 KT 회선, 소켓 8개 · 10Hz). **무료 `workers.dev` 주소는 한국에서 미국(LAX)으로 돌아간다**: 보낸 자세가 친구에게 닿기까지 중앙값 259ms · 95% 332ms. 같은 Worker 앞에 **Pages 문**(`worker/pages-echo/` — 받은 요청을 서비스 바인딩으로 넘기기만)을 두고 `pages.dev` 주소로 들어가면 서울(ICN)로 닿는다: **중앙값 11ms · 95% 79ms · 99% 96ms · 최대 122ms**. 두 길 모두 빠진 묶음 0 · 순서 뒤바뀜 0 · 15~20초 쉰 뒤 휴면했다가 깸(깨는 값 14ms). → **방 주소는 Pages 문으로 한다**(1.12 · 5.7에 반영). 방 객체는 첫 연결이 서울이면 여섯 번 모두 서울에 생겼다(LAX로 들어오면 서울 · 도쿄 · 오사카가 섞였다). 재지 않은 것: SKB · LG U+ · 휴대폰 회선 · PC방 → 친구와 달려 볼 때 본다. 가입에 카드는 필요 없었다. 실험용 방과 문은 지웠다. 요청 20:1과 자동 응답 핑의 과금은 확인하지 못했다(집계 `durableObjectsInvocationsAdaptiveGroups`가 13분 뒤에도 비어 있었다) → 문서 값을 믿고 5.7에서 진짜 방으로 본다.
> - **1.1 뒤에 정한 것**(본문보다 우선): ① `RoomView`에 다음 판의 출발 자리 차례 `grid: number[]`를 싣는다 — 대기실 장면이 곧 출발 자리라 모두의 화면이 같아야 한다. ② 자세를 중계할 때 앞에 붙이는 한 바이트는 선수 번호가 아니라 **`race.runners`의 순번**이다(선수 번호는 255를 넘는다). ③ 달린 거리는 출발선 뒤에서 음수라 `lap` · `stop`은 −1,000m부터 받는다. ④ `config`는 대기실 단계에서만 받는다(`RaceView`에 설정이 없다). ⑤ 개발용 서버(1.9)는 `'p'`를 규칙에 넘기지 않고 바로 `'q'`로 답한다(배포에서는 자동 응답이 한다). ⑥ 채팅은 60자를 넘으면 자른다(막지 않는다 — 설계 2-2). ⑦ `SeatView.build`를 싣는다 — 버전이 섞이면 누가 옛 버전인지 화면이 짚고, 그 사람에게 새로 고침을 안내한다. ⑧ `RaceView.aiClass`는 출발 때 굳힌 AI 등급이다(방장이 달리는 중에 차를 바꿔도 AI가 달라지지 않게). ⑨ 방이 하는 말은 문장이 아니라 종류로 보낸다: `{ t: 'notice'; what: 'joined' | 'left' | 'kicked' | 'host'; id; nick }` — 문구를 고칠 때 방 서버를 다시 올리지 않는다. ⑩ 1.4: 결승 때 `finish`와 `room`을 함께 보낸다(최고 랩은 `runners`에 있다). `ms`가 `now − goAt`보다 2초 넘게 크면 끊긴 적이 있어도 온 시각을 쓰고, 마감은 `max(1등 ms + 30,000, (now − goAt) + 10,000)`이다 — 끊겼다가 늦게 도착한 1등 기록(또는 거짓 기록)이 나머지를 바로 「완주 못 함」으로 만들지 않게. ⑪ 화면은 모르는 차 · 트랙 id를 받을 수 있다(버전이 섞인 방) → `carById` · `trackById`로만 찾고, 없을 때 그릴 것을 2.3 · 2.10에서 정한다.
> - **1.6 뒤에 정한 것**: 표시는 `POSE_RECOVERED`(복귀) 하나뿐이다 — 결승은 `finish` 메시지로 안다. 뒤 작업이 지킬 것: 1.8은 달리지 않는 사람의 자세를 넘기지 않는다 · 1.10은 소켓을 `binaryType = 'arraybuffer'`로 연다 · 3.3은 방 시계보다 너무 앞선 틱을 버리고(코덱은 u32를 다 받는다) 묶음끼리의 뒤바뀜과 중복을 다룬다 · 3.5는 따라잡느라 버리는 표본에 복귀 표시가 있으면 다음 표본으로 옮긴다(안 그러면 차가 코스를 가로질러 미끄러진다).
> - **1.7 뒤에 지킬 것**: `openTicket`은 서명 · 수명 · 칸 꼴만 본다 → 부르는 쪽(1.8 · 1.12)이 `iat > lastIat`(한 번 쓴 입장권), 입장권의 `code`가 그 방인지, `use`가 그 길에 맞는지(`peek`으로 입장 금지)를 본다. `hashResumeToken`이 `undefined`면 바로 거절한다(`resumeHash: null`과 같다고 통과시키지 않는다). 1.13은 `exp = iat + 60_000`, 비밀값 누락은 서명 전에 503 `room`으로 가른다. `peek` 입장권은 로그인 없는 요청에서 나가므로 **방장의 번호와 닉네임으로** 서명한다(서버끼리만 오가고 입장에는 못 쓴다). 재입장은 `GET /ws?code=&resume=`다 — 토큰만으로는 어느 방인지 모른다. Worker가 Origin · 코드 꼴 · 토큰 꼴을 먼저 보고, 만든 적 없는 방이면 저장하지 않고 닫는다.
> - **1.3 뒤에 정한 것**: ① 자세 묶음은 1.8이 `isPoseBatch`(종류 · 개수 · 길이)로 거른다 — 뜻은 여전히 보지 않는다. 방은 게임을 몰라 처음 설정도 브라우저가 준다 — 소켓 주소의 `hello`(JSON: `v` · `build` · 차 셋 · 만들 때는 `config`)로 보내고, 1.8이 `parse.ts`와 같은 검사로 읽어 `newRoom`에 넘긴다. ② 새 재입장 토큰은 `welcome`에 실리므로 `{ t: 'resume' }` 메시지는 뺀다. ③ 끊긴 자리의 `build`는 빈 글이다(화면은 `lost`인 줄의 버전을 견주지 않는다). ④ 주행 중에 새로 고친 브라우저는 이어 달릴 수 없으니 들어오자마자 `stop`을 보낸다(방은 끊겼다 이은 사람과 가리지 못한다). `stop`의 거리는 이미 받은 `lap`의 거리보다 작아지지 않는다. ⑤ `end`가 오면 저장하지 말고 저장소와 알람을 지운다. 닫은 소켓은 첨부를 비운다(닫히는 중인 소켓이 되살아나면 한 사람에 연결이 둘이 된다). ⑥ 1.5의 「방장은 자리 안의 한 명」은 대기실에서만 참이다(레이스 · 결과 중에 방장이 나가면 대기실로 돌아올 때 정한다). ⑦ 채팅 가리기(`maskChat`)는 규칙(`step`)이 부른다. ⑧ 도배는 1.8이 `{ e: 'flood'; cid }` 사건으로 알리고, 닫기와 세 번째 차단은 규칙이 한다. ⑨ 파일은 `step.ts` → `race.ts`(1.4) → `turn.ts`(작업대) 한 방향이다. ⑩ 1.4: 대기실로 돌아올 때 `idleSince: now`를 적는다 — 빠뜨리면 조용한 대기실 뒤의 긴 판이 끝나자마자 유휴로 방이 닫힌다. ⑪ 출발은 `{ e: 'start'; cid; without; seed; barred }` 사건으로 받는다(규칙은 난수와 예산을 모른다 — 1.8이 바꿔 넣는다). 달리는 사람은 끊긴 지 15초면 「끝난 사람」으로 친다(잠깐 끊긴 사람을 바로 끝내지 않게). ⑫ 1.10: 다시 이으면 준비 · 자리 비움 · 보고 있음이 처음 값이고 끊긴 동안 바꾼 차도 방은 모른다 → `welcome` 뒤에 브라우저가 지금 값을 다시 보낸다.
> - **1.13 뒤에 정한 것**: ① 방을 만든 사람은 코드로 다시 와도 늘 `create`로 서명한다(만들자마자 끊겨 방에 닿지 못하면 `join`으로는 영영 못 들어간다. 열린 방에서는 `create`도 그냥 입장이다). 답에는 용도가 없으니 브라우저는 `hello`에 **언제나 `config`를 싣고** 방은 새로 지을 때만 쓴다. ② 예산의 「새 방 금지」는 `use`가 아니라 방이 실제로 없는지로 가린다(1.12). ③ `/peek`의 「방 없음」은 404가 아니라 **410**이다 — 문만 있고 Worker가 이어지지 않으면 모든 주소가 404라, 모든 방이 「없음」으로 보일 수 있다. 200 = 있음 · 410 = 없음 · 그 밖 = 모름(표만으로 「있음」). 틀린 서명은 401로 답한다 — Vercel 함수 로그에 「방 서버 확인 실패: 401」이 남아 두 서버의 비밀값이 어긋난 것을 알 수 있다. `ROOM_SECRET`은 앞뒤에 빈칸 · 줄바꿈 없이 넣는다. ④ 답의 `url`은 끝에 `/`가 없는 전체 주소다: 소켓은 `${url}/ws?ticket=…`. 개발은 `ws://localhost:<포트>/room-ws`(1.9가 `loadDevEntry`의 `deps`에 `room: { url, secret, peek }`을 넣는다). ⑤ 5.7 배포 차례: 스키마(`rooms`) → `ROOM_URL` · `ROOM_SECRET`(Worker와 같은 값) → 배포 → 방 하나를 만들어 **소켓까지 열고** 함수 로그에 「방 서버 확인 실패」가 없는지 본다(`GET /api/room`만으로는 비밀값이 어긋나도 정상과 같은 답이다). ⑥ 만든 사람이 코드로 다시 오면 표의 `created_at`을 지금으로 갱신한다(다시 열린 방의 6시간보다 표가 먼저 끝나지 않게). ⑦ 받아들인 것: 계정을 지우면 그 코드의 48시간 재사용 금지가 풀린다(한 번 뽑을 때 백만 분의 1). 코드를 훑어 열린 방을 찾는 것은 주소 하나로 하루 5,760개(0.58%)까지다. ⑧ 1.12: 입장권이 주소에 실리므로 Worker · Pages의 요청 로그에 남지 않게 한다. `CLAUDE.md`는 5부에서 표 여섯 · 함수 아홉 · 환경 변수 셋 · 한도 넷을 고친다.
> - **1.4 뒤에 정한 것**: ① 마감이 정해지면 판의 상한을 보지 않는다(화면에 「종료까지 0:30」이 떴는데 10초 만에 끝나지 않게). ② 알람이 늦게 울려도 이어진 사람이 있으면 결과를 그때부터 8초 보인다. ③ `race`는 결과 단계에도 남는다. ④ 한 판의 저장은 8명 2랩에 18~26번이다(하루 10만 줄이면 약 3,800판). `lap`은 랩 수가 늘 때만 적는다. ⑤ 1.8: 제어 메시지는 순간 초당 5개에 더해 **오래 평균 초당 1개**로도 묶는다(차 바꾸기를 되풀이해 하루 저장 한도를 태우지 못하게). `start` 메시지는 정수 `seed`와 `barred`를 붙여 사건으로 바꾼다. ⑥ 3부: 마지막 랩은 `lap` 없이 `finish`만 보낸다. `go`는 한 번뿐이라 카운트다운이나 주행 중에 다시 이은 화면은 `welcome.room.race`로 판을 안다. 1등 없이 상한에 닿으면 예고 없이 `results`가 온다 → 화면이 `raceCapMs(laps)`로 미리 셈해 `stop`에 거리를 싣는다. ⑦ 4부: 결과 단계에는 방장도 출발 · 설정을 못 한다 → 먼저 대기실로 나온 방장의 단추를 막는다. 공동 순위인 줄은 첫 사람의 기록 글자를 같이 쓴다(0.5ms 차이가 0.001초로 달라 보이지 않게). ⑧ 단계의 시각과 대기실의 끊긴 자리 · 방장 정리는 알람만이 아니라 모든 사건에서 본다 — 알람이 늦어도 이어진 탭이 보내는 `time`이 결과 화면을 넘긴다. 사건을 다룬 뒤에 보고(막 닿은 결승 기록을 버리지 않게), 대기실에서만 되는 셋(`start` · `config` · `ai`)은 다루기 전에도 본다(방장이 누른 것이 버려지지 않게). ⑨ 받아들인 것: 끊겼다 이은 사람의 이른 기록은 믿는다. 나머지가 모두 끝났을 때 15초 넘게 끊겨 있던 사람은 「완주 못 함」이다.
> - **1.10 뒤에 정한 것**(`hello.ts` · `client.ts` · `carryOver.ts` · `serverTime.ts`): ① 시각은 대기실에서 되풀이해 묻지 않는다(물을 때마다 쉬는 방이 깬다) — 이어진 직후 5번, `go`를 받은 때부터 5번, 판이 있는 동안(결과 포함) 30초마다. ② 다시 이어도 옛 시각 표본을 바로 버리지 않고 차츰 덜 믿는다(버리면 서버 시각이 몇 초 튀어 달리던 차가 건너뛴다). 1초 넘게 어긋나면 달리는 중에도 바로 맞춘다(잠들었다 깬 노트북). ③ `retryNow()`는 열 번 뒤에 그친 것도 다시 시작한다. ④ 끊긴 사이에 내가 달리는 판이 시작됐으면 다시 이은 뒤 `go`를 한 번 알린다(GO가 지난 뒤일 수 있다 → 30초 넘게 밀렸으면 3부가 `stop`을 보낸다). ⑤ **1.8의 한도는 통(버킷)으로 한다**: 제어 메시지는 20개까지 몰아 보낼 수 있고 초당 1개씩 찬다. 넘친 것은 닫지 않고 버리고, 40개를 더 넘겨야 도배다(환영 뒤 다시 보내는 다섯 개와 「＋ AI 차 추가」 연타로 멀쩡한 사람이 닫히지 않게). 넘기지 않을 자세(판이 끝난 뒤 닿은 것 등)는 **자세 통**에서 빼며 조용히 버린다(와이파이가 멎은 사이 판이 끝나면 밀린 자세가 결과 화면에 몰려 온다). 채팅은 10초에 5개를 넘으면 보낸 사람에게만 `{ t: 'no', why: 'chat' }`로 알린다(말없이 사라지지 않게). ⑥ 1.8 · 1.12: `v`가 다르거나 토큰이 틀린 소켓은 업그레이드를 거절하지 말고 **받은 뒤** `CLOSE.version` · `auth` · `missing`으로 닫는다(거절하면 브라우저는 인터넷 끊김으로 알고 열 번 되풀이한다). ⑦ 2부: 불러오는 퍼센트는 **2초에 한 번**(더 자주 보내면 보낼 자리를 다 먹어 방장의 출발 · AI 추가 · 채팅이 안 먹는다), 처음부터 가려진 창이면 `visible: false`를 보낸다. `send()`가 false여도 차 · 자리 비움 · 보고 있음 · 준비 · 판 보고는 기억했다가 보낸다. ⑧ 3부: `time.now()`는 모르면 `-Infinity`다. `sendPoses`가 false면 그 묶음의 복귀 표시를 다음 표본으로 옮긴다. ⑨ 4.3에서 정할 것: 이어진 것으로 보이는데 죽은 연결(노트북이 깬 직후, 길면 25초)을 `retryNow()`가 핑으로 확인하고, 그때 서버 시각도 다시 5번 재게 한다(잠든 동안 `performance.now`가 서는 브라우저는 깬 뒤 최대 30초 동안 틀린 시각으로 달린다). ⑩ 재입장 주소는 `GET /ws?code=&resume=&hello=`다. 한 사람이 창을 둘 열었을 때 어느 창이 남을지는 첫인사(`hello`)의 창 번호 `win`과 「들어온 적 있음」으로 가린다: 들어온 적 있는 창이 새 입장권으로 돌아왔는데 자리의 `win`이 다르면 `replaced`(끊겼던 옛 창이 새 창을 밀어내지 않게). 토큰이 틀리면 언제나 `auth`다. ⑪ 3부: `lap` · `finish` · `stop`에는 어느 판인지가 없다 → 주행 쪽이 판이 바뀌면 옛 판의 보고를 버린다. ⑫ 1.11 봇 시험에 「같은 계정의 두 창」과 「끊긴 사이 한 판이 지나감」을 넣는다(가짜 답을 지어 넣은 시험은 이 둘을 못 잡았다). ⑬ 다시 이을 때 준비는 그사이 판이 지나가지 않았고(`RoomView.raceNo`) 설정이 그대로일 때만 되살린다. 끊긴 시간으로는 가리지 않는다(가린 탭은 타이머가 1분에 한 번 돌아 1초 끊김도 길어 보인다). ⑭ 2부: 클라이언트가 보내는 속도를 스스로 맞춘다(10개 · 초당 1개). 이어져 있으면 차 · 설정 · 자리 비움 · 보고 있음 · 준비의 `send()`는 늘 true다(마지막 값이 꼭 간다 — 화면은 고를 때마다 불러도 된다). 채팅 · AI · 내보내기 · 출발은 자리가 없으면 false다 → 출발과 AI는 화면이 잠깐 스스로 되풀이하고, 채팅은 쓴 글을 지우지 않는다. 끊긴 채 고른 설정은 false이고 나중에 보내지 않는다.
> - **1.5 무작위 시험 — 끝**(`roomFuzz.test.ts`, 시드 200 × 사건 300, 혼자 돌면 약 2초). 규칙의 잘못 둘을 찾아 고쳤다: 소켓이 끊김 사건 없이 사라지면 남은 화면이 몰랐다 · 도배로 내보낼 때 빈 방이 된 시각을 적지 않았다. 시드 1~30,000도 통과. 실패한 시드는 `ROOM_FUZZ=<시드>`(여럿은 `<처음>-<끝>`)로 다시 돌린다. **규칙을 고칠 때마다 `ROOM_FUZZ=1-5000`으로 한 번 넓게 돌린다.**
> - **1.8 뒤에 정한 것**(`roomHost.ts` — 배포와 개발이 같이 쓰는 한 겹): ① 끼우는 법: 부르는 쪽이 `openTicket` 또는 `hashResumeToken`, 그리고 `newResumeToken`까지 기다려 끝낸 뒤 소켓을 받고 곧바로 `host.enter(sock, { pass, hello: readHello(…), resume })`를 부른다(`pass`는 `Ticket` 또는 `{ hash }`, `undefined`면 `auth`로 닫힌다). 그 뒤로 `host.message(sock, 글자 | Uint8Array)` · `host.closed(sock)` · `host.alarm()`. 같은 소켓에는 늘 같은 `HostSocket` 객체를 넘기고, `sockets()`에는 방금 받은 것도 들어 있어야 한다. `/peek`은 `host.open`으로 답한다. ② 판 보고(`lap` · `finish` · `stop`)는 통이 비어도 받는다. 버린 수 40도 초당 1개씩 잊는다. ③ 「새 방 금지」에 없는 방으로 온 손님은 `missing`, 「입장 금지」라도 자리가 있는 사람은 들어온다(새로 고친 사람). ④ 쉬던 방이 소켓이 닫혀 깨면 그 소켓의 첨부가 이미 없을 수 있다 → 모르는 소켓이 닫히면 `wake`로 규칙이 돌아본다. **1.12: 「쉬는 중에 한 명이 닫힘 → 남은 사람이 바로 앎」을 실제 런타임에서 시험한다.** ⑤ 소켓 12개 한도는 뺀다(검토: 실제 workerd에서 닫히는 중인 소켓이 1분 넘게 목록에 남아, 여덟이 함께 다시 이으면 멀쩡한 사람이 「꽉 참」을 받는다). ⑥ 1.12: `budget()`은 동기라 마지막으로 받은 단계를 기억해 답한다. 닫힘 처리기에서는 `ws.close()`도 부른다. ⑦ 클라이언트의 `sendPoses`는 달리는 명단에 있고 멈추지 않은 사람만 보낸다. ⑧ 검토 뒤에 바꾼 것: 자세 통은 250개 · 초당 12개다(와이파이가 5초 멎었다 풀리면 밀린 자세가 한꺼번에 닿아 달리던 사람이 도배로 쫓겨나고 결승 기록도 사라졌다). 통은 소켓이 아니라 선수 번호로 둔다(다시 이을 때마다 새 통이면 혼자 8분 만에 하루 저장 한도를 태운다). 클라이언트는 10개 · 초당 1개로 스스로 맞추고, 차 · 설정 · 자리 비움 · 준비는 마지막 값만 들고 있다가 보낸다. 2분 넘게 소식 없는 소켓은 사건을 다루기 전에 끊긴 것으로 친다. ⑨ **1.12에 더할 것**(검토자가 실제 workerd에서 확인): `webSocketError`도 `host.closed`에 잇는다(잘못된 프레임은 `webSocketClose` 없이 온다) · `Budget`은 요청만이 아니라 **저장 줄도** 센다(차를 초당 한 번 바꾸는 두 사람이면 14시간에 10만 줄) · 어댑터의 `save`가 던지면 붙잡아 「입장 금지」로 바꾸고 달리던 판은 메모리로 끝낸다 · 받은 뒤 바로 닫은 코드는 로컬 workerd에서 크로미움 2초 · Node 10초 뒤에 닿았다 → 실제 배포에서 다시 잰다 · 첨부 한도는 16,384바이트다 · `HostSocket.pingedAt`은 읽을 때마다 `ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? null`을 묻는다(한 번 담아 두면 핑만 하는 조용한 사람이 2분마다 끊긴다). ⑩ 다시 잇기도 제어 메시지 하나로 센다. 도배로 닫힌 사람은 새 통으로 시작한다(빈 통이면 첫마디에 또 닫혀 바로 차단된다). 죽은 연결은 `CLOSE.retry`로 닫아, 살아 있던 탭이면 스스로 다시 잇는다.
> - **1.9 뒤에 정한 것**(`server/devRoom.ts`): ① Origin이 없거나 다른 요청은 업그레이드 전에 403이다. Node 봇(1.11)은 `new WebSocket(url, { origin: 'http://localhost:<포트>' })`로 연다. Worker(1.12)도 같은 규칙이다. ② 주소를 읽는 것(코드 · 입장권 · 재입장 토큰의 꼴)은 Worker와 같이 쓰게 `src/online/room/`에 둔다. ③ 1.12: 서명이 틀린 입장권은 어느 방인지 모르므로 Worker 앞단이 소켓을 받아 닫는다 — 버전이 다르면 `version`이 `auth`보다 먼저다. ④ 1.11의 시간은 `vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })`로 민다(진짜 소켓은 그대로 돈다). ⑤ `ROOM_LAG=80,30`은 한 방향 값이라 왕복은 평균 160ms 는다. 5부에서 `CLAUDE.md`에 적는다. ⑥ 개발에서만 다른 점: 서버를 다시 켜면 방이 사라진다 · `src/online/room`을 고치면 개발 서버를 다시 켜야 방에 반영된다 · 소켓 주소가 `localhost`라 다른 기기에서는 개발 서버의 방에 못 들어온다.
> - **1.11 봇 시험 — 끝**(`server/roomBots.ts` · `roomBots.test.ts` · `scripts/room/bots.mjs`): 봇 2 · 5 · 8명이 진짜 소켓으로 두 판을 끝까지 달린다. 잘못 하나를 찾아 고쳤다: 결승선 앞에서 망이 5~25초 멎으면 기록이 보고가 닿은 시각으로 바뀌어 이긴 사람이 졌다 → 늦은 보고도 제 기록을 믿는다(판이 닫힌 뒤에 닿은 것만 버린다). 8명 2랩 한 판 = 저장 18번 · 요청 398(핑 빼면 390). 판이 3분 30초를 넘으면 450을 넘는다. 손 도구: `node scripts/room/bots.mjs --code 482913 --n 3 --url http://localhost:51xx`(`--lobby --mix`면 대기실의 여러 상태, `--code`를 빼면 봇이 방장). 개발 서버가 떠 있을 때 `server/`나 방 규칙을 고치면 서버가 다시 켜져 열린 방이 사라진다. 방은 트랙 · 시간대 · 날씨가 실제로 있는 값인지 보지 않으므로 화면이 모르는 값을 견딘다.
> - **2.1 시안 3차와 UI/UX 검토(2.2의 앞부분)**: 시안은 `lab/room.html` · `roomEntry.html` · `roomPhone.html`. 검토의 총평은 「틀은 상용 수준, 모자란 것은 몇몇 순간의 말과 키」. **받아들인 것**(문구는 시안이 기준, 사용자 확인 뒤 설계 2-6 표에 옮긴다): 휴대폰에 주소와 초대한 사람 · 레이스 중에 들어온 사람의 한 줄 · 조작 안내 줄을 실제 키와 맞춤 · 「빼고 출발」이 잘리지 않게 · 둘뿐이면 「빼고 출발」로 바꾸지 않음(혼자는 출발할 수 없다) · 내보내기의 「다시 못 들어옵니다」 · 「준비 전」 · 하루 한도 문구(오전 9시) · AI 표시는 이름 옆 칩 · 복사한 뒤 「친구를 기다리는 중」 · 새 상태(버전 섞임 · 등급 다름 · 휴대폰의 끝난 방). **버린 것**: `kicked` 문구 바꾸기(지금이 더 쉽다) · 오류 화면 빈 곳 채우기(비어서 빨리 읽힌다) · 「AI 1 · AI 2」(레이스 순위표의 이름과 이어져야 한다).
> - **1.12 방 서버 — 끝**(`worker/`, 검토 반영까지. 어디에도 올리지 않았다): 요청은 앞단(`index.ts`) → 방 객체(`room.ts`, `RoomHost`를 끼우는 얇은 어댑터) → 하루 예산 객체(`budget.ts`). ① 그날 단계를 모르는 방은 첫 손님만 예산의 답을 0.5초까지 기다리고, 답이 없으면 연다. 입장 때 예산에 알리는 것은 1분에 한 번. ② 거절은 앞단이 닫는다 — 방 객체가 받은 뒤 한마디도 없는 휴면 소켓은 닫아도 10초 걸렸다(앞단이면 15~43ms). ③ 8명 2랩 한 판 = 요청 약 375 · 저장 35줄 → 하루 무료로 약 186판까지는 새 방, 약 226판까지는 새 레이스. ④ `ratelimits`는 무료 요금제에서 되는지 문서에 없어 쓰지 않는다. ⑤ 로그에서 주소의 쿼리를 지우고 호출 로그 · 추적을 끈다(입장권이 실린다). ⑥ 로컬: `npm --prefix worker run dev` + `run dev:front`(8788), 지연 재기 `scripts/room/room-bench.mjs`. ⑦ 재입장 토큰의 뒤 절반은 서명이라(`newResumeToken(code, secret)` · `isResumeToken`) 지어낸 토큰은 방 객체를 깨우지 못하고 `auth`로 닫힌다. ⑧ 이름: 문(Pages) `all-out-gt-room`, 방 서버(Worker) `all-out-gt-room-server`. ⑨ 방 객체가 던지면 `retry`나 `budget`으로 닫는다 — 우리 버그로 뜨지 못해도 화면에는 하루 한도로 보이니 그런 신고가 오면 로그부터 본다. ⑩ `RoomCore`의 꼴을 바꾸면 `v`를 올린다. 앞단은 배포 즉시 새 코드, 방은 길면 한 시간 옛 코드라 둘 사이의 약속을 바꿀 때 조심한다.
> - **의존성 취약점(2026-12-22 `npm audit`)**: `vite` 8.3.5(8.3.7에서 고쳐짐 — 개발 서버를 바깥에 열 때만) · `ws` 8.22.0(8.23.0 — 개발 서버와 시험에서만 쓴다) · `cross-spawn`(윈도우만). 배포되는 게임에는 들어가지 않는다. 설치 폴더를 메인 체크아웃과 같이 써서 이 브랜치에서 올리지 않았다 — 5.6 앞에서 따로 올린다.
> - **1부 보안 검토 — 꼭 막아야 할 구멍 없음**(위조 · 남의 자리 넘겨받기 · 방장 뺏기는 막혀 있다). 고친 것: 거절한 손님은 방의 하루 몫에 세지 않음 · 64KB 넘는 메시지는 바로 도배 · 차와 트랙 등의 id는 영숫자와 `._-`만 · 도배 횟수는 나갔다 와도 이어 셈(`left`에 `floods`, 도배로 닫힌 적이 있으면 방이 끝날 때까지 기억) · 닉네임 「방장」 · 「방장님」 금지 · 48시간 지난 `rooms` 줄 지우기. **화면이 지킬 것(2 · 3부)**: 채팅 · 닉네임 · id는 `textContent`로만 그린다, id로 찾을 때는 `Object.hasOwn`(모르는 시간대면 `Cinema.ts`가 던진다). **알고 받아들인 것**: 거짓 결승(기록을 믿기로 했다 — 내보내면 끝) · 숫자 6자리 추측(열린 방 10개에 한 주소로 약 17일에 하나, 들어오면 자리가 보인다) · 내보낸 명단은 그 방이 끝날 때까지만 · 다른 계정으로 돌아오기 · 만든 사람이 계정을 지우면 코드가 바로 죽음. **안내 문구**: 「채팅은 저장하지 않습니다」는 참이고 「방이 끝나면 모두 지웁니다」는 쓰지 않는다. 5.7에서 문(Pages) 로그에 주소의 쿼리가 남는지 한 번 본다.
> - **2.9 출발 자리와 방 AI — 끝**(`src/sim/race/roomGrid.ts` — 봇도 쓴다 · `src/app/room/roomAi.ts`, 검토 반영까지): ① 한 줄 네 자리를 **가운데부터**(−1.6 → 1.6 → −4.8 → 4.8m) 채운다 — 뒤에 더 와도 서 있던 차가 옮기지 않고, 둘일 때 시안과 같다. 셋부터 목록 차례와 화면의 좌우가 어긋나는 것은 차 위 이름표가 있으니 받아들인다. ② **앞줄은 출발선 26m 뒤**(본문의 6m가 아니다) — 6m면 갠트리가 대기실 화면을 가로지르고 추적 카메라에서 신호등이 안 보인다. AI는 34m부터, 맨 뒤 82m(두 트랙 90m까지 곧음). 대기실과 레이스가 같은 자리를 쓴다. ③ 「자유」 방의 AI 등급은 **방장 차의 등급**(「정한 것」 표 그대로): 대기실은 `aiClassOf(room.config.classes, 방장 자리의 carClass)`(`src/app/room/classLimit.ts`), 레이스는 `race.aiClass`를 넘긴다. 둘이 다르면 출발하는 순간 AI 차가 바뀌므로 한 함수로 묶고 시험한다(2.10). ④ 2.10의 카메라는 첫 사람이 아니라 **줄의 맨 오른쪽 차**에 맞춘다(셋부터 −4.8에 선 셋째가 가장 가깝다). ⑤ 서 있던 차가 옮겨 앉는 때: 첫 판 뒤 새 손님(맨 앞) · 누가 나감 · 「빼고 출발」 · 다섯째 사람(AI 줄이 8m 물러남) → 2.10은 순간 이동으로 보이지 않게, 3.9는 카메라 전환과 겹쳐 본다. ⑥ 노면에 그려진 출발 칸(`trackMaterials.ts`, 두 줄 엇갈림)이 네 대 나란히와 맞지 않는다 — 2.10의 스크린샷에서 본다. ⑦ 자리 넷의 한 바퀴 차이는 0.04~0.30초(오른쪽이 대체로 빠름). ⑧ AI 배정이나 출발 자리를 바꾸면 `ROOM_RULES`를 올린다(`roomRules.test.ts` · `roomAi.test.ts`가 알려 준다).
> - **3.3 받은 자세의 재생 — 끝**(당겨 그리기로 바꾼 뒤 검토까지 — 새 주행 32대로도 같은 숫자)(`src/sim/race/motionLerp.ts` · `src/app/room/{livePoseBuffer,wallHold,livePoseTestKit}.ts`): 표본 사이의 위치 · 방향은 곡선, 마지막 표본 뒤로는 가던 대로 0.7초까지 이어 가고 0.3초에 옅어진다, 되살아날 때는 빠르기까지 이어 옮기고, 5m 넘게 어긋나면 미끄러지지 않고 사라졌다가 제자리에 나타난다. **쓰는 법(3.5 · 3.7)**: 친구마다 `LivePoseBuffer`; 받을 때 `buffer.push(samples, now)`(`now` = 서버 시각으로 낸 틱, 소수); 프레임마다 `buffer.poseAt(now, pose)` → `hint = holdInWalls(track, pose, params, hint)`(차 모서리까지 도로 안에. `hint`는 차마다 하나, 새 판 · 새 트랙이면 -1) → `fadeAt(now)`(안 보여도 매 프레임). 판을 지을 때 출발 자리를 0틱 표본으로 넣고(`push([표본], 0)`), 판마다 새로 만든다(표본을 판 끝까지 들고 있다 — 20분에 일곱 대면 46MB. 버리는 때가 화면마다 달라 간격이 최대 1.7초 어긋났다). 서버 시각을 모르는 동안(`-Infinity`)은 넣지 않는다. 한 프레임에 온 것을 모두 넣은 뒤 순위를 견준다. 못 보내고 버린 표본의 복귀 표시는 다음 표본으로 옮긴다. 표본 간격은 `POSE_TICKS`(`src/online/room/poseCodec.ts`) 하나다. **4.3**: 내 시계가 2초 넘게 뒤처지면 친구 표본이 버려져 옅어진다(서버 시각을 다시 재면 돌아온다). 화면으로는 아직 못 봤다 — 옅어지는 모습 · 벽에 세게 박을 때 되돌아오는 모습 · 트랙 복귀 · 결승 뒤 표본이 끊긴 차는 3.7에서 본다.
> - **3.2 방 시계 · 3.4 순위와 간격 — 끝**(검토 반영까지)(`src/app/room/{roomClock,roomOrder}.ts`): 「정한 것」 표에 더한 규칙 — 순위가 바뀌려면 **1m 여유**(지금 레이스의 `OVERTAKE.hysteresis`, 0.3초는 뺌) · 견주는 틱은 모두의 기록이 닿은 데까지(그래서 두 화면이 같은 차례로 바뀐다) · 2초까지는 모두를 기다리고, 그 뒤로는 소식이 끊긴 사람과의 앞뒤만 10초까지 그대로 두고 나머지끼리 견준다(그 사람은 제 PC에서 계속 달리고 있다 — 방의 `lost`를 `away`로 넘기지 않는다) · 결승은 견주는 틱이 그 기록을 지날 때 자리에 놓는다 · 추월 알림은 내가 앞지른 사람만, 같은 사람은 5초에 한 번. **3.5**: `new RoomOrder(runners, me)`(`{ log, ms, away }`, 값만 바꾼다), 내 표본도 `LivePoseBuffer`에 넣어 쓴다, 보내는 차례는 남은 표본 → `finish` → 그 뒤 표본, 내가 결승한 뒤에도 방 시계로 `update`를 계속 부른다, 나갈 때 `leave` 앞에 `stop`. **3.6**: `idle`이면 그 프레임을 조작 없이 돌고 `lost`면 `stop`을 보낸다. **친구를 추월해도 부스트와 점수는 주지 않는다**(알림만) — 순위가 네트워크 지연만큼 늦게 정해져 받는 때가 사람마다 다르고, 사람끼리는 슬립스트림도 없다(설계 8절). AI를 추월하면 지금 레이스 그대로. **3.8**: `order` · `rankOf(i)` · `gapMs(i)` · `aheadGapMs(i)` · `passed`(부를 때마다 읽는다), AI 줄도 `order.tick`의 거리로 견준다, 결과가 오면 `results`의 차례를 쓴다. 소식이 끊긴 친구가 끼면 `gapMs` · `aheadGapMs`가 `undefined`라 빈칸으로 둔다. **받아들인 한계**: 늘 1.9초 넘게 늦는 친구와의 앞뒤는 출발 때 그대로 굳는다 · 둘이 1m 안팎으로 계속 엎치락뒤치락하면 숫자가 3초 안에 되돌아오는 일이 1분에 0.2~8번(흔들림에 따라) — 친구와 달려 보고 거슬리면 여유를 넓힌다.
> - **친구 차는 「지금 시각」으로 당겨 그린다**(설계 5-5 · 「전송 규칙」의 재생 지연 200~450ms를 대신한다): 늦춰 그리면 친구가 0.22~0.28초 전 자리(15~20m 뒤)에 서서, 나란히 달리는 친구가 화면에 아예 없고 두 사람 모두 「내가 앞」으로 본다(80±30 · 10Hz에서 63%의 시간, 눈으로 본 추월과 순위 숫자는 3.3초 어긋남). 마지막 표본에서 가던 빠르기 · 돌던 몫 · 빨라지던 몫으로 지금까지 이어 그리고 새 표본과 어긋난 몫은 부드럽게 푼다 → 앞뒤 어긋남 중앙 10.7 → 0.05m · 둘 다 앞 0.2% · 추월과 숫자의 차 0.40초. 값으로 치르는 것: 튐 99% 1.1 → 2.0cm(눈에 안 띔), 친구가 벽을 박는 순간 0.1~0.2초 더 가고, 드리프트에서 옆으로 0.6m쯤 밀렸다 돌아온다(휘는 몫을 차의 방향이 아니라 지나온 길에서 재어 1.7m에서 줄었다). 2-b의 「지금 시각으로 당긴 예측 몸체」와 같은 자리다. `PlayoutDelay`는 지웠다. 옆 자리만 늦추는 안과 절반만 당기는 안은 더 나빴다. 견준 영상은 저장소에 두지 않았다. 알림이 한꺼번에 여럿일 때(8명이면 첫 6초에 화면당 2.1번) 보일 법은 3.8에서.
> - **2.5 `RoomLink`와 2.4의 화면 없는 부분 — 끝(검토 반영까지, App · Menu에는 아직 붙지 않았다)**(`src/app/room/roomLink.ts` · `src/online/room/invite.ts` · `launchParams` · `quickStart`): `new RoomLink(api, account, save)` — `view()`(방에 없으면 null) · `link.why`(끝난 까닭, 문구는 화면이) · `retry()` 하나가 「다시 연결」 · 「여기서 계속」 · 「다시 들어가기」를 다 한다. **붙일 때**: 2.4 — 코드 칸과 붙여 넣기는 `readInvite(글)`, `launchRoute`는 `takeQuickStart`의 `{ room }`을 받아 그 방으로, 나가거나 `kicked` · `ended` · `missing`으로 끝나면 `history.replaceState`로 주소의 `room`을 지운다(새로 고침이 그 방으로 되돌아가지 않게), `CLAUDE.md` URL 표에 `room` 줄. 4.4 — 설계 2-6 표에 없는 까닭의 문구를 더한다: `limited`(기다릴 초가 있음) · `flood` · `auth`; `ended`는 30분 쉼과 6시간 수명 둘 다라 두 경우에 맞는 말로; 새 방을 만들다 `version`이면 돌아갈 방이 없으니 「같은 방으로 돌아옵니다」를 뺀다; 「내보냈습니다」와 「다시 들어갈 수 없습니다」는 둘 다 `kicked`이고 `view().room`이 있는지로 가른다. 2.6 · 4.4 — `version`은 `markQuickStart(s, { room })` 뒤 새로 고침, `account`로 끝났으면 App이 `sync.sync()`를 한 번 부른 뒤라야 `retry()`가 통한다. 2.7 — `send()`가 false면 안 간 것. 2.8 — 차고에 들고 날 때 `setGarage(true/false)`를 꼭 짝지어(넘겨 보는 차는 친구에게 알리지 않는다). 2.10 — `setLoading(true, 퍼센트)`는 매 프레임 불러도 된다. App — 시작과 `visibilitychange`마다 `setVisible`. 새 방의 처음 설정은 마지막 트랙 · 시간대 · 날씨에 2랩, 등급 자유. 3.5 — `link.client`는 방에 들어갈 때마다 새것.
> - **3.1 주행 · 결승 · 결과 시안 — UI/UX 검토 반영까지 끝(사용자 확인 전 — 대기실 여덟 장 뒤에 아홉 장)**(`lab/hud.html?room=<상태>` 45상태, `scripts/docs/race-{plates,start-video}.mjs`): 배지는 사람끼리만 센다 · 타워에는 AI 줄이 없고(결과표에만) 차이는 **나와의 차이** · 이름표는 가까운 3대(두 층까지, 카운트다운에는 모두), 시간 차는 바로 앞사람에게만 · `OVERTAKE`는 연달으면 `×2`로 모은다 · 추월당함은 번쩍임만(글 없음) · **결승 순간**: 나보다 빠른 기록이 더 나올 수 없게 되면(남은 모두의 `log.lastTick`이 내 결승 시각을 지남, 보통 1초 안) 바로 지금 레이스처럼 `WINNER`와 색종이, 그 전과 끊긴 사람이 있을 때만 `FINISH`; 주행 HUD는 걷는다; 「…보다 0.08초 늦었습니다」(「Kyun −0.08」은 부호를 몰라 문장으로) · 결과표의 달리는 줄은 「620m 남음」, 완주 못 한 줄은 순위 칸을 비우고, 내 순위가 정해지면 채워지는 중에도 큰 P2/4. **구현할 때**: 이름표를 떼는 기준은 15m가 아니라 「이름표가 내 차 그림과 닿음」 (닿으면 떼고 8u 떨어져야 다시) · `GhostCar`에 색(몸체 섞기 0.55 · 테두리 0.45) · 불투명도 1.6배(카메라에서 7m면 절반, 17m부터 제값) · 유리와 타이어를 어둡게 하는 유니폼 · 낮 미등 0.35 · 밤과 비의 밝기 바닥 0.3 — 시안은 `lab/raceStage.ts`가 셰이더 문자열을 고쳐 흉내 냈으니 구현은 `GhostCar` 안에 · 내 차와 카메라 사이에 든 친구 차도 옅게 · `OvertakePop`에 ×n과 바로 끄기, `PositionBadge`에 번쩍이지 않는 바뀜 · 결승은 `CinemaOverlay.showFinish` · `celebrate` · `setCinema(true)` 그대로 + 순위 없는 `FINISH` · `TIME UP`과 한 문장 자리 · 결과표는 지금 `Results`의 칸 + 줄 상태(남은 거리 · 끊김 · 완주 못 함 · 순위 없는 AI) · 끊긴 사람 때문에 순위가 바뀔 수 있으면 머리는 `FINISH`와 「…의 기록을 기다리는 중」이고 순위 칸을 비운다 · `ControlsHint`의 Esc 문구를 바꿀 수 있게(「레이스 포기」). 자리 색 여덟은 `lab/roomRacers.ts`(색약에서도 가장 가까운 쌍의 색 차 15 이상). 남은 약점: 노을 역광에서 먼 청록 차는 거의 안 보인다(이름표로만). **사용자에게 물을 것**: 친구 차 색 세 안(자리마다 정해진 색 추천 — 고르면 대기실 목록에도 같은 색 띠) · 결과표의 AI 줄을 기록 순으로 사이에 둘지 사람 아래로 모을지.
> - **2.2 사용자 확인(진행 중)**: 1/8 방장 화면 — 틀은 그대로 좋음. 고친 것: 채팅의 닉네임과 말 사이를 넓힘(10 → 18u) · 사용자가 글자가 모두 흰색 · 검정 계열이라 강조색 하나를 제안해 「✓ 준비 완료」(목록과 차 위 이름표의 ✓)를 초록 `--gain`으로(확정 — 이 화면의 강조색은 이것 하나) · 채팅은 이름 뒤에 이어 쓰되 이름은 흐리게 · 말은 밝게(확정, 말이 시작하는 자리를 맞추는 안은 짧은 이름이 말과 멀어지고 폭이 줄어 버림). 2/8 손님 화면 — 「방장」이 더 잘 보이게 해 달라고 해 금색 왕관(`--medal-gold`)을 「방장」 앞과 차 위 이름표에 붙이고 글자를 굵게(확정, 혼자인 방에는 없다). 3/8 혼자일 때 — 큰 코드가 버튼보다 먼저 보여 링크와 코드가 무엇이 다른지 헷갈려 함 → 「초대 링크 복사」를 먼저, 코드는 버튼 아래 한 줄(20u는 작고 40u는 크다고 해 28u), 「친구를 기다리는 중」은 그 줄 오른쪽 끝. 5/8 AI 방 — 장면의 AI 차에도 「AI」 칩 + 이름을 사람 이름표보다 작고 흐리게(확정). 지붕 위에 두고 서로 겹치면 위로 올리며, 좁은 창에서 목록 뒤에 있는 차에는 달지 않는다. 4/8 여덟 명 — 채팅 폭을 600 → 860u로 넓히고(차 아래 빈 노면까지, 글자에 그림자) 긴 말의 둘째 줄은 다른 게임처럼 맨 앞에서 시작(사용자 결정), 보이는 줄은 여섯(60자 꽉 찬 말 셋), 밝은 노면 위에서도 읽히게 글자 둘레를 어둡게. **휠로 지난 말을 올려 본다**(사용자 요청 — 더 있는 쪽 끝이 옅어지고, 올려 둔 동안 새 말이 오면 자리를 지키며 입력 줄 오른쪽 끝에 「새 메시지 ↓」, 누르거나 내가 말을 보내면 바닥으로. PgUp · PgDn도). 지난 말은 이 방에 들어온 뒤 받은 것만, 브라우저 메모리에 최근 100개(서버는 저장하지 않으므로 새로 고치면 비워지고, 레이스를 하고 돌아와도 남는다). 낮은 창(세로 800 이하)에 여섯 명부터는 사람 줄을 44u로 낮춰 1280×720 여덟 명에서도 다섯 줄. 좁은 창에서는 채팅 폭이 화면 가운데를 넘지 않는다(차 이름표와 겹쳤다). (확정.) **채팅 이름은 사람마다 다른 색 + 쌍점**(확정 — 글자용 자리 색 여덟 `#f79a48 · #74b1ff · #ff8fc8 · #cdea58 · #4cc3cf · #d9ccff · #e0c39a · #f0907f`, 굵기 700, 말과 사이 10u). 목록의 닉네임 앞에 같은 색 세로 띠를 두어 색의 뜻을 배우게 한다(AI와 혼자인 방에는 없음). 쌍점과 굵기는 색약에게도 갈리게 하는 단서다. 버린 안: 하늘색 하나(누가 말했는지 안 보임) · 굵은 흰 이름(말이 흐려짐) · 옅은 판(누르는 단추처럼 보임). **차 등급 제한**은 「그 등급만」에서 「그 등급 이하」로 바꿈(사용자 결정: 제한 없음 · A 이하 · B만 — 본문의 `carClass` · 「그 등급 탭만」 · 「S 등급 차만」보다 우선). 방은 등급의 순서를 모르고 고를 수 있는 등급의 목록만 받는다. AI는 방장 차의 등급, 그것이 제한을 넘으면 허용된 가장 높은 등급.

**Goal:** 아는 친구 2~8명이 링크나 숫자 코드로 한 방에 모여, 같은 트랙을 같은 순간에 출발해 서로의 반투명한 차와 순위를 겨루고 방으로 돌아와 다시 달린다.

**Architecture:** 방 규칙은 런타임을 모르는 순수 상태 기계(`src/online/room/`) 하나이고, 배포에서는 Cloudflare Durable Object가, 개발·시험에서는 Node `ws` 서버가 같은 규칙을 얇게 감싼다. 입장권은 Vercel(`api/room.ts` + Neon `rooms`)이 서명해 주고, 그 뒤로 브라우저와 방이 WebSocket으로 직접 주고받는다. 각자 PC가 자기 차와 AI만 물리로 달리고(방 시계에 묶은 목표 틱), 친구 차는 받은 자세를 보간해 `GhostCar`로 그린다. 게임에는 세 번째 종류 `room`으로 붙고 계정 기록·랭킹 길은 타지 않는다.

**Tech Stack:** TypeScript · Three.js 0.186.1 · Vite 8 · vitest 5 · Playwright · Vercel 함수 + Neon(PGlite) · Cloudflare Workers + Durable Objects(SQLite 저장소, WebSocket 휴면) · `wrangler` · `@cloudflare/vitest-plugin` · `ws`(개발·시험 전용)

설계: [`2026-12-22-friend-rooms-design.md`](2026-12-22-friend-rooms-design.md) — 1절 결정 표가 기준, 9절 「버린 지적」은 다시 꺼내지 않는다. **이번 범위는 2-a까지**다. 2-b(충돌, 3-6절)는 사용자가 2-a를 친구와 달려 본 뒤 따로 계획한다.

---

## 모든 작업의 완료 조건

1. 실패하는 시험 먼저 → 최소 구현 → 통과. 순수 규칙·코덱·시계·뷰모델·서버는 예외 없다. 픽셀은 스크린샷으로 본다.
2. `npm run typecheck`와 `npm test`(기준: 235파일 3,782개), 화면을 건드렸으면 관련 `*.browser.test.ts`. `worker/`를 건드렸으면 `npm --prefix worker test`. 서로 상관없는 시험 묶음은 동시에 돌린다(브라우저 시험끼리는 GPU 때문에 하나씩).
3. 구현 서브에이전트와 **다른** 검토 서브에이전트가 이 문서·설계·diff로 검토 → 타당한 지적만 고친다. 버린 지적은 이유와 함께 「현재 상태」에.
4. 화면은 아래 「화면 절차」를 따른다.
5. 커밋은 한국어 `type: 요약`(35자 이내), `git add`는 파일 하나씩. 푸시·PR·배포는 사용자 승인 뒤.
6. `src/sim`의 물리·판정은 고치지 않는다. `SIM_VERSION`과 기준 파일 넷(지문·기준값·한 바퀴 고정본·엔진 간 기준)이 그대로여야 한다.
7. 새 화면 문구는 쉬운 한국어로 쓰고, 처음 보는 사람이 뜻을 모를 낱말·줄임말을 쓰지 않는다. 화면에 '고스트'·'로비'·'호스트'를 쓰지 않는다(코드 이름만).

### 화면 절차(대기실 · 들어가기 · 주행 · 결승 · 결과 · 오류 · 휴대폰 모두)

① `lab/` 시안(가짜 데이터 + 실제 게임 사진)으로 모든 상태 → ② 1920×1080 · 1280×720 · 1024×768 스크린샷 → ③ UI/UX 전문 서브에이전트 검토(상용 게임과 견줌, **뺄 것**도 찾게 한다) → ④ **★사용자 확인**: 한 장씩, 설명 하나씩 차례로 → ⑤ 확인받은 모습대로 붙인다 → ⑥ 실제 게임 화면으로 한 번 더 ②③ → 달라진 것이 있으면 ④.

### 사용자가 멈춰 보는 곳(★)

| 곳 | 무엇 |
|---|---|
| 이 계획 | 확인 뒤 0부 시작 |
| 0.1 | Cloudflare 가입 · 로그인(사용자가 직접), 실험용 방 올리기 승인 |
| 2.2 | 대기실 · 들어가기 · 오류 · 휴대폰 시안 |
| 3.1 | 주행 · 결승 · 결과 시안(상대 차 색 세 안, 출발 자리) |
| 2.11 · 4.5 | 게임에 붙인 실제 화면 |
| 5.6 · 5.7 | 푸시와 PR · 배포 |

---

## 정한 것(설계에 없던 세부 · 달라지는 점)

| 항목 | 정한 값 | 까닭 |
|---|---|---|
| Worker 자리 | `worker/` — **자기 `package.json`·잠금 파일·`node_modules`**. 규칙은 `../src/online/room/`을 그대로 가져온다 | `wrangler`가 공유 `node_modules`와 Vercel 설치에 섞이지 않는다(CLAUDE.md 「함정」). 워크트리에서 `npm --prefix worker ci`가 안전하다 |
| 루트의 새 의존성 | `ws` 8.22.0 · `@types/ws` 8.18.2(devDependencies) | 이미 vitest·happy-dom이 끌어와 깔려 있는 바로 그 버전이다. `npm install --package-lock-only --ignore-scripts`로 잠금 파일만 고친다 |
| Worker 시험 도구 | `@cloudflare/vitest-plugin`(1.13 — vitest 4.1·5 지원). `vitest-pool-workers`는 vitest 4 전용이라 쓰지 않는다 | npm peerDependencies 확인(2026-12-22). 휴면 시험은 `evictDurableObject(stub)` |
| 방 규칙의 꼴 | `step(room, event, now) → { room, effects }`. `room = { core(저장), conns(소켓 첨부) }`, 효과는 `send`·`close`·`wake(시각)` 셋 | 설계 4-3. 저장·타이머·소켓을 규칙이 모른다 |
| 방이 아는 것 | 트랙·날씨·등급은 24자, 차는 32자 이하 글자(가장 긴 차 id가 28자다), 자세는 256B 이하 바이트. 뜻은 모른다 | 게임을 배포해도 Worker를 건드리지 않는다 |
| 버전 | 소켓을 열 때 `v`(전송 규칙 `ROOM_PROTOCOL`)와 `build`(`SIM_VERSION`.`ROOM_RULES`). `v`가 다르면 닫고(새로 고침 안내), `build`가 섞이면 출발만 막는다 | 설계 2-6 |
| 입장권 전달 | 소켓 주소 `?ticket=`. Worker가 서명·Origin을 먼저 보고 틀리면 방 객체를 깨우지 않는다 | 60초짜리이고 방은 자리마다 더 새 `iat`만 받는다. 무작정 두드리는 요청이 방의 몫을 덜 쓴다 |
| 방 주소 | 입장권 답에 `url`을 싣는다(Vercel 환경 변수 `ROOM_URL` = Pages 문의 `wss://….pages.dev`, 개발은 같은 서버의 `/room-ws`) | 주소를 바꾸거나 끌 때 게임을 다시 빌드하지 않는다. `ROOM_OFF=1`이면 입장권을 주지 않는다 |
| 끝난 방 확인 | `GET /api/room?code=`는 표에서 찾은 뒤 Worker의 `/peek`(서명, 1.5초 안)로 살아 있는지 묻는다. 답이 없으면 표만으로 답한다 | 표만 보면 유휴로 닫힌 방도 6시간 동안 「있음」이라, 계정을 만든 뒤에야 끝난 방인 것을 안다 |
| AI 목록 | 방은 AI 번호 목록 `ai: number[]`만 갖고(더하기 = 가장 작은 빈 번호), 드라이버·차는 브라우저가 `roomAi(code, 번호, 등급)`로 똑같이 뽑는다. 등급은 방 설정, 자유면 방장 차의 등급 | 방이 게임을 모른 채 모든 화면이 같다. 가운데 줄을 빼도 나머지 줄이 바뀌지 않는다 |
| 순위 | 사람끼리 **모두의 기록이 있는 가장 늦은 같은 틱**에서 달린 거리로 줄을 세우고, 간격은 뒤차가 그 거리를 지난 틱 − 앞차가 같은 거리를 지난 틱 | 설계 3-5의 뜻(그림이 아니라 같은 시각의 기록끼리)을 지키면서, 표지를 쌍마다 견줄 때 생기는 「A>B>C>A」가 없다 |
| 추월 알림 | **1m 넘게 앞서야** 바뀐 것으로 친다(처음 정한 0.3초는 뺐다 — 재 보니 1m만으로 덜 깜빡이고 알림이 0.4초 빠르다). 1초 넘게 지난 추월은 알리지 않는다 | 나란히 달릴 때 깜빡이지 않게(설계 2-4) |
| 결승 기록 | `RaceProgress`의 랩 시각(관문 통과를 틱 안에서 보간)을 더한 ms. 마감은 1등 ms + 30,000 | 틱(8.3ms)보다 촘촘해 헛된 공동 순위가 줄고 `src/sim`을 고치지 않는다 |
| 달리는 중의 랩 | 랩을 마칠 때마다 `lap` 한 번을 보낸다 | 기다리는 사람의 「2/2랩」, 끊긴 사람의 순위에 쓴다. 자세 바이트를 방이 풀지 않는다 |
| 우승 | 사람 둘 이상이 출발한 판만 센다 | 출발할 때 겨룰 친구가 있던 판이다. 친구가 도중에 나가거나 포기해도 끝까지 달린 사람의 우승으로 센다 |
| 하루 예산 | Worker 안의 `Budget` 객체 하나. 방은 입장·출발·판 끝에 쓴 양을 알리고 단계(보통·새 방 금지·새 레이스 금지·입장 금지)를 받는다. 방 하나는 하루 1.5만 요청까지. UTC 0시(한국 09:00)에 비운다 | 무료 한도는 계정 전체 몫이라 방마다 세면 모른다 |
| 배포 때 열린 방 | `code_update_strategy: { mode: 'deferred', max_delay: 3600 }`(초 단위 숫자) | 기본 300초면 달리는 방이 끊길 수 있다. 휴면한 방의 소켓은 새 코드로 바뀌어도 이어진다 |
| 가린 창 | rAF가 멈추므로 전용 Web Worker 타이머로 0.25초마다 방 시계를 민다(그리지 않고 물리와 전송만) | 다른 사람 화면에서 차가 사라지지 않게. 0.3에서 확인하고 정한다 |

### 전송 규칙 한눈에

```ts
// src/online/room/protocol.ts
export const ROOM_PROTOCOL = 1;
export const ROOM_MAX = 8;
export const PING = 'p', PONG = 'q'; // 자동 응답 핑(방을 깨우지 않는다)

export interface RoomConfig { trackId: string; laps: number; timeOfDay: string; weather: string; carClass: string | null }
export type Away = 'garage' | 'loading' | null;

/** 브라우저 → 방(글자 프레임 JSON). 자세는 이진 프레임. */
export type ClientMsg =
  | { t: 'car'; carId: string; paint: number | null; carClass: string }
  | { t: 'ready'; on: boolean }
  | { t: 'away'; what: Away; pct?: number }
  | { t: 'visible'; on: boolean }                  // 방을 보고 있는지(방장 승계에 쓴다)
  | { t: 'chat'; text: string }
  | { t: 'config'; config: RoomConfig }            // 방장
  | { t: 'ai'; add: true } | { t: 'ai'; remove: number } // 방장
  | { t: 'kick'; id: number }                      // 방장
  | { t: 'start'; without: number[] }              // 방장. 준비 안 한 사람 = without과 같아야 출발
  | { t: 'lap'; laps: number; distance: number }
  | { t: 'finish'; ms: number; bestLapMs: number }
  | { t: 'stop'; distance: number }                // 마감 · 포기 · 30초 넘게 밀림
  | { t: 'time'; c: number }
  | { t: 'leave' };

/** 방 → 브라우저. */
export type ServerMsg =
  | { t: 'welcome'; you: number; resume: string; now: number; room: RoomView }
  | { t: 'room'; room: RoomView }                  // 바뀔 때마다 통째로(8명 2~3KB, 나가는 것은 무료)
  | { t: 'go'; race: RaceView; now: number }
  | { t: 'chat'; id: number; nick: string; text: string }
  | { t: 'notice'; what: Notice; id: number; nick: string }
  | { t: 'finish'; id: number; ms: number; deadlineMs: number }
  | { t: 'time'; c: number; s: number }
  | { t: 'no'; why: 'unready' | 'build' | 'class' | 'budget' | 'alone' };

/** 닫는 까닭(WebSocket close code). 4000번대는 다시 잇지 않는다(4010만 잇는다). */
export const CLOSE = { replaced: 4001, version: 4002, kicked: 4003, ended: 4004, budget: 4005, flood: 4006, full: 4007, missing: 4008, auth: 4009, retry: 4010 } as const;
```

## 측정해 둔 기준

- 무료 한도(하루, UTC 0시 초기화, Cloudflare 문서 2026-12-22): 요청 10만(들어오는 메시지 20개 = 1, **나가는 메시지·프로토콜 핑은 무료**) · 지속 13,000 GB-s(128MB 고정 → 깨어 있는 방 약 28.9시간) · 줄 쓰기 10만(`setAlarm` 한 번 = 한 줄).
- 아직 모르는 것(5.7에서 본다): 한도를 넘겼을 때 열린 연결 · 자동 응답 핑이 요청으로 세지는가.
- 휴면은 10초 동안 일이 없고 `setTimeout`·바깥 요청이 없을 때. 소켓 첨부 상한 16,384B. 알람은 객체마다 하나.
- 자세: 표본 36B(틱 4 + 움직임 27 + 거리 4 + 표시 1), 10Hz면 묶음 1~2개, 5Hz면 3개 → 110B. 8명 2랩(약 3분) ≈ 메시지 7,200개 = **360요청** → 시험 상한 450.
- 한 틱 비용 약 1.4µs(차 한 대, 1-c 계획) — 30초 밀린 것(3,600틱 × 8대)을 한 번에 따라잡아도 수십 ms다. 충돌 고리까지의 실제 값은 3.6에서 잰다.
- 출발 직선 폭: 해안 16m · 도심 14m → 네 대를 3.2m 간격(±1.6 · ±4.8m)으로 나란히 세울 수 있다.
- 0부에서 잰 값(지연 · 방 객체 위치 · 반투명한 차 7대의 프레임 비용)은 맨 위 「현재 상태」.
- 같은 때 KT 회선에서 Cloudflare까지 연결하는 시간: `workers.dev`(104.21 · 172.67 대역) 약 140ms · `pages.dev`(172.66.44~47 대역) 약 8ms. 대역마다 길이 다른 것이라 언제든 바뀔 수 있다 → 배포 뒤 `/cdn-cgi/trace`의 `colo`로 확인한다. Pages 함수 요청은 Workers와 같은 하루 10만 몫이고, 서비스 바인딩은 요청을 더 세지 않는다(문서) — 연결마다 1번뿐이다.

---

## 0부 — 착수 전 실험

### Task 0.1: Cloudflare 계정과 메아리 방 ★

**Files:** Create `worker/{package.json,tsconfig.json,wrangler.echo.jsonc,src/echo.ts}` · `scripts/room/echo-bench.mjs`

1. 사용자에게 가입 절차를 쉬운 말로 안내한다(가입 → 메일 확인 → Workers 메뉴를 한 번 열어 `workers.dev` 이름 정하기). 카드를 요구하면 멈추고 알린다. 로그인은 `wrangler login --device --browser=false --scopes …`를 띄우고 나온 코드를 사용자가 휴대폰에서 허용한다(5분 안, 2026-12-22 확인 — 휴대폰 앱에서는 `!` 명령이 돌지 않는다).
2. `echo.ts`: `acceptWebSocket` + `setWebSocketAutoResponse` + 받은 이진 프레임을 나머지에게 중계 + `time` 답. 객체는 `locationHint: 'apac-ne'`로 만든다. `/where`는 객체에서 본 Cloudflare 위치.
3. **올리기 전에 사용자 승인** → `wrangler deploy`.
4. `echo-bench.mjs`(1분 안쪽): 소켓 8개를 열고 10Hz로 60초 — 왕복 지연 중앙값·95%·최대, 순서 뒤바뀜. 이어서 15초 쉬고 첫 메시지 지연(휴면에서 깨는 값). 메시지 수를 알고 있으니 대시보드의 요청 수와 견줘 20:1과 핑 과금을 확인한다.
5. 기대: 95% 지연 100ms 안쪽. 200ms를 넘으면 친구 차가 얼마나 어긋나는지 다시 재고 사용자에게 알린다.

커밋 `chore(방): 지연을 재는 메아리 방 추가`. 실험이 끝나면 `echo.ts`는 1.12에서 진짜 방으로 바뀐다.

### Task 0.2: 반투명한 차 7대

**Files:** Modify `lab/ghost.ts`(`?n=7&quality=low`)

- 서로 다른 차 7대를 나란히 세우고 주행 거리에서 본다. 잴 것: 그리기 횟수, 프로그램 수(`renderer.info.programs` — 14개 재질 인스턴스가 하나를 같이 쓰는지), 0대와의 프레임 차(직렬 GPU 기다림 — `scripts/perf` 방식), 모션 블러 몸체 1·3·7.
- 합격: 낮음 품질 1280×720에서 7대가 AI 7대보다 무겁지 않고, 프로그램 +2 이하(처음 적은 3ms는 근거 없는 값이라 바꿨다 — 「현재 상태」).

커밋 `feat(lab): 반투명한 차 여러 대 보기`.

### Task 0.3: 브라우저 동작 확인

**Files:** Create `lab/room-probe.html` · `lab/room-probe.ts`

- 가린 탭에서 `setInterval`과 Web Worker 타이머의 실제 간격(5분 이상 가렸을 때 포함), 소켓이 열려 있을 때의 차이 — 크롬 · 사파리 · 파이어폭스.
- 사파리 · 파이어폭스 전체 화면의 Esc: 브라우저가 전체 화면을 먼저 끈다. 방 레이스에서 첫 Esc는 전체 화면만 끄고 알림을 띄우지 않는 것으로 되는지(400ms 삼키기 규칙 그대로).
- 메인 메뉴 여섯 항목이 1024×768 · 1280×720에서 일시정지 화면 정렬과 「다음 레이스」 카드에 걸리지 않는지(스크린샷).
- 결과를 「측정해 둔 기준」에 적는다. 커밋 `docs: 친구 방 착수 전 실험 결과`.

**0부가 끝나면** 사용자에게 결과를 쉬운 말로 한 번 알린다(지연이 사람에게 어떻게 느껴지는지, 무료 한도로 하루에 몇 판인지).

---

## 1부 — 방 규칙과 서버

### Task 1.1: 공용 꼴과 메시지 검사

**Files:** Create `src/online/room/protocol.ts`(위 「전송 규칙」) · `src/online/room/parse.ts` + `parse.test.ts`

- `parseClient(text: string): ClientMsg | undefined` — 모르는 `t`, 틀린 꼴, 1KB 초과, 24자 넘는 id, 랩 1~5 밖, 유한하지 않은 수는 모두 `undefined`. 던지지 않는다. 모르는 칸은 버리고 아는 칸만 새 객체로 옮긴다.
- 채팅 글: NFC, 제어 문자·줄바꿈 제거, 앞뒤 공백 제거, 60자(코드포인트), 빈 글은 `undefined`.
- 시험: 종류마다 정상 하나 + 경계 + 깨진 JSON · 배열 · `__proto__`.
- 커밋 `feat(방): 전송 규칙과 메시지 검사`.

### Task 1.2: 채팅 욕설 가리기

**Files:** Create `src/online/room/chatFilter.ts` + `chatFilter.test.ts`(목록은 `src/online/bannedWords.ts`를 같이 쓴다)

- `maskChat(text: string): string` — 욕설 낱말만 「***」로. 막지 않는다. 닉네임 규칙(부분 일치 + 예약어)을 그대로 쓰면 「공식 기록」·「시스템」이 걸리므로 **예약어는 빼고**, 부분 일치는 낱말 단위로 하되 봐주는 목록을 따른다.
- 시험: 평범한 문장 60개(「시발점」 · 「차 좀 고르고ㅋㅋ」 · 「패스 좀」 · 「class A로」 등)에서 가림 0, 욕설 20개는 모두 가림, 가린 뒤 길이 60자 이내.
- 커밋 `feat(방): 채팅 욕설 가리기`.

### Task 1.3: 상태 기계 ① — 입장 · 자리 · 준비 · 방장

**Files:** Create `src/online/room/{state.ts,step.ts}` + `step.test.ts`

```ts
export interface Seat { id: number; nick: string; carId: string; paint: number | null; carClass: string; wins: number; joined: number; lostAt: number | null; lastIat: number; resumeHash: string | null }
export interface RoomCore {
  v: 1; code: string; createdAt: number; hostId: number; joins: number;
  seats: Seat[]; banned: number[]; config: RoomConfig; ai: number[];
  phase: 'lobby' | 'race' | 'results'; raceNo: number; lastOrder: number[];
  race: Race | null; results: ResultRow[] | null; resultsUntil: number | null; idleSince: number;
}
/** 소켓마다의 값(휴면에서 살아남게 소켓 첨부에 둔다). */
export interface Conn { cid: string; id: number; build: string; ready: boolean; away: Away; pct: number | null; visible: boolean }
export interface Room { core: RoomCore; conns: Conn[] }
export type RoomEvent =
  | { e: 'join'; cid: string; id: number; nick: string; iat: number; build: string; create: boolean; car: CarPick }
  | { e: 'msg'; cid: string; msg: ClientMsg }
  | { e: 'drop'; cid: string }
  | { e: 'wake' };
export type Effect =
  | { x: 'send'; to: 'all' | string; msg: ServerMsg }
  | { x: 'close'; cid: string; code: number }
  | { x: 'wake'; at: number | null }
  | { x: 'end' }; // 방을 지운다
export function step(room: Room, ev: RoomEvent, now: number): { room: Room; effects: Effect[] };
```

규칙과 시험(하나씩 실패 → 구현):
- 첫 입장(`create`)이 방장. 아홉째 사람 `full`, 내보낸 사람 `kicked`, 만든 적 없는 방 `missing`, 옛 `iat` `auth`.
- 같은 선수가 또 들어오면 옛 소켓은 `replaced`로 닫히고 자리·우승 횟수는 이어진다.
- 사람이 들어와 사람 + AI가 8을 넘으면 번호가 가장 큰 AI가 빠진다. AI는 방장만, 8까지.
- 준비는 손님만. 차 · 설정이 바뀌거나 차고로 가면 풀린다(설정은 모두의 준비를 푼다). 등급이 정해졌는데 다른 등급 차면 준비할 수 없다(`no class`).
- 방장 승계는 대기실에서만: 끊긴 지 30초 → 준비했거나 화면을 보고 있는 사람 먼저, 그다음 들어온 순서. 레이스 중에는 바뀌지 않고 대기실로 돌아온 순간 정한다.
- 끊김: 대기실 30초 · 레이스 중에는 판이 끝날 때까지 줄을 남긴다. 스스로 나가면 바로 빠진다. 빈 방은 10분 뒤 `end`.
- 내보내기는 방장만, 자기 자신은 못 내보낸다.
- 커밋 `feat(방): 입장 · 자리 · 준비 규칙`.

### Task 1.4: 상태 기계 ② — 출발 · 결승 · 다시

**Files:** Modify `state.ts` · `step.ts`; Create `src/online/room/race.ts` + `race.test.ts`

- 출발 조건: 방장 · 대기실 · 이어진 사람 둘 이상 · `without`이 지금 준비 안 한 사람과 같음(그사이 달라졌으면 `no unready`) · 달릴 사람의 `build`가 모두 같음 · 예산. 명단을 굳히고 `goAt = now + 7000`, `seed`, `poseHz = 사람 ≤ 4 ? 10 : 5`.
- 출발 자리 순서: 지난 판의 역순(새로 온 사람은 앞), 첫 판은 들어온 순서.
- `finish`: `ms`가 `now − goAt`과 견줘 +2초보다 뒤면(아직 오지 않은 시각) 온 시각을 쓴다. 아무리 늦게 닿아도 제 기록을 믿는다. 첫 결승이 `deadlineMs = ms + 30000`을 정하고 모두에게 알린다. 더 빠른 `ms`가 늦게 오면 순위는 `ms`로 다시 세우되 마감은 당기지 않는다.
- 끝: 달리는 사람이 모두 결승 · 포기 · 끊김이면 바로, 아니면 마감 + 5초, 판 상한 min(20분, 랩 × 4분). 결과 = 완주자(ms순, 0.5ms 안은 공동) → 「완주 못 함」(달린 거리순). 우승 횟수는 1등(공동이면 모두)에게.
- 결과 8초 뒤 대기실: 준비 풀림, 레이스 중에 들어와 미리 준비한 사람은 그대로.
- 알람은 하나: `nextWake(room)`이 가장 가까운 시각(끊김 30초 · 마감 · 상한 · 결과 8초 · 유휴 30분 · 수명 6시간 · 빈 방 10분)을 낸다. 수명이 다해도 달리는 판은 끝낸다.
- 커밋 `feat(방): 출발과 결승 규칙`.

### Task 1.5: 무작위 순서와 휴면 내성

**Files:** Create `src/online/room/roomFuzz.test.ts`

- 시드 200개 × 사건 300개(입장 · 끊김 · 재입장 · 메시지 · 시간 밀기)를 섞는다. 사건마다 볼 것: 이어진 사람이 있으면 방장은 자리 안의 한 명 · 달리는 명단 ⊆ 자리(스스로 나간 사람은 결과에만) · 사람 + AI ≤ 8 · 자리 번호 중복 0 · 대기실에 `race` 없음 · 단계마다 앞으로 깨울 시각이 있음(영영 멈춘 방 0) · 닫은 소켓에 보내지 않음.
- 같은 시험을 사건마다 `core`는 JSON, `conns`는 첨부 꼴로 한 번 돌렸다 되살린 값으로도 돌려 효과까지 같은지 본다.
- 5초 안에 끝나게 한다. 커밋 `test(방): 무작위 순서와 휴면 내성`.

### Task 1.6: 자세 묶음 코덱

**Files:** Create `src/online/room/poseCodec.ts` + `poseCodec.test.ts`; Modify `src/sim/race/ghostCodec.ts`(프레임 하나 쓰기·읽기 함수를 밖으로 — 바이트는 그대로)

- `PoseSample { tick: number; frame: MotionFrame; distance: number; flags: number }`, `encodePoses(samples): Uint8Array`(머리 2B: 종류 · 개수, 표본 36B, 최대 7개 = 254B), `decodePoses(bytes): PoseSample[] | undefined`(길이·개수·유한한 수를 본다). 방은 앞에 자리 번호 한 바이트를 붙여 넘긴다(`relayFrame(seat, bytes)`).
- 시험: 왕복, 움직임은 저장된 기록 코덱과 같은 바이트, 틀린 길이·NaN·개수 거짓말은 `undefined`, 기존 `ghostCodec` 시험 그대로 통과.
- 커밋 `feat(방): 자세 묶음 코덱`.

### Task 1.7: 입장권

**Files:** Create `src/online/room/ticket.ts` + `ticket.test.ts`

```ts
export interface Ticket { v: 1; aud: 'room'; id: number; nick: string; code: string; use: 'create' | 'join' | 'peek'; iat: number; exp: number }
export function signTicket(t: Ticket, secret: string): Promise<string>;               // base64url(JSON).base64url(HMAC-SHA256)
export function openTicket(raw: string, secrets: readonly string[], now: number): Promise<Ticket | undefined>;
```

- WebCrypto(`crypto.subtle`)만 써서 Node · Worker가 같은 코드로 돈다. 비밀값은 32자 이상, 현재 · 이전 둘을 받는다. 견주기는 `crypto.subtle.verify`.
- 재입장 토큰: 무작위 32바이트, 방에는 SHA-256만, 쓸 때마다 바꾼다(`resume` 메시지).
- 시험: 왕복 · 한 글자 바꿈 · 만료 · 미래 `iat` · 옛 비밀값 · `aud` 다름 · 60초 초과 발급 거절.
- 커밋 `feat(방): 입장권 서명과 확인`.

### Task 1.8: 방 운전기 — 소켓과 규칙 사이

**Files:** Create `src/online/room/roomHost.ts` + `roomHost.test.ts`

- 배포와 개발이 같이 쓰는 한 겹: `RoomHost(port)`, `port = { load(): RoomCore | null; save(core); wake(at | null); sockets(): Sock[]; now() }`, `Sock = { send(data); close(code); attachment: Conn & Meter }`.
- 하는 일: 입장권 결과 → `join`, 글자 → `parseClient` → `step`, 이진 → 단계 문(레이스가 아니면 경고 한 번 뒤 닫기) → **저장도 규칙도 거치지 않고** 나머지에게 바로 중계. 효과 실행. `core`가 바뀐 때만 저장한다.
- 속도 제한(설계 4-5): 자세 초당 12 · 제어 초당 5 · 채팅 10초 5. 넘으면 `flood`로 닫고 3번이면 그 방에서 차단. 계수는 첨부에. 방 하나의 소켓은 12개까지(넘으면 `full`).
- 시험: 가짜 포트로 — 중계는 보낸 사람 빼고 · 자세 100개에 저장 0번 · 레이스 한 판(8명 2랩) 저장 30번 미만 · 포트를 버리고 새로 만들어도 이어짐.
- 커밋 `feat(방): 소켓과 규칙을 잇는 운전기`.

### Task 1.9: 개발용 방 서버

**Files:** Create `server/devRoom.ts` + `devRoom.test.ts`; Modify `server/{devApi,devEntry}.ts` · `package.json` · `package-lock.json`

- `ws`를 `noServer`로 켜고 개발·미리보기 서버의 `/room-ws` 업그레이드만 받는다(Vite HMR 소켓은 건드리지 않는다). 방 저장은 메모리. `runnerImport`로 늦게 불러오는 지금 길을 그대로 쓴다.
- 지연 흉내: `ROOM_LAG=80,30`(평균 · 흔들림 ms) — 주행 시험에서 쓴다.
- `ws` 추가는 `npm install --package-lock-only --ignore-scripts`(깔린 8.22.0 그대로). 끝나고 메인 체크아웃의 `node_modules`가 바뀌지 않았는지 본다.
- 배포 묶음에 들어가지 않는지 `server/boundary.test.ts`에 `ws` 금지를 더한다.
- 커밋 `feat(방): 개발용 방 서버`.

### Task 1.10: 방 클라이언트

**Files:** Create `src/online/room/client.ts` + `client.test.ts` · `src/online/room/serverTime.ts` + `serverTime.test.ts`

- `RoomClient({ open(url): WebSocket, enter(): Promise<TicketResult>, now(), later(fn, ms) })` — `state()` · `subscribe(fn)` · `send(msg)` · `sendPoses(bytes)` · `onPoses(fn)` · `leave()`. DOM을 모른다(봇도 이것을 쓴다).
- 재연결: 1 · 2 · 4 … 30초(흔들림 ±20%), 10번 뒤 멈춤. 먼저 재입장 토큰, 거절되면 새 입장권 한 번. `CLOSE` 4000번대는 까닭을 상태에 남기고 다시 잇지 않는다.
- 핑 10초마다, 25초 동안 답이 없으면 끊긴 것으로 친다.
- `ServerTime`: `time`을 이어진 직후 5번, 그 뒤 30초마다 — 왕복이 가장 짧은 표본의 차이를 쓴다. 바뀐 값은 초당 5ms까지만 따라간다(출발 전에는 바로). 시험: 한쪽만 느린 길 · 시계 이동 · 표본 튐.
- 커밋 `feat(방): 방 클라이언트와 서버 시각`.

### Task 1.11: 봇 시험

**Files:** Create `server/roomBots.ts`(화면 없는 참가자) + `server/roomBots.test.ts` · `scripts/room/bots.mjs`

- 봇 2 · 5 · 8명이 진짜 소켓으로: 입장 → 준비 → 출발 → 가짜 주행(미리 만든 자세) → 결승 → 결과 → 대기실 → 둘째 판. 시각은 `now` 주입으로 빨리 돌린다(실제 10초 안).
- 도중 끊김 · 방장 나감 · 내보내기 · 코드 틀림도 한 번씩.
- `bots.mjs --code 482913 --n 3`: 개발 서버의 방에 봇을 넣는 손 도구(시안·주행 확인에 쓴다). 계정은 개발 DB에만 만든다.
- 커밋 `test(방): 봇으로 두 판 돌리기`.

### Task 1.12: Worker

**Files:** Create `worker/src/{index.ts,room.ts,budget.ts}` · `worker/{vitest.config.ts,test/room.test.ts,test/budget.test.ts}` · `worker/wrangler.jsonc` · `worker/front/`(Pages 문); Delete `worker/src/echo.ts` · `worker/wrangler.echo.jsonc` · `worker/pages-echo/`

- 짓기 전에 Context7 · 공식 문서로 확인: `acceptWebSocket` · `serializeAttachment` · `setWebSocketAutoResponse` · `code_update_strategy` · `ratelimits` 바인딩(무료 요금제에서 되는지는 문서에 없다 — 안 되면 뺀다) · `cloudflareTest({ wrangler: { configPath } })`.
- `index.ts`: `GET /ws?ticket=`(Origin 허용 목록 → 서명 → 방 객체), `GET /ws?code=&resume=`, `GET /peek?ticket=`, `GET /status`(예산 단계만), 그 밖 404. 비밀값 `ROOM_SECRET` · `ROOM_SECRET_OLD`는 `wrangler secret`으로만 둔다.
- `front/`: `functions/[[path]].ts` 한 줄(`env.ROOM.fetch(request)`)과 서비스 바인딩뿐인 Pages 프로젝트. 한국 회선이 서울로 바로 닿게 하는 문이라 규칙을 두지 않는다. Worker는 `workers_dev: false`로 바깥 주소를 닫는다. 문과 방 서버의 이름은 달라야 한다(같으면 로컬에서 문이 자기 자신을 부른다).
- `room.ts`: `RoomHost`에 저장소 · 알람 · 소켓을 끼운다. `setTimeout` 없음.
- 시험(실제 런타임): 두 소켓 입장과 중계 · `evictDurableObject` 뒤 같은 자리와 단계 · 알람으로 마감 · 틀린 서명은 `/peek`이면 401, `/ws`면 받은 뒤 `auth`로 닫기 · 다른 Origin 403 · **8명 2랩 흉내의 요청 수 ≤ 450, 줄 쓰기 ≤ 40**.
- 커밋 `feat(방): Cloudflare 방 서버`.

### Task 1.13: 방 등록부와 입장권 발급

**Files:** Modify `server/db/schema.ts`(+ `schema.test.ts`) · `server/limits.ts` · `server/http/{handlers,env}.ts`(+ 시험) · `src/online/{types,api}.ts`; Create `server/rooms.ts` + `rooms.test.ts` · `api/room.ts`

```sql
CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY CHECK (code ~ '^[0-9]{6}$'),
  host_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

- 코드 뽑기: 무작위 6자리(`000000`~`999999`) → `INSERT … ON CONFLICT (code) DO UPDATE … WHERE rooms.created_at < now() - interval '48 hours' RETURNING code`, 겹치면 8번까지 다시.
- `GET /api/room?code=` → `{ room?: { host: string } }`(로그인 없이, 주소당 시간 120). `POST /api/room` `{ create: true }` | `{ code }` → `{ code, url, ticket }`(로그인 · 계정 머리글, 선수당 10분 30 · 만들기 시간당 10 · 주소당 시간 120). 6시간 넘은 코드는 없는 방. `ROOM_OFF` · 설정 누락은 503 `room`.
- 방 설정이 빠져도 다른 경로는 그대로 돈다(`depsFromEnv`가 전체를 막지 않는다 — 시험).
- 배포 함수는 9개(상한 12). 커밋 `feat(서버): 방 코드와 입장권`.

### Task 1.14: CI와 점검

**Files:** Modify `.github/workflows/ci.yml`(끝). `.github/workflows/room-status.yml`은 주소가 생기는 5.7에서

- CI에 `worker` 일 하나(`npm --prefix worker ci` → 타입 검사 → 시험). `room-status.yml`은 30분마다 `/status`를 본다.
- 커밋 `ci: 방 서버 시험 추가`.

**1부 끝**: 1부 전체를 보안 관점의 검토 서브에이전트가 한 번 더 본다(서명 · 코드 추측 · 도배 · 남의 자리 넘겨받기).

---

## 2부 — 대기실

### Task 2.1: 시안 3차와 나머지 화면

**Files:** Modify `lab/room.ts` · `lab/room.css` · `scripts/docs/room-plates.mjs`; Create `lab/roomEntry.html` · `lab/roomEntry.ts` · `lab/roomPhone.html`

- 대기실을 설계 맨 위 목록에 맞춘다: 「✓ 준비 완료」 · AI 줄(가상 드라이버 이름 · 썸네일 · 「AI」)과 「＋ AI 차 추가」 · AI는 뒷줄(배경판 다시 찍기) · 「우승 2번」 · 채팅 글자 한 단계 크게 · 8명 판의 이름표 겹침과 왼쪽 끝 간판 · 1024 폭 · 「[Enter] 내보내기」 · 「[Enter] 빼기」 · 「연결 끊김」.
- 상태: 방장 셋 · 방장 덜 준비(「민수_02 빼고 출발」) · 모두 준비 · 손님 준비 전/후 · 혼자(복사 전/후) · 여덟 · 사람 2 + AI 5 · 등급 섞임/정함 · 불러오는 중 62% · 레이스 중에 들어옴(「2/2랩」) · 채팅 입력 중 · 나가기 한 번 더 · 끊겨서 다시 잇는 중.
- 들어가기 화면(방 만들기 + 코드 칸: 빈칸 · 치는 중 · 확인 중 · 없는 방), 로그인 카드의 까닭 줄, 설계 2-6 표의 오류 전부, 휴대폰 안내 한 장(390×844).
- 상용 게임을 견준다: 카트라이더 드리프트 · 마리오 카트 월드 · 그란 투리스모 7 · 포르자 · 트랙매니아 · 스타크래프트의 대기실에서 자리 표시 · 준비 · 초대가 어떻게 읽히는지 정리하고 **가져올 것과 그 까닭만** 적는다.
- 커밋 `feat(lab): 친구 방 시안 3차`.

### Task 2.2: 검토와 사용자 확인 ★

- UI/UX 서브에이전트 검토(이해 · 시선 · 넘침 · 말 · 빼도 될 것) → 고침 → 사용자에게 한 장씩: 대기실(방장) → 손님 → 혼자 → 여덟 명 → AI 있는 방 → 들어가기 → 오류 → 휴대폰. 결정은 설계 문서 1절 · 2절에 적는다.

### Task 2.3: 대기실 뷰모델

**Files:** Create `src/ui/online/roomModel.ts` + `roomModel.test.ts`

- `roomView(room: RoomView, me: number, ui: RoomUi): LobbyView` — 줄(밝기 · 상태 말 · 등급 칩은 섞였을 때만 · 우승 0이면 없음) · 설정 한 줄(기본값은 쓰지 않는다) · 주 행동 버튼(말 · 작은 글 · 빨간 띠) · 초대 줄 · AI 추가 줄 · 채팅 줄 · 조작 안내. 두 번 누르기(출발 · 내보내기 · 나가기)는 순수 상태로 3초.
- 시험: 설계 2-2의 문장마다 하나씩. 닉네임 12자 · 여덟 명 · 동률.
- 시안 검토가 넘긴 키 규칙(시험): 확인 상태(빼고 출발 · 내보내기)는 포커스를 옮기거나 몇 초 지나거나 그 사람 상태가 바뀌면 풀린다 · 첫 Enter 뒤 0.5초는 둘째 Enter를 무시한다 · 혼자 → 둘이 되어 버튼이 「초대 링크 복사」에서 「출발」로 바뀐 직후의 Enter도 잠깐 무시한다 · 목록 포커스는 자리 번호가 아니라 사람을 따라간다(엉뚱한 사람을 내보내지 않게) · 한글 자판의 T가 채팅 칸에 「ㅅ」을 넣지 않는다 · 맥에서는 ⌘C · 「다시 시도」는 결과가 같아도 「확인하는 중」을 잠깐 보인다 · 붙여 넣은 링크를 받는다.
- 커밋 `feat(방): 대기실 뷰모델`.

### Task 2.4: 주소 키 · 로그인 문 · 다시 열기

**Files:** Modify `src/app/{launchParams,quickStart,App}.ts` · `site/params.ts` · `src/ui/online/accountModel.ts` · `src/ui/menu/{types,Menu}.ts`(+ 각 시험)

- `room=482913`(공백 · 하이픈은 빼고 숫자 6자리만). `skipsMenu`에는 넣지 않는다. 첫 화면은 `FirstScreen = … | 'room'`.
- 링크로 온 손님: 방 확인(`GET /api/room`)이 먼저 — 없으면 들어가기 화면에 「방을 찾을 수 없습니다…」, 있으면 계정 카드 + 「Kyun 님의 방은 로그인하면 들어갈 수 있습니다」. 로그인하면 곧장 그 방. 메뉴로 온 손님의 까닭 줄은 「친구와 레이스는 로그인하면 할 수 있습니다」.
- `LoginGate`에 `friends` · `room`. `QuickStart`는 품질을 낮춰 다시 열 때 `room:482913`을 남긴다(옛 값 `1` · `challenge`는 그대로 읽는다). 저사양 품질 안내는 방에 들어올 때 묻는다 — 출발 때 물으면 페이지가 다시 열려 그 판을 놓친다.
- 커밋 `feat(방): 초대 주소와 로그인 문`.

### Task 2.5: App의 방 연결

**Files:** Create `src/app/room/roomLink.ts` + `roomLink.test.ts`; Modify `src/app/App.ts` · `src/ui/menu/types.ts`(`MenuOnline.room`)

- `RoomLink`가 `RoomClient`를 쥔다: `create()` · `enter(code)` · `leave()` · `view()` · `subscribe(fn)`. 화면이 바뀌어도 끊기지 않는다. 계정이 바뀌거나 로그아웃하면 나간다(「로그아웃해서 방에서 나왔습니다」).
- 차 · 색을 바꾸면 방에 알리고, 트랙과 차를 받는 동안은 `away: 'loading'`과 퍼센트.
- 커밋 `feat(방): 게임이 쥐는 방 연결`.

### Task 2.6: 들어가기 화면

**Files:** Create `src/ui/menu/screens/friends.ts` · `friends.css` · `friends.browser.test.ts`; Modify `main.ts`(셋째 항목 「친구와 레이스」 — 힌트 「방 만들기 · 초대 코드로 들어가기」) · `Menu.ts`

- 포커스 없이도 숫자를 받고 여섯째 숫자에 바로 들어간다. 붙여 넣은 링크 · 「482 913」도 받는다. 틀리면 칸을 비우고 까닭 한 줄.
- 메인 여섯 항목이 「다음 레이스」 카드 · 일시정지 정렬과 맞는지 스크린샷(1024 포함).
- 커밋 `feat(메뉴): 친구와 레이스 화면`.

### Task 2.7: 대기실 화면과 채팅

**Files:** Create `src/ui/menu/screens/room.ts` · `room.css` · `room.browser.test.ts`(모양은 `lab/room.css`에서 옮긴다)

- 바뀐 줄만 고친다(통째로 다시 그리지 않는다 — 포커스와 채팅 입력이 남게). 포커스하던 줄이 사라지면 바로 위 줄로.
- 채팅: T 또는 ↓로 들어가고 Enter 보내기 · Esc 닫기, 한글 조합 중의 Enter는 보내지 않는다(`isFieldKey` 규칙). 화면 읽기 도구에는 새 말만 조용히 알린다.
- 「준비」 직후의 Enter 연타는 무시한다(준비가 풀리지 않게). 설정이 바뀌면 바뀐 낱말만 잠깐 밝힌다.
- Esc 두 번 = 나가기. ⌫는 아무 일도 없다. 링크 복사가 막히면 링크를 선택해 둔다.
- 커밋 `feat(메뉴): 친구 방 대기실`.

### Task 2.8: 차고 왕복과 레이스 설정

**Files:** Modify `src/ui/menu/screens/{garage,garageModel,setup,setupModel}.ts`(+ 시험) · `src/ui/menu/Menu.ts`

- `preparing`에 `room`을 더해 차고의 Enter가 방으로 돌아온다. 등급이 정해진 방이면 그 등급 탭만 보인다.
- 방장의 레이스 설정: 트랙 · 랩 1~5(기본 2) · 시간대 · 날씨 · 「차 등급」(설명 「같은 등급끼리 달리면 차 성능 차이가 줄어듭니다」). 상대 수 줄은 없다. 방 설정은 `save.last`를 덮지 않는다. 정하는 대로 모두의 장면(트랙 · 하늘 · 노면)이 따라 바뀐다.
- 커밋 `feat(메뉴): 방에서 차고와 레이스 설정`.

### Task 2.9: 출발 자리와 방 AI

**Files:** Create `src/sim/race/roomGrid.ts` · `src/app/room/roomAi.ts` + 시험

- `roomGrid(humans, ai, startS, length)` — 사람은 한 줄에 4대까지(가로 ±1.6 · ±4.8m, 출발선 26m 뒤), 5명부터 8m 뒤 둘째 줄. AI는 마지막 사람 줄 8m 뒤부터 지금의 엇갈린 줄. 시험: 두 트랙 모두 차 전체가 도로 안 · 어떤 두 차도 겹치지 않음 · 2 · 6 · 사람 2 + AI 5 · 사람 7 + AI 1.
- `roomAi(code, index, carClass)` — 드라이버와 팀 색은 번호끼리 겹치지 않고, 같은 입력이면 늘 같다.
- 커밋 `feat(방): 출발 자리와 AI 배정`.

### Task 2.10: 장면 — 출발 자리에 선 친구들의 차

**Files:** Create `src/app/room/roomCars.ts` + `roomCars.test.ts`; Modify `src/app/{Game,menuStage}.ts` · `src/render/car/modelCar.ts`(기본 색을 받는 AI 모델 — 지금은 `paint: number` 필수)

- 방 화면에서는 메뉴의 AI 그리드를 치우고 방 사람들의 실제 차(그 사람의 차 · 색, 원본 텍스처)와 AI를 `roomGrid` 자리에 세운다. 들어오면 뒤에서 굴러와 서고(바퀴 회전 · 제동 때 앞으로 숙임 · 브레이크등), 차를 바꾸면 준비된 뒤 그 자리에서 바뀐다. 나가면 조용히 빠진다.
- 준비 = 그 차의 전조등(램프 발광 + 노면 빛은 **개수를 고정한** 빛으로 — 재컴파일 금지). 낮에도 켜진 것이 읽히는지 스크린샷으로 본다.
- 구도 `room`: 혼자 · 2~4 · 5~8(높은 시점) — 본문 끝 ≤ 화면 폭 37%, 차 시작 ≥ 44%, 차마다 70% 이상 보임을 시험으로(차 상자 투영). 인원이 바뀌면 부드럽게 옮긴다.
- 차 위 이름표 「닉네임 ✓」 자리는 투영으로. 5명부터는 내 차와 방금 바뀐 차만. 겹치면 위로 비킨다.
- 시안 검토가 넘긴 것: 4:3에서는 차를 화면 폭 52% 뒤에서 시작(목록이 50%에서 끝난다) · 오른쪽 끝 차가 잘리지 않게 3%쯤 비움 · 1024의 밝은 하늘에서 가림막이 세로 띠로 보이지 않게 · 노면의 전조등 빛이 칼로 자른 듯 끊기지 않게 · 켜진 전조등에 빛 번짐(911은 램프 빛만으로는 준비한 티가 나지 않는다).
- 받는 순서: 내 차 → 친구 차 → AI. 멈칫함을 잰다(차 한 대가 들어올 때 50ms 넘는 프레임 0).
- 품질이 중요한 자리다: 낮 · 노을 · 밤 × 맑음 · 비 · 눈에서 스크린샷을 찍어 실사 느낌을 따로 검토받는다.
- 커밋 `feat(방): 출발 자리에 선 친구들의 차`.

### Task 2.11: 실제 화면 검토 ★

- 봇을 넣은 실제 게임으로 화면 절차 ⑥. 사용자에게 한 장씩.

**2부 끝 = 끊기 좋은 곳**: STATUS와 「현재 상태」에 인계.

---

## 3부 — 주행

### Task 3.1: 주행 · 결승 · 결과 시안 ★

**Files:** Modify `lab/hud.ts`(`?room=`) · `lab/ghost.ts`(색 세 안); Create `lab/plates/race-*.jpg`

- 순위 타워(닉네임, 내 줄도 닉네임, AI는 숫자 없이 흐리게) · 이름표(가까운 3대) · 추월 알림 · 바로 앞 차와의 차이 · 「레이스 포기: Esc 한 번 더」 · 「종료까지 0:30」(10초부터 노랑) · 결승선의 공식 차이 「Kyun −0.08」 · `TIME UP` · 결과표(채워지는 중 / 다 참 / 「완주 못 함」 / 공동 순위 / AI 줄).
- 상대 차 색 세 안((a) 한 색 + 이름표 (b) 각자 고른 색 (c) 자리별 고정 색)을 **실제 게임 화면**으로 낮 맑음 · 밤 비에서. 타워 띠 · 미니맵 점 · 이름표가 같은 색을 쓴다.
- 출발 5초를 짧은 영상으로: 2명 · 6명 · 사람 2 + AI 5.
- 검토 → 사용자 확인(한 장씩). 커밋 `feat(lab): 친구 방 주행 시안`.

### Task 3.2: 방 시계

**Files:** Create `src/app/room/roomClock.ts` + `roomClock.test.ts`

```ts
export interface ClockStep { steps: number; alpha: number; idle: boolean; lost: boolean }
/** 서버 시각에 묶은 틱. done = 지금까지 돈 틱(뒤로 가지 않는다). */
export function clockStep(serverNow: number, goAt: number, done: number): ClockStep {
  const t = ((serverNow - goAt) / 1000) * 120;
  const behind = Math.floor(t) - done;
  if (behind > 3600) return { steps: 0, alpha: 0, idle: true, lost: true };
  if (behind <= 0) return { steps: 0, alpha: behind < 0 ? 1 : t - Math.floor(t), idle: false, lost: false };
  return { steps: behind, alpha: t - Math.floor(t), idle: behind > 30, lost: false };
}
```

- 시험: 60 · 144 · 20fps에서 60초 뒤 돈 틱이 같다 · 0.25초까지는 조작 그대로, 넘으면 조작 없이 · 30초 경계 · 서버 시각이 5ms 뒤로 가도 틱은 그대로 · 출발 전 음수.
- 커밋 `feat(방): 서버 시각에 묶은 시계`.

### Task 3.3: 받은 자세의 재생

**Files:** Create `src/sim/race/motionLerp.ts`(`GhostPlayback.poseAt`의 보간 본문을 그대로 뺀 순수 함수) · `src/app/room/{livePoseBuffer,playoutDelay}.ts` + 시험; Modify `src/sim/race/ghostPlayback.ts`

- `LivePoseBuffer`: `push(samples)`(순서 뒤바뀜 · 중복을 견딤) · `poseAt(tick, out)` · `fadeAt(tick)`(0.5초 외삽 뒤 0.5초에 걸쳐 옅어짐) · `distanceAt(tick)` · `tickAt(distance)` · `lastTick`. 복귀 표시가 낀 두 표본은 잇지 않고 건너뛴다. 표본은 판 끝까지 둔다.
- (`PlayoutDelay`는 없앴다 — 맨 위 「현재 상태」의 「지금 시각으로 당겨 그린다」.)
- 시험: 같은 기록을 `GhostPlayback`과 `LivePoseBuffer`로 재생해 같은 자세 · 0.3초 끊김 · 되살아날 때 튐 없음. `soloGolden` 등 기존 시험 그대로.
- 커밋 `feat(방): 받은 자세를 이어 재생`.

### Task 3.4: 순위와 간격

**Files:** Create `src/app/room/roomOrder.ts` + `roomOrder.test.ts`

- 「정한 것」의 순위 · 간격 · 추월 규칙. 입력은 사람마다 `distanceAt` · `tickAt` · 결승 ms. 소식이 끊긴 사람은 10초까지 그 순위 그대로, 그 뒤로는 마지막 거리에 서고, 결승한 사람은 ms순으로 위에.
- 시험: 두 브라우저가 서로 다른 지연으로 받은 같은 주행에서 **같은 순위 바뀜 차례** · 세 명이 물고 물려도 순환 없음 · 나란히 달릴 때 깜빡임 0.
- 커밋 `feat(방): 사람끼리의 순위와 간격`.

### Task 3.5: 「저장 · 요청 0」 시험과 방 판 묶음

**Files:** Create `src/app/room/roomRace.browser.slow.test.ts`(먼저, 실패) · `src/app/room/roomSession.ts` + `roomSession.test.ts` · `src/app/room/poseSender.ts` + 시험

- 먼저 만드는 시험: 봇과 한 판을 끝까지 달리는 동안 `localStorage` 쓰기 0 · `/api/race` · `/api/records` 요청 0 · 계정 사본 그대로.
- `RoomSession`: `RaceSession`을 틱마다 민다(출발 신호는 방 시계의 GO에 정확히 꺼지게 — 첫 틱 직전에 남은 몫만 채운다). 차 묶음 · 충돌 · 슬립스트림 고리는 `Game`의 레이스 고리를 함수로 빼 같이 쓴다. 친구 차는 이 고리에 들어오지 않는다.
- `PoseSender`: 8틱마다 표본, `poseHz`로 묶어 보냄. **결승한 뒤에도 방의 단계가 `race`인 동안 계속 보낸다**(차는 `coolDownInput`으로 선다) — 끊으면 바짝 뒤따르던 사람 눈앞에서 앞차가 1초 만에 사라진다. 서버(`runnerOf`)는 이미 넘겨 준다. 크게 따라잡은 프레임은 최근 것부터 7개까지만.
- 커밋 `feat(방): 방 레이스 판 묶음`.

### Task 3.6: Game의 세 번째 종류 `room`

**Files:** Modify `src/app/Game.ts` · `src/app/{raceInfo,showtime}.ts` · `src/ui/menu/types.ts`(`RaceKind`)

- `kind: 'race' | 'challenge' | 'room'`. 누산기 대신 `clockStep`. 결승 슬로모션 · 일시정지 · 배속 없음. `onRaceFinished` · `store.submit` 어느 길도 타지 않는다.
- 크게 따라잡은 프레임(30틱 초과): 카메라를 붙이고 흔들림 · 충돌음 · 불꽃을 버린다. 30초치 따라잡기 비용을 잰다(200ms 안쪽, 넘으면 나눠서).
- 기존 레이스 · 기록 도전 시험이 그대로 통과해야 한다(`challengeReplay` · `gameStart` slow 포함).
- 커밋 `feat(방): 게임에 친구 방 레이스 붙이기`.

### Task 3.7: 친구 차 그리기

**Files:** Create `src/app/room/roomRivals.ts` + 시험; Modify `src/render/car/ghostCar.ts`(색을 인스턴스 옵션으로 — 유니폼만)

- `GhostCar` 최대 7대. 대기실에서 받은 차 원본을 쓰고, 못 받은 차는 그 판 동안 직접 만든 차체로(달리는 중에 바꾸지 않는다). 내 차와 겹치면 더 옅게(`overlapFade`). 모션 블러는 가까운 3대.
- 「반투명 / 단단」 두 모습을 가질 수 있는 이음새만 남긴다(2-b — 구현하지 않는다).
- 셰이더 프로그램 수가 달리는 동안 늘지 않는지 브라우저 시험. 커밋 `feat(방): 친구들의 반투명한 차`.

### Task 3.8: 주행 화면

**Files:** Create `src/ui/hud/NameTags.ts` + 시험; Modify `src/ui/hud/{Hud,Standings,Minimap,types}.ts`(+ 시험)

- 타워에 순위 숫자 없는 흐린 줄(AI)과 닉네임, 이름표 셋(겹치면 가까운 것 우선), 미니맵 점 색, `OVERTAKE` + 닉네임, 앞 차와의 차이. 기존 레이스 화면의 모습은 그대로.
- 커밋 `feat(HUD): 친구 방 주행 화면`.

### Task 3.9: 대기실에서 신호등으로

**Files:** Modify `src/app/{Game,menuStage,showtime}.ts`(+ 시험)

- 「출발」 → 대기실 카메라가 내 차 뒤로 돌아 들어가고(약 2.5초), 그동안 친구 차가 반투명으로 바뀌고, 신호등 → GO. 가림막 · 장면 다시 짓기 없음. 늦게 들어온 사람은 그 순간의 시각부터.
- 두 브라우저의 GO 어긋남을 잰다(같은 PC에서 20ms 안쪽). 50ms 넘는 프레임 0.
- 커밋 `feat(방): 대기실에서 출발로 이어지는 카메라`.

### Task 3.10: 멈출 수 없는 레이스

**Files:** Modify `src/app/{pageGuard,App,Game}.ts` · `src/ui/menu/Menu.ts`(+ 시험); Create `src/app/room/hiddenBeat.ts` + 시험

- 방 레이스에서는 자동 일시정지 · Esc 일시정지가 없다. Esc → 「레이스 포기: Esc 한 번 더」(3초) → 포기하면 대기실에서 기다린다. ⌫ · 개발 키는 무시, R 복귀는 그대로.
- 창을 떠나면 누르던 키가 풀리고 엔진음이 꺼진다. 가린 동안은 0.3에서 정한 방법으로 물리와 전송을 잇는다.
- 커밋 `feat(방): 멈추지 않는 친구 방 레이스`.

**3부 끝 = 끊기 좋은 곳.** 지연 흉내(80 ± 30ms · 200 ± 80ms)로 봇과 달린 화면을 확인한다.

---

## 4부 — 결승 · 결과 · 예외

### Task 4.1: 결승과 카운트다운

**Files:** Create `src/ui/hud/FinishClock.ts` + 시험; Modify `src/app/room/roomSession.ts` · `Hud.ts`

- 1등이 들어오면 「종료까지 0:30」, 마감 틱은 각자 센다. 결승선에서 앞뒤 사람과의 공식 차이를 바로. 못 들어오면 `TIME UP` → `stop`.
- 늦게 닿은 기록은 이미 들어온 사람 위로 끼어들 수 있다(1.11 검토: 1등으로 보인 지 20초 뒤 2등) → 결승 순간의 순위를 확정처럼 보이지 않는다.
- 커밋 `feat(방): 결승 카운트다운`.

### Task 4.2: 결과표

**Files:** Create `src/ui/hud/RoomResults.ts` + `roomResultsModel.ts` + 시험

- 줄을 하나씩 채우고(다시 그리지 않는다) 순위가 바뀌면(늦게 닿은 기록 포함) 기록 순으로 다시 서며 줄이 미끄러진다. 달리는 줄은 「2/2랩」, 공동 순위, 「완주 못 함」, AI는 숫자 없이 흐리게. 8초 뒤 대기실, Enter로 먼저. 대기실에서 우승 숫자가 한 번 올라간다.
- 커밋 `feat(방): 채워지는 결과표`.

### Task 4.3: 끊김과 다시 잇기

**Files:** Modify `src/app/room/{roomLink,roomSession}.ts` · `client.ts`(+ 시험)

- 달리다 끊겨도 내 차는 계속 달리고, 이어지면 그때부터 보낸다. 끊긴 동안 결승하면 이어진 뒤 보고한다. 노트북이 달리다 잠들었다 깨면 시각을 다시 잰 뒤에 결승을 알린다(1.11 검토: 재기 전에 알리면 57.1초가 42.5초로 적혀 이긴다 — 시험). 새로 고치면 그 판은 「완주 못 함」이고 같은 방의 대기실로.
- 봇 시험: 레이스 중 5초 · 40초 끊김, 방장 새로 고침, 같은 계정 둘째 창.
- 커밋 `feat(방): 끊긴 연결 다시 잇기`.

### Task 4.4: 오류와 빈 상태

**Files:** Modify `src/ui/online/roomModel.ts` · `friends.ts` · `room.ts`(+ 시험)

- 설계 2-6 표의 줄마다: 닫힌 까닭 → 문구와 할 일(표 하나 `ROOM_END`). 버전 · 한도 · 오래 쉼 · 로그아웃 · 방 서버 불가 포함. 방 서버가 멈춰도 다른 메뉴는 그대로인지 시험한다.
- 커밋 `feat(방): 오류와 빈 상태 화면`.

### Task 4.5: 실제 화면 검토 ★

- 주행 · 결승 · 결과 · 오류를 실제 게임 화면으로 화면 절차 ⑥. 사용자에게 한 장씩.

---

## 5부 — 마무리

### Task 5.1: 랜딩과 휴대폰 안내

**Files:** Modify `site/index.html` · `site/site.css` · `site/*.ts` · `public/llms.txt` · `e2e/site.spec.ts`

- `/?room=`을 휴대폰 · 터치 전용으로 열면 게임으로 넘기지 않고 안내 한 장(「PC에서 이 코드로 들어오세요 · 482 913」 + 링크 복사). 그리기 전 인라인 스크립트가 가른다. 소식 · FAQ에 친구 방과 「채팅은 저장하지 않습니다」.
- 커밋 `feat(랜딩): 친구 방 초대 안내`.

### Task 5.2: E2E

**Files:** Create `e2e/room.spec.ts`

- 두 브라우저: 링크 → 로그인 문 → 대기실 → 준비 · 출발 → GO · 내보내기 · 방장 새로 고침 · 둘째 창. `@gpu`: 브라우저 1 + 봇(키보드 한 바퀴 고정본) 한 판 → 결과 → 방 → 둘째 판. WebKit `@smoke` 하나(대기실까지).
- 커밋 `test(e2e): 친구 방`.

### Task 5.3: 다듬기와 최종 검토

- `/simplify` → 전체 diff 최종 코드 검토 서브에이전트 → `npx vite build` 크기(게임 JS가 gzip으로 +25kB를 넘으면 까닭을 적는다) · 성능 비교(`scripts/perf/compareBuilds.mjs` — 혼자 달리는 레이스가 느려지지 않았는지).

### Task 5.4: 문서

**Files:** Modify `CLAUDE.md`(구조 · 주소 키 `room` · 조작키 T · 배포 절에 Worker · 함정) · `docs/STATUS.md` · `README.md` · 설계와 이 문서의 「현재 상태」

### Task 5.5: 전체 검증

- `superpowers:verification-before-completion`. 타입 검사 · 단위 · Worker · 엔진은 동시에, 브라우저 · slow · E2E는 차례로. 결과 숫자를 「현재 상태」에.
- 수동 점검표(설계 6절): PC방 상황 · 카톡 링크 · 절전 · 창 가림 20초 · 60분 연속 · 방을 연 채 Worker 배포.

### Task 5.6: PR ★

- 사용자 승인 → 푸시 → PR → CI 초록 → 병합.

### Task 5.7: 올리고 친구와 달리기 ★

승인 뒤 차례대로:
1. 스키마 적용(`rooms`).
2. 루트에서 `npm --prefix worker ci` → `cd worker && npx wrangler whoami`(`pages:write` 권한 확인) → 루트에서 `npm --prefix worker run deploy`(비밀값이 아직 없어 503이 맞다).
3. 비밀값을 줄바꿈 없이 만들어 커밋되지 않는 임시 파일에 둔다(출력하지 않는다): `openssl rand -base64 48 | tr -d '\n' > <임시 파일>` → `worker/`에서 `npx wrangler secret put ROOM_SECRET < <임시 파일>`.
4. 처음 한 번 `cd worker/front && ../node_modules/.bin/wrangler pages project create all-out-gt-room --production-branch main` → 루트에서 `npm --prefix worker run deploy:front`.
5. `https://<받은 주소>.pages.dev/status`가 `{"stage":"open"}`, 한국 회선에서 `/cdn-cgi/trace`가 `colo=ICN` → `room-bench.mjs`로 지연 재기. 실시간 로그 보기는 공유하지 않는다.
6. Vercel에 `ROOM_URL`(`wss://…`, 끝에 `/` 없음)과 같은 `ROOM_SECRET` → 게임 배포 → 방 하나를 끝까지 열어 보고 임시 파일을 지운다 → `room-status.yml`(1.14).

**먼저 친구만 써 볼지(메뉴에 숨기고 초대 링크로만) 바로 공개할지는 그때 묻는다.** 되돌리기는 `ROOM_OFF=1` 하나다. 나중에 비밀값을 바꿀 때는 방이 없는 시간에, 옛 값을 `ROOM_SECRET_OLD`로 6시간 함께 둔다.
사용자가 친구와 달려 본 느낌과 실제 지연을 설계 3-6절에 적고, 2-b 계획은 그다음에 쓴다.

---

## 차례와 나누기

- 0부 → 1부 → 2부 → 3부 → 4부 → 5부. 1부 안에서 1.2 · 1.6 · 1.7은 1.1 뒤에 서로 독립이라 함께 할 수 있다. 2.1 시안은 1부와 나란히 시작해도 된다. 3.2 · 3.3 · 3.4도 서로 독립이다.
- `Game.ts` · `Menu.ts` · `App.ts`를 고치는 작업(2.4 · 2.5 · 2.10 · 3.6 · 3.9 · 3.10)은 한 번에 하나만.
- 세션을 끊기 좋은 곳: 0부 끝 · 1부 끝 · 2.2(사용자 확인) · 2부 끝 · 3.1(사용자 확인) · 3부 끝 · 4부 끝.
