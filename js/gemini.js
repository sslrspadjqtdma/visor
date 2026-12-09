// Gemini REST API 호출.
import { get, updateSettings } from './storage.js';
import { countCall, setGemini } from './vitals-data.js';
import { GEMINI_MODELS, GEMINI_RETRY_MS, GEMINI_TIMEOUT_MS } from './config.js';

const modelUrl = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}`;

// kind: 'key'(키 문제) | 'retry'(다시 시도하면 될 수 있음) | 'other'
export class GeminiError extends Error {
  constructor(kind, message, status = 0) {
    super(message);
    this.kind = kind;
    this.status = status; // HTTP 상태 코드
    this.offline = false; // 연결하지 못했는지
    this.spent = false; // 오늘 무료 한도를 다 썼는지
    this.video = false; // 영상을 볼 수 없는지. Gemini 연결 문제가 아니다
  }
}

// 하루 한도를 넘겼다는 오류에 적힌 한도를 설정에 채운다. 예비 모델의 한도는 쓰지 않는다.
async function learnLimit(error, model) {
  if (model !== GEMINI_MODELS[0] || !Array.isArray(error?.details)) return;
  const quota = error.details.flatMap((d) => d.violations ?? []).find((v) => /Requests?PerDay/.test(v.quotaId));
  const limit = Number(quota?.quotaValue);
  if (!Number.isInteger(limit) || limit <= 0) return;
  await updateSettings({ callLimit: limit }).catch((e) => console.warn('바이탈:', e.message));
}

async function toError(res, video) {
  const { error } = await res.json().catch(() => ({}));
  const model = res.url.match(/models\/([^:?]+)/)?.[1] ?? '';
  console.warn(`Gemini ${res.status} (${model}): ${error?.message ?? '설명 없음'}`);
  const details = JSON.stringify(error?.details ?? '');
  // 볼 수 없는 영상도 400·403으로 답한다. 키 문제와 헷갈리지 않게 먼저 거른다.
  if (video && [400, 403].includes(res.status) && !details.includes('API_KEY')) {
    const closed = new GeminiError('other', 'Gemini가 이 영상을 보지 못했어요. 공개 영상이 아니거나 너무 긴 영상이에요.');
    closed.video = true;
    return closed;
  }
  if ([401, 403].includes(res.status) || details.includes('API_KEY_INVALID')) {
    return new GeminiError('key', 'Gemini API 키가 올바르지 않아요. 설정에서 키를 확인하세요.');
  }
  if (res.status === 404) {
    return new GeminiError('other', `모델 '${model}'을(를) 찾지 못했어요. js/config.js의 모델명을 확인하세요.`, 404);
  }
  if (res.status === 429) {
    if (!details.includes('PerDay')) return new GeminiError('retry', '요청이 많아요. 잠시 후 다시 시도하세요.');
    await learnLimit(error, model);
    const spent = new GeminiError('other', '오늘 무료 사용량을 다 썼어요. 오후 5시에 초기화돼요.');
    spent.spent = true;
    return spent;
  }
  if (res.status >= 500) {
    return new GeminiError('retry', `Gemini 서버가 응답하지 못했어요(${res.status}). 잠시 후 다시 시도하세요.`, res.status);
  }
  return new GeminiError('other', `Gemini 오류(${res.status})가 났어요.`);
}

async function request(url, key, { signal, body, video = false, timeoutMs = GEMINI_TIMEOUT_MS } = {}) {
  if (!key) throw new GeminiError('key', '설정에서 Gemini API 키를 입력하세요.');
  // 헤더에 넣을 수 없는 글자(한글 등)가 섞이면 fetch가 실패하므로 먼저 거른다.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new GeminiError('key', 'API 키에 쓸 수 없는 글자가 있어요. 설정에서 다시 붙여 넣으세요.');
  }
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(timeoutMs);
  let answered = false;
  try {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    answered = true;
    // 거절된 요청(4xx)은 세지 않는다.
    if (body && (res.ok || res.status >= 500)) await countCall();
    if (!res.ok) throw await toError(res, video);
    return await res.json();
  } catch (e) {
    // 보낸 뒤 취소하거나 기다리다 포기한 요청도 한도를 쓴다.
    if (body && !answered && (signal?.aborted || timeout.aborted)) await countCall();
    if (e instanceof GeminiError || signal?.aborted) throw e;
    if (video && timeout.aborted) throw new GeminiError('retry', '영상을 보는 데 너무 오래 걸려 멈췄어요. 잠시 후 다시 시도하세요.');
    const lost = new GeminiError('retry', 'Gemini에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.');
    lost.offline = true;
    throw lost;
  }
}

// 취소되면 바로 멈추는 기다림
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

// 서버 오류면 같은 모델로 한 번 더, 그래도 안 되면 다음 모델로 넘어간다. 없는 모델(404)은 바로 넘어간다.
async function requestWithRetry(key, options) {
  let model = 0;
  let retries = 0;
  for (;;) {
    try {
      return await request(`${modelUrl(GEMINI_MODELS[model])}:generateContent`, key, options);
    } catch (e) {
      const overloaded = e.status >= 500;
      const hasNext = model + 1 < GEMINI_MODELS.length;
      if (e.status === 404 && hasNext) {
        model++;
        continue;
      }
      if (!overloaded || retries >= GEMINI_RETRY_MS.length) throw e;
      await wait(GEMINI_RETRY_MS[retries] + Math.random() * 500, options.signal);
      retries++;
      if (retries > 1 && hasNext) model++;
    }
  }
}

// 호출 결과를 시스템 바이탈의 상태등에 남긴다.
async function tracked(key, options) {
  try {
    const data = await requestWithRetry(key, options);
    await setGemini('ok');
    return data;
  } catch (e) {
    if (key && e instanceof GeminiError && !e.video) await setGemini(e.spent ? 'quota' : 'error', e.message);
    throw e;
  }
}

// 지시문(system)과 입력(text)을 보내고 답변 글자를 받는다. json이면 파싱한 값을 돌려준다. temperature가 0이면 같은 입력에 되도록 같은 답을 한다.
// video: 함께 볼 유튜브 주소. 한도를 아끼려고 낮은 해상도로 보낸다. image: 함께 볼 그림 { mimeType, data(base64) }
export async function generate({ system, text, signal, json = false, temperature, video = '', image = null, timeoutMs }) {
  const { geminiKey } = await get('settings');
  const data = await tracked(geminiKey, {
    signal,
    video: Boolean(video),
    timeoutMs,
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [...(video ? [{ file_data: { file_uri: video } }] : []), ...(image ? [{ inline_data: { mime_type: image.mimeType, data: image.data } }] : []), { text }] }],
      generationConfig: { ...(json && { responseMimeType: 'application/json' }), ...(temperature !== undefined && { temperature }), ...(video && { mediaResolution: 'MEDIA_RESOLUTION_LOW' }) },
    },
  });
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const answer = parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
  if (!answer) throw new GeminiError('other', '답변을 받지 못했어요. 질문을 바꿔서 다시 물어보세요.');
  if (!json) return answer;
  try {
    return JSON.parse(answer);
  } catch {
    throw new GeminiError('retry', 'AI 답변을 읽지 못했어요. 다시 시도하세요.');
  }
}

// 모델 정보를 조회해 키와 모델명을 함께 확인한다. 글을 생성하지 않는다.
export async function testKey(key) {
  try {
    await request(modelUrl(GEMINI_MODELS[0]), key);
    return { ok: true, message: `연결됐어요. 모델: ${GEMINI_MODELS[0]}` };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}
