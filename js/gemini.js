// Gemini REST API 호출.
import { get } from './storage.js';
import { GEMINI_MODEL, GEMINI_TIMEOUT_MS } from './config.js';

const MODEL_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}`;

// kind: 'key'(키 문제) | 'retry'(다시 시도하면 될 수 있음) | 'other'
export class GeminiError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

async function toError(res) {
  const { error } = await res.json().catch(() => ({}));
  const details = JSON.stringify(error?.details ?? '');
  if ([401, 403].includes(res.status) || details.includes('API_KEY_INVALID')) {
    return new GeminiError('key', 'Gemini API 키가 올바르지 않아요. 설정에서 키를 확인하세요.');
  }
  if (res.status === 404) {
    return new GeminiError('other', `모델 '${GEMINI_MODEL}'을(를) 찾지 못했어요. js/config.js의 모델명을 확인하세요.`);
  }
  if (res.status === 429) {
    return details.includes('PerDay')
      ? new GeminiError('other', '오늘 무료 사용량을 다 썼어요. 오후 5시에 초기화돼요.')
      : new GeminiError('retry', '요청이 많아요. 잠시 후 다시 시도하세요.');
  }
  if (res.status >= 500) return new GeminiError('retry', 'Gemini 서버가 응답하지 못했어요. 잠시 후 다시 시도하세요.');
  return new GeminiError('other', `Gemini 오류(${res.status})가 났어요.`);
}

async function request(url, key, { signal, body } = {}) {
  if (!key) throw new GeminiError('key', '설정에서 Gemini API 키를 입력하세요.');
  // 헤더에 넣을 수 없는 글자(한글 등)가 섞이면 fetch가 실패하므로 먼저 거른다.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new GeminiError('key', 'API 키에 쓸 수 없는 글자가 있어요. 설정에서 다시 붙여 넣으세요.');
  }
  const timeout = AbortSignal.timeout(GEMINI_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) throw await toError(res);
    return await res.json();
  } catch (e) {
    if (e instanceof GeminiError || signal?.aborted) throw e;
    throw new GeminiError('retry', 'Gemini에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.');
  }
}

// 지시문(system)과 입력(text)을 보내고 답변 글자를 받는다. json이면 파싱한 값을 돌려준다.
export async function generate({ system, text, signal, json = false }) {
  const { geminiKey } = await get('settings');
  const data = await request(`${MODEL_URL}:generateContent`, geminiKey, {
    signal,
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      ...(json && { generationConfig: { responseMimeType: 'application/json' } }),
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
    await request(MODEL_URL, key);
    return { ok: true, message: `연결됐어요. 모델: ${GEMINI_MODEL}` };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}
