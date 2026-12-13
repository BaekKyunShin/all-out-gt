/**
 * DB 접속 문자열(DATABASE_URL) 다루기. 배포 함수(server/http)와 스키마 적용 스크립트(scripts/db/apply-schema.mjs — Node가 이 파일을
 * 타입만 지우고 바로 읽는다)가 같이 쓴다 → 아무것도 가져오지 않는다.
 * 접속 문자열에는 비밀번호가 들어 있다: 로그·화면에 그대로 내지 않는다(설계 6절).
 */

/**
 * Neon 드라이버와 같은 규칙으로 접속 문자열을 미리 본다(postgres(ql):// + 사용자 · 호스트 · DB 이름). 드라이버는 첫 질의 때에야 보고,
 * 틀리면 오류 문장에 접속 문자열(비밀번호 포함)을 그대로 싣는다 — 그 문장이 로그·화면에 나가지 않게 먼저 거른다.
 */
export function validDbUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    if (protocol !== 'postgres:' && protocol !== 'postgresql:') return false;
    const { username, hostname, pathname } = new URL(`http:${url.slice(protocol.length)}`);
    return !!username && !!hostname && hostname !== '-' && !!pathname && pathname !== '/';
  } catch {
    return false;
  }
}

/**
 * 내보낼 오류 문장에서 DB 접속 문자열(postgres(ql)://…)을 가린다(Neon 드라이버는 접속 문자열을 오류 문장에 싣기도 한다).
 * 접속 문자열을 주면 그 문자열과 비밀번호(그대로 · %-풀린 꼴)가 주소 꼴이 아닌 자리에 나와도 가린다 — 형식이 틀린 값이어도 된다.
 */
export function redactDbUrl(message: string, url?: string): string {
  let out = message;
  for (const secret of url ? secretsOf(url) : []) out = out.split(secret).join('…');
  return out.replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://…');
}

/** 접속 문자열 자체와 비밀번호(:// 뒤 마지막 @ 앞의 「사용자:」 다음) — 주소로 읽히지 않는 값에서도 찾는다. 긴 것부터. */
function secretsOf(url: string): string[] {
  const rest = url.slice(url.indexOf('://') + 3);
  const userinfo = rest.slice(0, Math.max(0, rest.lastIndexOf('@')));
  const colon = userinfo.indexOf(':');
  const password = colon < 0 ? '' : userinfo.slice(colon + 1);
  let decoded = password;
  try {
    decoded = decodeURIComponent(password);
  } catch {
    // %가 깨진 비밀번호는 그대로만 찾는다
  }
  return [url, password, decoded].filter((s) => s.length > 0).sort((a, b) => b.length - a.length);
}
