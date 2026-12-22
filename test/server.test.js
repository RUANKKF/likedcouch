// Servidor de verdade recebendo lixo, abuso e rede ruim.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const PORT = 3197, HOST = `localhost:${PORT}`;
let srv, log = '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const raw = (path, headers = {}) => new Promise((ok, no) => http.request({ host: 'localhost', port: PORT, path, headers }, r => {
  const b = []; r.on('data', d => b.push(d)); r.on('end', () => ok({ code: r.statusCode, headers: r.headers, body: Buffer.concat(b) }));
}).on('error', no).end());

async function client(first) {
  const ws = new WebSocket(`ws://${HOST}`, { origin: `http://${HOST}` });
  const c = { ws, state: null, errors: [], token: null, send: m => ws.send(typeof m === 'string' ? m : JSON.stringify(m)) };
  ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'state') c.state = m.state; if (m.t === 'error') c.errors.push(m.text); if (m.t === 'token') c.token = m.token; });
  await new Promise(r => ws.on('open', r));
  c.send(first);
  c.until = async (f, ms = 4000) => { for (let i = 0; i < ms / 20; i++) { if (f(c)) return; await sleep(20); } assert.fail(`tempo esgotado: ${f} fase=${c.state?.phase}`); };
  return c;
}
const player = async name => { const c = await client({ t: 'hello' }); c.send({ t: 'join', name }); await c.until(x => x.state?.me); return c; };

before(async () => {
  srv = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], { env: { ...process.env, PORT, NO_OPEN: 1, HOST_IP: 'localhost', YTDLP: fileURLToPath(new URL('fixtures/fake-ytdlp.mjs', import.meta.url)) } });
  srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !log.includes('LikedCouch'); i++) await sleep(50);
});
after(() => srv.kill());

test('partida inteira pela rede, com abuso', async () => {
  const tv = await client({ t: 'host' });
  const a = await player('Ana'), b = await player('Beto'), c = await player('<img src=x>');

  // lixo não derruba nem muda nada
  for (const x of ['', 'x', 'null', '[]', '1', '{"t":"__proto__"}', '{"t":"constructor"}', '{"t":"vote"}', '{"t":"vote","id":{}}', '{"t":"links"}', '{"t":"links","text":{"a":1}}', '{"t":"start"}', '{"t":"kick","id":"x"}', '{"t":"advance"}', '{"t":"join","name":"X"}', '{"t":"remove"}']) a.send(x);
  await sleep(100);
  assert.equal(tv.state.phase, 'lobby');
  assert.equal(tv.state.players.length, 3);

  // nome repetido, foto falsa, emoji cortado no limite
  const d = await client({ t: 'hello' });
  d.send({ t: 'join', name: ' ANA ' }); await d.until(x => x.errors.length === 1);
  d.send({ t: 'join', name: 'Dudu', photo: 'data:image/jpeg;base64,PHN2Zz4=' }); await d.until(x => x.errors.length === 2);
  d.send({ t: 'join', name: 'aaaaaaaaaaaaa😀😀' }); await d.until(x => x.state.me);
  assert.ok(tv.state.players.at(-1).name.isWellFormed(), 'emoji partido ao meio no nome');
  tv.send({ t: 'kick', id: d.state.me }); await d.until(x => x.state.phase === 'join');

  // remover durante o download não ressuscita o vídeo
  b.send({ t: 'links', text: 'https://www.tiktok.com/@b/video/888' });
  await b.until(x => x.state.videos.length);
  b.send({ t: 'remove', id: b.state.videos[0].id });

  a.send({ t: 'links', text: 'https://www.tiktok.com/@a/video/1 https://www.tiktok.com/@a/video/3 https://www.tiktok.com/@a/video/404' });
  b.send({ t: 'links', text: 'https://www.tiktok.com/@a/video/1' });
  await a.until(x => x.state.videos.filter(v => v.status === 'ready').length === 2 && x.state.videos.some(v => v.status === 'error'));
  await sleep(1600);
  assert.equal(tv.state.ready, 2);

  // arquivo com Range (Safari depende disso)
  const v = `/video/${a.state.videos.find(v => v.status === 'ready').id}`;
  const full = await raw(v), part = await raw(v, { range: 'bytes=10-19' }), tail = await raw(v, { range: 'bytes=-5' });
  assert.deepEqual([part.code, part.body.equals(full.body.subarray(10, 20)), part.headers['content-range']], [206, true, `bytes 10-19/${full.body.length}`]);
  assert.ok(tail.body.equals(full.body.subarray(-5)));
  assert.equal((await raw(v, { range: 'bytes=99999999-' })).code, 416);
  for (const p of ['//', '/%', '/video/../server.js', '/foto/x', '/cookies.txt', '/server.js']) assert.notEqual((await raw(p)).code, 200, p);

  tv.send({ t: 'start' }); await tv.until(x => x.state.phase === 'playing');
  const first = tv.state.video.id;

  // clique duplo em Pular não pula dois
  tv.send({ t: 'skip', id: first }); tv.send({ t: 'skip', id: first });
  await tv.until(x => x.state.round === 2);
  await sleep(50);
  assert.equal(tv.state.phase, 'playing');

  // voto atrasado da rodada 1 não pode valer na 2
  const id = n => tv.state.players.find(p => p.name === n).id;
  c.send({ t: 'vote', id: id('Ana'), round: 1 });
  await sleep(80);
  assert.equal(tv.state.players.some(p => p.voted), false, 'voto da rodada anterior contou nesta');

  // celular cai e volta com o mesmo token
  a.ws.terminate();
  const a2 = await client({ t: 'hello', token: a.token });
  await a2.until(x => x.state?.me === id('Ana'));

  a2.send({ t: 'vote', id: id('Beto'), round: 2 }); b.send({ t: 'vote', id: id('Ana'), round: 2 }); c.send({ t: 'vote', id: id('Ana'), round: 2 });
  await tv.until(x => x.state.phase === 'reveal');
  const adv = { t: 'advance', id: tv.state.video.id, phase: 'reveal', ended: false };
  tv.send(adv); tv.send(adv);
  await tv.until(x => x.state.phase === 'final');
  tv.send({ t: 'reset' }); await tv.until(x => x.state.phase === 'lobby');
  assert.equal((await raw(v)).code, 404);
  assert.equal(srv.exitCode, null);
  assert.doesNotMatch(log, /TypeError|ReferenceError|Unhandled/);
  for (const x of [tv, a2, b, c, d]) x.ws.terminate();
});
