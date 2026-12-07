// F13 설정 화면. 값을 바꾸면 바로 저장한다.
import { get, update, updateSettings, onChange } from './js/storage.js';
import { testKey } from './js/gemini.js';
import { testWeather } from './js/weather.js';
import { connect, disconnect } from './js/telegram.js';
import { el, toHost } from './js/utils.js';

const $ = (selector) => document.querySelector(selector);
const keyInput = $('#gemini-key');
const weatherInput = $('#weather-key');
const cityInput = $('#city');
const blocked = $('#blocked');
const trusted = $('#trusted');
const voiceSelect = $('#voice');
const preview = $('#voice-preview');
const voice = globalThis.VisorVoice; // js/voice.js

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

// ── API 키 ──
// 입력칸·상태 글·[연결 테스트]·[지우기]를 잇는다. 상태 글을 바꾸는 함수를 돌려준다.
function bindKey({ name, input, status, testButton, clearButton, test }) {
  let turn = 0; // 값이 바뀌면 올라가, 늦게 온 테스트 결과를 버린다
  const setStatus = (message, className = '') => {
    status.textContent = message;
    status.className = className;
    status.hidden = !message;
  };
  const reset = () => {
    turn++;
    setStatus('');
  };

  input.addEventListener('input', reset);
  input.addEventListener('change', () => {
    input.value = input.value.trim();
    save({ [name]: input.value });
  });
  testButton.addEventListener('click', async () => {
    const id = ++turn;
    testButton.disabled = true;
    setStatus('확인하는 중…');
    const result = await test(input.value.trim());
    testButton.disabled = false;
    if (id === turn) setStatus(result.message, result.ok ? 'ok-text' : 'error-text');
  });
  clearButton.addEventListener('click', () => {
    input.value = '';
    reset();
    save({ [name]: '' });
  });
  return reset;
}

bindKey({
  name: 'geminiKey',
  input: keyInput,
  status: $('#key-status'),
  testButton: $('#test-key'),
  clearButton: $('#clear-key'),
  test: testKey,
});

// ── 날씨 ──
const DEFAULT_CITY = 'Seoul';
const cityName = () => cityInput.value.trim() || DEFAULT_CITY;

const resetWeather = bindKey({
  name: 'weatherKey',
  input: weatherInput,
  status: $('#weather-status'),
  testButton: $('#test-weather'),
  clearButton: $('#clear-weather'),
  test: (key) => testWeather(key, cityName()),
});

cityInput.addEventListener('input', resetWeather);
cityInput.addEventListener('change', () => {
  cityInput.value = cityName();
  save({ city: cityInput.value });
});

// ── 호칭 ──
$('#call-name').addEventListener('change', (e) => {
  const callName = e.target.value.trim() || '보스';
  e.target.value = callName;
  save({ callName });
});

// ── 목소리 ──
let voiceName = ''; // ''이면 자동

function setVoiceStatus(message) {
  $('#voice-status').textContent = message;
  $('#voice-status').hidden = !message;
}

function renderVoices() {
  const names = voice.list().map((v) => v.name);
  const options = [
    el('option', { value: '', textContent: `자동 (${voice.PREFERRED} 우선)` }),
    ...names.map((name) => el('option', { value: name, textContent: name })),
  ];
  // 고른 목소리가 사라져도 선택은 남겨 둔다.
  if (voiceName && !names.includes(voiceName)) {
    options.push(el('option', { value: voiceName, textContent: `${voiceName} (지금 쓸 수 없음)` }));
  }
  voiceSelect.replaceChildren(...options);
  voiceSelect.value = voiceName;
  preview.disabled = !names.length;
  setVoiceStatus(names.length ? '' : '한국어 목소리가 없어요. Windows 설정 > 시간 및 언어 > 음성에서 한국어를 추가하세요.');
}

let previewId = 0; // 멈추거나 다시 누르면 올라가, 늦게 준비된 미리듣기를 버린다

function stopPreview() {
  previewId++;
  voice.stop();
  preview.textContent = '▶ 미리듣기';
}

voiceSelect.addEventListener('change', () => {
  stopPreview();
  voiceName = voiceSelect.value;
  save({ voiceName });
});

preview.addEventListener('click', async () => {
  if (preview.textContent.startsWith('■')) return stopPreview();
  const id = ++previewId;
  preview.textContent = '■ 정지';
  setVoiceStatus('');
  const picked = await voice.find(voiceName);
  if (id !== previewId) return;
  const callName = $('#call-name').value.trim() || '보스';
  voice.play(`안녕하세요, ${callName}. 앞으로 이 목소리로 읽어 드릴게요.`, picked, (error) => {
    stopPreview();
    if (error) setVoiceStatus('소리를 내지 못했어요. 다른 목소리를 골라 보세요.');
  });
});

$('#auto-read').addEventListener('change', (e) => save({ autoRead: e.target.checked }));

// ── 휴대폰 연동 ──
const tokenInput = $('#telegram-token');
const connectButton = $('#telegram-connect');
const WAIT_MS = 3000; // /start를 기다리는 동안 확인하는 간격
let waiting = false;

function setTelegramStatus(message, className = '') {
  const status = $('#telegram-status');
  status.textContent = message;
  status.className = className;
  status.hidden = !message;
}

function renderTelegram({ token, bot, chatId, owner, error, alerts, morningBrief }) {
  waiting = Boolean(token && !chatId && !error);
  $('#telegram-disconnect').disabled = !token;
  $('#telegram-alerts').checked = alerts;
  $('#telegram-brief').checked = morningBrief;
  if (error) setTelegramStatus(error, 'error-text');
  else if (waiting) setTelegramStatus(`폰에서 @${bot} 봇을 열고 /start를 보내세요. 기다리는 중…`);
  else if (token) setTelegramStatus(`연결됐어요. @${bot} ↔ ${owner}`, 'ok-text');
  else setTelegramStatus('');
}

connectButton.addEventListener('click', async () => {
  const token = tokenInput.value.trim();
  connectButton.disabled = true;
  setTelegramStatus('확인하는 중…');
  try {
    await connect(token);
    tokenInput.value = token;
    renderTelegram((await get('settings')).telegram);
  } catch (e) {
    if (e.code === undefined) console.error(e);
    setTelegramStatus(e.code === undefined ? '연결하지 못했어요. 다시 시도하세요.' : e.message, 'error-text');
  }
  connectButton.disabled = false;
});

$('#telegram-disconnect').addEventListener('click', async () => {
  tokenInput.value = '';
  await disconnect();
  renderTelegram((await get('settings')).telegram);
  flashSaved();
});

for (const [id, name] of [['#telegram-alerts', 'alerts'], ['#telegram-brief', 'morningBrief']]) {
  $(id).addEventListener('change', async (e) => {
    const { checked } = e.target;
    await update('settings', (s) => ({ ...s, telegram: { ...s.telegram, [name]: checked } }));
    flashSaved();
  });
}

// 새 연결 정보가 실제로 바뀌었을 때만 다시 그린다.
let shownTelegram = '';
function syncTelegram({ telegram }) {
  const state = JSON.stringify({ ...telegram, lastUpdateId: 0, lastUpdateAt: 0 });
  if (state === shownTelegram) return;
  shownTelegram = state;
  renderTelegram(telegram);
}

setInterval(() => {
  if (waiting && !document.hidden) chrome.runtime.sendMessage({ type: 'checkPhone' }).catch(() => {});
}, WAIT_MS);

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
weatherInput.value = settings.weatherKey;
cityInput.value = settings.city;
$('#call-name').value = settings.callName;
voiceName = settings.voiceName;
$('#auto-read').checked = settings.autoRead;
renderVoices();
speechSynthesis.addEventListener('voiceschanged', renderVoices); // 목록은 늦게 채워진다
for (const input of document.querySelectorAll('[data-rhythm]')) {
  input.value = settings.rhythm[input.dataset.rhythm];
}
$(`[name=openIn][value=${settings.openIn}]`).checked = true;
blocked.value = settings.blockedSites.join('\n');
renderTrusted(settings.trustedSites);
tokenInput.value = settings.telegram.token;
syncTelegram(settings);
onChange('settings', (s) => {
  renderTrusted(s.trustedSites);
  syncTelegram(s);
});
