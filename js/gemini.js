// Gemini REST API. 1단계에서는 키 확인만 한다.

const API = 'https://generativelanguage.googleapis.com/v1beta';

// 모델 목록을 조회해 키를 확인한다. 글을 생성하지 않는다.
export async function testKey(key) {
  if (!key) return { ok: false, message: 'API 키를 먼저 입력하세요.' };
  // 헤더에 넣을 수 없는 글자(한글 등)가 섞이면 fetch가 실패하므로 먼저 거른다.
  if (!/^[\x21-\x7e]+$/.test(key)) return { ok: false, message: '키에 쓸 수 없는 글자가 있어요. 다시 붙여 넣으세요.' };
  let res;
  try {
    res = await fetch(`${API}/models?pageSize=1`, { headers: { 'x-goog-api-key': key } });
  } catch {
    return { ok: false, message: 'Gemini에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.' };
  }
  if (res.ok) return { ok: true, message: '연결됐어요. 사용할 수 있는 키입니다.' };
  if ([400, 401, 403].includes(res.status)) {
    return { ok: false, message: '키가 올바르지 않아요. AI Studio에서 키를 다시 확인하세요.' };
  }
  if (res.status === 429) return { ok: false, message: '요청이 많아요. 잠시 후 다시 시도하세요.' };
  return { ok: false, message: `Gemini 오류(${res.status})예요. 잠시 후 다시 시도하세요.` };
}
