# 운영 절차

사이트를 운영하는 사람이 급할 때 보는 한 장이다. SQL은 Neon 콘솔의 SQL Editor에 붙여 넣는다. `server/operations.test.ts`가 여기 적힌 SQL을 그대로 돌려 확인하니, 고치면 시험도 돌린다.

`<닉네임>` 자리에는 랭킹에 보이는 그대로 적는다(작은따옴표는 남긴다). 메일로 온 부탁이면 본인인지부터 확인한다. 내 정보를 보거나 고치거나 지워 달라는 메일은 받은 날부터 10일 안에 처리하고 답한다(개인정보 보호법 시행령 제41조 · 제43조 — 처리방침에는 날짜를 적지 않는다).

## 백업 남기기

지우거나 바꾸기 전, 그리고 스키마를 고치는 배포 전에 한다.

- Neon 콘솔 → Backup & restore → **Create snapshot**. 무료 요금제는 하나만 둘 수 있으니 옛것을 지우고 새로 찍는다.
- 방금 한 실수는 스냅숏 없이도 같은 화면에서 여섯 시간 안의 때로 되돌릴 수 있다.

## 누구인지 찾기

```sql
SELECT p.id, p.nickname, p.created_at,
  (SELECT count(*)::int FROM records WHERE player_id = p.id) AS records,
  (SELECT count(*)::int FROM race_results WHERE player_id = p.id) AS races
FROM players p WHERE p.nickname = '<닉네임>';
```

## 기록 지우기

한 사람의 한 코스를 랭킹에서 뺀다. 서킷은 `coast`(크레센트 베이) · `alpine`(알프스 밸리) · `canyon`(레드 캐니언) · `city`(네오 시티), 노면은 `dry` · `wet` · `snow`. 그 사람의 기록을 모두 지우려면 마지막 두 조건을 뺀다.

```sql
DELETE FROM records r USING players p
WHERE p.id = r.player_id AND p.nickname = '<닉네임>'
  AND r.track_id = 'coast' AND r.surface = 'dry';
```

지운 기록은 그 PC가 저절로 다시 올리지 않는다. 다시 달려 더 빠른 기록을 내면 올라간다.

## 닉네임 바꾸기

```sql
UPDATE players SET nickname = '<새 닉네임>', nickname_key = translate(lower('<새 닉네임>'), 'l10', 'iio')
WHERE nickname = '<닉네임>';
```

- 새 이름도 게임의 규칙을 따른다(2~12자, 한글 · 영문 · 숫자). 이미 누가 쓰는 이름이면 오류가 나고 바뀌지 않는다.
- 본인은 다음에 들어왔을 때 새 이름을 보고, 로그인도 새 이름으로 한다. 로그아웃한 사람은 알 길이 없으니 되도록 원래 이름이 짐작되게 짓는다.

## 모든 기기 로그아웃

PC방에서 로그아웃을 잊었다는 부탁이 왔을 때. 비밀번호로 다시 들어올 수 있다.

```sql
DELETE FROM sessions s USING players p WHERE p.id = s.player_id AND p.nickname = '<닉네임>';
```

## 계정 지우기

기록과 레이스 결과, 로그인까지 함께 지워진다. 스냅숏 말고는 되돌릴 수 없다.

```sql
DELETE FROM players WHERE nickname = '<닉네임>';
```

## 배포 되돌리기

메인 체크아웃에서 `vercel rollback`을 하면 바로 앞 배포로 돌아간다(무료 요금제는 하나 앞까지).

- DB와 친구 방 서버는 그대로다. 그 배포에서 스키마나 방 규칙을 바꿨으면 함께 본다.
- 되돌린 뒤에는 새로 올린 배포가 저절로 공개되지 않는다. 고친 판을 올리고 `vercel promote <새 배포 주소>`를 한 번 한다.

## 급할 때 끄기

- **친구 방만**: Vercel 환경 변수 `ROOM_OFF`를 `1`로 하고 다시 배포한다(환경 변수는 새 배포부터 적용된다). 켤 때는 그 값을 지우고 다시 배포한다. 달리던 방은 끝까지 간다.
- **이상한 접속이 몰릴 때**: Vercel의 Firewall → 오른쪽 위 ⋯ → **Enable Attack Mode**. 사람은 잠깐의 확인 뒤 들어오고, 고른 시간이 지나면 저절로 꺼진다. 켜 둔 동안에는 30분 점검이 실패했다고 메일이 온다.

## 점검 메일이 왔을 때

`.github/workflows/room-status.yml`이 30분마다 본다. 「첫 화면과 게임」이 깨졌으면 Vercel 화면에서 배포와 프로젝트 상태를 먼저 보고, 방금 올린 배포 탓이면 되돌린다. 「방 서버」만 깨졌으면 친구 방 말고는 모두 된다.
