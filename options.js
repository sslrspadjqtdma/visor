// F13 설정 화면. 값을 바꾸면 바로 저장한다.
import { get, update, updateSettings, onChange } from './js/storage.js';
import { testKey } from './js/gemini.js';
import { el, toHost } from './js/utils.js';

const $ = (selector) => document.querySelector(selector);
const keyInput = $('#gemini-key');
const keyStatus = $('#key-status');
const blocked = $('#blocked');
const trusted = $('#trusted');

let savedTimer;
function flashSaved() {
  $('#saved').hidden = false;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($('#saved').hidden = true), 1500);
}

async function save(patch) {
  await updateSettings(patch);
  flashSaved();
}

// ── Gemini 키 ──
function setKeyStatus(message, className = '') {
  keyStatus.textContent = message;
  keyStatus.className = className;
  keyStatus.hidden = !message;
}

keyInput.addEventListener('input', () => setKeyStatus(''));
keyInput.addEventListener('change', () => {
  keyInput.value = keyInput.value.trim();
  save({ geminiKey: keyInput.value });
});

$('#test-key').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  const key = keyInput.value.trim();
  button.disabled = true;
  setKeyStatus('확인하는 중…');
  const result = await testKey(key);
  button.disabled = false;
  if (keyInput.value.trim() !== key) return; // 그사이 키가 바뀌었으면 버린다
  setKeyStatus(result.message, result.ok ? 'ok-text' : 'error-text');
});

$('#clear-key').addEventListener('click', () => {
  keyInput.value = '';
  setKeyStatus('');
  save({ geminiKey: '' });
});

// ── 호칭 ──
$('#call-name').addEventListener('change', (e) => {
  const callName = e.target.value.trim() || '보스';
  e.target.value = callName;
  save({ callName });
});

// ── 하루 리듬 ──
for (const input of document.querySelectorAll('[data-rhythm]')) {
  const name = input.dataset.rhythm;
  input.addEventListener('change', async () => {
    const time = input.value;
    if (!time) return; // 아직 다 입력하지 않음
    await update('settings', (s) => ({ ...s, rhythm: { ...s.rhythm, [name]: time } }));
    flashSaved();
  });
  // 비워 둔 채 나가면 저장된 시각으로 되돌린다.
  input.addEventListener('blur', async () => {
    if (!input.value) input.value = (await get('settings')).rhythm[name];
  });
}

// ── 사이트 여는 위치 ──
for (const radio of document.querySelectorAll('[name=openIn]')) {
  radio.addEventListener('change', () => save({ openIn: radio.value }));
}

// ── V 버튼을 끄는 사이트 ──
blocked.addEventListener('change', () => {
  const lines = blocked.value.split('\n').map((l) => l.trim()).filter(Boolean);
  const bad = lines.filter((l) => !toHost(l));
  $('#blocked-error').textContent = `주소로 읽을 수 없어 저장하지 않았어요: ${bad.join(', ')}`;
  $('#blocked-error').hidden = !bad.length;
  const hosts = [...new Set(lines.map(toHost).filter(Boolean))];
  if (!bad.length) blocked.value = hosts.join('\n');
  save({ blockedSites: hosts });
});

// ── 한 번 확인한 사이트 ──
function trustedRow(host) {
  const remove = el('button', {
    type: 'button',
    className: 'icon-button',
    textContent: '✕',
    'aria-label': `${host} 삭제`,
    onclick: async () => {
      await update('settings', (s) => ({ ...s, trustedSites: s.trustedSites.filter((h) => h !== host) }));
      flashSaved();
    },
  });
  return el('li', {}, el('span', { textContent: host }), remove);
}

function renderTrusted(hosts) {
  const rows = hosts.length ? hosts.map(trustedRow) : [el('li', { className: 'hint', textContent: '아직 없습니다.' })];
  trusted.replaceChildren(...rows);
}

// ── 처음 채우기 ──
const settings = await get('settings');
keyInput.value = settings.geminiKey;
$('#call-name').value = settings.callName;
for (const input of document.querySelectorAll('[data-rhythm]')) {
  input.value = settings.rhythm[input.dataset.rhythm];
}
$(`[name=openIn][value=${settings.openIn}]`).checked = true;
blocked.value = settings.blockedSites.join('\n');
renderTrusted(settings.trustedSites);
onChange('settings', (s) => renderTrusted(s.trustedSites));
