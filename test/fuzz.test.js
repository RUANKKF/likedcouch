// Milhares de ações aleatórias, checando o que nunca pode ser falso.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, GameError } from '../game.js';

test('fuzz do jogo', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let seed = 7;
  const rnd = n => { // mulberry32: repetível e sem o vício dos bits baixos
    let x = Math.imul((seed = (seed + 0x6D2B79F5) | 0) ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
  const seen = {};
  for (let run = 0; run < 400; run++) {
    const dropped = [];
    const g = new Game({ onDrop: v => dropped.push(v.id) });
    const ps = () => [...g.players.values()];
    const any = l => l[rnd(l.length)];
    for (let step = 0; step < 150; step++) {
      const p = any(ps()), q = any(ps());
      try {
        [
          () => g.connect(g.join({ name: `N${rnd(16)}` })),
          () => p && g.connect(p),
          () => p?.sockets > 0 && g.disconnect(p),
          () => rnd(6) === 0 && p && g.kick(p.id),
          () => p && g.addVideo(p.id, { key: `k${rnd(12)}`, embed: rnd(2) ? 'e' : null }),
          () => { const v = any(g.videos); if (v?.status === 'loading') v.status = any(['ready', 'embed', 'error', 'ready']); },
          () => p && any(g.videos) && g.removeVideo(p.id, any(g.videos).id),
          () => g.setOpts(any([{ speed: false }, { bluff: false }, { max: 3 }, { max: 10 }, { max: 'x' }, { speed: 'x' }])),
          () => g.start(), () => g.advance(), () => rnd(4) === 0 && g.skip(), () => g.videoEnded(),
          () => p && g.vote(p.id, q.id), () => p && g.vote(p.id, q.id), () => p && g.vote(p.id, q.id),
          () => g.broken(g.video?.id), () => rnd(3) === 0 && g.reset(),
          () => t.mock.timers.tick(rnd(15_000)),
        ][rnd(18)]();
      } catch (e) { if (!(e instanceof GameError)) throw e; }
      seen[g.phase] = (seen[g.phase] ?? 0) + 1;
      const all = ps();
      assert.equal(new Set(all.map(x => x.color)).size, all.length);
      for (const v of g.videos) { assert.ok(v.owners.length); for (const o of v.owners) assert.ok(g.players.has(o)); }
      if (g.phase === 'playing' || g.phase === 'reveal') { assert.ok(g.video); assert.ok(g.round >= 1 && g.round <= g.total); }
      if (g.phase === 'playing') assert.equal(g.ended, g.deadline !== null); // nunca trava sem relógio
      if (g.phase === 'reveal' && g.ended) assert.ok(g.deadline !== null);
      if (g.phase === 'reveal') for (const o of g.video.owners) assert.equal(g.result.gains[o].hit, 0);
      for (const [a, b] of g.votes) assert.notEqual(a, b);
      // A TV e os outros celulares não podem saber o dono antes da hora.
      if (g.phase === 'playing') {
        assert.doesNotMatch(JSON.stringify(g.hostView()), /"owners"|"mine"|"token"/);
        for (const x of all) assert.equal(g.playerView(x).mine, g.video.owners.includes(x.id));
      }
      for (const x of all) JSON.stringify(g.playerView(x));
    }
  }
  t.diagnostic(JSON.stringify(seen));
  for (const f of ['lobby', 'playing', 'reveal', 'final']) assert.ok(seen[f] > 500, `fase pouco testada: ${f}`);
});
