// Gemini를 미국에서 부르는 Durable Object. 폰(KT) 요청은 홍콩 Cloudflare에서 실행돼 Gemini가
// 400 "User location is not supported"를 주므로, Gemini fetch만 locationHint 'wnam'(미국 서부)으로 만든 이 객체 안에서 한다.
// 저장하는 것은 없다(SQLite 저장소 클래스는 무료 플랜용). 키는 이 객체의 env.GEMINI_KEY만 쓰고 요청에 싣지 않는다.
import { DurableObject } from 'cloudflare:workers';

const modelUrl = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const NAME = 'gemini-us';
const LOCATION = 'wnam';

// 실제 Gemini 호출. 폰·텔레그램이 보낸 요청 헤더는 넘기지 않고 이 두 헤더만 쓴다.
export function callGemini(key, model, body, signal) {
  return fetch(modelUrl(model), {
    method: 'POST',
    headers: new Headers([
      ['x-goog-api-key', key],
      ['Content-Type', 'application/json'],
    ]),
    body: JSON.stringify(body),
    signal,
  });
}

export class GeminiProxy extends DurableObject {
  // 받는 것: { model, body }. Gemini 응답의 상태와 본문을 그대로 돌려준다.
  async fetch(request) {
    const { model, body } = await request.json();
    if (typeof model !== 'string' || !/^[\w.-]+$/.test(model) || !body) return new Response('bad request', { status: 400 });
    const key = String(this.env.GEMINI_KEY ?? '').trim();
    const res = await callGemini(key, model, body);
    return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json' } });
  }
}

// 바인딩이 있으면 미국의 객체를 거쳐, 없으면(로컬 테스트) 바로 부른다. → Response
export function geminiFetch(env, key, model, body, signal) {
  if (!env.GEMINI_PROXY) return callGemini(key, model, body, signal);
  const stub = env.GEMINI_PROXY.get(env.GEMINI_PROXY.idFromName(NAME), { locationHint: LOCATION });
  return stub.fetch('https://gemini-proxy/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, body }),
    signal,
  });
}
