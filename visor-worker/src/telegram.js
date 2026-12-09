// 텔레그램 보내기. 토큰·chat ID는 wrangler secret에서만 읽는다.
const LIMIT = 4000; // 메시지 한 통 4096자 제한

export async function sendTelegram(env, text) {
  if (!env.TELEGRAM_TOKEN || !env.CHAT_ID || !text) return false;
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.CHAT_ID, text: text.slice(0, LIMIT), disable_web_page_preview: true }),
  }).catch((e) => {
    console.warn('텔레그램 보내기:', e.message);
    return null;
  });
  if (!res?.ok) console.warn('텔레그램 보내기 실패:', res?.status);
  return Boolean(res?.ok);
}
