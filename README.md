<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/assets/brand/logo.svg">
  <img src="public/assets/brand/logo-plate.svg" alt="ALL OUT GT" width="360">
</picture>

브라우저에서 바로 달리는 실사 3D 레이싱 게임

**[플레이하기](https://all-out-gt.vercel.app)**

![해안 서킷을 노을 속에 달리는 람보르기니 아벤타도르 SVJ](docs/images/hero.jpg)

</div>

## 소개

ALL OUT GT는 설치 없이 PC 브라우저에서 즐기는 레이싱 게임입니다. 실제 차 12종 가운데 하나를 골라 AI 상대 최대 7대와 해안 서킷이나 도심 서킷을 달립니다. 시간대(낮·노을·밤)와 날씨(맑음·비·안개·눈)를 고를 수 있고, 날씨에 따라 노면 접지력도 달라집니다.

기록 도전 모드에서는 혼자 한 바퀴를 달리며 내 최고 기록을 담은 반투명한 차와 겨룹니다. 닉네임과 비밀번호로 계정을 만들어 로그인하면 새 기록이 자동으로 서버에 올라가고, 트랙과 노면 상태별 전체 순위에서 다른 사람의 기록과 견줄 수 있습니다.

<table>
<tr>
<td><img src="docs/images/city-night-rain.jpg" alt="비 오는 밤의 도심 서킷"></td>
<td><img src="docs/images/coast-day.jpg" alt="맑은 낮의 해안 서킷"></td>
</tr>
<tr>
<td align="center">비 오는 밤, 도심 서킷</td>
<td align="center">맑은 낮, 해안 서킷</td>
</tr>
</table>

## 시작하기

1. [all-out-gt.vercel.app](https://all-out-gt.vercel.app)에 접속합니다.
2. 타이틀 화면에서 Enter를 누르고 **레이스 시작 → 출발**을 고릅니다.

데스크톱용 크롬·엣지·사파리 최신 버전과 키보드가 필요합니다. 모바일 기기는 지원하지 않습니다.

## 조작법

| 키 | 동작 |
|:---:|---|
| ↑ / ↓ | 가속 / 브레이크 (멈춘 상태에서 계속 누르면 후진) |
| ← → | 조향 |
| Space | 드리프트 |
| Shift | 부스트 |
| C | 시점 전환 |
| R | 트랙 복귀 |
| Esc | 일시정지 |
| H | 조작 안내 표시·숨김 |
| F | 전체 화면 |

변속은 자동이고, 한글 자판 상태에서도 그대로 동작합니다. 메뉴에서는 방향키로 이동하고 Enter로 고르며 Esc로 돌아갑니다. 출발 전 카운트다운 동안에는 화면 가운데에 조작 안내가 표시됩니다.

![카운트다운 중 표시되는 조작 안내](docs/images/controls.jpg)

## 화면 구성

<table>
<tr>
<td><img src="docs/images/garage.jpg" alt="차고"></td>
<td><img src="docs/images/setup.jpg" alt="레이스 설정"></td>
</tr>
<tr>
<td align="center">차고: 차와 색상 선택</td>
<td align="center">레이스 설정: 트랙·시간대·날씨·랩·상대 수</td>
</tr>
<tr>
<td><img src="docs/images/cinematic.jpg" alt="출발 전 시네마틱"></td>
<td><img src="docs/images/results.jpg" alt="레이스 결과"></td>
</tr>
<tr>
<td align="center">출발 전 시네마틱</td>
<td align="center">레이스 결과</td>
</tr>
</table>

## 자주 묻는 질문

#### Q. 화면이 끊기거나 느려요

메인 메뉴의 설정에서 그래픽 품질을 '중간'이나 '낮음'으로 낮춰 보세요. 게임이 프레임에 맞춰 해상도를 자동으로 조절하지만, 오래된 노트북에서는 품질을 직접 낮추는 편이 낫습니다.

#### Q. 기록이 사라졌어요

기록은 브라우저 안(localStorage)에 저장됩니다. 다른 브라우저나 시크릿 창에서는 기록이 따로 관리되며, 브라우저 데이터를 지우면 기록도 함께 지워집니다. 전체 순위에 올라간 기록은 서버에 저장되므로 브라우저 데이터를 지워도 순위표에는 남습니다(계정을 지우면 함께 지워집니다).

#### Q. 차가 벽에 끼었어요

R을 누르면 그 자리에서 도로 가운데로 돌아옵니다. 부스트 게이지는 그대로 유지됩니다.

#### Q. 게임패드를 쓸 수 있나요?

아직은 키보드만 지원합니다.

## 로컬에서 실행하기

Node.js 22 이상이 필요합니다.

```bash
git clone https://github.com/BaekKyunShin/all-out-gt.git
cd all-out-gt
npm install
npm run dev    # http://localhost:5173
```

배포용 빌드는 `npm run build`, 단위 테스트는 `npm test`로 실행합니다. 주소 뒤에 `?track=city&tod=night&weather=rain`처럼 파라미터를 붙이면 메뉴를 거치지 않고 해당 조건으로 바로 시작합니다. 전체 파라미터는 [`CLAUDE.md`](CLAUDE.md)에 정리되어 있습니다.

## 기술 스택

TypeScript, three.js(WebGL), Vite로 만들었고 UI는 프레임워크 없이 DOM과 CSS로 구성했습니다. 차량 물리는 렌더링과 분리된 120Hz 고정 스텝 시뮬레이션이며, AI도 플레이어와 같은 물리 모델로 달립니다. 엔진음은 녹음 파일 없이 코드로 합성합니다. 온라인 순위 서버는 Vercel 함수와 Neon Postgres로 돌아가며, 브라우저가 보낸 랩 타임을 그대로 믿지 않고 조작 기록을 같은 물리 시뮬레이션으로 다시 달려 검증합니다.

## 라이선스

코드와 직접 제작한 콘텐츠는 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.ko)을 따릅니다([`LICENSE`](LICENSE)). 출처를 밝히면 비상업적 목적에 한해 사용하거나 수정할 수 있고, 수정본은 같은 라이선스로 공개해야 합니다.

외부 에셋은 각 원작자의 라이선스를 따릅니다. 전체 목록은 [`public/assets/credits.json`](public/assets/credits.json)과 게임 안 크레딧(메인 메뉴에서 C)에서 확인할 수 있습니다.

| 에셋 | 출처 | 라이선스 |
|---|---|---|
| 차 모델 12종 | Sketchfab | CC BY-NC-SA 9종, CC BY-NC 1종, CC BY 2종 |
| 관중 3D 스캔 8종 | Sketchfab | CC BY |
| 하늘 HDRI, 텍스처, 소품 | Poly Haven, ambientCG | CC0 |
| 글꼴 4종 (Wanted Sans 등) | npm 패키지 | SIL OFL 1.1 |

차 모델 10종이 비상업 조건이므로 이 게임과 파생물은 상업적으로 이용할 수 없습니다. 게임에 나오는 자동차 브랜드와 모델명은 각 소유자의 상표이며, 이 프로젝트는 제조사와 관계가 없습니다.
