/**
 * 브라우저가 보는 공개 출처(`proto://host`). Vercel 같은 앞단(프록시)을 거치면 함수가 받는 요청 주소가 http나 내부 호스트일 수 있어,
 * 앞단이 붙이는 머리글을 먼저 본다: proto = x-forwarded-proto의 첫 값(http·https만) → 없으면 요청 주소,
 * host = x-forwarded-host의 첫 값 → host 머리글 → 요청 주소. 대소문자·기본 포트는 URL이 정리한다.
 * 다른 사이트의 페이지는 이 머리글을 붙여 보낼 수 없다(사용자 지정 머리글은 사전 확인을 부르고, 이 API는 거기에 답하지 않는다) —
 * 그래서 요청 위조 막기(Origin 비교)와 쿠키의 Secure 판단에 쓸 수 있다.
 */
export function publicOrigin(req: Request): string {
  const url = new URL(req.url);
  const first = (name: string): string | undefined => req.headers.get(name)?.split(',')[0]?.trim() || undefined;
  const p = first('x-forwarded-proto')?.toLowerCase();
  const proto = p === 'http' || p === 'https' ? p : url.protocol.slice(0, -1);
  const host = first('x-forwarded-host') ?? first('host') ?? url.host;
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return url.origin;
  }
}
