# 계정 기록(로그인 필수 · 서버 원본) 구현 계획

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

> **현재 상태 (2026-12-19)** — 계획 사용자 확인(이대로 시작 · 되살린 반투명한 차는 기본 색). **1부(서버)·2부(브라우저 저장·동기화·되살리기)·3부(화면, 3.6 사용자 확정)·4.1(랜딩) 끝.** 다음: 배포(5.6) 사용자 승인 대기 → 5.5 전체 검증 → 배포 승인 요청. unit 3442 통과. 끝난 작업과 계획에서 달라진 점은 아래에 차례로 — **아래 메모가 본문(Task 1.1~5.6)보다 우선**.
> - **1.1~1.3 끝**(`e8ce46a`·`714b66c`·`aeb67cc`, 검토 승인). 달라진 점: 「차례로 세다 처음 막히면 멈춤」을 `limits.ts`의 `firstBlocked`로 모아 `submitRecord`·`loginLimited`도 쓴다(동작 같음) · 기록 도전 질의에 `ORDER BY`(기본 키 순 — 응답 순서 고정) · 스키마 CHECK 값은 상수에서 짓지 않고 시험이 글자로 견준다(`apply-schema.mjs`가 Node로 `schema.ts`를 바로 읽어 `src` import를 못 한다) · `MyRecordsAnswer.race`는 설계 3절의 `{ bests, stats }`가 아니라 트랙별 줄(`RaceTrackRow[]`, 통산은 브라우저가 더한다).
> - 검토 반영(1.4 앞에서): 거리 합 `SUM(distance_km::numeric)::float8`(0.1×3이 0.30000000000000004가 되던 것) · 최고 랩 동점은 `finished_at, id` 순 · `Outcome`·`limited`를 `server/outcome.ts`로(레이스 판 오류가 「계정 오류」에 섞이지 않게). 버린 것: 「우승인데 완주 랩 없음」 판 거절 — 실제로 생기지 않고, 막으면 그 판의 판 수·거리까지 잃는다. Task 2.3·2.6에 더함: 브라우저가 대기열에 넣기 전에 `checkRaceResult`로 보고, 랩이 10분을 넘으면 랩만 null로.
> - **검토 반영 + 1.4·1.5 끝**(`7b538a9`·`ae33de7`·`f7d9871`, 검토 승인 — **1부 서버 끝**). 거리 합 `numeric`·동점 `finished_at, id`·`server/outcome.ts`(`OutcomeError`·`OUTCOME_STATUS`·`outcomeFailure`). 로그인 확인을 처리기 `asPlayer`로 모았다(나·기록 GET/POST·레이스 POST — `/api/me` 동작 같음). 브라우저 `Api.myRecords()`·`race(r)`; 서버의 400 `body`는 브라우저에서 `server` + detail `'body'`(사람이 고칠 수 없는 우리 쪽 버그). 기기 쿠키 `aog_device`(22자 base64url, 모양이 틀리면 없는 것으로)는 가입 답 모두에 붙는다. 함수 8개.
>   - 잰 값: 「내 기록」 72줄(조작 기록 고정본 5,740자) 응답 **425,005B**(압축 전 — 줄마다 조작 기록 + 약 156B), PGlite 처리 첫 회 5.3ms · 중앙값 2.4ms. 조작 기록 하나 gzip 829B·br 574B → 72줄 전송은 압축되면 약 60~70KB. **Vercel 함수 응답 압축 여부는 모른다** → 6.5에서 `curl -sI -H 'accept-encoding: br, gzip' --cookie … /api/records`로 `content-encoding` 확인.
>   - (끝남 — 아래 2.1·2.2 줄) 작은 수정 한 커밋: ① 첫 가입(쿠키 없던 요청)도 새로 지은 값으로 `signupDevice`를 센다 — 지금은 주소만 세어 한 브라우저가 한 시간에 6번 가입할 수 있다(사용자 결정 「브라우저당 5」와 맞춘다, 가입은 scrypt 115ms라 한도 질의 하나 더는 문제없음, 시험 `1 + max` → `max`) ② `accounts.ts`에 `export type Player`(`me`와 `asPlayer`가 같이 씀 — `handlers.ts:224`의 사본 꼴 지우기) ③ `OUTCOME_STATUS`에 `satisfies Readonly<Record<OutcomeError, number>>`.
>   - 계획에 더한 것: **Task 2.3·2.6** — `api.ts`에 `isPermanent(r)`(`server` + detail `body·size·type·method·query` = 다시 보내도 결코 성공하지 않는 4xx)를 두고, 레이스 대기열은 그런 판을 `console.warn` 남기고 버린 뒤 다음 판으로(시험 「4xx 판은 버리고 다음으로」). **Task 4.1** — 랜딩은 조작 기록이 필요 없으니 `GET /api/records?inputs=0`(`getMyRecords(db, id, { inputs })`, 첫 질의 `CASE WHEN sim_version = $2 AND $3 THEN inputs END` — 질의 수 2 유지, Files에 `server/myRecords.ts`·`server/http/handlers.ts` + 시험). **Task 2.6** — 게임 시작마다 최악 425KB를 받는 것을 따진다(되살리기가 필요할 때만이니 조작 기록을 칸별로 늦게 받는 안 vs 압축에 맡기기 — 6.5의 압축 확인과 같이).
>   - 버리거나 미룬 것: `GET /api/records` 횟수 제한(계정은 가입 한도가 막고 `board`도 같은 정책 — 6.5 방화벽 속도 제한으로 `/api/*`를 덮을지 사용자와 본다).
> - **작은 수정 + 2.1·2.2 끝**(`31cda96`·`78111d9`·`216ba98`, 검토 승인). 첫 가입도 새로 지은 기기 값으로 센다(`signup`의 `device`는 필수) · `Player` 하나 · `OUTCOME_STATUS satisfies`. 2.1: 기억 꼴 `{nickname, id}`(번호 없는 옛 기억 = 로그인 전), 서버 답 검사는 `asAccount(v)` 하나(`accountModel.ts`의 `answeredNick` 지움, 틀린 답의 detail `'nickname'` → `'account'`), 계정 지우기 화면은 번호로 견준다(같은 닉네임 다른 계정이면 닫힘). `isAccountKey`는 넣지 않았다 — 사본 저장소마다 자기 키와 정확히 같은지 보면 된다. 2.2: `release`·`flushAll` → `flush()` 하나, 주행 중이 아닐 때 쓰기가 오면 밀린 다른 키도 같이 쓴다(놓친 flush 안전망), 던진 일은 버리고 `console.error`(일이 용량 실패를 스스로 다루는 약속 — 여기까지 오면 버그), `listen(doc, win)`.
>   - 검토 반영(2.3 뒤 한 커밋): 「다른 계정」 시험이 모두 `id: 1`이던 것(`uploader.test.ts`·`account.browser.test.ts`의 `otherTab`) → 계정마다 다른 번호 · `DeferredWriter` 재진입(일 안에서 `write`하면 바깥 루프가 옛 값으로 덮음 — 재현됨) → `flushing` 깃발 + 돌면서 지우기 + 시험 · JSON 도우미(`account.ts`의 `field`·`parseJson` = `api.ts`의 `parseJson`·`isRecord` = `raceResult.ts`)를 하나로 · 시험 문구(「용량 초과」 → 「버그로 던져도」)·`account.ts` 한계 주석. 버린 것: 디렉터리 훑기 시험 도우미 다섯 사본 모으기(선택 — 마지막 /simplify에서 본다).
> - **2.1·2.2 검토 반영 끝**(`676f5ea`·`d7c72b1`): 계정마다 다른 번호(시험 도우미가 계정을 통째로 받음) · `DeferredWriter.flush` 재진입(돌면서 지움 — flush 중에 들어온 일은 같은 flush에서 돈다, 주행 중 `pagehide`도) · `src/online/json.ts`(`isRecord`·`parseJson`)를 `api`·`account`·`raceResult`가 같이 씀.
> - **2.3 끝**(`63f1b83`, 검토: 고친 뒤 승인). 달라진 점: 정리된 판 표지 `settled: {id, date}[]`(최상위 — `server.covers`로 두면 다음 답에 사라지고, 버린 판(`discard`)도 담아야 다른 탭이 되살리지 않는다, 최근 200) · 쓰기 일이 저장소 최신을 읽어 합친 뒤 쓴다(주행 중 저장소 접근 0, 다른 탭 쓰기를 덮지 않음) · 키가 지워지면 `listen`이 되살리지 않는다(GhostStore와 같음) · 서버 줄은 검사해 같은 꼴로 다시 짓는다(`Api`는 답 꼴을 보지 않는다 — 여기가 신뢰 경계) · 깨진 원문은 백업하지 않는다(원본은 서버) · 다음 판 꼴(version > 1)은 메모리에만.
>   - 검토 반영(다음 커밋): **요청 시작 표** — 받은 시각으로 견주면 다른 탭의 먼저 시작한 요청 답이 늦게 와서 새 답을 덮어 판이 다음 동기화까지 빠져 보인다(재현) → `beginFetch(): FetchTicket { at, sent: Settled[] }` + `applyServer(rows, ticket): boolean`(표의 `sent`는 늘 정리, 줄은 표가 더 늦게 시작했을 때만 바꿈 — **Task 2.6은 `applyServer(rows, sentBefore)` 대신 이 표로**) · `tracks()`가 내부 `best`를 그대로 내주던 것 · 거리 합 천분의 일로 반올림(서버 numeric 합과 맞춤) · `Infinity` 랩은 무효 · `date`도 ISO 검사 · `listen`은 원문과 견줌 · 이름(`sameRace` → `mergeRace`, `write` → `persist`, `num` → `isNum`) · `isRecord`는 `json.ts`에서. 미룬 것: 계정을 지운 뒤 늦게 온 답이 사본 키를 다시 만드는 것 → **Task 2.6의 `AccountRecords`가 계정 지우기 때 그 저장소를 버린다** · GhostStore와 같은 뼈대(`persistent`·다음 판 읽기만·키 거르기·`setItem` 실패)를 하나로 → 2.4가 같은 모양이 된 뒤 따진다 · 순수 합치기를 `raceCopy.ts`로 떼어 무작위 시험 → 5.3 /simplify.
> - **2.3 검토 반영 끝**(`fbbdb02`, 재검토 승인): `beginFetch(): FetchTicket` + `applyServer(rows, ticket): boolean`(옛 `sentBefore` 꼴 지움 — 아래 Task 2.3 본문보다 이것이 맞다), `isIn`도 `json.ts`. 재검토 남은 것(작은 것 — 2.4 반영 때 같이): 같은 탭·같은 ms에 표 둘이면 `at`이 같아 판이 잠깐 숨는다 → 마지막으로 내준 표 시각 `lastTicketAt`보다 늘 늦게 · 주석 「(시계가 뒤로 가지 않으면)」·「저장 꼴·읽기 검사를 바꾸면 VERSION을 올린다」 · 시험 이름 「늦게 받은」 → 「늦게 시작한」 · 낡은 표 답이 바뀐 게 없어도 쓰는 것(선택).
> - **2.4 끝**(`2ea825f`·`cf228d2`, 검토 중). 달라진 점: `restoreBest(run, motion, marks)`(판을 넘겨 아직 그 판인지 본다) · 옛 물리 서버 줄의 차 항목은 `upload: 'pending'`(조작 기록 `''`이면 늘 pending이라는 저장 규칙 — 어차피 `pending()`에 안 나온다) · 물리가 바뀌어 되살릴 수 없게 된 움직임 없는 칸 최고는 알림 없이 버린다 · `STOCK_PAINT`를 `src/save/ghostStore.ts`로(저장이 app을 가져오지 않게) · 시험 도우미 `testGhosts`. **임시 연결(2.7에서 바꿈)**: `App.ts`의 `INTERIM_GHOST_KEY`(옛 키) + 바로 쓰는 `DeferredWriter(() => false)` — 2.7 전까지는 이 PC의 계정들이 사본 하나를 같이 쓴다. Game 대비용 `new GhostStore(null, '', …)`. 2.7이 정할 것: 달리는 도중 로그아웃해 사본이 없어지면 지금은 `afterFinish` → 순위 줄 없음(계획 본문은 failed — 판 묶음이 쥔 사본을 넘기는 안).
>   - 2.4 검토(고친 뒤 승인 — 정확성 결함 없음, `mergeSlots` 무작위 2만 쌍 대칭·멱등·결합): 커밋을 둘로 나눔 · `login` 순위 상태는 3.5까지 남김(지금 지우면 `challengeRank`·`followOtherTabLogin`이 깨진다) · 반영(다음 커밋): `applyServer(rows: unknown): boolean` · `isNum`·`isIso`를 `json.ts`로(두 저장소 공용) · `isEntry`의 `date`도 ISO 검사 · `submit`은 움직임 없는 기록을 받지 않는다(`playable`) · 시험(옛 물리 줄만 → 다시 읽어도 쓰기 0, 두 탭 수렴). 두 저장소의 읽기·쓰기 뼈대 합치기는 **5.3으로 미룸**(같은 부분 15줄, 다른 부분 — `lastRaw`·백업·깨진 조각 vs 원문 비교·다음 판 — 이 더 크다).
>   - **2.6에 넘김**: ① 사본 닫기 — 주행 중 미뤄 둔 쓰기가 계정을 지운 뒤 flush되면 키를 다시 만든다(확인됨), Uploader의 늦은 `markUpload`도 → `GhostStore`·`RaceStore.close()` + `DeferredWriter.drop(key)`, `AccountRecords`가 계정 지울 때 부른다. ② **계정 번호마다 저장소 인스턴스 하나** — 같은 계정 다시 로그인 때 새 인스턴스를 지으면 늦은 auth 판정(`uploader.ts:213` 객체 비교)이 failed가 되고, 한 탭에 같은 키 인스턴스 둘이면 같은 탭 쓰기엔 storage 이벤트가 없어 이미 올린 판을 다시 올릴 수 있다. ③ **저장 공간** — 다 찬 계정 사본 약 0.9MB(차 72 × 조작 기록 5.7KB + 칸 최고 6 × 움직임 약 80KB), 출처당 약 5M자를 `apex-overdrive:save`와 같이 쓴다 → 여러 계정이 같은 PC(PC방)면 몇 계정 뒤 새 사본이 메모리에만 남고 설정 저장까지 실패 → 쓰기가 용량에 걸리면 못 보낸 판이 없는 다른 계정 사본부터 지운다(키 목록은 `accountKeys.ts`가 낸다). `done` 차 항목의 조작 기록을 줄이는 안(같은 판 비교만 쓰임)은 2.6의 전송 크기 논의와 같이.
>   - **2.7에 넘김**: 손님은 `store()`가 먼저 undefined라 `login` 분기에 닿지 않는다 — 3.5 전에 손님 순위 줄·`followOtherTabLogin`이 조용히 꺼진다(3.3 로그인 문과 같이 보면 문제없음) · 주행 중 다른 탭 쓰기의 `listen → pull`이 사본(약 1MB)을 그 자리에서 푼다 → 프레임 끊김을 잰다(붙잡는 동안엔 합치기를 쓰기 일에 맡기는 안).
>   - **2.8에 넘김**: (`GhostRebuild`는 이제 던지지 않고 mismatch — `15e0929`) · 움직임 없는 기록이면 설정 화면은 「목표 …」를 보이는데 주행엔 반투명한 차가 없다 → 되살리기 전 문구 · 결정론 버그로 서버 랩 < 브라우저 랩이면 움직임 없는 기록이 내 움직임 기록을 밀어내고 mismatch로 남아 반투명한 차가 사라진다(신호로만 남김).
>   - 설계 한계: 합치기는 늘기만 한다 — 서버에서 지운 기록은 사본에서 빠지지 않는다.
> - **2.5 끝**(`ebe90b7`·`de11f48`, 검토: 고친 뒤 승인 — 리팩터 동작 같음·게임과 나눠 쓰는 바뀌는 상태 없음·detGuard 지킴). `LogPlayer.step(maxTicks)`(`replayLog` = `step(Infinity)`), 움직임 남기기 규칙은 `MotionRecorder` 하나(기록기·되살리기 공용), `GhostRebuild.advance(budgetMs, now)`·`result()`, 시험 도우미 `bareFixtureEntry`. 잰 값(크로미움, 해안 911 고정본 8,976틱, 예산 4ms): advance 5~6번·합 23.6~25.5ms·가장 긴 한 번 4.7~5.2ms(예산 넘음 — 아래), 만들기(`calibrate` 포함) 따로 띄운 페이지 첫 회 39.8ms · 게임에서는 플레이어 차를 이미 보정해 같은 차 0.2ms·다른 차 6~18ms.
>   - 검토 반영 끝(`15e0929`, 재검토 승인 — 2.4 반영 `6dc4d2c`·`7bec725`도 같이 승인): 조각을 직전 조각 시간으로 내다보고 멈춤(조각 64틱, 판 짓기 뒤 가장 긴 한 번 4.1~4.2ms — 시계 단위 0.1ms) · 끝난 판의 움직임 인코딩은 따로 마무리 advance 하나(75초 랩 1.3ms) · 실패는 `'mismatch'` 하나 + 경고 문구로 원인 구분(「기록이 깨져」 vs 결정론) · `checkInputLog`로 먼저 본다(깨진 사본이 몇 시간짜리 되살리기·메모리 부족이 되지 않게) · 생성자는 가볍게 — 첫 `advance`가 해독·검사·`soloStart`만 하고 false(보정 비용이 쉬는 프레임 하나를 따로 쓴다) · 실패는 던지지 않고 정해진 결과(경고 한 번).
>   - **2.8에 넘김**: mismatch·깨진 판은 그 페이지 동안 (칸, lapMs, inputs) 열쇠로 기억해 건너뛴다(`discardBest`해도 다음 `applyServer`가 다시 넣으니 메뉴에 올 때마다 다시 달리고 경고하지 않게) · 지금 트랙의 칸만 고른다(다른 트랙을 넘기면 결정론 경고로 원인을 잘못 짚는다) · 쉬는 프레임 하나에 advance 하나 · 부를 때 예산 3.5ms(내다보기가 조각 하나만큼 넘을 수 있다 — 완료 조건 4ms 안쪽) · 끝난 되살리기는 판·조작 기록을 놓는다(`replay = undefined`) · 브라우저 시험 여유 1ms가 가끔 깨지면 같이 본다.
> - **2.6 끝**(`eb736ac`·`009f9f5`, 검토 중). `DeferredWriter.drop` · 두 저장소 `close()`(자기 미뤄 둔 일·백업까지 버림) · 저장 공간: 생성자 넷째 인자 `freeSpace`, 공용 재시도 `setItemFreeing`(`store.ts` — 하나 비울 때마다 다시, 더 못 비우면 메모리만) · `accountKeysIn(storage)`(`acct:` 해석도 `accountKeys.ts` 한 곳) · `isPermanent(r)`. `AccountRecords`: 번호마다 인스턴스 하나(캐시), `deleteAccountData(id)`, `freeSpace`는 못 보낸 게 없는 다른 계정 사본부터(번호 작은 순, 지금·쓰는 사본은 절대 아님), `memory()`는 페이지당 메모리 GhostStore 하나. `RecordSync.sync()`(이유 인자 없음): ① 레이스 판 보내기 — 영구 실패는 버리고 경고·다음 판, offline은 전부 멈춤(failed), auth는 `clearIf` 뒤 멈춤, limited·그 밖 server는 보내기만 멈추고 받기·올리기는 한다, 보내기 전마다 `records.current === copy` 확인 ② 표 → 받기 → 번호 확인 → 두 `applyServer`(false면 failed) ③ `uploader.flush()`(기다리지 않음). `raceFinished`: 마지막 받기가 성공했으면 보내기만, 아니면 전체 동기화. 상태는 그 사본에 묶임.
>   - **2.7에 넘김**: `AccountRecords`는 저장소의 `length`·`key(i)`가 필요(`localStorage`는 맞음 — `browserStorage()` 꼴을 넓히거나 `localStorage`를 넘긴다) · App이 `sync()`를 첫 화면 공개 뒤·로그인 뒤·다른 탭 로그인 뒤·로그아웃 뒤(상태 idle) 부른다 · `game.onRaceFinished` → `sync.raceFinished(summary)` · 계정 지우기: `account.clear({forget:true})` 먼저, 서버가 확인하면 `records.deleteAccountData(id)` · 옛 공유 키 `apex-overdrive:ghosts`(`INTERIM_GHOST_KEY`)는 계정 키가 아니라 `freeSpace`가 못 지운다 → 2.7에서 지운다(한 번 `removeItem`) · `e2e/challenge.spec.ts`가 옛 키를 읽는다 → 손님 자동 주행 `memory()`에 맞춰 고친다 · `Uploader`에 `() => records.current?.ghosts` · `crypto.randomUUID()`는 보안 출처에서만(LAN http 개발 서버면 결승에서 던짐 — 검토 판단).
>   - 2.6 검토(중요 2건 고친 뒤 승인 — 사본 섞임·실패 규칙·`close` 순서 깔끔). 달라진 점 다섯(비울 때마다 다시 쓰기 · `close()`가 자기 일 버림 · 듣기 끊기는 AccountRecords · `reason` 없음 · `memory()`는 GhostStore 하나)과 「한도면 받기는 계속」은 받아들임. 반영(다음 커밋): **답의 계정 번호가 다르면 올리지 않고 멈춤**(쿠키가 다른 계정이라는 증거 — 다른 탭의 `ACCOUNT_KEY` 쓰기가 용량에 걸려 삼켜지면 오래 간다) · **`freeSpace`는 못 보낸 게 있는 다른 계정 사본은 절대 지우지 않는다**(그 사람 기록은 이 PC에만 있다 — 지금 계정은 메모리에만 두어도 동기화로 서버에 간다. 정책 결정, 계획 문구 「…부터」 → 「…만」) · 구독자 try/catch·첫 알림 전 `running` · 다른 사본 상태 알리지 않기 · `crypto.getRandomValues` UUID · 엿본 사본을 믿을 수 없으면 지우지 않기 · `setItemFreeing`은 용량 예외에서만 비움 · 5xx 판이 뒤 판을 막는 한계 주석. 남는 한계(메모): 레이스 판 요청엔 계정 번호가 없어 다른 탭 로그인 직후 몇 ms 사이 A의 판이 B로 갈 수 있다(근본 해결은 서버가 요청의 계정 번호를 맞춰 보기 — 범위 밖). 이 탭에서 연 계정 사본은 닫지 않는다(계정당 약 1MB + 듣기 둘 — PC방처럼 한 탭에서 여러 계정이면 늘어남, 받아들임).
>   - **2.7에 더 넘김**: 다른 탭이 계정을 지우면(또는 다른 탭의 `freeSpace`) 이 탭이 연 사본이 늦게 키를 다시 쓸 수 있다 → AccountRecords가 storage 이벤트를 듣다가 지금이 아닌 연 사본의 키가 사라지면(`getItem === null`) 닫고 캐시에서 뺀다(약 10줄). 425KB 응답·`done` 차 조작 기록 줄이기는 5.6 압축 확인 뒤로.
>   - 2.6 반영 끝(`8fce46a`, 재검토 승인 — 뮤테이션 11개 모두 잡힘). 구현 선택: 통째로 깨진 레이스 사본은 지울 수 있음(어차피 빈 사본으로 읽혀 덮인다) · 이 탭에서 연 메모리 전용 사본은 「모름」(안 지움) · 용량 아닌 오류는 false(던지지 않음) · 같은 틱 `sync()` 두 번은 한 번. 남은 작은 것(2.7 검토 반영 때): 이 탭에서 연 사본 분기를 지키는 시험 · 「다른 계정으로 올리지 않게」 주석을 「동기화가 부르는 올리기만 막는다」로 좁히기(불일치가 오래 가면 결승마다 레이스 판이 다른 쿠키로 간다 — 불일치 사본을 기억해 계정이 바뀔 때까지 보내기·올리기를 건너뛰거나 답의 `{id, nickname}`으로 계정 상태를 고치는 안) · `freeSpace` 주석 단서(로그아웃한 계정 사본이 용량에 걸리면 새로 고침 때 잃는다).
> - **2.7 끝**(`8270b8d`·`0791055`·`d20e9c4`·`bcb59ba`·`b01241c`, 검토 중). `SaveStore` v4(기록·통산 지움, 옛 저장은 설정·last·seen만) · 메뉴 연결 `records?(): MenuRecords {ghosts, race}`(손님 undefined) · `DeferredWriter(() => game.racing)` + `listen` · `AccountRecords(localStorage)`·`Uploader(() => records.current?.ghosts)`·`RecordSync` · 시작마다 옛 공용 키 `apex-overdrive:ghosts`(+`:backup`) 지움 · 「내 기록」 받기는 첫 화면 공개 시작(메뉴) / 첫 프레임 뒤(바로 달리기), 그 뒤 `records.onChange`마다 · `onRaceFinished` → flush → `sync.raceFinished` → 결과 · 계정 지우기 `MenuOnline.accountDeleted(id)` · `Game.ghosts`는 getter(손님은 `GuestGhosts` — 메모리, `pending()` 늘 빔 → 순위 줄 없음) · 주행 중 다른 탭 쓰기 합치기는 쓰개의 따로 자리 `${key}:pull`에(같은 자리면 이 탭의 미룬 쓰기를 잃는다) · 달리는 중 로그아웃: `afterFinish(entry, copy)`가 판 묶음이 쥔 사본을 받아 지금 사본이 아니면 요청 없이 failed · `AccountState.refresh`·`Api.me` 지움(`syncOnline` 대신 `sync` — 따로 커밋) · E2E `challenge.spec.ts`는 미리보기 `/api`로 가입해 실제 로그인 경로로. 새 시험 `src/app/appRecords.browser.slow.test.ts`(공개 전 요청 없음 · 주행 중 계정 키 setItem 0 · 결승 뒤 사본·`POST /api/race` · 손님은 기록 키·요청 없음 · 옛 키 지움). 빌드: 게임 JS 1,739,115B(gzip 576.11kB — 기준 `3d8c664` 대비 +5.2kB, 한도 +15 안), 랜딩 그대로. 시험: unit 3372 · browser 835 · browser-slow `src/app` 8 · E2E challenge 5.
>   - 2.7 검토(하나 고친 뒤 승인 — `:pull` 자리·판 묶음이 쥔 사본·`closeGone`·v4 정리·속도 시험 모두 맞음). 주행 중 미루기 범위 = `mode==='race' && phase!=='finished'`(시네마틱·카운트다운·경주·일시정지·안내 카드 대기 포함, 결승 뒤 쿨다운·결과·메뉴 제외), 영원히 붙잡히는 길 없음. 다른 탭 로그인 → 모든 탭 `sync`·`flush`는 받아들임(중복은 로그인 순간 밀린 판 × 탭 수, 레이스 판은 서버가 id로 한 번만 센다). 반영(다음 커밋): **답의 계정으로 바로잡기** — `refresh`를 지워 기억한 계정 A ≠ 쿠키 계정 B가 이어지면(다른 탭 `ACCOUNT_KEY` 쓰기가 용량에 걸려 삼켜짐) 시작마다 A의 판이 B로 가고 상태가 늘 failed → `AccountState.setIf(stamp, a)`로 답의 `{id, nickname}`을 받아들인다 · 아직 받기 전인 사본은 받기를 먼저(첫 시작 누출 없앰) · 주석 정리 · `close()`가 `:pull` 자리도 버림 · 품질 바꿔 다시 연 시작은 첫 결승·메뉴 뒤에 받기 · 쓰이지 않는 서버 `GET /api/me` 지움(DELETE는 남김) · 슬로 시험 다듬기 · 2.6 남은 작은 것 둘. **3.3 전에는 배포하지 않는다**(사람 손님 기록 도전: 설정 「목표」는 비고 둘째 판엔 반투명한 차가 나옴 — 설정은 `records()`, 주행은 `memory()`). `MemStorage` 사본 10개 → 5.3.
>   - 2.7 반영 끝(`568a805`·`cc66274`, 재검토 승인): `AccountState.setIf(stamp, a)` — 답의 번호가 다르면 받아들이고 멈춤(`onChange`가 맞는 사본으로 다시), 닉네임만 다르면 고치고 이어 감 · **전체 동기화는 늘 받기 → 보내기 → 올리기**(「아직 받기 전인 사본만」 대신 — 보내기만 하는 차례는 결승 뒤 이미 받은 사본) · `recordSyncStarter`(한 번만 잇기: 첫 화면 공개·첫 프레임·결승·메뉴로 — 품질 바꿔 다시 연 시작은 첫 결승·메뉴 뒤에 받기) · 서버 `me`는 DELETE만 · `close()`가 `:pull`도 버림. 재검토 중요 1건(반영 중): 받기를 먼저 하면 서버엔 있는데 이 PC엔 못 보낸 판(보내기 답을 잃음 등)이 새로 고침까지 두 번 센다(재현: 실제 5 → 화면 6) → 전체 차례에서 보낸 판이 있으면 한 번 더 받기 · 답의 계정 꼴 검사(`asAccount`) · `ACCOUNT_KEY` 쓰기가 실패하면 지워 다른 탭이 손님으로 · 한계 주석(보내기만 하는 차례·`afterFinish`는 번호 확인 없음, 탭 건너 되살아나는 창 — 다음 auth에서 낫는다).
> - **3.1 끝**(`8451ea6`·`abd9065`·`279a029`). 시안 `/lab/leaderboard.html`의 「계정 기록 —」 묶음: `gate-{challenge,records,leaderboard}[-login]` · `race-guest-note`(결과표 아래 한 줄 + 안내 줄 「L 로그인」)·`race-guest-bar`(안내 줄 L 칸 「로그인하고 기록 남기기」)·`race-member` · `main-guest`·`main-member` · `records-copy`·`records-loading`·`records-failed` · `settings-guest`. 랜딩은 `/site/` 미리보기(`preview:auth` — `{session:null}` 손님 · `{loading:true}` 받는 중 · 로그인). 스크린샷 `scratchpad/shots31/`(다시 찍기 `shoot.mjs`, 개발 서버 5192). 실제 모듈에 더한 것(게임은 아직 안 씀): `AccountCardView.reason` + `LoginGate`·`LOGIN_REASON`(3.3) · `ResultInfo.note` + `copy.ts`의 `GUEST_RACE_NOTE`·`GUEST_RACE_LOGIN`(검토가 하나만 고름, 3.4) · `nextRaceCard(…, guest)`(3.4) · `MenuHandlers.recordsLoad?()`(3.4) · 킷 `.k-skel`(랭킹 `ol-skel` 대체) · 설정 손님 문구는 이미 바꿈 · 랜딩 `.records__guest`·`.records__wait`(미리보기에서만 — 4.1이 걷는다). 시안 작성자 우려: 계정 지우기 카드 「이 기기의 기록은 남습니다」가 이제 틀림 · 로그인 상태 설정 문구 낡음 · 휴대폰 머리 로그인 버튼 갈 곳 없음 · 랜딩 줄 이름표 상태마다 다름. **기존 결함(이번 탓 아님)**: 랜딩을 `prefers-reduced-motion: reduce`로 열면 본문이 2048px로 넓어져 내 기록 카드가 화면 밖(갤러리 띠 줄이기 규칙 `.marquee__band { width:auto }` 의심) → 4.1 또는 보류 목록.
> - **3.2 검토 반영 끝**(`facd571`·`8a3819e`·`0c779b2`·`ed11ee0`, 사용자 확인 대기). UI/UX 검토(지적 모두 받음): 손님 레이스는 `race-guest-note`(표 아래 한 줄 + 안내 줄 L — 「판에는 이유만, 키는 안내 줄에만」 규칙), `race-guest-bar`·`GUEST_RACE_LOGIN` 지움 · 기록 받는 중 빈 막대를 실제 글자 줄 안에(받기 전후 세로 위치 0.1px까지 같음 — 시험), 큰 랩 막대 낮춤 · 못 받음 「다시 불러오기」(`copy.ts` `RELOAD_LABEL` — 랭킹 화면과 같은 상수), 위 헤어라인 뺌 · 설정 줄 문구(손님 「로그인하면 기록이 남고, 어느 PC에서나 볼 수 있습니다.」 / 로그인 「기록은 이 계정에 남아 어느 PC에서나 볼 수 있습니다.」) · 계정 지우기 「(닉네임) 계정과 기록을 모두 지웁니다.」 + 「되돌릴 수 없습니다.」(`deleteKeep` 지움) · 랜딩: 카드 제목 늘 「내 기록」, 줄 이름표 「… 최고 랩」로 통일, 터치 기기에서 머리 로그인 버튼 숨김 · 설계 §4 문구 합니다체. 「랭킹」 커밋(`670c30d`·`1e573a7`) 검토: 잘 됨 — FAQ 「기록은 어디에 남나요?」(HTML·JSON-LD)·「랭킹이나 온라인 대전도 있나요?」 답과 `records__join`은 4.1에서(제안 문구는 검토 기록 — 「로그인하면 계정에 남아요. 다른 PC에서 로그인해도 그대로 보여요. 로그인하지 않고 달린 레이스는 기록이 남지 않아요.」 / 「기록 도전에는 랭킹이 있어요. 로그인하고 달리면 기록이 바로 올라가요. 온라인 대전은 아직 준비 중이에요.」), FAQ의 옛 주소 문장·「게임 설정에서」 안내도 뺀다.
>   - **지금 깨진 E2E**: `e2e/site.spec.ts:194`(카드 제목 「GT_레이서님의 기록」 기대) → 4.1에서 「내 기록」으로. 4.1이 고칠 기대값: `build.spec.ts:215-217`(첫 `records__facts is-ghost` 이름표 — `.records__local`을 걷으면 「… 최고 랩」), `:194`(`records__join` 문구), `:191`(로그인 버튼 마크업 정확 비교), `site.spec.ts:156-159`(로그인 버튼 숨김 → 보임 + 터치에서 숨김 시험), `:186-189`(미리보기 토스트). 남은 것: 값이 들어오면 기록 화면 조건 칸 열 경계가 가로로 2~10px 움직인다(열 폭이 값에 달림 — 받아들임). CLAUDE.md의 「휴대폰은 시작 버튼이 PC로 링크 보내기」 설명이 낡음(지금은 시작 버튼을 숨기고 안내 문장) → 5.3.
> - **시안 사용자 확인(2026-12-14)**: 7장 그대로 붙인다 · 손님 레이스 안내 줄은 매 판 · 로그인 전 메인 메뉴 설명은 지금처럼(누르면 로그인 카드의 까닭 줄이 알려 줌). → 3.3부터 붙인다.
> - **중복 집계 수정 끝**(`5ed1ed5`): 받기 차례에서 판을 하나라도 보냈으면 한 번 더 받기(상태는 `loading → ready`만, 올리기는 마지막 차례 한 번 — 대가: 두 번째 받기가 오프라인이면 첫 답은 합쳐졌어도 failed) · 답의 계정 꼴 `asAccount` 검사(틀리면 경고·failed) · `ACCOUNT_KEY` 쓰기 실패면 지움(다른 탭은 손님으로) · 한계 주석. 2부에서 남은 것은 2.8.
> - **3.3 끝**(`6276922`·`2343541`, 검토 중). 문은 `Menu.open`의 `loginGate(screen)` 한 곳(온라인 + 닉네임 없음 + `challenge`·`records`·`leaderboard`) → 계정 화면 `{kind:'login', then}`, 까닭 줄은 `LOGIN_REASON[then]` · 성공하면 `ctx.closeAccount()`가 `then`을 연다(계정 화면은 이력에 안 남음, 다른 탭 로그인도 같은 길) · `back()`은 이력의 로그인 화면을 건너뛴다(`PARENT.account = 'main'`) · 주소 `mode=challenge` 손님(자동 주행 아님) → 메뉴 + 카드, 자동 주행은 메모리 사본으로 바로 · `skipsMenu(params, search, loggedIn)` · `screen=account`(`'account' | undefined`로 좁힘) → 메인 위 카드 · `resultLKey` 지움 — 결과 화면 L은 늘 「L 랭킹」(손님은 문을 지남) · E2E 도우미 `e2e/account.ts`, `@smoke` 손님 순위표 → 손님 기록 도전 → 카드 → Esc · `menu.spec` 레이스 기록 시험은 계정으로. 시험: unit 3405 · browser `src/ui`·`src/app` 626 · E2E menu·leaderboard·challenge 16. 우려: 개발 주소 `mode=challenge` 손님이 로그인 뒤 품질 다시 열기면 주소 설정으로 바로 출발(드묾, 그대로) · 손님 `mode=challenge`는 주소의 차·트랙을 쓰지 않고 `save.last`.
>   - 3.3 검토(고친 뒤 승인 — 문은 정말 한 길: 메인·기록 줄·차고 Enter·`toChallengeSetup`·`openLeaderboard`·`show`·뒤로 모두 `loginGate`, 화면 모듈은 안 고침). 반영(다음 커밋): `screen=account`는 **로그인 탭**(랜딩 단추는 다른 PC의 기존 선수용 — 문 카드는 지금 규칙: 처음이면 만들기, 마지막 닉네임 있으면 로그인) · 품질 바꾼 뒤 남는 바로 출발 표시(로그인 상태로 다시 열리면 표시를 안 읽어 다음 메뉴 시작이 기록 도전으로 바로 감 → 표시를 먼저 읽기) · `begin('challenge')`도 문(다른 탭 로그아웃 뒤 출발) · `firstScreen`이 로그인 상태를 보고 문 의도는 메뉴가 짓게 · 메뉴 시작 `launchFor`에서 `mode` 빼기(`Game.ts:~418` 주석은 2.8 뒤에) · 낡은 문구(`ChallengeResult.ts:13`·`CLAUDE.md:75`) · `e2e/leaderboard.spec.ts`의 안 쓰는 인자 · 랜딩 `site/links.ts` `hasOptions`에서 `screen` 제외(나중에 `data-play`가 붙으면 `car=`가 붙어 레이스로 바로 감). 잃은 것(받아들임): WebKit `@smoke`의 빈 순위표 확인(크로미움 브라우저 시험엔 남음). **3.5 목록**: `leaderboard.ts:48`·`leaderboard.css:6`·`App.ts`의 `followOtherTabLogin`·`leaderboardView.ts:19`·`rankLine.ts:22`·`rankLineModel.ts:11`(`RANK_TEXT.login`)·`leaderboard.browser.test.ts:334`·`e2e/leaderboard.spec.ts:145`·`lab/leaderboard.ts:209·694`·`CLAUDE.md:75`의 「L 로그인(로그인 전)」.
>   - 3.3 반영 끝(`55b4b53`, 재검토 승인): `screen=account`는 늘 로그인 탭(`tab: 'login'`) · `launchRoute`가 바로 출발 표시를 먼저 꺼냄 · `Menu.begin`·결과/일시정지 ⌫·`menu.start(kind)`(App `beginSaved`)도 문 · `openFirst(menu, screen)` = `show('main')` → `menu.go('challenge')`(문은 메뉴가 판단, `Menu.go` 공개 — `open`을 지나므로 우회 없음) · 메뉴 시작 `launchFor`는 `mode: 'race'` · `site/links.ts` `MENU_KEYS`(`fullscreen`·`screen`). 벗어난 점: **주행 중 ⌫ 다시 시작은 문이 없다**(Game이 직접 처리 — 다른 탭 로그아웃 뒤면 손님 메모리 사본으로 새로 시작: 반투명한 차 없음·「첫 기록」·저장·올리기 없음, 다른 계정에 쓰이지 않음) · 「낮추고 출발」은 다시 연 뒤 `beginSaved`에서 문(손님이면 다시 열기 한 번은 헛수고). **다음 세션 첫 일(작은 것)**: ① 문에 걸릴 때 이력에서 그 화면을 빼기(`ScreenHistory.forget`) — 설정 → 출발 → 품질 안내 → (다른 탭 로그아웃) → 그대로 출발 → 카드 → 로그인 뒤 Esc를 두 번 눌러야 메인(시험: 로그인 뒤 Esc) ② 자동 주행 손님 기록 도전 결과 화면 ⌫가 카드로 감(주행 중 ⌫는 다시 시작 — 어긋남, 자동 주행 전용) → 메모리 사본이면 문 없이 다시 시작이 맞는지 정하기 ③ 다시 열린 바로 출발이 문에 걸리면 첫 등장 다가오기 대신 타이틀 → 메인 호 이동(`setScreen('main')`이 `arriving`을 끔 — 겉모습, 드묾).
> - **2.8 검토 반영 끝**(`4e1e64e`, **재검토 전** — 다음 세션 첫 일): 품질 안내 성능 표본에서 되살리기 프레임 제외(`RebuildQueue.busy` → `perfQuiet`) · 한 프레임에 무거운 일 하나(`warmSkies`가 띠를 올렸는지 돌려주고 되살리기는 `idle && !uploaded && !this.reveal`) · 일이 고른 `entry`로 `restoreBest`(차·보조 단계까지 대조 — `GhostStore.restoreBest`의 내부 꼴 `RebuiltRef`), 건너뛰기 열쇠 `칸|carId|assists|lapMs|inputs` · 트랙 id가 바뀌면 일을 바로 놓음 · `retarget`은 첫 틱 뒤면 아무것도 안 함(던지지 않음) · `advance`·`restoreBest` try/catch → 경고·건너뛰기 · `Game.ts:~427` 주석. **다시 잰 값**(크로미움, 그 파일만 따로 3번, 사본 72줄 + 움직임 칸 5 + 되살릴 칸 1 = 0.87M자 → 쓰기 0.95M자, 프레임 호출 전체): 메뉴 — 판 짓기 12.1~12.7ms(다른 차 보정 포함) · 조각 6~7개 가장 긴 3.6~3.7ms · **마무리(인코딩 + pull + 그 자리 `JSON.stringify`·`setItem`) 3.5~3.7ms** · 8~9프레임 / 출발 붙잡기 — 판 짓기 0.1~0.2ms · 조각 3개 가장 긴 8.00ms · 마무리 1.3~2.4ms(쓰기는 미뤄짐) · 5프레임. 느린 PC에서는 몇 배 — 5.2에서 CPU 4배 늦춰(CDP `setCPUThrottlingRate`) 50ms 넘는지 잰다(판 짓기 12ms가 가장 위험).
> - **2.8 끝**(`eb49712`, 검토 중 — **2부 끝**). `RebuildQueue`(`src/app/rebuildQueue.ts`): 지금 계정 사본 · 지금 트랙(`Game.loadTrack` → `setTrack`)의 움직임 없는 칸만, 먼저 할 노면은 `surfaceOf(this.weather)`(설정 화면이 고른 날씨가 배경에 보이므로 Menu·App 변경 없음), 일은 늘 하나(사본·트랙·순서·칸 최고가 바뀌면 버리고 새로), 끝나면 그 사본에 `restoreBest`하고 참조를 놓음, mismatch·`restoreBest` 거절은 (칸, lapMs, inputs)로 그 페이지 동안 건너뜀. 메뉴: 쉬는 프레임(`!stage.moving && !preview.pending && !this.reveal` — 첫 화면 공개 뒤에만) 하나에 advance 하나·예산 3.5ms. **출발 때 아직이면 붙잡기**: 판 묶음은 바로 짓고 `rebuildHold`가 `introHold`와 같은 문으로 신호등을 붙잡아 프레임마다 예산 8ms, 끝나면 `ChallengeSession.retarget()`(첫 틱 전) → `meetOpponent`(반투명한 차·첫 안내 카드), mismatch면 목표 없이 · 붙잡는 동안 타워의 「첫 기록」 메모 감춤 · 설정 화면은 「목표 …」 그대로(mismatch일 때만 설정 「목표」 vs 타워 「첫 기록」이 다름 — 경고가 남는 버그 신호). `Game.ghosts`는 선택 필드(App 없이 Game만 짓는 `trackSwap` 시험). 잰 값(크로미움): 메뉴 — 판 짓기 8.6~9.4ms(다른 차 보정 포함) + advance 8~10번(가장 긴 한 번 3.5~4.3ms, 4.3은 다른 슬로 파일과 스레드를 나눠 쓸 때 한 번), 출발 붙잡기 — 5프레임·한 번 최대 8.0ms, 새 페이지 판 짓기 37.7~38.5ms, 50ms 넘는 일 0. 슬로 시험 `appRecords` 한 개 한도 120 → 300s(슬로 파일이 한 탭 메인 스레드를 나눠 씀). 5.2에서 볼 것: 하늘 데우기와 되살리기가 같은 쉬는 프레임을 쓴다 · 품질 안내 메뉴 표본에 되살리기 프레임이 섞일 수 있다.
> - **2026-12-14(이어서 3) — `4e1e64e` 재검토 승인**(Critical·Important 없음, 1~8 모두 맞음). 반영 `1758258`: 조건 미리보기를 적용한 프레임(반사맵 굽기)엔 되살리기 쉼(`next === undefined`) · 시험의 헛된 `setTrack` 줄 · `RebuiltRef` 내보냄. 버린 것: `!uploaded` 연결을 지키는 시험(슬로 시험은 `quality=low`라 하늘 띠가 없다 — 5.2 성능 실험실의 긴 작업 측정이 대신 본다) · 마무리 프레임 간격이 `perfTick → menuFrame` 순서에 기대는 것을 지키는 시험(선택, 같은 이유) · 판 짓기에서 바로 mismatch인 깨진 기록은 `busy`가 한 번도 참이 아님(해독·검사·경고뿐이라 가벼움). 슬로 브라우저 시험은 `--project browser-slow`(`--project slow`는 `*.browser.slow.test.ts`를 뺀다).
> - **3.3 작은 것 셋 끝**(`d032d88`, 검토 승인 + `0be9e03`): ① 문에 걸린 화면은 이력에서 뺀다(`ScreenHistory.forget` — `begin`이 이력을 거치지 않고 `open('challenge')`를 불러 로그인 뒤 Esc가 같은 화면으로 가던 것) ② 자동 주행이면 결과·일시정지 ⌫ 다시 시작에 문이 없다(`MenuHandlers.autopilot` — 「메모리 사본」으로는 다른 탭 로그아웃당한 사람 손님과 가를 수 없다) ③ 다시 열린 바로 출발이 문에 걸리면 호 이동 대신 메인 구도로 다가옴(`MenuStage.setScreen` — `arrive()` 뒤 첫 프레임 전). 검토 반영: 다가오기 시험이 시계를 쌓은 뒤 시작(뮤테이션으로 확인) · `Menu.ts` 머리 주석. 미룸: App이 `autopilot`을 넘기는 연결 시험 → 5.1 E2E(`challenge.spec.ts` 첫 `@smoke`에 결과 화면 ⌫ 한 번 + `data-phase` 확인).
> - **3.4 끝**(`3776059`·`1942431`, 검토: 고친 뒤 승인 → 재검토 승인). 손님 레이스: 결과표 아래 `GUEST_RACE_NOTE`(App이 `game.resultNote`로 — Game은 계정을 모름) + 결과 화면 「L 로그인」(`screens/common.ts`의 `isGuest`·`loginPrompt`·`loginKey` — `Menu.loginGate`도 `isGuest`), 로그인하면 한 줄도 L도 사라짐(`Results.setNote` → `Game.refreshResultNote()`, App의 `account.subscribe`) · 메인 카드 손님 꼴 · 기록 화면 받는 중·못 받음(App `recordsLoadOf(copy, sync)`, 「사본 없음」 = `RaceStore.fetched` — 서버 답을 한 번이라도 받았나, 새로 고쳐도 남음) · 상태가 바뀌거나 사본을 보는 중 답이 합쳐져 보이는 값(`sheetPrint`)이 바뀌면 **조용히 다시 그리기**(`ctx.redraw()` — 진입 연출 없이, 스크롤·포커스 자리 그대로, 메뉴가 숨어 있으면 안 함, `FocusScope.reset(…, enter)`). 받아들인 것: 화면 짜임이 바뀌면(첫 레이스 기록이 들어와 「레이스 설정으로」 단추가 사라짐) 포커스가 처음 자리로(포커스 자리가 순번 — 고치려면 `FocusMark`를 안정된 열쇠로) · 못 받음 상태에서 다른 탭이 받아도 알림 없음(다시 불러오기를 누르면 바로 사본) · 사본을 보던 중 다른 탭 로그아웃이면 보던 기록이 남음(원래 동작 — 같은 PC 같은 사람이 다른 탭에서 한 일이고 메뉴 다른 화면도 같다; 받는 중·못 받음이면 다시 그리기가 로그인 문에 걸려 계정 카드) · 기록 도전 사본만 있고 레이스 사본에 서버 답이 없는 드문 경우는 받는 중 뒤에 가려짐 · `sheetPrint`가 `recordSheet` 계산을 한 번 더 함(작음). 버린 것: App `resultNote`가 `isGuest`를 쓰게(App엔 늘 온라인이 있어 같고, App이 화면 모듈을 가져오는 게 더 어색함). **3.6에 넣을 장면**: 레이스 결과 → L → 계정 카드(결과표 오른쪽·카드 왼쪽 — 좁은 창 겹침).
> - **3.5 끝**(`473d202`·`7a23cb2`, 검토: 고친 뒤 승인 — 재검토 불요). 지움: `RankState.login`·`RANK_TEXT.login`·`ChallengeRank.loggedIn`·`Game.onlineLoggedIn`·`App.followOtherTabLogin`·랭킹 손님 줄과 「L 로그인」·`lastTab`(계정 화면에 갔다 돌아올 때 탭 기억 — 랭킹 화면에서 나아가는 길이 없어져 쓸모없음)·시안 `rank-login`·`board-guest`. 남김: 3.4 손님 **레이스** 길 · `afterLogin → uploader.flush(game.onlineRun())`(달리는 사이 로그아웃당해 failed가 된 판을 다시 로그인하면 받기를 기다리지 않고 먼저 올림). **동작 바뀜 하나**: 로그인한 판 올리기에 서버가 `auth`(쿠키가 없어짐 · 다른 기기에서 계정 삭제)로 답하면 결과 판이 「로그인하면 랭킹에 오릅니다」 대신 failed 「랭킹에 올리지 못했습니다. 나중에 다시 올립니다」(「달리는 사이 로그아웃 → failed」와 같은 규칙, 판은 올릴 차례로 남아 같은 계정으로 다시 로그인하면 올라감). 검토 반영 `7a23cb2`: 결과 판 `result()`의 `outcome`·`state`를 읽는 곳이 없어 `resultShown()`으로 좁히기 · 낡은 주석 · 늘 참인 E2E 기대. **알려진 한계(받아들임)**: ① 다른 기기에서 계정을 지운 뒤 이 PC의 못 올린 판은 영영 안 올라가고(같은 번호로 다시 로그인 불가) 「나중에 다시 올립니다」가 거짓 — 본인이 한 일이고 옛 문구도 거짓이었음, 그 사본은 `freeSpace`로도 지워지지 않는다(못 보낸 판이 있으면 안 지우는 정책) ② 달리는 사이 다른 탭에서 로그아웃 → 결과 판 failed → 그 다른 탭에서 다시 로그인하면 그 탭의 `afterLogin → flush`가 공유 사본에서 먼저 올려 이 탭 결과 판은 「못 올림」으로 남는다(기록은 랭킹에 있음, 응답 순서에 따라 같은 판을 두 번 보내기도 — 서버는 같은 기록이면 순위 그대로). 근본 해결(올린 순위를 사본에 적어 다른 탭 결과 판이 읽기)은 범위 밖. 3.6 UI/UX 검토에서 볼 것: 결과 판 failed이면서 지금 로그아웃 상태일 때 문구(「로그인이 풀려 … 다시 로그인하면 올립니다」 같은 것이 나은지).
> - **4.1 끝**(`2ae3189`·`4197734`·`e22600d` + 반영 `ff7ddc2`·`02013c2`·`1649fd5`·`f4c2445`, 검토·재검토 승인 — 병합으로 생긴 어긋남과 Minor 반영: `llms.txt`·README FAQ 「랭킹 준비 중」, 인라인 `loading` 15초 안전장치, bfcache 뒤 답이 계정 메뉴를 닫던 것, `sessionFromAnswer`가 `unknown`을 받음, 낡은 주석·CLAUDE.md 랜딩 절, 기억은 있는데 쿠키가 없는 사람이 랜딩 「로그인」으로 오면 첫 동기화 401 뒤 계정 화면 — `App.openLoginIfSignedOut`, `recordSyncStarter`가 첫 받기 약속을 돌려줌). 재검토 남은 것: 첫 받기가 느린 동안 차고 등으로 옮겨 가면 그 위에 로그인 카드(Esc로 돌아옴, 드묾 — 받아들임) · `finally` → `then(stop, stop)`(반영). 검토가 동의한 구현자 판단: 실패면 손님 꼴 · `features.ts`·`data-returning`·미리보기 모드·`records__join`·`challenge?` 지움 · 로그인 링크 `data-play`(`screen`은 `MENU_KEYS`라 `car=`가 안 붙음). 3.6 UI/UX에 넘김: 받는 중엔 기록 띠의 최고 랩 칸이 숨었다가 답이 오면 한 칸 → 두 칸(자리 미리 잡을지). 5.3에 넘김: README에서 빠진 「서버가 조작 기록을 같은 물리로 다시 달려 검증」 문장과 폴더 표. 서버 `GET /api/records?inputs=0`(질의 2번 그대로, 쿼리 값은 없음=참·`0`·`1`, 그 밖은 400 `query`) · `getSession()`은 로그인 기억(`asAccount` 그대로)이 있고 게임을 할 수 있는 기기일 때만 한 번, 401·5xx·끊김·10초·JSON 아님 = 손님(기억은 안 지움), `Session = {nickname, laps}`(계획의 `challenge?`는 쓰는 곳이 없어 뺌 — 3.6에서 `{nickname, race, challenge}` 표로 바뀜, 아래 3.6 줄) · 그리기 전 인라인 스크립트가 같은 판정으로 `data-auth='loading'`(로그인한 사람에게 「로그인」이 번쩍이지 않게, `auth.test.ts`가 VM에서 `asAccount`와 견줌), bfcache로 돌아오면 다시 묻고 늦은 옛 답은 버림 · 지난 차 `readLastCar`(`last.carId`만) · 로그인 버튼 보임(`/play/?screen=account`, `data-play`, 터치 기기 숨김) · 로그아웃 `POST /api/logout` 2xx일 때만 기억 지움(게임 `logoutOutcome`과 같은 규칙) · **`site/features.ts`(`ONLINE`)·`[data-leaderboard]` 상자·`data-returning`·미리보기 모드·`records__join` 지움** · FAQ 두 답은 3.2 제안 그대로(HTML·JSON-LD 같음) · reduced-motion 넓은 화면 본문 폭 넘침(기존 결함 — `.page` 그리드 auto 칸, `minmax(0, 1fr)` 한 줄). 랜딩 JS 165,945B(gzip 61.98kB — 기준보다 −0.6kB). 시험: unit 3416 · `site`·`server` 349 · E2E site·build 22. 스크린샷 `scratchpad/shots41/`.
> - **최신 main 병합 `69c3dd3`**(2026-12-19, PR #10 README·#11 검색 등록 태그·`public/llms.txt`): README 충돌 셋은 main 쪽(이미 계정 기록 문구)으로. 공유 `node_modules`에서 neon·pglite가 또 지워져 있었다(메인 `npm install` 12-19 11:06) → 다른 워크트리 `package.json`과 견준 뒤 메인에서 `npm install --no-save @neondatabase/serverless@1.2.2 @electric-sql/pglite@0.6.3`. **5.3에서 고칠 것**: `public/llms.txt` 「랭킹과 온라인 대전은 아직 준비 중이에요」(배포하면 틀림 — 랭킹은 있음) · README 폴더 표에 `src/online`·`server/`·`api/` · `CLAUDE.md` 「랜딩 사이트」 절(게임 저장 읽기 → 로그인 기억·`last.carId`만 읽고 서버에 묻는다, `ONLINE` 플래그 없어짐) · `lab/leaderboard.ts` ~75줄 랜딩 미리보기 주석 · `STATUS.md` 「온라인 기록판이 생기면 `site/features.ts`」.
> - **3.6 실제 화면 검토**(2026-12-19, 촬영 `scratchpad/shots36/` 54장 — 기록 도전 판은 keyboardDriver로 서버 검증 통과 「6위로 등장」, 다른 PC 흉내에서 기록·반투명한 차 그대로). UI/UX 검토 받아들임(반영 중): 다른 PC에서 막 로그인한 사람의 메인 카드·레이스 설정·기록 도전 설정이 받는 중에 「아직 없음」·「완주하면 여기에 남습니다」·「첫 기록」을 보이던 것(기록 화면처럼 빈 막대 → 조용히 다시 그리기, 못 받음 + 사본 없음이면 칸을 감춤 — 꼭 고침) · 결과 → L 계정 카드가 떠 있는 동안 결과표 숨김 + 손님 한 줄은 카드 까닭 줄로(1024 겹침 — 꼭 고침) · 1024 기록 화면 흐림 단서 버그 · 1024 메인 카드가 안내 줄에 붙음(좁은 창만) · 메인 카드 최고 랩을 트랙 머리 줄로(차 기록처럼 읽힘) · 올리기 실패 + 로그아웃 상태 문구 「로그아웃되어 랭킹에 올리지 못했습니다. 다시 로그인하면 올립니다」 · 랜딩 머리 띠 불투명 · 로그인 카드 늘 두 서킷 줄(빈 문장 지움) · 기록 띠 받는 중 자리 미리. 그대로 둠: 랭킹 같은 랩 다른 순위(먼저 세운 사람이 앞 — 1-b 서버 규칙) · 못 받음 화면 바닥 배치(기록 화면 규칙) · 다시 불러오기 직후 지도 연출 · 손님 레이스 한 줄 + L 로그인. **사용자 결정(2026-12-19)**: 랜딩 「내 기록」에 기록 도전 최고도 보인다(서킷마다 레이스 최고 랩 + 기록 도전 최고) · 게임 메인에 로그인한 닉네임을 작게 보인다(PC방에서 누구 계정인지 바로 알게).
> - **인계(2026-12-19 사용 한도로 멈춤, HEAD `043d163`)**: 3.6 게임 반영(`1d835c4`..`93ac8ef`, 검토 승인)·랜딩(`721af57`·`66042de`, 검토 반영)·받기 전 출발 붙잡기(`043d163` — `targetHold`, `RECORDS_WAIT_MS` 8초, **검토 전**). 사용자에게 10장을 보였고 답: ① 닉네임 「이대로 좋은데 위치가 저기가 맞아? 1024는 더 오른쪽」 — 둘 다 「다음 레이스」 카드 오른쪽 선에 맞춤(좁은 창은 카드가 화면 끝에 가까워 더 오른쪽으로 보임) → 화면 오른쪽 여백에 맞출지 다시 물을 것 ② 「레이스는 뭐고 기록 도전은 뭐야?」 — 랜딩 표의 열 이름이 처음 온 사람에게 안 읽힌다는 신호 → 열 이름을 더 쉽게(예 「AI 레이스」·「혼자 한 바퀴」 등) UI/UX와 함께 다시 정해 사용자 확인. 남은 다듬기(고치면 좋음): 메인 조용히 다시 그릴 때 지도 연출 다시 돎 · 좁은 창에서 포커스 줄이 흐림에 깔림(`records.ts` 포커스 스크롤에 띠 높이) · 기록 도전 설정 못 받음이면 목표 줄 `visibility:hidden` · 결과 판 두 줄 문구 마침표 통일 · 못 받음 + 사본 없음 판의 결과 「첫 기록」 → 중립 제목 · 손님 레이스 설정 「아직 없음 · 완주하면 여기에 남습니다」 감춤(원래 있던 것) · `shownRecord`를 `challengeTarget` 통째 비교 · `document.fonts.ready.then(fit)` · 빈 막대 폭 킷 수정자 하나 · `main.css` 머리 주석 · 받기 붙잡는 동안 꺼진 신호등에 안내 한 줄 필요한지 · CLAUDE.md 랜딩 규칙 「꽉 찬 빨강·기울임 금지」와 실제 「게임 시작」 버튼(2026-12-13 5인 검토 결정) 문서 맞추기. 그다음 5.1~5.5 → 배포 승인 요청.
> - **3.6 끝(2026-12-19, 사용자 확정)**. 재개 뒤 한 일 — 모두 구현 → 별도 검토 → 반영 → 재검토: ① 받기 전 출발 붙잡기 `043d163`·`0bf47c9`·`412f3a9`(출발 때 그 판 사본이 아직 서버 답을 못 받았고 받는 중이면 신호등을 붙잡음 — 되살리기 붙잡기와 한 문 `targetHold`·`holdStart`, 8초 `RECORDS_WAIT_MS`는 프레임 시각 기준(시험은 가짜 시계), `App.recordsLoadFor(store, …)` — 그 판 사본이 지금 계정 사본일 때만, `ChallengeSession.targetUnknown`이면 타워 「첫 기록」 메모 없음 + 결과 종류 `'unknown'`(제목 없이 이번 시각·순위 줄), 1초 넘게 붙잡으면 「내 기록을 불러오는 중」(`Hud.setHoldNote`, 옅은 숨쉬기)) ② 다듬기 `575b297`..`fe4106b` + 검토 반영 `dc5a7d9`..`5403e02`(조용히 다시 그릴 때 이미 보이던 트랙 지도는 연출 생략 — 지도 이름으로 판정 · 기록 목록 포커스 줄을 위·아래 흐림 띠 사이로 · 못 받음이면 목표 글자만 숨기고 자리·저장 경고 유지 · 순위 안내 줄은 마침표 없이 문장마다 한 줄 · 손님 레이스 설정 최고 랩 칸 없음 · 공용 `recordCell`·`watchAccount`·`watchRecordsLoad` · 글꼴 `loadingdone` · `.k-skel--time`·`--brand-h` · 「새 버전이 나와 랭킹에 올리지 못했습니다 / 새로 고침하고 다시 달려 주세요」) ③ 랜딩 `67264bf`·`11405dd`(맨 위에서 머리 띠 닉네임·로그인을 본문 오른쪽 선에 — 「게임 시작」이 나타나면 왼쪽으로 비켜남(`:has` + `transform`, 첫 판정 전엔 움직임 없음), 표 열 머리 「레이스 / AI와 대결」·「기록 도전 / 혼자 한 바퀴」(사용자 결정), 1024~1199 표 열 폭). 사용자 질문 「위치가 저기가 맞아?」는 랜딩 머리 띠 이야기였다. 받아들인 한계: 카운트다운 중 다른 계정으로 바뀌면 옛 사본 판이 「첫 기록」을 말할 수 있음(아주 드묾) · 붙잡는 중 일시정지 시간도 8초에 듦 · 이 PC에만 있는 기록을 이기면 「신기록」 단정(받기 실패 + 둘째 판 + 서버에 더 빠른 기록이 겹칠 때만, 순위 줄이 숫자로 바로잡음) · 1280×650처럼 낮은 창에서 포커스 줄을 앞세우면 칸 위끝 일부가 흐림 아래 · 기록 도전 설정을 처음부터 못 받음으로 열면 목표 자리가 약 100px 빔(출렁임 없앤 대가). 보류(전부터): 레이스 설정 1024×768에서 트랙·시간대·날씨 줄이 눌림(아래 약 90px 빔).
> - **5.1 끝**(`353821a`·`efab9c2`, 검토 승인). `npm run test:e2e` 76/76(크로미움 67 + WebKit `@smoke` 9, 4.1분). 새 `e2e/accountRecords.spec.ts`: ① 다른 PC 흐름 — 가입 → 고정본 `POST /api/records` + 로그인한 레이스 1랩 → 새 컨텍스트(저장소·쿠키 없음)에서 로그인 문 → 로그인 → 기록 도전 설정 「목표 1:14.799」 · 기록 화면 글자가 첫 PC와 같음 · 출발하면 반투명한 차 · 계정 사본 칸에 움직임이 채워짐(서버는 움직임을 보내지 않으니 되살리기의 증거) ② 실제 키 한 바퀴 `@gpu` — Node 그림자 판(`soloStart` + `keyboardDriver`, Vite `runnerImport`)이 키를 정해 `page.keyboard`로 누르고, 게임 시계는 `page.clock`(grid에서 멈추고 한 프레임씩), 타워 시각으로 게임 틱을 거꾸로 읽어 그림자 판을 따라 돌림 → 결과 「첫 기록」·「1위로 등장」, 올린 랩·서버가 다시 달린 랩·순위표 랩이 비트까지 같음(주행 약 11초). `race.spec` 손님 1랩에 손님 한 줄·L 로그인·`acct:` 키 없음·`/api/race` 0, `challenge.spec` 첫 `@smoke`에 결과 화면 ⌫(자동 주행 손님은 문 없이 다시 시작). 공용 도우미 `e2e/fixture.ts`. 계획과 다른 점(검토 동의): 기록 도전 판은 저장소에 넣지 않고 `POST /api/records`로 · 페이지 안이 아니라 Node 그림자 판. **5.3에서**: CLAUDE.md 함정의 E2E 가입 한도 문장(「한 시간 5번 — 모든 요청이 한 대상」 → 쿠키당 5번 + 주소당 30번, 시험은 컨텍스트마다 쿠키가 새로 생겨 30번 쪽) · 명령어 표에 `@gpu`·그림자 판 한 줄.
> - **5.2 끝(성능 측정, 기준 `e7ab624` vs `efab9c2`, M4 Pro 배터리) — 조건 모두 충족.** ① 빌드: 게임 JS gzip 570.94 → 579.10kB(+8.16) + 공용 `format-*.js` +2.06(`store.ts`·`account.ts`가 공용 조각으로) = 게임이 받는 JS **+10.2kB**(한도 +15) · 랜딩 62.57 → 62.24kB(공용 포함 **+1.73kB**, 한도 +3) · `#game-assets` 세 파일 그대로. ② 프레임(1920, A·B 번갈아 3번, 48판): 레이스(AI 7)·기록 도전 × 해안·도심 × high·low 모두 간격·직렬 일 평균 **±0.6% 안**(95%는 low에서 0.1ms 단위 끊김으로 ±3% 안). ③ 다 찬 계정(72판을 키보드 운전자로 실제로 달려 올림, 되살릴 칸 6) 다른 PC 흉내 — 기록 받기·되살리기가 만든 50ms 넘는 일 **0**(CPU ×1), ×4에서도 기록 때문의 긴 일 0(있는 것은 대조군에도 있는 설정 화면 짓기 ~70ms·트랙 바꾸기 1.4s·소품 텍스처 올리기 51~63ms — 그 텍스처 프레임에 되살리기 조각 ~3ms가 같이 돌기도, 받아들임). ×4 되살리기 몫: 판 짓기 ~3.6ms · 조각 2~4ms · 마무리 11~15ms. ④ WebKit 주행 중 저장소 쓰기: 카운트다운·주행 중 `setItem` 0, 다음 판 주행 중 온 올리기 답의 `markUpload` 쓰기는 「메뉴로」 때까지 미뤄짐 → **1-b 보류 「markUpload 주행 중 멈춤(사파리)」 닫음**. 남는 작은 것: `markUpload` 앞의 `pull()`이 주행 중 `getItem` 한 번(1.5M자 사본 WebKit 0.03ms·크로미움 0.45ms) · 첫 안내 카드 닫을 때 `apex-overdrive:save` 249자 한 번. ⑤ 서버(PGlite): 고정본 72줄 425,007B · 첫 회 ~5ms · 중앙값 2.1ms / `?inputs=0` 10.9KB · 1.0ms. **실제 다 찬 계정은 880,835B**(조작 기록이 도심 13.7~16.9K자) · 중앙값 3.5ms, gzip 108KB · br 68KB, 사본 **1.53M자** → 출처당 약 5M자라 한 PC에 다 찬 계정 셋이면 한도(`freeSpace`가 못 보낸 판 없는 다른 계정 사본부터 비움 — 사본은 캐시라 서버에서 다시 받음). 6.5에서 함수 응답 압축(`content-encoding`) 확인 · 조작 기록을 칸별로 늦게 받을지는 압축 결과를 보고. 측정 스크립트는 세션 임시 폴더 `scratchpad/`(`compare.mjs`·`longtasks.mjs`·`webkitWrites.mjs`·`gen/serverBench.mjs`·`gen/runLaps.mjs`).
> - **5.3 끝(정리·문서)** — 영역을 셋으로 나눠 /simplify(동작 그대로): A `src/online`·`src/save`·`src/app` 8커밋(`4ad991b`..`477759e` — 시험 메모리 저장소 `src/save/storageTestKit.ts` 하나로 · `raceCopy.ts` 분리 + 성질 무작위 시험(대칭·멱등·결합 — 상한 안에서) · 다른 탭 듣기 `listenOtherTabs` 하나로 · `ChallengeSession.unsavedResult` · `recordsLoadFor` 상태만 · 주석(「내 기록」 880KB 실측)). **GhostStore·RaceStore 뼈대 합치기는 안 함**(같은 부분 `listen` 함수만 — 기반 클래스는 훅 셋 + protected 필드라 줄어드는 양보다 층이 큼) · B `src/ui`·`lab` 8커밋(`c613040`..`b7ffed7` — 「전체 순위」 → 「랭킹(등급 무관)」, 쓰이지 않는 값·매개변수, 킷 `scrollBand`·`promptsKey`·`.k-btn.is-busy`·`--best-ink`·`--key-h`, `BOARD_LABEL`, 계정 화면 안내 줄은 바뀔 때만, 닉네임 초안 문구 지우고 길이 상수 — CSS 전후 스크린샷 픽셀까지 같음) · C `server`·`api`·`site`·`e2e`·`scripts` 5커밋(`1dd770b`..`15fafcf` — `server/testKit.ts`, 디렉터리 훑기는 `readdirSync(recursive)`, 낡은 한도 주석(업로더는 Retry-After를 기다리지 않고 다음 flush에), e2e `dropAfterEach`·`apiPost` 등). 문서 `0b6b7fb`(CLAUDE.md 구조·함정·배포, README 폴더 표·검증 문장, STATUS 3-18·4·4-1). **함수 묶기는 워크트리에서 확인 못 함**(`.vercel/output`이 `race` 함수 전에 만든 것 — 6.5에서 메인 체크아웃 `npm run build:vercel`이 묶기 실패면 멈추므로 거기서 확인). 받아들인 것: 두 사본의 저장소 읽기 예외 처리 차이(`RaceStore.read`는 persistent를 내리고 `GhostStore.pull`은 그대로 — 동작 변경이라 둠).
> - **5.4 최종 리뷰(2026-12-19, 검토자 둘)** — 브라우저·게임: 고친 뒤 병합(Important 1 — 같은 설정으로 다시 쓰는 판 묶음이 그사이 사본에 합쳐진 칸 최고를 목표로 삼지 않아 반투명한 차 없이 「첫 기록」, 결과 판과 어긋남 → `reset()`이 `loadTarget()`(같은 항목이면 건너뜀) · Minor 둘 — 기다림 하한 시험 7초(`f637ba8`), 주소로 바로 연 판의 idle 한두 프레임 「첫 기록」). 결정론·계정별 사본·동기화 순서·로그인 문·구독 해제는 문제없음. 보안·서버: 고친 뒤 배포 — **Critical: 결승 뒤에 덧붙인 조작 기록이 검증을 통과해 그대로 저장**(585K자 · DB 한 줄 79~169KB → Neon 무료 저장·송신 소진, 재현됨) → 결승 틱과 기록 `ticks`가 다르면 거절 + 바로 앞과 같은 값 변화 거절 + 상한 재검토 · **Important: `GET /api/records` 횟수 제한 없음**(Neon 무료 송신 5GB/월 — 다 찬 계정 880KB면 약 5,700번) → 선수·주소 한도 · Minor: 계정 바뀜 경합(`x-aog-account` 머리글 → 다르면 409) · 보안 머리글(`nosniff`·`X-Frame-Options`) · IPv6 /64 묶음(그대로 — 방화벽). 인증·쿠키(둘 다 `Path=/api; HttpOnly; SameSite=Strict`, 배포 Secure)·Origin(새 경로 포함)·SQL 매개변수·오류 응답·로그·계정 지우기 연쇄·XSS·1-b 반영 6건은 그대로 문제없음. 미룬 것(사용자에게 묻는다): 「내 기록」 응답에서 조작 기록은 칸 최고(최대 6줄)만 싣기(정상 다 찬 계정 880KB → 약 100KB, 송신 8배 절약 — 차별 줄의 같은 판 비교를 랩으로 바꾸는 프로토콜 변경). **배포 승인 때 알릴 것 추가**: Neon 무료 한도(검토자가 문서로 확인: 저장 1GB·compute 100 CU-시간/월·송신 5GB/월 — 넘으면 다음 달까지 온라인 기능 정지), Vercel 방화벽 속도 제한 규칙 권장(`/api/` 주소당 1분 120~200회).
> - **5.4 반영(2026-12-19)**: 브라우저 `3ae08f2`·`f637ba8`·`8776e6b`·`2a65fbb`(재검토 승인 — `reset()`이 칸 최고를 다시 읽음, idle + 안 받은 사본은 받는 중, 품질 바꿔 다시 연 기록 도전 바로 출발도 밝아질 때 받기) · 보안 `08e3d84`..`7f31853`(재검토: 배포 가능 — `overrun`·`repeat` 거절, `MAX_CHANGES` 6,000·`MAX_BODY` 240,000, `GET /api/records` 한도 선수 60·주소 600/시간, `x-aog-account` → 409, `nosniff`·`X-Frame-Options`·`frame-ancestors`). **남은 우회(재검토가 재현)**: 결승 전 구간에서 부스트를 한 틱마다 켜고 끄면 주행에 영향 없이 변화 약 6,000개·231K자 기록이 통과(고정본이 저장소에 있어 누구나) → 송신·저장 소진 속도는 줄었지만 남음. **사용자 결정(2026-12-19): 배포 전에 「내 기록」 송신을 줄인다** → 진행 중: `MAX_CHANGES` 3,000(실측 최대 608의 약 5배) · IPv6 주소 한도 /56 묶음 · `GET /api/records`는 랩만(약 11KB), 반투명한 차 조작 기록은 `?track=&surface=`로 그 칸 하나를 필요할 때만(PC마다 한 번, 같은 함수 파일). 배포 때 사용자 설정: Neon 사용량 알림 켜기 · Vercel 방화벽 `/api/` 속도 제한 규칙.
> - **「내 기록」 송신 줄이기 끝**(사용자 결정 2026-12-19, `60d1aea`·`7b7cc81`·`2c828f9`·`a7b7b9c`·`41c0c3a`, 검토 둘 승인 — 사본 규칙 「병합 가능」·보안 3차 「배포 가능」). `MAX_CHANGES` 3,000·`MAX_BODY` 125,000(한 줄 최대 121,352자) · IPv6 주소 한도 /56 · `GET /api/records`는 늘 랩만(다 찬 계정 880,835B → **11,031B**, 중앙값 1.3ms) · 새 `GET /api/records?track=&surface=`(같은 함수 파일 — 함수 8개 그대로) → 내 지금 물리 칸 최고 하나의 조작 기록(8~16KB, PC마다 칸당 한 번), 한도 `myInputsIp` 600 → `myInputs` 60/시간, `x-aog-account` 다르면 409 · 사본 규칙: 서버 줄은 `{inputs:'', upload:'done'}`, 이 PC 판은 서버 랩보다 엄격히 빠를 때만 올림, 칸 최고가 서버에서 오면 움직임·조작 기록 없음 → 메뉴 쉬는 프레임(지금 트랙 칸, 보이는 날씨의 노면부터)이나 출발 붙잡기에서 코스 최고를 받아(`applyCourseBest`) 되살림, 같은 랩이면 움직임 > 조작 기록만 > 서버 줄, 저장 꼴 VERSION 2 그대로(옛 v2 사본도 잃는 것·잘못 올림 없음 — 재현 확인) · `ChallengeSession.firstRun` — 칸 최고가 있었으면 반투명한 차 없이 출발해도 「첫 기록」 메모 없음. 남은 위험(보안 재계산): 가장 싼 남용 길(결승 전 부스트 뒤집기로 부풀린 기록 + 코스 최고 GET 반복)이 주소 하나에서 Neon 송신 5GB까지 약 2.6일, 저장 1GB까지 약 3.5~7일(원문 상한이면 약 28시간) — 정상 이용은 월 1GB 안쪽. 받아들인 것: 「내 기록」 GET의 모르는 쿼리 키는 무시(순위표와 같은 규칙, 옛 `?inputs=0`도 동작) · 받기 실패한 칸은 그 페이지 동안 건너뜀(끊김·한도·409·서버에 없음 — 새로 고치면 다시) · 배포 이행 중 옛 탭이 자기 기록을 한 번 더 올릴 수 있음(개발 버전 사이에서만 — 지금 배포본엔 계정 사본이 없다, 서버는 같은 기록이면 순위 그대로). 반영 `af8ee03`: 「이 사본으로는 받을 수 없음」은 건너뛰기 열쇠에 넣지 않고 붙잡기만 푼다(다시 로그인하면 다시 묻는다).
> - **5.5 끝(전체 검증, `c929fa5`)**: typecheck 통과 · unit 3514 · browser 935 · slow 142 · engines 15 · E2E 77/77(4.1분) · build 통과. 첫 실행(`0ffafe7`)에서 E2E `challenge.spec.ts:163`이 전체 실행 때만 깨짐 → 원인(재현 — 플레이어 차 GLB를 늦춰 매번): 「내 기록」 첫 받기는 첫 화면 공개 때 시작하는데 그 전에 연 기록 화면이 받지 않은 빈 사본 + idle을 「받기 상태 없음」으로 봐 「기록 없음」 기록지를 그렸다가 받는 중 → 채움으로 두 번 다시 그려 포커스를 잃음 → `a3ac7b7` `loadState`가 받지 않은 사본이면 idle도 받는 중(메인·레이스 설정·기록 도전 설정도 처음부터 빈 막대) · 같은 계열 숨은 결함 `c929fa5` `Menu.open`이 새 화면을 그리기 전에 `focus.clear()`(앞 화면 포커스로 첫 안내 줄을 정하던 것). 재검토 승인 뒤 스위트를 처음부터 다시 돌려 위 숫자. 받아들인 것: 첫 화면 공개 전에 기록 화면을 열면 공개될 때까지(최대 20초) 빈 막대 — 받기를 앞당기지 않음(첫 화면 우선) · 창이 포커스를 잃은 채 조용히 다시 그리면 안내 줄이 잠시 「포커스 없음」 꼴(창으로 돌아오면 고쳐짐, Enter 동작은 맞음). **함수 묶기는 6.5에서 메인 체크아웃 `npm run build:vercel`로**(워크트리 `.vercel/output`이 낡음). **Neon 무료 한도(공식 문서 2026-12-18)**: 프로젝트당 저장 1GB · compute 100 CU-시간/월(0.25 CU로 월 400시간 — 5분 쉬면 잠듦, 끌 수 없음) · 송신 5GB/월, 넘으면 compute 정지(HTTP 402)·쓰기 실패가 다음 달까지, 데이터는 남음, **무료엔 사용량 알림 없음**. 가장 싼 유료 Launch: 쓴 만큼(compute $0.106/CU-시간 · 저장 $0.35/GB-월 · 송신 500GB 포함).

**Goal:** 로그인한 선수의 기록(기록 도전 차별 최고·반투명한 차, 레이스 트랙별 최고 랩·통산)을 서버에 두고 어느 PC에서 로그인해도 같은 기록이 보이게 한다. 로그인 전에는 레이스만 하고 기록은 남지 않는다.

**Architecture:** 서버는 기존 `records` 표에서 「내 기록」을 내고(`GET /api/records`), 레이스 판 결과를 새 `race_results` 표에 쌓는다(`POST /api/race`, 같은 판 번호는 무시). 브라우저는 계정마다 사본(`apex-overdrive:acct:<id>:ghosts`·`:race`)을 두고 로그인·시작 때 서버 답과 합치며, 서버 기록 도전 줄의 조작 기록은 필요할 때만 잘게 나눠 다시 달려 반투명한 차 움직임을 만든다. 화면은 시안 → UI/UX 검토 → 사용자 확인 → 연결 순서.

**Tech Stack:** TypeScript · Vite · vitest(unit/browser/slow) · Playwright · PGlite(개발·시험) / Neon(배포) · Vercel 함수.

설계: [`2026-12-14-account-records-design.md`](2026-12-14-account-records-design.md)(2절 결정 · 9절 품질·속도). 1-b 설계·계획(`2026-12-12-online-leaderboard*.md`)의 규칙(「먼저 적고 센다」 한도, `whoAmI`·`finish` 쿠키, `Outcome`, 공용 규칙은 `src/online`·`src/sim`에)을 그대로 따른다.

---

## 모든 작업의 완료 조건(설계 9절 — 작업마다 검토자가 확인한다)

1. **TDD**: 시험 먼저(실패 확인) → 최소 구현 → 통과 → **리팩터**(@refactoring: 중복·이름·함수 길이·응집도). 픽셀은 스크린샷으로 직접 본다.
2. **지울 것은 그 작업에서 지운다**: 새 길로 바꾼 옛 길(손님 기록·기기 단위 올림 상태·랜딩 저장 읽기 등)과 그 시험·주석을 남기지 않는다. 남는 export는 `rg`로 쓰임을 확인한다.
3. **한 곳에 모으기**: 계정별 저장 키는 `src/save/accountKeys.ts`만, 「내 기록」·레이스 판 응답·요청 꼴은 `src/online/types.ts`만(브라우저·서버·랜딩 공용), 서버 경로는 `server/http/handlers.ts`의 `METHODS`·`ROUTES`·`whoAmI` 꼴 그대로.
4. **속도**: 첫 화면을 늦추지 않는다(「내 기록」 받기는 첫 화면 공개 뒤 백그라운드) · 서버 「내 기록」은 데이터 질의 두 번(+ 기존 세션 확인) · 주행 중(카운트다운·경주) 저장소 쓰기 없음 · 되살리기는 한 조각 4ms 안쪽. 작업에 적힌 숫자 조건이 있으면 잰 값을 커밋 본문이나 계획 메모에 남긴다.
5. **검토**: 구현 서브에이전트와 다른 검토 서브에이전트가 코드를 직접 읽고 시험을 돌려 정확성 + 중복·죽은 코드·불필요한 추상화·속도를 본다. 지적은 따져서 반영하고 버린 것은 이 문서 「현재 상태」에 이유를 남긴다.
6. **커밋**: 한국어 `type: 요약`(명사형·35자 이내), `git add`는 파일 하나씩, 본문 끝에 세션 줄. 푸시하지 않는다.
7. 명령: 단위 `npx vitest run --project unit <파일>` · 브라우저 `npx vitest run --project browser <파일>` · 타입 `npm run typecheck`. 개발 서버는 `npx vite --config vite.agent.config.ts --port 51xx --strictPort`(5173·4173 금지).

## 정한 것(설계에 없던 세부 — 계획에서 정함)

| 항목 | 정한 값 | 까닭 |
|---|---|---|
| 계정 번호 | `AccountAnswer`에 `id`(players.id, 정수)를 더한다. 사본 키는 `apex-overdrive:acct:<id>:ghosts`·`:race` | 닉네임은 계정을 지우면 다른 사람이 다시 쓸 수 있다 — 같은 PC에서 남의 사본이 보이면 안 된다 |
| 「내 기록」 한 번에 | `GET /api/records` 답에 `nickname`·`id`를 같이 싣는다(`MyRecordsAnswer`) | 랜딩이 요청 하나로 끝난다(`/api/me` 따로 안 부름) |
| 랜딩 요청 조건 | 게임이 남긴 로그인 기억(`apex-overdrive:account`)이 있을 때만 묻는다 | 처음 온 손님마다 함수 호출·DB를 쓰지 않는다(첫 화면 속도·무료 한도) |
| 되살린 반투명한 차의 색 | 차의 기본 색(`STOCK_PAINT`) — 서버 `records`에 색이 없다 | 색 열을 더하면 올리기 꼴·검증이 바뀐다(YAGNI) |
| 레이스 판 결과 | `{ id(UUID), trackId, carId, timeOfDay, weather, bestLapMs(null = 완주 못 함), won, distanceKm }`, 시각은 서버 `now()` | 브라우저 시각은 믿지 않고 쓰지도 않는다 |
| 레이스 한도 | 선수당 한 시간 100번(`race`) · 접속 주소당 300번(`raceIp`) — 기록 올리기와 같은 크기 | 한 판은 1분 넘게 걸린다. 못 올린 판은 사본 대기열에 최대 50개 |
| 가입 브라우저 쿠키 | `aog_device`(무작위 16바이트 base64url, `Path=/api; HttpOnly; SameSite=Strict`, 1년, 배포는 Secure) — 가입 요청에 없으면 답에 붙인다. 한도 `signupDevice` 5 → `signupIp` 30 순(앞에서 막히면 뒤는 세지 않는다) | 설계 3절. 쿠키 없는 요청은 새로 지은 값으로도 센다(첫 가입 포함 브라우저당 5번 — 검토 반영 `31cda96`) |
| 자동 주행 기록 도전(시험) | 로그인 전이면 메모리 저장소(저장·올리기 없음)로 달린다 | E2E·`keepinputs` 시험이 로그인 없이 돈다. 사람은 로그인 화면을 거친다 |
| 저장소 쓰기 미루기 | 사본 쓰기는 `DeferredWriter`가 모았다가 주행 중이 아닐 때·페이지를 떠날 때 한 번에 | 설계 9-2 「주행 중 저장소 쓰기 미루기」 |

## 측정해 둔 기준(2026-12-14)

- 한 판 다시 달리기(Node, 움직임 기록 포함, 911 GT3 RS 마름): 해안 8,761틱 — 첫 회 99ms, 데운 뒤 12~17ms · 도심 12,330틱 — 첫 회 30ms, 데운 뒤 17~18ms. **틱당 약 1.4µs** → 한 조각 2,000틱이면 데운 뒤 3ms 안팎(첫 회는 JIT로 더 걸리므로 조각을 시간으로 끊는다).
- 빌드 크기(`vite build`, `3d8c664` 기준): 게임 JS `game-*.js` 1,725,417B(gzip 570.9kB) · 랜딩 JS `site-*.js` 167,523B(gzip 62.6kB). 이번 작업 뒤 게임 JS가 gzip으로 **+15kB 넘게** 늘면 원인을 적는다, 랜딩 JS는 **+3kB 안쪽**.
- 실제 키 입력 판은 서버를 통과한다(설계 7절 메모 — 해안·도심 모두 서버 랩 = 브라우저 랩, 비트까지).

---

## 1부 — 서버

### Task 1.1: 공용 꼴과 레이스 판 결과 검사

**Files:** Modify `src/online/types.ts` · Create `src/online/raceResult.ts`, `src/online/raceResult.test.ts`

- `types.ts`에 더한다(브라우저·서버·랜딩 공용, 주석은 한국어로 짧게):

```ts
/** 가입·로그인·나: 계정 번호(사본 키)와 닉네임. */
export interface AccountAnswer { id: number; nickname: string; }

/** 내 기록 도전 한 줄(코스 × 차). 지금 물리 버전 줄만 inputs가 있다(옛 버전 줄은 랩만 — 「업데이트 전 기록」). */
export interface MyChallengeRow {
  sim: number; trackId: string; surface: Surface; carId: string; assists: AssistLevel;
  lapMs: number; date: string; // submitted_at ISO
  inputs?: string;
}
/** 레이스 트랙 하나의 내 기록: 최고 랩 판(완주한 판이 없으면 없음 — 기록 화면의 차·시간대·날씨·날짜 칸)과 판 수·우승·거리. */
export interface RaceTrackRow {
  trackId: string;
  best?: { lapMs: number; carId: string; timeOfDay: TimeOfDay; weather: Weather; date: string };
  races: number; wins: number; distanceKm: number;
}
/** GET /api/records: 내 계정·기록 도전 줄 전부·레이스 트랙별 줄. 통산은 트랙 줄을 더해 브라우저가 낸다. */
export interface MyRecordsAnswer { id: number; nickname: string; challenge: MyChallengeRow[]; race: RaceTrackRow[]; }
/** POST /api/race 몸통(판 하나). id = 브라우저가 지은 UUID — 같은 id는 서버가 한 번만 센다. */
export interface RaceResult { id: string; trackId: string; carId: string; timeOfDay: TimeOfDay; weather: Weather; bestLapMs: number | null; won: boolean; distanceKm: number; }
```

- `raceResult.ts`: `export function checkRaceResult(body: unknown): RaceResult | undefined` — 모양·범위가 맞으면 필요한 칸만 새 객체로, 아니면 undefined. 규칙: id는 소문자 UUID(`/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/`), trackId ∈ `TRACKS`, carId ∈ `CARS`, timeOfDay ∈ `TIMES_OF_DAY`, weather ∈ `WEATHERS`, bestLapMs는 null 또는 유한수 `0 < x ≤ MAX_RACE_LAP_MS`(10분), won은 boolean, distanceKm는 유한수 `0 ≤ x ≤ MAX_RACE_KM`(500). 상수는 이 파일에서 export(서버 스키마 CHECK와 같은 값 — Task 1.2가 시험으로 묶는다).
- 시험: 정상 · 칸마다 틀린 값(대문자 UUID·모르는 트랙·NaN·음수·10분 초과·won 문자열·여분 칸은 버림) · 배열·null.
- `AccountAnswer`에 `id`가 생긴다: 이 작업에서 서버 가입·로그인·나의 답을 `{ id: playerId, nickname }`로 고친다(`accounts.ts`의 `signup`·`login` 결과에 `playerId`를 싣는다 + handlers 시험). 브라우저 `account.ts`가 `id`를 기억하는 것은 Task 2.1.
- 커밋 `feat(온라인): 내 기록·레이스 판 꼴 추가`.

### Task 1.2: `race_results` 표

**Files:** Modify `server/db/schema.ts`, `server/db/schema.test.ts`, `server/db/applySchema.test.ts`(표 목록), 시험 4곳의 `TRUNCATE` 줄(`server/accounts.test.ts`·`records.test.ts`·`http/handlers.test.ts`·`devApi.test.ts`)

```sql
CREATE TABLE IF NOT EXISTS race_results (
  id UUID PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL, car_id TEXT NOT NULL,
  time_of_day TEXT NOT NULL CHECK (time_of_day IN ('day','sunset','night')),
  weather TEXT NOT NULL CHECK (weather IN ('clear','rain','fog','snow')),
  best_lap_ms DOUBLE PRECISION CHECK (best_lap_ms IS NULL OR (best_lap_ms > 0 AND best_lap_ms <= 600000)),
  won BOOLEAN NOT NULL,
  distance_km DOUBLE PRECISION NOT NULL CHECK (distance_km >= 0 AND distance_km <= 500),
  finished_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS race_results_player ON race_results(player_id, track_id);
```

- 세미콜론은 따옴표 밖에만(`schemaStatements` 규칙). 시험: 넣고 읽기 · CHECK 위반(값 범위) · 선수 지우면 줄도 지워짐 · CHECK 상수가 `raceResult.ts`의 `MAX_RACE_LAP_MS`·`MAX_RACE_KM`·`TIMES_OF_DAY`·`WEATHERS`와 같다(스키마 문자열에서 읽어 견준다) · 스키마를 두 번 적용해도 된다.
- 커밋 `feat(db): 레이스 판 결과 표 추가`.

### Task 1.3: 내 기록·레이스 판 저장(서버 함수)

**Files:** Create `server/myRecords.ts`, `server/myRecords.test.ts` · Modify `server/limits.ts`(+ `limits.test.ts`의 `LIMITS` 기대값)

- `getMyRecords(db, playerId): Promise<Omit<MyRecordsAnswer, 'id' | 'nickname'>>` — **질의 두 개를 `Promise.all`로 함께**(N+1 없음):
  1. `SELECT sim_version, track_id, surface, car_id, assists, lap_ms, submitted_at, CASE WHEN sim_version = $2 THEN inputs END AS inputs FROM records WHERE player_id = $1` ($2 = `SIM_VERSION` — 옛 버전 줄은 inputs를 싣지 않는다)
  2. 트랙별 한 줄: `SELECT DISTINCT ON (track_id) track_id, best_lap_ms, car_id, time_of_day, weather, finished_at, COUNT(*) OVER w::int AS races, (COUNT(*) FILTER (WHERE won) OVER w)::int AS wins, SUM(distance_km) OVER w AS distance_km FROM race_results WHERE player_id = $1 WINDOW w AS (PARTITION BY track_id) ORDER BY track_id, best_lap_ms ASC NULLS LAST, finished_at` — 완주 판이 없으면 `best` 없음.
- `addRaceResult(db, playerId, body: unknown, ip): Promise<Outcome<null>>` — 한도 `raceIp` → `race`(앞에서 막히면 뒤는 세지 않는다, `submitRecord` 순서와 같게) → `checkRaceResult` 실패면 `{ ok:false, error:'body' }` → `INSERT … ON CONFLICT (id) DO NOTHING`(같은 판 다시 보내도 한 번).
- `LIMITS`에 `race: { max: 100, windowSec: 3600 }`·`raceIp: { max: 300, windowSec: 3600 }`.
- 시험(PGlite): 빈 계정 → 빈 배열 · 지금 버전 줄만 inputs · 다른 선수 줄 안 섞임 · 트랙별 최고·판 수·우승·거리 합 · 완주 못 한 판만 있으면 최고 없음 · 같은 id 두 번 → 한 줄 · 다른 선수가 같은 id → 무시(첫 줄 그대로) · 한도 순서 · 잘못된 몸통 · **질의 수**(가짜 `Db`로 `query` 호출을 세어 `getMyRecords`가 정확히 2번).
- 커밋 `feat(서버): 내 기록과 레이스 판 저장 추가`.

### Task 1.4: HTTP 경로(`GET /api/records` · `POST /api/race`)와 함수 파일

**Files:** Modify `server/http/handlers.ts`, `server/http/handlers.test.ts`, `server/devApi.ts`(`ROUTES`), `server/http/vercelEntries.test.ts`(목록), `src/online/api.ts`(+ 시험) · Create `api/race.ts`

- `Route`에 `'race'`, `METHODS.records = ['GET','POST']`, `METHODS.race = ['POST']`.
- `GET records`: `whoAmI` → 없으면 401 `auth` → `json(200, { id, nickname, ...await getMyRecords(db, id) })`를 `who.finish`로. `POST race`: 401 → `readJson` → `addRaceResult` → 200 `OkAnswer` / 400 `body` / 429(+Retry-After).
- `api/race.ts`는 다른 함수 파일과 같은 세 줄. 함수 8개 — Hobby 상한은 6.5 배포 때 문서로 확인(넘으면 처리기 하나로 묶는 안을 그때 사용자에게).
- 브라우저 `Api`에 `myRecords(): Promise<ApiResult<MyRecordsAnswer>>`·`race(r: RaceResult): Promise<ApiResult<null>>`.
- 시험: 401 · 내 줄만 · 레이스 판 올리기 → 다음 `GET`에 반영 · 같은 id 두 번 200 · 400 body · 429 · 다른 출처 POST 403 · 답 크기: 72줄(트랙 2 × 노면 3 × 차 12, 조작 기록은 고정본 크기)일 때 바이트 수를 재서 커밋 본문에 적는다.
- 커밋 `feat(서버): 내 기록·레이스 판 경로 추가`.

### Task 1.5: 가입 한도 두 겹(브라우저 쿠키 5 · 주소 30)

**Files:** Modify `server/limits.ts`(`signup` → `signupIp` 30, `signupDevice` 5, `deviceSubject`), `server/accounts.ts`(`signup`이 `device: string`을 받음 — 처리기가 늘 넘긴다), `server/auth/token.ts`(`DEVICE_COOKIE`·`readDevice`·`deviceCookie(value, secure)`), `server/http/handlers.ts`(가입 처리기), 각 시험

- 가입: 쿠키가 있으면 `signupDevice`(subject = `salted(salt, 'device:' + 값)`) → `signupIp` 순. 쿠키가 없으면 새 값을 지어 답(성공·실패 모두)에 `Set-Cookie`로 붙이고 그 값으로도 센다(처음엔 주소만 셌다 → `31cda96`에서 고침). 값 모양이 틀린 쿠키(길이·글자)는 없는 것으로 친다.
- 시험: 같은 쿠키 6번째 429 · 쿠키 없이 주소 31번째 429 · 다른 쿠키 같은 주소 → 30까지 · 쿠키 붙이기(속성 `Path=/api; HttpOnly; SameSite=Strict`, `secureCookies`면 Secure) · 기존 「가입 외 한도 0줄」 시험(`kind <> 'signup'`)을 새 이름으로.
- 커밋 `feat(서버): 가입 한도 브라우저·주소 두 겹`.

## 2부 — 브라우저 저장(계정별 사본)

지금 구조(2026-12-14 탐색): `SaveStore`(`src/save/store.ts`, `VERSION = 3`)가 `records`(트랙별 `LapRecord`)·`stats`를 갖고 `App.ts`의 `game.onRaceFinished`만 `recordLap`·`recordRace`로 쓴다. 읽는 곳은 `ui/menu/model.ts`의 `nextRace`(메인 카드)·`recordRows`·`careerCells`(쓰이지 않음 — 지운다), `screens/recordsModel.ts`(`recordEntries`·`careerStats`), `setupModel.ts`의 `bestLap`, `records.ts`. 기록 도전은 `GhostStore`(`apex-overdrive:ghosts`) 하나를 `App`·`Game.ghosts`·`Uploader`·`MenuHandlers.ghosts`가 만들 때 받아 쥔다. 계정 상태는 닉네임만 안다. 온라인 모듈은 정적 import라 손님도 받는다(설계 9-2의 「이미 그렇다」는 틀림 — 손님은 네트워크만 안 쓴다. 로그인이 필수가 되므로 나누지 않고 빌드 크기 조건으로 본다).

### Task 2.1: 계정 번호와 계정별 저장 키

**Files:** Create `src/save/accountKeys.ts`(+ 시험) · Modify `src/online/account.ts`(+ 시험)

- `accountKeys.ts`: `export const accountKey = (id: number, part: 'ghosts' | 'race'): string => \`apex-overdrive:acct:${id}:${part}\`` 하나와 `isAccountKey(key)`(다른 탭 `storage` 이벤트 거르기용). 키를 짓는 곳은 여기뿐(다른 파일에서 문자열 `acct:` 금지 — 시험이 `src`를 훑어 지킨다).
- `AccountState`: 기억 꼴 `{"nickname":"…","id":N}`. `id` getter, `set(answer: AccountAnswer)`. `id`가 없는 옛 기억(개발 계정뿐 — 배포 전)은 로그인 전으로 읽는다. `subscribe`는 `(account: AccountAnswer | undefined, from)`로. 쓰는 곳(`App.ts`·`account.ts` 화면·`settings.ts`·`leaderboard.ts`·`results.ts`)을 같이 고친다.
- 시험: 키 모양 · 옛 기억 → 로그인 전 · 다른 탭 로그인이 id까지 따라감 · `refresh`가 id를 채움.
- 커밋 `feat(온라인): 계정 번호와 계정별 저장 키`.

### Task 2.2: 주행 중 쓰기 미루기(`DeferredWriter`)

**Files:** Create `src/save/deferredWriter.ts`(+ 시험)

- `new DeferredWriter(holding: () => boolean)`: `write(key, fn)`은 키마다 마지막 일만 남기고, `holding()`이 거짓이면 바로, 참이면 `flush()`(Game이 주행이 끝나는 순간 · `pagehide`·`visibilitychange` hidden — 구현에서 `release`·`flushAll`을 하나로) 때 한 번에 한다. 한 번에 한 키당 한 번 `setItem`.
- 시험(가짜 저장소·가짜 시계): 주행 중 쓰기 0번 → 끝나면 키마다 1번 · 같은 키 여러 번 → 마지막 하나 · 떠날 때 모두.
- 2.3·2.4의 사본 저장소가 이것으로 쓴다(`markUpload`도 — 1-b 보류 「주행 중 멈춤」을 없앤다). 커밋 `feat(저장): 주행 중 저장소 쓰기 미루기`.

### Task 2.3: 레이스 사본 `RaceStore`

**Files:** Create `src/save/raceStore.ts`(+ 시험)

- 꼴 `{ version: 1, server: { rows: RaceTrackRow[]; at: string } | null, local: { result: RaceResult; date: string; sent: boolean }[] }` — 서버 답(마지막으로 받은 것) + 이 PC에서 낸 판(보냈는지). **보이는 값 = 서버 줄 ⊕ 이 PC의 판 전부**(합계 표를 따로 두지 않는다 — 설계 3절과 같은 생각). `local`은 최대 50(넘으면 이미 보낸 것부터 버린다).
- API: `add(result)`(결승 직후) · `best(trackId)` · `tracks()` · `stats(): { races, wins, distanceKm }` · `unsent()` · `markSent(id)` · `applyServer(rows, sentBefore: ReadonlySet<string>)`(받기 시작할 때 이미 보낸 판만 지운다 — 보내는 중이던 판이 두 번 세지지 않게) · `listen(target)`(다른 탭: `local`은 id로 합치고 `sent`는 둘 중 참, `server`는 `at`이 늦은 쪽).
- 쓰기는 `DeferredWriter`. 저장소를 못 쓰면 메모리에만(`persistent`).
- 시험: 판 더하기 → 최고·통산 · 서버 답 + 남은 판 · 보내는 중 경합 · 다른 탭 합치기 대칭 · 50 상한 · 깨진 원문 → 빈 꼴.
- 커밋 `feat(저장): 레이스 기록 사본 추가`.

### Task 2.4: 기록 도전 사본 — 계정별 키 · 서버 줄 합치기 · 「되살릴 기록」

**Files:** Modify `src/save/ghostStore.ts`(+ 시험), `src/online/uploader.ts`(+ 시험)

- 키는 `accountKey(id, 'ghosts')`(손님 키 `apex-overdrive:ghosts` 상수·읽기를 지운다 — 손님 기록 도전이 없어진다). 쓰기는 `DeferredWriter`.
- **되살릴 기록**: 칸의 `best`가 `motion === ''`·`marks === ''`이고 `inputs`가 있으며 `sim === SIM_VERSION`이면 「아직 움직임을 만들지 않은 기록」으로 받는다(`isEntry`·`playable`·`readSlot`이 이것만 예외로 허용). `needsRebuild(entry)` export. `playbackOf`는 그대로 던진다(쓰는 쪽이 되살린 뒤에만 부른다). `mergeSlots`: 같은 시각이면 움직임 있는 쪽이 이긴다.
- `fromServer(rows: MyChallengeRow[]): Record<slotKey, ChallengeSlot>`(순수): 지금 버전 줄 → `cars[carId]`(`upload: 'done'`) + 칸 `best` = 가장 빠른 지금 버전 줄의 되살릴 기록(`paint: STOCK_PAINT`, `timeOfDay: 'day'`, `weather`는 노면의 날씨 `clear·rain·snow`, `date` = 서버 시각). 옛 버전 줄 → `cars`의 `olderMs`(지금 버전 줄이 없으면 그 버전의 `CarBest`, `inputs: ''`). `GhostStore.applyServer(rows)` = `mergeSlots(사본, fromServer(rows))` + 서버에 있는 같은 판은 `upload: 'done'`.
- `restoreBest(trackId, surface, motion, marks)`: 되살린 움직임을 채운다(시각·조작이 같은 그 기록일 때만).
- **기기 단위 올림 규칙을 지운다**: 주석(L74-78)·`uploader.test.ts`의 「올림 상태는 기기 단위」 시험 → 「사본마다」 시험으로. `Uploader`는 저장소를 함수로 받는다(`store: () => UploadStore | undefined` — 계정이 바뀌면 그 계정 사본). 로그인 전 `login` 상태와 그 시험을 지운다(기록 도전에 손님이 없다 — 달리는 도중 로그아웃했으면 `failed`, 그 계정으로 다시 로그인하면 올린다).
- 시험: 서버 줄 → 칸(지금·옛 버전, 여러 차) · 사본 + 서버 합치기(사본에만 있는 판은 pending으로 남음) · 되살릴 기록 저장·읽기 왕복 · 같은 시각 움직임 우선 · `restoreBest` 경합(그 사이 더 빠른 판).
- 커밋 `feat(저장): 기록 도전 사본 계정별·서버 합치기`.

### Task 2.5: 나눠 다시 달리기(`LogPlayer`)와 반투명한 차 되살리기

**Files:** Modify `src/sim/race/soloReplay.ts`(+ 시험) · Create `src/app/ghostRebuild.ts`(+ `.test.ts`, `.browser.test.ts`)

- `soloReplay.ts`: `class LogPlayer { constructor(run, log); step(maxTicks): boolean /* 끝났나 */ }` — 조작 적용·복귀 규칙은 지금 `replayLog` 본문 그대로 옮기고, `replayLog`는 `LogPlayer`로 한 번에 돌린다(중복 없이). `src/sim`이라 `DMath` 규칙·`detGuard` 그대로.
- `ghostRebuild.ts`: `class GhostRebuild { constructor(entry: GhostEntry, track: Track); advance(budgetMs: number, now = performance.now): boolean; result(): { motion: string; marks: string } | 'mismatch' }` — `soloStart`·`startSoloRun` → `LogPlayer`를 시간 예산만큼(틱 256개마다 시계를 본다) → 틱마다 `MOTION_EVERY`마다 `frameOf`(기록기와 같은 규칙 — `GhostRecorder`의 움직임 남기기를 작은 함수로 꺼내 둘이 같이 쓴다). 끝난 랩이 기록 랩과 다르면 `'mismatch'`(되살리지 않고 `console.warn` — 결정론 신호).
- 시험(단위): 고정본(`lapFixture.json`)을 되살린 움직임·표지가 실제로 기록한 판(`GhostRecorder`로 같은 조작을 달린 것)과 바이트까지 같다 · 예산 0.1ms로 여러 번 나눠도 같은 결과 · 랩이 다르면 mismatch.
- 시험(브라우저, 크로미움): 고정본 되살리기를 4ms 예산으로 돌려 **한 번의 `advance`가 8ms를 넘지 않는다**(첫 회 JIT 포함) · 전체 걸린 시간을 재서 커밋 본문에 적는다.
- 커밋 `feat(기록 도전): 반투명한 차 나눠 되살리기`.

### Task 2.6: 계정 기록 묶음과 동기화

**Files:** Create `src/app/accountRecords.ts`(+ 시험), `src/online/recordSync.ts`(+ 시험)

- `AccountRecords`: 지금 계정의 `{ id, ghosts: GhostStore, race: RaceStore }`(로그인 전 `undefined`). 계정이 바뀌면(로그인·로그아웃·다른 탭) 사본을 바꿔 끼우고 `onChange`로 알린다. 자동 주행 시험용 `memory()`(저장 안 함). 로그아웃해도 사본은 지우지 않는다(계정 지우기만 그 계정 사본 두 키를 지운다).
- `RecordSync`(`api`·`account`·`records`): `sync(reason)` — 로그인 상태면 ① 못 보낸 레이스 판 보내기(`api.race`, 하나씩, 성공·같은 판이면 `markSent`, `limited`·`offline`이면 멈춤) ② `race.beginFetch()`(요청 시작 표) → `api.myRecords()` → `ghosts.applyServer`·`race.applyServer(rows, 표)`(false면 꼴이 틀린 답 = failed). 영구 실패(`isPermanent`) 판은 `race.discard` ③ 기록 도전 올리기(`uploader.flush()`). 상태 `'idle' | 'loading' | 'ready' | 'failed'` + `subscribe`. 같은 때 두 번 부르면 하나로. 실패하면 사본 그대로, 다음 계기(로그인·시작·결승)에 다시. 응답의 `id`가 지금 계정과 다르면 버린다(그사이 계정이 바뀜).
- `raceFinished(summary)`: 로그인했으면 `RaceResult`(id = `crypto.randomUUID()`, won = 1위, km = m/1000) → `race.add` → 보내기. 로그인 전이면 아무것도 하지 않는다.
- 시험(가짜 API·저장소): 순서 ①②③ · 실패 → 사본 유지·상태 failed · 계정 바뀜 경합 · 두 번 부름 · 레이스 판 보내기 멈춤 조건.
- 커밋 `feat(온라인): 계정 기록 묶음과 동기화`.

### Task 2.7: 게임에 붙이기 — 손님 기록 길 지우기

**Files:** Modify `src/app/App.ts`, `src/app/Game.ts`, `src/save/store.ts`(+ 시험), `src/ui/menu/types.ts`, `src/ui/menu/model.ts`, `screens/{recordsModel,setupModel,records,main}.ts`(+ 시험)

- `SaveStore`: `records`·`stats`·`recordLap`·`recordRace`·`RECORDS_SINCE`·`LapRecord` 삭제, `VERSION = 4`(옛 저장은 settings·last·seen만 읽는다). `model.ts`의 `recordRows`·`careerCells`(쓰이지 않음) 삭제.
- 읽는 곳은 `AccountRecords`에서: 메인 카드 최고 랩·레이스 설정 최고 랩·기록 화면은 지금 계정 `race`·`ghosts`(손님이면 없음 — 기록 화면은 로그인 문 뒤라 손님이 오지 않는다). `MenuHandlers.ghosts`·`Game.ghosts`는 함수(`records.current?.ghosts`)로.
- `App`: `game.onRaceFinished` → `sync.raceFinished`. 「내 기록」 받기는 **첫 화면 공개가 시작된 뒤**(`onRevealBegin` — 메뉴 없이 바로 시작하면 첫 프레임 뒤 `setTimeout`) · 로그인 직후 · 다른 탭 로그인. `start()`의 `syncOnline`은 `sync`로 바꾼다(중복 길 없이).
- Game: 주행 중(카운트다운·경주)이면 `DeferredWriter.holding` 참, 결과·메뉴로 가면 `flush()`. 시험: 실제 저장소의 `setItem`을 카운트다운·경주 동안 세어 0번(2.2 검토 — 단위 시험만으로는 연결을 증명하지 못한다). 기록 도전 판 묶음(`ChallengeSession`)은 시작할 때의 계정 사본을 쥔다.
- 자동 주행 + 로그인 전 기록 도전 = `AccountRecords.memory()`.
- 시험: App 시험(로그인 전 레이스 → 저장소에 기록 키 없음 · 로그인 레이스 → 계정 사본) · 기록 화면 모델이 사본을 읽음 · 옛 저장 v3 → v4(설정 유지, 기록 버림).
- **속도 조건**: 첫 화면 공개 전에 `/api/records` 요청이 없다(App 시험에서 가짜 fetch 호출 시점 확인).
- 커밋 `refactor(저장): 손님 기록 지우고 계정 사본으로`.

### Task 2.8: 되살리기를 필요할 때만

**Files:** Modify `src/app/Game.ts`, `src/app/challengeSession.ts`(+ 시험) · Create `src/app/rebuildQueue.ts`(+ 시험)

- `RebuildQueue`: 지금 계정 사본에서 **지금 트랙의** 되살릴 칸만(다른 트랙 칸은 그 트랙을 불러올 때) 고른다 — 기록 도전 설정에서 고른 노면 먼저. 메뉴가 쉬는 프레임(`Game`의 `!stage.moving && !preview.pending` — 하늘 데우기와 같은 조건)마다 예산 4ms로 `GhostRebuild.advance`, 끝나면 `ghosts.restoreBest`. 한 번에 한 칸.
- 기록 도전 시작 때 그 칸이 아직이면: 판 묶음을 만들기 전에 남은 몫을 프레임마다 예산 8ms로 마저 돌리고(카운트다운을 그동안 붙잡는다 — `introHold`와 같은 길), 끝나면 목표로 삼는다. mismatch면 목표 없이(첫 판처럼).
- 시험: 대기열 고르기(지금 트랙·노면 순) · 메뉴가 바쁘면 쉬기 · 시작 때 붙잡기 → 풀림 · mismatch.
- **속도 조건**: 성능 실험실(5.2)에서 메뉴 되살리기 중 50ms 넘는 긴 작업 0개.
- 커밋 `feat(기록 도전): 반투명한 차는 필요할 때만 되살림`.

## 3부 — 화면(시안 먼저)

### Task 3.1: 시안 — 새 상태 전부

**Files:** Modify `lab/leaderboard.ts`(새 묶음 `SECTIONS`), 랜딩 미리보기(`site/` 미리보기 모드 `data-preview`·`preview:auth` — 실제 랜딩 HTML에 예시 값)

실제 화면 모듈(`records.ts`·HUD `Results`·`accountCard`)을 가짜 `MenuContext`로 그린다(새 그리기 코드를 시안에만 두지 않는다). 상태:
1. **로그인 요구**: 기록 도전 · 기록 · 랭킹에서 연 계정 카드 — 왜 열렸는지 한 줄(예 「기록 도전은 로그인하고 할 수 있어요」), 로그인 탭·가입 탭.
2. **로그인 전 레이스 결과**: 결과표 + 「로그인하면 기록이 남아요」 한 줄(자리: 결과표 아래 또는 안내 줄 — 검토가 고른다), 메인 「다음 레이스」 카드의 손님 꼴(최고 랩 칸 없음).
3. **기록 불러오기**: 기록 화면 — 사본 있음(조용히 채움) · 처음 받는 중(자리 잡힌 빈 판) · 못 받음 + 사본 없음 「기록을 불러오지 못했어요」 + 다시 시도.
4. **설정 「계정」 줄 손님 문구**(「로그인하면 기록 도전에서 낸 기록이 랭킹에 오릅니다」를 새 규칙에 맞게).
5. **랜딩**: 「내 기록」 카드 손님(「로그인하면 여기에 나와요」 + 로그인) · 로그인(닉네임·트랙별 최고 랩) · 받는 중(빈 꼴 — 가짜 숫자 없음) · 머리 로그인 버튼(보임) · 휴대폰.

1920·1280·1024(랜딩은 + 390 휴대폰)에서 찍는다(결과는 세션 임시 폴더). 커밋 `feat(화면): 계정 기록 시안 상태 추가`.

### Task 3.2: UI/UX 검토 → 다듬기 → **사용자 확인**(멈춤 지점)

1. UI/UX 서브에이전트에 스크린샷 + 설계(2·4·5절) + UI 설계 문서(3·8절) + `CLAUDE.md` 랜딩 디자인 규칙: 혼동·뺄 것·문구 윤문(쉬운 한국어, 「타임 트라이얼·고스트」 금지)·키(로그인 뒤 이어 가기). 「랭킹」 문구 통일 커밋(`670c30d`·`1e573a7`)도 같이 본다.
2. 지적을 따져 반영(버린 것은 「현재 상태」에 이유). 다시 찍는다.
3. 사용자에게 `SendUserFile`로 사진 한 장 · 설명 하나씩 차례로 보여 확인받는다. 취향이 갈리는 것만 묻는다. **확인 전에는 3.3 이후를 붙이지 않는다.**

### Task 3.3: 로그인 문 — 기록 도전 · 기록 · 랭킹

**Files:** Modify `src/ui/menu/Menu.ts`, `src/ui/menu/types.ts`, `screens/{account,main,records,setup,common,results}.ts`, `src/ui/online/accountModel.ts`, `src/app/App.ts`, `src/app/launchParams.ts`(+ 각 시험)

- **한 곳에서**: `Menu.open`이 `challenge`·`records`·`leaderboard`를 손님이 열려 하면 계정 화면을 대신 연다(`accountIntent = { kind: 'login', then: <가려던 화면>, reason }`). 메인·기록 화면 줄·`toChallengeSetup`·L 키 모두 이 길을 탄다(화면마다 검사하지 않는다). 로그인에 성공하면 계정 화면을 이력에서 빼고 `then`으로(Esc는 계정 화면을 연 화면으로).
- 주소 `mode=challenge`(자동 주행 아님) + 로그인 전 → 메뉴를 띄우고 계정 화면(`then: 'challenge'`). 자동 주행이면 메모리 사본으로 바로.
- `screen=account`: 메뉴를 건너뛰지 않고 타이틀 대신 메인 위에 계정 화면(로그인 탭, 로그인돼 있으면 메인). `site/params.ts`에 이미 있다 — `launchParams` 주석에서 「쓰이지 않음」을 지운다.
- 결과 화면 L: 로그인 전 L(로그인) 규칙(`resultLKey`의 `'login'`)은 지운다 — 기록 도전 결과는 늘 로그인 상태.
- 시험(브라우저): 손님이 메인 「기록 도전」 → 계정 화면(이유 줄) → 로그인 → 기록 도전 설정 · Esc → 메인 · 「기록」·L도 같은 길 · 로그인 상태면 바로 · `mode=challenge` 손님 · `screen=account`.
- 커밋 `feat(메뉴): 기록 도전·기록·랭킹 로그인 문`.

### Task 3.4: 손님 레이스 결과 · 기록 화면 상태 · 설정 줄

**Files:** Modify `src/ui/hud/Results.ts` 또는 `screens/results.ts`(시안 결정대로), `screens/records.ts`(+ `recordsModel.ts`), `src/ui/online/accountModel.ts`, `screens/main.ts`(+ 시험)

확정 시안 그대로: 손님 결과 한 줄, 기록 화면의 받는 중·못 받음(`RecordSync` 상태 구독, 다시 시도 = `sync('retry')`), 설정 줄 문구, 메인 카드 손님 꼴. `STORAGE_WARNING`은 계정 사본의 `persistent`로. 커밋 `feat(화면): 손님 결과 줄과 기록 불러오기 상태`.

### Task 3.5: 손님 기록 도전·랭킹 화면 길 지우기

**Files:** Modify `src/online/types.ts`(`RankState`의 `login`), `src/ui/online/{rankLineModel,rankLine,leaderboardView}.ts`, `screens/leaderboard.ts`, `src/app/{challengeRank,App}.ts`(`followOtherTabLogin`·`afterLogin`), `src/app/challengeReplay.browser.slow.test.ts`(L71), 각 시험

- `RANK_TEXT.login`「로그인하면 랭킹에 오릅니다」·랭킹 화면 손님 줄「로그인하면 내 순위가 여기에 나옵니다」·손님 L(로그인) 안내·`ChallengeRank.loggedIn`·`followOtherTabLogin`의 결과 판 로그인 전 분기를 지운다. `rg '로그인하면'`으로 남은 것을 확인해 새 규칙 문구만 남긴다.
- 커밋 `refactor(온라인): 손님 기록 도전·랭킹 길 지우기`.

### Task 3.6: 붙인 화면 검토 → **사용자 확인**

실제 게임(개발 서버)에서 3.1 상태를 모두 다시 찍어(가입 → 로그인 문 → 기록 도전 → 결과 랭킹 → 기록 화면 · 손님 레이스 결과 · 다른 PC 흉내(저장소 비우고 로그인) → 기록 화면이 다시 채워지고 반투명한 차가 달림) UI/UX 서브에이전트 검토 → 반영 → 사용자에게 한 장씩 확인. 커밋은 고친 것마다.

## 4부 — 랜딩

### Task 4.1: 랜딩 「내 기록」을 서버에서

**Files:** Modify `site/auth.ts`(+ 시험), `site/main.ts`, `site/index.html`(인라인 스크립트·카드·FAQ·JSON-LD·로그인 버튼), `site/site.css`(로그인 버튼 숨김 규칙 L551-555), `site/features.ts`, `site/news.ts`(날짜는 배포일에 고친다 — 6.5) · Delete `site/returning.ts`의 기록 읽기(`readReturning`의 기록 부분·`readBestLap`·`RECORDS_SINCE`·`GHOSTS_SINCE`)와 그 시험 · Modify `e2e/site.spec.ts`

- `site/auth.ts` `getSession()`: 게임의 로그인 기억(`apex-overdrive:account`)이 있을 때만 `fetch('/api/records')` 한 번(401이면 손님 — 기억은 게임이 지운다, 랜딩은 쓰지 않는다). `Session`은 `{ nickname, laps(트랙별 최고 — 레이스 최고와 기록 도전 지금 버전 최고 중 빠른 것, 지금 `bestByTrack`과 같은 뜻), challenge? }`. 응답 꼴은 `src/online/types.ts`의 `MyRecordsAnswer`를 import(`site`는 `src`를 가져와도 된다 — 서버 코드는 아님). 서버 답을 화면 칸으로 바꾸는 순수 함수 시험.
- 첫 그리기는 손님 꼴, 답이 오면 채운다(`data-returning`·`data-auth='in'`도 답으로). 「이어서 달리기」의 지난 차는 PC 설정이라 `apex-overdrive:save`의 `last.carId`만 읽는다(기록 버전 규칙 없이).
- 로그인 버튼을 보이고 `/play/?screen=account`로(토스트 「로그인은 게임 설정에서…」 삭제). 계정 메뉴(`[data-acct]`)의 로그아웃은 게임과 같은 `POST /api/logout` 후 기억 지우기 — 또는 게임으로 보내기(시안 확인대로).
- 문구: 「기록은 이 브라우저에 저장돼요」·FAQ 「기록은 어디에 남나요?」(HTML·JSON-LD 둘 다)·`records__join`을 「로그인하면 기록이 계정에 남아 어느 PC에서나 이어져요」 뜻으로(윤문은 3.2 검토). `e2e/build.spec.ts`의 금지어 시험은 그대로 통과해야 한다.
- **속도 조건**: 로그인 기억이 없으면 `/api/` 요청 0번(E2E로 확인) · 랜딩 JS gzip +3kB 안쪽.
- 시험: `site/auth.test.ts`(기억 없음 → 요청 없음 · 401 · 성공 → 세션 · 오프라인) · `e2e/site.spec.ts`(손님 카드·로그인 버튼 보임·`/play/?screen=account` 링크 · 개발·미리보기 서버 `/api`로 로그인한 사람의 카드).
- 커밋 `feat(랜딩): 내 기록을 계정에서 받기`.

## 5부 — 마무리

### Task 5.1: E2E

**Files:** Modify `e2e/leaderboard.spec.ts`(손님 랭킹 → 로그인 문), Create `e2e/accountRecords.spec.ts`

1. 가입 → 기록 도전 한 판(고정본 조작을 저장소에 넣는 지금 방식) + 레이스 1랩 자동 주행 → **저장소를 모두 비워 다른 PC 흉내** → 로그인 → 기록 화면(레이스 최고·통산·기록 도전 칸) 그대로 · 기록 도전 시작 → 반투명한 차가 있다(되살리기).
2. 로그인 전 레이스 1랩 → 기록 키가 저장소에 없음 · 결과에 손님 줄.
3. 손님 메인 「기록 도전」 → 계정 화면 → 로그인 → 기록 도전 설정.
4. 랜딩: 손님 카드(요청 0) · 로그인한 사람 카드(닉네임·최고 랩).
5. **실제 키 입력 한 바퀴 → 서버 통과**(설계 7절 재현 스크립트를 시험으로 — 결정은 페이지 안 `keyboardDriver`, 누르기는 `page.keyboard`. 약 80초라 `@gpu` 꼬리표, CI 제외 — 로컬 맥에서만).
- `npm run test:e2e` 전체 통과. 커밋 `test(e2e): 계정 기록 흐름 추가`.

### Task 5.2: 성능 측정(배포 전)

기준 커밋 `e7ab624`와 견준다. 숫자는 STATUS 5절과 이 문서 「현재 상태」에.
- 빌드 크기: 게임·랜딩 JS(gzip), 랜딩 `#game-assets` 미리 받기 목록에 늘어난 파일이 없는지.
- 성능 실험실(`npx vite build --mode perf --outDir dist-perf`, `scripts/perf/profile.mjs` — 첫 주석 실행법): 메뉴에서 기록 받기 + 되살리기(되살릴 칸 6개) 동안 50ms 넘는 긴 작업 수(목표 0) · 레이스(AI 7)·기록 도전 프레임 시간 중앙값·95%가 기준과 같은지(±3%).
- 사파리(WebKit): 기록 도전 결승 → 올림 표시 쓰기가 주행 중 일어나지 않음(1-b 보류 항목 닫기).
- 서버: PGlite로 `GET /api/records` 72줄 응답 크기·처리 시간. Neon(싱가포르) 왕복은 6.5 배포 뒤 한국에서 10번 재서 중앙값(목표 300ms 안팎)을 적는다.
- 커밋 `docs: 계정 기록 성능 측정 기록`.

### Task 5.3: 정리(/simplify)와 문서

- 브랜치 전체(`main..HEAD`)를 /simplify로 훑고 반영(따져서). 쓰이지 않는 export(`rg`로 확인), 옛 이름(「전체 순위」 — `src/online/types.ts` 3곳·`rankLine*.ts`·`api/board.ts`·`server/records*.ts`·`lab/leaderboard.ts`·README 2곳·`CLAUDE.md` 3곳. `src/ui/hud/hud.css`의 것은 레이스 순위라 그대로, `e2e/build.spec.ts` 금지어 시험도 그대로), 기기 단위·손님 기록 문장.
- `CLAUDE.md`(구조·URL 키 `screen`·조작키 로그인 문·저장 키·API 8개·`race_results`) · README · STATUS(3-18절 새로, 4·4-1절).
- 커밋 `refactor: 계정 기록 정리` · `docs: 계정 기록 문서`.

### Task 5.4: 최종 코드 리뷰(@superpowers:requesting-code-review)

브랜치 전체를 새 검토자(코드 + 보안)가 본다: 인증 없는 접근·남의 기록 노출(`GET /api/records`는 자기 것만), 쿠키 속성, 한도 우회(가입 쿠키 지우기 → 주소 한도), 레이스 판 값 검사, 사본 키 섞임(계정 바뀜 경합), 첫 화면 속도. 반영·버림을 「현재 상태」에. 커밋은 고친 것마다.

### Task 5.5: 전체 검증(@superpowers:verification-before-completion)

`npm run typecheck` · `npm test` · `npm run test:browser` · `npm run test:slow` · `npm run test:engines` · `npm run test:e2e` · `npm run build` · 함수 묶기(`node scripts/build/functions.mjs`를 이미 있는 `.vercel/output`에 — 워크트리에서 `vercel build` 금지, 함수 8개). 숫자를 STATUS 5절에.

### Task 5.6: 배포(6.5 — **사용자 승인 뒤에만**)

1-b 계획 Task 6.5 순서 그대로(PR → CI 초록 → 병합 → 메인 `npm install`(다른 워크트리 `package.json`과 견준 뒤) → Neon 연결(사용자) → `LIMIT_SALT` → 스키마 적용(`race_results` 포함) → 방화벽(권장) → `npm run build:vercel` → 배포 → `.env.production.local` 지우기 → 공개 주소 확인). 함수 8개가 Hobby 상한 안인지 문서로 확인. 랜딩 소식 날짜를 배포일로.
승인 받을 때 알린다: **기존 기록(기록 도전·레이스 최고 랩·통산)이 모두 지워진다 · 로그인해야 기록이 남는다 · 가입 한도(브라우저당 한 시간 5번, 같은 접속 주소당 30번)**.
공개 주소 확인에 더한다: 가입 → 레이스 1판 → 다른 브라우저로 로그인 → 기록 그대로 · 랜딩 카드 · Neon 왕복 10번(5.2).
