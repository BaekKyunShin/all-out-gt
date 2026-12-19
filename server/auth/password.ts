import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { normalizePassword } from '../../src/online/password';

/**
 * 비밀번호 변환(설계 3-2): Node 기본 scrypt(N=2¹⁴, r=8, p=5 — OWASP 최소 중 메모리 16MiB에 계산을 늘린 선택지, 한 번에 100ms 남짓),
 * 16바이트 소금, 32바이트 값. 저장값에 변수를 같이 적어 나중에 변수를 올려도 옛 저장값은 적힌 변수로 비교한다. 원문은 어디에도 남기지 않는다.
 * 브라우저와 같은 꼴(normalizePassword — NFC)로 바꾼 뒤 변환한다: 기기마다 한글 자모를 다르게 넣어도 같은 비밀번호다.
 */

const PARAMS = { N: 16384, r: 8, p: 5 } as const;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
/** 저장값의 변수가 아무리 커도 이만큼만 쓴다(넘으면 거짓). N=2¹⁴·r=8은 16MiB(p는 메모리를 거의 늘리지 않는다 — 차례로 돈다). */
const MAX_MEM = 64 * 1024 * 1024;
/** 이보다 짧은 값은 망가진 저장값으로 본다(빈 값끼리 비교하면 참이 된다). */
const MIN_KEY_BYTES = 16;

const scrypt = (pw: string, salt: Buffer, len: number, o: ScryptOptions): Promise<Buffer> =>
  new Promise((ok, fail) => scryptCb(pw, salt, len, o, (e, key) => (e ? fail(e) : ok(key))));

/** 비밀번호 → `scrypt$N$r$p$소금$값`(소금·값은 base64). */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await scrypt(normalizePassword(pw), salt, KEY_BYTES, { ...PARAMS, maxmem: MAX_MEM });
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

/** 저장값에 적힌 변수로 다시 변환해 같은 시간에 비교한다(timingSafeEqual). 망가진 저장값은 예외 없이 거짓. */
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4]!, 'base64');
  const want = Buffer.from(parts[5]!, 'base64');
  if (!salt.length || want.length < MIN_KEY_BYTES) return false;
  try {
    const got = await scrypt(normalizePassword(pw), salt, want.length, { N, r, p, maxmem: MAX_MEM });
    return timingSafeEqual(got, want);
  } catch {
    return false; // 변수가 틀렸거나(N이 2의 거듭제곱이 아님 등) 메모리 상한을 넘는다
  }
}
