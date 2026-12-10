// F44 사진 스캔·F45 파일 전송 (서비스 워커): Workers /sync로 받은 폰 사진·파일을 알림 카드 [INBOX에서 보기]로 알린다. 자동으로 저장하지 않는다.
// 저장은 새 탭 INBOX 면(js/inbox-face.js·phone-box.js)에서 골라 한다. 사진 스캔 결과는 Vault에 남긴다.
// 예전 방식의 사진 카드([저장]·[닫기])가 남아 있으면 아래 핸들러가 처리한다. 토큰이 든 주소는 다운로드 기록에 남기지 않게 data: 주소로 저장한다.
import { get, update } from './storage.js';
import { clock, showCard } from './hud-alert.js';
import { shopParts } from './price.js';
import { saveDoc } from './vault.js';
import { scanHead } from './scan-core.js';
import { seoulIso } from './utils.js';

const API = 'https://api.telegram.org';
const FOLDER = 'VISOR/phone';
const TIMEOUT_MS = 60000;
const MAX_CARDS = 3; // 이보다 많이 밀려 있으면(PC가 꺼져 있었으면) 한 장으로 묶는다
const KEY = 'phone:';

const fail = (message) => Object.assign(new Error(message), { kind: 'other' });

function sizeOf(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes}B`;
  const unit = Math.min(Math.floor(Math.log2(bytes) / 10), 3);
  return `${(bytes / 1024 ** unit).toFixed(1)}${['', 'KB', 'MB', 'GB'][unit]}`;
}

const safeName = (name) => String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 120) || 'file';

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

// 텔레그램 파일 → ArrayBuffer와 종류. 오류에 주소(토큰)를 담지 않는다.
async function fetchFile(token, fileId) {
  const res = await fetch(`${API}/bot${token}/getFile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: fileId }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok || !data.result?.file_path) throw new Error(`텔레그램 파일 정보 오류(${data.error_code ?? res.status})`);
  const file = await fetch(`${API}/file/bot${token}/${data.result.file_path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!file.ok) throw new Error(`텔레그램 파일 받기 오류(${file.status})`);
  return { buffer: await file.arrayBuffer(), type: file.headers.get('Content-Type')?.split(';')[0] || 'application/octet-stream' };
}

// 다운로드가 끝날 때까지 기다린다. → 저장한 경로
function finished(id) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new Error('저장이 끝나지 않았어요.')), TIMEOUT_MS);
    const listener = (delta) => delta.id === id && ['complete', 'interrupted'].includes(delta.state?.current) && check();
    function done(error, item) {
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(listener);
      error ? reject(error) : resolve(item.filename);
    }
    async function check() {
      const [item] = await chrome.downloads.search({ id });
      if (item?.state === 'complete') done(null, item);
      else if (item?.state === 'interrupted') done(new Error(`저장하지 못했어요(${item.error}).`));
    }
    chrome.downloads.onChanged.addListener(listener);
    check();
  });
}

async function download(token, item) {
  const { buffer, type } = await fetchFile(token, item.file_id);
  const mime = item.kind === 'scan' ? 'image/jpeg' : type;
  const id = await chrome.downloads.download({
    url: `data:${mime};base64,${toBase64(buffer)}`,
    filename: `${FOLDER}/${safeName(item.name)}`,
    conflictAction: 'uniquify',
    saveAs: false,
  });
  await finished(id);
  return id;
}

const fileButtons = (id, keep = false) => [
  { label: '열기', type: 'openDownload', data: { id }, keep },
  { label: '폴더 보기', type: 'showDownload', data: { id }, keep },
];

// 스캔 결과 → 카드 내용과 Vault 본문. scan이 없으면(캡션에 요청 말이 없었거나 스캔 실패) 사진만.
async function scanParts(scan) {
  if (!scan) return { heading: '폰에서 온 사진', shown: '', lines: [], buttons: [], body: '' };
  const head = scanHead({ ...scan, nameEn: scan.name_en });
  const shown = scan.name || scan.name_en;
  const lines = [...head.slice(1), scan.summary].filter(Boolean);
  let buttons = [];
  const body = [...head, '', scan.summary];
  if (scan.type === 'product' && scan.query) {
    // F30 쇼핑몰 검색 버튼(카테고리 맞춤). 가격은 읽어 오지 않는다.
    buttons = (await shopParts({ query: scan.query, category: scan.category })).buttons;
    lines.push(`카테고리: ${scan.category}`);
    body.push('', `- 검색어: ${scan.query}`, `- 카테고리: ${scan.category}`);
  } else if (scan.wiki) {
    lines.push(`위키백과: ${scan.wiki.summary}`, '출처: 위키백과 · CC BY-SA');
    buttons = [{ label: '위키백과', type: 'openPhoneLink', data: { url: scan.wiki.url }, keep: true }];
    body.push('', `> ${scan.wiki.summary}`, '', `출처: [위키백과 「${scan.wiki.title}」](${scan.wiki.url}) · CC BY-SA`);
  }
  return { heading: head[0], shown, lines, buttons, body: body.join('\n').trim() };
}

// ── 사진 (F44) ── 자동 저장하지 않고 미리보기 카드로 저장할지 묻는다. [저장]·[닫기] 중 하나를 누르면 처리한 것(done)으로 본다.
// 묻는 중인 사진은 storage.session에 둔다. 크롬을 다시 켜면 비워지므로, 고르지 않은 사진은 그때 다시 묻는다.
const PHOTOS = 'phonePhotos';
const pendingPhotos = async () => (await chrome.storage.session.get(PHOTOS))[PHOTOS] ?? {};
async function setPhoto(id, item) {
  const all = await pendingPhotos();
  if (item) all[id] = item;
  else delete all[id];
  await chrome.storage.session.set({ [PHOTOS]: all });
}

// 다음 /sync 때 Workers에 처리했다고 알린다.
const markDone = (id) => update('workersSync', (s) => ({ ...s, inboxDone: [...new Set([...(s.inboxDone ?? []), id])] }));

// 사진을 끝냈다: 묻는 목록에서 빼고 done으로 표시, 스캔 결과(또는 저장한 사진)는 Vault에 남긴다.
async function finishPhoto(item, saved = '') {
  await setPhoto(item.id, null);
  await markDone(item.id);
  const when = seoulIso(new Date(item.at));
  const where = saved ? `\n- 사진: ${saved}` : '';
  if (item.scan) {
    const parts = await scanParts(item.scan);
    await saveDoc({
      type: 'scan',
      name: parts.shown || 'phone',
      title: `폰 스캔: ${parts.shown || parts.heading}`,
      summary: item.scan.summary || parts.heading,
      body: `${parts.body}\n${where}\n- 받은 시각: ${when}`,
      tags: ['phone'],
      source: item.scan.wiki?.url ?? '',
    });
  } else if (saved) {
    await saveDoc({ type: 'file', name: item.name, title: `폰 사진: ${item.name}`, summary: item.name, body: `- 사진: ${saved}\n- 받은 시각: ${when}`, tags: ['phone'] });
  }
}

// /sync로 받은 inbox 항목을 처리한다. skip: 이미 처리해 Workers에 알리는 중인 id. → 이번에 처리한 파일 id들
// 사진은 카드로 묻기만 하고 [저장]·[닫기] 때 done으로 표시한다. 하나가 실패해도 나머지는 처리하고, 실패한 것은 다음 /sync 때 다시 한다.
// INBOX 면: 자동으로 저장하지 않는다(파일 자동 저장·사진 "저장하시겠습니까?" 없음). 알림 카드 [INBOX에서 보기]만 띄우고 바로 처리한 것으로 본다.
// 저장은 새 탭 INBOX 면의 [선택 항목 이 PC에 저장]으로 한다(js/phone-box.js). 사진 스캔 결과는 지금처럼 Vault에 남긴다.
const inboxButton = { label: 'INBOX에서 보기', type: 'openInbox', data: {} };

async function arrivedCard(item) {
  const title = item.kind === 'scan' ? (item.scan ? 'PHONE SCAN' : 'PHONE PHOTO') : 'PHONE FILE';
  const parts = item.kind === 'scan' ? await scanParts(item.scan) : null;
  const lines = parts ? parts.lines.slice(0, 2) : [[sizeOf(item.size), seoulIso(new Date(item.at)).slice(5, 16).replace('T', ' ')].filter(Boolean).join(' · ')];
  return { title, heading: parts?.shown ? parts.heading : item.name, lines, note: 'INBOX에 들어왔어요.', buttons: [inboxButton] };
}

async function vaultScan(item) {
  if (!item.scan) return;
  const parts = await scanParts(item.scan);
  await saveDoc({
    type: 'scan',
    name: parts.shown || 'phone',
    title: `폰 스캔: ${parts.shown || parts.heading}`,
    summary: item.scan.summary || parts.heading,
    body: `${parts.body}\n\n- 받은 시각: ${seoulIso(new Date(item.at))}`,
    tags: ['phone'],
    source: item.scan.wiki?.url ?? '',
  });
}

export async function receiveInbox(items, skip = []) {
  const asking = await pendingPhotos(); // 예전 방식으로 묻던 사진 카드
  const todo = items.filter((i) => !skip.includes(i.id) && !asking[i.id]);
  if (!todo.length) return [];
  const done = [];
  const cards = [];
  for (const item of todo) {
    try {
      cards.push(await arrivedCard(item));
      await vaultScan(item);
      done.push(item.id);
    } catch (e) {
      console.warn('폰 사진·파일 받기:', e.message);
    }
  }
  if (cards.length > MAX_CARDS) {
    const heading = `폰에서 ${cards.length}개가 왔어요`;
    const lines = cards.slice(0, 5).map((c) => c.heading);
    await showCard({ key: `${KEY}many`, title: 'PHONE INBOX', time: clock(), heading, lines, note: 'INBOX에 들어왔어요.', buttons: [inboxButton], sticky: true }, { id: `${KEY}many`, title: 'PHONE INBOX', message: heading });
  } else {
    for (const card of cards) {
      const key = `${KEY}${crypto.randomUUID()}`;
      await showCard({ key, time: clock(), ...card }, { id: key, title: card.title, message: card.heading });
    }
  }
  return done;
}

export const PHONE_INBOX_HANDLERS = {
  // PHONE SCAN·PHOTO 카드의 [저장]: VISOR/phone/에 저장하고 [열기] [폴더 보기]로 바꾼다.
  async savePhonePhoto({ id }) {
    const item = (await pendingPhotos())[id];
    if (!item) throw fail('이미 저장했거나 닫은 사진이에요.');
    const { token } = (await get('settings')).telegram;
    if (!token) throw fail('텔레그램 봇 토큰이 없어 저장하지 못했어요.');
    let downloadId;
    try {
      downloadId = await download(token, item);
    } catch (e) {
      console.warn('폰 사진 저장:', e.message);
      throw fail('사진을 저장하지 못했어요. 잠시 후 다시 눌러 주세요.');
    }
    const saved = `${FOLDER}/${safeName(item.name)}`;
    await finishPhoto(item, saved);
    return { buttons: [...fileButtons(downloadId, true), ...(await scanParts(item.scan)).buttons], note: `${saved}에 저장했어요.` };
  },
  // [닫기]만 눌러도 끝낸 것으로 보고 다시 띄우지 않는다.
  async phoneDone({ id }) {
    const item = (await pendingPhotos())[id];
    if (item) await finishPhoto(item);
  },
  // PHONE SCAN 카드의 [위키백과]. 위키백과 주소만 연다.
  // 알림 카드의 [INBOX에서 보기]: 새 탭 HUD를 INBOX 면으로 연다(newtab.html#inbox).
  async openInbox() {
    await chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html#inbox') });
  },
  async openPhoneLink({ url }) {
    let host = '';
    try {
      host = new URL(url).protocol === 'https:' ? new URL(url).hostname : '';
    } catch {}
    if (!/^[a-z-]+\.wikipedia\.org$/.test(host)) throw fail('열 수 없는 주소예요.');
    await chrome.tabs.create({ url });
  },
};
