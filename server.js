import http from 'node:http';
import dgram from 'node:dgram';
import { createReadStream, rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { Game, GameError } from './game.js';
import { MEDIA, discard, download, extractLinks, resolveLink, ytdlp } from './videos.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = import.meta.dirname;
const FONT = 'node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2';
const STATIC = {
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/ui.js': ['public/ui.js', 'text/javascript; charset=utf-8'],
  '/tv.js': ['public/tv.js', 'text/javascript; charset=utf-8'],
  '/celular.js': ['public/celular.js', 'text/javascript; charset=utf-8'],
  '/preact.js': ['node_modules/htm/preact/standalone.module.js', 'text/javascript; charset=utf-8'],
  '/font.woff2': [FONT, 'font/woff2'],
};

const game = new Game({ onChange: broadcast, onDrop: discard });
const clients = new Set(); // { ws, role: 'host' | 'player' | null, player }

// --- HTTP ---
const isLocal = req => /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress ?? '');
const page = script => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#EEF0F4"><title>LikedCouch</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%23E5484D' d='M12 21S2 14.6 2 8.2C2 5 4.500 3 7.200 3 9.200 3 11 4 12 5.700 13 4 14.800 3 16.800 3 19.500 3 22 5 22 8.200 22 14.600 12 21 12 21z'/%3E%3C/svg%3E">
<link rel="preload" href="/font.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css"></head><body><div id="app"></div><script type="module" src="/${script}.js"></script></body></html>`;

const server = http.createServer(async (req, res) => {
  const send = (code, type, body) => res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(body);
  try {
    const pathname = req.url.split('?')[0];
    // No PC (localhost) abre a TV; quem chega pela rede abre a tela do celular.
    if (pathname === '/') return send(200, 'text/html; charset=utf-8', page(isLocal(req) ? 'tv' : 'celular'));
    if (pathname === '/jogar') return send(200, 'text/html; charset=utf-8', page('celular'));
    if (pathname === '/qr.svg') return send(200, 'image/svg+xml', await QRCode.toString(joinUrl(), { type: 'svg', margin: 0, color: { dark: '#17181C', light: '#0000' } }));
    if (STATIC[pathname]) return send(200, STATIC[pathname][1], await readFile(path.join(ROOT, STATIC[pathname][0])));
    const [, kind, id] = pathname.split('/');
    if (kind === 'foto' && game.players.get(id)?.photo) return send(200, 'image/jpeg', game.players.get(id).photo);
    if (kind === 'video') {
      const v = game.videos.find(v => v.id === id);
      if (v?.file) return await sendVideo(req, res, v.file);
    }
    send(404, 'text/plain; charset=utf-8', 'Não encontrado');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(500, 'text/plain', 'Erro'); else res.destroy();
  }
});

async function sendVideo(req, res, file) {
  const { size } = await stat(file);
  const type = file.endsWith('.webm') ? 'video/webm' : 'video/mp4';
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  let start = 0, end = size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], end); } else start = Math.max(0, size - +m[2]);
    if (start > end) return res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
    res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}` });
  } else res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': size });
  if (req.method === 'HEAD') return res.end();
  const s = createReadStream(file, { start, end });
  s.on('error', () => res.destroy());
  res.on('close', () => s.destroy());
  s.pipe(res);
}

// --- WebSocket ---
const wss = new WebSocketServer({
  server, maxPayload: 400_000,
  verifyClient: ({ req, origin }) => { try { return new URL(origin).host === req.headers.host; } catch { return false; } },
});
const push = (c, msg) => c.ws.readyState === 1 && c.ws.send(JSON.stringify(msg));

function view(c) {
  if (c.role === 'host') return { ...game.hostView(), url: joinUrl() };
  if (c.player && !game.players.has(c.player.id)) c.player = null; // removido pelo host
  return c.player ? game.playerView(c.player) : { phase: 'join' };
}
function broadcast() { for (const c of clients) if (c.role) push(c, { t: 'state', state: view(c) }); }

const hostActions = {
  opts: m => game.setOpts(m), kick: m => game.kick(m.id), start: () => game.start(), reset: () => game.reset(),
  // Ações ligadas a um vídeo só valem se ele ainda é o atual (clique e fim automático podem coincidir).
  advance: m => m.id === game.video?.id && m.phase === game.phase && m.ended === game.ended && game.advance(),
  skip: m => m.id === game.video?.id && game.skip(),
  ended: m => m.id === game.video?.id && game.videoEnded(),
  broken: m => game.broken(m.id),
};

const playerActions = {
  vote: (p, m) => m.round === game.round && game.vote(p.id, m.id), // voto atrasado não vale na rodada seguinte
  remove: (p, m) => game.removeVideo(p.id, m.id),
  async links(p, m, c) {
    const links = extractLinks(String(m.text).slice(0, 5000)).slice(0, 10);
    if (!links.length) throw new GameError('Cole um link do TikTok ou do Instagram.');
    await Promise.all(links.map(async link => {
      try {
        const info = await resolveLink(link).catch(e => { throw new GameError(e.message); });
        const { video, fresh } = game.addVideo(p.id, info);
        if (!fresh) return;
        const done = await download(video);
        Object.assign(video, done);
        if (game.videos.includes(video)) broadcast(); else discard(video);
      } catch (e) { fail(c, e); }
    }));
    push(c, { t: 'linksDone' });
  },
};

function fail(c, e) {
  if (!(e instanceof GameError)) console.error(e);
  push(c, { t: 'error', text: e instanceof GameError ? e.message : 'Algo deu errado. Tente de novo.' });
}

function attach(c, player) {
  if (c.player === player) return;
  if (c.player) game.disconnect(c.player);
  c.player = player;
  c.role = 'player';
  game.connect(player);
}

async function handle(c, m, req) {
  if (m.t === 'host') {
    if (!isLocal(req) || !/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(req.headers.host)) return;
    c.role = 'host';
    return push(c, { t: 'state', state: view(c) });
  }
  if (m.t === 'hello') {
    c.role = 'player';
    const p = game.byToken(m.token);
    return p ? attach(c, p) : push(c, { t: 'state', state: view(c) });
  }
  if (m.t === 'join') {
    if (c.role !== 'player' || c.player) return;
    let photo = null;
    if (m.photo) {
      photo = Buffer.from(String(m.photo).replace(/^data:image\/jpeg;base64,/, ''), 'base64');
      if (photo[0] !== 0xff || photo[1] !== 0xd8) throw new GameError('Não consegui ler essa foto. Tente outra.');
    }
    const p = game.join({ name: m.name, photo });
    push(c, { t: 'token', token: p.token });
    return attach(c, p);
  }
  if (c.role === 'host' && Object.hasOwn(hostActions, m.t)) return hostActions[m.t](m);
  if (c.player && Object.hasOwn(playerActions, m.t)) return playerActions[m.t](c.player, m, c);
}

wss.on('connection', (ws, req) => {
  const c = { ws, role: null, player: null, alive: true };
  clients.add(c);
  ws.on('pong', () => { c.alive = true; });
  ws.on('error', () => {});
  ws.on('message', async data => {
    try {
      let m; try { m = JSON.parse(data); } catch { return; }
      if (m && typeof m === 'object') await handle(c, m, req);
    } catch (e) { fail(c, e); }
  });
  ws.on('close', () => { clients.delete(c); if (c.player) game.disconnect(c.player); });
});
setInterval(() => {
  for (const c of clients) {
    if (!c.alive) { c.ws.terminate(); continue; }
    c.alive = false;
    c.ws.ping();
  }
}, 10_000);

// --- endereço na rede ---
let ip = 'localhost';
const joinUrl = () => `http://${ip}:${PORT}`;
async function findIp() {
  if (process.env.HOST_IP) return process.env.HOST_IP;
  // "Conectar" um socket UDP não envia nada: só pergunta ao sistema por qual placa a rede sai.
  const routed = await new Promise(resolve => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => resolve(null));
    s.connect(53, '8.8.8.8', () => { const a = s.address().address; s.close(); resolve(a); });
  });
  if (routed && routed !== '0.0.0.0') return routed;
  const all = Object.values(networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
  return all.find(a => a.startsWith('192.168.')) ?? all[0] ?? 'localhost';
}

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `A porta ${PORT} já está em uso. O jogo já está aberto em outra janela?` : e);
  process.exit(1);
});
wss.on('error', () => {});
process.on('exit', () => rmSync(MEDIA, { recursive: true, force: true }));
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));

ip = await findIp();
server.listen(PORT, () => {
  const tv = `http://localhost:${PORT}`;
  console.log(`\n  LikedCouch\n\n  TV (neste PC):  ${tv}\n  Celulares:      ${joinUrl()}\n`);
  ytdlp().catch(e => console.warn(`${e.message} Vou usar os players oficiais.`));
  if (!process.env.NO_OPEN) {
    const [cmd, args] = { win32: ['cmd', ['/c', 'start', '', tv]], darwin: ['open', [tv]] }[process.platform] ?? ['xdg-open', [tv]];
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
});
