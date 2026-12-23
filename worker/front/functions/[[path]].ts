export const onRequest: PagesFunction<{ ROOM: Fetcher }> = ({ request, env }) => env.ROOM.fetch(request);
