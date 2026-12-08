// F27 Google 연결: 크롬이 관리하는 토큰을 그때그때 받아 쓴다. 토큰은 어디에도 저장하지 않는다.
// 저장하는 것은 연결했는지, 다시 연결해야 하는지뿐이다(settings.google). 백업과 키 동기화에는 넣지 않는다.
import { get, update } from './storage.js';

const CHECK_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10000;
const NEED = 'Google을 다시 연결해야 해요. 설정에서 [Google 연결]을 눌러 주세요.';

// kind는 GeminiError와 같은 뜻이다. 'key'면 설정 화면으로 안내한다.
export class GoogleError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

const { client_id: clientId = '', scopes = [] } = chrome.runtime.getManifest().oauth2 ?? {};
export const isConfigured = /^\d+-\w+\.apps\.googleusercontent\.com$/.test(clientId); // 예시 값이면 false

const setState = (patch) => update('settings', (s) => ({ ...s, google: { ...s.google, ...patch } }));

// 그사이 연결을 끊었으면 고치지 않는다.
const setNeed = (needsReconnect) =>
  update('settings', (s) => (s.google.connected ? { ...s, google: { ...s.google, needsReconnect, checkedAt: Date.now() } } : s));

const isOffline = (e) => !navigator.onLine || /connection failed|network|timed? ?out/i.test(e.message);

function toError(e) {
  console.warn('Google:', e.message);
  if (isOffline(e)) return new GoogleError('retry', 'Google에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.');
  if (/client id|client_id/i.test(e.message)) {
    return new GoogleError('other', 'client_id가 올바르지 않아요. manifest.json의 값과 Google Cloud에 적은 확장프로그램 ID를 확인하세요.');
  }
  if (/not approve|cancel|closed|denied/i.test(e.message)) return new GoogleError('other', '동의 화면에서 허용하지 않아 연결하지 않았어요.');
  return new GoogleError('other', `Google에 연결하지 못했어요. (${e.message})`);
}

async function send(url, options) {
  try {
    return await fetch(url, { ...options, credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new GoogleError('retry', 'Google에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.');
  }
}

// ── 토큰 ──

// 화면을 띄우지 않고 받는다. 받지 못하면 '다시 연결 필요'로 표시한다.
async function silentToken() {
  try {
    const { token } = await chrome.identity.getAuthToken({ interactive: false });
    if (!token) throw new Error('토큰이 없음');
    return token;
  } catch (e) {
    const error = toError(e);
    if (error.kind === 'retry') throw error;
    await setNeed(true);
    throw new GoogleError('key', NEED);
  }
}

// use(token)이 401을 돌려주면 토큰을 버리고 조용히 새로 받아 한 번만 다시 부른다.
async function withToken(use) {
  const first = await silentToken();
  let res = await use(first);
  if (res.status === 401) {
    await chrome.identity.removeCachedAuthToken({ token: first });
    res = await use(await silentToken());
  }
  if (res.status === 401) {
    await setNeed(true);
    throw new GoogleError('key', NEED);
  }
  return res;
}

// ── 연결 (설정 화면) ──

// 동의 화면을 띄운다. 사용자가 버튼을 눌렀을 때만 부른다.
export async function connect() {
  let granted;
  try {
    granted = await chrome.identity.getAuthToken({ interactive: true });
  } catch (e) {
    throw toError(e);
  }
  const { token, grantedScopes } = granted;
  if (!token) throw new GoogleError('other', 'Google에 연결하지 못했어요. 다시 시도하세요.');
  if (grantedScopes && !scopes.every((scope) => grantedScopes.includes(scope))) {
    await chrome.identity.removeCachedAuthToken({ token });
    throw new GoogleError('other', '캘린더와 메일 권한을 모두 허용해야 연결할 수 있어요. 다시 시도하세요.');
  }
  await setState({ connected: true, needsReconnect: false, checkedAt: 0 });
  await check(true); // 크롬에 남아 있던 만료된 토큰이면 여기서 새로 받는다
}

// 동의를 취소하고 크롬에 남은 토큰을 지운다. → 구글 쪽 동의까지 취소했는지
export async function disconnect() {
  let revoked = false;
  try {
    const { token } = await chrome.identity.getAuthToken({ interactive: false });
    const res = await send('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token }) });
    revoked = res.ok;
  } catch (e) {
    console.warn('Google:', e.message);
  }
  await chrome.identity.clearAllCachedAuthTokens();
  await setState({ connected: false, needsReconnect: false, checkedAt: 0 });
  return revoked;
}

// ── 상태 확인 ──

// 토큰이 살아 있는지 묻는다. 잘못된 토큰이면 구글이 400으로 답하므로 401로 바꾼다.
async function askToken(token) {
  const res = await send('https://oauth2.googleapis.com/tokeninfo', { method: 'POST', body: new URLSearchParams({ access_token: token }) });
  return res.status === 400 ? new Response(null, { status: 401 }) : res;
}

// 연결했으면 10분마다 확인한다. 결과는 settings.google에 남고, 오류를 던지지 않는다.
export async function check(force = false) {
  const { google } = await get('settings');
  if (!google.connected || !navigator.onLine) return;
  if (!force && Date.now() - google.checkedAt < CHECK_MS) return;
  await setState({ checkedAt: Date.now() }); // 다른 탭이 함께 묻지 않게
  try {
    const res = await withToken(askToken);
    if (res.ok) await setNeed(false);
  } catch (e) {
    if (!e.kind) console.error(e);
  }
}
