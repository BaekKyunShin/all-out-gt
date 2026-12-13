import { randomBytes, scryptSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password';

/** 비밀번호 변환(설계 3-2): scrypt N=2¹⁴·r=8·p=5, 16바이트 소금, 32바이트 값, 변수를 같이 적는다. 한 번에 100ms 남짓이라 시험 수를 줄였다. */

const PW = 'correct horse 배터리';

describe('비밀번호 변환', () => {
  it('scrypt$N$r$p$소금$값 꼴 — 같은 비밀번호도 소금 때문에 매번 다르고, 둘 다 맞는다', async () => {
    const a = await hashPassword(PW);
    const b = await hashPassword(PW);
    const [alg, n, r, p, salt, key] = a.split('$');
    // OWASP 최소(N=2¹⁴·r=8이면 p=5 — 같은 메모리 16MiB에 계산을 늘린 선택지)
    expect([alg, n, r, p]).toEqual(['scrypt', '16384', '8', '5']);
    expect(Buffer.from(salt!, 'base64')).toHaveLength(16);
    expect(Buffer.from(key!, 'base64')).toHaveLength(32);
    expect(a).not.toBe(b);
    expect(await verifyPassword(PW, a)).toBe(true);
    expect(await verifyPassword(PW, b)).toBe(true);
    expect(a).not.toContain(PW);
  });

  it('틀린 비밀번호는 거짓(한 글자·대소문자·앞뒤 공백도 다르다)', async () => {
    const h = await hashPassword(PW);
    for (const wrong of ['correct horse 배터리!', 'Correct horse 배터리', ` ${PW}`, ''])
      expect(await verifyPassword(wrong, h), wrong).toBe(false);
  });

  it('풀어 쓴 한글(NFD)로 넣어도 같은 비밀번호다(src/online/password.ts의 normalizePassword)', async () => {
    const h = await hashPassword(PW.normalize('NFD'));
    expect(await verifyPassword(PW, h)).toBe(true);
    expect(await verifyPassword(PW.normalize('NFD'), await hashPassword(PW))).toBe(true);
  });

  it('변수를 다르게 적은 저장값도 그 변수로 비교한다(나중에 변수를 올려도 옛 계정이 로그인된다)', async () => {
    const salt = randomBytes(16);
    const key = scryptSync(PW, salt, 32, { N: 1024, r: 4, p: 2 });
    const stored = ['scrypt', 1024, 4, 2, salt.toString('base64'), key.toString('base64')].join('$');
    expect(await verifyPassword(PW, stored)).toBe(true);
    expect(await verifyPassword('다른 비밀번호입니다', stored)).toBe(false);
  });

  it('망가진 저장값은 예외 없이 거짓', async () => {
    const good = await hashPassword(PW);
    const [, , , , salt, key] = good.split('$');
    const bad = [
      '',
      'scrypt',
      `bcrypt$16384$8$1$${salt}$${key}`,
      `scrypt$16384$8$1$${salt}$`,
      `scrypt$16384$8$1$$${key}`,
      `scrypt$abc$8$1$${salt}$${key}`,
      `scrypt$1000$8$1$${salt}$${key}`, // N이 2의 거듭제곱이 아니다
      `scrypt$1048576$8$1$${salt}$${key}`, // 메모리 상한을 넘는다
      `scrypt$16384$8$1$${salt}$====`, // 값이 비어 보이는 base64
      `scrypt$16384$8$1$${salt}$${key}$더`,
    ];
    for (const stored of bad) expect(await verifyPassword(PW, stored), stored).toBe(false);
  });
});
