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

슈퍼카를 골라 해안과 도심 서킷에서 AI 상대와 레이스해요. 기록 도전에서는 내 최고 기록을 그대로 따라 달리는 반투명한 차와 겨뤄요. 로그인하면 기록이 계정에 남아요.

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

변속은 자동이에요. 한글 자판 그대로 눌러도 돼요.

## 개발

TypeScript, three.js, Vite로 만들었어요. Node.js 22 이상이 필요해요.

```bash
git clone https://github.com/BaekKyunShin/all-out-gt.git
cd all-out-gt
npm install
npm run dev     # http://localhost:5173
npm test        # 단위 테스트
npm run build   # 배포용 빌드
```

주소에 `?track=city&tod=night&weather=rain`을 붙이면 메뉴 없이 그 조건으로 바로 출발해요. 다른 주소 옵션은 [`CLAUDE.md`](CLAUDE.md)에 있어요.

## 라이선스

코드와 직접 만든 콘텐츠는 [CC BY-NC-SA 4.0](LICENSE)이에요. 차 모델 같은 외부 에셋은 원작자의 라이선스를 따라요. 차 모델 대부분이 비상업 조건이라 이 게임과 파생물은 상업적으로 쓸 수 없어요.

<details>
<summary>외부 에셋 출처</summary>

| 에셋 | 출처 | 라이선스 |
|---|---|---|
| 차 모델 12종 | Sketchfab | CC BY-NC-SA 9종, CC BY-NC 1종, CC BY 2종 |
| 관중 3D 스캔 8종 | Sketchfab | CC BY |
| 하늘 HDRI, 텍스처, 소품 | Poly Haven, ambientCG | CC0 |
| 글꼴 | npm 패키지 | SIL OFL 1.1 |

전체 목록은 [`credits.json`](public/assets/credits.json)과 게임 안 크레딧(메인 메뉴에서 <kbd>C</kbd>)에 있어요.

</details>

<sub>자동차 브랜드와 모델명은 각 소유자의 상표예요. 이 프로젝트는 제조사와 관계가 없어요.</sub>
