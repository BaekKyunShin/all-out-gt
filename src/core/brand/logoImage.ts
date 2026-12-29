import { assetUrl } from '../assetUrl';
import { LOGO_PATH } from './logo';

/** 로고 원본 주소. */
export const logoUrl = (): string => assetUrl(LOGO_PATH);

let loading: Promise<HTMLImageElement> | undefined;
let ready: HTMLImageElement | null = null;

/**
 * 로고 그림을 한 번만 받아 둔다(캔버스에 그리는 트랙 간판용). load 이벤트로 기다린다(SVG의 decode()는 브라우저마다 믿기 어렵다).
 * 실패하면 거절된 약속 — 간판은 먹색 판만 남고, 다음에 부르면 다시 받는다.
 */
export function loadLogoImage(): Promise<HTMLImageElement> {
  loading ??= new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ready = img;
      resolve(img);
    };
    img.onerror = () => {
      loading = undefined;
      reject(new Error(`로고 그림을 받지 못했다: ${img.src}`));
    };
    img.src = logoUrl();
  });
  return loading;
}

/** 다 받은 로고 그림. 아직이면 null. */
export function logoImage(): HTMLImageElement | null {
  return ready;
}
