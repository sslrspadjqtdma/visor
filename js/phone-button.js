// F20 [폰으로 보내기] 버튼. 새 탭의 Vault 문서와 하루 리듬 결과에 붙인다. (요약 팝업은 content/popup.js)
import { rememberResult, sendToPhone } from './telegram.js';
import { el } from './utils.js';
import { get, update } from './storage.js';
import { getShops, shopUrl } from './shops.js';

export function phoneButton(text) {
  const status = el('p', { className: 'error-text', hidden: true });
  const button = el('button', { type: 'button', textContent: '폰으로 보내기' });
  button.addEventListener('click', async () => {
    button.disabled = true; // 두 번 보내지 않게
    button.textContent = '보내는 중…';
    status.hidden = true;
    try {
      await sendToPhone(text, { summary: true });
      button.textContent = '보냄';
    } catch (e) {
      if (!e.kind) console.error(e);
      status.textContent = e.kind ? e.message : '보내지 못했어요. 다시 시도하세요.';
      status.hidden = false;
      button.textContent = '폰으로 보내기';
      button.disabled = false;
    }
  });
  return el('div', { className: 'send-phone' }, button, status);
}

// 결과 카드 아래 한 줄 "폰으로 보낼까요?" [보내기][닫기][다시 묻지 않기]. 다시 묻지 않기를 누르거나 설정 '결과를 폰으로 보낼지 묻기'를 끄면 작은 [폰으로] 버튼만.
// text는 보낼 글이나 글을 돌려주는 함수(4096자가 넘으면 sendToPhone이 나눠 보낸다). 읽기(TTS)는 이 줄을 읽지 않는다.
export function askPhone(text) {
  const row = el('div', { className: 'ask-phone', hidden: true });
  // send 스킬의 "방금 거 보내줘"가 보낼 마지막 결과
  Promise.resolve(typeof text === 'function' ? text() : text)
    .then(rememberResult)
    .catch((e) => console.warn('마지막 결과 기억:', e.message));
  const status = el('span', { className: 'hint' });
  const go = el('button', { type: 'button', textContent: '보내기' });
  const iconOnly = () => {
    go.textContent = '폰으로';
    go.title = '폰(텔레그램)으로 보내기';
    go.setAttribute('aria-label', go.title);
    row.classList.add('small');
    row.replaceChildren(go, status);
  };
  // 설정을 끄고 이 카드는 작은 [폰으로] 버튼만 남긴다. 다른 카드도 다음부터 그렇게.
  const never = el('button', {
    type: 'button',
    textContent: '다시 묻지 않기',
    onclick: async () => {
      iconOnly();
      await update('settings', (s) => ({ ...s, telegram: { ...s.telegram, askSend: false } })).catch((e) => console.warn('폰으로 묻기 설정:', e.message));
    },
  });
  const ask = [el('span', { textContent: '폰으로 보낼까요?' }), go, el('button', { type: 'button', textContent: '닫기', onclick: () => row.remove() }), never];
  go.addEventListener('click', async () => {
    go.disabled = true; // 두 번 보내지 않게
    status.textContent = '보내는 중…';
    try {
      await sendToPhone(typeof text === 'function' ? await text() : text, { summary: true });
      row.replaceChildren(el('span', { className: 'hint', textContent: '폰으로 보냈어요' }));
    } catch (e) {
      if (!e.kind) console.error(e);
      status.textContent = e.kind ? e.message : '보내지 못했어요. 다시 시도하세요.';
      go.disabled = false;
    }
  });
  get('settings').then(({ telegram }) => {
    if (telegram.askSend === false) iconOnly();
    else row.replaceChildren(...ask, status);
    row.hidden = false;
  });
  return row;
}

// 보낼 글: 제목, 본문, 출처·쇼핑몰 링크
export const phoneText = ({ title = '', body = '', links = [] }) =>
  [title, body.trim(), links.filter(Boolean).join('\n')].filter(Boolean).join('\n\n');

// 가격 비교 카드의 쇼핑몰 검색 링크 '이름: 주소'
export async function shopLinks(card) {
  const shops = getShops(await get('settings'));
  return (card?.buttons ?? [])
    .filter((b) => b.type === 'openShop')
    .map(({ label, data: { id, query } }) => {
      const shop = shops.find((s) => s.id === id);
      return shop && `${label}: ${shopUrl(shop, query)}`;
    })
    .filter(Boolean);
}
