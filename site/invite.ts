import { httpApi, type Api } from '../src/online/api';

/**
 * 친구 방 초대 안내: 초대 링크(/?room=482913)를 휴대폰 · 터치 전용 기기에서 연 화면. 게임은 PC에서만 되니 PC로 옮겨 갈 길(코드 · 링크 복사)을 보인다.
 * 가르기와 코드 넣기는 site/index.html의 인라인 스크립트가 그리기 전에 하고, 여기서는 방장 이름을 묻고 복사를 맡는다.
 * 방이 가득 찼는지는 묻지 않는다: PC로 옮겨 가는 사이에 자리가 날 수 있고, 게임이 들어갈 때 알린다.
 */

/** 「복사했습니다」를 보이는 시간(대기실의 「초대 링크 복사」와 같다). */
const COPIED_MS = 2000;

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
  const mark = (copied: boolean): void => {
    $('.invite__check').toggleAttribute('hidden', !copied);
    $('.invite__label').textContent = copied ? '복사했습니다' : '초대 링크 복사';
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener('click', async () => {
    const ok = await copy(link);
    clearTimeout(timer);
    if (ok) {
      mark(true);
      timer = setTimeout(() => mark(false), COPIED_MS);
      return;
    }
    // 다시 눌러도 안 되는 버튼은 치우고 손으로 복사할 링크를 둔다
    button.hidden = $('.invite__or').hidden = true;
    $('.invite__link').textContent = link;
    $('.invite__fail').hidden = false;
  });
  return true;
}

/** 글을 복사한다. 앱 안 브라우저(카카오톡 · 인스타그램)에는 클립보드가 없거나 막혀 있어 옛 방식으로 한 번 더 한다. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyByHand(text);
  }
}

function copyByHand(text: string): boolean {
  const focused = document.activeElement as HTMLElement | null;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true; // 화면 자판이 올라오지 않게
  field.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px'; // 16px보다 작으면 아이폰이 화면을 키운다
  document.querySelector('.invite')!.append(field); // 안내 밖은 화면에서 숨겨(site.css) 거기 두면 고르지도 복사하지도 못한다
  field.focus({ preventScroll: true });
  field.setSelectionRange(0, text.length);
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
  }
}
