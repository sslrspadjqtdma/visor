// F41 VISOR Workers 허브: POST /telegram(웹훅), Cron 매분 일정 알림.
// GET·POST /sync: 확장프로그램과 일정·메모·지출 주고받기. /scan·/notify는 다음 단계에서 넣는다.
import { addDays, spokenTime } from '../../js/when.js';
import { dateKey, seoulTime } from '../../js/utils.js';
import { addSchedule, dueCandidates, markNotified } from './db.js';
import { livePcs, openLive, signalPcs } from './live.js';
import { closeFromText, cmdFromText, enqueueOpen, expireQueue, followUp, openFromText } from './queue.js';
import { inboxScan, receiveDocument, receivePhoto, scanLink } from './inbox.js';
import { runCommand } from './skills.js';
import { dailyReply } from './daily.js';
import { readTodo, todoReply } from '../../js/todo-cmd.js';
import { BOT_EXAMPLES, botRoute, readIntent } from '../../js/cmd-route.js';
import { readCalc } from '../../js/calc.js';
import { sync } from './sync.js';
import { expireBox, hideItems, listBox, markSaved, recordOutbox } from './box.js';

// Gemini를 미국(wnam)에서 부르는 Durable Object. wrangler.toml의 GEMINI_PROXY 바인딩이 이 클래스를 쓴다.
export { GeminiProxy } from './gemini-proxy.js';
// 폰→PC 실시간 신호 허브(Hibernation WebSocket). wrangler.toml의 LIVE_HUB 바인딩.
export { LiveHub } from './live.js';
import { answerCallback, sendTelegram } from './telegram.js';

const MAX_TEXT = 2000;
// /start·/help 안내: 지금 되는 명령 예문(js/cmd-route.js BOT_EXAMPLES). PC가 있어야 하는 명령은 PC가 켜져 있을 때 처리한다.
const START_TEXT = [
  '연결됐어요. 이렇게 보내 보세요.',
  ...BOT_EXAMPLES.map((e) => `- ${e}`),
  '캡처·탭 목록·스캔 판매링크는 PC의 크롬이 켜져 있을 때 처리해요.',
].join('\n');

// "오늘 할일 추가해줘 우유 사기": D1 일정으로 넣으면 PC가 /sync로 받아 PRIORITY FEED에 보인다(시간이 없으면 할 일).
async function todoFromText(env, text) {
  const item = readTodo(text);
  if (!item) return null;
  await addSchedule(env, { kind: 'schedule', ...item });
  return todoReply(item);
}

// 숫자+연산·단위·퍼센트(js/calc.js): "3+4*2" → "3 + 4 × 2 = 11"
function calcReply(text) {
  const calc = readCalc(text);
  if (!calc) return null;
  return calc.error ? `${calc.expr}: ${calc.error}` : `${calc.expr} = ${calc.answer}${calc.note ? `\n${calc.note}` : ''}`;
}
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

// Authorization: Bearer <API_TOKEN>. 'Bearer'를 두 번 넣거나 따옴표로 감싼 값도 받아 준다.
const bearer = (request) =>
  (request.headers.get('Authorization') ?? '')
    .trim()
    .replace(/^(Bearer\s+)+/i, '')
    .replace(/^["']|["']$/g, '');

// 토큰이 틀리면 401과 이유를 준다. 이 401은 Gemini가 아니라 Worker의 토큰 확인이다.
function unauthorized(request) {
  const header = request.headers.get('Authorization');
  const why = !header ? 'Authorization 헤더 없음' : !/^\s*Bearer\s/i.test(header) ? 'Bearer로 시작하지 않음' : 'API_TOKEN 다름';
  console.warn(`인증 실패 ${new URL(request.url).pathname}: ${why}`); // 토큰 값은 남기지 않는다
  return json({ error: 'unauthorized', reason: why }, 401);
}

// 텔레그램 웹훅: setWebhook의 secret_token(=API_TOKEN) 헤더와 내 chat ID가 맞을 때만. 다른 곳의 메시지는 읽고 버린다.
async function telegram(request, env, ctx) {
  if (!sameSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), String(env.API_TOKEN ?? '').trim())) return new Response('forbidden', { status: 403 });
  const update = await request.json().catch(() => ({}));
  if (update.callback_query) return callback(update.callback_query, env, ctx);
  const message = update.message ?? update.edited_message;
  if (!message || String(message.chat?.id) !== String(env.CHAT_ID)) return new Response('ok');
  const text = message.text?.trim();
  // 텔레그램은 바로 200을 받아야 다시 보내지 않으므로 처리는 뒤에서 한다.
  ctx.waitUntil(
    (async () => {
      // F44 사진은 스캔해 답하고, F45 파일은 기록만 한다. 둘 다 PC가 /sync로 가져가 VISOR/phone/에 저장한다.
      try {
        if (message.photo?.length) return await receivePhoto(env, message);
        if (message.document) return await receiveDocument(env, message);
      } catch (e) {
        console.warn('사진·파일 받기 실패:', e.message);
        return sendTelegram(env, '사진·파일을 기록하지 못했어요. 잠시 후 다시 보내 주세요.');
      }
      if (!text) return sendTelegram(env, '글 명령, 사진, 파일(20MB까지)을 받을 수 있어요.');
      if (/^\/(start|help)(\s|@|$)/.test(text)) return sendTelegram(env, START_TEXT);
      try {
        // 코드 판별(js/cmd-route.js): 새 탭 AI CMD·미니 HUD와 같은 순서로 고른다. 맞으면 라우터·Gemini 없이.
        // 일상 명령은 바로 답하고, 계산은 바로 풀고, 탭 닫기·폰→PC 명령(캡처·스캔·PDF·QR·지금 탭 요약·지금 탭 링크·음소거·탭 정리 등)·
        // "PC에 ~ 띄워놔"·링크·"유튜브에서 쫀득 검색해줘"는 PC 작업 대기열로. 그 밖은 Workers 라우터로.
        const said = text.slice(0, MAX_TEXT);
        const route = botRoute(readIntent(said));
        const QUICK = {
          daily: () => dailyReply(env, said),
          todo: () => todoFromText(env, said),
          calc: () => calcReply(said),
          close: () => closeFromText(env, said),
          cmd: () => cmdFromText(env, said),
          hud: () => cmdFromText(env, said, 'hud'),
          // 사이트를 여는 말이 아니면, PC가 켜져 있을 때는 PC의 AI CMD와 같은 라우터로(같은 결과), 꺼져 있으면 Workers 라우터로
          open: async () => (await openFromText(env, said)) ?? ((await livePcs(env)) > 0 ? cmdFromText(env, said, 'hud') : null),
        };
        const quick = await QUICK[route]?.();
        if (quick) {
          if (route === 'todo' || route === 'daily') ctx.waitUntil(signalPcs(env)); // 할 일·지출이 PC에 바로 보이게
          return await sendTelegram(env, quick);
        }
        const result = await runCommand(env, text.slice(0, MAX_TEXT));
        ctx.waitUntil(signalPcs(env)); // 일정·메모가 생겼을 수 있으니 PC가 바로 /sync하게 한다
        const links = result.buttons.filter((b) => b.url).map((b) => `${b.label}: ${b.url}`);
        await sendTelegram(env, [result.text, ...links].join('\n'));
      } catch (e) {
        console.warn('텔레그램 명령 실패:', e.message);
        await sendTelegram(env, e.message || '명령을 처리하지 못했어요.');
      }
    })(),
  );
  return new Response('ok');
}

// F46 스캔 답장의 [PC로 보내기](callback_data 'pc:<inbox id>'), PC가 탭을 닫고 보낸 [되돌리기]('undo:<작업 id>'),
// 새 탭을 보던 중 직전 탭을 닫을지 묻는 [닫기]·[취소]('cl:<작업 id>:1|0'). 내 chat의 버튼만 받는다.
function callback(query, env, ctx) {
  if (String(query.message?.chat?.id ?? query.from?.id) !== String(env.CHAT_ID)) return new Response('ok');
  const undo = /^undo:(\d+)$/.exec(query.data ?? '');
  const ask = /^cl:(\d+):([01])$/.exec(query.data ?? '');
  // 탭 목록의 [닫기]('tc:<작업 id>:<번호>')·[폰으로]('tp:<작업 id>:<번호>')
  const tabAct = /^t([cp]):(\d+):(\d{1,2})$/.exec(query.data ?? '');
  if (tabAct) {
    ctx.waitUntil(
      (async () => {
        const act = tabAct[1] === 'c' ? 'close' : 'send';
        const sent = await followUp(env, 'tabAct', Number(tabAct[2]), true, { n: Number(tabAct[3]), act });
        await answerCallback(env, query.id, !sent ? '이미 지난 목록이에요.' : act === 'close' ? 'PC에서 닫을게요.' : '링크를 보낼게요.');
      })().catch((e) => console.warn('탭 목록 버튼 실패:', e.message)),
    );
    return new Response('ok');
  }
  if (undo || ask) {
    ctx.waitUntil(
      (async () => {
        const job = Number((undo ?? ask)[1]);
        const ok = ask ? ask[2] === '1' : true;
        const sent = await followUp(env, undo ? 'restore' : 'closeAnswer', job, ok);
        const note = !sent ? '이미 지난 작업이에요.' : undo ? 'PC에서 되돌릴게요.' : ok ? 'PC에서 닫을게요.' : '닫지 않을게요.';
        await answerCallback(env, query.id, note);
      })().catch((e) => console.warn('탭 버튼 처리 실패:', e.message)),
    );
    return new Response('ok');
  }
  ctx.waitUntil(
    (async () => {
      const id = Number(/^pc:(\d+)$/.exec(query.data ?? '')?.[1]);
      const link = id ? scanLink(await inboxScan(env, id)) : null;
      if (!link) return answerCallback(env, query.id, 'PC로 보낼 주소가 없어요.');
      const reply = await enqueueOpen(env, link);
      await answerCallback(env, query.id, reply);
      await sendTelegram(env, `${reply}\n${link.title}`);
    })().catch((e) => console.warn('PC로 보내기 실패:', e.message)),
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

const BOX_ROUTES = {
  'GET /box': (env, body, url) => listBox(env, url.searchParams.get('box')),
  'POST /box/saved': (env, body) => markSaved(env, body),
  'POST /box/hide': (env, body) => hideItems(env, body),
  'POST /outbox': (env, body) => recordOutbox(env, body),
};

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (request.method === 'POST' && pathname === '/telegram') return telegram(request, env, ctx);
    // 확장프로그램의 실시간 연결. 브라우저 WebSocket은 헤더를 못 붙이므로 토큰이 없으면 첫 메시지로 확인한다(live.js).
    if (request.method === 'GET' && pathname === '/live') return openLive(request, env, sameSecret(bearer(request), String(env.API_TOKEN ?? '').trim()));
    if (!sameSecret(bearer(request), String(env.API_TOKEN ?? '').trim())) return unauthorized(request);
    if (request.method === 'GET' && pathname === '/health') return json({ ok: true });
    if (pathname === '/sync' && ['GET', 'POST'].includes(request.method)) {
      try {
        return json(await sync(request, env));
      } catch (e) {
        console.warn('동기화 실패:', e.message);
        return json({ error: e.message }, e.status ?? 500);
      }
    }
    // INBOX 면: 받은 것·보낸 것 목록, 이 PC에 저장 표시, 목록에서 지우기, 보낸 것 기록
    const box = BOX_ROUTES[`${request.method} ${pathname}`];
    if (box) {
      try {
        const body = request.method === 'POST' ? await request.json().catch(() => null) : null;
        return json(await box(env, body, new URL(request.url)));
      } catch (e) {
        console.warn('INBOX 실패:', e.message);
        return json({ error: e.message }, e.status ?? 500);
      }
    }
    return json({ error: 'not found' }, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(notifyDue(env, new Date(event.scheduledTime)));
    ctx.waitUntil(expireQueue(env, event.scheduledTime).catch((e) => console.warn('대기열 정리:', e.message))); // F46 7일 지난 작업
    // INBOX 면: 한 시간에 한 번 30일 지난 받은 것·보낸 것을 지운다
    if (new Date(event.scheduledTime).getUTCMinutes() === 0) ctx.waitUntil(expireBox(env, event.scheduledTime).catch((e) => console.warn('INBOX 정리:', e.message)));
  },
};
