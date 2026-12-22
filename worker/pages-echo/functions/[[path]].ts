/** 모든 요청(WebSocket 연결 포함)을 메아리 방 Worker에 그대로 넘긴다. 열쇠 확인은 Worker가 한다. */
export const onRequest: PagesFunction<{ ROOM: Fetcher }> = ({ request, env }) => env.ROOM.fetch(request);
