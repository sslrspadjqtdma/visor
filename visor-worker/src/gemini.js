// Gemini REST 호출 (Workers). 모델 목록은 확장프로그램 js/config.js와 같이 쓴다.
import { GEMINI_MODELS, GEMINI_RETRY_MS, GEMINI_TIMEOUT_MS } from '../../js/config.js';
import { geminiFetch } from './gemini-proxy.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export class GeminiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

// 폰·텔레그램이 보낸 요청 헤더는 넘기지 않고, 키는 env.GEMINI_KEY만 쓴다.
// Gemini fetch는 미국(wnam)의 Durable Object 안에서 한다(gemini-proxy.js). 홍콩 등 지원하지 않는 지역에서 실행돼도 된다.
async function request(env, key, model, body) {
  const res = await geminiFetch(env, key, model, body, AbortSignal.timeout(GEMINI_TIMEOUT_MS));
  if (res.ok) return res.json();
  const { error } = await res.json().catch(() => ({}));
  console.warn(`Gemini ${res.status} (${model}): ${error?.message ?? ''}`);
  if ([401, 403].includes(res.status)) throw new GeminiError(`Gemini 키가 올바르지 않아요(${res.status}). wrangler secret의 GEMINI_KEY를 확인하세요.`, res.status);
  if (res.status === 429) throw new GeminiError('Gemini 사용량을 넘었어요. 잠시 후 다시 해 주세요.', 429);
  throw new GeminiError(`Gemini 오류(${res.status})가 났어요.`, res.status);
}

// 없는 모델(404)이면 바로, 과부하(503)면 기다렸다가 다음 예비 모델로 넘어간다(순서는 js/config.js GEMINI_MODELS).
// 그 밖의 서버 오류(5xx)는 같은 모델로 한 번 더, 그래도 안 되면 다음 모델로. 마지막 모델까지 안 되면 오류를 낸다.
async function requestWithRetry(env, key, body) {
  let model = 0;
  for (let retry = 0; ; retry++) {
    try {
      return await request(env, key, GEMINI_MODELS[model], body);
    } catch (e) {
      const hasNext = model + 1 < GEMINI_MODELS.length;
      if (e.status === 404 && hasNext) {
        model++;
        continue;
      }
      if (!(e.status >= 500) || retry >= GEMINI_RETRY_MS.length) throw e;
      await wait(GEMINI_RETRY_MS[retry]);
      if (hasNext && (e.status === 503 || retry > 0)) {
        console.warn(`Gemini ${e.status}: ${GEMINI_MODELS[model]} → ${GEMINI_MODELS[model + 1]}`);
        model++;
      }
    }
  }
}

// system + text → 답 글자. json이면 파싱한 값. image: 함께 볼 그림 { mimeType, data(base64) } (F44 텔레그램 사진)
export async function generate(env, { system, text, json = false, temperature, image = null }) {
  const key = String(env.GEMINI_KEY ?? '').trim(); // secret을 넣을 때 붙은 줄바꿈·공백은 뗀다
  if (!key) throw new GeminiError('GEMINI_KEY가 없어요. wrangler secret put GEMINI_KEY로 넣어 주세요.');
  const data = await requestWithRetry(env, key, {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [...(image ? [{ inline_data: { mime_type: image.mimeType, data: image.data } }] : []), { text }] }],
    generationConfig: { ...(json && { responseMimeType: 'application/json' }), ...(temperature !== undefined && { temperature }) },
  });
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const answer = parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
  if (!answer) throw new GeminiError('답변을 받지 못했어요. 다시 말해 주세요.');
  if (!json) return answer;
  try {
    return JSON.parse(answer);
  } catch {
    throw new GeminiError('AI 답변을 읽지 못했어요. 다시 말해 주세요.');
  }
}
