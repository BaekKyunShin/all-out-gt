import { runInNewContext } from 'node:vm';

export interface BootPhoto {
  name: string | undefined;
  /** head에 붙인 미리 받기 <link>의 속성. */
  preload: Record<string, string>;
  img: { src: string; srcset: string };
}

/**
 * 게임 index.html이 로딩 사진을 고르는 인라인 스크립트 둘(head · #boot-art img 바로 뒤)을 흉내 낸 문서에서 돌린다(시험 전용).
 * stored: 랜딩이 이 탭에 적어 둔 이름. broken: 저장소가 막힌 브라우저.
 */
export function bootPhoto(game: Document, stored: string | null, broken = false): BootPhoto {
  const codes = [...game.querySelectorAll('script:not([src])')].map((s) => s.textContent!).filter((c) => /bootPhoto|#boot-art img/.test(c));
  if (codes.length !== 2) throw new Error(`로딩 사진을 고르는 스크립트가 둘이 아니다: ${codes.length}`);
  const dataset: Record<string, string> = {};
  const links: Record<string, string>[] = [];
  const img = { src: '', srcset: '' };
  const context = {
    sessionStorage: {
      getItem: (k: string) => {
        if (broken) throw new Error('막힘');
        return k === 'apex-overdrive:boot-photo' ? stored : null;
      },
    },
    document: {
      documentElement: { dataset },
      createElement: () => {
        const attrs: Record<string, string> = {};
        return { attrs, setAttribute: (k: string, v: string) => (attrs[k] = v) };
      },
      head: { appendChild: (el: { attrs: Record<string, string> }) => links.push(el.attrs) },
      querySelector: (q: string) => (q === '#boot-art img' ? img : { getAttribute: (k: string) => links[0]?.[k] ?? null }),
    },
  };
  for (const c of codes) runInNewContext(c, context);
  if (links.length !== 1) throw new Error(`미리 받기가 하나가 아니다: ${links.length}`);
  return { name: dataset.bootPhoto, preload: links[0]!, img };
}
