/**
 * ALL OUT GT 로고: 확정 디자인 파일 하나(public/assets/brand/logo.svg — 크롬 ALL OUT + 빨간 GT 판, 어두운 바탕용)를
 * 타이틀·메인 화면(<img>)과 트랙 자사 간판(캔버스, logoImage.ts)이 그대로 쓴다. 모양·색·비율은 파일이 정한다(여기서 바꾸지 않는다).
 * 스크립트(scripts/assets/brand.mjs)가 node로 바로 읽으므로 다른 모듈·import.meta를 쓰지 않는다.
 */

export const LOGO_NAME = 'ALL OUT GT';

/** 공개 주소(사람이 읽고 칠 꼴 — 결과 화면의 로고 옆). 주소를 옮길 때 놓치지 않게 site/address.test.ts가 지킨다. */
export const SITE_HOST = 'alloutgt.com';

/** 원본 파일 경로(배포 기준 경로 BASE_URL 아래, public/ 안). */
export const LOGO_PATH = 'assets/brand/logo.svg';

/** 원본 파일의 크기(viewBox). 그림자 자리까지 포함한 상자라 칠한 그림은 아래·오른쪽이 조금 비어 있다. */
export const LOGO_SIZE = { w: 798.98, h: 260 } as const;
