// 서비스 워커: 콘텐츠 스크립트의 요청을 받아 Gemini를 호출하고, 1분마다 폰 명령을 확인한다.
import './content/ai-guard.js';
import { get, onChange, update, updateSettings } from './js/storage.js';
import { runSkill } from './js/router.js';
import { GeminiError } from './js/gemini.js';
import { resultDoc } from './js/summary-doc.js';
import { translate, lookUp } from './js/translate.js';
import { saveDoc } from './js/vault.js';
import { saveMemo } from './js/memo.js';
import { saveWord } from './js/words.js';
import { check, docText, rememberResult, sendToPhone } from './js/telegram.js';
import { recordRate } from './js/vitals-data.js';
import { initChangelog } from './js/changelog.js';
import { DOWNLOAD_HANDLERS, initDownloadAlert } from './js/download-alert.js';
import { initMailAlert, MAIL_HANDLERS } from './js/mail-alert.js';
import { initRhythmAlarms, syncRhythmAlarms } from './js/rhythm-alarm.js';
import { check as checkWeekly, initWeekly } from './js/weekly-alarm.js';
import { initPrice, PRICE_HANDLERS } from './js/price-alert.js';
import { EDIT_HANDLERS } from './js/schedule-data.js';
import { initScheduleAlarm, SCHEDULE_HANDLERS } from './js/schedule-alarm.js';
import { initReminders } from './js/reminder-alarm.js';
import { SPEECH_HANDLERS } from './js/speech.js';
import { connectFloat, FLOAT_HANDLERS, floatIn, initFloat } from './js/float.js';
import { moveOldSessions } from './js/session-folder.js';
import { initTabHistory } from './js/tab-history.js';
import { initKeySync } from './js/key-sync.js';
import { morningBrief, runPhoneCommand } from './js/phone.js';
import { CAPTURE_HANDLERS } from './js/capture.js';
import { syncWorkers } from './js/workers-sync.js';
import { PHONE_INBOX_HANDLERS } from './js/phone-inbox.js';
import { QUEUE_HANDLERS } from './js/phone-queue.js';
import { quickHandlers } from './js/quick-translate.js';
import { CLIP_HANDLERS } from './js/clip-history.js';
import { keepLive } from './js/live.js';
import { initSendMenu } from './js/send-phone-menu.js';
import { PDF_HANDLERS } from './js/pdf.js';
import { useBanCheck } from './js/pc-run.js';

const MAX_TEXT = 15000;

// 콘텐츠 스크립트가 저장소(API 키 포함)를 직접 읽지 못하게 한다.
function lockStorage() {
  for (const area of [chrome.storage.local, chrome.storage.sync]) area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
}
lockStorage();
initKeySync();
chrome.runtime.onStartup.addListener(lockStorage);

// ── AI 이용 금지 사이트 ── ②④⑤는 페이지를 읽는 쪽에서 보고, 여기서는 ① 내장 목록과 ③ tdmrep.json을 본다.
const guard = globalThis.VisorGuard;
const GUARD_MS = 7 * 24 * 60 * 60 * 1000;
const isFresh = ({ at }) => Date.now() - at < GUARD_MS;

async function guardRules(origin) {
  const saved = (await get('settings')).aiGuardCache[origin];
  if (saved && isFresh(saved)) return saved.rules;
  let rules;
  try {
    rules = await guard.fetchRules(origin);
  } catch (e) {
    console.warn('tdmrep.json:', origin, e.message);
    return []; // 연결하지 못했으면 다음에 다시 확인한다
  }
  await update('settings', (s) => {
    const fresh = Object.entries(s.aiGuardCache).filter(([, entry]) => isFresh(entry));
    return { ...s, aiGuardCache: { ...Object.fromEntries(fresh), [origin]: { at: Date.now(), rules } } };
  });
  return rules;
}

// 막는 이유. 막지 않으면 ''.
async function aiBanReason(url) {
  if (!/^https?:/.test(url ?? '')) return '';
  const { hostname, origin } = new URL(url);
  const listed = guard.listReason(hostname);
  if (listed) return listed;
  return guard.isReserved(await guardRules(origin), url) ? '③ tdmrep.json' : '';
}
useBanCheck(aiBanReason); // F46 폰→PC 명령(스캔·요약·가격)도 같은 차단 규칙

// V 버튼을 띄워도 되는 사이트인지, AI를 막는 이유가 있는지 확인하고, 버튼·팝업 스타일을 준다.
async function prepare({ hosts, url }) {
  const { blockedSites } = await get('settings');
  const blocked = hosts.some((host) => blockedSites.some((b) => host === b || host.endsWith(`.${b}`)));
  if (blocked) return { show: false };
  const reason = await aiBanReason(url); // 있으면 AI를 쓰지 않는 [메모] 버튼만 띄운다
  const css = await (await fetch(chrome.runtime.getURL('content/popup.css'))).text();
  const { quickTranslate, quickOffSites } = await get('settings');
  const quickOff = hosts.some((host) => quickOffSites.some((b) => host === b || host.endsWith(`.${b}`)));
  return { show: true, css, reason, quick: quickTranslate && !quickOff }; // quick: 영어 드래그 바로 번역(설정·끈 사이트)
}

// 설치하거나 새로고침하기 전에 열려 있던 탭에도 V 버튼을 넣는다. 크롬은 새로 여는 페이지에만 넣어 준다.
async function refreshTabs() {
  const [{ js }, gmail] = chrome.runtime.getManifest().content_scripts;
  for (const { id, url } of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'], discarded: false })) {
    const inject = (details) => chrome.scripting.executeScript({ injectImmediately: true, ...details });
    try {
      const frames = await inject({ target: { tabId: id, allFrames: true }, func: () => Boolean(globalThis.VisorPopup) });
      const frameIds = frames.filter((f) => f.result === false).map((f) => f.frameId); // 이미 있으면 두 번 넣지 않는다
      if (frameIds.length) await inject({ target: { tabId: id, frameIds }, files: js });
      if (url.startsWith('https://mail.google.com/mail/')) await inject({ target: { tabId: id }, files: gmail.js }); // 스스로 두 번 실행을 막는다
    } catch {
      // 웹스토어처럼 넣을 수 없는 페이지
    }
  }
}

// 문자열만 남겨 3개를 맞춘다.
function three(value) {
  const list = Array.isArray(value) ? value : [];
  return list.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean).slice(0, 3);
}

async function summarize({ text }) {
  const data = await runSkill('summarize', text.slice(0, MAX_TEXT), { json: true });
  const lines = three(data?.lines);
  const keywords = three(data?.keywords);
  if (lines.length < 3 || keywords.length < 3) {
    throw new GeminiError('retry', '요약을 만들지 못했어요. 다시 시도하세요.');
  }
  return { lines, keywords };
}

// ── 폰 연동 (F20) ──
const ALARM = 'telegram';
const checkPhone = () => check({ runCommand: (text, sentAt) => runPhoneCommand(text, sentAt, aiBanReason), morningBrief });

// 텔레그램 토큰이 있을 때만 1분마다 깨어난다. F41 Workers 연동을 켜면 깨어나지 않는다.
async function syncAlarm({ telegram }) {
  if (!telegram.token || telegram.workers) return chrome.alarms.clear(ALARM);
  if (!(await chrome.alarms.get(ALARM))) await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
}

chrome.alarms.onAlarm.addListener((alarm) => alarm.name === ALARM && checkPhone());

// ── Workers 동기화 (F41) ── 연동을 켜고 주소·토큰이 있을 때만 1분마다 주고받는다.
const SYNC_ALARM = 'workers-sync';
const syncNow = (options) => syncWorkers(options).catch((e) => console.warn('Workers 동기화:', e.message));

async function syncWorkersAlarm({ telegram, workersUrl, workersToken }) {
  if (!telegram.workers || !workersUrl || !workersToken) return chrome.alarms.clear(SYNC_ALARM);
  if (!(await chrome.alarms.get(SYNC_ALARM))) await chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 1 });
}

// 폰→PC 실시간 신호: Workers /live WebSocket으로 "sync"가 오면 바로 받는다. 1분 alarm은 끊겼을 때 대비이고, 깨어날 때 연결도 다시 맞춘다.
const live = () => keepLive(() => syncNow()).catch((e) => console.warn('실시간 연결:', e.message));

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== SYNC_ALARM) return;
  live();
  syncNow();
});

// 로컬에서 일정·메모·지출을 고치면 잠시 뒤 올린다(올릴 것이 있을 때만).
let syncTimer = 0;
const syncSoon = () => {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow({ onlyChanged: true }), 2000);
};
onChange('schedules', syncSoon);
onChange('vault', syncSoon);
onChange('expenses', syncSoon);
onChange('settings', (s, old) => {
  syncWorkersAlarm(s);
  live();
  const linked = (x) => x.telegram.workers && x.workersUrl && x.workersToken;
  if (linked(s) && (!linked(old) || s.workersUrl !== old.workersUrl || s.workersToken !== old.workersToken)) syncNow(); // 켜거나 주소·토큰을 바꾸면 바로
});
get('settings').then(syncWorkersAlarm);
live();

// 하루 리듬·주간 리포트·텔레그램(아침 브리핑) 알람을 다시 맞춘다. 크롬을 켤 때, 설치·업데이트할 때, 새 탭을 열 때 부른다.
// F41 새 탭을 열 때 Workers와도 주고받는다.
async function syncRhythm() {
  await Promise.all([syncRhythmAlarms(), checkWeekly(), get('settings').then(syncAlarm), syncNow()]);
}
chrome.runtime.onStartup.addListener(syncRhythm);
chrome.runtime.onStartup.addListener(() => chrome.storage.session.set({ autoBrief: true })); // 놓친 Morning Brief를 새 탭이 한 번 실행한다
chrome.runtime.onInstalled.addListener(syncRhythm);
chrome.runtime.onInstalled.addListener(refreshTabs);
chrome.runtime.onInstalled.addListener(({ reason }) => reason === 'install' && updateSettings({ firstRun: true })); // 첫 실행 안내 (F17)
onChange('settings', syncAlarm);
get('settings').then(syncAlarm);

initScheduleAlarm(); // 일정 알림 (F9)
initReminders(); // 리마인더 (F22)
initMailAlert(); // 새 메일 알림 (F27)
initDownloadAlert(); // 다운로드 알림 (F28)
initPrice(); // 가격 비교 (F30)
initSendMenu(); // PC→폰 보내기: 이미지 오른쪽 클릭
initRhythmAlarms(); // 하루 리듬
initWeekly(); // 주간 리포트 (F26)
initTabHistory(); // 탭 세션 (F25)
moveOldSessions().catch(console.error);
initChangelog(); // 변경 로그 (F4)
onChange('schedules', recordRate); // 폰에서 바꾼 할 일도 완료율에 남긴다 (F11)

// 웹페이지가 아니라 확장프로그램 화면에서 온 요청인지
const isOwnPage = (sender) => sender.url?.startsWith(chrome.runtime.getURL(''));

// ── 떠 있는 창과 사이드 패널 (F19) ──

const panels = new Map(); // 창 번호 → 그 창에 열린 패널과의 연결

initFloat((windowId) => panels.get(windowId));

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'float' && isOwnPage(port.sender)) return connectFloat(port);
  const windowId = Number(port.name.match(/^panel:(\d+)$/)?.[1]);
  if (!windowId || !isOwnPage(port.sender)) return;
  panels.set(windowId, port);
  port.onDisconnect.addListener(() => panels.get(windowId) === port && panels.delete(windowId));
});

// 글로 할 일: 요약, 번역, 단어 뜻 (F23)
const JOBS = { summarize, translate, word: lookUp };

// 고른 글을 패널에 넘기고, 패널이 일을 끝낼 때까지 기다린다. 그동안 페이지의 V 버튼은 로딩 상태다.
function sendToPanel(port, { text, title, url, mode }) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const done = () => resolve({ panel: true });
    port.onMessage.addListener((message) => {
      if (message.id !== id) return;
      if (message.accepted) done();
      else reject(new GeminiError('other', '사이드 패널에서 다른 글을 처리하고 있어요. 끝난 뒤 다시 눌러 주세요.'));
    });
    port.onDisconnect.addListener(done); // 도중에 패널을 닫으면 그만둔다
    port.postMessage({ id, page: { text, title, url, mode } });
  });
}

// 웹페이지의 V 버튼은 그 탭에 창이 떠 있거나 같은 창에 패널이 열려 있으면 거기서 보여 준다. 요약·번역·단어 모두 같은 차단 규칙을 거친다.
async function summarizeAnywhere(message, sender) {
  const reason = await aiBanReason(message.url);
  if (reason) throw Object.assign(new GeminiError('other', guard.MESSAGE), { reason });
  const port = isOwnPage(sender) ? null : floatIn(sender.tab) ?? panels.get(sender.tab?.windowId);
  return port ? sendToPanel(port, message) : (JOBS[message.mode] ?? summarize)(message);
}

const HANDLERS = {
  ...MAIL_HANDLERS,
  ...DOWNLOAD_HANDLERS,
  ...PRICE_HANDLERS,
  ...SCHEDULE_HANDLERS,
  ...EDIT_HANDLERS,
  ...FLOAT_HANDLERS,
  ...CAPTURE_HANDLERS,
  ...PDF_HANDLERS, // F40
  ...PHONE_INBOX_HANDLERS, // F44·F45
  ...QUEUE_HANDLERS, // F46
  ...quickHandlers(aiBanReason), // 영어 드래그 바로 번역
  ...CLIP_HANDLERS, // 복사 기록·붙여넣기
  ...SPEECH_HANDLERS,
  syncRhythm: async (message, sender) => {
    if (isOwnPage(sender)) await syncRhythm();
  },
  prepare,
  aiBanReason: ({ url }) => aiBanReason(url),
  summarize: summarizeAnywhere,
  saveSummary: (message) => saveDoc(resultDoc(message)),
  saveWord: async ({ word, url }) => void (await saveWord(word, url)),
  saveMemo: async ({ text, url }) => void (await saveMemo({ text, url })), // AI를 쓰지 않으므로 차단 규칙을 거치지 않는다 (F29)
  sendSummary: (message) => sendToPhone(docText(resultDoc(message)), { summary: true }),
  // 버튼 줄의 [폰으로]: 고른 글을 제목·출처와 함께 (AI를 쓰지 않음)
  sendText: ({ text, title, url }) => sendToPhone(docText({ title: typeof title === 'string' ? title : '', body: String(text ?? '').slice(0, 20000), source: typeof url === 'string' ? url : '' }), { summary: true }),
  rememberSummary: (message) => rememberResult(docText(resultDoc(message))), // V 팝업 결과를 send 스킬 "방금 거 보내줘"용으로
  // 콘텐츠 스크립트는 저장소를 읽지 못하므로 목소리 이름만 알려 준다.
  getVoiceName: async () => (await get('settings')).voiceName,
  getAskSend: async () => (await get('settings')).telegram.askSend, // 요약 팝업의 "폰으로 보낼까요?" 설정
  // 요약 팝업의 [다시 묻지 않기]. 끄기만 한다(다시 켜기는 설정 화면에서)
  neverAskSend: async () => void (await update('settings', (s) => ({ ...s, telegram: { ...s.telegram, askSend: false } }))),
  openOptions: () => chrome.runtime.openOptionsPage(),
  openFeatures: () => chrome.tabs.create({ url: chrome.runtime.getURL('FEATURES.md') }), // 새로 생긴 것 카드의 [자세히]
  // 설정 화면이 /start를 기다리는 동안 바로 확인한다.
  checkPhone: async (message, sender) => {
    if (isOwnPage(sender)) await checkPhone();
  },
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const handler = HANDLERS[message.type];
  if (!handler) return false;
  Promise.resolve().then(() => handler(message, sender)).then(
    (data) => reply({ ok: true, data }),
    (e) => {
      if (!e.kind) console.error(e);
      reply({ ok: false, kind: e.kind, reason: e.reason, message: e.kind ? e.message : '요청을 처리하지 못했어요.' });
    },
  );
  return true; // 답을 나중에 보낸다
});
