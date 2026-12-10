// F46 PC 작업 대기열(텔레그램 입구): "PC에 ~ 띄워놔/열어줘", 링크+"PC에서 열어줘", 스캔 답장의 [PC로 보내기]를
// D1 queue {type: 'open', payload: {url, title, confirm}, target, status}에 넣고, 확장프로그램이 /sync로 잠가 가져가 처리한다.
// open은 PC의 즐겨찾기(SHORTCUTS)·trustedSites·F30 쇼핑몰 검색 주소면 바로 열고, 아니면 PC에서 확인(confirm)한 뒤 연다.
// PC는 /sync 때 {id, name, sites, trusted}로 등록된다. 대상이 없으면 마지막으로 /sync한 PC. 7일 안에 처리되지 않으면 지우고 폰에 알린다.
import { getShops } from '../../js/shops.js';
import { seoulIso } from '../../js/utils.js';
import { signalPcs } from './live.js';
import { sendTelegram } from './telegram.js';

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const STALE_LOCK_MS = 10 * 60 * 1000; // 'any' 작업을 잠근 PC가 이만큼 처리하지 않으면 다른 PC가 가져갈 수 있다
const MAX_TAKE = 20;
const MAX_SITES = 100;
const MAX_TRUSTED = 300;

const isId = (v) => typeof v === 'string' && /^[\w-]{8,64}$/.test(v);
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const flat = (v) => v.toLowerCase().replace(/[\s·._-]+/g, '');
const bare = (host) => host.toLowerCase().replace(/^www\./, '');

function hostOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? bare(u.hostname) : '';
  } catch {
    return '';
  }
}

// 받침이 있으면 '이', 없으면 '가'
const subject = (word) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return `${word}${code >= 0 && code < 11172 && code % 28 ? '이' : '가'}`;
};

async function listPcs(env) {
  const { results } = await env.DB.prepare('SELECT id, name, allow, last_sync FROM pcs ORDER BY last_sync DESC').all();
  return results.map((r) => ({ ...r, allow: JSON.parse(r.allow || '{}') }));
}

// ── /sync: PC 등록, 처리한 작업 완료 표시, 이 PC 작업 잠가 가져가기 ──

function readPc(pc) {
  if (!isId(pc?.id)) return null;
  const sites = (Array.isArray(pc.sites) ? pc.sites : [])
    .map((s) => ({ name: text(s?.name, 40), url: text(s?.url, 500) }))
    .filter((s) => s.name && hostOf(s.url))
    .slice(0, MAX_SITES);
  const trusted = (Array.isArray(pc.trusted) ? pc.trusted : []).map((h) => bare(text(h, 200))).filter(Boolean).slice(0, MAX_TRUSTED);
  return { id: pc.id, name: text(pc.name, 30), sites, trusted };
}

// body: { pc, queueDone: [id] } → 이 PC가 처리할 작업 [{ id, type, payload, created }]
export async function syncQueue(env, body, now = Date.now()) {
  const pc = readPc(body?.pc);
  if (!pc) return [];
  await env.DB.prepare(
    `INSERT INTO pcs (id, name, allow, last_sync) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, allow = excluded.allow, last_sync = excluded.last_sync`,
  )
    .bind(pc.id, pc.name, JSON.stringify({ sites: pc.sites, trusted: pc.trusted }), now)
    .run();
  const done = (Array.isArray(body.queueDone) ? body.queueDone : []).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 100);
  if (done.length) {
    await env.DB.prepare(`UPDATE queue SET status = 'done', updated = ? WHERE locked_by = ? AND id IN (${done.map(() => '?').join(',')})`)
      .bind(seoulIso(), pc.id, ...done)
      .run();
  }
  // 한 번의 UPDATE로 잠가 두 PC가 같은 작업을 가져가지 않게 한다. 자기가 잠근 것(처리 중)은 다시 받는다.
  const { results } = await env.DB.prepare(
    `UPDATE queue SET status = 'locked', locked_by = ?1, locked_at = ?2, updated = ?3
     WHERE id IN (
       SELECT id FROM queue
       WHERE (status = 'pending' AND target IN (?1, 'any'))
          OR (status = 'locked' AND locked_by = ?1)
          OR (status = 'locked' AND target = 'any' AND locked_at < ?4)
       ORDER BY id LIMIT ?5)
     RETURNING id, type, payload, created`,
  )
    .bind(pc.id, now, seoulIso(), now - STALE_LOCK_MS, MAX_TAKE)
    .all();
  return results.map((r) => ({ id: r.id, type: r.type, payload: JSON.parse(r.payload || '{}'), created: r.created }));
}

// ── 넣기 ──

// 명령에 PC 이름이 있으면 그 PC, 없으면 등록된 PC가 하나뿐이면 그 PC, 아니면 마지막으로 /sync한 PC. 등록된 PC가 없으면 'any'.
function pickTarget(pcs, said = '') {
  const named = said && pcs.find((p) => p.name && flat(said).includes(flat(p.name)));
  const pc = named || pcs[0];
  return pc ? { target: pc.id, name: pc.name || 'PC', pc } : { target: 'any', name: 'PC', pc: null };
}

// PC가 바로 열어도 되는 주소: 그 PC의 즐겨찾기·trustedSites 호스트, F30 쇼핑몰 검색 주소
function isAllowed(url, pc) {
  const host = hostOf(url);
  if (!host) return false;
  const shop = getShops({ shops: null }).some((s) => url.startsWith(s.url.split('{q}')[0]));
  if (shop) return true;
  if (!pc) return false;
  const { sites = [], trusted = [] } = pc.allow;
  return sites.some((s) => hostOf(s.url) === host) || trusted.includes(host);
}

// → 폰 답장
export async function enqueueOpen(env, { url, title = '', said = '' }) {
  const pcs = await listPcs(env);
  const { target, name, pc } = pickTarget(pcs, said);
  const confirm = !isAllowed(url, pc);
  const iso = seoulIso();
  await env.DB.prepare("INSERT INTO queue (type, payload, target, status, created, updated, created_at) VALUES ('open', ?, ?, 'pending', ?, ?, ?)")
    .bind(JSON.stringify({ url, title: text(title, 100), confirm }), target, iso, iso, Date.now())
    .run();
  await signalPcs(env); // 켜져 있으면 바로 가져간다
  return confirm ? `${name}에서 확인 후 열게요.` : `${subject(name)} 켜지면 열게요.`;
}

// ── 텔레그램 글 명령 ──

const URL_RE = /https?:\/\/[^\s<>"']+/i;
const OPEN_RE = /(?:띄워|열어)\s*(?:놔|놓아|둬|줘|주세요|줄래|놔줘|둬줘)?\s*[.!~요]*$/;
const PC_WORDS = ['pc', '컴퓨터', '데스크톱', '데스크탑', '노트북'];

// "PC에 유튜브 띄워놔", "노트북에서 https://… 열어줘", "https://… PC에서 열어줘" → 넣고 답장. 해당하지 않으면 null.
export async function openFromText(env, message) {
  if (!OPEN_RE.test(message)) return null;
  const pcs = await listPcs(env);
  const names = [...pcs.map((p) => p.name).filter(Boolean), ...PC_WORDS];
  const plain = message.replace(new RegExp(URL_RE.source, 'gi'), ' ').toLowerCase(); // 주소 안의 'pc' 글자는 보지 않는다
  const said = names.find((n) => plain.includes(n.toLowerCase()));
  if (!said) return null;
  const link = message.match(URL_RE)?.[0]?.replace(/[)\]}>.,!?'"]+$/, '');
  if (link) return enqueueOpen(env, { url: link, said: message });

  // 주소 없이 이름만: PC 즐겨찾기 이름에서 찾고, 없으면 검색 결과를 확인 후 연다.
  const escaped = said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const what = message
    .replace(new RegExp(`${escaped}\\s*(?:에서|에다가?|으로|로|에)?`, 'i'), ' ')
    .replace(OPEN_RE, '')
    .replace(/\s*(?:을|를)?\s*(?:좀|바로|지금)?\s*$/, '')
    .trim();
  if (!what) return 'PC에서 무엇을 열지 같이 보내 주세요. 예: PC에 유튜브 띄워놔';
  const { pc } = pickTarget(pcs, message);
  const sites = (pc ? [pc] : pcs).flatMap((p) => p.allow.sites ?? []);
  const site = sites.find((s) => flat(s.name) === flat(what)) ?? sites.find((s) => flat(s.name).includes(flat(what)) || flat(what).includes(flat(s.name)));
  if (site) return enqueueOpen(env, { url: site.url, title: site.name, said: message });
  return enqueueOpen(env, { url: `https://www.google.com/search?q=${encodeURIComponent(what)}`, title: `${what} 검색`, said: message });
}

// ── 7일 지난 작업 ── Cron에서 부른다. 처리되지 않은 것은 지우고 폰에 알린다. 끝난 것은 조용히 지운다.
export async function expireQueue(env, now = Date.now()) {
  const before = now - KEEP_MS;
  const { results } = await env.DB.prepare(
    "DELETE FROM queue WHERE status IN ('pending', 'locked') AND created_at > 0 AND created_at < ? RETURNING target, payload",
  )
    .bind(before)
    .all();
  await env.DB.prepare("DELETE FROM queue WHERE status = 'done' AND created_at < ?").bind(before).run();
  if (!results.length) return;
  const pcs = await listPcs(env);
  for (const { target, payload } of results) {
    const name = pcs.find((p) => p.id === target)?.name || 'PC';
    const { title, url } = JSON.parse(payload || '{}');
    await sendTelegram(env, `${subject(name)} 7일 동안 켜지지 않아 작업을 지웠어요.\n${title || url || ''}`.trim());
  }
}
