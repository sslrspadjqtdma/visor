// PC→폰 보내기: 파일을 확장프로그램 봇 토큰으로 텔레그램에 직접 보낸다(Workers 연동 중에도). 화면과 서비스 워커가 같이 쓴다.
// 이미지(JPEG·PNG·WebP, 10MB 이하)는 sendPhoto, 그 밖은 sendDocument. 50MB(봇이 올릴 수 있는 크기)가 넘으면 보내지 않는다.
// 파일 내용은 저장하지 않고 로그에도 남기지 않는다(오류에는 이름과 상태만). 주소에 토큰이 들어 있으므로 오류에 주소를 담지 않는다.
import { get } from './storage.js';
import { timeKey } from './utils.js';
import { logOutbox } from './phone-box.js';

const API = 'https://api.telegram.org';
export const MAX_BYTES = 50 * 1024 * 1024;
const MAX_PHOTO = 10 * 1024 * 1024;
const PHOTO = /^image\/(jpeg|png|webp)$/;
const TIMEOUT_MS = 3 * 60 * 1000;

const fail = (message) => Object.assign(new Error(message), { kind: 'other' });

export function sizeText(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  const unit = Math.min(Math.floor(Math.log2(bytes) / 10), 3);
  return `${(bytes / 1024 ** unit).toFixed(1)}${['', 'KB', 'MB', 'GB'][unit]}`;
}

async function account() {
  const { token, chatId } = (await get('settings')).telegram;
  if (!token || !chatId) throw fail('아직 폰과 연결하지 않았어요. 설정의 휴대폰 연동에서 봇 토큰을 넣고 연결하세요.');
  return { token, chatId };
}

async function upload({ token, chatId }, method, field, blob, name) {
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append(field, blob, name);
  let data;
  try {
    const res = await fetch(`${API}/bot${token}/${method}`, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
    data = await res.json();
  } catch {
    throw fail('텔레그램에 연결하지 못했어요. 인터넷 연결을 확인하세요.');
  }
  if (data.ok) return data.result;
  const code = data.error_code;
  if (code === 413) throw fail(`${name}은(는) 너무 커서 보낼 수 없어요.`);
  if (code === 401 || code === 404) throw fail('텔레그램 토큰이 올바르지 않아요. 설정에서 다시 연결하세요.');
  if (code === 403) throw fail('폰에서 봇이 차단돼 있어요. 텔레그램에서 차단을 풀어 주세요.');
  throw Object.assign(fail(`텔레그램 오류(${code})로 보내지 못했어요.`), { code });
}

// 보낸 메시지의 file_id. 사진은 가장 큰 크기
const fileIdOf = (result) => result?.document?.file_id ?? result?.photo?.at(-1)?.file_id ?? '';

// 파일 하나를 보낸다. INBOX의 보낸 것에 file_id를 남긴다(Workers 연동 중일 때). → 'photo' | 'document'
export async function sendFile(blob, name) {
  if (blob.size > MAX_BYTES) throw fail(`${name}은(는) ${sizeText(blob.size)}라 보낼 수 없어요. 50MB까지 보낼 수 있어요.`);
  const who = await account();
  if (PHOTO.test(blob.type) && blob.size <= MAX_PHOTO) {
    try {
      const result = await upload(who, 'sendPhoto', 'photo', blob, name);
      await logOutbox({ kind: 'image', title: name, fileId: fileIdOf(result), size: blob.size });
      return 'photo';
    } catch (e) {
      if (e.code !== 400) throw e; // 크기·비율이 사진으로 안 되면 파일로 보낸다
    }
  }
  const result = await upload(who, 'sendDocument', 'document', blob, name);
  await logOutbox({ kind: blob.type.startsWith('image/') ? 'image' : 'file', title: name, fileId: fileIdOf(result), size: blob.size });
  return 'document';
}

// 글(주소 등)을 보낸다.
export async function sendLink(text) {
  const { token, chatId } = await account();
  const res = await fetch(`${API}/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // 링크 미리보기를 켠다(첫 주소의 제목·그림이 폰에 보인다).
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), link_preview_options: { is_disabled: false } }),
    signal: AbortSignal.timeout(30000),
  }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!data?.ok) throw fail('폰으로 보내지 못했어요.');
  // INBOX의 보낸 것: 첫 주소를 링크로, 그 앞줄을 제목으로 남긴다.
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => /^https?:\/\//i.test(l.trim()));
  if (at >= 0) await logOutbox({ kind: 'link', title: (at > 0 ? lines[at - 1] : lines[at]).trim().slice(0, 300), url: lines[at].trim() });
}

// ── 링크 보내기 ── "제목\n주소". 폰에서 열 수 없는 주소(chrome://·file:// 등)는 보내지 않는다.
const BAD_LINK = '이 주소(chrome://·file:// 등)는 폰에서 열 수 없어 보내지 않았어요.';
const isWebLink = (url) => /^https?:\/\//i.test(url ?? '');
const linkText = ({ title = '', url }) => (title && title !== url ? `${title}\n${url}` : url);

// page: { title, url }. show(card): 카드를 띄우는 곳. → 보냈으면 true
export async function sendPageLink(page, show) {
  const key = `send-phone:${crypto.randomUUID()}`;
  try {
    if (!isWebLink(page?.url)) throw fail(BAD_LINK);
    await sendLink(linkText(page));
    await show(card(key, { heading: page.title || page.url, lines: [page.url], note: '폰으로 보냈어요.' }));
    return true;
  } catch (e) {
    await show(card(key, { heading: '폰으로 보내지 못했어요', lines: [e.kind ? e.message : '다시 시도하세요.'], failed: true, sticky: true }));
    return false;
  }
}

// 여러 링크를 한 메시지로(세션). heading은 첫 줄. 웹 주소가 아닌 것은 빼고 보낸다.
export async function sendLinkList(heading, links, show) {
  const key = `send-phone:${crypto.randomUUID()}`;
  const web = links.filter((l) => isWebLink(l.url));
  const skipped = links.length - web.length;
  try {
    if (!web.length) throw fail(BAD_LINK);
    await sendLink([heading, ...web.map(linkText)].join('\n\n'));
    const lines = [`링크 ${web.length}개`, ...(skipped ? [`열 수 없는 주소 ${skipped}개는 뺐어요.`] : [])];
    await show(card(key, { heading, lines, note: '폰으로 보냈어요.' }));
    return true;
  } catch (e) {
    await show(card(key, { heading: '폰으로 보내지 못했어요', lines: [e.kind ? e.message : '다시 시도하세요.'], failed: true, sticky: true }));
    return false;
  }
}

// ── 카드 ── 보내는 중 → "폰으로 보냈어요"(또는 실패). 같은 key로 그 자리에서 바꾼다.
const card = (key, extra) => ({ key, title: 'SEND TO PHONE', time: timeKey(), buttons: [], lines: [], ...extra });

// files: [{ blob, name }] (또는 이름과 받아 오는 함수 { name, load }). show(card): 카드를 띄우는 곳(화면은 showCardHere, 서비스 워커는 showCard).
// → 보낸 수
export async function sendFiles(files, show) {
  const key = `send-phone:${crypto.randomUUID()}`;
  const total = files.length;
  const heading = total === 1 ? files[0].name : `파일 ${total}개`;
  const sent = [];
  const failed = [];
  for (const [i, file] of files.entries()) {
    await show(card(key, { heading, lines: [total > 1 ? `${i + 1}/${total} ${file.name}` : file.name], note: '보내는 중…', sticky: true, noClose: true }));
    try {
      const blob = file.blob ?? (await file.load());
      await sendFile(blob, file.name);
      sent.push(file.name);
    } catch (e) {
      console.warn('폰으로 보내기 실패:', file.name, e.kind ? e.message : e.name); // 내용은 남기지 않는다
      failed.push(`${file.name}: ${e.kind ? e.message : '보내지 못했어요.'}`);
    }
  }
  if (!failed.length) await show(card(key, { heading, lines: total > 1 ? sent.slice(0, 5) : [], note: '폰으로 보냈어요.' }));
  else
    await show(
      card(key, {
        heading: sent.length ? `${sent.length}개 보냄 · ${failed.length}개 실패` : '폰으로 보내지 못했어요',
        lines: failed.slice(0, 5),
        failed: true,
        sticky: true,
      }),
    );
  return sent.length;
}

// data:·blob:·http(s) 주소 → Blob
export async function loadUrl(url) {
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw fail(`파일을 받지 못했어요(${res.status}).`);
  return res.blob();
}

// 주소의 마지막 부분을 파일 이름으로. 확장자가 없으면 종류로 붙인다.
export function nameFromUrl(url, type = '', fallback = 'file') {
  let base = '';
  try {
    base = /^https?:/.test(url) ? decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '') : '';
  } catch {}
  base = base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 100) || fallback;
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' }[type];
  return ext && !/\.\w{2,5}$/.test(base) ? `${base}.${ext}` : base;
}

// 다운로드한 파일(VISOR가 data: 주소로 저장한 캡처·PDF) → { name, load }
export async function downloadedFile(id) {
  const [item] = await chrome.downloads.search({ id });
  if (!item) throw fail('저장한 파일을 찾지 못했어요.');
  const name = item.filename.split(/[\\/]/).at(-1) || 'file';
  const url = item.finalUrl || item.url;
  if (!url.startsWith('data:')) throw fail('이 파일은 다시 읽을 수 없어요. 폴더에서 끌어다 SEND 칸에 놓아 주세요.');
  return { name, load: () => loadUrl(url) };
}
