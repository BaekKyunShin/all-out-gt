/** 게임에서 나가면 가는 첫 페이지(랜딩). 개발 서버는 `/`가 게임이라 `/site/`(site/plugin.ts). */
export const HOME_URL = import.meta.env.DEV ? '/site/' : '/';
