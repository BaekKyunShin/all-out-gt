import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderLicenses } from './licenses';

/**
 * 라이브러리와 글꼴의 저작권 고지(배포의 /licenses.txt). MIT · OFL 등은 저작권 글을 함께 실어야 하는데, 압축한 JS에는 남지 않는다.
 * 빌드에 실제로 든 것이 다 있는지는 e2e/build.spec.ts가 결과물로 본다.
 */
const three = { name: 'three', version: '0.186.1', identifier: 'MIT', text: 'The MIT License\n\nCopyright © 2010-2026 three.js authors' };

describe('라이선스 한 장', () => {
  it('맨 앞에 UTF-8 표시가 있다 — 문자 집합을 알리지 않는 서버에서도 한글이 깨지지 않는다', () => {
    expect(renderLicenses([three]).startsWith('\ufeffALL OUT GT가')).toBe(true);
  });

  it('빌드가 모은 것마다 이름 · 버전 · 종류와 글 전체를 적는다', () => {
    const sheet = renderLicenses([three]);
    expect(sheet).toContain('three 0.186.1 (MIT)');
    expect(sheet).toContain(three.text);
  });

  it('패키지에 글이 없는 것은 만든 곳의 글로 채운다', () => {
    const sheet = renderLicenses([
      { name: 'gsap', version: '3.15.1', identifier: "Standard 'no charge' license: https://gsap.com/standard-license." },
      { name: 'pretendard', version: '1.3.9', identifier: 'OFL-1.1' },
      { name: 'wanted-sans', version: '1.0.3', identifier: 'OFL-1.1' },
    ]);
    for (const says of ['GreenSock. All rights reserved.', 'Kil Hyung-jin', 'Reserved Font Name Pretendard', 'The Wanted Sans Project Authors']) expect(sheet).toContain(says);
  });

  it('빌드가 모르는 것도 있다: three 안에 복사돼 든 두 라이브러리와 직접 내는 글꼴', () => {
    const sheet = renderLicenses([three]);
    for (const says of ['fflate', 'Arjun Barrett', 'meshoptimizer', 'Arseny Kapoulkine', 'NAVER Corporation', 'NanumSquareNeo', 'The Zalando Sans Project Authors']) expect(sheet).toContain(says);
  });

  it('직접 내는 글꼴 파일(site/fonts)마다 글이 있다', () => {
    const fonts = new Set(readdirSync('site/fonts').map((f) => f.replace(/-\d+(-latin)?\.woff2$/, '')));
    const texts = readdirSync('site/licenses').map((f) => f.replace(/\.txt$/, ''));
    for (const font of fonts) expect(texts).toContain(font);
  });

  it('three 안에 복사돼 든 것이 바뀌지 않았다(버전을 올려 다른 것이 들어오면 글도 다시 본다)', () => {
    const head = (file: string): string => readFileSync(`node_modules/three/examples/jsm/libs/${file}`, 'utf8').slice(0, 400);
    expect(head('fflate.module.js')).toContain('version 0.8.2');
    expect(head('meshopt_decoder.module.js')).toContain('MIT License');
  });

  it('글이 없는 것이 하나라도 있으면 빌드를 멈춘다(새 패키지를 더하고 잊지 않게)', () => {
    expect(() => renderLicenses([three, { name: 'new-lib', version: '1.0.0', identifier: 'MIT' }])).toThrow(/new-lib.*site\/licenses/);
  });

  it('OFL 글꼴은 저작권 줄과 라이선스 글이 모두 있다', () => {
    for (const f of ['pretendard', 'wanted-sans', 'nanum-square-neo', 'zalando-sans-expanded']) {
      const text = readFileSync(`site/licenses/${f}.txt`, 'utf8');
      expect(text, f).toMatch(/^Copyright /);
      for (const part of ['SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007', 'PERMISSION & CONDITIONS', 'TERMINATION', 'DISCLAIMER']) expect(text, `${f}: ${part}`).toContain(part);
    }
  });
});
