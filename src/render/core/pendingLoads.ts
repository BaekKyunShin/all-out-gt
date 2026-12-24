import { DefaultLoadingManager } from 'three';

let pending = false;
DefaultLoadingManager.onStart = () => {
  pending = true;
};
DefaultLoadingManager.onLoad = () => {
  pending = false;
};

/** three의 로더로 받는 중인 그림·모델이 있다(워커가 받는 알프스 자료는 세지 않는다 — 장면의 loaded가 알린다). */
export const loadsPending = (): boolean => pending;
