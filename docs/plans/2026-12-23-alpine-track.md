# 알프스 밸리 서킷 구현 계획

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

> **현재 상태 (2026-12-23)** — **A~E 구현 끝(숲·풀·바위·집·눈 장면·출발 직선). 관문 ② 통과**(사용자 확인 2026-12-23 「좋아」, 눈 장면을 시험 그림과 나란히 보여 준 뒤. 확인 페이지: 아티팩트 `eb0d1f13-028b-4964-b21d-78941c5e2683`). 다음은 F(시간대·날씨 열두 조합). 달라진 점은 이 메모가 본문보다 우선한다.
>
> **D·E에서 정한 것**
> - **출발 직선**(`alpine/site.ts`): 왼쪽(산비탈) 관중석 −140~+20m, 오른쪽(골짜기) 피트 −100~−10m. 굽기의 `course()`가 그 자리만큼 벽 바깥을 노면 높이로 고른다 → 자리를 바꾸면 `alpsMeta.test.ts`가 다시 구울 단계를 알려 준다. 구조물은 도심의 `venue.ts` 그대로(끝 벽 창·간판 `openEnds`, 벽 뒤 포장 `aprons`는 알프스만).
> - **집**: swissBUILDINGS3D의 실제 자리 931채, 모델 셋(농가·샬레·헛간), 그리기 3번. 밤에는 창에 불. **나무**는 집 다음에 굽는다(`houses` → `trees`) — 수관이 벽을 뚫는 나무를 뺀다. 약 4.5만 그루.
> - **눈 장면**: 눈 날 공기 `HAZE_MUL.snow` 5.6 → 1.8, 눈 덮임을 덜 가파른 곳으로 좁혔다. 명암 폭 시험 105 · 지금 102(전 65). 깎은 벽의 눈은 바위 결의 턱에만 걸친다(`ground.ts`의 `gLedge`).
> - **속도**(M4 Pro, 1080p, 상대 7대, 셋 다 낮 맑음, 번갈아 2~6번 잰 평균. 맥이 바쁠 때 따로따로 재면 1~2ms 흔들려 순서가 뒤집힌다 → 반드시 번갈아):
>
>   | 품질 | 직렬 일 알프스 / 도심 / 해안 | 설계 상한 | 상한 없는 간격 | 설계 상한 |
>   |---|---|---|---|---|
>   | 높음 | 11.0 / 11.9 / 12.3ms | 11.3 | 8.1 / 8.7 / 8.8ms | 8.9 |
>   | 중간 | 9.2 / 10.0 / 10.3ms | 9.3 | 6.5 / 6.8 / 7.0ms | 7.2 |
>   | 낮음 | 6.2 / 6.6 / 6.6ms | **6.0(넘음)** | 3.8 / 4.0 / 4.1ms | 4.0 |
>
>   「도심·해안보다 느리면 합치지 않는다」는 지켰다. 절대 상한 둘은 넘는다: 낮음 직렬 일(두 코스도 같은 날 6.6ms), 높음의 그리기 362회·삼각형 287만(상한 280회·190만, 같은 날 도심 342회·241만). 항목별 몫(높음): 숲 0.4 · 풀 0.3 · 먼 산 0.2 · 나머지 0.1ms 이하.
> - **F에서 볼 것**: 밤의 출발 직선(피트의 달그림자로 길 오른쪽이 어둡다 → 투광등), 눈 날 하늘의 푸른 조각, 눈 오는 밤하늘의 분홍빛.
> - **main과 벌어짐**: 이 브랜치는 친구 방(`worker/`)이 합쳐지기 전에서 갈라졌다 → F를 시작할 때 main을 먼저 합친다(방 규칙·트랙 목록이 겹친다).
> - **시험**(2026-12-23): 단위 3,957 · 느린 시험 172 · 엔진 15 통과, 브라우저 1,029 통과·22 실패(아래 「남은 실패」 그대로). E2E는 돌리지 않았다.
>
> **A~C에서 정한 것**
> - **굽기**: `node scripts/assets/alps.mjs <단계…>`(단계 이름은 파일 첫 주석). 코스 모양이나 해 자리를 바꾸면 `src/data/alpsMeta.test.ts`가 깨지며 다시 구울 단계를 알려 준다. 원본은 `.assets-cache/alps/`(커밋하지 않음).
> - **먼 산**: 조각 220개를 2048² 층 10장에 채웠다(삼각형 31.9만). 브라우저 워커가 WebP를 BC1·BC5로 압축해 올린다(`blockCompress.ts`·`atlasPool.ts`). 확장이 없으면 무압축.
> - **가까운 땅**: 2048m 네모, 삼각형 28.2만, 512m 칸. 도로 옆 풀(런오프)도 같은 재질이라 경계가 없다.
> - **바위 색**(`gradeRock`): 항공사진의 바위는 땅에서 본 것보다 두 배쯤 밝고 누렇다 → 맑은 날 실제 사진에서 잰 비율(바위 ÷ 눈 = 0.3)에 맞췄다.
> - **안개**: `hazeM` 25000(처음 12500은 낮의 산이 하얗게 떴다). 눈·비·안개 배수를 그만큼 올려 그 날씨의 모습은 같다.
> - **노을 해 고도 7°**, **W형 가드레일**(원래 D)을 앞당겨 넣었다 — 콘크리트 벽으로는 산과의 어울림을 볼 수 없었다.
> - **가파른 벽**(`rock.ts`): 채워 넣은 바위 결은 늘이지 않고 세계 좌표로 입힌다(`cliffGrain`) — 조각 판 좌표로 늘여 입혔더니 비스듬한 벽에서 붓 자국이 됐다. 색·빛을 읽는 자리도 등고선을 따라 비켜(`wander`) 아래로 이어지는 띠를 끊는다.
> - **낮의 해 300°**(처음 238°): 238°는 산을 정면으로 비춰 굴곡이 눌렸다. 비탈의 풀은 마른 빛으로 낮춘다(`gradeAlp`).
> - **속도**(관문 ① 때 값 — M4 Pro, 1080p, 상대 7대, 나무 없음, 도심 낮과 견줌. 높음은 번갈아 두 번 잰 평균, 중간·낮음은 한 번):
>
>   | 품질 | 직렬 일 알프스 / 도심 낮 | 설계 상한 | 상한 없는 간격 알프스 / 도심 낮 | 설계 상한 |
>   |---|---|---|---|---|
>   | 높음 | 9.5 / 11.5ms (82%) | 11.3 | 7.1 / 8.6ms | 8.9 |
>   | 중간 | 8.3 / 9.8ms (85%) | 9.3 | 5.8 / 7.0ms | 7.2 |
>   | 낮음 | 5.5 / 6.4ms (87%) | 6.0 | 3.6 / 4.0ms | 4.0 |
>
>   관문의 「도심의 75% 이하」는 **넘지 못했다**(높음 82%). 땅과 산을 모두 꺼도 0.8ms만 줄어 약 75%다(차 8대·그림자·후처리가 나머지). 시험에서 나무는 0.8ms, 풀은 0.4ms였다 → 높음은 자리가 있고 **낮음은 0.5ms뿐**이라 D에서 낮음 품질의 산·땅 삼각형부터 줄인다. 그리기 339회·삼각형 254만도 상한(280회·190만)을 넘는데, 같은 날 도심도 347회·245만이라 상한을 같은 방법으로 다시 잰 뒤 정한다.
> - **내려받기**: 낮·높음 기준 17.5MB(산·땅 14.5 + 나무 2.6 + 풀·집 0.4, 목표 12MB 이하) → G에서 줄인다.
> - **남은 실패**: `src/ui/menu/screens/records.browser.test.ts` 22개 — 기록 화면이 트랙 둘 기준으로 짜여 있다(설계 280행, G에서 맞춘다). 그때까지 이 브랜치는 합치지 않는다.
> - **알고 있는 모자람**: 노을에 코스 18%는 산 그늘인데 도로·차는 햇빛을 받는다 · 눈밭이 매끈하다.

**Goal:** 실제 그린델발트 지형 위의 세 번째 서킷 「알프스 밸리 서킷」을 지금 두 서킷보다 느리지 않게, 더 사실적으로 만든다.

**Architecture:** 시뮬레이션은 코스 데이터만 더한다(`SIM_VERSION` 2 그대로). 그림은 swisstopo 높이·항공사진을 **미리 구운** 파일로 만든다: 코스에서 보이는 산만 화면 넓이에 맞춘 조각(chart)으로 펴서 색(햇빛을 걷어 낸 것)과 빛(시간대마다 해가 닿는 정도·하늘이 보이는 정도)을 굽고, 게임은 그것을 두 번 읽어 게임의 해·하늘빛을 곱한다. 가까운 땅은 항공사진 + 스캔 결이다.

**Tech Stack:** TypeScript · three r186 · Vite · vitest(unit/browser/slow/engines) · Playwright · sharp · Node 24(타입 벗기기로 `.ts` 직접 실행) + `worker_threads`. **새 의존성 없음.**

설계: [`2026-12-23-alpine-track-design.md`](2026-12-23-alpine-track-design.md)(이하 「설계」). 시험 코드 `2026-12-23-alpine-track/spike/`는 방법만 참고한다.

---

## 세 해 항공사진 확인 결과 (2026-12-23 — 설계 4-7의 첫 확인)

2018·2021·2024 사진 2m본을 받아(산이 보이는 12 × 14km) 코스 24곳에서 보이는 산(1.2km 밖)을 **화면 넓이로** 쟀다.

| 무엇 | 값 |
|---|---|
| 촬영 때 해(추정, 코스 방위 · 고도) | 2018 20°·40° / 2021 40°·50° / 2024 35°·50° — 셋 다 오전, 남동쪽 |
| 그늘인 화면 비율 | 2018 75% · 2021 75% · 2024 59% |
| 셋 다 그늘 | **54%** (메텐베르크·아이거·베터호른의 북서 벽 — 코스를 마주 보는 바로 그 면) |
| 2024의 그늘 가운데 다른 해가 밝은 곳 | 9% |
| 보이는 산의 기울기 | 45° 넘음 63% · 60° 넘음 39% · 70° 넘음 22% |
| 보이는 거리(화면 가중 25·50·75·90%) | 1.6 · 2.0 · 2.6 · 3.8km |
| 보이는 산 땅 | 38km² (전체 반경 8.5km의 17%) |

**결론: 「화소마다 가장 덜 그늘진 해를 고르기」만으로는 안 된다.** 대신 두 가지가 확인됐다.

1. **그늘 속에 결이 살아 있다.** 0.1m 원본을 밝히면 지층·물 자국까지 보인다. 게임에는 0.8~2.5m 칸이면 충분해 64~600화소를 평균하므로 잡음도 사라진다. 그늘은 하늘빛만 고르게 받아 **음영이 가장 덜 찍힌** 좋은 원본이다.
2. **해마다 그늘 경계가 다르다**(메텐베르크 뒤 골짜기가 뚜렷). 같은 바위가 한 해에는 볕, 다른 해에는 그늘인 화소가 많으니 채널마다 「볕 ÷ 그늘」 배율을 **짐작이 아니라 실측**할 수 있다. 시험 그림의 검은 테두리·크림색 얼룩은 이 배율을 짐작한 데서 왔다.

→ 산의 색은 **해마다 따로 빛을 걷어 낸 뒤**(볕: 해+하늘, 그늘: 하늘) 믿을 만한 정도로 가중해 합친다. 경계(반그늘 띠)는 믿음을 0으로 둬 다른 해가 덮는다.

## 설계와 달라지는 점 (구현하며 정한 것)

| 설계 | 이 계획 | 까닭 |
|---|---|---|
| 산: 색 + 노멀 + 그늘 세 번 읽기 | **색 + 빛 두 번.** 빛 = 그 시간대에 해가 닿는 정도(`n·l` × 산 그림자, 0.5m 높이로 계산해 평균)와 하늘이 보이는 정도 | 해 자리는 시간대마다 고정이라 미리 계산할 수 있다. 노멀맵은 밉맵으로 평균되면 거친 벽이 밋밋해지는데, 빛을 계산한 뒤 평균하면 그대로 남는다. 읽기·메모리도 준다 |
| 산마다 텍스처를 편다 | 땅을 **조각(chart)** 으로 나눠 조각마다 그 면을 정면으로 보는 방향에서 편다. 조각 = 512² 한 층, 텍스처 배열 하나 | 산 단위로 펴면 접힌 곳이 겹친다. 조각이 작으면 겹치지 않고, 층마다 밉맵이 따로라 번지지 않는다. 재질·그리기 묶음이 하나 |
| 능선만 2~4m로 촘촘히 | 화면 오차 기준 적응 격자(RTIN) 하나로 전부. 안 보이는 삼각형은 버린다 | 능선 규칙을 따로 만들 필요 없이 「화면에서 1픽셀 넘게 어긋나는 곳」이 저절로 촘촘해진다. 이음매가 없다 |
| GPU 압축은 구현 때 결정(KTX2) | 받는 것은 WebP, GPU에는 **워커에서 BC1·BC5로 바꿔** 올린다. 못 쓰는 기기는 그대로 | 내려받기가 가장 작고(WebP) GPU 메모리는 1/4~1/8. KTX2는 도구·디코더(wasm)가 새로 필요하다 |
| 산 재질만 지수 안개 | 안개 조각(`materialPatch`)에 **지수 안개 모드**(`fogDensity < 0`) — 이 코스의 모든 재질이 같이 쓴다 | 산만 다르면 1km 앞 도로는 뿌옇고 옆 풀밭은 또렷해 따로 논다. 음수 밀도로 알리므로 유니폼·셰이더가 늘지 않고 두 코스는 그대로다 |
| 나무 자리 추출은 2단계 | 4단계(숲)로 옮긴다 | 관문 ①에 쓰지 않는다. 숲 마스크만 2단계에서 |

## 모든 작업의 완료 조건

1. **TDD**: 시험 먼저(실패 확인) → 최소 구현 → 통과 → 다듬기. 픽셀은 스크린샷으로 직접 본다(자동 합격 기준 아님).
2. **두 서킷은 그대로**: 해안·도심의 화면·속도·물리가 바뀌지 않는다. 공용 코드를 만지면 `shots.mjs`로 전후를 견준다.
3. **굽는 계산은 순수 함수**(`src/render/track/scenery/alpine/bake/*.ts` — Node가 직접 읽도록 서로 `.ts`를 붙여 가져온다. 게임 묶음에는 들어가지 않는다). 렌더러는 구운 것을 읽기만 한다.
4. **원본은 `.assets-cache/alps/`에만**(gitignore). 커밋하는 것은 `public/assets/alps/`와 메타 JSON.
5. **커밋**: 한국어 `type: 요약`(35자 이내), 파일을 하나씩 `git add`. 푸시·배포는 사용자 승인 뒤.
6. **명령**: 단위 `npx vitest run --project unit <파일>` · 브라우저 `--project browser` · 타입 `npm run typecheck`. 개발 서버 `npx vite --config vite.agent.config.ts --port 5231 --strictPort`(5173·4173 금지).
7. 속도 비교는 **같은 날 같은 빌드에서 세 코스를 번갈아** 잰다.

---

# A. 버전 가드 → 코스 → 회색 땅 (설계 11절 1)

### Task A1: 버전 가드 — 트랙 추가는 버전을 올리지 않는다

**Files:** Modify `src/sim/versionGuard.ts` · `src/sim/versionGuard.test.ts` · `src/sim/simFingerprint.test.ts` · `src/sim/determinism.engines.test.ts`(다시 만들기 거절 판정만)

**Step 1 — 실패하는 시험**

```ts
describe('diffParts(기준 파일과 달라진 부분 가르기)', () => {
  const saved = { 'car:a': '1', 'track:coast': '2', constants: '3' };
  it('저장본에 없던 트랙은 추가로 따로 센다', () => {
    expect(diffParts(saved, { ...saved, 'track:alpine': '9' })).toEqual({ changed: [], added: ['track:alpine'] });
  });
  it('값이 바뀌거나 없어진 것, 트랙이 아닌 새 부분은 변경이다', () => {
    expect(diffParts(saved, { 'car:a': 'X', constants: '3', 'car:b': '4' })).toEqual({ changed: ['car:a', 'car:b', 'track:coast'], added: [] });
  });
});
it('트랙만 더해졌으면: 버전은 그대로 두고 다시 만들라고 한다', () => {
  const msg = staleBaseline({ savedSim: 2, sim: 2, changed: [], added: ['track:alpine'] })!;
  expect(msg).toContain('track:alpine');
  expect(msg).toContain('SIM_VERSION은 그대로');
  expect(msg).not.toContain('올린 뒤');
});
it('트랙 추가만 있으면 같은 버전으로 다시 써도 된다', () => {
  expect(regenRefusal({ savedSim: 2, sim: 2, changed: [], added: ['track:alpine'] })).toBeUndefined();
});
it('트랙 추가에 다른 변경이 섞이면 거절한다', () => {
  expect(regenRefusal({ savedSim: 2, sim: 2, changed: ['car:a'], added: ['track:alpine'] })).toContain('car:a');
});
```

**Step 2** `npx vitest run --project unit src/sim/versionGuard.test.ts` → FAIL(`diffParts` 없음).

**Step 3 — 구현**: `BaselineCheck.added?: readonly string[]`, `diffParts(saved, now)`(새 `track:*`만 `added`, 나머지 차이는 모두 `changed`, 정렬). `staleBaseline`: `changed`가 비고 `added`가 있으면 「기준 파일에 없는 트랙이 더해졌다(…) — 물리는 그대로라 SIM_VERSION은 그대로 두고 기준 파일만 다시 만든다: …」. `regenRefusal`은 `changed`만 본다. `simFingerprint.test.ts`·엔진 간 시험의 비교를 `diffParts`로 바꾼다.

**Step 4** 통과 확인. **Step 5** 커밋 `feat(물리): 트랙 추가를 버전 변경과 구분`.

### Task A2: 코스 데이터와 시험

**Files:** Create `src/data/tracks/alpine.ts` · `alpineCourse.json`(설계 `course.json`의 `points`·`origin`만) · `alpine.test.ts`. Modify `types.ts`(장식 유니온) · `index.ts`.

시험(해안 시험과 같은 꼴): 길이 3.6~3.8km · 최소 반경 40~50m · 겹침 0 · 20m 경사 ≤ 8% · 출발 직선(150~450m) 경사 ≤ 1.2%·곡률 0 · 레이싱 라인 최저 속도가 **해안보다 낮고 도심보다 높다** · 세로 곡률에 필요한 중력 `v²·κ ≤ 0.6g`(꼭대기) · 런오프 노면은 풀 · 목록 차례 `coast, alpine, city, proving`.

- 제어점 JSON은 소수 둘째 자리 그대로(지문이 비트까지 보므로 다시 계산하지 않는다).
- `TrackDef.scenery`는 유니온: `CitySceneryDef { kind: 'city' … } | AlpineSceneryDef { kind: 'alpine' }`. 도시 생성기를 부르는 곳(`trackScene`·`cityPlan`·`venue`·`propsPlan`·`Game`의 출발 게이트)은 `citySceneryOf(def)`로 좁힌다.
- 트랙 둘을 전제한 시험(설계 10절 「고칠 것」)을 셋으로 고친다. 랜딩·서버 한도 숫자는 8단계 몫 — 지금은 깨지는 시험만.

커밋 `feat(트랙): 알프스 밸리 코스 데이터 추가`.

### Task A3: 기준 파일 다시 만들기 (버전 2 그대로)

`UPDATE_SIM_FINGERPRINT=1 UPDATE_SOLO_GOLDEN=1 …` → `UPDATE_ENGINE_GOLDEN=1 …`(키보드 고정본은 건드리지 않는다). `git diff`로 **해안·도심·차 항목이 한 글자도 안 바뀌고 `alpine`만 더해졌는지** 확인. `npm run test:engines`. 커밋 `test(물리): 기준 파일에 알프스 추가`.

### Task A4: 12종 완주 느린 시험

**Files:** Create `src/sim/ai/alpineLap.slow.test.ts` — `coastLap.slow`와 같은 꼴(마름 12종, 젖음·눈 3종, 레이싱 라인 AI 911·RX-7·부가티 접촉 0). 시간 상한은 첫 실행 + 10%. 커밋.

### Task A5: 회색 땅에서 달리기

`trackScene.ts`를 세 갈래(도시 / 알프스 / 들판)로 가른다. 알프스는 우선 들판 배경으로 `?track=alpine`이 달린다. 스크린샷 한 장 확인.

---

# B. 굽기 (설계 11절 2 · 4-7)

굽는 순서: 받기 → 높이 합치기 → 보이는 곳 재기 → 깎고 돋우기 → 격자 → 조각 → 색 → 빛 → 쓰기. 실행 `node scripts/assets/alps.mjs [단계…]`, 단계마다 `.assets-cache/alps/work/`에 중간 결과를 둬 하나만 다시 돌릴 수 있다. 한 단계 1분 안(14코어 `worker_threads`).

### Task B1: 받기 — `scripts/assets/alps/fetch.mjs`

STAC에서 칸·해를 찾아 받는다(동시 8개). 필요한 것만:

| 자료 | 범위 | 용도 |
|---|---|---|
| 높이 2m | 반경 9.6km 361칸(있음) | 먼 산 모양·긴 그림자 |
| 높이 0.5m | 보이는 산 칸(화면 몫 0.2% 이상) | 벽의 빛 |
| 사진 0.1m × 세 해 | 3km 안 보이는 벽 칸 | 벽의 색. 받으면 0.25m로 줄여 저장(원본은 캐시) |
| 사진 2m × 세 해 | 그 밖 | 먼 산의 색 |
| 표면 높이 0.5m | 골짜기 5 × 4km(있음) | 숲 마스크 |

### Task B2: 래스터 도구 — `bake/raster.ts`

```ts
export interface Raster { w: number; h: number; ch: number; data: Float32Array | Uint8Array; x0: number; z0: number; step: number }
export function sample(r: Raster, x: number, z: number, c?: number): number      // 쌍선형, 밖은 가장자리
export function gradient(r: Raster, x: number, z: number, e: number): [number, number]
export const toWorld: (e: number, n: number) => [x: number, z: number]           // LV95 → 월드(설계 3-1)
```
시험: 칸 중심 규칙(반 칸 어긋남 금지), 평면의 기울기, LV95 왕복, 베터호른 봉우리(2653.3-1165.0 부근)가 +x 5.6km 안팎.

### Task B3: 보이는 곳 — `bake/viewshed.ts`

코스 48곳(눈높이 1.6m + 추적 카메라 높이)에서 방위 0.1°마다 누적 최대 앙각으로 훑어, 4m 격자마다 **필요한 칸 크기**(그 면이 화면에서 차지하는 픽셀, 여러 시점의 최솟값)와 화면 몫을 남긴다.
시험: 벽 뒤는 안 보인다 · 거리 두 배면 칸 두 배 · 비스듬한 면은 성기게.

### Task B4: 깎고 돋우기 — `bake/carve.ts`

설계 4-1의 식. 시험: 도로·길옆 위로 땅이 올라오지 않는다(벽 안 = 노면 − 0.12m 이하) · 얕은 절토 0.55, 5m 뒤 1.7 · 성토 0.6 · 벽에서 60m 밖은 원래 높이 · 갈지자 코스에서 두 구간 사이가 매끄럽다.

### Task B5: 적응 격자 — `bake/rtin.ts`

2^k+1 정사각 격자의 직각이등변 삼각 분할. 오차 = 세로 오차 ÷ 거리(화면 픽셀). `errors()` 한 번 계산 뒤 `mesh(limit, keep)`.
시험: 평면이면 삼각형 2개 · 균열 없음(모든 변이 두 삼각형에 정확히 한 번씩, 바깥 테두리 빼고) · 최대 오차 ≤ 한도 · `keep`이 거짓인 삼각형은 빠진다.

### Task B6: 조각 나누기 — `bake/charts.ts`

```ts
export interface Chart { x0; z0; size; axis: Vec3; u: Vec3; v: Vec3; min: [n, n]; max: [n, n]; texel: number }
export function planCharts(h: Raster, need: Raster, opts): Chart[]   // 사분 트리: 필요한 칸 × 512를 넘으면 넷으로
export function chartUv(c: Chart, p: Vec3): [number, number]        // 층 안 0~1(가장자리 4칸은 이웃까지 채운 여백)
```
시험: 조각 안 어느 점도 필요한 칸보다 거칠지 않다 · 이웃 조각이 경계에서 같은 세계 좌표를 읽는다 · 보이는 면이 투영 방향에서 접힌 넓이 ≤ 2%(넘으면 더 나눈다) · 층 수 ≤ 128.

### Task B7: 빛 — `bake/light.ts`

- `sunVisible(h, p, dir)`: 해 쪽으로 걸음을 늘려 가며(0.5m → 40m) 지평선보다 높은지. 해 지름만큼 반그늘.
- `skyView(h, p, n)`: 16방향 지평선 각 → 코사인 가중 하늘 비율.
- 굽는 값: 낮·노을·밤마다 `max(n·l, 0) × sunVisible`, 공통으로 `skyView`. 텍셀마다 0.5m 높이에서 4 × 4점 평균(먼 곳은 칸 크기에 맞춰 넓게).
시험: 평지 `n·l` = sin(고도) · 벽 그늘 길이 = 높이 ÷ tan · 반구 구덩이의 하늘 비율이 해석값과 ±3%.

### Task B8: 색 — `bake/albedo.ts`

해마다:
1. 촬영 해 추정 — 벽 화소에서 `n·l`·산 그림자와 밝기의 상관이 가장 큰 방향(5° → 1°).
2. **그늘 정도** `m`(0 볕 ~ 1 그늘): 높이로 계산한 그림자와 사진 밝기를 함께 써 경계를 사진에 맞춘다.
3. 빛 모형 `E = S·(n·l)(1−m) + A·skyView`(채널마다 S·A). **같은 땅이 한 해는 볕·다른 해는 그늘인 화소 쌍**으로 최소제곱 추정.
4. 반사율 = 밝기 ÷ E. 믿음 = 경계 띠 0 · 볕에서 `n·l` 작으면 낮게 · 새눈(다른 해보다 희고 밝음) 낮게.
합치기: 라플라시안 피라미드로 믿음 가중(넓은 색은 부드럽게, 결은 가장 믿을 만한 해).
마무리: 눈·얼음(밝고 무채색, 고도 2,300m 위)은 따로 가려 0.75~0.9로 두고 누르지 않는다. 알파 채널 = 눈·얼음.
시험(합성 장면): 알려진 반사율 × 두 해의 다른 그늘 → 되찾은 반사율 평균 오차 ≤ 5%, 그늘 경계 줄의 단차 ≤ 3% · 눈이 0.7 밑으로 내려가지 않는다.

### Task B9: 쓰기 — `scripts/assets/alps.mjs`

`public/assets/alps/`: `far.bin`(정점 16비트 양자화 + 색인, meshopt) · `far_color.webp` · `far_light_{day,sunset,night}.webp`(회색조) · `far_sky.webp` · `ground.bin` · `ground_color.webp` · `ground_splat.webp`. `src/data/alpsMeta.json`: 범위·층 수·해 방위·**코스 모양 지문**. 지문 시험 `src/data/alpsMeta.test.ts`: 코스나 해 방위를 고치고 다시 굽지 않으면 실패. `credits.json`에 swisstopo(별도 조건)·새 Poly Haven/ambientCG 텍스처.

---

# C. 게임에 넣기 (설계 11절 3)

### Task C1: 이 코스의 빛 — `TrackDef.look`

```ts
export interface TrackLook { sunAzimuthDeg?: Partial<Record<TimeOfDay, number>>; moonIntensity?: number; exposureBias?: number; hazeM?: number }
resolveConditions(time, weather, look?)
```
알프스: 238 / 285 / 40, 달 0.6, 노출 +0.45, 안개 12,500m. 날씨 배수는 지금 `fogMul`(눈 2.8 → 4.5km, 비·안개는 산이 가려지게 더 짙게). 시험: `look`이 없으면 지금 값과 완전히 같다.

### Task C2: 지수 안개 — `materialPatch.ts`

`fogDensity < 0`이면 `1 − exp(fogDensity × 거리)`. 밀도를 직접 읽는 곳(`environment`의 반사맵·하늘 섞기)을 부호에 맞춘다. 브라우저 시험: 양수 밀도의 결과가 예전 식과 같다 · 음수면 지수 식.

### Task C3: BC 압축 — `src/render/core/blockCompress.ts` + 워커

`encodeBC1(rgba, w, h)`·`encodeBC4(gray, w, h)`·`mipChain`. 시험: 단색은 정확 · 그라데이션 PSNR ≥ 38dB · 크기 = 칸 ÷ 16 × 8 · 밉 평균은 sRGB를 풀어 계산. 확장이 없으면 RGBA8/RG8 배열로.

### Task C4: 산 — `alpine/mountains.ts`

한 재질(`MeshStandardMaterial` + `patchMaterial`): 색 1 + 빛 1. `reflectedLight.directDiffuse = 해 빛 × 구운 값 × 색/π`, 하늘빛은 `skyView`를 곱한다. 눈 온 날은 기울기와 높낮이 무늬로 덮는다. 방향별 8조각(화면 밖 조각은 그리지 않는다). 그림자 받기·드리우기 없음.
브라우저 시험: 셰이더 컴파일 · 텍스처 읽기 2번 · 시간대를 바꾸면 빛 층만 갈아 끼운다(프로그램 수 그대로).

### Task C5: 가까운 땅 — `alpine/ground.ts`

설계 4-2. 재질 목표 1.6ms: 결은 `DataArrayTexture` 하나(풀·풀2·숲바닥·바위), 140m 밖은 항공사진 한 번만, 바위 세 방향 투영은 바위 칸에서만(`if` + `textureGrad`). 격자는 B5와 같은 적응 격자(도로 45m 안은 1m).

### Task C6: 조립 — `alpine/index.ts` · `trackScene.ts` · `Game.ts`

`TrackScene.ready`(약속) · 늦게 온 에셋은 버려진 장면에 붙이지 않는다 · 반사맵 굽기에 산 + 땅, 눈높이는 도로 위, 먼 거리 9km. 프로브에는 성긴 땅만. 브라우저 시험: 트랙 바꾸기 왕복 GPU 자원 ±5%.

### 관문 ① — 여기서 멈춘다

1. **속도**: 나무 없이 직렬 일 ≤ 도심의 75%(같은 빌드, 1080p, 높음). 텍스처 메모리·내려받기도 잰다.
2. **판정 다섯**(설계 4-7): 네 배 확대에서 늘어진 결 없음 · 그늘 경계 테두리 없음 · 빙하가 흰 얼음 · 능선에 각 · 낮·노을·눈·밤 모두 차와 한 화면.
3. 전후 그림(시험 그림 ↔ 새 그림, 같은 자리)과 실제 사진 비교를 아티팩트 한 장으로 보여 주고 **사용자 확인**.
4. `docs/STATUS.md` 4절 0-3과 이 문서 「현재 상태」에 다음 세션이 이어 갈 것을 적는다.

---

# D. 숲·길옆 (설계 11절 4)

재료를 고르며 설계에서 바꾼 것:

| 설계 | 이 계획 | 까닭 |
|---|---|---|
| 나무 = Poly Haven 전나무(`fir_tree_01`) | **노르웨이 가문비나무 3종 + 활엽수 1종**(Sketchfab PlantCatalog, CC BY 4.0) | 그린델발트의 숲은 가문비나무다. 전나무 스캔은 아래 20~24%가 맨 줄기라 땅에 묻어야 했고 성기다. 새 모델은 원뿔형으로 빽빽하고 가지가 땅까지 온다 |
| 집 = swissBUILDINGS3D 지붕 모양 + 나무 외벽 | **swissBUILDINGS3D의 자리·방향·크기 + 샬레 모델**(Sketchfab, CC BY) | 자료의 집은 창·처마·발코니가 없는 상자다 |
| 풀 = 구간마다 심은 묶음 | **카메라 앞을 따라오는 풀밭 한 묶음**(칸을 돌려쓴다). 높이·가릴 곳은 땅을 위에서 한 번 그려 얻는다 | 묶음 하나로 그린다. 내려받을 자료가 없고 땅 메시와 정확히 맞는다 |

### D0: 낮음 품질의 산·땅부터 가볍게 — 끝

메시를 단계마다 파일 하나로 갈랐다(`full` 높음·중간 / `lite` 낮음 / `probe` 비치는 풍경). 산 32만 → 8만, 땅 28만 → 13만 삼각형. 낮음의 직렬 일 5.9 → 5.6ms(같은 때 도심 6.4ms). 메시만 다시 쓰기: `node scripts/assets/alps.mjs write-meshes`.

### D1: 나무 자리 — `bake/treetops.ts` + 단계 `trees`

**Files:** Create `src/render/track/scenery/alpine/bake/treetops.ts`·`.test.ts`, `scripts/assets/alps/trees.mjs`. Modify `alps.mjs`.

```ts
export interface Treetop { x: number; z: number; h: number; leaf: boolean }
export function findTreetops(canopy: Raster, o: { min: number; radius: (h: number) => number }): Treetop[]   // 둘레에서 가장 높은 칸
export function roughness(canopy: Raster, x: number, z: number): number                                      // 지붕(매끈) 거르기
export function packTrees(t: readonly Placed[], box): Uint8Array                                             // 나무 하나 8바이트: x·z·y u16, 키 u8, 종·돌림 u8
```
시험(합성 높이): 원뿔 셋 → 꼭대기 셋(±1m)·키 맞음 · 평평한 지붕은 나무가 아니다 · 45° 넘는 바위와 벽 3m 안에는 없다 · 묶고 풀면 ±0.1m.
자리: 골짜기 5 × 4km 가운데 코스에서 꼭대기가 보이는 나무만(숲 속에 묻혀 안 보이는 나무는 굽지 않는다). 45° 넘는 땅은 사진에 맡긴다.

### D2: 나무 그림 — `scripts/assets/conifers.mjs`

`treeBake.browser.js`에 재질 이름 규칙·프레임 비율(가로 < 세로)을 인자로 더한다(기본값이면 `trees.mjs`의 결과가 그대로). 16시점 색(알파)·노멀(RG)·하늘 보임(B). 게임에서는 워커가 BC3로 압축해 올린다(`blockCompress.ts`에 `compressCutout`, 시험: 알파 계단 ±2, 단색 정확).

### D3: 숲 — `forest.ts`

나무마다 인스턴스 16바이트. 거리 단계 셋(도로 기준): 120m 안 = 두 시점 섞기 + 노멀 + 그림자, 그 밖 = 한 시점 + 노멀, 멀리 = 한 시점·방향별 묶음. 칸 나누기는 `forestCells`(순수 함수, 시험: 모든 나무가 정확히 한 칸·그리기 묶음 상한·품질별 솎기는 먼 나무부터).
브라우저 시험: 셰이더 오류 0 · 날씨를 바꿔도 프로그램 수 그대로 · 버리면 자원이 풀린다.

### D4: 풀 — `grass.ts` + 풀 그림 `scripts/assets/alps/grass.mjs`

땅 메시를 위에서 한 번 그려 높이 지도(1m, 코스 둘레)를 만들고 풀 자리가 읽는다. 80m 안, 46m부터 키를 줄인다. 도로·연석·바위·숲바닥에는 없다. 땅 색 함수를 그대로 쓴다. 시험: `grassPatch`(칸 돌려쓰기 — 카메라가 움직여도 같은 자리의 풀은 같은 풀) · 도로 위에 풀 없음. 낮음에서는 끈다, 중간은 반.

### D5: 바위 — `rocks.ts`

깎은 비탈의 평평한 면을 굽기에서 실제 절벽의 요철로 깨뜨리고(`carve`의 깎은 면에만, 벽 안쪽·도로에는 0), 바위 스캔 덩어리를 군데군데 박는다. 시험: 도로·길옆 높이는 그대로 · 깎은 면의 거칠기가 늘어난다 · 바위가 벽 2m 안에 없다.

### D6: 집 — `houses.ts` + 단계 `houses`

swissBUILDINGS3D에서 코스 1.5km 안 건물의 네모(자리·방향·크기·높이)를 뽑는다. 도로·벽에서 12m 안은 뺀다. 샬레 모델을 크기에 맞춰 늘려 세우고(1.3배까지, 색 조금씩) 한 묶음으로 그린다.

### D7: 눈 장면 — 공기와 눈 덮임

기준 `game-render/snow-valley.jpg`. ① 공기층(`HAZE_MUL.snow`) ② 바위 층이 드러나게 눈 덮임(`snowCover`) ③ 눈 사이로 나온 풀·나무 위의 눈. 같은 자리에서 산의 명암 폭(5~95%)을 재서 시험 그림(97)에 맞추고 나란히 놓는다.

### D8: 재기 — 세 코스를 같은 날 번갈아. 넘으면 풀 → 먼 나무 → 바위 순으로 줄인다(해상도는 낮추지 않는다).

# E~H. 다음

- **E 출발 직선**(5): `venue.ts`를 트랙 이름·필요한 인자만 받게 좁혀 쓴다. **관문 ②**: 설계 6절 합격 기준 전부(높음·중간·낮음).
- **F 시간대·날씨 열두 조합**(6). **관문 ③**: 사용자 화면 확인 + 랜딩 사진 고르기(시간대·날씨·장소·구도가 다른 후보 여러 장을 랜딩 띠 비율로, 눈 장면 포함 — 사용자가 고른다).
- **G 로딩·트랙 바꾸기·시네마틱·메뉴 구도**(7).
- **H 기록·서버 한도·랜딩·문서**(8) → 전체 시험·리뷰·세 코스 성능(9) → PR → 승인 뒤 배포.
