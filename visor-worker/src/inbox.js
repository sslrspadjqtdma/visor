// F44 사진 스캔·F45 파일 전송: 텔레그램으로 받은 사진·파일을 D1 inbox에 기록하고(파일 본체는 저장하지 않는다) /sync로 확장프로그램에 넘긴다.
// 사진은 Gemini에 1회 보내 F36과 같은 형식으로 무엇인지 알아보고 폰에 답한다. 파일은 기록만 한다.
import { seoulIso } from '../../js/utils.js';
import { SCAN_SYSTEM, readScan, scanHead, wikiSentences } from '../../js/scan-core.js';
import { pickPage } from '../../js/wiki-page.js';
import { getShops, handles, shopUrl } from '../../js/shops.js';
import { generate } from './gemini.js';
import { sendTelegram, telegramFile } from './telegram.js';
import { signalPcs } from './live.js';
import { enqueueOpen } from './queue.js';
import { TO_PC } from '../../js/pc-cmd.js';

const MAX_SIDE = 1280; // 사진은 긴 변이 이 이하인 것 중 가장 큰 크기로 스캔한다
const MAX_FILE = 20 * 1024 * 1024; // 텔레그램 봇이 받을 수 있는 크기
const MAX_CAPTION = 500;
const MAX_QUERY = 40;
const MAX_ITEMS = 20; // /sync 한 번에 넘기는 수
// 사진 캡션에 이런 요청 말이 있을 때만 스캔한다. "이거 어디서 팔아?", "정보 알려줘", "스캔"
const ASKS = /정보|알려|뭐야|뭐예요|뭐지|뭔지|뭘까|무엇|누구|어디서|어디야|팔아|파는|살\s*수|스캔|찾아/;

// Asia/Seoul 기준 20261210_153000
const stamp = (d = new Date()) => seoulIso(d).slice(0, 19).replace(/[-:]/g, '').replace('T', '_');

// 파일 이름에 쓸 수 없는 글자를 뺀다.
const safeName = (name, fallback) => String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 120) || fallback;

function base64(buffer) {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

// → inbox id
async function record(env, { kind, fileId, name, size, scan = null }) {
  const { meta } = await env.DB.prepare('INSERT INTO inbox (kind, file_id, name, size, scan, at, done) VALUES (?, ?, ?, ?, ?, ?, 0)')
    .bind(kind, fileId, name, size, scan ? JSON.stringify(scan) : null, Date.now())
    .run();
  await signalPcs(env); // 연결된 PC가 바로 /sync로 가져가게
  return meta.last_row_id;
}

// F46 스캔 결과에서 PC로 보낼 주소: 상품이면 첫 쇼핑몰 검색(카테고리 맞춤), 아니면 위키백과 문서. 없으면 null
export function scanLink(scan) {
  if (scan?.type === 'product' && scan.query) {
    const shop = getShops({ shops: null }).find((s) => handles(s, scan.category));
    return shop ? { url: shopUrl(shop, scan.query), title: `${shop.name}: ${scan.query}` } : null;
  }
  return scan?.wiki ? { url: scan.wiki.url, title: scan.wiki.title } : null;
}

// [PC로 보내기]가 가리키는 inbox 스캔 결과
export async function inboxScan(env, id) {
  const row = await env.DB.prepare('SELECT scan FROM inbox WHERE id = ?').bind(id).first();
  return row?.scan ? JSON.parse(row.scan) : null;
}

// 긴 변 MAX_SIDE 이하 중 가장 큰 것. 다 크면 가장 작은 것.
function pickSize(photos) {
  const side = (p) => Math.max(p.width ?? 0, p.height ?? 0);
  const fit = photos.filter((p) => side(p) <= MAX_SIDE).sort((a, b) => side(b) - side(a));
  return fit[0] ?? [...photos].sort((a, b) => side(a) - side(b))[0];
}

// 사진 1장 → Gemini 1회. 위키백과는 AI 없이. → 저장할 scan
async function scanPhoto(env, photo, caption) {
  const image = { mimeType: 'image/jpeg', data: base64(await telegramFile(env, photo.file_id)) }; // 텔레그램 사진은 JPEG
  const data = await generate(env, {
    system: SCAN_SYSTEM,
    text: `## 요청\n폰에서 찍은 사진 스캔\n\n## 페이지 제목\n(없음)\n\n## 사이트\n(없음)\n\n## 화면 글자\n${caption || '(없음)'}`,
    image,
    json: true,
    temperature: 0,
  });
  const found = readScan(data, caption); // 사람 이름은 캡션에 적혀 있을 때만
  const shown = found.name || found.nameEn;
  let wiki = null;
  if (found.type !== 'product' && !found.unknown && shown) {
    const page = await pickPage(found.name || found.nameEn, found.nameEn).catch(() => null);
    const summary = page ? wikiSentences(page.extract) : '';
    if (summary) wiki = { title: page.title, url: page.url, summary };
  }
  return {
    type: found.type,
    name: found.name,
    name_en: found.nameEn,
    summary: found.summary,
    confidence: found.confidence,
    sure: found.sure,
    unknown: found.unknown,
    category: found.category,
    query: found.type === 'product' ? shown.slice(0, MAX_QUERY) : '',
    wiki,
  };
}

// 폰 답장: product면 상품명과 쇼핑몰 검색 버튼(가격은 말하지 않는다), 그 밖은 설명과 위키백과 요약·출처.
function scanReply(scan, id) {
  const lines = [...scanHead({ ...scan, nameEn: scan.name_en }), scan.summary];
  const buttons = [];
  if (scan.type === 'product' && scan.query) {
    // 쇼핑몰 목록은 F30 기본 템플릿(카테고리 맞춤). PC에서 바꾼 쇼핑몰 설정은 Workers가 모른다.
    for (const shop of getShops({ shops: null }).filter((s) => handles(s, scan.category))) buttons.push({ text: shop.name, url: shopUrl(shop, scan.query) });
    lines.push('', `카테고리: ${scan.category}`, '쇼핑몰에서 검색해 보세요.');
  } else if (scan.wiki) {
    lines.push('', `위키백과: ${scan.wiki.summary}`, `출처: 위키백과 「${scan.wiki.title}」 · CC BY-SA`);
    buttons.push({ text: '위키백과에서 보기', url: scan.wiki.url });
  }
  if (scanLink(scan)) buttons.push({ text: 'PC로 보내기', callback_data: `pc:${id}` }); // F46
  lines.push('', 'PC가 켜지면 VISOR 카드로 보여 드릴게요. 저장은 PC에서 고를 수 있어요.');
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), buttons };
}

export async function receivePhoto(env, message) {
  const photo = pickSize(message.photo);
  const caption = String(message.caption ?? '').slice(0, MAX_CAPTION);
  const name = `photo_${stamp(new Date(message.date * 1000))}.jpg`;
  // 캡션에 묻는 말이 없으면 스캔·답장 없이 기록만 한다(AI 0회). PC가 켜지면 미리보기 카드로 저장할지 묻는다.
  if (!ASKS.test(caption)) return record(env, { kind: 'scan', fileId: photo.file_id, name, size: photo.file_size ?? 0 });
  let scan = null;
  try {
    scan = await scanPhoto(env, photo, caption);
  } catch (e) {
    console.warn('사진 스캔 실패:', e.message);
  }
  const id = await record(env, { kind: 'scan', fileId: photo.file_id, name, size: photo.file_size ?? 0, scan });
  if (!scan) return sendTelegram(env, '사진을 알아보지 못했어요. PC가 켜지면 VISOR 카드로 보여 드릴게요.');
  const { text, buttons } = scanReply(scan, id);
  // "이 상품 스캔해서 컴퓨터에 판매링크 띄워줘": 판매 링크(상품이 아니면 위키백과)를 PC에 열고, 폰에는 요약만
  const link = TO_PC.test(caption) ? scanLink(scan) : null;
  if (link) {
    const opened = await enqueueOpen(env, { ...link, said: caption, label: '판매 링크를' });
    return sendTelegram(env, [...scanHead({ ...scan, nameEn: scan.name_en }), scan.summary, '', opened].filter(Boolean).join('\n'));
  }
  return sendTelegram(env, text, buttons);
}

export async function receiveDocument(env, { document: doc, date }) {
  const size = doc.file_size ?? 0;
  if (size > MAX_FILE) return sendTelegram(env, '20MB보다 큰 파일은 받을 수 없어요.');
  const name = safeName(doc.file_name, `file_${stamp(new Date(date * 1000))}`);
  await record(env, { kind: 'file', fileId: doc.file_id, name, size });
  return sendTelegram(env, `${name}을(를) 받았어요. PC가 켜지면 VISOR/phone/에 저장할게요.`);
}

// /sync: 확장프로그램이 처리한 항목(done)을 표시하고, 아직 처리하지 않은 항목을 오래된 것부터 돌려준다.
export async function inboxItems(env, doneIds = []) {
  const ids = doneIds.filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 100);
  if (ids.length) await env.DB.prepare(`UPDATE inbox SET done = 1 WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).run();
  const { results } = await env.DB.prepare('SELECT id, kind, file_id, name, size, scan, at FROM inbox WHERE done = 0 ORDER BY at LIMIT ?').bind(MAX_ITEMS).all();
  return results.map((r) => ({ ...r, scan: r.scan ? JSON.parse(r.scan) : null }));
}
