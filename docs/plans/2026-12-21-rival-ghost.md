# 1-c 남의 반투명한 차와 겨루기 구현 계획

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

> **현재 상태 (2026-12-22)** — **모두 끝** — 5.5 PR #27(CI 통과)로 병합(`3d7fafa`)하고 2026-12-22 공개 주소에 배포했다(5.6, 사용자 승인 — main CI 통과 · 메인 체크아웃 `git pull` · 공개 주소 랜딩·게임·API 확인). 작업마다 구현 서브에이전트 + 검토 서브에이전트로 진행한다. 브랜치 `feat/rival-ghost`(워크트리 `.claude/worktrees/rival-ghost`). 끝난 작업과 계획에서 달라진 점은 이 메모에 차례로 적는다 — **이 메모가 본문보다 우선**.
>
> **1부 서버 끝(2026-12-21)** — 1.1 `cb08308` · 1.2 `4dc5c1a` · 1.3 `0d1d2f3`+`6b5d457` · 1.4 `8cf36a4`. 서버 단위 시험 337개 통과. 계획과 달라진 점:
> - 1.1: `RivalRow = Omit<BoardRow,'me'> & { inputs }`(`inputs`는 코스 최고 답과 같은 base64 글자). `board`·`rival` 쿼리는 `boardQuery()` 하나로.
> - 1.3: **질의 하나**(계획은 둘) — 순위 CTE + `players` + `records` 기본 키 조인(`WHERE nickname_key = … AND SHOWN`). 한 시점의 표라 「옛 랩 + 새 조작 기록」 어긋남이 없고 왕복도 하나. EXPLAIN: `ranked` 한 번 계산, 조작 기록은 고른 줄만 `records_pkey`로. 허용 조건은 상수 `SHOWN`으로 `getBoard`와 같이 쓴다(받을 수 있는 줄 = 랭킹에 보이는 줄 — 10위 안 · 내 바로 위 · 내 줄). 닉네임 키는 `nickKey`(닮은 글자 접기 포함 — 「NFC + 소문자」보다 넓다).
> - 1.4: 순서 **코스(400) → 로그인(401) → 머리글 계정(409) → 닉네임 모양(`{}`) → 한도·읽기**(계획은 모양 먼저) — 로그인 전엔 늘 401이 일관적이고, 모양이 틀리면 한도를 쓰기 전에 끝난다. 모양은 `checkNick` 전체가 아니라 로그인이 쓰는 규칙(`neverSignedUp` — 짧음·김·글자 종류)만: 금칙어가 늘어도 예전 가입자를 받는다. `rival=`(빈 값)도 상대 받기(401/`{}`).
> - 버린 지적: 「모양 검사를 `readRival` 안으로」(부르는 곳이 처리기 하나라 계획대로 둠).
> - **2부**: 2.1 `25fd408`+`3eeaabd` · 2.2 `1a45253`+`ecbb1ff` · 2.3 `48c8d19`. 달라진 점:
>   - 2.1: `rivalOutcomeView`에 `targetUnknown`(계획 서명 밖 — 내 기록을 모르고 출발한 판이면 「첫 기록」 단정 안 함). `OutcomeView.mine?: 'first'|'best'|'unknown'`(상대 판의 내 기록 소식 — 결과 판이 `mine ?? kind`로 순위 줄을 정한다, `data-kind`·CSS는 kind 그대로). 저장 못 한 첫 판은 「이 코스 첫 기록입니다」 대신 `UNSAVED_NOTE`. 1ms 안으로 깬 신기록은 숫자 없이 「내 최고 기록을 줄였습니다」. 10분 넘음은 `tooLongView(r, lapMs, rival?)`(상대 판도 줄 「이번·닉네임·차이」).
>   - 2.2: `RivalChoice extends RivalQuery { lapMs }` — 탭은 `carClass?`(랭킹이 `{ ...boardQuery(course, tab), nickname, lapMs }`로 넘긴다). `frame()`이 boolean(이 프레임에 일했나) + `busy`(perfQuiet). 상대 기록의 시간대·날씨는 설정 값이 아니라 서버 줄 규칙(낮·노면의 날씨 — `ghostStore.serverEntry`를 내보내 `applyCourseBest`와 같이 씀, 두 칸은 아무도 읽지 않는다). 캐시 열쇠는 **받은** 랩 기준(탭 없음). 로그인 전이면 바로 `failed`. 받기 실패 중 `server`·`account`만 경고, 구독자 예외는 막는다.
>   - 2.3: 같은 entry 객체면 `setRival`은 아무 일도 안 한다(프레임마다 불러도 재생기를 다시 짓지 않음). 판마다 겨룬 상대 `{name, lapMs}`를 담아 결과는 그 판의 상대와 견준다. 풀 수 없는 상대 기록은 경고 한 번 + 내 최고 기록과.
>   - 2.4 `eb33d97`(HUD 글자 부품) · `922b8a4`(`setRival`이 다른 코스 기록을 거른다) · `dff9bf6`(Game·App): 상대를 고른 판은 내 칸 최고 되살리기를 기다리지 않는다(상대 판에 내 반투명한 차가 없어 랩만 필요) — 상대가 failed면 지금 규칙으로, 시계는 하나(`holdSince`, 합쳐 8초). 효과음은 순수 함수 `chimesRecord`(`best`·`rivalWin`·`mine === 'best'`). 상대를 받는 동안에도 안내 카드를 미룬다(떴다 사라지며 「본 것」으로 적히지 않게). 꼴 `RivalChoice`·`RivalState`·`RivalView`는 `src/ui/menu/types.ts`로 옮겼다(ui가 꼴을 두고 app이 맞춘다). HUD: `MY_BEST_LABEL`(`copy.ts`)·`Hud.setGhostLabel`·`Hud.setTargetName`(글자만, 모양은 3.1).
>   - **3.5에서 볼 것**: 상대를 받는 동안(붙잡기 중) 판이 내 최고 기록과 겨루는 상태라 타워 아래 줄 「목표 1:15.xxx」가 닉네임·상대 랩으로 바뀌고, 버릴 내 최고 차 모델을 한 번 받는다 → 그동안 반투명한 차·타워 목표를 비우는 쪽(Game만). 1초 넘는 붙잡기 안내 「내 기록을 불러오는 중」이 상대를 기다릴 때는 틀린 말(문구는 3.1 시안에 넣는다). `holdStart` 판정을 순수 함수로 떼는 것은 3부에서 또 만지면.
> - **3.1** `eb01eab`·`0ce8e4d`·`9d3303e`·`13ae820` + 검토 반영: 랭킹 `BoardView.above`·`skipped`(11·12위는 「⋮」 없음 — 예전 11위 「⋮」 버그도 고침)·`pickLines`·`LeaderboardView.rows`/`onPick?`. **내 줄은 흰 판 → 옅은 판 + 굵은 글자**(흰 판은 포커스 전용 — 지금 게임에도 적용). 판 높이 12줄 고정(10 + ⋮ + 바로 위 + 내 줄), 줄 높이 44u → 42u. 목표 줄 `rivalTarget` 세 상태(`setup.ts`의 `drawGoal`이 `rival.view()`를 그릴 때 읽는 것까지 앞당김 — **3.4에 남은 것: subscribe로 다시 그리기 · 지우는 때 넷 · 차 바꾸기는 남음**). 결과 판 닉네임 줄 `is-name`, 이김은 판 없는 흰 제목 + 초록 차이 크게 뜨기(보라 판은 내 신기록 전용). `HOLD_NOTE { mine, rival }`(Game 연결은 3.5). 차 이름은 `shortName`(「Ferrari 812」 — 랭킹 줄과 같은 글자).
>   - UI/UX 검토로 바꾼 것: **랭킹 처음 포커스 = 내 줄**(없으면 1위, 탭을 바꾸면 다시 — 계획 3.3의 「처음 포커스 없음」 대신), 조작 안내 「↑↓ 상대 · ←→ 등급 · Enter 겨루기」, 목표 줄 상대 닉네임 흰 글자·상대 시각 흰색(보라는 내 기록 전용), 못 받음은 맥락 줄 자리에 경고(줄이 튀지 않게), 졌지만 내 신기록이면 그 소식이 제목 자리로, 「상대와 같은 기록입니다」. 버린 것: 닉네임이 「이번」·「차이」일 때 추가 조치(굵기·순서·이름표로 충분, 모든 판에 글자가 늘어남) · 타워 아래 줄 닉네임 밝기(주행 중엔 시각이 주인공).
> - **3.2 사용자 확인(2026-12-21)**: 시안 6장(랭킹 고르기 · 설정 목표 줄 · 주행 이름표/타워 · 이김 · 졌지만 신기록 · 아깝게 짐)을 보고 그대로 진행. 결정 두 가지 — 상대에게 0.2초 안으로 지면 제목 **「거의 따라잡았습니다」**(상대 판 전용, 내 기록 판은 「거의 다 왔습니다」 그대로) · 졌지만 내 신기록이면 **보라 판 「내 최고 기록 경신」** + 아래 작은 줄 「0.800초 줄였습니다」(처음엔 「NEW BEST」로 정했다가 「상대보다 빨랐다고 오해할 수 있다」며 바꿈 — 아래 안내 줄은 작고 흐려 잘 안 보이니 제목만으로 뜻이 통해야 한다).
> - **3.3** `0e13705`(+ 결과 판 결정 `4864264`·`45cb4ba`): `MenuContext.openChallenge(course)` — 랭킹은 고른 뒤 이력에서 빠지고 설정이 그 자리를 갈음한다(설정에서 연 랭킹 → 설정 Esc = 메인 · 기록 화면에서 연 랭킹 → 설정 Esc = 기록 화면 · 결과 화면 → M 길). 저장의 `last.trackId`·`last.weather`(`weatherFor`)를 바꾼 뒤 설정을 연다(시간대 그대로). 올리기 답으로 조용히 다시 그릴 때는 보던 닉네임에 포커스 유지.
> - **3.4 결정(지우는 때 — 설계 2-2를 넓힘)**: 설정에서 사람이 트랙을 바꿀 때 · 날씨를 바꿔 **노면이 바뀔 때만**(맑음 ↔ 안개는 남김) · **기록 도전 밖 화면(메인·타이틀·기록 화면)에 닿을 때**(`Menu.open` 한 곳 — 설정 Esc → 메인 · 기록 화면 길의 설정 Esc · 일시정지 「메뉴로」). 차고 ↔ 설정·⌫·결과 M·랭킹 ↔ 설정은 남는다. `save.subscribe`에는 걸지 않는다(`openChallenge`가 고른 뒤 저장을 쓰고, 다른 탭 저장도 부른다). 「Esc로 떠날 때 늘」은 버림 — 차고를 거치면 설정 Esc가 차고로 가 「차를 바꿔도 남는다」와 어긋난다.
> - **3.4** `25e6d2b`(노면 → 날씨 대응표 `SURFACE_WEATHER`를 `src/data/challenge.ts` 한 곳으로) · `843355b` · `3bce1a7`: 위 결정 그대로(`Menu.ts`의 `OUTSIDE_CHALLENGE` = 타이틀·메인·기록 화면, `open()` 한 곳). 알려진 한계: 처음 출발 때 저사양 품질 안내에서 품질을 낮추면 페이지를 다시 열어(`applyQuality`) 메모리의 상대가 사라진다(드묾 — 그 판은 내 최고 기록과).
> - **3.5** `db7d417`: 상대를 받는 동안(`rivalPending` — 판을 세울 때 정하고 풀릴 때 다시) 반투명한 차 숨김(모델도 안 받음)·타워 목표·미니맵 고리·이름표·일시정지 「목표」를 비우고(`shownOpponent`), 1초 넘는 안내는 「상대 기록을 불러오는 중」(`holdFor`). 개발 서버 두 계정(rivalB1221 → rivalA1221)으로 실제 흐름을 찍어 확인 — 상대 겨루기 버그 없음(⌫·M에서 남고 트랙 바꿈·메인에서 지워짐). 실제 화면 UI/UX 검토 반영: 진 판 + 첫 기록이면 제목 「첫 기록」(`2921606` — 안내 줄·「직전보다 빨라짐」 없음) · 받기 붙잡기 정리(`ede3719` — `setKind('race')`에서도 지움, 느린 시험에 「받는 동안 미니맵 고리 없음」, 내 반투명한 차가 준비된 뒤 상대를 고르게 해 `shownOpponent` 되돌림 변이를 잡음) · 결과 판 안내 줄을 결과 판 전체에서 `--fs-16`·흰빛 .8로(`41c5722` — 사용자 지적, 숫자 없는 순위 줄도 .8) · 받는 중 빈 막대 폭을 투명한 「0:00.000」 글자로 시각 폭에 맞춤(`ef551f1` — 워크트리 브라우저 시험은 숫자 글꼴이 안 들어와 고정 em은 시험할 수 없다) · 안내 줄 `text-wrap: balance`(`b2ada69` — 1024에서 끝 단어 홀로 남음). 따로 남긴 것: 설정 Esc로 메인에 오면 포커스가 「레이스 시작」(기존 — 결과 M으로 연 설정은 이력이 없어 `PARENT`로 감).
> - **3.5 사용자 확인**: 네 장면(랭킹·설정 목표·주행·이긴 판) 그대로 · 진 판 + 첫 기록은 제목 「첫 기록」 그대로(「진 판 그대로 + 아래 줄」 대신). 추가 지적: 랭킹에서 Enter로 겨룰 수 있다는 것이 맨 아래 조작 안내뿐이고, 처음 포커스인 내 줄에서는 Enter가 「내 최고 기록과 달리기」인데도 같은 「겨루기」 — 포커스된 줄 자리에서 보이는 안내 시안 두 안(줄 안 키 칩 / 판 아래 이름 부르는 한 줄)을 만들어 고른다(3.6).
> - **3.6 결정(첫 포커스)**: 랭킹을 처음 열면 **내 바로 위 사람**에 포커스(내가 1위면 내 줄, 그 탭에 내 기록이 없으면 1위 — `firstPick` 바꿈, 앞선 「내 줄」 결정을 갈음). 줄 안내는 시안 A(줄 안 칩)·B(판 아래 이름 부르는 한 줄) 중 사용자가 A가 더 명확하다고 봐, A의 단점(판이 넓어짐·「겨루기」 모호·빈 칸)을 덜어 낸 A2(판 폭 그대로 열 다시 나누기)·A3(판 밖 꼬리표)를 더 만든다. 조작 안내 줄의 Enter 칸은 뺀다(검토 — 같은 뜻이 두 번, 포커스 이동 때 「Esc 뒤로」 흔들림).
> - **3.6 결정(사용자)**: 줄 안내는 **A2**(판 폭 그대로 — 차 열 164→104u·기록 116→88u·차이 96→72u, 끝에 칩 칸 96u, 포커스 줄에만 「[Enter] 도전」, 내 줄도 같은 말) + 표 아래 고정 안내 한 줄 「랭킹에 있는 누구와도 겨룰 수 있습니다. 고른 사람이 달렸던 그대로 함께 달립니다」(사용자가 고른 문구 그대로 — 「반투명한 차」는 처음 보는 사람이 모르는 말이라 뺌). A3(판 밖 꼬리표)는 메뉴 카메라의 차를 가려 탈락.
> - **3.6** `ae28454`(`firstPick` = `Math.max(0, findIndex(me) - 1)` — 바로 위는 10위 안이면 위 순위, 밖이면 `above`) · `8750bb2`(A2 열 + 포커스 줄 칩 `PICK_CHIP_LABEL` + 표 아래 안내 `copy.ts` — 표(`role="table"`) 안이 아니라 표 바로 아래 `<p>`로, `--c-rank`를 판 전체로 올려 닉네임 열에 맞춤 · 줄 38u·메달 26u · 혼자면 숨기되 자리 유지) · `e043274`(조작 안내 줄 Enter 칸 뺌 — 마우스는 줄·칩을 누름) · `ac9de37`(검토 Minor) · `5d74766`(고를 줄이 하나뿐이면 「↑↓ 상대」도 뺌). lab은 쿼리 갈래 없이 확정 모습(`pick-above` = 처음 연 모습, 내 줄 포커스는 `pick: 'me'`). 시안 패치는 scratch `3.6-sian.patch`. 코드 검토 승인(접근성: 이전에도 조작 안내 줄은 줄 포커스 때 읽히지 않았고 안내 문장이 대신해 그대로 둠). E2E 영향 없음(코드 읽기 — `leaderboard.spec.ts`는 나 혼자 1위).
> - **4.1** `30929e8`(rebase로 main의 「랭킹 내 줄 aria-current」(`15a5cc3`)와 합침 — 주석 충돌만, 둘 다 살림): 소식 「랭킹에 오른 다른 유저의 기록에 도전하기 기능 추가」(사용자 문구) · FAQ를 「랭킹은 어떻게 올라가나요?」(「로그인 후 기록 도전을 하면 랭킹에 바로 올라가요.」)·「다른 사람과 겨룰 수 있나요?」(실시간 대전 준비 중을 끝에)로 나눔(사용자 결정 — 「랭킹이나 온라인 대전도 있나요?」는 랭킹이 이미 있어 어색) · 구조화 데이터·`llms.txt` 같게. UI/UX 검토 고칠 것 없음(390 소식 라벨 폭 들쭉날쭉 등은 site 레이아웃이라 범위 밖). **병합 직전 rebase 뒤 `site/news.ts`의 source(지금 `2c7fa40` = 「줄을 골라 상대로 겨루기」)와 날짜(배포일)를 고친다.**
> - **4.2(사용자와 문구 다시 보기)** `6e0e10b`: 「반투명한 차」를 처음 보는 사람 입장에서 — 처음 안내 카드 「앞에 보이는 반투명한 차는 / 내가 가장 빨랐던 주행 그대로 달립니다」(차가 화면에 보이니 「반투명한」은 둠, 「차는」 뒤에서 `<br>`로 꺾음 — 저절로 감기면 「주행 / 그대로」·「내가 / 가장」으로 갈림) · 첫 기록 결과 판 「다음 판부터는 방금 달린 그대로 함께 달리는 차와 겨룹니다」(아직 그 차를 본 적 없는 때) · `llms.txt` 같은 말투. E2E `challenge.spec.ts` 기대 문구도 고침.
> - **5.1** `40d946f`(`e2e/rival.spec.ts` — B는 메뉴에 닿으려고 자동 주행 첫 판을 한 번 달린 뒤 M → L, 처음 포커스 A(1위)·칩·안내 줄, 상대 받기 응답 통째 비교, 목표 줄·이름표·타워 이름·결과 판 A 줄, 범위 밖 `{}` 두 경우(A 없는 S 탭 · 기록 없는 B 자신) — 「10위 밖이면서 바로 위도 아님」은 계정 12개가 필요해 서버 단위 시험에 맡김. 앱에서 상대 고르기를 끄는 변이로 실패 확인) · `a382367`(4.1 FAQ 분리로 낡은 `build.spec.ts` 기대값 — **`site/`를 바꾸면 `build.spec.ts`·`site.spec.ts` E2E도 돌린다**). 전체 E2E 97 통과(잠금 안). 5.2에 더함: `README.md` FAQ(75~77행)를 랜딩과 같게.
> - **5.2** /simplify 정리 8건: `4062400`(서버 순위 줄 변환을 `rankedRow` 하나로 — `getBoard`·`getRival`) · `78d36f4`(코스 비교 `sameCourse` — `src/data/challenge.ts`) · `19c8b7c`(Game의 `holdFor` 필드 → `holdStart()`가 안내 종류를 돌려준다, `rival.ready`·안내 카드 조건은 한 번 · `shownOpponent`로) · `b5447b9`(`Hud.setGhostLabel`·`setTargetName` → `Hud.setOpponentName` — 이름표 기본 글자도 부품이 정한다) · `a059bfd`(랭킹 고를 줄은 판이 그린 `LeaderboardView.lines` — 화면이 `pickLines`를 다시 부르지 않는다) · `70d10f2`(`RivalView.name` 뺌 → `choice.nickname`) · `7c3f8ca`(겨룬 상대 `{ name, lapMs }` 세 곳을 `RivalLap`으로, 줄인 양 `cut`을 다시 계산하지 않음) · `43d4ed5`(상대 목표가 서 있으면 내 사본 칸을 보지 않는다 — 가짜 `'copy'` 상태 제거). 문서(`docs: 1-c 상대 겨루기 문서 정리`): `CLAUDE.md`(조작키 랭킹 줄 · 구조 `rivalGhost` · 1-c 절 · API `board?rival` · 한도 `rival`·`rivalIp`) · STATUS(3-19절 · 2절 공개 결정 · M8 · 4절 0-1 끝 · 알려진 한계 둘) · 1-b 설계 9절 링크 · 이 설계(2-1 줄 안내·처음 포커스 · 2-2 지우는 때 · 2-3 목표 줄·붙잡기 · 2-5 확정 문구 · 3-1 차례·질의 하나 · 4절 이름) · README(FAQ를 랜딩과 같은 두 문답으로 + 소개 한 구절). 이 메모의 1부~3.6 커밋 번호는 4.1 rebase 전 번호다(지금 번호는 `git log main..`).
> - **5.3** 최종 리뷰 둘(서버·클라이언트) 모두 「병합 가능」, Critical·Important 없음. 반영: `616bd00`(빈 답 조건 주석 — 한도 없이 빈 답은 가입할 수 없는 모양뿐) · `ed87078`(`myInputsIp`·`rivalIp` → 주소 몫 하나 `inputsIp` 600/시간 — 큰 조작 기록 반복 받기로 DB 전송량 몫이 두 배가 되던 것, 계정 몫은 따로, 마이그레이션 없음 `limits.kind` TEXT) · `972ed27`(「보이는 줄 = 받을 수 있는 줄」 불변 시험 — 자리·탭·같은 랩) · `6cd7a6f`(설계 3-1 알려진 한계: 한 순위씩 걸어 올라가며 받기) · `b66cc30`(고르는 줄 `aria-keyshortcuts`·안내 줄 `aria-describedby`) · `09b9074`(`RivalGhost.known` 최근 4개 — 「되살릴 수 없음」 표시는 남김). 버림: 같은 사람 다시 고를 때 요청 두 번(드묾·결과 맞음), 붙잡기 안내 문구가 1초 안 바뀜.
> - **5.4** 전체 검증(`d9290af`): 타입 검사 · 단위 3,774 · 브라우저 1,035 · 느린 148 · 엔진 15 · 빌드 · E2E 97(잠금 안, 4.7분) 모두 통과.
> - **후속**(2026-12-22, 브랜치 `fix/rival-followups`): 5.3에서 버렸던 둘(같은 사람 다시 고를 때 요청 두 번 · 붙잡기 안내 문구가 잠깐 바뀜)과 랭킹 「⋮」가 흐린 것을 고쳤다(사용자 요청 — STATUS 3-19 끝).
> - 워크트리 개발 DB(`.pglite/`) 시험 계정: `rivalA1221`(고정본 한 바퀴 올림, 해안 마름 911 1위) · `rivalB1221`(개발 전용).

**Goal:** 랭킹에 오른 다른 사람(탭마다 상위 10명 + 내 바로 위)의 기록을 반투명한 차로 불러와 기록 도전에서 겨룬다.

**Architecture:** 서버는 랭킹 요청(`GET /api/board`)에 닉네임(`rival`)을 더하면 허용 범위를 확인해 그 줄의 조작 기록을 준다. 브라우저는 그것을 지금의 `GhostRebuild`로 다시 달려 움직임을 만들고(페이지 메모리만), 기록 도전 판의 상대로 쓴다. 화면은 랭킹 줄 고르기 → 기록 도전 설정 목표 줄 → 주행(닉네임 이름표) → 결과 판(상대와 견줌).

**Tech Stack:** TypeScript · Vite · vitest(unit/browser/slow) · Playwright · PGlite(개발·시험) / Neon(배포) · Vercel 함수.

설계: [`2026-12-21-rival-ghost-design.md`](2026-12-21-rival-ghost-design.md)(1절 결정 · 2절 흐름). 1-b·계정 기록 계획(`2026-12-12-online-leaderboard.md`·`2026-12-14-account-records.md`)의 규칙(「먼저 적고 센다」 한도 `firstBlocked`, `whoAmI`·`asPlayer`·`finish`, `Outcome`, 공용 꼴은 `src/online/types.ts`, 던지지 않는 `ApiResult`)을 그대로 따른다.

---

## 모든 작업의 완료 조건(작업마다 검토자가 확인한다)

1. **TDD**: 시험 먼저(실패 확인) → 최소 구현 → 통과 → 리팩터(@refactoring). 픽셀은 스크린샷으로 직접 본다.
2. **한 곳에 모으기**: 응답·요청 꼴은 `src/online/types.ts`, 서버 경로는 `server/http/handlers.ts`의 `ROUTES` 꼴, 한도는 `server/limits.ts`의 `LIMITS`, 결과 문구는 `src/app/challengeOutcome.ts`, 화면 문구 상수는 `src/ui/copy.ts`.
3. **속도**: 주행 중(카운트다운·경주) 저장소 쓰기 없음(상대는 저장하지 않는다) · 되살리기 한 걸음은 메뉴 3.5ms(`MENU_BUDGET_MS`)·출발 붙잡기 8ms(`START_BUDGET_MS`) · 랭킹 질의는 지금처럼 한 번(바로 위 줄도 같은 질의).
4. **셰이더 재컴파일 없음**: 반투명한 차 재질은 그대로(`GhostCar.apply`·`update`), 차 모델만 바꿔 끼운다(지금도 상대 차가 바뀌면 그렇게 한다).
5. **화면 낱말**: '고스트'·'타임 트라이얼' 금지, 「반투명한 차」 「상대」 「내 최고 기록」. 문구는 쉬운 한국어로 윤문.
6. **검토**: 구현 서브에이전트와 다른 검토 서브에이전트가 코드를 읽고 시험을 돌려 정확성 + 중복·죽은 코드·불필요한 추상화·속도를 본다. 지적은 따져서 반영하고 버린 것은 「현재 상태」에 이유를 남긴다.
7. **커밋**: 한국어 `type: 요약`(명사형·35자 이내), `git add`는 파일 하나씩, 본문 끝에 세션 줄. 푸시는 PR 때만.
8. **명령**: 단위 `npx vitest run --project unit <파일>` · 브라우저 `npx vitest run --project browser <파일>` · 타입 `npm run typecheck`. 개발 서버는 `npx vite --config vite.agent.config.ts --port 51xx --strictPort`(5173·4173 금지). E2E(4173)는 잠금 `mkdir /private/tmp/claude-501/s/187678171723/e2e.lock` 안에서만(끝나면 `rmdir`).
9. **건드리지 않는 파일**: 다른 세션이 `site/`의 버그 제보 폼, `scripts/assets`·`public/assets` 텍스처를 만진다. 4부(랜딩 알림) 말고는 `site/`를 건드리지 않고, 4부는 `git rebase origin/main` 뒤 겹침을 본다.

## 정한 것(설계에 없던 세부)

| 항목 | 정한 값 | 까닭 |
|---|---|---|
| 요청 | `GET /api/board?track=&surface=&class=&rival=<닉네임>` — `rival`이 있으면 로그인 필수(`asPlayer`), 답은 `RivalAnswer` | 새 함수 없이 8개 그대로(설계 3-1) |
| 답 꼴 | `RivalRow { nickname; rank; carId; assists; lapMs; inputs }`, `RivalAnswer { rival?: RivalRow }`(범위 밖·없음 = `{}`) · `Board.above?: BoardRow` | 브라우저가 다시 달리는 데 차·보조·조작이 필요하고, 랩은 되살린 랩과 견준다 |
| 닉네임 비교 | 서버는 `players.nickname_key`(NFC + 소문자, `src/online/nickname.ts`의 키 함수)로 찾는다 | 가입 중복 규칙과 같다 |
| 허용 | 그 탭 순위에서 `rank <= 10` 또는 `rank = 내 순위 − 1`(내 줄이 없으면 10위 안만) | 화면에 보이는 줄과 같다(설계 1절) |
| 한도 | `rivalIp` 600/시간 → `rival` 60/시간 | `myInputs`와 같은 크기·까닭 |
| 계정 번호 머리글 | 상대 받기도 `x-aog-account`를 싣는다(`courseBest`처럼) — 답의 계정이 기억과 다르면 쓰지 않는다 | 다른 탭 로그인 사이에 남의 「바로 위」로 받지 않게 |
| 상대 기록 | 메모리 `GhostEntry`(motion '' → 되살린 뒤 채움, `paint` = 차의 기본 색 `STOCK_PAINT`, 시간대·날씨 = 설정 값, `date` = 받은 시각). 캐시 키 `트랙:노면|닉네임 키|랩` | 사본에 쓰지 않는다(설계 4-1) |
| 상대 상태가 사는 곳 | `Game`(트랙을 지어 되살리기 예산을 프레임마다 쓴다 — `RebuildQueue`와 같은 자리). 받기 함수는 App이 넣는다(`FetchRival`) | 트랙·프레임 예산·출발 붙잡기가 Game에 있다 |
| 메뉴 길 | `MenuOnline.rival: { choose(c: RivalChoice \| undefined): void; view(): RivalView \| undefined; subscribe(fn): () => void }` (App → Game 위임) | 화면은 게임을 모른다(지금 `MenuOnline` 규칙) |
| 결과 종류 | `OutcomeKind`에 `rivalWin · rivalTie · rivalClose · rivalLose`. 효과음은 `rivalWin`도 신기록 효과음(`Game.ts`의 `board.view.kind === 'best'` 자리) | 시안·검토에서 확인(설계 2-5) |

## 측정해 둔 기준

- 한 판 다시 달리기(계정 기록 계획 측정): 해안 8,761틱 데운 뒤 12~17ms · 도심 12,330틱 17~18ms, 틱당 약 1.4µs → 메뉴 3.5ms 예산이면 약 5~10프레임.
- 조작 기록 한 줄: 도심 13.7~16.9K자, 상한 약 121K자.
- 빌드: 이 작업 뒤 게임 JS가 gzip으로 +5kB 넘게 늘면 원인을 적는다(랜딩은 문구만).

---

## 1부 — 서버

### Task 1.1: 공용 꼴과 API 클라이언트

**Files:** Modify `src/online/types.ts`, `src/online/api.ts`(+ `api.test.ts`)

- `types.ts`: `Board.above?: BoardRow`(주석: 내 순위 12 이상일 때만), `RivalRow`, `RivalAnswer`.
- `api.ts`: `RivalQuery extends BoardQuery { nickname: string }`, `Api.rival(q, account)` → `request('GET', 'board', { query: { track, surface, class?, rival: nickname }, account })`.
- 시험: 요청 주소·머리글(계정 번호)·401/429 → `ApiResult` 실패 꼴(지금 `courseBest` 시험을 본뜬다).
- 커밋 `feat(온라인): 상대 기록 꼴과 요청 추가`.

### Task 1.2: 랭킹 답의 「내 바로 위」

**Files:** Modify `server/records.ts`(+ `server/records.test.ts`)

- `getBoard`의 `WHERE k.rank <= ${TOP} OR k.player_id = $5`에 `OR k.rank = (SELECT rank - 1 FROM ranked WHERE player_id = $5)`. 줄을 나눌 때 `above` = 내 순위 − 1 줄이고 내 순위가 `TOP + 2` 이상일 때만.
- 시험(PGlite, `server/testKit.ts`): 11위 → `above` 없음 · 12위 → 11위 줄 · 37위 → 36위 줄 · 로그인 안 함 → 없음 · 등급 탭에서는 그 탭 순위로.
- 커밋 `feat(서버): 랭킹에 내 바로 위 줄 추가`.

### Task 1.3: 상대 기록 읽기와 한도

**Files:** Modify `server/records.ts`, `server/limits.ts`(+ 각 `.test.ts`)

- `limits.ts`: `rival`(60/3600) · `rivalIp`(600/3600) — 주석은 `myInputs` 꼴(언제 묻는지: 랭킹에서 남의 줄을 고를 때 한 번, 같은 페이지에서 같은 상대·랩은 다시 묻지 않는다).
- `records.ts`: `getRival(db, q: BoardQuery & { nickname: string; playerId: number }): Promise<RivalRow | undefined>` — `RANKED`(그 탭) + `players` 조인으로 대상 줄과 내 순위를 한 질의로 읽고, 허용(정한 것 표)이면 기본 키로 `inputs` 한 줄을 읽는다(질의 둘). `readRival(db, playerId, ip, q): Promise<Outcome<RivalAnswer>>` — `firstBlocked([['rivalIp', ip], ['rival', id]])` → `getRival`.
- 시험: 10위 안 허용 · 11위(내가 12위) 허용 · 11위(내가 13위) 빈 답 · 내가 기록 없음 → 10위 안만 · 대소문자 다른 닉네임 · 없는 닉네임 · 등급 탭 순위(전체 25위·B 탭 3위 허용) · 옛 `sim_version` 줄 안 보임 · 같은 랩 동점은 순위 CTE 순서대로 · 한도(주소 → 선수, 앞에서 막히면 뒤 안 셈).
- 커밋 `feat(서버): 상대 기록 읽기와 횟수 제한`.

### Task 1.4: HTTP 경로

**Files:** Modify `server/http/handlers.ts`(+ `handlers.test.ts`)

- `board` 경로: `rival`이 있으면 닉네임 길이·모양을 먼저 거른다(`src/online/nickname.ts` 규칙에 안 맞으면 `{}` 200 — 그런 닉네임은 순위표에 없다), `asPlayer`(401), 계정 번호 머리글 확인(지금 `records` GET 꼴), `readRival` → `outcomeFailure`/`json(200)`. 없으면 지금 그대로.
- 시험: 로그인 전 401 · 한도 429 · 정상 · 범위 밖 `{}` · 머리글 계정 다름 · 기존 랭킹 응답 그대로.
- 개발 서버 손 확인: 두 계정으로 `curl`(시험 계정은 STATUS 4-1의 개발 전용 목록 참고).
- 커밋 `feat(서버): 랭킹 요청에서 상대 기록 받기`.

## 2부 — 브라우저 규칙

### Task 2.1: 결과 규칙(상대와 견줌)

**Files:** Modify `src/app/challengeOutcome.ts`(+ `challengeOutcome.test.ts`)

- `rivalOutcomeView(r: SubmitResult, lapMs, rival: { name: string; lapMs: number }, saved, previousMs?)`: 줄 「이번 · (닉네임) · 차이」, 제목·색은 설계 2-5 표(차이는 화면 시각끼리 — 지금 `outcomeView`의 `Math.floor` 규칙 그대로, `CLOSE_MS`). 안내 한 줄: 저장 못 함(`UNSAVED_NOTE`) > 내 신기록 「내 최고 기록을 0.800초 줄였습니다」(이번 시각 보라) > 첫 기록 「이 코스 첫 기록입니다」 > 직전보다 빨라짐(`betterThanPrevious`, 진 판만). `tooLongView`는 상대 판에도 그대로 앞선다.
- 시험: 네 경우 × (신기록 · 첫 기록 · 그냥) · 1ms 안 차이 · 저장 못 함 우선 · 닉네임이 줄 이름으로.
- 커밋 `feat(기록 도전): 상대와 견준 결과 규칙`.

### Task 2.2: 상대 상태 `RivalGhost`

**Files:** Create `src/app/rivalGhost.ts`(+ `rivalGhost.test.ts`)

- `type FetchRival = (q: RivalQuery) => Promise<ApiResult<RivalAnswer>> | undefined`(undefined = 지금 받을 수 없음 — 로그인 전).
- `class RivalGhost { choose(c: RivalChoice | undefined); setTrack(id, track); frame(budgetMs); view(): RivalView | undefined; ready(course): { entry: GhostEntry; name: string } | undefined; waiting(course): boolean; subscribe(fn) }`.
  - `RivalChoice { trackId; surface; tab; nickname; lapMs /* 랭킹 줄 */ }`, `RivalView { choice; state: 'loading' | 'ready' | 'failed'; name; lapMs /* 받은 값, 받기 전엔 undefined */; carId? }`.
  - 받기 → `RivalRow` → `GhostEntry` → `GhostRebuild`(지금 트랙이 그 코스 트랙일 때만, `frame`이 예산만큼) → 랩이 서버 랩과 다르면 `failed`(경고 한 번).
  - 캐시(정한 것 표의 키): 같은 상대·랩을 다시 고르면 바로 `ready`. 못 받은 상대는 그 선택 동안 다시 묻지 않는다(다시 고르면 다시 묻는다).
  - 상태가 바뀌면 `subscribe` 알림(설정 화면이 다시 그린다).
- 시험(가짜 `FetchRival` + 고정본 `src/sim/race/lapFixture.json`): 받기 → 되살리기 → ready(움직임·표지가 `GhostRecorder`로 같은 조작을 달린 것과 같다) · 실패 답 · 빈 답 · 랩 다름 → failed · 같은 상대 다시 고르기(받기 0번) · 늦게 온 옛 답 버림 · 다른 트랙이면 되살리지 않음 · `choose(undefined)`.
- 커밋 `feat(기록 도전): 상대 기록 받기·되살리기`.

### Task 2.3: 판 묶음의 상대

**Files:** Modify `src/app/challengeSession.ts`(+ `challengeSession.test.ts`)

- `setRival(r: { entry: GhostEntry; name: string } | undefined)`: 다음 판(또는 첫 틱 전이면 이번 판)의 상대. 있으면 `opponent`·`opponentEntry`는 상대 것이고 `opponentName` = 닉네임(없으면 undefined = 「내 최고 기록」). `loadTarget`·신기록 뒤 `target` 바꾸기는 상대가 없을 때만 상대를 바꾼다(내 사본 칸 최고는 그대로 읽어 `firstRun` 등은 지금처럼).
- `finish`: 상대가 있으면 `rivalOutcomeView`, `store.submit`은 그대로.
- 시험: 상대 판의 `gapMs`가 상대 표지와 견줌 · 신기록 뒤에도 상대 그대로 · 상대 지우면 다음 판부터 칸 최고 · 결과 종류 · 첫 틱 뒤 `setRival`은 다음 판부터.
- 커밋 `feat(기록 도전): 판 묶음에 상대 넣기`.

### Task 2.4: Game·App 붙이기(화면 없이)

**Files:** Modify `src/app/Game.ts`, `src/app/App.ts`, `src/ui/menu/types.ts`(`MenuOnline.rival`), `src/app/challengeMode.ts`(필요하면) · 시험 `src/app/*.browser.test.ts` 중 기록 도전 붙잡기 시험 곁에

- Game: `rival: RivalGhost`(App이 `FetchRival`을 넣는다 — 지금 계정 사본일 때만, `x-aog-account`). `loadTrack` → `rival.setTrack`, 메뉴 쉬는 프레임 → `rival.frame(MENU_BUDGET_MS)`(되살리기 차례 `rebuilds.menuFrame`과 한 프레임에 둘 다 하지 않는다 — 상대가 먼저), `prepareChallenge` → `c.setRival(rival.ready(course))`, `targetHold`에 `rival.waiting(course)`를 더해 상한 `RECORDS_WAIT_MS`(넘기면 상대 없이), `meetOpponent` → 상대 판이면 안내 카드 건너뜀, `showGhost` 이름표 글자(`hud.setGhostLabel(name ?? '내 최고 기록')`), 타워 아래 줄 이름(Task 3.1의 `LapPanel` 이름 칸), 일시정지 한 줄, `rivalWin` 효과음.
- App: 계정이 바뀌면 `rival.choose(undefined)`. `MenuOnline.rival`을 Game에 위임.
- 시험(브라우저): 상대가 준비 안 됐으면 신호등 붙잡음 → 준비되면 풀림 · 8초 넘으면 상대 없이 · 상대 판에서 안내 카드 없음.
- 커밋 `feat(기록 도전): 게임에 상대 붙이기`.

## 3부 — 화면(시안 먼저)

### Task 3.1: 화면 부품과 시안

**Files:** Modify `src/ui/hud/GhostTag.ts`(글자 `setLabel`), `src/ui/hud/Hud.ts`(`setGhostLabel`), `src/ui/hud/LapPanel.ts`(아래 줄 이름 칸 — 「목표」 자리에 닉네임, 길면 줄임), `src/ui/online/boardModel.ts`(`above` 줄 · 고를 줄 목록), `src/ui/online/leaderboardView.ts`(줄 포커스 대상 · 「…」 + 바로 위 줄), `src/ui/menu/screens/challengeModel.ts`(목표 줄 세 상태), `lab/leaderboard.ts`, `lab/hud.ts`(+ 각 단위·브라우저 시험)

- 실제 모듈을 가짜 데이터로 그린다(시안에만 새 그리기 코드를 두지 않는다). 상태:
  1. 랭킹: 10위 안 남의 줄 포커스 · 37위(「…」 + 36위 + 37위 나) 36위 포커스 · 내 줄 포커스 · 조작 안내 줄(「↑↓ 고르기 · Enter 겨루기」 초안).
  2. 기록 도전 설정 목표 줄: 받는 중 · 준비(「목표 1:12.420」 + 「달리는거북이 · 812 Competizione」) · 못 받음.
  3. HUD: 이름표(닉네임 2자·12자) · 타워 아래 줄 · 결과 판 네 경우(이김+신기록 · 같음 · 거의 · 짐).
- 1920·1280·1024에서 찍는다(세션 임시 폴더). 판 높이 고정(「10줄 + 내 줄」)에 바로 위 줄이 드는지 본다.
- 커밋 `feat(화면): 상대 겨루기 시안 상태 추가`.

### Task 3.2: UI/UX 검토 → 다듬기 → **사용자 확인**(멈춤 지점)

1. UI/UX 서브에이전트에 스크린샷 + 설계 2절 + UI 설계 문서(`2026-11-12-ui-redesign-design.md` 3·8절): 혼동·뺄 것·문구 윤문·키.
2. 지적을 따져 반영(버린 것은 「현재 상태」에 이유). 다시 찍는다.
3. 사용자에게 `SendUserFile`로 시안 한 장 · 설명 하나씩 차례로. 취향이 갈리는 것만 묻는다. **확인 전에는 3.3 이후를 붙이지 않는다.**

### Task 3.3: 랭킹 줄 고르기 → 기록 도전 설정

**Files:** Modify `src/ui/menu/screens/leaderboard.ts`, `leaderboardModel.ts`, `src/ui/menu/Menu.ts`(필요하면 `openChallengeSetup(course)` 같은 길), `src/ui/menu/screens/setup.ts`(받는 쪽)(+ 시험)

- ↑↓ 줄 포커스(읽는 화면이던 `focus: false`를 바꾼다 — 처음 포커스는 없고 ↑↓ 첫 누름에 내 줄 또는 1위), Enter: 남의 줄 → `online.rival.choose({...})` → 그 코스 기록 도전 설정(이력: 결과 화면에서 열었으면 「M 트랙·차 바꾸기」와 같은 길), 내 줄 → `choose(undefined)` → 같은 설정. 날씨를 노면에 맞춘다(설계 2-1 — 순수 함수 `weatherFor(surface, now)`를 `leaderboardModel.ts`에, 시험).
- 탭을 바꾸면 포커스를 놓는다. 못 불러옴의 「다시 불러오기」 Enter는 그대로.
- 시험(브라우저): 줄 포커스 이동 · Enter가 상대를 고르고 설정을 연다 · 내 줄은 지운다 · 결과 화면에서 연 경우.
- 커밋 `feat(랭킹): 줄을 골라 상대로 겨루기`.

### Task 3.4: 기록 도전 설정의 상대

**Files:** Modify `src/ui/menu/screens/setup.ts`, `challengeModel.ts`(+ 시험)

- 목표 줄이 `online.rival.view()`를 읽어 세 상태로 그리고, `subscribe`로 다시 그린다(포커스 유지).
- 지우는 때: 트랙을 바꿀 때 · 날씨가 노면을 바꿀 때 · Esc로 메인(설계 2-2). 차를 바꾸면 남는다.
- 시험: 세 상태 · 지우는 때 넷 · 차 바꾸기는 남음.
- 커밋 `feat(기록 도전): 설정 화면에 상대 목표 표시`.

### Task 3.5: 붙인 화면 검토 → **사용자 확인**

- 개발 서버 + 두 계정(개발 DB)으로 실제 흐름을 찍는다: 랭킹 → 설정 → 주행(이름표·타워) → 결과 판 → ⌫ 다시 시작(상대 남음) → M → 트랙 바꾸기(지워짐).
- UI/UX 검토 → 반영 → 사용자에게 한 장씩 확인.

## 4부 — 랜딩 알림

### Task 4.1: 소식·FAQ·`llms.txt`

**Files:** Modify `site/index.html`(소식·FAQ 줄만), `public/llms.txt`, 관련 시험(`site/*.test.ts`가 문구를 보면)

- 먼저 `git fetch origin && git rebase origin/main`(다른 세션의 `site/` 변경 받기). 소식에 날짜와 한 줄, FAQ에 「다른 사람과 겨룰 수 있나요?」 류 한 문답(랭킹에 오른 주행은 다른 사람이 반투명한 차로 불러와 겨룬다 — 탭마다 상위 10명과 내 바로 위). 구조화 데이터 FAQPage도 같은 문답.
- 문구 윤문 → UI/UX 검토 한 번(랜딩 스크린샷 1920·390).
- 커밋 `docs(랜딩): 상대 겨루기 소식·FAQ 추가`.

## 5부 — 마무리

### Task 5.1: E2E

**Files:** Create `e2e/rival.spec.ts` · 도구는 `e2e/account.ts`·`e2e/fixture.ts` 재사용

- 계정 A 가입 → 고정본 올리기(`lapFixture.json`, 해안 마름 911) → 계정 B(새 컨텍스트) 가입·로그인 → 기록 도전 설정 L → 랭킹에서 A 줄 Enter → 목표 줄 「A」 → 자동 주행(`autopilot` — 결과 판 견줌만 본다, 올리기는 안 됨) 출발 → 이름표 글자 A · 결과 판 A 줄. 범위 밖 닉네임 요청 `{}`. 끝나면 두 계정 지움.
- 잠금 안에서 `npm run test:e2e -- e2e/rival.spec.ts` 다음 전체.
- 커밋 `test(e2e): 상대 겨루기 흐름`.

### Task 5.2: 정리와 문서

- /simplify로 이번 변경 훑기. `CLAUDE.md`(구조: `rivalGhost` · API `board?rival` · 한도 · 상대는 메모리만), STATUS 3절 새 절 + 4절 갱신, 1-b 설계 9절 「1-c」 → 이 설계로 링크, 이 계획 「현재 상태」.
- 커밋 `docs: 1-c 상대 겨루기 문서 정리`.

### Task 5.3: 최종 코드 리뷰(@superpowers:requesting-code-review)

- 브랜치 전체 diff를 검토 서브에이전트에(서버 보안 — 허용 범위 우회·닉네임 열거·한도, 결정론 실패 처리, 메뉴 흐름). 따져서 반영.

### Task 5.4: 전체 검증(@superpowers:verification-before-completion)

- `npm run typecheck` · `npm test` · `npm run test:browser` · `npm run test:slow` · `npm run test:engines` · `npm run build` · E2E 전체(잠금 안). 숫자를 STATUS 5절에.

### Task 5.5: PR·병합

- `git fetch origin && git rebase origin/main` → 푸시 → PR(본문 끝 Claude Code 줄) → `gh pr checks <번호> --watch` 초록 → 병합 직전 다시 `git rebase origin/main`(바뀌었으면 다시 검사) → `gh pr merge <번호> --merge`.

### Task 5.6: 배포(**사용자 승인 뒤에만**)

- `CLAUDE.md` 「배포」 절 그대로(메인 체크아웃). 스키마 변경 없음. 배포 뒤 두 계정으로 상대 고르기 → 반투명한 차 → 결과 판, 범위 밖 요청 빈 답, 함수 응답 압축 확인.
