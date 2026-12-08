// 설정 화면의 가격 비교 쇼핑몰 (F30): 켜기/끄기, 순서, 수정, 카테고리 태그, 직접 추가.
import { get, onChange, update } from './storage.js';
import { CATEGORIES } from './categories.js';
import { ALL, getShops, handles, isBuiltIn, MAX_NAME, MAX_SHOPS, readTemplate } from './shops.js';
import { el } from './utils.js';

const BAD_URL = '주소에 {q}를 넣어 주세요. 예: https://example.com/search?q={q}';

export async function initShops(onSaved) {
  const list = document.querySelector('#shops');
  const form = document.querySelector('#shop-add');
  const status = document.querySelector('#shop-status');
  let shown = '';

  function say(message, className = 'error-text') {
    status.textContent = message;
    status.className = className;
    status.hidden = !message;
  }

  async function change(edit) {
    render(await update('settings', (s) => ({ ...s, shops: edit(getShops(s)) })));
    say('');
    onSaved();
  }

  const patch = (id, values) => change((shops) => shops.map((s) => (s.id === id ? { ...s, ...values } : s)));

  const move = (id, step) =>
    change((shops) => {
      const from = shops.findIndex((s) => s.id === id);
      const to = from + step;
      if (from < 0 || to < 0 || to >= shops.length) return shops;
      const next = [...shops];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });

  // 다루는 카테고리. 종합이면 모두 켜진 채로 잠근다.
  function tagBox({ id, name, tags }) {
    const set = (next) => patch(id, { tags: next });
    const check = (label, checked, onchange, disabled = false) => {
      const input = el('input', { type: 'checkbox', checked, disabled, onchange: () => onchange(input.checked) });
      input.dataset.act = label;
      return el('label', {}, input, label);
    };
    const toggle = (category) => (on) => set(CATEGORIES.filter((c) => (c === category ? on : tags.includes(c))));
    const summary = tags === ALL ? '종합 (모든 카테고리)' : tags.join(', ') || '없음';
    const box = el(
      'details',
      { className: 'shop-tags' },
      el('summary', { className: 'hint', textContent: `카테고리: ${summary}`, 'aria-label': `${name} 카테고리: ${summary}` }),
      el(
        'div',
        { className: 'tag-list' },
        check('종합', tags === ALL, (on) => set(on ? ALL : [...CATEGORIES])),
        ...CATEGORIES.map((c) => check(c, handles({ tags }, c), toggle(c), tags === ALL)),
      ),
    );
    return box;
  }

  function row(shop, i, all) {
    const { id, name, url, on } = shop;
    const icon = (textContent, label, onclick, disabled = false) => {
      const b = el('button', { type: 'button', className: 'icon-button', textContent, title: label, 'aria-label': `${name} ${label}`, onclick, disabled });
      b.dataset.act = label;
      return b;
    };
    const moveButton = (text, label, step, disabled) =>
      icon(
        text,
        label,
        async () => {
          await move(id, step);
          list.querySelector(`[data-id="${CSS.escape(id)}"] [data-act="${label}"]`)?.focus(); // 이어서 누를 수 있게
        },
        disabled,
      );
    const check = el('input', { type: 'checkbox', checked: on, 'aria-label': `${name} 켜기`, onchange: () => patch(id, { on: check.checked }) });
    const nameInput = el('input', {
      className: 'shop-name',
      maxLength: MAX_NAME,
      value: name,
      'aria-label': '쇼핑몰 이름',
      onchange: () => {
        const value = nameInput.value.trim();
        if (value) return patch(id, { name: value });
        nameInput.value = name;
        say('이름을 입력하세요.');
      },
    });
    const urlInput = el('input', {
      className: 'grow',
      spellcheck: false,
      value: url,
      'aria-label': `${name} 검색 주소`,
      onchange: () => {
        const value = readTemplate(urlInput.value);
        if (value) return patch(id, { url: value });
        urlInput.value = url; // 쓸 수 없는 주소는 되돌린다
        say(`${name}: ${BAD_URL}`);
      },
    });
    const item = el(
      'li',
      { className: 'form-row' },
      check,
      nameInput,
      urlInput,
      moveButton('↑', '위로', -1, i === 0),
      moveButton('↓', '아래로', 1, i === all.length - 1),
      ...(isBuiltIn(shop) ? [] : [icon('✕', '삭제', () => change((shops) => shops.filter((s) => s.id !== id)))]),
      tagBox(shop),
    );
    item.dataset.id = id;
    return item;
  }

  function render(settings) {
    const shops = getShops(settings);
    const state = JSON.stringify(shops);
    if (state === shown) return; // 다른 설정이 바뀌어도 입력 중인 글을 지우지 않는다
    shown = state;
    // 다시 그려도 펼친 카테고리와 초점을 그대로 둔다.
    const open = new Set([...list.querySelectorAll('details[open]')].map((d) => d.parentElement.dataset.id));
    const { act } = document.activeElement.dataset;
    const focused = list.contains(document.activeElement) && document.activeElement.closest('li').dataset.id;
    list.replaceChildren(...shops.map(row));
    for (const item of list.children) {
      item.querySelector('details').open = open.has(item.dataset.id);
      if (focused === item.dataset.id && act) item.querySelector(`[data-act="${act}"]`)?.focus();
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { shopName, shopUrl } = form.elements;
    const name = shopName.value.trim();
    const url = readTemplate(shopUrl.value);
    if (!name) return say('이름을 입력하세요.');
    if (!url) return say(BAD_URL);
    if (getShops(await get('settings')).length >= MAX_SHOPS) return say(`쇼핑몰은 ${MAX_SHOPS}개까지 넣을 수 있어요.`);
    await change((shops) => [...shops, { id: crypto.randomUUID(), name, url, on: true, tags: ALL }]);
    form.reset();
  });

  document.querySelector('#shop-reset').addEventListener('click', async () => {
    // 직접 추가한 곳은 남기고, 기본 쇼핑몰만 처음대로 되돌린다.
    await change((shops) => [...getShops({ shops: null }), ...shops.filter((s) => !isBuiltIn(s))]);
    say('기본 쇼핑몰을 되돌렸어요. 직접 추가한 곳은 그대로예요.', 'ok-text');
  });

  onChange('settings', render);
  render(await get('settings'));
}
