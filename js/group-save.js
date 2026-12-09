// F25 [그룹을 세션으로]: 열려 있는 크롬 탭 그룹을 골라 통째로 세션에 담는다. 새 탭의 세션 면과 떠 있는 창·사이드 패널이 함께 쓴다.
import { listGroups, saveGroup } from './sessions.js';
import { el } from './utils.js';

// button: 여닫는 버튼, list: 그룹을 고르는 <ul>, say(글, 오류인지): 결과를 알리는 함수
export function initGroupSave(button, list, say) {
  let saving = false; // 두 번 눌리지 않게

  function close() {
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }

  async function save(group) {
    if (saving) return;
    saving = true;
    try {
      const { name, count, added } = await saveGroup(group);
      close();
      button.focus();
      say(added ? `'${name}' 세션에 저장했어요. (탭 ${count}개)` : `'${name}' 세션에 이미 모두 있어요.`);
    } catch (e) {
      console.error(e);
      say('세션에 담지 못했어요. 다시 시도하세요.', true);
    }
    saving = false;
  }

  function row(group) {
    const dot = el('i', { className: 'group-dot' });
    dot.dataset.color = group.color;
    const pick = el('button', { type: 'button', onclick: () => save(group) }, dot, el('span', { textContent: group.name }), el('small', { className: 'hint', textContent: `${group.tabs.length}개` }));
    return el('li', {}, pick);
  }

  async function open() {
    say('');
    const groups = await listGroups();
    if (!groups.length) return say('열려 있는 탭 그룹이 없어요. 크롬에서 탭을 오른쪽 클릭해 그룹에 추가한 뒤 누르세요.');
    list.replaceChildren(...groups.map(row));
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    list.querySelector('button').focus();
  }

  button.addEventListener('click', () => {
    if (!list.hidden) return close();
    open().catch((e) => {
      console.error(e);
      say('탭 그룹을 읽지 못했어요. 다시 시도하세요.', true);
    });
  });
  list.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing) return;
    e.preventDefault(); // 앞면으로 돌아가지 않고 목록만 닫는다
    close();
    button.focus();
  });
  return close;
}
