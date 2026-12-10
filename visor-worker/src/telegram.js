// 텔레그램 보내기. 토큰·chat ID는 wrangler secret에서만 읽는다.
const LIMIT = 4000; // 메시지 한 통 4096자 제한

// buttons: [{ text, url }] 주소 버튼(F44 쇼핑몰 검색·위키백과). 한 줄에 PER_ROW개씩.
const PER_ROW = 2;
const MAX_BUTTONS = 40;

export async function sendTelegram(env, text, buttons = []) {
  if (!env.TELEGRAM_TOKEN || !env.CHAT_ID || !text) return false;
  const links = buttons.slice(0, MAX_BUTTONS);
  const rows = [];
  for (let i = 0; i < links.length; i += PER_ROW) rows.push(links.slice(i, i + PER_ROW));
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: env.CHAT_ID,
      text: text.slice(0, LIMIT),
      disable_web_page_preview: true,
      ...(rows.length && { reply_markup: { inline_keyboard: rows } }),
    }),
  }).catch((e) => {
    console.warn('텔레그램 보내기:', e.message);
    return null;
  });
  if (!res?.ok) console.warn('텔레그램 보내기 실패:', res?.status);
  return Boolean(res?.ok);
}

// F46 인라인 버튼(callback) 누름에 답한다. 답하지 않으면 폰에서 버튼이 계속 돈다.
export async function answerCallback(env, id, text = '') {
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query_id: id, text: text.slice(0, 200) }),
  }).catch(() => null);
}

// F44 텔레그램에 올라온 파일의 내용(ArrayBuffer). 20MB 넘는 파일은 텔레그램이 주지 않는다. 주소에 토큰이 들어 있어 오류에 담지 않는다.
export async function telegramFile(env, fileId) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/getFile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: fileId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok || !data.result?.file_path) throw new Error(`텔레그램 파일 정보 오류(${data.error_code ?? res.status})`);
  const file = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_TOKEN}/${data.result.file_path}`);
  if (!file.ok) throw new Error(`텔레그램 파일 받기 오류(${file.status})`);
  return file.arrayBuffer();
}
