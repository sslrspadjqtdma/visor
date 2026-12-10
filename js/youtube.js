// F31 유튜브 영상 요약: 자막을 긁지 않고 Gemini에 영상 주소를 넘긴다.
// 오래 걸리는 요청은 서비스 워커에서 끊기므로 새 탭과 사이드 패널이 직접 부른다.
import { get, update } from './storage.js';
import { runSkill } from './router.js';
import { GeminiError } from './gemini.js';

const MAX_VIDEOS = 100; // 저장해 둘 결과 수
const MAX_SCENES = 5;
const INFO_TIMEOUT_MS = 15000;
const VIDEO_TIMEOUT_MS = 180000;
export const DEFAULT_MINUTES = 30; // 이보다 길면 먼저 물어본다. 설정의 videoMinutes
const BAN_MESSAGE = '이 영상은 AI 이용을 허용하지 않거나 뉴스 채널의 영상이라 요약하지 않아요.';

// watch·youtu.be·shorts·live·embed(youtube-nocookie 포함) 주소의 영상 ID. 영상이 아니면 ''.
export function videoId(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return '';
  }
  if (!/^https?:$/.test(url.protocol)) return '';
  const host = url.hostname.replace(/^(www|m|music)\./, '').replace(/^youtube-nocookie\.com$/, 'youtube.com');
  const [, first, second = ''] = url.pathname.split('/');
  let id = '';
  if (host === 'youtu.be') id = first;
  else if (host === 'youtube.com' && first === 'watch') id = url.searchParams.get('v') ?? '';
  else if (host === 'youtube.com' && ['shorts', 'live', 'embed'].includes(first)) id = second;
  return /^[\w-]{11}$/.test(id) ? id : '';
}

export const videoUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

// 754 → '12:34', 3723 → '1:02:03'
export function clockTime(seconds) {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

const stop = (message, extra) => Object.assign(new GeminiError('other', message), extra);

// ── 영상 정보 ── 길이·설명·공개 여부는 영상 페이지에서, 제목·채널은 oEmbed에서. 로그인 정보는 보내지 않는다.

const load = (url, signal) => {
  const timeout = AbortSignal.timeout(INFO_TIMEOUT_MS);
  return fetch(url, { credentials: 'omit', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
};

// → { status, title, channel }
async function readOembed(id, signal) {
  const res = await load(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(videoUrl(id))}`, signal);
  const data = res.ok ? await res.json().catch(() => null) : null;
  return { status: res.status, title: String(data?.title ?? ''), channel: String(data?.author_name ?? '') };
}

// 페이지에 들어 있는 ytInitialPlayerResponse. 못 찾으면 null.
export function playerData(html) {
  const found = html.match(/ytInitialPlayerResponse\s*=\s*\{/);
  if (!found) return null;
  const start = found.index + found[0].length - 1;
  let depth = 0;
  let quoted = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

async function readPlayer(id, signal) {
  const res = await load(`${videoUrl(id)}&hl=ko`, signal);
  return res.ok ? playerData(await res.text()) : null;
}

// 볼 수 없는 영상이면 안내할 말, 아니면 ''.
function closedReason(data) {
  const { playabilityStatus: play = {}, videoDetails: video = {} } = data;
  const micro = data.microformat?.playerMicroformatRenderer ?? {};
  const why = [play.reason, ...(play.messages ?? [])].filter(Boolean).join(' ');
  if (video.isPrivate || /비공개|private/i.test(why)) return '비공개 영상은 요약할 수 없어요. 공개 영상만 요약해요.';
  if (micro.isUnlisted) return '일부 공개 영상은 요약할 수 없어요. 공개 영상만 요약해요.';
  if (play.desktopLegacyAgeGateReason || micro.isFamilySafe === false || /연령|나이|\bage\b/i.test(why)) return '연령 제한 영상은 요약할 수 없어요.';
  if (/회원|멤버십|members/i.test(why)) return '채널 회원 전용 영상은 요약할 수 없어요. 공개 영상만 요약해요.';
  if (video.isLive || micro.liveBroadcastDetails?.isLiveNow || play.status === 'LIVE_STREAM_OFFLINE') return '실시간 방송은 끝난 뒤에 요약할 수 있어요.';
  if (play.status === 'ERROR') return '영상을 찾을 수 없어요. 지워졌거나 공개되지 않은 영상이에요.';
  return '';
}

const infos = new Map(); // 확인을 받고 다시 부를 때 또 읽지 않게

// → { title, channels: [채널 이름], description, length: 초. 모르면 0 }
async function readInfo(id, signal) {
  if (infos.has(id)) return infos.get(id);
  const [oembed, data] = await Promise.all([
    readOembed(id, signal).catch(() => ({ status: 0, title: '', channel: '' })),
    readPlayer(id, signal).catch(() => null),
  ]);
  signal?.throwIfAborted();
  const closed = data ? closedReason(data) : '';
  if (closed) throw stop(closed);
  const video = data?.videoDetails ?? {};
  const channels = [oembed.channel, video.author].filter(Boolean);
  // 채널을 모르면 막을 영상인지 알 수 없으므로 요약하지 않는다.
  if (!channels.length) {
    if (oembed.status >= 400 && oembed.status < 500 && oembed.status !== 429) throw stop('공개 영상만 요약할 수 있어요. 비공개·일부 공개·연령 제한 영상인지 확인하세요.');
    throw new GeminiError('retry', '영상 정보를 가져오지 못했어요. 잠시 후 다시 시도하세요.');
  }
  const info = {
    title: oembed.title || String(video.title ?? '') || '유튜브 영상',
    channels,
    description: String(video.shortDescription ?? ''),
    length: Math.max(0, Number(video.lengthSeconds) || 0),
  };
  infos.set(id, info);
  return info;
}

// ── 차단 ── ai-guard의 규칙(내장 목록·tdmrep.json은 서비스 워커가 본다)과 영상 설명·뉴스 채널

function checkVideo({ channels, description = '' }) {
  const reason = globalThis.VisorGuard.videoReason(channels, description);
  if (reason) throw stop(BAN_MESSAGE, { reason });
}

async function checkSite(id) {
  const res = await chrome.runtime.sendMessage({ type: 'aiBanReason', url: videoUrl(id) }).catch(() => null);
  if (!res?.ok) throw new GeminiError('retry', '확장프로그램에 연결하지 못했어요. 다시 시도하세요.');
  if (res.data) throw stop(BAN_MESSAGE, { reason: res.data });
}

// ── 요약 ──

const texts = (value) => (Array.isArray(value) ? value : []).map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean).slice(0, 3);

// '1:02:03' → 3723. 읽을 수 없으면 -1.
function toSeconds(time) {
  if (!/^\d+(:[0-5]?\d){1,2}$/.test(String(time).trim())) return -1;
  return String(time).trim().split(':').reduce((sum, n) => sum * 60 + Number(n), 0);
}

// → [{ time: '12:34', text, url }] 시각 순서
function readScenes(list, id, length) {
  const scenes = new Map();
  for (const scene of Array.isArray(list) ? list : []) {
    const at = toSeconds(scene?.time);
    const text = typeof scene?.text === 'string' ? scene.text.replace(/\s+/g, ' ').trim() : '';
    if (at < 0 || (length && at >= length) || !text || scenes.has(at)) continue;
    scenes.set(at, { time: clockTime(at), text, url: `${videoUrl(id)}&t=${at}` });
  }
  return [...scenes].slice(0, MAX_SCENES).sort(([a], [b]) => a - b).map(([, scene]) => scene);
}

// 긴 영상은 먼저 물어본다. 길이를 모를 때도 물어본다.
async function confirmLength(length) {
  const minutes = (await get('settings')).videoMinutes || DEFAULT_MINUTES;
  if (length && length <= minutes * 60) return;
  const what = length ? `영상이 ${minutes}분보다 길어요(${clockTime(length)}).` : '영상 길이를 확인하지 못했어요.';
  throw new GeminiError('confirm', `${what} 무료 등급은 하루에 볼 수 있는 영상이 약 8시간이에요. 요약할까요?`);
}

// 영상을 요약한다. → { title, url, data: { lines, keywords, scenes } }. 한 번 요약한 영상은 저장한 결과를 쓴다.
// 오류의 kind가 'confirm'이면 사용자에게 묻고 confirmed로 다시 부른다. isOpen()이 거짓이면(그사이 닫음) Gemini를 부르지 않는다.
export async function summarizeVideo(id, { confirmed = false, isOpen = () => true, signal } = {}) {
  const url = videoUrl(id);
  const saved = (await get('videos')).find((v) => v.id === id);
  if (saved) {
    checkVideo(saved); // 목록에 나중에 넣은 채널
    const { title, lines, keywords, scenes } = saved;
    return { title, url, data: { lines, keywords, scenes } };
  }

  await checkSite(id);
  const info = await readInfo(id, signal);
  checkVideo(info);
  if (!confirmed) await confirmLength(info.length);
  if (!isOpen()) throw stop('요약을 그만뒀어요.');

  const ask = `이 유튜브 영상을 요약해 줘.${info.length ? ` 영상 길이는 ${clockTime(info.length)}이야.` : ''}`;
  const answer = await runSkill('summarize', ask, { signal, json: true, video: url, timeoutMs: VIDEO_TIMEOUT_MS });
  const data = { lines: texts(answer?.lines), keywords: texts(answer?.keywords), scenes: readScenes(answer?.scenes, id, info.length) };
  if (data.lines.length < 3 || data.keywords.length < 3) throw new GeminiError('retry', '요약을 만들지 못했어요. 다시 시도하세요.');
  const { title, channels } = info;
  await update('videos', (list) => [{ id, title, channels, ...data, at: Date.now() }, ...list.filter((v) => v.id !== id)].slice(0, MAX_VIDEOS));
  return { title, url, data };
}
