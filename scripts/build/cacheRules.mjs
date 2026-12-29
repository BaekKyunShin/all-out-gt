// 1년 캐시를 이 배포에 실제로 실린 자료의 지문에만 준다: .vercel/output/config.json의 `?v=` 규칙(vercel.json이 만든다)에 지문 목록을 적어 넣는다.
// 실행: npm run build:vercel의 끝(vercel build → functions.mjs → 이것). 이 파일만 다시 돌려도 된다(같은 결과): node scripts/build/cacheRules.mjs [.vercel/output 자리]
// 까닭: vercel.json에 적을 수 있는 조건은 「v가 있으면」뿐이고, Vercel은 404에도 그 머리글을 붙인다. 그대로 두면
//   ① 파일이 빠진 채 올라간 동안 온 사람의 브라우저에 404가 1년 남아, 고쳐 올려도 그 사람만 계속 깨져 보인다.
//   ② 배포 때 열려 있던 탭이 옛 지문으로 물으면 새 파일이 옛 주소로 1년 남아, 그 판으로 되돌렸을 때 그 사람만 산이 깨진다.
//   목록에 없는 지문은 규칙에 걸리지 않는다 — 다음에 올 때 되묻는다.
// 규칙이나 자료를 찾지 못하면 아무것도 바꾸지 않고 0이 아닌 코드로 끝난다 — 그때는 올리지 않는다.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicPrints } from '../../site/assetPrints.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = resolve(process.argv[2] ?? join(ROOT, '.vercel/output'));
const file = join(out, 'config.json');

const stamped = (route) => route.has?.some((c) => c.type === 'query' && c.key === 'v');

try {
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const rules = config.routes.filter(stamped);
  if (rules.length !== 1) throw new Error(`「?v=」 규칙이 하나가 아니다(${rules.length}개) — vercel.json의 headers를 본다`);
  // static에는 이름에 해시가 붙은 묶음과 글꼴도 있다: 지문은 public에서 온 것에만 붙는다.
  const prints = [...publicPrints(join(out, 'static'))].filter(([path]) => existsSync(join(ROOT, 'public', path))).map(([, print]) => print);
  if (!prints.length) throw new Error(`실린 자료가 없다(${join(out, 'static')})`);
  const list = [...new Set(prints)].sort();
  rules[0].has = rules[0].has.map((c) => (c.key === 'v' ? { ...c, value: { inc: list } } : c));
  writeFileSync(file, JSON.stringify(config, null, 2));
  console.log(`[cache] 1년 캐시: 이 배포에 실린 자료의 지문 ${list.length}개`);
} catch (e) {
  console.error(`[cache] ${e.message}`);
  process.exitCode = 1;
}
