import { httpApi, type Api } from '../src/online/api';
import { copyText, mountCopy } from './copyLink';

/**
 * 친구 방 초대 안내: 초대 링크(/?room=482913)를 휴대폰 · 터치 전용 기기에서 연 화면. 게임은 PC에서만 되니 PC로 옮겨 갈 길(코드 · 링크 복사)을 보인다.
 * 가르기와 코드 넣기는 site/index.html의 인라인 스크립트가 그리기 전에 하고, 여기서는 방장 이름을 묻고 복사를 맡는다.
 * 방이 가득 찼는지는 묻지 않는다: PC로 옮겨 가는 사이에 자리가 날 수 있고, 게임이 들어갈 때 알린다.
 */

interface InviteDeps {
  api?: Pick<Api, 'room'>;
  copy?: (text: string) => Promise<boolean>;
  origin?: string;
}

/** 초대 안내가 깔려 있으면 맡고 참. 아니면(랜딩) 거짓. */
export function mountInvite({ api = httpApi(), copy = copyText, origin = location.origin }: InviteDeps = {}): boolean {
  const root = document.documentElement;
  const page = document.querySelector<HTMLElement>('.invite');
  const code = root.dataset.invite;
  if (code === undefined || !page) return false;
  const $ = <T extends Element = HTMLElement>(sel: string): T => page.querySelector<T>(sel)!;
  const show = (): void => void (root.dataset.inviteShown = '');

  if (code === '') return true; // 코드 꼴이 아니다: 틀을 깔 때 이미 닫힌 방 안내로 세웠다
  void api.room(code).then(async (r) => {
    // 묻지 못했으면(끊김 · 서버 오류) 방이 있는 것으로 본다: 코드는 PC에서 다시 확인한다
    if (r.ok && !r.value.room) {
      $('[data-invite-open]').hidden = true;
      $('[data-invite-gone]').hidden = false;
    } else if (r.ok && r.value.room?.host) $('.invite__who').textContent = `${r.value.room.host} 님이`;
    // 글꼴이 늦으면 큰 숫자가 다른 글꼴로 섰다가 바뀐다
    await document.fonts?.ready;
    show();
  });

  const link = `${origin}/?room=${code}`;
  const button = $<HTMLButtonElement>('.invite__copy');
  mountCopy(
    button,
    link,
    () => {
      // 다시 눌러도 안 되는 버튼은 치우고 손으로 복사할 링크를 둔다
      button.hidden = $('.invite__or').hidden = true;
      $('.invite__link').textContent = link;
      $('.invite__fail').hidden = false;
    },
    copy,
  );
  return true;
}
