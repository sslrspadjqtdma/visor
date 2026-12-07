// F20 [폰으로 보내기] 버튼. 새 탭의 Vault 문서와 하루 리듬 결과에 붙인다. (요약 팝업은 content/popup.js)
import { sendToPhone } from './telegram.js';
import { el } from './utils.js';

export function phoneButton(text) {
  const status = el('p', { className: 'error-text', hidden: true });
  const button = el('button', { type: 'button', textContent: '폰으로 보내기' });
  button.addEventListener('click', async () => {
    button.disabled = true; // 두 번 보내지 않게
    button.textContent = '보내는 중…';
    status.hidden = true;
    try {
      await sendToPhone(text);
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
