# 온라인 기록판(1-b) 구현 계획

> **현재 상태 (2026-12-13)** — 1부(Task 1.1~1.8)·2부(Task 2.1~2.4)·3부(Task 3.1~3.8)·4부(Task 4.1~4.5)·5부(Task 5.1~5.8 — 붙인 화면까지 사용자 확인 완료)·6부 Task 6.1(E2E)·6.2(보조별 랩)·6.3(문서)·6.4(전체 검증 — 최종 리뷰 반영·기록 한 번 비우기 포함) 완료, SIM_VERSION 2. 메인 병합(2026-12-14 `bc4aa3d`)까지 끝. **다음은 계정 기록 구현**(로그인 필수 · 서버 원본 — 설계 [`2026-12-14-account-records-design.md`](2026-12-14-account-records-design.md), 계획은 다음 세션이 writing-plans로) → 6.5 배포(사용자 승인 대기, Neon 연결은 사용자가 Vercel에서). 이어 가는 법은 STATUS 4-1절. 아래 계획 코드와 달라진 점:
> - Task 1.1: `DMath`는 계획 코드가 아니라 FreeBSD msun 원문(`e_rem_pio2.c`·`k_sin.c` 등)을 그대로 옮겼다. 계획 코드에는 정확도 버그가 있었다(π/2 줄이기 세 단계를 늘 다 돈다 — 셋째 단계는 앞 단계 오차가 0일 때만 맞는다). FMA 없이 컴파일한 원본과 비트까지 같다.
> - Task 1.3: `track.ts`는 곡선 접선을 다시 정규화하지 않고(`tangent`가 이미 단위 벡터), 대략 길이는 곡선을 만들 때 지은 200칸 호 길이 표를 그대로 쓴다(`updateLengths(200)` 다시 부르지 않음).
> - Task 1.4: 지킴 시험은 정규식이 아니라 TypeScript 구문 트리로 본다(계획 정규식은 `DMath.sin`까지 잡고, 줄 주석 속 `/*`에 속았다). import는 tsconfig대로 풀어 따라가며 패키지 import·풀 수 없는 import·`Math` 별칭·꺼냄도 실패로 친다. `detMath.ts`도 검사한다.
>
> 2부에서 달라진 점:
> - Task 2.1: 금칙어는 부분 일치(`BANNED_LONG`)·낱말 전체(`BANNED_TOKENS`)에 더해, 금칙어를 품은 보통 낱말을 봐주는 `ALLOWED_PARTS`(cockpit·sussex·감자지존 등 — 그 낱말 안에 통째로 든 금칙어만)와 앞에 한글이 있을 때만 봐주는 `ALLOWED_TAILS`(자지존·자지구)를 둔다. sex·cock·dick·shit·nazi·rape·kkk는 부분 일치로 옮겼다. 낱말은 한글↔영문·소문자→대문자 경계로도 나눈다.
> - 숫자 읽기: 1은 i·l 둘 다, 9 → g. 한글에 붙은 숫자는 한국어로도 읽는다(시8 → 시팔, 18놈 → 십팔놈). 같은 글자를 셋 이상 늘여 쓴 것은 줄이고, 낱말 끝의 복수 s를 뗀 꼴도 본다.
> - `nickKey`는 닮은 글자를 접는다(l·1 → i, 0 → o — Ian/lan·B0B/BOB는 같은 이름). 보이는 이름은 친 그대로.
> - Task 2.2: 해시할 꼴 `normalizePassword`(NFC만)를 같이 둔다 — Task 3.2는 이것으로 변환한다.
> - Task 2.4: 911 GT3 RS는 S가 아니라 **A 등급**이다. `tsconfig.json`에 node 타입을 넣지 않고 `tsconfig.server.json`(node 타입, DOM 없음, `server`·`api`)을 따로 두어 `typecheck`가 함께 돈다. `src`·`lab`이 `server/`·`api/`를 가져오지 않는 것은 `server/boundary.test.ts`가 지킨다. `verifySubmission`은 요청 본문(`unknown`)을 받아 모양이 틀리면 `cell`·`decode`로 답한다.
>
> 3부(Task 3.1~3.8)에서 달라진 점:
> - 의존성: `@neondatabase/serverless` 1.2.2 · `@electric-sql/pglite` 0.6.3을 메인 체크아웃과 같이 쓰는 `node_modules`에 설치했다. 메인 체크아웃의 `package.json`에는 아직 없으니 병합 뒤 메인에서 `npm install`을 한 번 돌린다.
> - Task 3.1: 스키마는 `server/db/schema.ts`의 `SCHEMA` 문자열 한 곳(`schema.sql` 없음). `db.ts`에 고유 키 위반 도우미 `isUniqueViolation`(두 드라이버 다 오류의 `code`가 `23505`). 돌아오는 값은 INT·SMALLINT·DOUBLE PRECISION이 두 드라이버 다 number, TIMESTAMPTZ는 Date, BIGINT만 갈린다(Neon 글자, PGlite number) → `count(*)` 같은 값은 `::int`로 받는다. `records`에 CHECK(노면·등급·보조 단계·랩 > 0), 순위 인덱스는 `(sim_version, track_id, surface, player_id, lap_ms, submitted_at)`.
> - Task 3.2: 로그인 쿠키는 `SameSite=Strict`. 마지막 사용 시각을 새로 적을 때(하루 한 번) `renewSessionCookie(req, res)`로 쿠키도 다시 준다(붙이기는 Task 3.6), https 여부는 `isHttps(req)`. `verifyPassword`는 망가진 저장값·틀린 변수를 예외 없이 거짓으로 답한다.
> - Task 3.3: `limited`·`note` 대신 `hit(db, kind, subject)` 하나 — 먼저 적고 세어 참이면 막는다(세고 나서 적으면 동시에 온 요청이 함께 통과한다). 로그인은 `loginFail`(실패만) 대신 시도마다 scrypt 전에 두 번 센다: `login`((닉네임 키 + 주소 변환 값)당 15분 10번)·`loginNick`(닉네임 키당 15분 50번). Task 3.4 계획의 `limited`/`note` 순서는 이것으로 바꿔 읽는다. `ipSubject`는 소금이 16자보다 짧으면 예외, IPv6는 앞 64비트만(`::ffff:a.b.c.d`는 IPv4로).
> - Task 3.4: 한도를 세는 함수는 `ip`(접속 주소 변환 값)를 받는다 — `nickAvailable(db, raw, ip)`·`login(db, raw, pw, ip)`·`deleteAccount(db, token, pw, ip)`. 규칙(닉네임·비밀번호 길이)은 한도보다 먼저 DB 없이 본다(친 글자를 고치는 데 가입·확인 한도를 쓰지 않게). 로그인 한도는 scrypt 전에 `loginIp`(주소당 15분 100번) → `login`(닉네임+주소) → `loginNick`(닉네임) 순으로 세고, 앞에서 막히면 뒤는 세지 않는다(한 주소가 남의 로그인을 모든 주소에서 막지 못하게). 없는 닉네임도 가짜 변환 값(`DUMMY_HASH`, 실제 값과 같은 변수·길이 — 시험이 지킨다)과 맞춰 본다(응답 시간으로 가입 여부를 알 수 없게). 글자 종류·길이 규칙(`short`·`long`·`chars` — NUL·홑자모·공백 등)에 걸리는 이름은 DB에 묻지 않고 바로 `auth`(NUL은 Postgres가 받지 않아 500이었다) — 기호 자리·금칙어로는 거르지 않는다(금칙어가 늘어도 예전 이름은 들어와야). 계정 지우기도 scrypt 전에 로그인 한도를 쓰고, 비밀번호만 틀리면 `auth` + detail `password`(로그인이 풀린 것과 가른다). `me`는 `renewed`(하루 넘게 안 쓴 로그인을 지금으로 새로 적음 — 처리기가 쿠키를 다시 준다)를 함께 답하고, 365일 지난 열쇠는 그 문장에서 지운다(로그인할 때 그 선수의 만료 열쇠도). 한도 실패에 `retryAfterSec`(그 한도의 창 길이 — 위쪽 어림).
> - Task 3.5: 답 타입은 `src/online/types.ts`(`BoardRow`·`Board`·`SubmitAnswer` + `AccountAnswer`·`ApiErrorCode`). `getBoard`는 `sim`을 받지 않고 늘 지금 `SIM_VERSION`. `submitRecord(db, playerId, body: unknown)`. 올리기 한도는 선수당 한 시간 **100번**(로그인 뒤 차별 최고 최대 72개를 한꺼번에 올린다). 조작 기록은 받은 글자가 아니라 다시 인코딩한 표준 base64로 저장한다(`verifySubmission`이 `inputs`로 돌려준다). 디코더는 뒤에 남는 바이트를 보지 않아, 바이트 수가 `inputsByteLength(log)`(ghostCodec)와 다르면 `decode`로 거른다. `checkInputLog`는 변화 `MAX_CHANGES` 15,000개(넘으면 `order`)·복귀 `MAX_RECOVERS` 1,000번(넘으면 `recover`)까지 — 가장 큰 기록도 base64 약 585,000자로 `MAX_BODY` 600,000자 안에 든다(handlers.test.ts가 지킨다). 올리기 전 순위는 저장 문장 안의 CTE로 읽는다(같은 문장은 바뀌기 전 표를 본다 — 왕복 셋 → 둘). `Board.me`는 기록이 있으면 10위 안이어도 둔다(top의 같은 줄). 순위 문장은 `records_board` 인덱스를 쓴다(PGlite EXPLAIN: 칸 조건 Bitmap Index Scan → DISTINCT ON용 정렬, 한 칸 7,500줄 13ms). 검증을 건너뛰는 직접 넣기는 시험 파일 안 도우미(`put`)에만.
> - Task 3.6: `handle(route, req, deps | undefined)` — 준비물이 없으면 500 `server`. Origin은 공개 출처(`server/origin.ts`의 `publicOrigin` — `x-forwarded-proto`·`x-forwarded-host`·`host`의 첫 값, 없으면 요청 주소)와 같거나 `deps.allowedOrigins`(배포 `ALLOWED_ORIGINS`, 쉼표로 나눔 — 있으면 그 출처도 받는다)에 있어야 하고, 쿠키 Secure(`isHttps`)도 공개 출처로 본다. `content-length`가 상한을 넘으면 몸통을 읽지 않고 413. 로그의 오류 문장에서 `postgres(ql)://…`는 가린다. 가입·로그인에 성공하면 들고 온 옛 쿠키의 열쇠를 지운다. 로그아웃·지우기 답은 `OkAnswer`. 소금 최소 길이는 `limits.ts`의 `MIN_SALT` 하나. `limits(at)` 인덱스(한 시간 지난 줄 지우기). 오류 코드·상태는 `ApiErrorCode` 주석: 형식 415 `type` · 크기 413 `size` · JSON·모양 400 `body` · 주소 조건 400 `query` · cell·decode·조작 기록 검사 까닭은 400 + 그 코드 · unfinished만 422 `rejected` · 429에 `Retry-After`. 로그아웃은 몸통을 읽지 않는다. 모르는(만료된) 열쇠가 오면 쿠키를 지운다. `GET /api/nickname`은 쓸 수 없어도 200 `NickAnswer { available, problem? }`(규칙 위반은 첫 문제, 중복은 `taken`), 한도면 429. `env.ts`는 `depsFromEnv`(순수 — 시험) + `deploymentDeps`(성공만 기억, 모자라면 요청마다 로그 한 줄). Neon 드라이버는 접속 문자열을 첫 질의 때에야 보고 그 오류 문장에 접속 문자열(비밀번호 포함)을 싣는다 → `depsFromEnv`가 같은 규칙으로 먼저 거른다.
> - Task 3.7: `api/<경로>.ts` 일곱 개는 `export default { fetch: (req) => handle('<경로>', req, deploymentDeps()) }`(`deploymentDeps`는 동기라 await 없음). `vercel.json`에 `"regions": ["sin1"]`만 더했다(`functions` 설정은 두지 않는다 — 기본값으로 충분). `vercelEntries.test.ts`가 api/에 경로 파일만 있고 각 파일이 제 경로를 부르는지, `boundary.test.ts`가 api/에서 닿는 파일·패키지에 PGlite가 없고 패키지는 Neon 드라이버와 `node:`뿐인지 지킨다.
> - **배포 길 스파이크 결과**: `vercel build --prod --yes`(CLI 53.2.0, 메인의 `.vercel/project.json` 복사 — `nodeVersion`이 이미 `24.x`, `vercel pull` 없이 된다)는 `functions/api/<경로>.func`(nodejs24.x · arm64 · launcherType Nodejs)를 만들지만, Node 빌더는 TS를 파일마다 JS로 옮기기만 하고 묶지 않는다 — 확장자 없는 import·JSON import가 그대로 남아 진입 파일을 Node로 부르면 `ERR_MODULE_NOT_FOUND`(`…/board.func/server/http/env`). 그래서 계획의 대안을 썼다: **배포 빌드는 `npm run build:vercel`**(= `vercel build --prod --yes && node scripts/build/functions.mjs` — CLAUDE.md 배포 절에 반영, 빠뜨릴 수 없게 스크립트 하나로). `functions.mjs`는 각 `api/<경로>.ts`를 Vite SSR 빌드(rolldown, 패키지까지 한 파일 `index.mjs` + 소스 맵, `node:` 모듈만 밖, `envDir: false`로 .env 값을 굽지 않음)로 임시 폴더(`.vercel/functions-staging-*`)에 묶고, 새 Node 프로세스(30초 제한)로 불러 설정 없이 500 `{"error":"server"}`인지·PGlite가 없는지(소스 맵 원본 목록 + 코드의 패키지 경로·`pglite.wasm` 표식 — 주석 속 낱말은 보지 않는다) 모두 본 뒤에야 `.func`를 rename으로 바꿔 끼운다(`.vc-config.json`은 `handler`만 `index.mjs`로). 하나라도 틀리면 아무것도 바꾸지 않고 exit 1, 임시 폴더는 늘 지운다. 다시 돌려도 같은 결과. 함수 하나 = `index.mjs` 339KB(Neon 드라이버 146KB + server·src/sim) + 맵 642KB(경로는 저장소 기준), PGlite 없음. 가짜 `DATABASE_URL`로 부르면 Neon까지 실제로 묻고(인증 실패) 500 + 비밀번호 없는 로그 한 줄. `.vercel/output/static`에 `dev-assets` 없음. 크기는 함수 한도(압축 전 250MB) 한참 아래. 함수 개수는 7개 — 예전 Hobby 상한으로 알려진 12개 아래지만 지금 문서에서 수치를 찾지 못해 첫 배포 때 확인한다(넘으면 처리기 하나로 묶는다, 설계 3-1). Hobby는 지역을 하나만 고를 수 있다(sin1 하나 — 문서 확인).
> - **함수가 받는 `request.url`**: `http://all-out-gt.vercel.app/api/board?track=coast&surface=dry` — https가 아니다. @vercel/node의 웹 처리기 변환(`@edge-runtime/node-utils`의 `computeOrigin`: Host 머리글에 `:443`이 없으면 http)이 Host로 주소를 짓는다. 같은 변환기(`@vercel/node/dist/dev-server.mjs`)에 묶은 함수를 끼우고 앞단처럼 `host`·`x-forwarded-host`·`x-forwarded-proto: https`를 붙여 확인했다. Vercel은 `x-forwarded-proto`·`x-forwarded-host`를 붙이므로(문서) `publicOrigin`은 `https://all-out-gt.vercel.app`이 되어 Origin 확인·Secure 쿠키가 맞는다. 실제 배포 뒤 첫 POST가 403 origin이면 `ALLOWED_ORIGINS=https://all-out-gt.vercel.app`을 넣는다.
> - 주의: 워크트리에서 `vercel build`를 돌리면 설치 단계(npm install)가 심볼릭 링크 `node_modules`를 지우고 그 자리에 진짜 폴더로 새로 설치한다(메인의 `node_modules`는 그대로) → 배포는 메인 체크아웃에서만(CLAUDE.md 배포 절). 워크트리에서는 이미 있는 `.vercel/output`에 `node scripts/build/functions.mjs`만 다시 돌려 시험한다.
> - Task 3.8: `server/devApi.ts`(`devApi()` 플러그인, `vite.config.ts`에 등록). 처리기·PGlite는 첫 /api 요청 때 Vite의 `runnerImport`(8.3.5의 실험 API — 임시 모듈 실행기) 한 번으로 `server/devEntry.ts`(처리기 + `memoryDb` + `MAX_BODY`)를 불러 만든다(`lazyRuntime` — 동시에 와도 한 번, 실패하면 다음 요청에서 다시, 서버가 닫히면 DB를 닫는다). runnerImport는 불러온 뒤 실행기를 닫아, 거기서 닿는 서버 코드가 나중에 동적 `import()`를 부르면 'Vite module runner has been closed'로 실패한다(확인) → `boundary.test.ts`가 devEntry·api/에서 닿는 파일의 동적 `import()`를 막는다. 값으로 import하지 않는 까닭: 플러그인이 서버 코드를 값으로 import하면 설정 파일의 의존 파일이 되어 src/sim을 고칠 때마다 개발 서버가 통째로 다시 켜진다(확인 — 지금은 handlers·sim을 고쳐도 그대로, devApi.ts를 고칠 때만 다시 켜진다). 대신 서버 코드를 고치면 개발 서버를 다시 켜야 /api에 반영된다. 첫 요청 약 0.25초(개발)·0.7초(미리보기), 그 뒤 2ms. API를 부르지 않으면 PGlite·Neon 모듈을 불러오지도 않는다(불러오기 훅으로 확인). 개발 DB는 `.pglite/`(gitignore — 다시 켜도 남고, 서버가 닫힐 때 DB도 닫아 다시 켜질 때 같은 폴더를 두 번 열지 않는다), 미리보기는 메모리(켤 때마다 빈 DB). 소금은 `DEV_ONLY_SALT`. 몸통은 처리기가 읽을 때에야 읽는 스트림으로 넘겨, 처리기가 배포와 같은 순서(방법 405 → 출처 403 → 로그인 401 → 형식 415 → 알린 길이 413)로 먼저 거른다(검토 반영 — 처음에는 상한을 처리기 전에 봐서 다른 출처·로그인 없음에도 413이 먼저 났다). 길이를 알리지 않은(chunked) 몸통이 `MAX_BODY` 바이트를 넘으면 스트림을 끊고 처리기의 500 대신 413 size(처리기 로그 한 줄이 남는다) — 넘친 몸통은 끝까지 읽어 버린다(연결을 끊으면 아직 보내는 쪽이 ECONNRESET을 받아 413을 보지 못한다 — 시험이 가끔 깨졌다). Cookie 머리글이 여러 줄이면 "; "로 잇고, `new Request`가 받지 않는 방법(TRACE 등)은 405 method, 답은 몸통을 다 읽은 뒤 상태·머리글을 쓴다. 같은 `.pglite/`를 개발 서버 둘이 동시에 열면 안 된다(프로세스 사이 잠금 없음 — CLAUDE.md 함정). 모르는 경로는 DB를 띄우지 않고 404 `{ error: 'route' }`(개발 서버만 — 배포는 Vercel 404). Set-Cookie 여러 개는 `getSetCookie()`로 그대로. 개발 서버에서는 Vite CORS가 localhost 출처에 `Access-Control-Allow-Origin`을 붙인다(배포에는 없다). 설정 쪽 import는 확장자를 붙인다(`./server/devApi.ts` — Vite 8이 설정 파일의 확장자 없는 import를 경고한다. `tsconfig.node.json`에 `allowImportingTsExtensions`). `tsconfig.node.json`의 include에 `server`는 넣지 않았다(import를 따라 검사되고, server/는 tsconfig.server.json이 DOM 없이 검사한다). 배포 빌드(`dist`)는 그대로다(같은 해시 `index-ChP-yYk_.js`, 서버 문자열 없음).
> - 주의: 개발 서버·E2E(미리보기)에는 접속 주소 머리글이 없어 모든 요청이 한 대상(`unknown`)이다 → 가입 한도(한 시간 5번)에 걸릴 수 있다. 미리보기는 메모리 DB라 다시 켜면 한도도 풀리지만, 개발 서버(`.pglite/`)는 다시 켜도 한도 기록이 한 시간 남는다.
>
> 4부(Task 4.1~4.5)에서 달라진 점:
> - Task 4.1 `src/online/api.ts`: 실패 종류는 `ApiFailure`(types.ts의 서버 몸통 `ApiError`와 이름이 겹쳐서), 실패에 `detail?`·`retryAfterSec?`. `nickname` → `NickAnswer`, `signup`·`login`·`me` → `AccountAnswer`, `logout`·`deleteAccount` → `null`. `httpApi(base, fetchFn, timeoutMs = 15초)` — 제한 시간은 몸통 읽기까지, 요청 만들기는 try 밖(우리 쪽 버그는 offline으로 감추지 않고 던진다). 429 → limited(몸통 무관), 5xx → server, 나머지는 몸통의 error 코드로만(`FAILURE_OF: Record<ApiErrorCode, ApiFailure>`). 몸통에 코드 없는 401(앞단 HTML)은 auth가 아니라 server(잘못 로그아웃하지 않게). 400 cell·decode·LogProblem·422 → rejected, 400 body·query·403·405·413·415·404 → server.
> - Task 4.2 `src/online/account.ts` `AccountState(storage)`: `nickname`·`subscribe`·`set`·`clear`·`refresh(api)`(api를 인자로)·`listen(target)`·`stamp()`·`clearIf(stamp)`. 저장 꼴 `{"nickname":…}`, 모양이 틀린 값은 없는 것으로만 보고 지우지 않는다(옛 탭·새 탭 꼴이 다르면 서로 지운다). 세대 번호(set·clear 호출마다·우리 키 storage 이벤트·refresh 시작)로 늦은 답을 버린다. 알려진 한계: 다른 탭이 같은 닉네임으로 다시 로그인하면 storage 이벤트가 없어 이 탭의 늦은 auth가 지울 수 있다(드묾). `StorageChange`·`StorageEventSource`는 `src/save/store.ts`.
> - Task 4.3 `src/save/ghostStore.ts`: `carBest` 숫자 표를 `cars: Record<carId, CarBest>`로 바꿨다(`CarBest = { lapMs, sim, assists, inputs, upload: 'pending'|'done'|'rejected', olderMs? }` — `olderMs`와 「물리 버전이 높은 판이 이긴다」는 6부 `299350a`). **올림 상태는 기기 단위**(계정이 바뀌어도 이미 올린 기록은 다시 올리지 않는다 — 같은 PC를 쓰는 다른 사람 기록이 새 계정에 붙지 않게, 계정 지우기는 기록을 지우려는 뜻; 설계 2-2의 「로그인하면 이 기기 기록을 한꺼번에 올린다」는 아직 올리지 않은 것만). `pending(sim)` → `PendingUpload = CarBest & { trackId, surface, carId }`(칸 이름·차 id 순), `markUpload(ref, 'done'|'rejected')`(lapMs·inputs 둘 다 같을 때만, 상태는 앞으로만), `mergeSlots`(순수·대칭), `listen(target)`(App이 `ghosts.listen(window)`), `playbackOf(e)`. 저장 꼴 version 2(2보다 크면 쓰지 않음 — 처음에는 1-a 꼴 1도 옮겨 읽었지만 6부에서 옮기지 않고 빈 저장으로 읽게 바꿨다). 바꾸는 동작(submit·markUpload·discardBest) 맨 앞에서 저장소 최신을 합치고(submit은 비교 전에), 합친 결과가 저장소와 뜻이 다르면 쓴다(이벤트로 받았을 때도 — 옛 코드 탭이 덮어써도 되살린다). 풀 수 없는 best는 읽을 때 매번 풀어 거른다(기억을 두면 탭마다 판정이 달라 끝없이 서로 쓴다). 백업 키는 깨진 부분만 `{ parts: { "": 통째 | "칸" | "칸/best" | "칸/cars/차": 조각 } }`, setItem이 던지면 백업 키를 지우고 한 번 다시 쓴다(가득 찬 저장소는 수 MB). best를 낸 차는 best의 조작으로(옛 꼴 숫자를 `{ sim: 0, inputs: '' }`로 옮기던 코드는 6부에서 지웠다). `submit`이 풀 수 없는 기록도 던진다(ChallengeSession이 saved=false). 시험용 `src/save/ghostTestKit.ts`(`STILL_MOTION`).
> - Task 4.4 `src/online/uploader.ts`: `RankState`(`src/online/types.ts` — rank에 서버 랩 `lapMs`도), `uploadKey(ref)`, `submissionOf(r)`, `Uploader(api, store, account)` — `afterFinish(entry)`(저장소 `pending(SIM_VERSION)`에 그 판이 있을 때만 — 처음의 `afterFinish(entry, { carBest })`는 6부 `299350a`에서 바꿨다), `flush(first?: RunRef)`(결과 판의 판 먼저 — 이미 도는 drain도 다음 차례에), `onRank(fn)`. 올리기 전에 이 기기에서 풀기·바이트 길이·`checkInputLog`(걸리면 요청 없이 rejected — 몸통 상한 413에 걸릴 기록이 줄 맨 앞을 막지 않게). auth는 보낼 때와 계정 상태가 같을 때만 지우고(바뀌었고 지금 로그인이면 새 열쇠로 한 번 더), 같은 판을 동시에 두 번 보내지 않고, drain은 로그인 여부에만 묶이며 도는 중 불리면 끝난 뒤 한 번 더(onRank 구독자 안에서 부른 flush는 first만 — 늘 실패하는 판이 있으면 끝없이 돌던 회귀). 로그인 전 결승의 login은 onRank로 오지 않는다(afterFinish 답으로만). 서버 랩이 다르면 console.warn. Retry-After 타이머는 두지 않는다(다음 flush 계기: 시작·로그인·afterFinish 성공).
> - Task 4.5 새 `src/app/challengeRank.ts` `ChallengeRank`: `connect(uploader)`·`finish(…)`(→ `{ view: { …, online }, key, run }`, finish가 던지면 unsaved·올리지 않음)·`show`·`close`·`waiting()`(올라가지 않은 결과 판의 판 — login·failed·pending)·`loggedIn()`(login → pending으로 보임). 끝난 상태는 onRank 하나로만 받는다. Game: `connectUploader`, `onlineRun()`, `onlineLoggedIn()`, 결과 판이 사라지는 곳(`beginShow`·`showMenu`·`setKind('race')`)에서 close. Hud `setChallengeRank(state)` — 지금은 `data-rank`만(그리기는 5.5). App: `readonly api·account·uploader`, `account.listen(window)`, `syncOnline`을 `start()`에서 — **로그인을 기억할 때만** refresh → `.finally(flush)`(로그인 전 `/api/me` 401이 크로미움 콘솔 오류를 남겨 E2E가 깨진다. 대가: 기억이 없는데 쿠키가 살아 있으면 다시 로그인할 때까지 모른다). flush는 계정 구독에 묶지 않는다(다른 탭 로그인 이벤트로 모든 탭이 같이 올려 한도를 낭비).
> - 5부에서 볼 것: (5.4) 로그인·가입 성공 → `account.set` → `game.onlineLoggedIn()` + `uploader.flush(game.onlineRun())`. 결과 화면에서 계정 화면을 열 때 `backToMenu`/`showMenu`를 거치면 close로 결과 판 열쇠가 지워진다 — 거치지 않게. (5.5) 결과 화면이 순위 상태를 듣는 길(로그인 키는 로그인 전·올릴 판일 때만). `improved`여도 순위가 그대로이거나 내려갈 수 있다(다른 차의 내 기록이 더 빠름 · 그사이 남이 올림) — ▲뿐 아니라 그대로·▼도. 다른 탭에서 로그인하면 이 탭 결과 판은 login으로 남는다(정할 것).
> - 6부에서 볼 것: 서버 답 뒤 `markUpload`의 저장소 쓰기(가득 차면 수 MB)가 다음 판 카운트다운·주행 중에 떨어질 수 있다 → 사파리로 재고 보이면 주행 중에는 미룬다.
>
> 5부(Task 5.1~5.3)에서 달라진 점:
> - Task 5.1(`b0d1251`·`e4a25bf`): `focusNav.ts`에 `isTyping(e)`(글자 받는 input·textarea·contenteditable — 누르는 input 제외)·`isFieldKey(e)`(입력 중 Esc·Enter·Tab·↑↓ 말고는 칸에, IME 조합 중이면 모든 키를 칸에). Menu.onKey 맨 앞에서 isFieldKey면 빠진다(화면별 onKey에도 안 감). 입력 중 Enter는 화면이 안 받으면 preventDefault 없이 브라우저로. 전체 화면 F 리스너는 `fullscreen.ts`의 `listenFullscreenKeys(win, control)`(App이 붙임, isTyping 사용 — 체크 상자에선 F가 전체 화면, select는 안 막음). Game의 H·개발 키 1~7도 isTyping이면 건너뜀. 게임 입력의 `isEditable`(keyboard.ts)은 이보다 넓다.
> - Task 5.2·5.3(`8b8c85f`·`df27105`): 시안 `lab/leaderboard.html`(`?state=` — 없으면 목록, `&focus=`·`&tod=`·`&from=results|settings|board`·`&arrive=1`·`&delta=full|short`) + 배경 `lab/plates/*.jpg`(실제 게임에서 UI를 걷고 찍은 1600×900). **재사용 부품은 `src/ui/online/`**: `accountCard`·`accountRow`·`leaderboardView`(+`leaderboard.css`)·`rankLine` + 순수 뷰모델 `accountModel`·`boardModel`·`rankLineModel`(시험). 화면 안 자리 `.ol-card-place`·`.ol-lb-place`. 아직 메뉴·게임·ChallengeResult에 안 붙였다(5.5 — ChallengeResult 시각 줄 아래 RankLine, 5.7 — settings.ts가 「계정」 줄·설명 칸을 직접 받게). 스크린샷·찍는 스크립트는 워크트리의 gitignore 폴더 `e2e/output/leaderboard-shots/`(shots.mjs — 개발 서버 `npx vite --config vite.agent.config.ts --port 5199 --strictPort`, 경로가 스크래치로 박혀 있으니 `--out`을 준다. 모아 보기 `out/sheets/`).
> - UI/UX 검토(5.3)로 정한 것: 확인 칸 확정(「보기」 단추 버림 — 되찾을 수 없어 오타 한 번이 영구 잠김), 판 안 키캡 빼기(키는 조작 안내 줄만), 등급 딱지는 테두리 없는 넓은 글꼴 글자(키캡과 헷갈림 — A·S는 메뉴의 WASD 키)이고 S·A·B 탭에선 뺀다, ▼ 상태 없음(서버가 같은 문장에서 prevRank를 읽어 신기록이면 같거나 오름 — 내려감은 경합뿐, 숫자만), 「✓ 비밀번호가 같습니다」 없음(다를 때만), **주행 보조 0단계 이름을 모든 곳에서 「모두 켬」**(`ASSIST_CHOICES`), 결과 판 폭 고정 `max(320px, 420u)`, Enter = 다음 칸(다 맞으면 보내기, 할 일 없으면 안내 줄에서 Enter를 뺌), 닉네임 chars 문구 셋(낱자 · 띄어쓰기 · 그 밖)과 조합 중 확인 미루기(`nickCheckDue(…, composing)`), 순위 줄은 첫 기록·신기록 판에만(`showsRankLine(kind)` — 이 차로만 빠른 판·그 차로 첫 판은 전체 순위가 안 바뀌어 줄 없음, 올리기는 뒤에서), 순위 화면 Q/E로도 등급 탭, 문구 윤문(「기록을 확인하지 못해 순위에 올리지 않았습니다」·「새 버전이 나왔습니다. 새로 고침하고 다시 달려 주세요」·「비밀번호를 잊으면 되찾을 수 없습니다」·「다른 사람이 쓰고 있는 닉네임입니다」·계정 지우기 「<닉네임> 계정과 순위표에 올린 기록을 모두 지웁니다. 되돌릴 수 없습니다.」 + 「이 기기의 기록은 남습니다」·세그먼트도 「계정 만들기」). 버린 것: 탭 「전체」 → 「모든 차」(설계 1절, 보조 이름을 바꿔 겹침이 풀림), 첫 기록 판 안내 문장 줄이기(1-a 범위), 금·은·동(메뉴 규칙, gold ≈ caution), 로그아웃 두 번 누르기·인원 표시는 유지.
> - 5.4 규칙(`accountModel.ts` 머리 주석): 「로그인」으로 열면 이 기기에서 로그인한 적이 있으면 로그인 탭 + 닉네임 미리 채움(마지막 닉네임을 로그아웃 뒤에도 기억해야 한다 — AccountState에 따로), 처음이면 계정 만들기 탭, 첫 포커스는 빈 칸. 카드가 열린 동안 입력칸 밖 ⌫는 아무 일도 안 하고 닫기는 Esc만. 입력칸은 `.k-f`(FocusScope), `<form>`이면 submit에서 반드시 preventDefault(안 하면 GET으로 게임이 새로 고침), Enter 보내기는 form submit에 맡기는 편이 IME에 브라우저마다 맞다. 크롬·사파리에서 한글 닉네임 손 확인. CLAUDE.md 조작키 절에 「글을 쓰는 칸에서는 Esc·Enter·Tab·↑↓만 메뉴가 받는다」.
> - 5.6 규칙: 1280 이하에서 순위 판이 메뉴 차를 가린다 → 순위 화면 전용 카메라 구도(menuStage — 차를 뒤로 또는 오른쪽 화면 밖으로 반쯤). 5.5: short 안의 순위 구르기가 결과 판 「차이」 숫자 연출과 끝 무렵 겹칠 수 있다 — 거슬리면 구르기 시작을 늦춘다.
> - **사용자 시안 확인(2026-12-13, `fa6ab53`·`ab41807`)**: ① 순위 오름 표기는 **B안 「37위 → 12위 ▲25」**(검토 추천 short를 버림 — 들어오는 연출은 유지). ② 결과 판 왼쪽 이름표(이번·이전 최고·차이·전체 순위·인원)를 살짝 더 잘 보이게(흰 .8, 17u, 인원 14px — 1-a 결과 판 이름표도 함께). ③ 로그인 뒤 결과 화면 L = **「L 전체 순위」**(그 코스 순위 화면, 로그인 전·로그인을 권하는 판에서만 「L 로그인」). ④ **1·2·3위 금·은·동 메달은 전체 순위 화면에만**(검토의 「금·은·동 안 씀」을 뒤집음 — `src/ui/online/medal.ts`·`medal.css`, 토큰 `--medal-gold #d4af37`·`--medal-silver`·`--medal-bronze`는 메뉴 금색 금지의 예외). 다시 정함(같은 날, `ab3b57a`·`7a23aab`): 결과 판 순위 줄에는 메달을 두지 않는다. 메달은 숫자와 겹치지 않게 **오른쪽 맞춤 순위 숫자의 왼쪽**에 두고(닉네임 왼쪽 안은 디자인 검토에서 버림 — 4위부터 숫자와 이름 사이에 구멍이 생기고 칭호처럼 읽힌다), 모양은 Lucide `medal`·Fluent Emoji 실루엣을 참고한 **V자 회색 끈 + 금속 원판 + 짙은 별** SVG(금속을 섞은 금 끈은 올리브색이 돼 버림, 원판 안 고리·별 그림자는 1024에서 뭉개져 뺌). 1~3위 숫자는 흰색. ⑤ **순위 화면 주행 보조 열 삭제**(설계 1절 「보조는 줄마다 표시만」을 바꿈 — 서버 `BoardRow.assists`는 그대로, 6.2 결과로 나눌지는 그대로 다시 묻는다; 판 940u → 840u). **사용자 최종 확인 완료(2026-12-13) — 이 모습 그대로 5.4부터 게임에 붙인다.**
> - Task 5.4(`21c5eeb`·`b8e36ee`·`ce81f26`): 새 `src/ui/menu/screens/account.ts`(css 없음 — 카드 css·`.ol-card-place` 그대로) + 시험 `account.browser.test.ts`. 여는 길은 `ctx.openAccount('login'|'delete')`(= public `Menu.openAccount`, 화면은 `ctx.accountIntent`로 읽는다) 하나 — `go`라 온 화면이 늘 이력에 있고, 결과 화면에서 열어도 `backToMenu`를 거치지 않는다. **PARENT 없음 — `menu.show('account')`로 띄우지 않는다**(이력이 없어 Esc가 갈 곳이 없다). 화면이 아는 것은 `MenuHandlers.online?: MenuOnline { api(nickname·signup·login·deleteAccount) · account · loggedIn }`뿐이고, 없으면 `openAccount`가 아무 일도 안 한다(로그인 전의 'delete'도). App의 `loggedIn` = `afterLogin`: `game.onlineLoggedIn()` → `uploader.flush(game.onlineRun())` 순서(시험). 마지막 닉네임은 `AccountState.lastNickname`(키 `LAST_NICK_KEY` = `apex-overdrive:last-nickname`) — 로그인·`refresh` 성공에 기억, 로그아웃·로그인 풀림에는 남고 `clear({ forget: true })`(계정 지우기)에만 잊는다. 닉네임 확인을 못 하면(offline·server·limited) `NickCheck` `unknown` — 규칙 안내 그대로, 보내기는 막지 않는다. 확인을 기다리는 닉네임으로는 Enter가 되돌아가지 않는다(`enterTarget`). 잠금(limited)은 탭마다 기억(`newLock`·`lockHolds`): `retryAfterSec`(없으면 60초) 동안, 로그인은 잠긴 닉네임(`nickKey`)일 때만, 계정 만들기·지우기는 시간만 — `releasesLock`은 여기로 접었다. 가입 때 서버의 taken·nick 거절은 단추 위 줄 대신 닉네임 칸에. 계정 지우기의 detail 없는 auth는 로그인 풀림(`signedOut`) → `clearIf(stamp)` 후 닫기(닫은 뒤 와도 반영). 보내는 중에 닫아도 늦게 온 성공은 계정 상태와 `loggedIn`에 반영하고 화면·메뉴는 건드리지 않는다. 성공 답의 닉네임이 비면 서버 오류. 미리 채운 마지막 닉네임 그대로 계정 만들기로 바꾸면 비운다(돌아오면 다시 채움). `<form>`은 쓰지 않는다 — Enter는 화면 onKey(`enterTarget`), 조합 확정 Enter는 `isFieldKey`(isComposing·keyCode 229)가 칸에 맡긴다. 입력칸 밖 ⌫는 onKey가 삼킨다. `FocusScope`는 글을 쓰는 칸에 있는 동안 마우스 올림으로 포커스를 옮기지 않는다(누르면 옮긴다 — 치던 비밀번호가 다른 칸·단추로 새지 않게). 크롬·사파리 한글 손 확인은 5.8에 남는다.
> - Task 5.5(`e445f30`·`f84349d`): 순위 줄은 `ChallengeResult`가 시각 줄들 바로 다음(안내 한 줄 위)에 `RankLine`으로 그린다 — 결과 판을 그릴 때마다 새로, 첫 상태는 `view.online`, 늦게 온 순위(`setRank`)는 줄만 바꾼다(루트 `data-rank`는 그대로 — 게임 전체 시험이 본다). 시안 `lab/leaderboard.ts`도 이 길로 바꿨다(`&arrive=<초>`, 확정 스크린샷과 픽셀이 같다). **연출 타이밍**: 신기록 판에서 순위가 차이 숫자의 1.5초 연출(0.35~1.85초) 중에 오면 겹쳤다(프레임으로 확인 — 0.5초에 오면 차이가 1.5배인 채로 큰 순위 숫자가 올라오고, 0.9초면 차이가 줄어드는 동안 올라온다) → 순위(rank)만 차이 연출이 끝나는 때에 숫자가 오르기 시작하게 그때까지 빈 막대를 둔다(가장 늦어도 결과 판 뒤 약 1.25초). 남은 시간은 차이 숫자의 `hud-cr-pop` 애니메이션에서 읽고(움직임 줄이기면 없어 바로), 오르기 시작까지의 지연은 `RANK_ROLL_DELAY_MS`(600 = rankLine.css `.ol-rank__now` — 시험이 같은지 본다). 결과 판의 첫 상태·숫자 없는 줄·첫 기록은 늦추지 않는다. 움직임 줄이기는 rankLine.css 그대로(challenge.css와 같은 「투명도만」 — 시험은 CDP로 흉내). L 규칙은 순수 함수 `rankLineModel.resultLKey(state, outcome, loggedIn)` → `'login' | 'board' | null`(로그인 전: login 상태 + 첫 기록·신기록만 login · 로그인: 결과 판이 있으면 어떤 판이든 board · 결과 판이 없으면 null). 결과 화면(`results.ts`)의 `L_ACTIONS`에는 login만 — **5.6은 `board: { label: '전체 순위', run: … }` 한 줄**. 결과 화면이 상태를 듣는 길: `MenuOnline.result()`(`ResultRank { outcome, state? }`)·`onResult(fn)` = App → `Game.onlineResult()`·`onOnlineResult()` → `ChallengeRank.result()`·`onChange()`(show·close·loggedIn·onRank 때 알림, 듣는 쪽이 던져도 남기기만 — 결승 뒤 갇히지 않게) + `account.subscribe`. L 칸이 바뀔 때만 `setPrompts`, 화면을 떠나면 끊는다. L도 키 반복 무시, ⌫·M·Enter·Esc·R 규칙 그대로. **다른 탭 로그인**: `AccountState` 알림에 바뀐 곳(`AccountChangeFrom` 'here' | 'otherTab')을 싣고, App `followOtherTabLogin`이 다른 탭의 로그인 + 이 탭 결과 판 login일 때만 `afterLogin`을 한 번 탄다(확인 중으로 바뀌어 다시 타지 않는다). 이 탭의 로그인(계정 화면 set = here)에는 타지 않아 계정 화면의 loggedIn과 겹치지 않는다. 실제 게임 확인: 자동 주행 판은 아날로그 조향이라 이 기기 검사(`mode`)에 걸려 `keepinputs`로도 올라가지 않는다 — 개발 서버에서 초기화 스크립트로 `AiDriver.prototype.update`를 `keyboardDriver`로 바꿔 끼우면(911이면 lapFixture와 같은 1:14.799) 서버 검증을 통과한다. 이렇게 로그인 전 → L → 로그인 → 확인 중 → 기록 없는 계정으로 「3위로 등장」, 기록 있는 계정이 더 빠른 차로 「2위 → 1위 ▲1」, 다른 탭 로그인(로그인 전 결과 판 → 순위)을 1280에서 찍었다(시안과 같음). 알려진 한계(받아들임): 다른 탭 로그인을 따라 탄 flush는 결과 판의 판만이 아니라 공유 저장소의 밀린 판 전체를 돈다 — 로그인한 탭의 flush와 같은 판들을 같이 보내 한도(선수당 한 시간 100번)를 낭비할 수 있고, 넘친 판은 「못 올림」으로 남았다가 다음 flush에 다시 오른다. 이 탭 결과 판의 판도 두 탭이 같이 보내 이 탭 답이 늦게 처리되면 이전 순위 = 순위라 오른 폭 연출을 잃는다. 두 탭이 열려 있고 이 탭이 로그인 전 결과 판일 때만이라 드물다 — Uploader에 첫 판만 보내는 길은 YAGNI로 보류. 로그인·계정 만들기 카드가 열린 채 다른 탭에서 로그인하면 카드를 닫는다(계정 알림의 otherTab — 이 탭의 set에는 그대로). **5.6 인계**: 「L 전체 순위」가 열 코스(트랙·노면)는 `ResultBoardState`가 아니라 Game의 지금 기록 도전 설정에서 읽는다(저장하지 못한 판에서도 맞게). UI/UX 검토는 붙인 화면 전체와 함께 5.8에서.
> - Task 5.6(`bf0a7e0`·`89ecae4`): 새 `src/ui/menu/screens/leaderboard.ts`(+`leaderboard.css` — 결과 판 감추기만, 판 css는 online 그대로)·`leaderboardModel.ts`(`boardQuery`·`stepTab`·`boardCourse`·`BOARD_TEXT`) + 시험. 여는 길은 `ctx.openLeaderboard(코스)`(= public `Menu.openLeaderboard`, 화면은 `ctx.boardCourse`로 읽는다 — 계정 화면과 같은 `go`, PARENT 없음, 온라인이 없으면 아무 일도 없다). 코스 타입은 `api.ts`의 `BoardCourse`(`BoardQuery`가 넓힌다), `MenuOnline.api`에 `board`, 새 `MenuOnline.challengeCourse()` = App → `Game.challengeCourse()` → `ChallengeSession.course`(기록 도전 중일 때만 — 결과 판이 아니라 이 판의 설정). 열 때마다 코스 객체를 새로 만들어, 보던 등급 탭은 그 객체에 묶어(WeakMap) 계정 화면에 갔다 돌아올 때만 남고 새로 열면 「전체」부터. 받은 탭은 그 화면 동안만 기억(성공한 답만 — 탭을 오가도 빈 막대로 깜빡이지 않게), 요청 차례로 늦은 옛 답을 버리고, 로그인 상태가 바뀌면(다른 탭) 기억을 버리고 지금 탭을 다시 묻는다. 탭 ←→(A·D)·Q/E는 끝에서 멈추고 포커스 판 없이 바로, 못 불러옴은 다시 불러오기에 포커스 + Enter·Space, 로그인 전 L → `openAccount('login')`(돌아오면 화면을 다시 그리며 새로 묻는다). 들어가는 L(공용 `boardPrompt`·`boardKey` — 「Esc 뒤로」 앞, 반복 입력 무시): 기록 도전 설정은 지금 고른 트랙 × 날씨의 노면(레이스 설정에는 없다), 기록 화면은 포커스한 기록 도전 줄의 트랙 × **지금 고른 날씨의 노면**(줄은 노면 세 칸을 한 줄로 가져 칸을 고를 수 없다 — 기록 도전 설정의 L과 같은 코스, 고른 트랙은 바꾸지 않는다, 시험 트랙 줄에는 없다), 결과 화면은 `L_ACTIONS.board`(코스를 모르면 L 없음). **배경 카메라**: `MENU_SHOTS.leaderboard`는 기록 화면과 같은 숏(넓은 창은 확정 시안 그대로 — 판 오른쪽에 차가 온전히 크게), 영역은 창 크기(CSS px)로 정한다 — `shotFor(화면, 폭, 높이)`가 `boardEdge`(leaderboard.css의 판 끝 공식 — 판이 최소 폭 710px에서 멈춰 1920 49% · 1280×720 61% · 1024×768 76%를 덮는다)보다 `boardGap` 0.02 오른쪽으로 영역 왼쪽 끝을 밀고, 민 폭의 `boardShrink` 0.37배만큼 영역을 줄인다(1280×720은 차가 거의 다, 1024×768은 3분의 2 남짓이 화면 안). Game의 resize가 `MenuStage.setViewport`로 넘겨 창 크기를 바꾸면 다음 프레임부터 따라간다(1920 → 1024 → 1920 찍어 확인). 판 끝 공식과 실제 판은 순위 화면 브라우저 시험이 1920·1280·1024에서 견준다. 상대 차는 세우지 않는다(`stageShowsRivals`). `Game.setMenuStage`는 메뉴 모드가 아니면(결과 화면 위의 계정·전체 순위) 구도·상대 차를 건드리지 않는다 — 결과 화면에서 열어도 결승 장면 그대로. 결과 화면에서 열면 기본 가림막 위 왼쪽 순위 판 · 가운데 차 · 오른쪽 결과 판(계정 화면과 같은 짜임), 폭 1200px 미만에서는 둘이 겹쳐 순위 화면 동안만 결과 판을 `visibility`로 감춘다(`:has` — Esc로 돌아오면 연출 없이 그대로). 1920·1280·1024에서 실제 게임(개발 서버 + 로컬 API, 기록 도전 설정·기록 화면·결과 화면에서 연 것, 로그인 전·후)을 찍어 시안과 같음을 확인했다. 성공 답인데 모양이 틀려 줄을 못 지으면 못 불러옴으로(빈 막대에 갇히지 않게). 노면 이름 `SURFACE_NAME`은 기록 화면과 같이 써서 `src/ui/copy.ts`로. 남은 것: 순위 화면에서 로그인하고 돌아오면 다시 묻지만 그사이 올리기(flush)가 끝나지 않았으면 내 줄이 아직 없을 수 있다(다시 열면 보인다). **5.8 UI/UX 검토에서 판단**: 기록 화면 L이 「지금 고른 날씨의 노면」을 여는 것 — 예: 젖은 노면 기록만 있는 사람이 맑음 상태에서 L을 누르면 자기 줄 없는 마른 노면 순위가 뜬다. 그 밖의 UI/UX 검토도 5.8에서.
> - Task 5.7(`102a3c3`·`25e0738`): `settings.ts`가 「계정」 줄(`AccountRow`)·설명 칸(`#mn-set-account`, 다른 줄과 같은 칸에 겹침)을 직접 그린다(온라인이 없으면 줄 없음 — 시안의 MutationObserver 덧붙이기는 버리고 `lab/leaderboard.ts`도 이 길로, 확정 스크린샷과 픽셀이 같다). 줄마다 `Row.describe(포커스한 칸)`, 안내 줄은 `settingsModel.accountPrompts`(바뀔 때만). 로그아웃 규칙은 `accountModel`의 `pressLogout`(한 번 → 확인, 두 번 → 보내기, 보내는 중 다시 눌러도·계정 지우기도 그대로)·`leaveLogout`(로그아웃 단추를 떠나면 취소)·`logoutOutcome`. **로그아웃 실패**: 성공·auth → `account.clear()`(마지막 닉네임은 남음), offline·server·limited → 로그인 그대로(열쇠가 살아 있을 수 있다 — 지우면 공용 PC에서 로그아웃했다고 믿고 떠난다) + 설명 칸 한 줄(주의 색, 「로그아웃하지 못했습니다. 인터넷 연결을 확인하고…」·「…잠시 뒤 다시 해 주세요.」), 단추에 그대로 있으면 확인 상태라 Enter 한 번에 다시 보낸다. 보내는 동안은 단추 바닥 진행 막대 + 「로그아웃하는 중입니다.」, 화면이 치워진 뒤 온 답은 성공만 계정 상태에. 줄은 `account.subscribe`로 다른 탭을 따라가고(dispose에서 끊음) 포커스한 단추가 숨으면 같은 줄의 보이는 단추로. 계정 화면에서 로그인·지우기에 성공하고 돌아오면 이력의 자리가 숨은 단추라 `FocusScope`가 같은 묶음의 받는 칸으로 옮긴다(로그인·로그아웃에 `data-nav-entry`). `MenuOnline.api`에 `logout`. 실제 게임 1920·1280·1024에서 로그인 → 확인 → 취소 → 로그아웃, 새 계정 하나로 로그아웃 실패·다른 탭·계정 지우기까지 찍어 시안과 같음을 확인(보내는 중 화면은 「로그아웃하는 중」 문구를 넣기 전에 찍은 것이라 문구는 시험으로만 확인 — 5.8에서 다시 찍는다). 보내는 사이 다른 탭이 로그인해도 성공 답이면 지운다(로그아웃 답이 같은 쿠키 저장소의 열쇠를 지운다 — 시험). **5.8 안건**: 실패 한 줄·보내는 중은 시안에 없던 모습, 실패 한 줄 + 확인 상태 조합(설명 칸은 실패 문장인데 빨간 띠·「Enter 로그아웃」이라 Enter 한 번에 다시 보낸다 — 두 번 누르기 규칙과 어긋나 보이지 않는지).
> - Task 5.8(`5b1dbe4`·`0d84dee`·`30eba67`·`c2431fd`·`52ee781`): 붙인 화면 흐름 전체를 실제 게임(개발 서버 + 로컬 API)에서 찍어 UI/UX 서브에이전트 검토 → 반영. **결과 위 순위 화면**: 모든 폭에서 결과 판을 감춘다(1200px 분기 삭제 — 결과 판 「4위로 등장」과 순위 판 내 줄이 같은 것을 두 번 보이고, 등급 탭을 바꾸면 서로 다른 순위 숫자가 한 화면에 뜨며, 10줄이면 판이 차를 덮는다). Esc로 돌아오면 연출 없이 그대로(visibility). 계정 카드 위에서는 그대로 둔다 — 결과 판이 로그인할 이유이고, 성공하면 그 자리에 순위가 든다(같은 것을 두 번 보이지 않는다). **순위 판 높이**: 표 자리(`.ol-lb__body`)를 늘 「열 이름 + 10줄 + ⋮ + 내 줄」로 고정(전역 `box-sizing: border-box` 기준 — 순위 화면 브라우저 시험도 `global.css`를 읽어 가장 긴 표와 같은 높이인지 본다) — 빈 막대·빈 순위표·못 불러옴·로그인 전도 같은 높이라 탭을 바꿔도 출렁이지 않는다(1280에서 표 자리 406px, 판 아래 끝 618px — 시안과 같음). `boardEdge`는 폭만 보아 그대로. **순위 줄 빈 틈**: 빈 막대 뒤에 온 순위(`setRank`)는 앞당긴 차례로 그린다(`RankLine.set(…, late)` → `data-late`: 인원·이전 순위 0초 · 화살표 0.08 · 새 순위 0.15초 = `RANK_LATE_ROLL_MS`(옛 `RANK_ROLL_DELAY_MS` 600 대신 — 시험이 css와 같은지 본다) · ▲ 0.55초). 신기록 늦춤은 그대로 「차이 연출이 끝나는 때에 구르기 시작」(그리기는 그 0.15초 전, 그때까지 빈 막대). 결과 판 첫 상태의 차례는 그대로이고, 결과 판이 막 떠 순위 줄이 아직 나타나기 전(줄의 들어오는 연출 0.36초 기다림 안)에 온 순위도 원래 차례(앞당기면 시각 줄보다 먼저 든다 — 줄 연출의 진행으로 판단). 프레임으로 빈 줄이 한 프레임 남짓(약 0.12초)으로 준 것을 확인. **기록 화면 L**: `leaderboardModel.recordsBoardCourse` — 지금 날씨의 노면에 이 기기의 기록이 있으면 그 노면, 없으면 기록 있는 첫 칸(마름 → 젖음 → 눈), 하나도 없으면 지금 날씨의 노면(기록 도전 설정의 L은 그대로 고른 노면). **순위 화면에서 로그인한 뒤 내 줄**: `MenuOnline.onUploaded`(App `uploadedCourses` — `uploader.onRank`의 순위 답 → 코스. `onRank` 알림에 그 판(`RunRef`)을 함께 싣는다) — 보고 있는 코스면 받아 둔 탭을 버리고 지금 탭을 한 번 더 묻는다(빈 막대 없이 보던 판을 둔 채, 실패하면 그대로, 같은 순위표면 다시 그리지 않고, 다르면 줄이 떠오르는 연출 없이 — `data-still`). **문구**: 로그아웃 실패 「…다시 눌러 주세요.」(실패 + 확인 상태 조합은 그대로 — 한 번 더 누르면 다시 보낸다는 것을 문구가 말한다), 계정 지우기 「되돌릴 수 없습니다.」를 다음 줄로(첫 문장 `text-wrap: balance`). **↑↓ 이름**: `MOVE_V`를 「항목」으로 — 계정 카드·기록 화면·메인·일시정지가 레이스 설정·설정과 같다(「이동」은 한 줄 안 단추의 ←→). **확인만**: 다른 탭 로그인으로 카드가 닫힌 직후 안내 줄이 안 보인 것은 결과 화면 안내 줄의 들어오는 연출(0.45초 기다림 + 0.4초) — 0.8초면 늘 보인다. **하지 않은 것**: 설정 배경의 「[」 선(차 앞 옆줄의 빈 그리드 칸)이 1280·1024에서 계정 줄 단추 옆에 붙는 것 — 차를 오른쪽·작게(카메라를 높게) 옮기면 1920·1280은 떨어지지만 1024×768(왼쪽 단이 화면의 46%)은 여전히 붙고, 그만큼 옮기는 것도 menuStage 지킴 시험(초광폭 2.33에서 같은 줄 앞차가 화면에 듦 · 세로 화면 거리 상한 · 기록 화면과 높이 0.8m 차이)을 깬다 → 순위 화면처럼 창 폭에 맞춰 구도를 미는 길(`shotFor`)이 필요해 보류. 다른 탭 로그인 경합(두 탭이 같은 판을 올려 「로 등장」을 잃음)은 5.5 메모의 알려진 한계 그대로 받아들인다. 받아들인 한계: `recordsBoardCourse`는 옛 꼴·옛 SIM_VERSION·거절된 기록도 「기록 있음」으로 쳐서 서버에 내 줄이 없는 순위를 열 수 있다(기록 화면에 보이는 시각과 맞춘 규칙). 판 높이 고정으로 세로 약 700px 미만 창(예: 1366×768 창 모드)에서는 판이 조작 안내 줄과 겹칠 수 있다(최소 1024×768 기준). 덧붙여 본 것(고치지 않음): 결과 화면이 떠 있는 동안 L 칸 이름이 바뀌면(다른 탭 로그인) 안내 줄 전체가 0.45초 사라졌다 다시 나타난다(`PromptBar.set`이 칸을 새로 지어 결과 화면의 들어오는 연출이 다시 돈다). **사용자에게 물을 것**: 결과 위 순위 화면의 ⌫ — 지금은 메뉴 공통 규칙대로 뒤로(결과 화면으로), 결과 화면처럼 다시 시작으로 할지(→ 6부 메모: 뒤로 그대로).
>
> 6부(Task 6.1~6.4)에서 정한 것·달라진 점:
> - **사용자 결정(2026-12-13)**: ① 붙인 화면(5.4~5.8) 스크린샷 모습은 그대로 좋다. ② 결과 화면에서 연 전체 순위 화면의 ⌫는 메뉴 공통 규칙대로 「뒤로」(결과 화면으로) 그대로 — 다시 시작으로 바꾸지 않는다. ③ 주행 보조: 순위표를 보조 단계로 나누지 않는다(설계 1절 유지). 보조 단계는 서버 기록(`BoardRow.assists`)에만 남고 화면에는 보이지 않는다(5부 ⑤ 그대로) — Task 6.2 측정(차이는 자세 제어 하나)을 보고 다시 확인. 화면 작업은 없다.
> - Task 6.1(`bae4fe3` · 검토 반영 `b8b8b2d`·`3b0246e`) `e2e/leaderboard.spec.ts` — 미리보기(4173, 메모리 PGlite)에서: ① 크로미움 — 설정 「계정」 줄 → 계정 만들기(키보드만) → 쿠키 `aog_session`(HttpOnly·Strict·경로 `/api`, http라 Secure 없음) → 그 쿠키를 실은 다른 출처 POST 403 `origin` → `page.request`로 `lapFixture.json` 올리기 200·1위 → 기록 도전 설정 L → 「마른 노면 · 1명」에 내 1위 줄, 탭 S 빈 표 · A 내 줄 · B 빈 표. ② 다른 출처·Origin 없는 가입·로그인·기록 POST 403, GET board 200. ③ `@smoke`(크로미움 + WebKit) 해안 × 눈 빈 순위표 + 로그인 안내, 같은 출처 POST는 출처 검사를 지난다. WebKit도 http://localhost에서 로그인 쿠키를 저장·전송한다(Secure는 https일 때만 붙이므로) — 계획의 「WebKit은 로그인 흐름을 뺀다」 걱정은 필요 없었다(그래도 스모크는 짧게 빈 순위표만). 검토 반영: 시험 계정 정리를 afterEach로(시간 초과로 끊기면 정리가 잘려 다음 실행이 1위가 아닌 2위로 실패했다), 가입 성공을 응답 상태로 판정(429면 가입 한도 안내), 올리기 전에 순위표가 비었는지 전제 확인. 함정: 미리보기 `/api`는 켤 때마다 빈 메모리 DB이고, 접속 주소 머리글이 없어 모든 요청이 한 대상이라 가입 한도(한 시간 5번)에 걸린다 — 같은 4173 서버로 여러 번 돌리지 말고 미리보기를 다시 켠다(CLAUDE.md 함정).
> - Task 6.2(`a4c76b3`·`cea96c5`·`bb0c668`) `src/sim/race/assistLaps.slow.test.ts`(보고용 — 단언하지 않는다): 표·해석은 STATUS 3-16절. 차는 뒷바퀴 굴림 셋(B 머스탱 GT500 · A 911 GT3 RS · S 812 컴페티치오네 — 계획의 「B·A·S 하나씩」을 자세 제어·접지 제어가 가장 크게 듣는 쪽으로). 운전자 버릇을 넷으로 나누려고 `keyboardDriver`에 선택 인자 `KeyboardStyle`(`corner` 굽이 비율 · `countersteer`)을 더했다 — 기본값이면 예전과 같아 고정본·기준값이 바이트까지 같다. 보조 0이 0.5% 넘게 빠른 칸 24/24였지만, 보조를 하나씩 켠 표로 보면 차이는 거의 모두 자세 제어가 키보드 조향의 요 흔들림을 잡아 준 몫이고 숙련자에게도 그런지는 각본으로 알 수 없어 사용자에게 물었다 → 결정 ③. 검토 반영: 완주 못 한 판을 차이 0으로 세던 계산(23/24 → 24/24), 미끄럼각은 초속 8m 넘을 때만, 카운터스티어 부호 시험을 vehicle의 조향 부호 규약에 묶기.
> - Task 6.3: STATUS 2절(결정)·3-16절·4절·4-1절, CLAUDE.md(구조·명령·함정·배포), 이 메모, 설계 메모, README 소개 한 줄.
> - **사용자 결정 ④(2026-12-13) — 이번 업데이트에서 한 번만 기존 기록을 모두 지운다**(「게임을 새로 시작한 느낌」, `47ff319`·`ec229c6`): 기록 도전 저장의 1-a 꼴(version 1)은 옮기지 않고 빈 저장으로 읽는다(옮기기 코드 삭제). 레이스 저장은 버전 3 — 그보다 옛 저장의 records(트랙별 최고 랩)·stats(통산)를 비운다(`store.ts` `RECORDS_SINCE`). 설정·last·seen·계정 키는 남긴다. 백업·알림 없음. 다음 물리 변경부터는 1-a대로 「업데이트 전 기록」(`CarBest.olderMs`).
> - Task 6.4 전체 검증(`ec229c6`): 숫자는 STATUS 5절(typecheck · unit 3018 · browser 828 · slow 132 · engines 15 · E2E 47 · build · 함수 묶기 7개 — 워크트리에서는 `node scripts/build/functions.mjs`만, `vercel build`는 6.5 때 메인에서). 리뷰 반영 전 첫 검증(`ea991e2`)도 같은 스위트 통과.
> - Task 6.4 최종 코드 리뷰: 보안 판정 「배포 가능, Critical 없음」. 반영 6건 — `02e4b50` 기록 올리기 접속 주소당 한도 `submitIp` 한 시간 300번(선수당 100번·검증보다 먼저 — 첫 로그인 한꺼번에 올리기 최대 72건 × 4) · `f591d93` scrypt N=2¹⁴ r=8 p=5(저장값이 변수를 적어 형식 그대로, `DUMMY_HASH` 다시 만듦) · `92fd0ff` 로그인·계정 지우기에서 가입할 수 없는 긴 비밀번호는 한도·scrypt 전에 auth(짧은 쪽은 일부러 거르지 않는다) · `1cb8f44` 로그인 한도 대상의 닉네임을 소금 섞은 변환 값으로(`nickSubject`) · `f49f3e7` 배포 쿠키 늘 Secure(`Deps.secureCookies`, 개발·미리보기는 https일 때만) · `c83e2e1` `build.spec`이 `dist`에 서버 코드 흔적이 없는지 검사. 반영하지 않음: `MAX_RECORD_TICKS` 줄이기(R-6 — 주소당 한도로 충분), Vercel 방화벽 규칙(배포 때 사용자가 정한다 — 6.5 확인 목록에 권장), 막힌 요청도 `hit`가 기록(「먼저 적고 센다」 설계 — 완화는 방화벽), PC방·통신사 공유 주소에서 가입 한 시간 5번(설계 결정 — 승인 때 사용자에게 알린다).
> - 옛 물리 차 기록 결함(`299350a`·`00d5432`, 검토 승인): 차별 최고를 물리 버전과 상관없이 시각으로만 견줘, 물리를 고친 뒤 옛 기록보다 느린 새 물리 판이 올라가지 않았다. 차 항목(올릴 판)은 물리 버전이 높은 판이 이기고, 옛 시각은 `CarBest.olderMs`로 화면 비교에만(`carShownMs`), 올릴지는 `Uploader.afterFinish(entry)`가 저장소 `pending(SIM_VERSION)`으로 정한다. 남은 한계(받아들임): 낮은 물리로 되돌리는 롤백 배포 때 높은 버전 항목이 그 차의 올리기를 막는다 · 같은 물리의 자동 주행 판이 더 빠르면 차 항목을 차지한다(전부터) · 다음에 물리를 고칠 때 새 물리 첫 판이 옛 기록보다 느리면 결과 판에 순위 줄이 없다(L로는 보인다 — 이번 배포는 ④로 해당 없음, 다음 물리 변경 때 다시 본다).
> 2026-12-14(메인 병합 뒤)에 정한 것·달라진 점:
> - 메인 병합 `bc4aa3d`: PR #8이 이 브랜치의 1부를 먼저 합쳐 기준점이 `76f07c9`로 당겨졌다 — `src/sim`·`SIM_VERSION`·기준 파일 영향 없음. 충돌 12개 양쪽 살림(`listenFullscreenKeys`에 셋째 인수 `toggle` — App이 F로 `StartFullscreen`도 취소, 시험 `171606f`). 검토에서 버린 것: `isTyping`이 main의 `SELECT` 제외를 잃음(화면에 `<select>` 없음) · `site/*.browser.test.ts`를 어느 묶음도 안 돎(그런 파일 없음).
> - 랜딩 저장 버전 규칙(`81d194f`·`7ecf60b`): 게임 판정과 똑같이 — 버전 없는 기록 도전 저장도 읽는다(게임이 늘 버전을 적어 실제로는 없다). 손상된 저장에서만 드러나는 옛 차이(문자열 records 등)는 버림.
> - Task 6.5 Step 3 `scripts/db/apply-schema.mjs` 완료(STATUS 4-1절에 명령). 검토 Critical(받은 파일을 무엇이든 지움) → 이름 `.env.schema`만. 버린 것: Vercel 머리말 확인(CLI가 바꾸면 못 씀) · 같은 이름 폴더일 때 안내 문장 · 손으로 쓴 따옴표 뒤 주석.
> - 랜딩 문구 · 용어 「랭킹」 통일(사용자 결정 — 게임 「전체 순위」도, `670c30d`·`1e573a7` 검토 전). 소식 한 줄 · FAQ에 초기화 문장은 넣지 않음(사용자). 버린 것: N 표시 겹침(3일 뒤 사라짐).
> - **계정 기록**(사용자 결정, 설계 문서): 로그인 전에는 레이스만·기록 없음, 기록 원본은 서버 + 계정별 사본, 레이스 기록도 서버(`race_results`), 가입 한도 브라우저 5 + 주소 30. 4부의 「올림 상태는 기기 단위」는 계정 단위로 바뀐다(손님 기록이 없어지므로).
> - 확인 필요: 개발 서버 자동 주행(`keepinputs`) 판이 서버에서 `unfinished`로 거절 — 키보드 판 확인 필수(설계 문서 7절).
> - 다음(STATUS 4-1절): 메인 병합 준비(랜딩 사이트 PR #5와 충돌 8개 파일, 합친 뒤 E2E `/play/`·랜딩 저장 버전 규칙 등) → 6.5. 6.5 Step 3의 `scripts/db/apply-schema.mjs`는 아직 없다(병합 전에 이 워크트리에서 만든다). 4부 메모의 「`markUpload` 저장소 쓰기가 주행 중에 일어나 멈추는지 사파리로 재기」는 아직 재지 않았다. 함수 묶기는 워크트리에서 `vercel build` 없이 이미 있는 `.vercel/output`에 `node scripts/build/functions.mjs`만 다시 돌린다(위 3부 메모의 「주의」 — 본문 6.4의 `vercel build`보다 우선).

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (또는 superpowers:subagent-driven-development) to implement this plan task-by-task.

**Goal:** 닉네임 + 비밀번호로 로그인한 선수가 기록 도전 기록을 자동으로 올리고, 서버가 같은 물리로 다시 달려 검증한 기록으로 코스별 전체 순위를 본다.

**Architecture:** (1) `src/sim`을 브라우저·서버 어디서나 비트까지 같은 결과를 내게 바꾼다(자체 결정론 수학 + 자체 Catmull-Rom). (2) 순수 규칙(`src/online` 공용 · `server/` 서버 전용)을 TDD로 짓고, DB는 `query(text, params)` 접점 하나(배포 Neon · 개발/시험 PGlite)로만 쓴다. (3) Vercel 함수(`api/*.ts`)는 `server/http`의 경로 처리기를 부르기만 한다. 개발·미리보기 서버는 Vite 플러그인이 같은 처리기로 `/api`를 받는다. (4) 브라우저는 `src/online`(API·계정·올리기)로 기록 도전 결과에 붙고, 새 화면은 시안 페이지에서 먼저 확정한다.

**Tech Stack:** TypeScript · Vite 8 · Vitest 5(unit·browser·slow + 새 `engines`) · Playwright 1.64 · `@neondatabase/serverless` 1.2.2 · `@electric-sql/pglite` 0.6.3 · Node `crypto.scrypt` · Vercel Functions(Web `fetch` 처리기).

**설계:** [`2026-12-12-online-leaderboard-design.md`](2026-12-12-online-leaderboard-design.md) — 절 번호는 이 문서를 가리킨다. 화면 문구·키는 설계 2절 + 시안 검토가 기준이다.

**규칙(전 작업 공통):**
- 작업 폴더: 워크트리 `.claude/worktrees/online-leaderboard`(브랜치 `feat/online-leaderboard`). 메인 체크아웃에서 작업하지 않는다.
- TDD: 시험 먼저 → 실패 확인 → 최소 구현 → 통과 → 커밋. 커밋은 한국어 `type: 요약`(명사형, 35자 이내), `git add`는 파일 하나씩, 본문 끝에 `Claude-Session` 줄.
- 물리에 닿는 변경은 `SIM_VERSION`을 올리고 기준 파일을 다시 만든다(CLAUDE.md 함정).
- 화면을 바꾼 작업은 스크린샷 + UI/UX 전문 서브에이전트 검토(비판적으로 반영, 버린 지적은 이유를 남김).
- 푸시·배포는 사용자 승인 뒤에만.

---

## 0단계 — 준비

### Task 0.1: 워크트리 개발 설정

**Files:**
- Create: `vite.agent.config.ts`(커밋하지 않음 — CLAUDE.md 함정의 서브에이전트 워크트리 규칙)

**Step 1:** 파일 작성

```ts
import { mergeConfig } from 'vite';
import base from './vite.config';

export default mergeConfig(base, {
  cacheDir: '.vite-agent-cache',
  server: { fs: { allow: ['/Users/baekkyunshin/Desktop/Racing'] } },
});
```

**Step 2:** `git status --short`에 `vite.agent.config.ts`가 보이면 `.git/info/exclude`에 `vite.agent.config.ts`와 `.vite-agent-cache`를 넣는다(저장소 `.gitignore`는 건드리지 않는다).

**Step 3:** `npm test` → 전부 통과(시작점 확인, 약 2000개).

---

## 1단계 — 브라우저 간 결정론 (설계 4절, R-2 · R-4)

### Task 1.1: 결정론 수학 `DMath`

**Files:**
- Create: `src/sim/math/detMath.ts`
- Test: `src/sim/math/detMath.test.ts`

**Step 1: 실패하는 시험**

```ts
import { describe, expect, it } from 'vitest';
import { DMath } from './detMath';

const f64 = new Float64Array(1);
const i64 = new BigInt64Array(f64.buffer);
/** 두 배정밀도 값 사이의 ulp 수(부호 넘는 경우 포함). */
function ulps(a: number, b: number): number {
  const ord = (x: number): bigint => {
    f64[0] = x;
    const v = i64[0]!;
    return v < 0n ? -(v & 0x7fffffffffffffffn) : v;
  };
  const d = ord(a) - ord(b);
  return Number(d < 0n ? -d : d);
}
function close(got: number, want: number, maxUlps: number, abs = 1e-17): boolean {
  if (Number.isNaN(want)) return Number.isNaN(got);
  if (got === want) return true;
  return ulps(got, want) <= maxUlps || Math.abs(got - want) <= abs;
}
/** 결정론적 표본(시드 고정 선형 합동). */
function samples(n: number, lo: number, hi: number): number[] {
  let s = 12345;
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    out.push(lo + ((hi - lo) * s) / 0xffffffff);
  }
  return out;
}

describe('DMath — Math와 거의 같은 값', () => {
  const cases: [string, (x: number) => number, (x: number) => number, number, number, number][] = [
    ['sin', DMath.sin, Math.sin, -60, 60, 2],
    ['cos', DMath.cos, Math.cos, -60, 60, 2],
    ['tan', DMath.tan, Math.tan, -1.5, 1.5, 4],
    ['atan', DMath.atan, Math.atan, -50, 50, 2],
    ['acos', DMath.acos, Math.acos, -1, 1, 2],
    ['exp', DMath.exp, Math.exp, -40, 40, 2],
    ['log', DMath.log, Math.log, 1e-6, 1e6, 2],
  ];
  for (const [name, mine, ref, lo, hi, tol] of cases) {
    it(`${name}: 표본 2만 개가 ${tol} ulp 안`, () => {
      for (const x of samples(20000, lo, hi)) expect(close(mine(x), ref(x), tol), `${name}(${x})`).toBe(true);
    });
  }
  it('atan2: 네 사분면 표본', () => {
    const ys = samples(200, -30, 30);
    const xs = samples(200, -30, 30).reverse();
    for (const y of ys) for (const x of xs) expect(close(DMath.atan2(y, x), Math.atan2(y, x), 2), `atan2(${y}, ${x})`).toBe(true);
  });
  it('pow: x ≥ 0, 흔한 지수에서 상대 1e-14 안', () => {
    for (const x of samples(2000, 0, 50)) {
      for (const y of [0.25, 0.5, 1.5, 2.4, 3, -1.2]) {
        const want = Math.pow(x, y);
        expect(Math.abs(DMath.pow(x, y) - want) <= Math.abs(want) * 1e-14 + 1e-300, `pow(${x}, ${y})`).toBe(true);
      }
    }
  });
  it('hypot2·hypot3', () => {
    expect(DMath.hypot2(3, 4)).toBe(5);
    expect(DMath.hypot3(2, 3, 6)).toBe(7);
  });
  it('특수값', () => {
    expect(DMath.sin(0)).toBe(0);
    expect(Object.is(DMath.sin(-0), -0)).toBe(true);
    expect(DMath.cos(0)).toBe(1);
    expect(DMath.sin(Infinity)).toBeNaN();
    expect(DMath.exp(0)).toBe(1);
    expect(DMath.exp(-Infinity)).toBe(0);
    expect(DMath.exp(Infinity)).toBe(Infinity);
    expect(DMath.log(1)).toBe(0);
    expect(DMath.log(0)).toBe(-Infinity);
    expect(DMath.log(-1)).toBeNaN();
    expect(DMath.acos(1)).toBe(0);
    expect(DMath.acos(-1)).toBe(Math.PI);
    expect(DMath.acos(2)).toBeNaN();
    expect(DMath.atan2(0, -1)).toBe(Math.PI);
    expect(DMath.atan2(-0, -1)).toBe(-Math.PI);
    expect(DMath.atan2(1, 0)).toBe(Math.PI / 2);
    expect(DMath.pow(2, 0)).toBe(1);
    expect(DMath.pow(0, 2)).toBe(0);
    expect(DMath.pow(-2, 3)).toBeCloseTo(-8, 12);
    expect(DMath.pow(-2, 0.5)).toBeNaN();
  });
});
```

**Step 2:** `npx vitest run --project unit src/sim/math/detMath.test.ts` → FAIL(모듈 없음).

**Step 3: 구현** — 알고리즘·계수는 FreeBSD msun(fdlibm 후손). 사칙연산·`Math.sqrt`·`Math.floor/round/trunc/abs`(IEEE 754가 정확한 결과를 정한다)와 DataView 비트 조작만 쓴다.

```ts
/**
 * 결정론 수학: Math의 초월 함수(sin·cos·atan2·exp·pow·hypot …)는 엔진(V8·JavaScriptCore·SpiderMonkey)마다 마지막 자리가 다를 수 있어,
 * 같은 조작 기록이 브라우저마다 다른 주행을 낸다(온라인 기록판 검증이 깨진다). 여기 함수는 사칙연산·Math.sqrt·반올림류(IEEE 754가 정확한
 * 반올림을 정한다)와 비트 조작만 써서 어느 엔진에서나 비트까지 같다. 정확도는 원래 함수와 1~2 ulp 안(주행감 그대로).
 * src/sim과 시뮬레이션이 부르는 코드는 Math.sin 등 대신 이것을 쓴다 — src/sim/math/detGuard.test.ts가 지킨다.
 *
 * 알고리즘·계수는 FreeBSD msun(fdlibm)에서 옮겼다:
 *   Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
 *   Developed at SunPro, a Sun Microsystems, Inc. business.
 *   Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved.
 */

const view = new DataView(new ArrayBuffer(8));
/** DataView 기본은 큰 끝(big-endian): 0번 = 상위 32비트. 플랫폼 바이트 순서와 무관하다. */
function highWord(x: number): number {
  view.setFloat64(0, x);
  return view.getInt32(0);
}
function lowWord(x: number): number {
  view.setFloat64(0, x);
  return view.getUint32(4);
}
function fromWords(hi: number, lo: number): number {
  view.setUint32(0, hi >>> 0);
  view.setUint32(4, lo >>> 0);
  return view.getFloat64(0);
}
function clearLow(x: number): number {
  view.setFloat64(0, x);
  view.setUint32(4, 0);
  return view.getFloat64(0);
}
const isNeg = (v: number): boolean => v < 0 || Object.is(v, -0);

// ── sin · cos ────────────────────────────────────────────────────────────
const S1 = -1.66666666666666324348e-1, S2 = 8.33333333332248946124e-3, S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6, S5 = -2.50507602534068634195e-8, S6 = 1.58969099521155010221e-10;
function kSin(x: number, y: number, iy: 0 | 1): number {
  const z = x * x;
  const w = z * z;
  const r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6);
  const v = z * x;
  if (iy === 0) return x + v * (S1 + z * r);
  return x - (z * (0.5 * y - v * r) - y - v * S1);
}
const C1 = 4.16666666666666019037e-2, C2 = -1.38888888888741095749e-3, C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7, C5 = 2.08757232129817482790e-9, C6 = -1.13596475577881948265e-11;
function kCos(x: number, y: number): number {
  const z = x * x;
  const w = z * z;
  const r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6));
  const hz = 0.5 * z;
  const v = 1 - hz;
  return v + (1 - v - hz + (z * r - x * y));
}

const PIO4 = 7.85398163397448278999e-1;
const INV_PIO2 = 6.36619772367581382433e-1;
/** π/2를 33비트씩 셋으로(첫 조각의 나머지 PIO2_1T = 6.077…e-11은 둘째 조각 PIO2_2 + PIO2_2T가 대신한다 — fdlibm과 같다). */
const PIO2_1 = 1.57079632673412561417;
const PIO2_2 = 6.07710050630396597660e-11, PIO2_2T = 2.02226624879595063154e-21;
const PIO2_3 = 2.02226624871116645580e-21, PIO2_3T = 8.47842766036889956997e-32;
const TAU = 6.283185307179586;
/** 줄인 값(y0 + y1 = x − n·π/2). remPio2가 쓴다. */
let remY0 = 0;
let remY1 = 0;
/**
 * x → n(사분면, 정수)과 나머지(remY0 + remY1, |·| ≲ π/4). Cody–Waite 세 번(π/2를 33비트씩 셋으로 나눔, 항상 세 번 다 돈다 — fdlibm은
 * 정밀도가 모자랄 때만 더 돈다. 늘 돌아도 결과는 같거나 낫다). |n| < 2^20에서 정확하다. 그보다 큰 x는 시뮬레이션에 나오지 않는다 —
 * 결정론만 지키려고 2π 배수를 먼저 뺀다(정확도는 떨어진다).
 */
function remPio2(x: number): number {
  if (Math.abs(x) > 1.6e6) x -= TAU * Math.round(x / TAU);
  const fn = Math.round(x * INV_PIO2);
  let r = x - fn * PIO2_1;
  let w = fn * PIO2_2;
  let t = r;
  r = t - w;
  w = fn * PIO2_2T - (t - r - w);
  t = r;
  w = fn * PIO2_3;
  r = t - w;
  w = fn * PIO2_3T - (t - r - w);
  remY0 = r - w;
  remY1 = r - remY0 - w;
  return fn;
}

function sin(x: number): number {
  const ax = Math.abs(x);
  if (ax <= PIO4) return ax < 7.450580596923828e-9 ? x : kSin(x, 0, 0);
  if (!Number.isFinite(x)) return NaN;
  switch (remPio2(x) & 3) {
    case 0:
      return kSin(remY0, remY1, 1);
    case 1:
      return kCos(remY0, remY1);
    case 2:
      return -kSin(remY0, remY1, 1);
    default:
      return -kCos(remY0, remY1);
  }
}

function cos(x: number): number {
  const ax = Math.abs(x);
  if (ax <= PIO4) return ax < 7.450580596923828e-9 ? 1 : kCos(x, 0);
  if (!Number.isFinite(x)) return NaN;
  switch (remPio2(x) & 3) {
    case 0:
      return kCos(remY0, remY1);
    case 1:
      return -kSin(remY0, remY1, 1);
    case 2:
      return -kCos(remY0, remY1);
    default:
      return kSin(remY0, remY1, 1);
  }
}

/** 시뮬레이션은 tan을 두 번만 쓴다 — sin/cos로 충분하다(4 ulp 안). */
function tan(x: number): number {
  return sin(x) / cos(x);
}

// ── atan · atan2 ─────────────────────────────────────────────────────────
const ATAN_HI = [4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, 1.57079632679489655800];
const ATAN_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.11111104054623557880e-1,
  9.09088713343650656196e-2, -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2,
  4.97687799461593236017e-2, -3.65315727442169155270e-2, 1.62858201153657823623e-2,
] as const;

function atan(x: number): number {
  if (Number.isNaN(x)) return x;
  const ax = Math.abs(x);
  if (ax >= 7.378697629483821e19) return x > 0 ? ATAN_HI[3]! + ATAN_LO[3]! : -ATAN_HI[3]! - ATAN_LO[3]!; // 2^66
  let id = -1;
  let v = x;
  if (ax < 0.4375) {
    if (ax < 7.450580596923828e-9) return x;
  } else if (ax < 1.1875) {
    if (ax < 0.6875) {
      id = 0;
      v = (2 * ax - 1) / (2 + ax);
    } else {
      id = 1;
      v = (ax - 1) / (ax + 1);
    }
  } else if (ax < 2.4375) {
    id = 2;
    v = (ax - 1.5) / (1 + 1.5 * ax);
  } else {
    id = 3;
    v = -1 / ax;
  }
  const z = v * v;
  const w = z * z;
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
  if (id < 0) return v - v * (s1 + s2);
  const r = ATAN_HI[id]! - (v * (s1 + s2) - ATAN_LO[id]! - v);
  return x < 0 ? -r : r;
}

const PI = 3.141592653589793116, PI_LO = 1.2246467991473531772e-16;
const PIO2 = 1.570796326794896558, PIO4_HI = 7.8539816339744827900e-1;

function atan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (x === 1) return atan(y);
  const m = (isNeg(y) ? 1 : 0) | (isNeg(x) ? 2 : 0);
  if (y === 0) return m === 2 ? PI : m === 3 ? -PI : y;
  if (x === 0) return m & 1 ? -PIO2 : PIO2;
  if (!Number.isFinite(x)) {
    if (!Number.isFinite(y)) return [PIO4_HI, -PIO4_HI, 3 * PIO4_HI, -3 * PIO4_HI][m]!;
    return [0, -0, PI, -PI][m]!;
  }
  if (!Number.isFinite(y)) return m & 1 ? -PIO2 : PIO2;
  const ratio = Math.abs(y / x);
  let z: number;
  let mm = m;
  if (ratio > 1.152921504606847e18) {
    // |y/x| > 2^60
    z = PIO2 + 0.5 * PI_LO;
    mm &= 1;
  } else if (m & 2 && ratio < 8.673617379884035e-19) z = 0; // x < 0 · |y/x| < 2^-60
  else z = atan(ratio);
  switch (mm) {
    case 0:
      return z;
    case 1:
      return -z;
    case 2:
      return PI - (z - PI_LO);
    default:
      return z - PI_LO - PI;
  }
}

// ── acos ─────────────────────────────────────────────────────────────────
const PIO2_HI = 1.57079632679489655800, PIO2_LO = 6.12323399573676603587e-17;
const PS0 = 1.66666666666666657415e-1, PS1 = -3.25565818622400915405e-1, PS2 = 2.01212532134862925881e-1;
const PS3 = -4.00555345006794114027e-2, PS4 = 7.91534994289814532176e-4, PS5 = 3.47933107596021167570e-5;
const QS1 = -2.40339491173441421878, QS2 = 2.02094576023350569471, QS3 = -6.88283971605453293030e-1, QS4 = 7.70381505559019352791e-2;
const pOf = (z: number): number => z * (PS0 + z * (PS1 + z * (PS2 + z * (PS3 + z * (PS4 + z * PS5)))));
const qOf = (z: number): number => 1 + z * (QS1 + z * (QS2 + z * (QS3 + z * QS4)));

function acos(x: number): number {
  const ax = Math.abs(x);
  if (ax >= 1) {
    if (ax === 1) return x > 0 ? 0 : PI + 2 * PIO2_LO;
    return NaN;
  }
  if (ax < 0.5) {
    if (ax <= 6.938893903907228e-18) return PIO2_HI + PIO2_LO; // 2^-57
    const z = x * x;
    const r = pOf(z) / qOf(z);
    return PIO2_HI - (x - (PIO2_LO - x * r));
  }
  if (x < 0) {
    const z = (1 + x) * 0.5;
    const s = Math.sqrt(z);
    const w = (pOf(z) / qOf(z)) * s - PIO2_LO;
    return PI - 2 * (s + w);
  }
  const z = (1 - x) * 0.5;
  const s = Math.sqrt(z);
  const df = clearLow(s);
  const c = (z - df * df) / (s + df);
  const w = (pOf(z) / qOf(z)) * s + c;
  return 2 * (df + w);
}

// ── exp · log · pow ──────────────────────────────────────────────────────
const LN2_HI = 6.93147180369123816490e-1, LN2_LO = 1.90821492927058770002e-10, INV_LN2 = 1.44269504088896338700;
const P1 = 1.66666666666666019037e-1, P2 = -2.77777777770155933842e-3, P3 = 6.61375632143793436117e-5;
const P4 = -1.65339022054652515390e-6, P5 = 4.13813679705723846039e-8;
/** 2^k(−1022 ≤ k ≤ 1023), 비트로 만든다(정확). */
const pow2 = (k: number): number => fromWords((k + 1023) << 20, 0);
function scale2(y: number, k: number): number {
  if (k > 1023) return y * pow2(1023) * pow2(k - 1023);
  if (k < -1022) return y * pow2(k + 1000) * pow2(-1000);
  return y * pow2(k);
}

function exp(x: number): number {
  if (Number.isNaN(x)) return x;
  if (x > 7.09782712893383973096e2) return Infinity;
  if (x < -7.45133219101941108420e2) return 0;
  const ax = Math.abs(x);
  let hi = 0;
  let lo = 0;
  let k = 0;
  let r = x;
  if (ax > 3.46573590279972643113e-1) {
    if (ax < 1.03972077083991796413) {
      if (x > 0) {
        hi = x - LN2_HI;
        lo = LN2_LO;
        k = 1;
      } else {
        hi = x + LN2_HI;
        lo = -LN2_LO;
        k = -1;
      }
    } else {
      k = Math.trunc(INV_LN2 * x + (x > 0 ? 0.5 : -0.5));
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    r = hi - lo;
  } else if (ax < 3.725290298461914e-9) {
    return 1 + x; // 2^-28
  }
  const t = r * r;
  const c = r - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - ((r * c) / (c - 2) - r);
  const y = 1 - (lo - (r * c) / (2 - c) - hi);
  return scale2(y, k);
}

const TWO54 = 1.8014398509481984e16;
const LG1 = 6.666666666666735130e-1, LG2 = 3.999999999940941908e-1, LG3 = 2.857142874366239149e-1;
const LG4 = 2.222219843214978396e-1, LG5 = 1.818357216161805012e-1, LG6 = 1.531383769920937332e-1, LG7 = 1.479819860511658591e-1;

function log(x: number): number {
  if (Number.isNaN(x) || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return x;
  let k = 0;
  let hx = highWord(x);
  if (hx < 0x00100000) {
    // 아주 작은 수(비정규): 2^54를 곱해 정규로
    k -= 54;
    x *= TWO54;
    hx = highWord(x);
  }
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  const i = (hx + 0x95f64) & 0x100000;
  x = fromWords(hx | (i ^ 0x3ff00000), lowWord(x)); // x 또는 x/2를 [√2/2, √2)로
  k += i >> 20;
  const f = x - 1;
  const dk = k;
  if ((0x000fffff & (2 + hx)) < 3) {
    // −2^-20 ≤ f < 2^-20
    if (f === 0) return k === 0 ? 0 : dk * LN2_HI + dk * LN2_LO;
    const R = f * f * (0.5 - 0.33333333333333333 * f);
    return k === 0 ? f - R : dk * LN2_HI - (R - dk * LN2_LO - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  const R = t2 + t1;
  if (((hx - 0x6147a) | (0x6b851 - hx)) > 0) {
    const hfsq = 0.5 * f * f;
    return k === 0 ? f - (hfsq - s * (hfsq + R)) : dk * LN2_HI - (hfsq - (s * (hfsq + R) + dk * LN2_LO) - f);
  }
  return k === 0 ? f - s * (f - R) : dk * LN2_HI - (s * (f - R) - dk * LN2_LO - f);
}

/**
 * x^y. 시뮬레이션은 x ≥ 0, 크지 않은 y로만 부른다 → exp(y·log x)(상대 오차 |y·log x|·2^-53 안팎).
 * 음수 x는 정수 y만(나머지 NaN). fdlibm pow의 모든 구석까지 따르지는 않는다.
 */
function pow(x: number, y: number): number {
  if (y === 0) return 1;
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (y === 1) return x;
  if (x === 1) return 1;
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (x < 0) {
    if (!Number.isInteger(y)) return NaN;
    const r = exp(y * log(-x));
    return y % 2 === 0 ? r : -r;
  }
  return exp(y * log(x));
}

/** Math.hypot은 엔진마다 계산법이 다르다 → 제곱합의 제곱근(시뮬레이션 값은 넘침 걱정이 없는 크기). */
const hypot2 = (a: number, b: number): number => Math.sqrt(a * a + b * b);
const hypot3 = (a: number, b: number, c: number): number => Math.sqrt(a * a + b * b + c * c);

export const DMath = { sin, cos, tan, atan, atan2, acos, exp, log, pow, hypot2, hypot3 } as const;
```

**Step 4:** 같은 명령 → PASS. 어느 함수가 허용 ulp를 넘으면 그 함수의 fdlibm 원문(FreeBSD `lib/msun/src/`의 `k_sin.c`·`k_cos.c`·`e_rem_pio2.c`·`s_atan.c`·`e_atan2.c`·`e_acos.c`·`e_exp.c`·`e_log.c`)과 한 줄씩 대조한다(옮길 때 괄호 순서가 가장 흔한 실수).

**Step 5:** `npm run typecheck` → 통과. 커밋 `feat: 결정론 수학 함수 추가`.

### Task 1.2: 결정론 Catmull-Rom 곡선

**Files:**
- Create: `src/sim/track/catmullRom.ts`
- Test: `src/sim/track/catmullRom.test.ts`

**Step 1: 실패하는 시험** — three의 곡선(지금 트랙이 쓰는 것)과 거의 같아야 한다(제곱근 둘 = pow(·, 0.25)라 마지막 자리만 다르다).

```ts
import { CatmullRomCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../data/tracks';
import { ClosedCentripetalCurve } from './catmullRom';

describe('ClosedCentripetalCurve — three CatmullRomCurve3(닫힘·centripetal)와 같은 곡선', () => {
  for (const def of TRACKS) {
    it(def.id, () => {
      const pts = def.layout.points.map((p) => ({ x: p.x, y: p.y ?? 0, z: p.z }));
      const ref = new CatmullRomCurve3(pts.map((p) => new Vector3(p.x, p.y, p.z)), true, 'centripetal');
      const mine = new ClosedCentripetalCurve(pts);
      const rough = ref.getLength();
      mine.updateLengths(200);
      expect(mine.length).toBeCloseTo(rough, 6);
      const div = Math.max(400, Math.ceil(rough * 4));
      ref.arcLengthDivisions = div;
      ref.updateArcLengths();
      mine.updateLengths(div);
      expect(mine.length).toBeCloseTo(ref.getLength(), 6);
      const p = { x: 0, y: 0, z: 0 };
      const tg = { x: 0, y: 0, z: 0 };
      for (let k = 0; k <= 500; k++) {
        const u = k / 500;
        const t = mine.uToT(u);
        expect(t).toBeCloseTo(ref.getUtoTmapping(u, 0), 9);
        mine.point(t, p);
        const q = ref.getPoint(t);
        expect(Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + Math.abs(p.z - q.z)).toBeLessThan(1e-9);
        mine.tangent(t, tg);
        const r = ref.getTangent(t);
        expect(Math.abs(tg.x - r.x) + Math.abs(tg.y - r.y) + Math.abs(tg.z - r.z)).toBeLessThan(1e-9);
      }
    });
  }
});
```

**Step 2:** `npx vitest run --project unit src/sim/track/catmullRom.test.ts` → FAIL.

**Step 3: 구현** (three r186 `CatmullRomCurve3.getPoint`·`Curve.getLengths`·`getUtoTmapping`·`getTangent`를 닫힌 centripetal만 옮긴다. `Math.pow(d², 0.25)` → `√√d²`)

```ts
/** 3차원 점(읽기·쓰기). */
export interface P3 {
  x: number;
  y: number;
  z: number;
}

const dist2 = (a: P3, b: P3): number => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
};
/** centripetal 매개 간격: |p − q|^0.5 = (d²)^0.25 = √√d²(IEEE 제곱근만 — 엔진마다 같다). */
const quarter = (d2: number): number => Math.sqrt(Math.sqrt(d2));

function cubic(x0: number, x1: number, x2: number, x3: number, dt0: number, dt1: number, dt2: number, s: number): number {
  let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
  let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
  t1 *= dt1;
  t2 *= dt1;
  const c2 = -3 * x1 + 3 * x2 - 2 * t1 - t2;
  const c3 = 2 * x1 - 2 * x2 + t1 + t2;
  const s2 = s * s;
  return x1 + t1 * s + c2 * s2 + c3 * s2 * s;
}

/**
 * 닫힌 centripetal Catmull-Rom 곡선: three r186 `CatmullRomCurve3(points, true, 'centripetal')`와 같은 식을 결정론 연산으로 옮긴 것
 * (트랙 표본이 브라우저·서버 어디서나 비트까지 같게 — 온라인 기록판 검증). 트랙 짓기(track.ts)만 쓴다.
 */
export class ClosedCentripetalCurve {
  private readonly pts: readonly P3[];
  private lengths: number[] = [0];

  constructor(points: readonly P3[]) {
    if (points.length < 4) throw new Error('곡선 제어점은 4개 이상이어야 합니다');
    this.pts = points;
  }

  /** 곡선 길이(마지막 updateLengths의 나눔 기준). */
  get length(): number {
    return this.lengths[this.lengths.length - 1]!;
  }

  /** t ∈ [0, 1] → 점. three `getPoint`과 같은 식. */
  point(t: number, out: P3): P3 {
    const pts = this.pts;
    const l = pts.length;
    const p = l * t;
    let i = Math.floor(p);
    const weight = p - i;
    i += i > 0 ? 0 : (Math.floor(Math.abs(i) / l) + 1) * l;
    const p0 = pts[(i - 1) % l]!;
    const p1 = pts[i % l]!;
    const p2 = pts[(i + 1) % l]!;
    const p3 = pts[(i + 2) % l]!;
    let dt0 = quarter(dist2(p0, p1));
    let dt1 = quarter(dist2(p1, p2));
    let dt2 = quarter(dist2(p2, p3));
    if (dt1 < 1e-4) dt1 = 1;
    if (dt0 < 1e-4) dt0 = dt1;
    if (dt2 < 1e-4) dt2 = dt1;
    out.x = cubic(p0.x, p1.x, p2.x, p3.x, dt0, dt1, dt2, weight);
    out.y = cubic(p0.y, p1.y, p2.y, p3.y, dt0, dt1, dt2, weight);
    out.z = cubic(p0.z, p1.z, p2.z, p3.z, dt0, dt1, dt2, weight);
    return out;
  }

  /** 호 길이 표(three `getLengths(divisions)`). */
  updateLengths(divisions: number): void {
    const cache = [0];
    let sum = 0;
    const last = this.point(0, { x: 0, y: 0, z: 0 });
    const cur = { x: 0, y: 0, z: 0 };
    for (let k = 1; k <= divisions; k++) {
      this.point(k / divisions, cur);
      sum += Math.sqrt(dist2(cur, last));
      cache.push(sum);
      last.x = cur.x;
      last.y = cur.y;
      last.z = cur.z;
    }
    this.lengths = cache;
  }

  /** 호 길이 비율 u → 매개변수 t(three `getUtoTmapping(u)`). */
  uToT(u: number): number {
    const arc = this.lengths;
    const il = arc.length;
    const target = u * arc[il - 1]!;
    let low = 0;
    let high = il - 1;
    while (low <= high) {
      const i = Math.floor(low + (high - low) / 2);
      const c = arc[i]! - target;
      if (c < 0) low = i + 1;
      else if (c > 0) high = i - 1;
      else {
        high = i;
        break;
      }
    }
    const i = high;
    if (arc[i] === target) return i / (il - 1);
    const before = arc[i]!;
    const after = arc[i + 1]!;
    return (i + (target - before) / (after - before)) / (il - 1);
  }

  /** 단위 접선(three `getTangent` — 앞뒤 0.0001 차분을 정규화). */
  tangent(t: number, out: P3): P3 {
    const a = this.point(Math.max(0, t - 0.0001), { x: 0, y: 0, z: 0 });
    const b = this.point(Math.min(1, t + 0.0001), { x: 0, y: 0, z: 0 });
    out.x = b.x - a.x;
    out.y = b.y - a.y;
    out.z = b.z - a.z;
    const inv = 1 / (Math.sqrt(out.x * out.x + out.y * out.y + out.z * out.z) || 1);
    out.x *= inv;
    out.y *= inv;
    out.z *= inv;
    return out;
  }
}
```

**Step 4:** PASS. **Step 5:** 커밋 `feat: 결정론 Catmull-Rom 곡선 추가`.

### Task 1.3: 시뮬레이션 전체를 결정론 수학으로

**Files:**
- Modify: `src/sim/track/track.ts`(three 곡선 → `ClosedCentripetalCurve`, `Vector3` → 평범한 객체, `Math.*` → `DMath.*`)
- Modify: `src/sim/**/*.ts`(시험 제외) 중 `Math.sin|cos|tan|atan|atan2|acos|exp|pow|hypot`를 쓰는 파일 전부
- Modify: `src/core/math.ts`(`damp`의 `Math.exp`), `src/input/steeringFilter.ts`(`Math.pow` 둘)
- Test: `src/sim/math/detGuard.test.ts`(Task 1.4가 지킨다)

**Step 1:** 바꿀 자리를 센다: `grep -rnE "Math\.(sin|cos|tan|atan2?|acos|asin|exp|log|pow|hypot|cbrt)" src/sim src/core/math.ts src/input/steeringFilter.ts --include=*.ts | grep -v "\.test\.ts"`. (계획 쓸 때 기준 sim: sin 25·cos 20·hypot 23·atan2 7·atan 5·tan 2·pow 1·exp 1·acos 1.)

**Step 2:** track.ts 곡선 부분을 바꾼다(지금 126~180행):

```ts
import { ClosedCentripetalCurve, type P3 } from './catmullRom';
import { DMath } from '../math/detMath';
// …
    const curve = new ClosedCentripetalCurve(pts.map((p) => ({ x: p.x, y: p.y ?? 0, z: p.z })));
    curve.updateLengths(200); // three 기본 나눔(대략 길이)
    const roughLength = curve.length;
    curve.updateLengths(Math.max(400, Math.ceil(roughLength * 4)));
    this.length = curve.length;
// …
    const pos: P3 = { x: 0, y: 0, z: 0 };
    const tan: P3 = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < n; i++) {
      const t = curve.uToT(i / n);
      this.controlParam[i] = t * pts.length;
      curve.point(t, pos);
      curve.tangent(t, tan);
      // (예전 코드는 three 접선을 한 번 더 normalize했다 — 단위 벡터라 같은 방향. 그대로 두려면 한 번 더 나눈다.)
```

`.normalize()` 재호출은 `const tl = DMath.hypot3(tan.x, tan.y, tan.z) || 1; tan.x /= tl; …`로 옮긴다(예전 동작 유지).

**Step 3:** 나머지 자리를 기계적으로 바꾼다: `Math.sin(` → `DMath.sin(` 등, `Math.hypot(a, b)` → `DMath.hypot2(a, b)`, 세 인자면 `hypot3`. 각 파일에 `import { DMath } from '<상대경로>/math/detMath';`. `src/core/math.ts`의 `damp`는 `DMath.exp`(렌더 카메라도 쓰지만 비용은 무시할 만하다), `steeringFilter.ts`는 `DMath.pow`.

**Step 4:** `npm run typecheck` → 통과. `npm test` → **물리 기준 시험 세 개만 실패해야 한다**: `simFingerprint.test.ts`(트랙 표본·보정값이 바뀜), `soloGolden.test.ts`(끝 상태가 바뀜) — 실패 문장이 「SIM_VERSION을 올리라」고 말한다. 그 밖의 실패는 옮기다 낸 실수다(괄호·인자 순서 확인).

**Step 5:** 커밋하지 않고 Task 1.4·1.5까지 간 뒤 함께 커밋한다(중간 상태는 기준 시험이 깨져 있다).

### Task 1.4: 금지 함수 지킴 시험

**Files:**
- Create: `src/sim/math/detGuard.test.ts`

**Step 1: 시험** — `src/sim`의 모든 비시험 파일 + 그 파일들이 (값으로) 가져오는 상대 경로 파일을 따라가며 금지 함수·three를 찾는다.

```ts
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SIM = join(SRC, 'sim');
/** 엔진마다 마지막 자리가 다를 수 있는 함수·연산(`**`는 Math.pow와 같다). */
const FORBIDDEN = /Math\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt)\b|[\w)\]]\s*\*\*\s*[\w(]/;

const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

/** 값으로 가져오는 상대 경로(import type·export type은 빼고). */
function valueImports(file: string, code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'"]*?from\s+'(\.[^']+)'/gm)) {
    const base = resolve(dirname(file), m[1]!);
    for (const cand of [`${base}.ts`, join(base, 'index.ts')]) {
      try {
        if (statSync(cand).isFile()) {
          out.push(cand);
          break;
        }
      } catch {
        // 없는 후보
      }
    }
  }
  return out;
}

describe('시뮬레이션 결정론 지킴', () => {
  it('src/sim과 그것이 부르는 코드에 엔진마다 다른 수학·three가 없다(DMath를 쓴다)', () => {
    const seen = new Set<string>();
    const queue = walk(SIM, []);
    const bad: string[] = [];
    while (queue.length) {
      const f = queue.pop()!;
      if (seen.has(f) || f.endsWith('detMath.ts')) continue;
      seen.add(f);
      const code = stripComments(readFileSync(f, 'utf8'));
      code.split('\n').forEach((line, k) => {
        if (FORBIDDEN.test(line)) bad.push(`${f.slice(SRC.length + 1)}:${k + 1}  ${line.trim()}`);
      });
      if (/from\s+'three'/.test(code)) bad.push(`${f.slice(SRC.length + 1)}: three 가져옴`);
      queue.push(...valueImports(f, code));
    }
    expect(bad, `DMath(src/sim/math/detMath.ts)로 바꾼다:\n${bad.join('\n')}`).toEqual([]);
  });
});
```

**Step 2:** `npx vitest run --project unit src/sim/math/detGuard.test.ts` → Task 1.3을 빠뜨린 자리가 있으면 그 줄들이 나온다. 하나씩 고친다. 시뮬레이션이 가져오는 `src/data/*`(예: `conditions.ts`의 sRGB `Math.pow`)가 걸리면: 그 값이 주행에 닿지 않아도 규칙을 단순하게 지키려고 `DMath.pow`로 바꾼다(예외 목록을 두지 않는다).

**Step 3:** PASS 확인.

### Task 1.5: `SIM_VERSION` 올리기와 기준 다시 만들기

**Files:**
- Modify: `src/sim/version.ts`(1 → 2)
- Regenerate: `src/sim/simFingerprint.json`, `src/sim/race/soloGolden.json`, `src/data/handlingMeta.json`

**Step 1:** `SIM_VERSION = 2`.
**Step 2:** `UPDATE_SIM_FINGERPRINT=1 UPDATE_SOLO_GOLDEN=1 npx vitest run --project unit src/sim/simFingerprint.test.ts src/sim/race/soloGolden.test.ts` → 다시 만듦.
**Step 3:** `UPDATE_HANDLING_META=1 npx vitest run --project slow src/data/handling.slow.test.ts`(약 10초). 차고 핸들링 스탯 숫자가 표시 반올림 안에서 그대로인지 `git diff src/data/handlingMeta.json`로 본다(바뀌면 마지막 자리 수준이어야 한다).
**Step 4:** `npm test` · `npm run test:slow` → 전부 통과. AI 완주 slow 시험이 흔들리면(결정론 수학 차이로 경계 사례가 바뀜) 원인을 본다 — 랩 시간 수십 ms 안의 차이는 정상.
**Step 5:** 커밋(파일 하나씩 add): `feat: 시뮬레이션 결정론 수학 적용`, 본문 「브라우저마다 다른 Math 초월 함수·three 곡선을 자체 구현으로 바꿔 온라인 기록판 검증이 엔진과 무관하게 같은 결과를 낸다. SIM_VERSION 2.」

### Task 1.6: 키보드 시험 운전자를 모듈로 + 한 바퀴 조작 고정본

**Files:**
- Create: `src/sim/ai/keyboardDriver.ts`(soloGolden.test.ts의 `keyboardDriver`와 상수를 옮긴다 — 시험 도구, 게임은 안 쓴다)
- Modify: `src/sim/race/soloGolden.test.ts`(옮긴 모듈을 가져온다 — 동작 그대로라 기준값이 바뀌지 않아야 한다)
- Create: `src/sim/race/lapFixture.slow.test.ts`, 생성물 `src/sim/race/lapFixture.json`
- Modify: `src/sim/versionGuard.ts`(`REGEN_BASELINES` 주석에 고정본 다시 만들기 명령을 덧붙인다)

**Step 1:** 운전자를 옮기고 `npx vitest run --project unit src/sim/race/soloGolden.test.ts` → PASS(기준값 그대로).

**Step 2: 고정본 생성 시험** — 해안 마른 노면, 911 GT3 RS, 보조 0, 키보드 운전자로 결승까지(최대 4분). 기록기(`GhostRecorder`)로 조작을 남긴다.

```ts
// src/sim/race/lapFixture.slow.test.ts (요지)
const UPDATE = process.env.UPDATE_LAP_FIXTURE === '1';
const KEY = { trackId: 'coast', carId: 'porsche-911-gt3-rs', surface: 'dry', assists: 0 } as const;
it('키보드 운전자 한 바퀴 조작 고정본이 지금 물리로 같은 랩을 낸다', () => {
  const start = soloStart(KEY);
  if (UPDATE) {
    const run = startSoloRun(start);
    const rec = new GhostRecorder();
    rec.begin(run);
    const drive = keyboardDriver(start.env.track, run.vehicle);
    const input = emptyInput();
    for (let t = 0; t < 4 * 60 * 120 && !run.finished; t++) {
      drive(t, input);
      const r = run.tick(input);
      rec.onTick(run, input, r);
    }
    expect(run.finished).toBe(true);
    writeFileSync(FILE, JSON.stringify({ sim: SIM_VERSION, ...KEY, lapMs: run.lapMs, inputs: toBase64(encodeInputs(rec.log())) }, null, 2) + '\n');
  }
  const fx = JSON.parse(readFileSync(FILE, 'utf8'));
  expect(fx.sim, `고정본이 옛 물리 — UPDATE_LAP_FIXTURE=1 npx vitest run --project slow src/sim/race/lapFixture.slow.test.ts`).toBe(SIM_VERSION);
  const run = replayLog(startSoloRun(soloStart(KEY)), decodeInputs(fromBase64(fx.inputs)));
  expect(run.lapMs).toBe(fx.lapMs);
});
```

(정확한 `onTick` 인자·`emptyInput`·`DriverInput.steerMode`는 `ghostRecorder.ts`·`soloGolden.test.ts`의 쓰는 법 그대로. 운전자가 해안을 못 돌면 도심·다른 차로 바꾸고 KEY를 맞춘다.)

**Step 3:** `UPDATE_LAP_FIXTURE=1 npx vitest run --project slow src/sim/race/lapFixture.slow.test.ts` → 파일 생성 → 다시 `npx vitest run --project slow src/sim/race/lapFixture.slow.test.ts` → PASS.
**Step 4:** 커밋 `test: 키보드 한 바퀴 조작 고정본 추가`.

### Task 1.7: 엔진 간 같은 결과 시험(`engines` 프로젝트)

**Files:**
- Modify: `vitest.config.ts`(새 프로젝트), `package.json`(`test:engines`)
- Create: `src/sim/determinism.engines.test.ts`, 생성물 `src/sim/determinism.golden.json`

**Step 1:** vitest 프로젝트 추가(unit 프로젝트도 `src/**/*.test.ts`라 이 파일을 Node에서 돈다):

```ts
{
  extends: true,
  test: {
    name: 'engines',
    include: ['src/**/*.engines.test.ts'],
    testTimeout: 120_000,
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      instances: [{ browser: 'chromium' }, { browser: 'webkit' }, { browser: 'firefox' }],
    },
  },
},
```

`package.json`: `"test:engines": "vitest run --project engines"`. `npx playwright install firefox webkit`로 지금 Playwright 버전에 맞는 브라우저를 받는다(이미 있으면 건너뜀). 엣지는 크롬과 같은 엔진(V8)이라 chromium이 함께 확인한다(설계 1절).

**Step 2: 시험** — 셋을 해시해 기준 파일과 비교한다: (a) DMath 표본 출력 비트, (b) 트랙 셋의 표본 배열 비트 + 차 12종 `calibrate` 결과, (c) 고정본 다시 달리기의 랩·끝 상태 비트. 해시 도우미는 `simFingerprint.test.ts`의 것을 `src/sim/fingerprint.ts`로 옮겨 함께 쓴다(그 시험은 옮긴 함수를 가져오게 고친다 — 지문 값이 그대로여야 한다). 기준 파일은 Node(unit)에서 `UPDATE_ENGINE_GOLDEN=1`일 때만 쓰고(브라우저엔 fs가 없다 — `typeof process` 확인), 브라우저 셋은 JSON을 `import`해 비교만 한다.

**Step 3:** `UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/sim/determinism.engines.test.ts` → 생성. `npm run test:engines` → 크로미움·WebKit·파이어폭스 모두 PASS. **하나라도 다르면** 그 엔진에서 다른 첫 값을 찾는 보조 시험(값 목록을 그대로 비교)으로 원인 함수를 좁힌다 — 남은 `Math.*`(지킴 시험의 정규식이 놓친 형태)나 `Float32Array` 변환 순서 차이가 흔하다.

**Step 4:** 커밋 `test: 엔진 간 결정론 시험 추가`.

### Task 1.8: 속도 확인

**Step 1:** 바꾸기 전 커밋(`main`)과 지금을 같은 조건으로 잰다: `npx vitest bench`가 없으면 slow 시험 하나로 — AI 7대 + 플레이어 `SoloRun` 1만 틱 시간을 각 5번, 중앙값. 기준: 늘어난 시간 10% 안. 넘으면 `DMath.sin/cos`를 한 번에 내는 `sincos`(같은 줄임을 나눠 씀)를 더하고 짝으로 부르는 자리를 바꾼다.
**Step 2:** 결과를 STATUS 메모용으로 적어 둔다(커밋 없음).

---

## 2단계 — 공용 규칙(브라우저·서버가 같이 쓴다)

### Task 2.1: 닉네임 규칙

**Files:**
- Create: `src/online/nickname.ts`, `src/online/bannedWords.ts`
- Test: `src/online/nickname.test.ts`

**Step 1: 실패하는 시험**

```ts
import { describe, expect, it } from 'vitest';
import { checkNick, nickKey } from './nickname';

describe('닉네임 규칙(설계 1절)', () => {
  it.each([
    ['김GT', undefined], ['drift_king', undefined], ['kim-gt', undefined], ['A1', undefined], ['가나다라마바사아자차카타', undefined],
    ['김', 'short'], [' 김 ', 'short'], ['가나다라마바사아자차카타파', 'long'],
    ['kim gt', 'chars'], ['kim.gt', 'chars'], ['ㅋㅋ', 'chars'], ['김😀', 'chars'],
    ['-kim', 'edge'], ['kim_', 'edge'], ['kim--gt', 'double'], ['kim-_gt', 'double'],
    ['admin', 'banned'], ['운영자', 'banned'], ['xfuckx', 'banned'], ['시-발', 'banned'], ['s1bal', 'banned'],
  ] as const)('%s → %s', (raw, want) => {
    expect(checkNick(raw)).toBe(want);
  });
  it('짧은 영어 금칙어는 낱말 전체일 때만(classic·sussex는 통과)', () => {
    expect(checkNick('classic')).toBeUndefined();
    expect(checkNick('sussex')).toBeUndefined();
    expect(checkNick('sex')).toBe('banned');
  });
  it('중복 키: NFC + 소문자, 앞뒤 공백 제거', () => {
    expect(nickKey('DriftKing')).toBe(nickKey(' driftking '));
    expect(nickKey('가')).toBe(nickKey('가')); // 풀어 쓴 자모 → 완성형
  });
});
```

**Step 2:** FAIL 확인(`npx vitest run --project unit src/online/nickname.test.ts`).

**Step 3: 구현**

```ts
// src/online/nickname.ts
import { BANNED_LONG, BANNED_TOKENS } from './bannedWords';

export const NICK_MIN = 2;
export const NICK_MAX = 12;
export type NickProblem = 'short' | 'long' | 'chars' | 'edge' | 'double' | 'banned';

/** 보이는 그대로 저장할 꼴: NFC + 앞뒤 공백 제거. */
export const normalizeNick = (raw: string): string => raw.normalize('NFC').trim();
/** 중복 검사 키(대소문자만 다른 이름은 같은 이름). */
export const nickKey = (raw: string): string => normalizeNick(raw).toLowerCase();

const ALLOWED = /^[가-힣A-Za-z0-9_-]+$/;
const LEET: Readonly<Record<string, string>> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b' };

function isBanned(nick: string): boolean {
  const lower = nick.toLowerCase();
  const joined = lower.replace(/[-_]/g, '');
  const leet = joined.replace(/[0-9]/g, (d) => LEET[d] ?? '');
  const noDigits = joined.replace(/[0-9]/g, '');
  const forms = [lower, joined, leet, noDigits];
  if (BANNED_LONG.some((w) => forms.some((f) => f.includes(w)))) return true;
  const tokens = lower.split(/[-_0-9]+/).filter(Boolean);
  return tokens.some((t) => BANNED_TOKENS.includes(t)) || BANNED_TOKENS.includes(leet) || BANNED_TOKENS.includes(noDigits);
}

export function checkNick(raw: string): NickProblem | undefined {
  const n = normalizeNick(raw);
  const len = [...n].length;
  if (len < NICK_MIN) return 'short';
  if (len > NICK_MAX) return 'long';
  if (!ALLOWED.test(n)) return 'chars';
  if (/^[-_]|[-_]$/.test(n)) return 'edge';
  if (/[-_]{2}/.test(n)) return 'double';
  if (isBanned(n)) return 'banned';
  return undefined;
}
```

`bannedWords.ts`: 직접 고른 목록(외부 목록을 가져오지 않는다 — 라이선스 걱정 없음). `BANNED_LONG`(부분 일치: 한국어 욕설·비하어·성적 낱말, 영어 4자 이상 욕설, 예약어 `admin`·`administrator`·`moderator`·`official`·`allout`·`운영자`·`관리자`·`운영진`·`공식`·`시스템`)과 `BANNED_TOKENS`(낱말 전체 일치: 영어 2~3자 — `sex`·`fag`·`gm`·`ass` 등). 오탐(시바견 등)이 생기면 그 낱말을 TOKENS로 옮긴다. 화면 문구(`NICK_PROBLEM_TEXT`)는 Task 5.2의 문구 윤문에서 정한다.

**Step 4:** PASS. **Step 5:** 커밋 `feat(온라인): 닉네임 규칙 추가`.

### Task 2.2: 비밀번호 길이 규칙(공용)

**Files:** Create `src/online/password.ts`, Test `src/online/password.test.ts`

```ts
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;
export type PasswordProblem = 'short' | 'long';
export function checkPassword(pw: string): PasswordProblem | undefined {
  const n = [...pw.normalize('NFC')].length;
  return n < PASSWORD_MIN ? 'short' : n > PASSWORD_MAX ? 'long' : undefined;
}
```

시험: 7자 short, 8자 통과, 64자 통과, 65자 long, 한글 8자 통과. TDD 순서대로, 커밋 `feat(온라인): 비밀번호 길이 규칙 추가`.

### Task 2.3: 조작 기록 검사 `checkInputLog` (R-1 · R-6)

**Files:**
- Create: `src/sim/race/inputLogCheck.ts`
- Test: `src/sim/race/inputLogCheck.test.ts`
- Modify: `src/sim/race/soloReplay.ts` 첫 주석의 「할 일(1-b)」을 「남이 보낸 기록은 먼저 `checkInputLog`」로

**Step 1: 시험** — 정상 기록(고정본 디코드)은 통과, 각 거절 사유를 하나씩:

```ts
const ok = (): InputLog => ({ ticks: 100, recovers: [], changes: [{ tick: 0, throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false, steerMode: 'keyboard' }] });
it('고정본(진짜 한 바퀴)은 통과', () => expect(checkInputLog(decodeInputs(fromBase64(fixture.inputs)))).toBeUndefined());
it.each([
  ['ticks', (l: InputLog) => { l.ticks = 0; }],
  ['ticks', (l: InputLog) => { l.ticks = MAX_RECORD_TICKS + 1; }],
  ['ticks', (l: InputLog) => { l.ticks = 1.5; }],
  ['empty', (l: InputLog) => { l.changes = []; }],
  ['empty', (l: InputLog) => { l.changes[0]!.tick = 3; }],
  ['order', (l: InputLog) => { l.changes.push({ ...l.changes[0]!, tick: 0 }); }],
  ['order', (l: InputLog) => { l.changes.push({ ...l.changes[0]!, tick: 100 }); }],
  ['mode', (l: InputLog) => { l.changes[0]!.steerMode = 'analog'; }],
  ['value', (l: InputLog) => { l.changes[0]!.throttle = 0.5; }],
  ['value', (l: InputLog) => { l.changes[0]!.steer = 0.3; }],
  ['value', (l: InputLog) => { l.changes[0]!.brake = NaN; }],
  ['recover', (l: InputLog) => { l.recovers = [5, 5]; }],
  ['recover', (l: InputLog) => { l.recovers = [100]; }],
] as const)('%s', (want, spoil) => { const l = ok(); spoil(l); expect(checkInputLog(l)).toBe(want); });
```

**Step 3: 구현**

```ts
import { MAX_RECORD_TICKS } from '../step';
import type { InputLog } from './ghostTypes';

export type LogProblem = 'ticks' | 'empty' | 'order' | 'mode' | 'value' | 'recover';

const isKey = (v: number, keys: readonly number[]): boolean => keys.includes(v);

/**
 * 남이 보낸 조작 기록을 다시 달리기 전에 본다(설계 3-3, R-1·R-6): 틱 수 한도, 첫 변화 0틱·순증가, 키보드 값만
 * (가속·제동 0/1, 조향 −1/0/1 — 다른 조향 방식은 조향 제한을 건너뛰어 부정행위 통로가 된다), 복귀 틱 순증가.
 */
export function checkInputLog(log: InputLog): LogProblem | undefined {
  if (!Number.isInteger(log.ticks) || log.ticks <= 0 || log.ticks > MAX_RECORD_TICKS) return 'ticks';
  if (log.changes.length === 0 || log.changes[0]!.tick !== 0) return 'empty';
  let prev = -1;
  for (const c of log.changes) {
    if (!Number.isInteger(c.tick) || c.tick <= prev || c.tick >= log.ticks) return 'order';
    prev = c.tick;
    if (c.steerMode !== 'keyboard') return 'mode';
    if (!isKey(c.throttle, [0, 1]) || !isKey(c.brake, [0, 1]) || !isKey(c.steer, [-1, 0, 1])) return 'value';
  }
  prev = -1;
  for (const r of log.recovers) {
    if (!Number.isInteger(r) || r <= prev || r >= log.ticks) return 'recover';
    prev = r;
  }
  return undefined;
}
```

**확인할 것:** 실제 키보드 판의 기록이 정말 0/1·−1/0/1만 갖는지 — `src/input/keyboard.ts`와 `GhostRecorder`가 무엇을 남기는지 읽고, 개발 서버에서 한 판 달린 기록(`apex-overdrive:ghosts`의 inputs)을 디코드해 값 집합을 본다. 다른 값(예: 첫 틱 전부 0이라 변화가 없는 경우의 처리)이 있으면 시험·규칙을 실제에 맞춘다.

커밋 `feat: 조작 기록 검사 추가`.

### Task 2.4: 기록 검증 `verifySubmission`

**Files:**
- Modify: `src/data/tracks/index.ts`(`isChallengeTrack(def)` 추가: `def.theme !== 'proving'`) · `src/ui/menu/screens/setupModel.ts`(`selectableTracks`가 그것을 쓴다)
- Create: `src/online/submission.ts`(브라우저·서버가 같이 쓰는 제출 모양) · `server/verify.ts`
- Test: `server/verify.test.ts`

```ts
// src/online/submission.ts
import type { Surface } from '../data/challenge';
import type { AssistLevel } from '../sim/vehicle/assistLevels';
export interface Submission {
  trackId: string;
  surface: Surface;
  carId: string;
  assists: AssistLevel;
  /** 기록할 때의 SIM_VERSION. */
  sim: number;
  /** base64(encodeInputs(조작 기록)). */
  inputs: string;
  /** 브라우저가 잰 랩(서버는 믿지 않고 비교 로그에만 쓴다). */
  clientLapMs?: number;
}
```

시험: (1) 고정본 → `{ ok: true, lapMs: 고정본 lapMs, carClass: 'S'(911의 등급 — cars.ts에서 확인) }`. (2) `clientLapMs: 1`(위조)여도 lapMs는 서버 값. (3) `sim: SIM_VERSION - 1` → `version`. (4) `trackId: 'proving'` → `cell`. (5) 모르는 차 → `cell`. (6) `assists: 3` → `cell`. (7) 깨진 base64 → `decode`. (8) 마지막 1000틱을 자른 기록(`ticks -= 1000`, 그 뒤 변화 제거) → `unfinished`. (9) 조향 0.5 → `value`.

```ts
// server/verify.ts
import { fromBase64 } from '../src/core/base64';
import { CARS } from '../src/data/cars';
import { SURFACES } from '../src/data/challenge';
import { isChallengeTrack, trackById } from '../src/data/tracks';
import type { Submission } from '../src/online/submission';
import { decodeInputs } from '../src/sim/race/ghostCodec';
import { checkInputLog, type LogProblem } from '../src/sim/race/inputLogCheck';
import { replayLog } from '../src/sim/race/soloReplay';
import { soloStart, startSoloRun } from '../src/sim/race/soloStart';
import { buildTrack, type Track } from '../src/sim/track/track';
import { isAssistLevel } from '../src/sim/vehicle/assistLevels';
import type { CarClass } from '../src/sim/vehicle/types';
import { SIM_VERSION } from '../src/sim/version';

export type VerifyResult = { ok: true; lapMs: number; carClass: CarClass } | { ok: false; reason: 'version' | 'cell' | 'decode' | 'unfinished' | LogProblem };

/** 함수 인스턴스가 재사용되는 동안(Fluid compute) 트랙을 한 번만 짓는다. */
const tracks = new Map<string, Track>();

export function verifySubmission(s: Submission): VerifyResult {
  if (s.sim !== SIM_VERSION) return { ok: false, reason: 'version' };
  const def = trackById(s.trackId);
  const car = CARS.find((c) => c.id === s.carId);
  if (!def || !isChallengeTrack(def) || !car || !SURFACES.includes(s.surface) || !isAssistLevel(s.assists)) return { ok: false, reason: 'cell' };
  let log;
  try {
    log = decodeInputs(fromBase64(s.inputs));
  } catch {
    return { ok: false, reason: 'decode' };
  }
  const problem = checkInputLog(log);
  if (problem) return { ok: false, reason: problem };
  let track = tracks.get(def.id);
  if (!track) tracks.set(def.id, (track = buildTrack(def.layout)));
  const run = replayLog(startSoloRun(soloStart({ trackId: def.id, carId: car.id, surface: s.surface, assists: s.assists }, track)), log);
  if (!run.finished || run.lapMs === undefined) return { ok: false, reason: 'unfinished' };
  return { ok: true, lapMs: run.lapMs, carClass: car.carClass };
}
```

`vitest.config.ts`의 unit `include`에 `server/**/*.test.ts`를 더한다(그래야 `npm test`가 돈다). `tsconfig.json` `include`에 `server`·`api`를 더하고 `types`에 `node`를 더한다(서버 파일이 `node:crypto`를 쓴다 — 브라우저 코드가 node 타입을 잘못 쓰는 것은 import 경로로만 막힌다는 점을 주석에). 커밋 `feat(서버): 기록 검증 추가`.

---

## 3단계 — 서버(DB · 인증 · 기록 · HTTP)

### Task 3.1: 의존성과 DB 접점

**Step 1:** `npm install --save-exact @neondatabase/serverless@1.2.2` · `npm install --save-exact --save-dev @electric-sql/pglite@0.6.3`.

**Files:**
- Create: `server/db/schema.sql`, `server/db/schema.ts`(SQL을 문자열로 — `import schema from './schema.sql?raw'`는 Vercel 함수 번들에서 안 되므로 TS 문자열 상수로 둔다), `server/db/db.ts`, `server/db/memory.ts`
- Test: `server/db/schema.test.ts`

```ts
// server/db/db.ts
import { neon } from '@neondatabase/serverless';
/** DB 접점 하나: 배포는 Neon(HTTP), 개발·시험은 PGlite. 한 문장 = 한 원자 작업(여러 단계는 CTE 한 문장으로). */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}
export function neonDb(url: string): Db {
  const sql = neon(url);
  return { query: async <T>(text: string, params: unknown[] = []) => (await sql.query(text, params)) as T[] };
}
```

```ts
// server/db/memory.ts (개발·시험 전용 — 배포 함수는 가져오지 않는다)
import { PGlite } from '@electric-sql/pglite';
import type { Db } from './db';
import { SCHEMA } from './schema';
export async function memoryDb(dataDir?: string): Promise<Db & { close(): Promise<void> }> {
  const pg = new PGlite(dataDir);
  await pg.exec(SCHEMA);
  return {
    query: async <T>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows,
    close: () => pg.close(),
  };
}
```

스키마(`SCHEMA`, 설계 3-4):

```sql
CREATE TABLE IF NOT EXISTS players (
  id SERIAL PRIMARY KEY,
  nickname TEXT NOT NULL,
  nickname_key TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_player ON sessions(player_id);
CREATE TABLE IF NOT EXISTS records (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  sim_version INT NOT NULL,
  track_id TEXT NOT NULL,
  surface TEXT NOT NULL,
  car_id TEXT NOT NULL,
  car_class TEXT NOT NULL,
  assists SMALLINT NOT NULL,
  lap_ms DOUBLE PRECISION NOT NULL,
  inputs TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (player_id, sim_version, track_id, surface, car_id)
);
CREATE INDEX IF NOT EXISTS records_board ON records(sim_version, track_id, surface, lap_ms);
CREATE TABLE IF NOT EXISTS limits (
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS limits_lookup ON limits(kind, subject, at);
```

시험: `memoryDb()` → 네 표에 넣고 읽기, `nickname_key` 중복 삽입이 오류(코드 `23505`)인지, 선수를 지우면 세션·기록도 지워지는지. 반환 타입(정수가 number로 오는지 — `SERIAL`·`::int`)을 여기서 확인한다. 커밋 `feat(서버): DB 스키마와 접점 추가`.

### Task 3.2: 비밀번호 변환 · 로그인 열쇠 · 쿠키

**Files:** Create `server/auth/password.ts`, `server/auth/token.ts` · Test 각각 `.test.ts`

```ts
// server/auth/password.ts
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const scrypt = (pw: string, salt: Buffer, len: number, o: ScryptOptions): Promise<Buffer> =>
  new Promise((ok, fail) => scryptCb(pw, salt, len, o, (e, key) => (e ? fail(e) : ok(key))));
const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** 비밀번호 → `scrypt$N$r$p$소금$값`(변수를 같이 적어 나중에 올릴 수 있다). 원문은 어디에도 남기지 않는다. */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw.normalize('NFC'), salt, 32, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, key] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await scrypt(pw.normalize('NFC'), Buffer.from(salt, 'base64'), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: PARAMS.maxmem });
  return got.length === want.length && timingSafeEqual(got, want);
}
```

시험: 같은 비밀번호 두 번 변환 → 값이 다르다(소금), 둘 다 verify 참, 틀린 비밀번호 거짓, 망가진 저장값 거짓, NFC 다른 꼴(풀어 쓴 한글)도 참.

```ts
// server/auth/token.ts
import { createHash, randomBytes } from 'node:crypto';
export const SESSION_COOKIE = 'aog_session';
const YEAR = 365 * 24 * 3600;
export const newToken = (): string => randomBytes(32).toString('base64url');
export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');
/** 스크립트가 읽을 수 없는 쿠키(HttpOnly). https면 Secure. 경로는 /api만. */
export function sessionCookie(token: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${YEAR}${secure ? '; Secure' : ''}`;
}
export function clearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/api; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}
export function readToken(req: Request): string | undefined {
  const raw = req.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === SESSION_COOKIE && v.length) return v.join('=') || undefined;
  }
  return undefined;
}
```

시험: 열쇠 43자 base64url·매번 다름, 해시 64자 hex, 쿠키 문자열(Secure 유무), `readToken`이 여러 쿠키 사이에서 찾는다. 커밋 `feat(서버): 비밀번호 변환과 로그인 열쇠 추가`.

### Task 3.3: 횟수 제한

**Files:** Create `server/limits.ts` · Test `server/limits.test.ts`(PGlite)

```ts
import type { Db } from './db/db';
export const LIMITS = {
  loginFail: { max: 10, windowSec: 15 * 60 },
  signup: { max: 5, windowSec: 3600 },
  nickCheck: { max: 120, windowSec: 3600 },
  submit: { max: 60, windowSec: 3600 },
} as const;
export type LimitKind = keyof typeof LIMITS;

/** 한도에 닿았는가(세기만 — 기록은 note가). 한 시간 지난 줄은 지운다(접속 주소 변환 값도 한 시간만 남는다 — 설계 3-5). */
export async function limited(db: Db, kind: LimitKind, subject: string): Promise<boolean> {
  await db.query(`DELETE FROM limits WHERE at < now() - interval '1 hour'`);
  const { max, windowSec } = LIMITS[kind];
  const [row] = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM limits WHERE kind = $1 AND subject = $2 AND at > now() - make_interval(secs => $3)`,
    [kind, subject, windowSec],
  );
  return (row?.n ?? 0) >= max;
}
export async function note(db: Db, kind: LimitKind, subject: string): Promise<void> {
  await db.query(`INSERT INTO limits (kind, subject) VALUES ($1, $2)`, [kind, subject]);
}
/** 접속 주소 → 비밀 소금을 섞은 변환 값(원래 주소는 남기지 않는다). */
export function ipSubject(req: Request, salt: string): string { /* x-forwarded-for 첫 값 → sha256(salt + ip) hex */ }
```

시험: 한도 −1번까지 거짓, 한도 번째 참, 다른 대상은 따로, `ipSubject`가 같은 주소엔 같은 값·소금이 다르면 다른 값. 커밋 `feat(서버): 횟수 제한 추가`.

### Task 3.4: 계정(가입·로그인·로그아웃·나·지우기·닉네임 확인)

**Files:** Create `server/accounts.ts` · Test `server/accounts.test.ts`(PGlite)

공개 함수(모두 `db`를 받는다):

```ts
export type AccountError = 'nick' | 'password' | 'taken' | 'auth' | 'limited';
export type Outcome<T> = { ok: true; value: T } | { ok: false; error: AccountError; detail?: string };

export async function nickAvailable(db: Db, raw: string): Promise<Outcome<{ nickname: string }>>; // 규칙(detail = NickProblem) · 중복
export async function signup(db: Db, raw: string, pw: string, ip: string): Promise<Outcome<{ nickname: string; token: string }>>;
export async function login(db: Db, raw: string, pw: string): Promise<Outcome<{ nickname: string; token: string }>>;
export async function logout(db: Db, token: string): Promise<void>;
export async function me(db: Db, token: string | undefined): Promise<{ playerId: number; nickname: string } | undefined>;
export async function deleteAccount(db: Db, token: string | undefined, pw: string): Promise<Outcome<null>>;
```

핵심 문장:
- 가입(선수 + 열쇠를 한 문장으로 — Neon HTTP는 대화형 트랜잭션이 없다):
  ```sql
  WITH p AS (INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ($1, $2, $3) RETURNING id)
  INSERT INTO sessions (token_hash, player_id) SELECT $4, id FROM p RETURNING player_id
  ```
  고유 키 위반(`23505`) → `taken`. 순서: `limited('signup', ip)` → `note` → 규칙 → 비밀번호 규칙 → 변환 → 문장.
- 로그인: `limited('loginFail', nickKey)`면 `limited` → 선수 찾기 → `verifyPassword` → 틀리면 `note('loginFail', nickKey)` 후 `auth`(닉네임 없음과 비밀번호 틀림을 같은 `auth`로 — 무엇이 틀렸는지 알려 주지 않는다) → 맞으면 새 열쇠 넣기.
- 나: `SELECT s.player_id, p.nickname, s.last_seen < now() - interval '1 day' AS stale FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.token_hash = $1 AND s.last_seen > now() - interval '365 days'` → `stale`이면 `UPDATE sessions SET last_seen = now() WHERE token_hash = $1`.
- 지우기: 나 → 비밀번호 확인 → `DELETE FROM players WHERE id = $1`(열쇠·기록은 CASCADE).

시험(흐름 그대로): 가입 → 같은 닉네임(대소문자만 다름) `taken` → 로그인 성공 → 틀린 비밀번호 10번 뒤엔 맞아도 `limited` → 로그아웃 뒤 `me` undefined → 지우기는 틀린 비밀번호면 `auth`, 맞으면 기록까지 사라짐 → `nickAvailable`: 규칙 위반은 `nick`+detail, 중복은 `taken`, 아니면 ok. 커밋 `feat(서버): 계정 기능 추가`.

### Task 3.5: 기록 올리기와 순위

**Files:** Create `server/records.ts` · Test `server/records.test.ts`(PGlite + 고정본)

```ts
export interface BoardRow { rank: number; nickname: string; lapMs: number; carId: string; assists: number; me: boolean }
export interface Board { top: BoardRow[]; me?: BoardRow; total: number }
export interface SubmitAnswer { lapMs: number; improved: boolean; rank: number; prevRank?: number; total: number }

export async function getBoard(db: Db, q: { sim: number; trackId: string; surface: string; carClass?: CarClass; playerId?: number }): Promise<Board>;
export async function submitRecord(db: Db, playerId: number, s: Submission): Promise<{ ok: true; value: SubmitAnswer } | { ok: false; reason: string }>;
```

순위 문장(설계 3-4 — 선수마다 가장 빠른 한 줄, 같은 시각이면 먼저 올린 사람):

```sql
WITH best AS (
  SELECT DISTINCT ON (r.player_id) r.player_id, r.car_id, r.assists, r.lap_ms, r.submitted_at
  FROM records r
  WHERE r.sim_version = $1 AND r.track_id = $2 AND r.surface = $3 AND ($4::text IS NULL OR r.car_class = $4)
  ORDER BY r.player_id, r.lap_ms, r.submitted_at
), ranked AS (
  SELECT b.*, p.nickname,
    (ROW_NUMBER() OVER (ORDER BY b.lap_ms, b.submitted_at, b.player_id))::int AS rank,
    (COUNT(*) OVER ())::int AS total
  FROM best b JOIN players p ON p.id = b.player_id
)
SELECT player_id, nickname, car_id, assists, lap_ms, rank, total FROM ranked
WHERE rank <= 10 OR player_id = $5 ORDER BY rank
```

올리기: `limited('submit', playerId)` → `note` → `verifySubmission` → 실패면 `{ ok: false, reason }`(브라우저 랩과 서버 랩이 다르면 `console.warn`으로 칸·두 값을 남긴다 — 결정론 버그 신호, 설계 2-5) → 올리기 전 전체 순위(`getBoard`의 me) → 저장:

```sql
INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
ON CONFLICT (player_id, sim_version, track_id, surface, car_id) DO UPDATE
SET car_class = EXCLUDED.car_class, assists = EXCLUDED.assists, lap_ms = EXCLUDED.lap_ms, inputs = EXCLUDED.inputs, submitted_at = clock_timestamp()
WHERE records.lap_ms > EXCLUDED.lap_ms
RETURNING 1
```

(돌아온 줄이 있으면 `improved`) → 올린 뒤 전체 순위 → 답.

시험: 선수 셋 가입 → 고정본 제출(셋 다 같은 랩이면 먼저 올린 순) → 1등 `rank 1, prevRank undefined` → 같은 기록 다시 → `improved false` → 등급 탭(`S`만) 걸러짐 → 11명 넘게 넣으면 top 10 + 내 줄 → 다른 `sim_version` 줄은 보이지 않음 → 제출 61번째 `limited`. 다른 랩을 만들려면 고정본 마지막 몇 틱의 조작을 바꾼 변형(결승 뒤라 랩은 같다)이 아니라, 직접 넣는 시험용 `insertRecordForTest`로 `lap_ms`만 다른 줄을 넣는다(검증 우회는 시험 도우미에만). 커밋 `feat(서버): 기록 올리기와 순위 추가`.

### Task 3.6: HTTP 처리기

**Files:** Create `server/http/handlers.ts`(경로 → 처리), `server/http/env.ts`(배포용 Db·소금 만들기) · Test `server/http/handlers.test.ts`(PGlite, `Request`를 직접 만들어 부른다)

```ts
export interface Deps { db: Db; ipSalt: string }
export type Route = 'signup' | 'login' | 'logout' | 'me' | 'nickname' | 'records' | 'board';
export async function handle(route: Route, req: Request, deps: Deps): Promise<Response>;
```

공통 규칙(설계 6절):
- GET 아닌 요청은 `Origin` 헤더가 요청 URL의 origin과 같아야 한다(아니면 403). 본문은 `content-type: application/json`만, 길이 600,000자 넘으면 413, JSON이 아니면 400.
- 답은 늘 JSON. 오류 몸통 `{ error: '<코드>', detail? }`. 코드 → 상태: `nick`·`password`·`cell`·`decode`·`value`… 400, `auth` 401, `taken` 409, `version` 409(`{ error: 'version' }` — 브라우저가 「새 버전」 안내), 검증 실패(`unfinished` 등) 422, `limited` 429.
- 열쇠는 쿠키로만(Task 3.2). 가입·로그인 답에 `Set-Cookie`, 로그아웃·지우기는 지움 쿠키. https 여부는 `new URL(req.url).protocol`.
- 경로별: `me`는 GET(나)·DELETE(지우기, 본문 `{ password }`), `nickname`은 GET `?name=`(ip 제한 `nickCheck`), `records` POST(로그인 필요), `board` GET `?track=&surface=&class=`(`class` 없으면 전체, 로그인했으면 내 줄 포함).

시험: 각 경로의 성공·실패를 하나씩 + 다른 Origin 403 + 큰 몸통 413 + 쿠키가 다음 요청에 쓰이는 흐름(가입 → 쿠키 → records POST → board GET에 me). 커밋 `feat(서버): HTTP 처리기 추가`.

### Task 3.7: Vercel 함수 파일과 배포 길 확인(스파이크)

**Files:** Create `api/signup.ts`, `api/login.ts`, `api/logout.ts`, `api/me.ts`, `api/nickname.ts`, `api/records.ts`, `api/board.ts` · Modify `vercel.json`(`regions`)

각 파일(예):

```ts
import { handle } from '../server/http/handlers';
import { deploymentDeps } from '../server/http/env';
export default { fetch: async (req: Request) => handle('signup', req, await deploymentDeps()) };
```

`server/http/env.ts`: `DATABASE_URL`(Neon)·`LIMIT_SALT`(무작위 비밀값) 환경 변수로 `neonDb`를 한 번만 만든다. 없으면 500 + 로그 한 줄.

`vercel.json`에 `"regions": ["sin1"]`(싱가포르 — Neon도 `aws-ap-southeast-1`로 만든다: 함수와 DB를 붙여 둬야 요청마다 여러 번 오가는 DB 왕복이 짧다. 한국에서 약 70ms). 

**스파이크(이 작업의 핵심):** 저장소는 `"type": "module"`이고 `src`는 확장자 없는 import를 쓴다. Vercel Node 런타임이 이것을 묶어(번들) 주는지 확인한다.
1. 메인 체크아웃의 `.vercel/project.json`을 워크트리로 복사(없으면 사용자에게 `vercel pull`을 부탁 — 로그인 필요).
2. `vercel build --prod --yes`(CLAUDE.md 배포 절의 Node 버전 함정 참고) → `.vercel/output/functions/api/board.func/`가 생기는지.
3. 그 안의 진입 파일을 Node로 불러 `fetch(new Request('http://x/api/board?track=coast&surface=dry'))`를 불러 본다(DATABASE_URL 없이 500이면 불러오기는 된 것). `ERR_MODULE_NOT_FOUND`가 나면 확장자 없는 import를 묶지 않은 것이다.
4. 안 되면 대안: `scripts/build/functions.mjs` — `vercel build` 뒤에 각 `api/*.ts`를 Vite(rolldown) SSR 빌드로 한 파일씩 묶어 `.vercel/output/functions/api/<이름>.func/`의 진입 파일을 바꿔 끼운다(`.vc-config.json`의 handler·runtime은 Vercel Build Output API 문서를 그때 확인 — `mcp__plugin_vercel_vercel__search_vercel_documentation`). CLAUDE.md 배포 명령 사이에 이 단계를 넣는다.
5. 결과(어느 길이 됐는지)를 STATUS 메모용으로 적는다.

커밋 `feat(서버): Vercel 함수 진입점 추가`.

### Task 3.8: 개발·미리보기 서버의 `/api`

**Files:** Create `server/devApi.ts`(Vite 플러그인) · Modify `vite.config.ts` · `tsconfig.node.json`(include에 `server` — 플러그인이 쓴다) · Test `server/devApi.test.ts`

```ts
import type { Plugin } from 'vite';
/** 개발(5173)·미리보기(4173) 서버가 /api/*를 배포와 같은 처리기로 받는다. DB는 PGlite: 개발은 `.pglite/`에 남기고(다시 켜도 계정 유지), 미리보기(E2E)는 메모리(매번 빈 DB). 배포 빌드 결과물에는 들어가지 않는다(서버 훅만 쓴다). */
export function devApi(): Plugin { /* configureServer · configurePreviewServer에서 미들웨어: Node req → Web Request(본문 읽기) → handle(route) → res에 상태·헤더(Set-Cookie 여러 개 포함)·몸통 */ }
```

`.gitignore`에 `.pglite`. 시험: 미들웨어 변환 함수(`toWebRequest`·`sendWebResponse`)를 단위로. 확인: `npm run dev` → `curl -s localhost:5173/api/board?track=coast\&surface=dry` → `{"top":[],"total":0}`. 커밋 `feat(서버): 개발 서버 API 연결 추가`.

---

## 4단계 — 브라우저 쪽(저장 · API · 계정 · 올리기)

### Task 4.1: API 클라이언트

**Files:** Create `src/online/api.ts` · Test `src/online/api.test.ts`(가짜 `fetch`)

```ts
export type ApiError = 'offline' | 'server' | 'version' | 'auth' | 'limited' | 'taken' | 'nick' | 'password' | 'rejected';
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError; detail?: string };
export interface Api {
  nickname(name: string): Promise<ApiResult<{ nickname: string }>>;
  signup(nickname: string, password: string): Promise<ApiResult<{ nickname: string }>>;
  login(nickname: string, password: string): Promise<ApiResult<{ nickname: string }>>;
  logout(): Promise<ApiResult<null>>;
  me(): Promise<ApiResult<{ nickname: string }>>;
  deleteAccount(password: string): Promise<ApiResult<null>>;
  submit(s: Submission): Promise<ApiResult<SubmitAnswer>>;
  board(q: { trackId: string; surface: Surface; carClass?: CarClass }): Promise<ApiResult<Board>>;
}
export function httpApi(base = '/api', fetchFn: typeof fetch = (...a) => fetch(...a)): Api;
```

`fetch`가 던지면 `offline`, 5xx `server`, 409+`version` `version`, 422 `rejected`. 응답 타입(`Board`·`SubmitAnswer`)은 `src/online/types.ts`에 두고 서버(`server/records.ts`)도 그것을 가져온다(한 곳). 시험: 각 상태 코드 → 결과, 요청 모양(메서드·경로·JSON 몸통·`credentials: 'same-origin'`). 커밋 `feat(온라인): API 클라이언트 추가`.

### Task 4.2: 계정 상태

**Files:** Create `src/online/account.ts` · Test `src/online/account.test.ts`

`AccountState`: 닉네임만 기억(`apex-overdrive:account` — 비밀 아님, 서버가 진실), `subscribe(fn)`, `set(nickname)`·`clear()`. 시작할 때 `api.me()`로 맞춘다(401이면 지움, `offline`이면 기억한 닉네임 유지). 다른 탭의 로그인·로그아웃은 `storage` 이벤트로 따라간다. TDD(가짜 저장소·가짜 API). 커밋 `feat(온라인): 계정 상태 추가`.

### Task 4.3: 기록 도전 저장소 — 차별 조작 기록 · 올림 상태 · 여러 탭(R-5 · R-8)

**Files:** Modify `src/save/ghostStore.ts` · Test `src/save/ghostStore.test.ts`(있는 시험에 더한다)

- `ChallengeSlot`에 `cars: Record<carId, CarBest>`(`{ lapMs, sim, assists, inputs, up: boolean }`)를 더한다. 옛 `carBest`(숫자뿐)는 읽을 때 `cars`로 옮기되 `inputs: ''`(올릴 수 없음)로. 쓰는 꼴은 새 꼴 하나(`version: 2`), 옛 꼴 읽기 시험을 둔다.
- `submit`이 차별 최고를 바꿀 때 그 판의 `inputs`·`sim`·`assists`를 같이 넣고 `up: false`.
- `pending(sim)`: `up === false && inputs !== '' && sim === sim`인 것들(칸·차와 함께).
- `markUploaded(trackId, surface, carId, lapMs)`: 그 시각 그대로일 때만 `up = true`(그 사이 더 빠른 판이 들어왔으면 그대로 둔다).
- R-8: `save()` 전에 저장소의 최신 원문을 읽어 칸·차마다 빠른 쪽으로 합친다(`mergeSlots(a, b)` 순수 함수 — 같은 시각이면 `up`은 둘 중 참). `window`의 `storage` 이벤트(같은 키)를 받으면 다시 읽어 합친다(Game이 이 저장소를 만드는 곳에서 듣는다).

시험: 옛 꼴 읽기, 차별 최고 교체 시 inputs 저장, pending 거르기(자동 주행 `''`·다른 sim 제외), markUploaded 경합, mergeSlots 대칭·빠른 쪽, 두 GhostStore가 같은 가짜 저장소를 번갈아 쓰면 둘 다 남는다. 커밋 `feat(저장): 차별 조작 기록과 여러 탭 합치기`.

### Task 4.4: 올리기(Uploader)

**Files:** Create `src/online/uploader.ts` · Test `src/online/uploader.test.ts`

```ts
export type RankState =
  | { kind: 'pending' }
  | { kind: 'rank'; rank: number; prevRank?: number; total: number }
  | { kind: 'failed' } // 인터넷·서버 — 다음에 다시
  | { kind: 'version' } // 새 버전 — 새로 고침
  | { kind: 'rejected' } // 검증 실패
  | { kind: 'login' }; // 로그인 전(결과 판의 안내)

export class Uploader {
  constructor(api: Api, store: GhostStore, account: AccountState);
  /** 결승 직후: 그 차의 내 최고(첫 기록·신기록·이 차로는 가장 빠름)면 올린다. 아니면 undefined(순위 줄 없음). */
  afterFinish(entry: GhostEntry | undefined, result: SubmitResult): { state: RankState; done: Promise<RankState> } | undefined;
  /** 로그인 직후·시작할 때: 못 올린 기록을 차례로(한 번에 하나, 실패하면 멈춤). 방금 결과 판의 판이 올라가면 그 순위를 알린다. */
  flush(): Promise<void>;
  onRank(fn: (key: string, state: RankState) => void): () => void;
}
```

규칙: 로그인 전이면 `{ kind: 'login' }`(저장소에 `up: false`로 남아 로그인하면 `flush`가 올린다 — 설계 2-2 「로그인하면 방금 판이 바로 올라간다」). `auth` 오류면 계정을 지우고 `login`으로. 성공하면 `markUploaded`. 시험: 각 분기, flush 순서·중단, 로그인 직후 방금 판의 순위가 `onRank`로 오는지. 커밋 `feat(온라인): 기록 올리기 추가`.

### Task 4.5: 게임에 붙이기

**Files:** Modify `src/app/App.ts`(Api·AccountState·Uploader를 만들고 Game·Menu에 넘김, 시작할 때 `account.refresh()` 뒤 `uploader.flush()`), `src/app/Game.ts`(`finishChallenge`가 `uploader.afterFinish`를 불러 결과 판에 순위 상태를 넘기고 `done`이 오면 갱신), `src/app/challengeOutcome.ts`·`src/ui/hud/types.ts`(`ChallengeResultView`에 `online?: RankState`) · Test `src/app/challengeOutcome.test.ts` 등

결과 판의 순위 줄 그리기는 5단계(시안 확정 뒤). 여기서는 상태가 흐르는지만: 시험 — 가짜 Uploader로 `finishChallenge` 뒤 Hud에 `pending` → `rank` 순서로 넘어가는지(브라우저 시험 `Game` 대신 `challengeSession`·접착 함수 단위로 — 기존 시험 구조를 따른다). 자동 주행 판(`keepInputs` 거짓)은 올리지 않는다. 커밋 `feat: 기록 도전 결과에 온라인 순위 연결`.

---

## 5단계 — 화면(시안 먼저 · 설계 2-0)

> 이 단계는 픽셀이 결과물이라 코드 전문 대신 할 일·시험·검토 기준을 적는다. 새 화면·부품은 `src/ui/kit`의 토큰·부품만(기울임·평행사변형 금지), 글꼴 세 벌, 흰 포커스 판(설계 `2026-11-12-ui-redesign-design.md` 3·8절). 보는 법: `src/ui/menu/screens/records.ts`·`setup.ts`(구성), `recordsModel.ts`(순수 뷰모델 + 시험), `*.browser.test.ts`(화면 시험).

### Task 5.1: 입력칸에서 메뉴·전체 화면 키가 먹히지 않게(R-7)

**Files:** Modify `src/ui/kit/focusNav.ts`(`isTyping(e)` — 대상이 `input`·`textarea`·`contenteditable`), `src/ui/menu/Menu.ts`(`onKey`: 입력 중이면 Esc·Enter·Tab·↑↓만 처리, 나머지는 브라우저에 맡긴다), `src/app/App.ts`(캡처 단계 F: 입력 중이면 넘긴다) · Test `src/ui/kit/focusNav.test.ts`, `src/ui/menu/*.browser.test.ts`에 한 경우

시험 먼저: 입력칸에 `wasd f` + Space + Backspace를 치면 글자가 들어가고 포커스 이동·뒤로·전체 화면이 일어나지 않는다. 커밋 `fix(메뉴): 입력칸에서 메뉴 키 가로채기 수정`.

### Task 5.2: 시안 페이지와 모든 상태

**Files:** Create `lab/leaderboard.html` + `lab/leaderboard.ts`(개발용, 배포 빌드에 안 들어감 — 다른 `lab/*.html`과 같은 방식인지 `vite.config.ts`의 lab 처리 확인)

가짜 데이터로 아래를 모두 한 페이지에서 고를 수 있게(`?state=`):
1. 계정 카드 — 새로 만들기(빈칸 · 닉네임 확인 중 · 사용할 수 있음 · 규칙 위반 · 중복 · 비밀번호 짧음 · 보내는 중 · 서버 오류), 로그인(틀림 · 횟수 제한).
2. 결과 판 순위 줄 — 확인 중(빈자리) · `전체 12위` · 오름 `37위 → 12위 ▲25` · 처음 `12위로 등장` · 로그인 전 안내 · 못 올림 · 새 버전 · 확인 안 됨.
3. 전체 순위 화면 — 10명 + 내 줄(10위 밖) · 내가 1위 · 빈 순위표 · 불러오는 중(스켈레톤) · 못 불러옴 · 로그인 전 · 등급 탭 넷 · 긴 닉네임(12자 한글·영문 혼합) · 같은 시각.
4. 설정 화면 「계정」 줄 — 로그인 전 · 로그인 · 계정 지우기 확인(비밀번호).

순위 화면 기준(설계 2-0·2-3): 1위와의 차이 열(`+1.234`, 1위는 시각만), 내 줄 강조, 상위 셋 구분(색 남용 없이), 차 짧은 이름 + 등급 표시, 보조 단계 표시는 덜 눈에 띄게. 숫자는 고정폭 숫자 글꼴(기존 `hud-num` 규칙). 문구는 쉬운 한국어로 윤문(설계 2-5 문구를 출발점으로 — 시안 검토에서 다듬는다).

**Step:** 1920×1080 · 1280×720 · 1024×768에서 상태마다 스크린샷(`scripts/docs/` 또는 Playwright 한 줄 스크립트, 결과는 스크래치 폴더). 커밋 `feat(화면): 온라인 기록판 시안 페이지 추가`.

### Task 5.3: UI/UX 검토 → 다듬기 → 사용자 확인

1. UI/UX 전문 서브에이전트에 스크린샷 + 설계 문서(2-0~2-5) + UI 설계 문서(3·8절)를 주고 검토: 혼동·번거로움·뺄 것·상용 레이싱 게임 대비 모자란 점·문구 윤문. 「비밀번호 확인 칸 vs 보기 단추」와 결과 판·설정 화면의 키(임시안: 결과 판 로그인 `L`, 기록 도전 설정·기록 화면에서 순위 `L`)도 판단받는다.
2. 지적을 비판적으로 반영(버린 것은 이유를 남긴다). 다시 찍는다.
3. **사용자에게 스크린샷으로 모습을 확인받는다**(무엇을 골라야 하는지 한 줄로). 취향이 갈리는 것만 묻는다. 확인받기 전에 6단계 붙이기를 끝내지 않는다.

### Task 5.4: 계정 화면(메뉴 화면 `account`)

**Files:** Create `src/ui/menu/screens/account.ts`·`account.css`·`accountModel.ts` · Modify `src/ui/menu/Menu.ts`(SCREENS·PARENT), `src/ui/menu/types.ts`(MenuScreen·MenuContext에 계정·API) · Test `accountModel.test.ts`, `account.browser.test.ts`

확정 시안 그대로. 뷰모델 시험 먼저: 입력 → 문제 문구, 닉네임 확인 디바운스(멈춘 뒤 400ms, 순수 함수로 시각을 넘겨 시험), 보내기 가능 여부, 서버 오류 → 문구. 화면 시험: Enter로 보내기, Esc 닫기(온 화면으로), 성공하면 온 화면으로 돌아가고(결과 화면이었으면 순위 줄이 채워진다) `uploader.flush()`. 커밋 `feat(화면): 계정 만들기·로그인 화면 추가`.

### Task 5.5: 결과 판 순위 줄 + 결과 화면 키

**Files:** Modify `src/ui/hud/ChallengeResult.ts`·`challenge.css`, `src/ui/menu/screens/results.ts`(기록 도전 결과의 조작 안내 줄에 로그인 키 — 로그인 전·올릴 판일 때만) · Test `src/ui/hud/*.browser.test.ts`

상태마다 그리기 시험(문구·숫자·오름 폭), 오름 연출(움직임 줄이기 설정이면 없음 — 기존 `prefers-reduced-motion` 처리와 같게), 결과 화면이 기존 규칙(⌫ 다시 시작 · M)을 깨지 않는지. 커밋 `feat(화면): 결과 판에 전체 순위 줄 추가`.

### Task 5.6: 전체 순위 화면(메뉴 화면 `leaderboard`)

**Files:** Create `src/ui/menu/screens/leaderboard.ts`·`leaderboard.css`·`leaderboardModel.ts` · Modify `Menu.ts`·`types.ts`, `setup.ts`(기록 도전 설정의 순위 키), `records.ts`(기록 도전 줄의 순위 키) · Test `leaderboardModel.test.ts`, `leaderboard.browser.test.ts`

뷰모델 시험 먼저: `Board` → 줄(순위·닉네임·시각·1위와 차이·차 짧은 이름·등급·보조 표시·내 줄), 내 줄이 10위 밖이면 「…」 줄, 빈 순위표, 로그인 전. 화면: ←→ 등급 탭, 불러오는 동안 스켈레톤, 탭을 빠르게 바꾸면 늦게 온 옛 답을 버린다(요청 번호). 커밋 `feat(화면): 전체 순위 화면 추가`.

### Task 5.7: 설정 화면 「계정」 줄

**Files:** Modify `src/ui/menu/screens/settings.ts`·`settingsModel.ts` · Test 해당 시험

로그인 전: 「로그인」 → `account`. 로그인: 닉네임 · 로그아웃 · 계정 지우기(비밀번호 한 번 더 — 확정 시안의 확인 방식). 커밋 `feat(화면): 설정에 계정 줄 추가`.

### Task 5.8: 붙인 화면 검토

실제 게임(개발 서버 + 로컬 API)에서 흐름 전체를 찍는다: 처음 온 사람이 기록 도전 → 결과 판 로그인 안내 → 계정 만들기 → 결과 판에 순위 → 순위 화면 → 설정에서 로그아웃 → 다른 탭에서 로그인. UI/UX 서브에이전트 검토(붙인 뒤 어긋난 점·흐름의 끊김) → 반영 → 사용자에게 스크린샷.

---

## 6단계 — 마무리

### Task 6.1: E2E

**Files:** Create `e2e/leaderboard.spec.ts`

미리보기(4173, 메모리 PGlite)에서: 메뉴 → 설정 → 계정 → 새로 만들기 → `page.request`로 고정본 제출(쿠키 공유) → 기록 도전 설정에서 순위 화면 → 내 닉네임 1위 줄. 다른 Origin POST 403. `@smoke` 하나(WebKit): 순위 화면이 빈 순위표를 그린다(사파리의 `localhost` Secure 쿠키 차이 때문에 WebKit은 로그인 흐름을 빼거나, 쿠키 Secure를 https일 때만 붙이는지 확인). `reuseExistingServer` 함정(낡은 빌드) 주의 — 4173을 끄고 돈다.

### Task 6.2: 주행 보조별 랩 재기(설계 1절)

`src/sim/race/assistLaps.slow.test.ts`(보고용): 키보드 운전자로 차 셋(B·A·S 하나씩) × 트랙 둘 × 보조 0·1·2 마른 노면 랩. 보조 0이 다른 단계보다 확실히(예: 0.5% 넘게, 운전자 한계로 생긴 차이와 구별) 빠르면 사용자에게 「보조를 켠 기록을 따로 둘지」 다시 묻는다. 결과는 STATUS에.

### Task 6.3: 문서

- `docs/STATUS.md`: 3-16절(무엇을 했나·검토에서 반영/버린 것·속도 측정·스파이크 결과), 4절 다음 할 일(1-c 남의 반투명한 차 등), 5절 검증 현황, 마일스톤 M8.
- `CLAUDE.md`: 구조(`src/online`·`server/`·`api/`), 명령(`test:engines`), 함정(**`src/sim`은 `DMath`만** — 지킴 시험, 고정본 다시 만들기, 개발 API·`.pglite`), 배포(Neon·환경 변수·스키마 적용·지역 `sin1`·스파이크로 정한 빌드 길).
- 설계 문서 맨 위 「현재 상태」 메모(구현 완료, 시안 검토로 바뀐 것).
- `README.md`: 기능 한 줄(온라인 순위). 커밋 `docs: 온라인 기록판 구현 기록`.

### Task 6.4: 전체 검증(@superpowers:verification-before-completion)

`npm run typecheck` · `npm test` · `npm run test:browser` · `npm run test:slow` · `npm run test:engines` · `npm run test:e2e`(4173 끄고) · `npm run build` · `vercel build`(스파이크 길) — 결과 숫자를 STATUS 5절에. 코드 리뷰(@superpowers:requesting-code-review) — 특히 보안(쿠키·Origin·SQL 매개변수·횟수 제한)·결정론·저장 이전.

### Task 6.5: 배포(사용자 승인 뒤에만)

1. 사용자: Vercel 대시보드 → 프로젝트 `all-out-gt` → Storage/Marketplace → Neon 연결(무료, 지역 Singapore). `DATABASE_URL`이 환경 변수로 들어온다.
2. `LIMIT_SALT` 무작위 값을 Production 환경 변수로(`vercel env add` — 값은 출력하지 않는다).
3. 스키마 적용: `scripts/db/apply-schema.mjs`(`DATABASE_URL`을 `vercel env pull`로 받은 임시 파일에서 읽어 `SCHEMA`를 문장마다 실행, 임시 파일은 지운다).
4. CLAUDE.md 배포 절대로 빌드·배포(+ 스파이크 대안 단계).
5. 공개 주소에서: 가입 → 기록 도전 한 판 → 결과 판 순위 → 순위 화면 → 로그아웃·로그인 → 계정 지우기. 크롬과 사파리에서 같은 기록이 통과하는지(사파리로 한 판). `/api/board`에 다른 Origin POST가 403인지.
6. 머지·푸시는 사용자 승인 뒤 PR로(메인 직접 푸시는 훅이 막는다 — memory `online-roadmap`).
