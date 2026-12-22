import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, EXTRA_MS, NEXT_MS } from '../game.js';
import { extractLinks, identify } from '../videos.js';

function room(n = 4, links = [[0, 'a']]) {
  const g = new Game();
  const p = Array.from({ length: n }, (_, i) => { const x = g.join({ name: `P${i}` }); g.connect(x); return x; });
  for (const [who, key] of links) g.addVideo(p[who].id, { key, url: key, source: 'tiktok', embed: 'x' }).video.status = 'ready';
  return { g, p };
}

test('acerto, rapidez e blefe', () => {
  const { g, p } = room(5);
  g.start();
  g.vote(p[1].id, p[0].id); g.vote(p[2].id, p[0].id); g.vote(p[3].id, p[0].id); g.vote(p[4].id, p[1].id);
  assert.equal(g.phase, 'playing'); // falta o dono: ninguém é revelado cedo
  assert.equal(g.playerView(p[0]).mine, true);
  assert.equal('mine' in g.hostView(), false);
  g.vote(p[0].id, p[1].id);
  assert.equal(g.phase, 'reveal');
  assert.deepEqual(p.map(x => x.score), [1, 3, 2, 1, 0]);
  assert.equal(g.result.votes.length, 4); // voto do dono não aparece
});

test('só acerto quando os bônus estão desligados', () => {
  const { g, p } = room(3);
  g.setOpts({ speed: false, bluff: false });
  g.start();
  g.vote(p[1].id, p[0].id); g.vote(p[2].id, p[1].id); g.vote(p[0].id, p[1].id);
  assert.deepEqual(p.map(x => x.score), [0, 1, 0]);
});

test('trocar o voto perde a vez na rapidez', () => {
  const { g, p } = room(3);
  g.start();
  g.vote(p[1].id, p[2].id); g.vote(p[2].id, p[0].id); g.vote(p[1].id, p[0].id); g.vote(p[0].id, p[1].id);
  assert.deepEqual([p[1].score, p[2].score], [2, 3]);
});

test('mesmo vídeo de duas pessoas: qualquer uma vale', () => {
  const { g, p } = room(4, [[0, 'a'], [1, 'a']]);
  assert.equal(g.videos.length, 1);
  g.start();
  g.vote(p[2].id, p[0].id); g.vote(p[3].id, p[1].id); g.vote(p[0].id, p[1].id); g.vote(p[1].id, p[0].id);
  assert.deepEqual([p[2].hits, p[3].hits, p[0].hits, p[1].hits], [1, 1, 0, 0]);
});

test('fim do vídeo abre 10s, revela, avança e termina', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { g } = room(2, [[0, 'a'], [1, 'b']]);
  g.start();
  for (const round of [1, 2]) {
    assert.equal(g.round, round);
    g.videoEnded(); g.videoEnded();
    t.mock.timers.tick(EXTRA_MS - 1);
    assert.equal(g.phase, 'playing');
    t.mock.timers.tick(1);
    assert.equal(g.phase, 'reveal');
    t.mock.timers.tick(NEXT_MS);
  }
  assert.equal(g.phase, 'final');
  g.reset();
  assert.equal(g.phase, 'lobby');
  assert.equal(g.videos.length, 0);
});

test('celular que acabou de bloquear ainda é esperado; sumido há tempo, não', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { g, p } = room(3);
  g.start();
  g.disconnect(p[2]);
  g.vote(p[0].id, p[1].id); g.vote(p[1].id, p[0].id);
  assert.equal(g.phase, 'playing');
  t.mock.timers.tick(60_000);
  g.vote(p[0].id, p[2].id);
  assert.equal(g.phase, 'reveal');
});

test('limites da sala', () => {
  const { g, p } = room(2, [[0, 'a'], [0, 'b'], [0, 'c']]);
  g.setOpts({ max: 3 });
  assert.throws(() => g.addVideo(p[0].id, { key: 'd' }), /limite/);
  assert.throws(() => g.addVideo(p[0].id, { key: 'a' }), /já mandou/);
  assert.throws(() => g.join({ name: 'p0' }), /esse nome/);
  g.kick(p[0].id);
  assert.equal(g.videos.length, 0);
});

test('links', () => {
  assert.deepEqual(extractLinks('olha isso https://vm.tiktok.com/ZMabc/ kkk www.instagram.com/reel/Cxyz_-1/?igsh=1 https://evil.com/tiktok.com/x'),
    ['https://vm.tiktok.com/ZMabc/', 'https://www.instagram.com/reel/Cxyz_-1/?igsh=1']);
  assert.equal(identify('https://www.tiktok.com/@a.b/video/7123?x=1').key, 'tt:7123');
  assert.equal(identify('https://www.instagram.com/fulano/reel/Cxyz_-1/').key, identify('https://instagram.com/p/Cxyz_-1').key);
  assert.equal(identify('https://tiktok.com.evil.com/@a/video/1'), null);
  assert.equal(identify('https://www.instagram.com/fulano/'), undefined);
});
