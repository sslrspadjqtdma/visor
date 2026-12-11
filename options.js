// F13 설정 화면. 값을 바꾸면 바로 저장한다.
import { get, update, updateSettings, onChange } from './js/storage.js';
import { testKey } from './js/gemini.js';
import { GEMINI_MODELS } from './js/config.js';
import { testWeather } from './js/weather.js';
import { addFeed, removeFeed, TYPES, updateFeed } from './js/feeds.js';
import { makeBackup, readBackup, restoreBackup } from './js/backup.js';
import { connect, disconnect } from './js/telegram.js';
import { fetchChatId, readChatId, testWorkers } from './js/workers-sync.js';
import { initShops } from './js/shop-options.js';
import { initVoiceStatus } from './js/voice-status.js';
import { dateKey, downloadFile, el, toHost } from './js/utils.js';

const $ = (selector) => document.querySelector(selector);
const keyInput = $('#gemini-key');
const weatherInput = $('#weather-key');
const cityInput = $('#city');
const blocked = $('#blocked');
const trusted = $('#trusted');
const voiceSelect = $('#voice');
const preview = $('#voice-preview');
const voice = globalThis.VisorVoice; // js/voice.js
initVoiceStatus();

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

initShops(flashSaved); // 가격 비교 쇼핑몰 (F30)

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

// ── AI 호출 한도 ── 비우거나 잘못 적으면 0(정하지 않음)
$('#model-name').textContent = GEMINI_MODELS[0];
for (const input of document.querySelectorAll('[data-count]')) {
  input.addEventListener('change', () => {
    const count = Math.max(0, Math.floor(Number(input.value) || 0));
    input.value = count || '';
    save({ [input.dataset.count]: count });
  });
}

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

// ── RSS 구독 ──
const feedForm = $('#feed-add');
feedForm.elements.type.append(
  ...Object.entries(TYPES).map(([value, textContent]) => el('option', { value, textContent })),
);

function setFeedStatus(message, className = '') {
  $('#feed-status').textContent = message;
  $('#feed-status').className = className;
  $('#feed-status').hidden = !message;
}

feedForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const { type, name, url } = feedForm.elements;
  const button = feedForm.querySelector('[type=submit]');
  button.disabled = true; // 두 번 눌리지 않게
  setFeedStatus('RSS가 맞는지 확인하는 중…');
  try {
    const feed = await addFeed({ type: type.value, name: name.value, url: url.value });
    name.value = '';
    url.value = '';
    setFeedStatus(`추가했어요: ${feed.name}`, 'ok-text');
  } catch (error) {
    if (!error.kind) console.error(error);
    setFeedStatus(error.kind ? error.message : '추가하지 못했어요. 다시 시도하세요.', 'error-text');
  }
  button.disabled = false;
});

function feedRow({ name, type, url, keywords = [], aiSummary = false }) {
  const remove = el('button', {
    type: 'button',
    className: 'icon-button',
    textContent: '✕',
    'aria-label': `${name} 삭제`,
    onclick: async () => {
      await removeFeed(url);
      setFeedStatus('');
      flashSaved();
    },
  });
  const text = el('div', { className: 'feed-name' }, el('div', { textContent: `[${TYPES[type]}] ${name}` }), el('div', { className: 'hint', textContent: url }));
  const ai = el('input', {
    type: 'checkbox',
    checked: aiSummary,
    onchange: async () => {
      await updateFeed(url, { aiSummary: ai.checked });
      flashSaved();
    },
  });
  const words = el('input', {
    className: 'grow',
    maxLength: 200,
    value: keywords.join(', '),
    placeholder: '키워드 필터 (예: React, AI) · 비우면 모두',
    'aria-label': `${name} 키워드 필터`,
    onchange: async () => {
      const list = words.value.split(',').map((w) => w.trim()).filter(Boolean);
      await updateFeed(url, { keywords: [...new Set(list)] });
      flashSaved();
    },
  });
  return el(
    'li',
    {},
    el('div', { className: 'feed-head' }, text, remove),
    el('div', { className: 'form-row' }, words, el('label', {}, ai, 'AI 정리 허용')),
  );
}

// 종류 순서로 묶어 보여 준다.
let shownFeeds = '';
function renderFeeds(feeds) {
  const state = JSON.stringify(feeds);
  if (state === shownFeeds) return; // 다른 설정이 바뀌어도 입력 중인 키워드를 지우지 않는다
  shownFeeds = state;
  const rows = Object.keys(TYPES).flatMap((type) => feeds.filter((f) => f.type === type).map(feedRow));
  $('#feeds').replaceChildren(...(rows.length ? rows : [el('li', { className: 'hint', textContent: '아직 없습니다.' })]));
}

// ── 키 동기화 ── 실제 동기화는 서비스 워커(js/key-sync.js)가 한다.
$('#sync-keys').addEventListener('change', (e) => save({ syncKeys: e.target.checked }));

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
  const voices = voice.list();
  const names = voices.map((v) => v.name);
  const group = (label, items) =>
    items.length ? [el('optgroup', { label }, ...items.map(({ name }) => el('option', { value: name, textContent: name })))] : [];
  const options = [
    el('option', { value: '', textContent: `자동 (${voice.PREFERRED} 우선)` }),
    ...group('자연스러운 목소리', voices.filter(voice.isNatural)),
    ...group('그 밖의 한국어 목소리', voices.filter((v) => !voice.isNatural(v))),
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
  preview.textContent = '▶ 미리 듣기';
}

voice.watch(({ state }) => state === 'stop' && (preview.textContent = '▶ 미리 듣기')); // 다른 화면에서 멈췄을 수 있다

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
  voice.play(`안녕하세요, ${callName}. 오늘 오후 3시 30분에 일정 2개가 있어요. AI가 요약한 글을 이 목소리로 읽어 드릴게요.`, picked, (error) => {
    stopPreview();
    if (error) setVoiceStatus('소리를 내지 못했어요. 다른 목소리를 골라 보세요.');
  });
});

// 속도·높낮이
const speechInputs = document.querySelectorAll('[data-speech]');
const showSpeech = (input) => (input.nextElementSibling.value = Number(input.value).toFixed(2));
for (const input of speechInputs) {
  input.addEventListener('input', () => showSpeech(input));
  input.addEventListener('change', () => save({ [input.dataset.speech]: Number(input.value) }));
}

// 발음 사전
$('#speech-words').addEventListener('change', (e) => {
  const lines = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean);
  const pairs = lines.map((line) => {
    const at = line.lastIndexOf('=');
    return { line, word: line.slice(0, Math.max(at, 0)).trim(), say: line.slice(at + 1).trim() };
  });
  const bad = pairs.filter(({ word, say }) => !word || !say).map(({ line }) => line);
  $('#speech-words-error').textContent = `'말=발음' 모양이 아니라 저장하지 않았어요: ${bad.join(', ')}`;
  $('#speech-words-error').hidden = !bad.length;
  save({ speechWords: pairs.filter(({ word, say }) => word && say).map(({ word, say }) => ({ word, say })) });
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

function renderTelegram({ token, bot, chatId, owner, error, alerts, morningBrief, weekly, workers, askSend }) {
  if (document.activeElement !== chatInput) chatInput.value = chatId;
  waiting = Boolean(token && !chatId && !error && !workers);
  $('#telegram-disconnect').disabled = !token;
  $('#telegram-alerts').checked = alerts;
  $('#telegram-brief').checked = morningBrief;
  $('#telegram-weekly').checked = weekly;
  $('#telegram-ask-send').checked = askSend;
  $('#telegram-workers').checked = workers;
  $('#telegram-brief').disabled = workers; // Workers 연동이면 폰 아침 브리핑은 이 컴퓨터가 보내지 않는다
  // F41 Workers 연동이면 이 컴퓨터는 봇을 읽지 않으므로 getUpdates 충돌 오류는 보이지 않는다.
  if (workers && token) setTelegramStatus('Workers 연동 중 · 토큰 저장됨', 'ok-text');
  else if (error) setTelegramStatus(error, 'error-text');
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

for (const [id, name] of [['#telegram-alerts', 'alerts'], ['#telegram-brief', 'morningBrief'], ['#telegram-weekly', 'weekly'], ['#telegram-ask-send', 'askSend'], ['#telegram-workers', 'workers']]) {
  $(id).addEventListener('change', async (e) => {
    const { checked } = e.target;
    // Workers 연동을 켜면 저장된 텔레그램 오류(다른 프로그램이 봇을 읽는 중 등)도 지운다.
    const clear = name === 'workers' && checked ? { error: '' } : {};
    await update('settings', (s) => ({ ...s, telegram: { ...s.telegram, [name]: checked, ...clear } }));
    flashSaved();
  });
}

// chat ID: 숫자만 받는다. 비우면 지운다.
const chatInput = $('#telegram-chat');
chatInput.addEventListener('input', () => (chatInput.value = chatInput.value.replace(/[^\d-]/g, '')));
chatInput.addEventListener('change', async () => {
  const raw = chatInput.value.trim();
  const id = readChatId(raw);
  if (raw && id !== raw) return setTelegramStatus('chat ID는 숫자 5~20자리로 넣어 주세요.', 'error-text');
  await update('settings', (s) => ({ ...s, telegram: { ...s.telegram, chatId: id } }));
  flashSaved();
});
$('#telegram-chat-fetch').addEventListener('click', async (e) => {
  e.target.disabled = true;
  const { ok, message } = await fetchChatId();
  e.target.disabled = false;
  setTelegramStatus(message, ok ? 'ok-text' : 'error-text');
  if (ok) chatInput.value = (await get('settings')).telegram.chatId;
});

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

// ── Gmail 새 메일 알림 ──
for (const input of document.querySelectorAll('[data-mail]')) {
  input.addEventListener('change', async () => {
    const value = input.type === 'checkbox' ? input.checked : input.value;
    await update('settings', (s) => ({ ...s, mail: { ...s.mail, [input.dataset.mail]: value } }));
    flashSaved();
  });
}

// ── 일정 알림 ──
for (const input of document.querySelectorAll('[data-schedule]')) {
  input.addEventListener('change', async () => {
    const value = input.type === 'checkbox' ? input.checked : Number(input.value);
    await update('settings', (s) => ({ ...s, scheduleAlert: { ...s.scheduleAlert, [input.dataset.schedule]: value } }));
    flashSaved();
  });
}

// ── 다운로드 알림 ──
$('#clip-paste').addEventListener('change', async (e) => {
  await updateSettings({ clipPaste: e.target.checked });
  flashSaved();
});

$('#clip-clear').addEventListener('click', async () => {
  await update('clipHistory', () => []);
  flashSaved();
});

$('#quick-translate').addEventListener('change', async (e) => {
  await updateSettings({ quickTranslate: e.target.checked });
  flashSaved();
});

$('#download-alert').addEventListener('change', async (e) => {
  await updateSettings({ downloadAlert: e.target.checked });
  flashSaved();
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

// ── 사이드 패널 ── 단축키는 크롬 화면에서만 바꿀 수 있다.
async function renderPanelKey() {
  const command = (await chrome.commands.getAll()).find((c) => c.name === '_execute_action');
  $('#panel-key').textContent = command?.shortcut || '없음';
}

$('#change-key').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
window.addEventListener('focus', renderPanelKey); // 바꾸고 돌아왔을 때
renderPanelKey();

// ── 사이트 여는 위치 ──
for (const radio of document.querySelectorAll('[name=openIn]')) {
  radio.addEventListener('change', () => save({ openIn: radio.value }));
}

// ── 구글 계정 카드: 이름은 설정(백업), 사진은 accountPhoto(이 PC에만) ──
const accountName = $('#account-name');
accountName.addEventListener('change', () => save({ accountName: accountName.value.trim().slice(0, 40) }));
const photoView = $('#account-photo-view');
const photoStatus = $('#account-photo-status');
const showPhoto = (photo) => (photoView.style.backgroundImage = photo ? `url("${photo}")` : '');
$('#account-photo').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  photoStatus.hidden = true;
  if (!file) return;
  try {
    // 가운데를 정사각형으로 잘라 128px로 줄여 저장한다.
    const bitmap = await createImageBitmap(file);
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 128, 128);
    bitmap.close();
    await update('accountPhoto', () => canvas.toDataURL('image/jpeg', 0.85));
    flashSaved();
  } catch {
    photoStatus.textContent = '그림 파일을 읽지 못했어요.';
    photoStatus.hidden = false;
  }
});
$('#account-photo-clear').addEventListener('click', async () => {
  await update('accountPhoto', () => '');
  flashSaved();
});
get('accountPhoto').then(showPhoto);
onChange('accountPhoto', showPhoto);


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

// ── 바로 번역을 끈 사이트 ──
$('#quick-off').addEventListener('change', (e) => {
  const lines = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean);
  const bad = lines.filter((l) => !toHost(l));
  $('#quick-off-error').textContent = `주소로 읽을 수 없어 저장하지 않았어요: ${bad.join(', ')}`;
  $('#quick-off-error').hidden = !bad.length;
  const hosts = [...new Set(lines.map(toHost).filter(Boolean).map((h) => h.replace(/^www\./, '')))];
  if (!bad.length) e.target.value = hosts.join('\n');
  save({ quickOffSites: hosts });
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

// ── 백업·복원 ──
function setBackupStatus(message, className) {
  const status = $('#backup-status');
  status.textContent = message;
  status.className = className;
  status.hidden = false;
}

$('#backup').addEventListener('click', async () => {
  downloadFile(`visor-backup-${dateKey()}.json`, new Blob([await makeBackup()], { type: 'application/json' }));
  setBackupStatus('백업 파일을 내려받았어요.', 'ok-text');
});

$('#restore').addEventListener('click', () => $('#restore-file').click());

$('#restore-file').addEventListener('change', async (e) => {
  const [file] = e.target.files;
  if (!file) return;
  let backup = null;
  try {
    backup = readBackup(await file.text());
  } catch (error) {
    console.error(error); // 읽을 수 없는 파일. 아래에서 안내한다
  }
  e.target.value = ''; // 같은 파일을 다시 골라도 동작하게
  if (!backup) return setBackupStatus('VISOR 백업 파일이 아니거나 내용이 깨졌어요. 아무것도 바꾸지 않았어요.', 'error-text');
  const { schedules, shortcuts, vault } = backup;
  const counts = `일정·할 일 ${schedules.length}개, 즐겨찾기 ${shortcuts.length}개, Vault 문서 ${vault.length}개`;
  if (!confirm(`지금 데이터를 지우고 백업 내용으로 바꿀까요?\n${counts}`)) return;
  try {
    await restoreBackup(backup);
  } catch (error) {
    console.error(error);
    return setBackupStatus('복원하지 못했어요. 기존 데이터는 그대로예요. 다시 시도하세요.', 'error-text');
  }
  fillForm(await get('settings'));
  setBackupStatus(`복원했어요. ${counts}`, 'ok-text');
});

// ── 첫 실행 안내 ──
$('#show-guide').addEventListener('click', async () => {
  await updateSettings({ firstRun: true });
  chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html') });
});

// ── 처음 채우기 ──
function fillForm(s) {
  $('#sync-keys').checked = s.syncKeys;
  for (const input of document.querySelectorAll('[data-count]')) input.value = s[input.dataset.count] || '';
  $('#call-name').value = s.callName;
  cityInput.value = s.city;
  $('#auto-read').checked = s.autoRead;
  $('#download-alert').checked = s.downloadAlert;
  $('#quick-translate').checked = s.quickTranslate;
  $('#clip-paste').checked = s.clipPaste;
  voiceName = s.voiceName;
  for (const input of speechInputs) {
    input.value = s[input.dataset.speech];
    showSpeech(input);
  }
  $('#speech-words').value = s.speechWords.map(({ word, say }) => `${word}=${say}`).join('\n');
  renderVoices();
  for (const input of document.querySelectorAll('[data-rhythm]')) input.value = s.rhythm[input.dataset.rhythm];
  for (const input of document.querySelectorAll('[data-mail]')) {
    const value = s.mail[input.dataset.mail];
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
  }
  for (const input of document.querySelectorAll('[data-schedule]')) {
    const value = s.scheduleAlert[input.dataset.schedule];
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
  }
  $(`[name=openIn][value=${s.openIn}]`).checked = true;
  if (document.activeElement !== accountName) accountName.value = s.accountName;
  blocked.value = s.blockedSites.join('\n');
  $('#quick-off').value = s.quickOffSites.join('\n');
  renderFeeds(s.feeds);
  renderTrusted(s.trustedSites);
}

// 다른 PC에서 키가 바뀌면 입력칸도 바꾼다. 저장된 키가 그대로면 입력 중인 글을 건드리지 않는다.
let shownKeys = {};
function fillKeys({ geminiKey, weatherKey, telegram: { token } }) {
  for (const [input, value] of [[keyInput, geminiKey], [weatherInput, weatherKey], [tokenInput, token]]) {
    if (shownKeys[input.id] !== value) input.value = value;
    shownKeys[input.id] = value;
  }
}

const settings = await get('settings');
fillForm(settings);
fillKeys(settings);
syncTelegram(settings);
speechSynthesis.addEventListener('voiceschanged', renderVoices); // 목록은 늦게 채워진다
onChange('settings', (s) => {
  fillKeys(s);
  renderFeeds(s.feeds);
  renderTrusted(s.trustedSites);
  syncTelegram(s);
});

// ── Workers 주소·토큰 (F41) ──
const workersUrl = $('#workers-url');
const workersToken = $('#workers-token');

function setWorkersStatus(message, className = '') {
  const status = $('#workers-status');
  status.textContent = message;
  status.className = className;
  status.hidden = !message;
}

// 마지막 동기화 시각이나 오류
function renderWorkersSync({ at, error }) {
  if (error) setWorkersStatus(`동기화하지 못했어요. ${error}`, 'error-text');
  else if (at) setWorkersStatus(`마지막 동기화: ${new Date(at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}`, 'ok-text');
}

for (const [input, name] of [[workersUrl, 'workersUrl'], [workersToken, 'workersToken']]) {
  input.addEventListener('change', async () => {
    await updateSettings({ [name]: input.value.trim().replace(/\/+$/, '') });
    flashSaved();
  });
}

$('#workers-test').addEventListener('click', async (e) => {
  e.target.disabled = true;
  setWorkersStatus('확인하는 중…');
  const { ok, message } = await testWorkers(workersUrl.value.trim(), workersToken.value.trim());
  setWorkersStatus(message, ok ? 'ok-text' : 'error-text');
  e.target.disabled = false;
});

get('settings').then(({ workersUrl: url, workersToken: token }) => {
  workersUrl.value = url;
  workersToken.value = token;
});
get('workersSync').then(renderWorkersSync);
onChange('workersSync', renderWorkersSync);

// ── F46 이 PC 이름 ──
const pcName = $('#pc-name');
pcName.value = (await get('settings')).pcName;
pcName.addEventListener('change', async () => {
  await updateSettings({ pcName: pcName.value.replace(/\s+/g, ' ').trim().slice(0, 30) });
  flashSaved();
});

// ── 탭: 기본·AI·폰 연동·알림·고급. 주소의 #ai처럼 열 탭을 정할 수 있고, Gemini 키가 없으면 AI 탭부터 ──
const TABS = ['basic', 'ai', 'phone', 'alert', 'advanced'];
const tabButtons = [...document.querySelectorAll('.option-tabs [role="tab"]')];

function showTab(name) {
  const tab = TABS.includes(name) ? name : 'basic';
  for (const b of tabButtons) {
    const on = b.dataset.tab === tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  for (const section of document.querySelectorAll('section[data-tab]')) section.hidden = section.dataset.tab !== tab;
  if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
}

for (const b of tabButtons) {
  b.addEventListener('click', () => showTab(b.dataset.tab));
  // ←→로 옆 탭
  b.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = tabButtons[(tabButtons.indexOf(b) + step + tabButtons.length) % tabButtons.length];
    showTab(next.dataset.tab);
    next.focus();
  });
}
showTab(location.hash.slice(1) || ((await get('settings')).geminiKey ? 'basic' : 'ai'));
