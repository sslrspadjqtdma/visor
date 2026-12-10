// INBOX 면의 자료: Workers(/box·/outbox)에서 받은 것·보낸 것 목록을 읽고, 이 PC에 저장하거나 목록에서 지운다.
// 파일 본체는 텔레그램 getFile로 그때그때 받는다(확장 봇 토큰). 미리보기 그림은 이 화면의 메모리에만 둔다.
// 토큰이 든 주소는 오류·기록에 남기지 않는다. 화면(새 탭)과 서비스 워커가 같이 쓴다.
import { get, update } from './storage.js';
import { addTabs } from './session-folder.js';

const API = 'https://api.telegram.org';
const FOLDER = 'VISOR/phone';
export const LINK_SESSION = '폰과 주고받음'; // 'VISOR 세션' 아래 세션 이름
const TIMEOUT_MS = 60000;
const MAX_THUMB = 6 * 1024 * 1024; // 이보다 큰 그림은 미리보기를 받지 않는다

const fail = (message) => Object.assign(new Error(message), { kind: 'other' });

async function workers() {
  const { workersUrl, workersToken } = await get('settings');
  if (!workersUrl || !workersToken) return null;
  return { base: workersUrl.replace(/\/+$/, ''), token: workersToken };
}

async function call(path, body) {
  const w = await workers();
  if (!w) throw fail('Workers와 연결해야 INBOX를 볼 수 있어요. 설정의 휴대폰 연동에서 Workers 주소와 API_TOKEN을 넣어 주세요.');
  let res;
  try {
    res = await fetch(`${w.base}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${w.token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw fail('Workers에 연결하지 못했어요. 인터넷 연결을 확인하세요.');
  }
  if (res.status === 401) throw fail('Workers API_TOKEN이 맞지 않아요.');
  if (res.status === 404) throw fail('Workers에 INBOX가 없어요. 최신 Workers를 배포하고 D1 마이그레이션(0005_box.sql)을 실행하세요.');
  if (!res.ok) throw fail(`Workers 오류(${res.status})`);
  return res.json();
}

// 이 PC의 id(F46과 같은 값). 없으면 만든다.
export async function pcId() {
  const { pcId: id } = await get('settings');
  if (id) return id;
  return (await update('settings', (s) => (s.pcId ? s : { ...s, pcId: `pc-${crypto.randomUUID()}` }))).pcId;
}

// box: 'in'(받은 것) | 'out'(보낸 것) → [{ id, kind: file|image|summary|link, title, fileId, size, at, body, url, savedBy }]
export async function listBox(box) {
  return (await call(`/box?box=${box}`)).items ?? [];
}

export const hideBox = (box, ids) => call('/box/hide', { box, ids });

// ── 보낸 것 기록 ── Workers와 연결돼 있을 때만. 실패해도 보내기는 끝난 것이라 경고만 남긴다(내용은 남기지 않는다).
export async function logOutbox(entry) {
  if (!(await workers())) return;
  await call('/outbox', entry).catch((e) => console.warn('보낸 것 기록:', e.message));
}

// ── 텔레그램 파일 ──

async function botToken() {
  const { token } = (await get('settings')).telegram;
  if (!token) throw fail('확장프로그램에 텔레그램 봇 토큰이 없어 파일을 받지 못했어요. 설정의 휴대폰 연동에서 토큰을 넣어 주세요.');
  return token;
}

// → { blob, size }. 20MB 넘는 파일은 텔레그램이 주지 않는다.
export async function telegramBlob(fileId, { maxBytes = Infinity } = {}) {
  const token = await botToken();
  const res = await fetch(`${API}/bot${token}/getFile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: fileId }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!data?.ok || !data.result?.file_path) throw fail(data?.error_code === 400 ? '텔레그램에서 이 파일을 더 받을 수 없어요.' : '텔레그램 파일 정보를 받지 못했어요.');
  if (data.result.file_size > maxBytes) throw fail('파일이 너무 커요.');
  const file = await fetch(`${API}/file/bot${token}/${data.result.file_path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
  if (!file?.ok) throw fail('텔레그램에서 파일을 받지 못했어요.');
  return file.blob();
}

// 미리보기 그림 주소(blob:). 이 화면이 열려 있는 동안만 메모리에 둔다.
const thumbs = new Map();
export function thumbUrl(fileId) {
  if (!thumbs.has(fileId)) {
    const made = telegramBlob(fileId, { maxBytes: MAX_THUMB }).then((blob) => URL.createObjectURL(blob));
    made.catch(() => thumbs.delete(fileId)); // 실패하면 다음에 다시
    thumbs.set(fileId, made);
  }
  return thumbs.get(fileId);
}

// ── 이 PC에 저장 ──

const safeName = (name, fallback = 'file') => String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 120) || fallback;

const dataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

// 토큰이 든 주소가 다운로드 기록에 남지 않게 data: 주소로 저장한다.
async function download(blob, name) {
  await chrome.downloads.download({ url: await dataUrl(blob), filename: `${FOLDER}/${safeName(name)}`, conflictAction: 'uniquify', saveAs: false });
}

const mdName = (title) => `${safeName(title, 'summary').replace(/\.md$/i, '')}.md`;

// 하나를 이 PC에 저장한다. 파일·이미지 → VISOR/phone/, 요약본 → VISOR/phone/제목.md, 링크 → 북마크 'VISOR 세션/폰과 주고받음'
async function saveOne(item) {
  if (item.kind === 'file' || item.kind === 'image') {
    const blob = await telegramBlob(item.fileId);
    const name = item.kind === 'image' && !/\.\w{2,5}$/.test(item.title) ? `${item.title || 'image'}.jpg` : item.title;
    return download(blob, name);
  }
  if (item.kind === 'summary') return download(new Blob([item.body], { type: 'text/markdown;charset=utf-8' }), mdName(item.title));
  if (item.kind === 'link') return addTabs(LINK_SESSION, [{ title: item.title || item.url, url: item.url }]);
  throw fail('저장할 수 없는 항목이에요.');
}

// 고른 것들을 저장하고, 저장한 것을 이 PC 이름으로 표시한다. → { saved, failed: [이름: 이유] }
export async function saveItems(box, items) {
  const done = [];
  const failed = [];
  for (const item of items) {
    try {
      await saveOne(item);
      done.push(item.id);
    } catch (e) {
      failed.push(`${item.title || item.url || '항목'}: ${e.kind ? e.message : '저장하지 못했어요.'}`);
    }
  }
  if (done.length) await call('/box/saved', { box, ids: done, pcId: await pcId() });
  return { saved: done.length, failed };
}
