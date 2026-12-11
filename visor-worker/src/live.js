// 폰→PC 실시간 신호 허브. 확장프로그램(서비스 워커)이 GET /live로 WebSocket을 열어 두면, 텔레그램으로 inbox·일정·메모가 생길 때
// "sync" 한 마디를 보낸다. 확장프로그램은 받자마자 /sync를 부른다(내용은 보내지 않는다).
// Hibernation WebSocket이라 연결만 있고 메시지가 없을 때는 객체가 잠들어 요금이 들지 않는다. "ping"→"pong"은 깨우지 않고 Cloudflare가 답한다.
// 인증: 브라우저 WebSocket은 Authorization 헤더를 못 붙이므로, 헤더가 없으면 첫 메시지 "auth <API_TOKEN>"으로 확인한다. 확인 전에는 신호를 보내지 않는다.
import { DurableObject } from 'cloudflare:workers';

const NAME = 'live';
const MAX_SOCKETS = 20;
const AUTH_MS = 10000; // 이 안에 인증하지 않은 연결은 닫는다

export class LiveHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/notify') {
      let sent = 0;
      for (const ws of this.ctx.getWebSockets()) {
        if (!ws.deserializeAttachment()?.authed) continue;
        try {
          ws.send('sync');
          sent++;
        } catch {}
      }
      return Response.json({ sent });
    }
    // F46 폰→PC 명령: 인증된 연결(켜져 있는 PC) 수
    if (pathname === '/count') {
      const count = this.ctx.getWebSockets().filter((ws) => ws.deserializeAttachment()?.authed).length;
      return Response.json({ count });
    }
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    // 너무 많으면 오래된 것부터 닫는다(PC 몇 대만 쓴다).
    const open = this.ctx.getWebSockets();
    for (const ws of open.slice(0, Math.max(0, open.length - MAX_SOCKETS + 1))) ws.close(1013, 'too many');
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const authed = request.headers.get('X-Visor-Authed') === '1';
    server.serializeAttachment({ authed, at: Date.now() });
    if (authed) server.send('ok');
    else await this.ctx.storage.setAlarm(Date.now() + AUTH_MS);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    const state = ws.deserializeAttachment() ?? {};
    if (state.authed) return;
    const token = String(this.env.API_TOKEN ?? '').trim();
    const sent = typeof message === 'string' && message.startsWith('auth ') ? message.slice(5).trim() : '';
    if (!token || !sameSecret(sent, token)) return ws.close(4001, 'unauthorized');
    ws.serializeAttachment({ ...state, authed: true });
    ws.send('ok');
  }

  async webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 ? 1000 : code, 'bye');
    } catch {}
  }

  // 인증하지 않고 남아 있는 연결을 닫는다.
  async alarm() {
    for (const ws of this.ctx.getWebSockets()) {
      const { authed, at = 0 } = ws.deserializeAttachment() ?? {};
      if (!authed && Date.now() - at >= AUTH_MS) ws.close(4001, 'unauthorized');
    }
  }
}

// 길이가 달라도 시간이 같게 비교한다.
function sameSecret(a, b) {
  const x = new TextEncoder().encode(a ?? '');
  const y = new TextEncoder().encode(b ?? '');
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0 && x.length > 0;
}

const hub = (env) => env.LIVE_HUB?.get(env.LIVE_HUB.idFromName(NAME));

// GET /live: 연결을 허브로 넘긴다. Authorization 헤더가 맞았으면 바로 인증된 연결로.
export function openLive(request, env, authed) {
  const stub = hub(env);
  if (!stub) return new Response('live hub not bound', { status: 503 });
  const headers = new Headers(request.headers);
  headers.delete('Authorization');
  headers.set('X-Visor-Authed', authed ? '1' : '0');
  return stub.fetch(new Request('https://live/connect', { headers }));
}

// 연결된 PC에 "sync" 신호. 실패해도 1분 동기화가 있으므로 조용히 넘긴다.
export async function signalPcs(env) {
  try {
    await hub(env)?.fetch('https://live/notify', { method: 'POST' });
  } catch (e) {
    console.warn('live 신호 실패:', e.message);
  }
}

// /live로 연결돼 있는 PC 수. 허브가 없거나 실패하면 0(연결 안 됨으로 본다).
export async function livePcs(env) {
  try {
    const res = await hub(env)?.fetch('https://live/count');
    return Number((await res?.json())?.count) || 0;
  } catch (e) {
    console.warn('live 연결 확인 실패:', e.message);
    return 0;
  }
}
