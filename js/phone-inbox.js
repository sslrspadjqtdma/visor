// F44 사진 스캔·F45 파일 전송 (서비스 워커): Workers /sync로 받은 폰 사진·파일을 확장 봇 토큰으로 텔레그램에서 내려받아
// 파일은 바로 다운로드 폴더 VISOR/phone/에 저장해 'PHONE FILE' 카드를, 사진은 미리보기 'PHONE SCAN'·'PHONE PHOTO' 카드로 저장할지 묻는다. Vault에 남긴다.
// VISOR가 내려받은 파일이라 F28 다운로드 알림은 뜨지 않는다(byExtensionId). 토큰이 든 주소는 다운로드 기록에 남기지 않게 data: 주소로 저장한다.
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

async function photoCard(token, item) {
  const { buffer } = await fetchFile(token, item.file_id);
  const parts = await scanParts(item.scan);
  return {
    key: `${KEY}${item.id}`,
    title: item.scan ? 'PHONE SCAN' : 'PHONE PHOTO',
    time: clock(),
    image: `data:image/jpeg;base64,${toBase64(buffer)}`, // 텔레그램 사진은 JPEG. 카드가 blob URL로 바꿔 보여 준다
    heading: parts.heading,
    lines: parts.lines,
    note: '저장하시겠습니까?',
    buttons: [{ label: '저장', type: 'savePhonePhoto', data: { id: item.id }, keep: true }, ...parts.buttons],
    closeAction: { type: 'phoneDone', data: { id: item.id } },
    sticky: true,
  };
}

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

// ── 파일 (F45) ── 받자마자 저장한다.
async function handleFile(token, item) {
  const id = await download(token, item);
  const when = seoulIso(new Date(item.at));
  const saved = `${FOLDER}/${safeName(item.name)}`;
  await saveDoc({
    type: 'file',
    name: item.name,
    title: `폰 파일: ${item.name}`,
    summary: `${item.name} ${sizeOf(item.size)}`,
    body: `- 파일: ${saved}\n- 크기: ${sizeOf(item.size) || '알 수 없음'}\n- 받은 시각: ${when}`,
    tags: ['phone'],
  });
  return { title: 'PHONE FILE', heading: item.name, lines: [[sizeOf(item.size), when.slice(5, 16).replace('T', ' ')].filter(Boolean).join(' · ')], buttons: fileButtons(id), name: item.name };
}

async function alertFiles(cards) {
  if (!cards.length) return;
  if (cards.length > MAX_CARDS) {
    const folder = cards.at(-1).buttons.find((b) => b.type === 'showDownload');
    const lines = cards.slice(0, 5).map((c) => c.name);
    if (cards.length > 5) lines.push(`외 ${cards.length - 5}개`);
    const heading = `폰에서 온 파일 ${cards.length}개`;
    await showCard(
      { key: `${KEY}many`, title: 'PHONE FILE', time: clock(), heading, lines, note: '목록은 Vault에 저장했어요.', buttons: folder ? [folder] : [], sticky: true },
      { id: `${KEY}many`, title: 'PHONE FILE', message: heading },
    );
    return;
  }
  for (const { name, ...card } of cards) {
    const key = `${KEY}${crypto.randomUUID()}`;
    await showCard({ key, time: clock(), ...card }, { id: key, title: card.title, message: [card.heading, ...card.lines].join('\n') });
  }
}

// /sync로 받은 inbox 항목을 처리한다. skip: 이미 처리해 Workers에 알리는 중인 id. → 이번에 처리한 파일 id들
// 사진은 카드로 묻기만 하고 [저장]·[닫기] 때 done으로 표시한다. 하나가 실패해도 나머지는 처리하고, 실패한 것은 다음 /sync 때 다시 한다.
export async function receiveInbox(items, skip = []) {
  const asking = await pendingPhotos();
  const todo = items.filter((i) => !skip.includes(i.id) && !asking[i.id]);
  if (!todo.length) return [];
  const { token } = (await get('settings')).telegram;
  if (!token) throw fail('확장프로그램에 텔레그램 봇 토큰이 없어 폰 사진·파일을 받지 못했어요. 설정의 휴대폰 연동에서 토큰을 넣어 주세요.');
  const done = [];
  const files = [];
  for (const item of todo) {
    try {
      if (item.kind === 'scan') {
        const card = await photoCard(token, item);
        await setPhoto(item.id, item);
        await showCard(card, { id: card.key, title: card.title, message: `${card.heading}\n저장하시겠습니까?`, requireInteraction: true });
        console.info(`폰→PC 사진 카드: ${((Date.now() - item.at) / 1000).toFixed(1)}초`); // Workers가 기록한 뒤 카드까지 걸린 시간
      } else {
        files.push(await handleFile(token, item));
        console.info(`폰→PC 파일 저장: ${((Date.now() - item.at) / 1000).toFixed(1)}초`);
        done.push(item.id);
      }
    } catch (e) {
      console.warn('폰 사진·파일 받기:', e.message);
    }
  }
  await alertFiles(files).catch((e) => console.warn('폰 파일 카드:', e.message));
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
  async openPhoneLink({ url }) {
    let host = '';
    try {
      host = new URL(url).protocol === 'https:' ? new URL(url).hostname : '';
    } catch {}
    if (!/^[a-z-]+\.wikipedia\.org$/.test(host)) throw fail('열 수 없는 주소예요.');
    await chrome.tabs.create({ url });
  },
};
