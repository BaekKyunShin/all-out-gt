<a href="https://all-out-gt.vercel.app"><img src="docs/readme/banner.jpg" alt="ALL OUT GT" width="100%"></a>

<p align="center">
  <b>설치 없이 바로 달리는 무료 3D 레이싱</b><br>
  <a href="https://all-out-gt.vercel.app">all-out-gt.vercel.app</a>
  <br><sub>PC 키보드 전용 · 크롬, 엣지, 사파리 최신 버전</sub>
</p>

<p align="center">
  <img src="docs/readme/hud.jpg" width="49%" alt="도심 서킷을 달리는 주행 화면. 랩 타임, 순위, 속도계가 보인다">
  <img src="docs/readme/night-rain.jpg" width="49%" alt="비 내리는 밤 네오 시티를 달리는 주황색 맥라렌">
  <img src="docs/readme/grid-crowd.jpg" width="49%" alt="관중석 앞 직선을 줄지어 달리는 차들">
  <img src="docs/readme/day-front.jpg" width="49%" alt="한낮 서킷의 커브를 도는 빨간 람보르기니">
</p>

## 소개

ALL OUT GT는 PC 브라우저에서 바로 즐기는 3D 레이싱 게임입니다. 따로 설치하거나 가입하지 않아도 주소만 열면 바로 달릴 수 있습니다.

- **서킷 두 곳**: 바다를 끼고 도는 크레센트 베이와 유리 빌딩 사이를 지나는 네오 시티를 달려요.
- **시간대와 날씨**: 낮·노을·밤과 맑음·비·안개·눈을 골라 달릴 수 있고, 비나 눈이 오면 노면이 미끄러워져요.
- **레이스**: AI 상대 최대 7대와 겨루고, 드리프트·슬립스트림·추월로 모은 부스트로 치고 나가요.
- **기록 도전**: 내 최고 기록대로 달리는 반투명한 차와 한 바퀴를 겨뤄요. 로그인하면 기록이 계정에 남아요.

## 시작하기

1. [all-out-gt.vercel.app](https://all-out-gt.vercel.app)에서 **게임 시작**을 누릅니다.
2. 타이틀 화면에서 <kbd>Enter</kbd>를 누르고 **레이스 시작** 또는 **기록 도전**을 고릅니다.
3. 차와 서킷, 조건을 정한 뒤 **출발**을 누릅니다.

## 조작법

| 키 | 동작 |
|:---:|---|
| <kbd>↑</kbd> <kbd>↓</kbd> | 가속과 브레이크 (서 있을 때 ↓는 후진) |
| <kbd>←</kbd> <kbd>→</kbd> | 방향 전환 |
| <kbd>Space</kbd> | 드리프트 |
| <kbd>Shift</kbd> | 부스트 |
| <kbd>C</kbd> | 시점 전환 |
| <kbd>R</kbd> | 트랙으로 복귀 |
| <kbd>Esc</kbd> | 일시정지 |
| <kbd>F</kbd> | 전체 화면 |
| <kbd>Backspace</kbd> | 기록 도전 다시 시작 (맥은 <kbd>delete</kbd>) |

변속은 자동입니다. 한글 자판 그대로 눌러도 돼요.

## 자주 묻는 질문

<details>
<summary>무료인가요?</summary>
<br>
네, 무료예요. 결제도 광고도 없어요.
</details>

<details>
<summary>휴대폰에서도 되나요?</summary>
<br>
PC 전용이에요. 키보드로 하는 게임이라 PC에서 열어 주세요.
</details>

<details>
<summary>어떤 PC가 필요한가요?</summary>
<br>
크롬이나 엣지, 사파리 최신 버전과 키보드만 있으면 돼요. 화면이 끊기면 게임 설정에서 그래픽 품질을 낮춰 보세요.
</details>

<details>
<summary>기록은 어디에 남나요?</summary>
<br>
로그인하면 계정에 남아요. 다른 PC에서 로그인해도 그대로 보여요.
</details>

<details>
<summary>랭킹과 온라인 대전은 언제 열리나요?</summary>
<br>
아직 준비 중이에요. 열리면 소식에서 알려 드릴게요.
</details>

## 개발

Node.js 22 이상이 필요합니다.

```bash
git clone https://github.com/BaekKyunShin/all-out-gt.git
cd all-out-gt
npm install
npm run dev     # http://localhost:5173
npm test        # 단위 테스트
npm run build   # 배포용 빌드
```

주소에 `?track=city&tod=night&weather=rain`을 붙이면 메뉴 없이 그 조건으로 바로 출발합니다. 다른 주소 옵션은 [`CLAUDE.md`](CLAUDE.md)에 정리해 두었어요.

TypeScript, three.js(WebGL), Vite로 만들었습니다. UI는 프레임워크 없이 DOM과 CSS로 짰고, 차 물리는 화면 렌더링과 별도로 120Hz로 계산합니다. AI 차도 플레이어와 같은 물리로 달리고, 엔진음은 녹음 파일 없이 코드로 합성해요.

## 라이선스

코드와 직접 만든 콘텐츠는 [CC BY-NC-SA 4.0](LICENSE)입니다. 차 모델 같은 외부 에셋은 원작자의 라이선스를 따릅니다. 차 모델 대부분이 비상업 조건이라 이 게임과 파생물은 상업적으로 쓸 수 없어요.

<details>
<summary>외부 에셋 출처</summary>

| 에셋 | 출처 | 라이선스 |
|---|---|---|
| 차 모델 12종 | Sketchfab | CC BY-NC-SA 9종, CC BY-NC 1종, CC BY 2종 |
| 관중 3D 스캔 8종 | Sketchfab | CC BY |
| 하늘 HDRI, 텍스처, 소품 | Poly Haven, ambientCG | CC0 |
| 글꼴 | npm 패키지 | SIL OFL 1.1 |

전체 목록은 [`credits.json`](public/assets/credits.json)과 게임 안 크레딧(메인 메뉴에서 <kbd>C</kbd>)에 있습니다.

</details>

<sub>자동차 브랜드와 모델명은 각 소유자의 상표입니다. 이 프로젝트는 제조사와 관계가 없습니다.</sub>
