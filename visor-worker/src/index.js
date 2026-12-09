// F41 VISOR Workers 허브: POST /command, POST /telegram(웹훅), Cron 매분 일정 알림.
// GET·POST /sync: 확장프로그램과 일정·메모 주고받기. /scan·/notify는 다음 단계에서 넣는다.
import { addDays, spokenTime } from '../../js/when.js';
import { dateKey, seoulTime } from '../../js/utils.js';
import { dueCandidates, markNotified } from './db.js';
import { runCommand, sentences, speak } from './skills.js';
import { sync } from './sync.js';
import { sendTelegram } from './telegram.js';

const MAX_TEXT = 2000;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

// 길이가 달라도 시간이 같게 비교한다.
function sameSecret(a, b) {
  const x = new TextEncoder().encode(a ?? '');
  const y = new TextEncoder().encode(b ?? '');
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0 && x.length > 0;
}

const bearer = (request) => request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/)?.[1] ?? '';

const SENT_NOTICE = '자세한 건 텔레그램에 보냈어요.';

// F42 피드백 규칙: 음성은 두 문장까지. detailText가 있으면 텔레그램으로 보내고,
// 보냈으면 첫 문장 + "자세한 건 텔레그램에 보냈어요."(두 문장), 못 보냈으면 앞 두 문장만 읽는다.
// → { speakText, detailText, openUrl, buttons, telegram: 텔레그램으로 보냈는지 }
async function fitSpeech(env, result) {
  const all = sentences(result.speakText);
  if (!result.detailText) return { ...result, speakText: speak(all.slice(0, 2)), telegram: false };
  const links = (result.buttons ?? []).filter((b) => b.url).map((b) => `${b.label}: ${b.url}`);
  const sent = await sendTelegram(env, [result.detailText, ...links].join('\n'));
  const speakText = sent ? speak([all[0], SENT_NOTICE].filter(Boolean)) : speak(all.slice(0, 2));
  return { ...result, speakText, telegram: sent };
}

// 폰(MacroDroid·미니 HUD) 글 명령 → fitSpeech의 모양. 오류도 200으로 speakText에 담아 폰이 그대로 읽게 한다.
async function command(request, env) {
  const { text } = await request.json().catch(() => ({}));
  if (typeof text !== 'string' || !text.trim()) return json({ error: 'text가 필요해요.' }, 400);
  try {
    return json(await fitSpeech(env, await runCommand(env, text.trim().slice(0, MAX_TEXT))));
  } catch (e) {
    console.warn('명령 실패:', e.message);
    return json({ speakText: e.message || '명령을 처리하지 못했어요.', detailText: '', openUrl: '', buttons: [], telegram: false, error: true });
  }
}

// 텔레그램 웹훅: setWebhook의 secret_token(=API_TOKEN) 헤더와 내 chat ID가 맞을 때만. 다른 곳의 메시지는 읽고 버린다.
async function telegram(request, env, ctx) {
  if (!sameSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), env.API_TOKEN)) return new Response('forbidden', { status: 403 });
  const update = await request.json().catch(() => ({}));
  const message = update.message ?? update.edited_message;
  if (!message || String(message.chat?.id) !== String(env.CHAT_ID)) return new Response('ok');
  const text = message.text?.trim();
  // 텔레그램은 바로 200을 받아야 다시 보내지 않으므로 처리는 뒤에서 한다.
  ctx.waitUntil(
    (async () => {
      if (!text) return sendTelegram(env, '지금은 글 명령만 받을 수 있어요.');
      if (text === '/start') return sendTelegram(env, '연결됐어요. 일정·메모·질문을 글로 보내 주세요.');
      try {
        const result = await runCommand(env, text.slice(0, MAX_TEXT));
        const links = result.buttons.filter((b) => b.url).map((b) => `${b.label}: ${b.url}`);
        await sendTelegram(env, [result.detailText || result.speakText, ...links].join('\n'));
      } catch (e) {
        console.warn('텔레그램 명령 실패:', e.message);
        await sendTelegram(env, e.message || '명령을 처리하지 못했어요.');
      }
    })(),
  );
  return new Response('ok');
}

// Cron 매분: F9 규칙대로 시간 있는 일정은 REMIND_BEFORE분 전과 정시에, 리마인더는 정시에 텔레그램으로 알린다.
// 크론이 늦거나 빠져도 놓치지 않게 정시 뒤 LATE_MS 안이면 보낸다. 그보다 늦으면 조용히 보낸 것으로 친다.
const LATE_MS = 15 * 60 * 1000;

async function notifyDue(env, now = new Date()) {
  const before = Math.max(0, Number(env.REMIND_BEFORE ?? 10)) * 60 * 1000;
  const today = dateKey(now);
  const rows = await dueCandidates(env, addDays(today, -1), addDays(today, 1));
  const name = env.CALL_NAME ?? '보스';
  for (const row of rows) {
    const at = seoulTime(row.date, row.time).getTime();
    const flags = new Set(row.notified.split(',').filter(Boolean));
    const left = at - now.getTime();
    const remind = row.kind === 'remind';
    if (left <= 0) {
      if (flags.has('due')) continue;
      flags.add('due');
      if (-left <= LATE_MS) {
        await sendTelegram(env, remind ? `${name}, ${row.title} 시간이에요.` : `${name}, ${spokenTime(row.time)} ${row.title} 시간이에요.`);
      }
      await markNotified(env, row.id, [...flags].join(','), remind); // 리마인더는 울리면 끝
    } else if (!remind && before && left <= before && !flags.has('pre')) {
      flags.add('pre');
      await sendTelegram(env, `${name}, ${Math.ceil(left / 60000)}분 뒤 ${spokenTime(row.time)} ${row.title} 일정이 있어요.`);
      await markNotified(env, row.id, [...flags].join(','));
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (request.method === 'POST' && pathname === '/telegram') return telegram(request, env, ctx);
    if (!sameSecret(bearer(request), env.API_TOKEN)) return json({ error: 'unauthorized' }, 401);
    if (request.method === 'POST' && pathname === '/command') return command(request, env, ctx);
    if (request.method === 'GET' && pathname === '/health') return json({ ok: true });
    if (pathname === '/sync' && ['GET', 'POST'].includes(request.method)) {
      try {
        return json(await sync(request, env));
      } catch (e) {
        console.warn('동기화 실패:', e.message);
        return json({ error: e.message }, e.status ?? 500);
      }
    }
    return json({ error: 'not found' }, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(notifyDue(env, new Date(event.scheduledTime)));
  },
};
