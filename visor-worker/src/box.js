// INBOX 면: 받은 것(inbox, 폰→PC 사진·파일)과 보낸 것(outbox, PC→폰 파일·이미지·요약본·링크)을 30일 동안 보여 준다.
// 파일 본체는 저장하지 않고 텔레그램 file_id만 둔다. 저장 표시는 PC마다(saved_by), 숨기기는 모든 PC에서 함께.
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_LIST = 200;
const MAX_IDS = 100;
const KINDS = ['file', 'image', 'summary', 'link'];
const IMAGE_NAME = /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i;

const tableOf = (box) => (box === 'in' ? 'inbox' : box === 'out' ? 'outbox' : '');
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const isPcId = (v) => typeof v === 'string' && /^[\w-]{4,80}$/.test(v);
const savedList = (v) => {
  try {
    const list = JSON.parse(v ?? '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

function idsOf(body) {
  return (Array.isArray(body?.ids) ? body.ids : []).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, MAX_IDS);
}

const bad = (message) => Object.assign(new Error(message), { status: 400 });

// 받은 것: 사진(kind 'scan')은 이미지, 파일은 이름이 그림이면 이미지
function inRow(r) {
  const scan = r.scan ? JSON.parse(r.scan) : null;
  const image = r.kind === 'scan' || IMAGE_NAME.test(r.name);
  const scanText = scan ? [scan.name || scan.name_en, scan.summary].filter(Boolean).join(' · ') : '';
  return { id: r.id, kind: image ? 'image' : 'file', title: r.name, fileId: r.file_id, size: r.size, at: r.at, body: scanText, url: '', savedBy: savedList(r.saved_by) };
}

function outRow(r) {
  return { id: r.id, kind: r.kind, title: r.title, fileId: r.file_id ?? '', size: r.size, at: r.at, body: r.body ?? '', url: r.url ?? '', savedBy: savedList(r.saved_by) };
}

// GET /box?box=in|out → { items } 최근 30일, 숨기지 않은 것, 새것부터
export async function listBox(env, box) {
  const table = tableOf(box);
  if (!table) throw bad('box는 in이나 out이에요.');
  const since = Date.now() - KEEP_MS;
  const columns = table === 'inbox' ? 'id, kind, file_id, name, size, scan, at, saved_by' : 'id, kind, title, file_id, body, url, size, at, saved_by';
  const { results } = await env.DB.prepare(`SELECT ${columns} FROM ${table} WHERE hidden = 0 AND at > ? ORDER BY at DESC LIMIT ?`).bind(since, MAX_LIST).all();
  return { items: results.map(table === 'inbox' ? inRow : outRow) };
}

// POST /box/saved { box, ids, pcId }: 이 PC에 저장했다고 표시한다(같은 PC는 한 번만).
export async function markSaved(env, body) {
  const table = tableOf(body?.box);
  const ids = idsOf(body);
  if (!table || !ids.length || !isPcId(body.pcId)) throw bad('box·ids·pcId가 필요해요.');
  await env.DB.prepare(
    `UPDATE ${table} SET saved_by = json_insert(saved_by, '$[#]', ?)
     WHERE id IN (${ids.map(() => '?').join(',')}) AND NOT EXISTS (SELECT 1 FROM json_each(${table}.saved_by) WHERE value = ?)`,
  )
    .bind(body.pcId, ...ids, body.pcId)
    .run();
  return { ok: true };
}

// POST /box/hide { box, ids }: 목록에서 지운다(받은 것의 동기화에는 영향 없음).
export async function hideItems(env, body) {
  const table = tableOf(body?.box);
  const ids = idsOf(body);
  if (!table || !ids.length) throw bad('box·ids가 필요해요.');
  await env.DB.prepare(`UPDATE ${table} SET hidden = 1 WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).run();
  return { ok: true };
}

// POST /outbox { kind, title, fileId, body, url, size }: PC→폰으로 보낸 것을 기록한다.
export async function recordOutbox(env, body) {
  const kind = KINDS.includes(body?.kind) ? body.kind : '';
  const fileId = text(body?.fileId, 300);
  const url = text(body?.url, 2000);
  const note = text(body?.body, 20000);
  if (!kind || ((kind === 'file' || kind === 'image') && !fileId) || (kind === 'link' && !/^https?:\/\//i.test(url)) || (kind === 'summary' && !note)) {
    throw bad('보낸 것의 모양이 맞지 않아요.');
  }
  const size = Number.isSafeInteger(body.size) && body.size > 0 ? body.size : 0;
  const { meta } = await env.DB.prepare('INSERT INTO outbox (kind, title, file_id, body, url, size, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(kind, text(body.title, 300), fileId || null, note || null, url || null, size, Date.now())
    .run();
  return { ok: true, id: meta.last_row_id };
}

// Cron(한 시간에 한 번): 30일 지난 기록을 지운다. 받은 것은 PC가 가져간(done) 것만.
export async function expireBox(env, now) {
  const cutoff = now - KEEP_MS;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM outbox WHERE at < ?').bind(cutoff),
    env.DB.prepare('DELETE FROM inbox WHERE at < ? AND done = 1').bind(cutoff),
  ]);
}
