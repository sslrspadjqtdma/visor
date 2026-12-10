// 미니 HUD 칸 접기·펼치기(TODAY, 최근 닫은 탭·창). 상태는 저장해 다음에 열어도, 다른 창에서도 같게 보인다.
import { get, onChange, update } from './storage.js';

// button: 제목의 접기 단추(aria-controls가 접을 칸), key: 저장 키(storage.js DEFAULTS)
export async function initFold(button, key) {
  const target = document.getElementById(button.getAttribute('aria-controls'));
  const fold = (open) => {
    button.setAttribute('aria-expanded', String(open));
    target.hidden = !open;
  };
  button.addEventListener('click', () => {
    const open = button.getAttribute('aria-expanded') !== 'true';
    fold(open);
    update(key, () => open).catch(console.error);
  });
  onChange(key, fold);
  fold(await get(key));
}
