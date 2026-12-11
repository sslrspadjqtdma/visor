// F20 텔레그램 폰 연동: 봇 연결, 1분마다 폰 명령 확인과 답장, 아침 브리핑, 폰으로 보내기. 등록된 내 chat ID만 처리한다.
import { get, update } from './storage.js';
import { dateKey, seoulTime } from './utils.js';
import { logOutbox } from './phone-box.js';

const API = 'https://api.telegram.org';
const TIMEOUT_MS = 15000;
const MAX_MESSAGE = 4096;
const BATCH = 10; // 한 번에 읽는 메시지 수. 남은 것은 다음 확인 때 읽는다
const OFFSET_VALID_MS = 2 * 24 * 60 * 60 * 1000;
const BRIEF_WINDOW_MIN = 4 * 60; // 리듬 시각에서 이만큼 지나면 아침 브리핑을 보내지 않는다

class TelegramError extends Error {
  constructor(code, message, retryAfter = 0) {
    super(message);
    this.code = code; // HTTP 상태 코드. 0이면 연결 실패
    this.kind = 'other'; // 안내 문구가 있는 오류라는 표시
    this.retryAfter = retryAfter;
  }
}

const ERRORS = {
  403: '폰에서 봇이 차단돼 있어요. 텔레그램에서 차단을 풀어 주세요.',
  401: '텔레그램 토큰이 올바르지 않아요. 토큰을 확인하고 다시 연결하세요.',
  404: '텔레그램 토큰이 올바르지 않아요. 토큰을 확인하고 다시 연결하세요.',
  409: '이 봇을 다른 프로그램이 쓰고 있어요. VISOR 전용 봇을 새로 만들어 주세요.',
};

// 오류에 주소를 담지 않는다. 주소에 토큰이 들어 있다.
async function call(token, method, params = {}) {
  let data;
  try {
    const res = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await res.json();
  } catch {
    throw new TelegramError(0, '텔레그램에 연결하지 못했어요. 인터넷 연결을 확인하세요.');
  }
  if (data.ok) return data.result;
  const code = data.error_code;
  throw new TelegramError(code, ERRORS[code] ?? `텔레그램 오류(${code})가 났어요.`, data.parameters?.retry_after);
}

// 긴 글은 줄이 바뀌는 곳에서 나눈다.
function split(text) {
  const parts = [];
  let rest = text.trim();
  while (rest.length > MAX_MESSAGE) {
    const line = rest.lastIndexOf('\n', MAX_MESSAGE);
    let end = line > MAX_MESSAGE / 2 ? line : MAX_MESSAGE;
    if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--; // 이모지를 반으로 자르지 않는다
    parts.push(rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  return rest ? [...parts, rest] : parts;
}

async function send(token, chatId, text) {
  for (const part of split(text)) {
    const params = { chat_id: chatId, text: part, link_preview_options: { is_disabled: true } };
    try {
      await call(token, 'sendMessage', params);
    } catch (e) {
      if (e.code !== 429 || e.retryAfter > 20) throw e;
      await new Promise((resolve) => setTimeout(resolve, e.retryAfter * 1000));
      await call(token, 'sendMessage', params);
    }
  }
}

// ── 폰으로 보내기 ──

// 제목, 본문, 출처 링크. 글자 그대로 보이므로 제목 기호(##)만 뺀다.
export function docText({ title, body, source }) {
  const link = source && !body.includes(source) ? `출처\n${source}` : '';
  return [title, body.replace(/^#{1,6} /gm, ''), link].filter(Boolean).join('\n\n');
}

// summary: 결과 카드의 요약본이면 INBOX의 보낸 것에 본문을 남긴다(알림·리마인더는 남기지 않는다).
export async function sendToPhone(text, { summary = false } = {}) {
  const { token, chatId } = (await get('settings')).telegram;
  if (!token || !chatId) throw new TelegramError(0, '아직 폰과 연결하지 않았어요. 설정의 휴대폰 연동에서 연결하세요.');
  await send(token, chatId, text);
  if (summary) await logOutbox({ kind: 'summary', title: text.split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 300) ?? '요약', body: text });
}

// F46 버튼이 달린 짧은 답장. buttons: [{ text, callback_data }] 한 줄. 누르면 Workers 웹훅이 받는다(callback_query).
export async function sendToPhoneButtons(text, buttons) {
  const { token, chatId } = (await get('settings')).telegram;
  if (!token || !chatId) throw new TelegramError(0, '아직 폰과 연결하지 않았어요. 설정의 휴대폰 연동에서 연결하세요.');
  await call(token, 'sendMessage', {
    chat_id: chatId,
    text: text.slice(0, MAX_MESSAGE),
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: Array.isArray(buttons[0]) ? buttons : [buttons] }, // 줄 여러 개면 [[...], [...]]
  });
}

// 그사이 연결을 끊거나 봇을 바꿨으면 고치지 않는다. 고친 뒤의 연결 정보를 돌려주고, 바뀌었으면 null.
async function patch(token, change) {
  const { telegram } = await update('settings', (s) =>
    s.telegram.token === token ? { ...s, telegram: { ...s.telegram, ...change } } : s,
  );
  return telegram.token === token ? telegram : null;
}

// 새 탭·설정·서비스 워커가 같은 메시지를 두 번 처리하지 않게 한 번에 하나만 실행한다.
const LOCK = 'visor:telegram';

// ── 연결 (설정 화면) ──

// 토큰을 확인하고 /start를 기다리는 상태로 만든다. 이미 이어진 봇이면 확인만 한다.
export function connect(token) {
  return navigator.locks.request(LOCK, async () => {
    if (!/^\d+:[\w-]{20,}$/.test(token)) throw new TelegramError(401, ERRORS[401]);
    const { username } = await call(token, 'getMe');
    const { telegram } = await get('settings');
    // F41 Workers 연동 중이면 웹훅과 충돌하는 getUpdates를 부르지 않고, getMe로 확인한 토큰만 저장한다(chat ID는 그대로 둔다).
    if (telegram.workers) {
      return update('settings', (s) => ({ ...s, telegram: { ...s.telegram, token, bot: username, error: '' } }));
    }
    if (telegram.token === token && telegram.chatId) return patch(token, { error: '' });
    // 예전에 온 메시지는 건너뛴다. 남이 전에 보낸 /start로 연결되지 않게 한다.
    const [last] = await call(token, 'getUpdates', { offset: -1, limit: 1 });
    await update('settings', (s) => ({
      ...s,
      telegram: {
        ...s.telegram,
        token,
        bot: username,
        chatId: '',
        owner: '',
        error: '',
        lastUpdateId: last?.update_id ?? 0,
        lastUpdateAt: Date.now(),
      },
    }));
  });
}

export function disconnect() {
  const empty = { token: '', bot: '', chatId: '', owner: '', error: '', lastUpdateId: 0, lastUpdateAt: 0 };
  return update('settings', (s) => ({ ...s, telegram: { ...s.telegram, ...empty } }));
}

// ── 명령 확인 (서비스 워커) ──

async function handle(token, { chat, from, text = '', date }, { chatId }, runCommand) {
  if (chat.type !== 'private') return;
  const id = String(chat.id);
  if (!chatId) {
    if (!/^\/start(\s|$)/.test(text)) return;
    const name = [from.first_name, from.last_name].filter(Boolean).join(' ');
    const owner = from.username ? `${name} (@${from.username})` : name;
    if (await patch(token, { chatId: id, owner })) {
      await send(token, id, `연결됐습니다.\n\n${await runCommand('/help')}`);
    }
    return;
  }
  if (id !== chatId) return; // 내가 아니면 답하지 않는다
  const reply = text.trim()
    ? await runCommand(text.trim(), new Date(date * 1000))
    : '글로 된 명령만 처리할 수 있어요.';
  await send(token, id, reply);
}

async function checkCommands(runCommand) {
  const { token, lastUpdateId, lastUpdateAt, error } = (await get('settings')).telegram;
  if (!token) return;
  // 일주일 넘게 메시지가 없으면 텔레그램이 번호를 새로 매기므로, 오래된 번호는 쓰지 않는다.
  const recent = lastUpdateId && Date.now() - lastUpdateAt < OFFSET_VALID_MS;
  let updates;
  try {
    updates = await call(token, 'getUpdates', {
      limit: BATCH,
      allowed_updates: ['message'],
      ...(recent && { offset: lastUpdateId + 1 }),
    });
  } catch (e) {
    if (ERRORS[e.code] && e.message !== error) await patch(token, { error: e.message });
    return;
  }
  if (error) await patch(token, { error: '' });
  // 키를 동기화한 다른 PC가 같은 명령을 또 실행하지 않게, 읽은 메시지를 서버에서 바로 지운다.
  if (updates.length) {
    await call(token, 'getUpdates', { offset: updates.at(-1).update_id + 1, limit: 1 }).catch(() => {});
  }

  for (const { update_id, message } of updates) {
    // 먼저 읽음으로 표시해, 도중에 꺼져도 같은 명령을 두 번 실행하지 않는다.
    const telegram = await patch(token, { lastUpdateId: update_id, lastUpdateAt: Date.now() });
    if (!telegram) return;
    if (!message) continue;
    try {
      await handle(token, message, telegram, runCommand);
    } catch (e) {
      console.warn('텔레그램:', e.message);
    }
  }
}

// 설정에서 켰으면 리듬 시각에 하루 한 번 보낸다.
async function sendMorningBrief(morningBrief) {
  const { telegram, rhythm } = await get('settings');
  const { token, chatId, lastBrief } = telegram;
  if (!token || !chatId || !telegram.morningBrief) return;
  const now = new Date();
  const late = Math.floor((now - seoulTime(dateKey(now), rhythm.brief)) / 60000);
  if (lastBrief === dateKey(now) || late < 0 || late > BRIEF_WINDOW_MIN) return;
  if (!(await patch(token, { lastBrief: dateKey(now) }))) return; // 실패해도 1분마다 다시 부르지 않는다
  try {
    await send(token, chatId, await morningBrief());
  } catch (e) {
    console.warn('텔레그램:', e.message);
  }
}

// runCommand(문장, 보낸 시각)와 morningBrief()는 답장할 글을 돌려준다. 이미 확인 중이면 건너뛴다.
// F41 Workers 연동을 켜면 봇 메시지는 Workers가 웹훅으로 받으므로 getUpdates와 폰 아침 브리핑을 하지 않는다(같은 봇을 둘이 읽으면 충돌).
export function check({ runCommand, morningBrief }) {
  return navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock || (await get('settings')).telegram.workers) return;
    await checkCommands(runCommand);
    await sendMorningBrief(morningBrief);
  });
}

// ── 방금 결과 (send 스킬 "방금 거 보내줘") ──
// 결과 카드에 "폰으로 보낼까요?"가 뜰 때 보낼 글을 기억한다. 크롬을 끄면 지워지고 백업하지 않는다.
const LAST_RESULT = 'lastPhoneResult';
const LAST_RESULT_MS = 10 * 60 * 1000; // 10분 지난 결과는 보내지 않는다

export async function rememberResult(text) {
  if (typeof text !== 'string' || !text.trim()) return;
  await chrome.storage.session.set({ [LAST_RESULT]: { text, at: Date.now() } });
}

export async function lastResult() {
  const saved = (await chrome.storage.session.get(LAST_RESULT))[LAST_RESULT];
  return saved && Date.now() - saved.at < LAST_RESULT_MS ? saved.text : '';
}
