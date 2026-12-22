import { html, render, useEffect, useLayoutEffect, useRef, useState, connect, plural, names, byScore, place, Avatar, Logo, useCountdown } from '/ui.js';

let send = () => {};

function Lobby({ s }) {
  const { opts } = s;
  const Toggle = ({ k, title, text }) => html`
    <button class="rule" role="switch" aria-checked=${opts[k]} onClick=${() => send({ t: 'opts', [k]: !opts[k] })}>
      <span><b>${title}</b><small>${text}</small></span><i class="switch"></i>
    </button>`;
  const status = s.loading ? `Baixando ${plural(s.loading, 'vídeo', 'vídeos')}…`
    : s.players.length < 2 ? 'Faltam jogadores: mínimo 2, melhor com 4 ou mais.'
    : !s.ready ? 'Agora mandem os vídeos pelo celular.'
    : `${plural(s.ready, 'vídeo pronto', 'vídeos prontos')}.`;
  return html`<main class="lobby">
    <section class="card invite">
      <img class="qr" src="/qr.svg?${s.url}" alt="QR code para entrar na sala" />
      <div>
        <h1>De quem é esse like?</h1>
        <p>Aponte a câmera do celular ou abra</p>
        <p class="url">${s.url.replace('http://', '')}</p>
        <p class="hint">O celular precisa estar no mesmo Wi-Fi.</p>
      </div>
    </section>
    <section class="card rules">
      <h2>Pontuação</h2>
      <div class="rule"><span><b>Acerto</b><small>+1 para quem descobre o dono</small></span></div>
      <${Toggle} k="speed" title="Rapidez" text="+2 para o primeiro a acertar, +1 para o segundo" />
      <${Toggle} k="bluff" title="Blefe" text="+1 para o dono por pessoa enganada" />
      <div class="rule"><span><b>Vídeos por pessoa</b></span>
        <div class="seg" role="group" aria-label="Vídeos por pessoa">${[3, 5, 10].map(n => html`
          <button aria-pressed=${opts.max === n} onClick=${() => send({ t: 'opts', max: n })}>${n}</button>`)}</div>
      </div>
    </section>
    <section class="people ${s.players.length > 6 ? 'many' : ''}">
      ${s.players.map(p => html`<article key=${p.id} class="card person ${p.online ? '' : 'off'}" style="--c:${p.color}">
        <${Avatar} p=${p} /><h3>${p.name}</h3>
        <p>${p.videos ? plural(p.videos, 'vídeo', 'vídeos') : 'sem vídeos'}</p>
        <button class="x" aria-label="Remover ${p.name}" onClick=${() => send({ t: 'kick', id: p.id })}>×</button>
      </article>`)}
      ${!s.players.length && html`<p class="empty">Quem entrar aparece aqui.</p>`}
    </section>
    <footer><p>${status}</p><button class="primary" disabled=${!s.canStart} onClick=${() => send({ t: 'start' })}>Começar</button></footer>
  </main>`;
}

function Video({ s }) {
  const { video: v, phase } = s;
  const el = useRef();
  const [blocked, setBlocked] = useState(false);
  const [part, setPart] = useState(0);
  const [ratio, setRatio] = useState(9 / 16);
  const play = () => el.current?.play().then(() => setBlocked(false), e => { if (e.name === 'NotAllowedError') setBlocked(true); });
  useEffect(() => { if (!v.embed && !s.ended) play(); }, []);
  useEffect(() => { // "Encerrar vídeo" também para a imagem e o som
    if (!s.ended) return;
    if (!v.embed) el.current.pause();
    else if (v.source === 'tiktok') el.current.contentWindow?.postMessage({ 'x-tiktok-player': true, type: 'pause' }, 'https://www.tiktok.com');
  }, [s.ended]);
  // Resultado na tela: abaixa o som para a sala conversar.
  useEffect(() => { if (!v.embed) el.current.volume = phase === 'reveal' ? 0.35 : 1; }, [phase]);
  useEffect(() => {
    if (!v.embed || v.source !== 'tiktok') return;
    const on = e => {
      if (e.origin !== 'https://www.tiktok.com' || e.source !== el.current?.contentWindow) return;
      if (e.data?.type === 'onPlayerReady') for (const type of ['unMute', 'play']) e.source.postMessage({ 'x-tiktok-player': true, type }, e.origin);
      if (e.data?.type === 'onStateChange' && e.data.value === 0) send({ t: 'ended', id: v.id });
    };
    addEventListener('message', on);
    return () => removeEventListener('message', on);
  }, []);
  if (v.embed) return html`<div class="stage embed"><iframe ref=${el} src=${v.embed} title="Vídeo" allow="autoplay; encrypted-media; fullscreen"></iframe></div>`;
  return html`<div class="stage" style="--r:${ratio}">
    <video ref=${el} src="/video/${v.id}" playsinline preload="auto"
      onClick=${() => el.current.paused ? play() : el.current.pause()}
      onTimeUpdate=${e => setPart(e.target.currentTime / e.target.duration || 0)}
      onLoadedMetadata=${e => setRatio(Math.max(0.5, e.target.videoWidth / e.target.videoHeight || 9 / 16))}
      onEnded=${() => send({ t: 'ended', id: v.id })} onError=${() => send({ t: 'broken', id: v.id })}></video>
    <i class="progress" style="transform:scaleX(${part})"></i>
    ${blocked && html`<button class="unblock" onClick=${play}>Tocar vídeo</button>`}
  </div>`;
}

/** Cards deslizam até a nova posição quando o placar muda. */
function useSlide(order) {
  const box = useRef();
  const old = useRef(new Map());
  useLayoutEffect(() => {
    const next = new Map();
    for (const el of box.current.children) {
      const x = el.offsetLeft, was = old.current.get(el.dataset.id);
      next.set(el.dataset.id, x);
      if (was != null && was !== x && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        el.animate([{ transform: `translateX(${was - x}px)` }, { transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    }
    old.current = next;
  }, [order]);
  return box;
}

function Board({ s }) {
  const r = s.phase === 'reveal' ? s.result : null;
  // Durante o resultado ninguém troca de lugar; a ordem nova vem com o próximo vídeo.
  const before = p => p.score - (r?.gains[p.id]?.total ?? 0);
  const list = [...s.players].sort((a, b) => before(b) - before(a));
  const box = useSlide(list.map(p => p.id).join());
  return html`<section class="board" ref=${box} style="--n:${list.length}">
    ${list.map(p => {
      const gain = r?.gains[p.id]?.total;
      const owner = r?.owners.includes(p.id);
      const voters = r ? r.votes.filter(v => v.to === p.id).map(v => s.players.find(o => o.id === v.from)) : [];
      const first = p.score > 0 && place(s.players, p) === 1;
      return html`<article key=${p.id} data-id=${p.id} style="--c:${p.color}"
        class="card player ${owner ? 'owner' : r ? 'dim' : ''} ${p.online ? '' : 'off'}">
        <div class="voters">${voters.map((o, i) => html`<span key=${o.id} style="animation-delay:${i * 90}ms"><${Avatar} p=${o} size="xs" /></span>`)}</div>
        <${Avatar} p=${p} />
        <h3>${p.name}</h3>
        <p class="score">${p.score}</p>
        <p class="tag">${gain > 0 ? html`<b>+${gain}</b>` : !r && p.voted ? 'votou' : first ? 'na frente' : ''}</p>
      </article>`;
    })}
  </section>`;
}

function Round({ s }) {
  const left = useCountdown(s);
  const { video: v, phase, ended, result: r } = s;
  const reveal = phase === 'reveal';
  const votes = s.players.filter(p => p.voted).length;
  // O botão clicado continua com foco; sem isto, Enter repetiria "Pular" no vídeo seguinte.
  useEffect(() => document.activeElement?.blur(), [v.id]);
  const advance = () => send({ t: 'advance', id: v.id, phase, ended });
  useEffect(() => {
    const key = e => {
      if (e.repeat || e.target.closest?.('button') || !['Enter', ' ', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault(); advance();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [v.id, phase, ended]);
  const owners = r ? r.owners.map(id => s.players.find(p => p.id === id)) : [];
  const right = r ? r.votes.filter(x => r.owners.includes(x.to)).length : 0;
  return html`<main class="round">
    <aside class="left">
      <p class="count">Vídeo ${s.round} de ${s.total}</p>
      ${reveal
        ? html`<h1 class="pop">É de<br />${owners.map((o, i) => html`${i > 0 && ' e '}<span style="color:${o.color}">${o.name}</span>`)}</h1>
            <p class="sub">${!r.votes.length ? 'Ninguém votou.' : right ? `${plural(right, 'pessoa acertou', 'pessoas acertaram')}.` : 'Enganou todo mundo!'}</p>`
        : html`<h1>De quem é esse like?</h1><p class="sub">Vote pelo celular.</p>`}
    </aside>
    <${Video} key=${v.id + !!v.embed} s=${s} />
    <aside class="right">
      ${!reveal && html`<p class="big">${left ?? `${votes}/${s.players.length}`}</p>
        <p class="sub">${left == null ? 'votaram' : left === 1 ? 'segundo para votar' : 'segundos para votar'}</p>`}
      <button class="primary" onClick=${advance}>${reveal ? (s.round === s.total ? 'Ver placar final' : 'Próximo vídeo') : ended ? 'Revelar agora' : 'Encerrar vídeo'}</button>
      ${reveal ? left != null && html`<p class="sub">Segue sozinho em ${left}s</p>`
        : html`<button class="quiet" onClick=${() => send({ t: 'skip', id: v.id })}>Pular sem pontuar</button>`}
      ${v.embed && v.source === 'instagram' && !ended && !reveal && html`<p class="hint">Este abriu no player do Instagram: dê play e clique em Encerrar vídeo quando acabar.</p>`}
    </aside>
    <${Board} s=${s} />
  </main>`;
}

function Final({ s }) {
  const list = byScore(s.players);
  const winners = list.filter(p => p.score > 0 && place(list, p) === 1);
  const best = k => { const top = Math.max(...list.map(p => p[k])); const who = list.filter(p => p[k] === top); return top > 0 && who.length <= 3 ? { top, who: names(who.map(p => p.name)) } : null; };
  const hits = best('hits'), fooled = best('fooled');
  return html`<main class="final">
    <header>
      <div class="winners">${winners.map(p => html`<${Avatar} key=${p.id} p=${p} size="xl" />`)}</div>
      <h1>${!winners.length ? 'Ninguém pontuou' : winners.length > 1 ? `Empate: ${names(winners.map(p => p.name))}` : `${winners[0].name} venceu!`}</h1>
      <p class="sub">${hits && html`Mais acertos: <b>${hits.who}</b> (${hits.top})`}${hits && fooled && ' · '}${fooled && html`Melhor blefe: <b>${fooled.who}</b> (${plural(fooled.top, 'enganado', 'enganados')})`}</p>
    </header>
    <ol class="ranking ${list.length > 5 ? 'two' : ''}">${list.map(p => html`<li key=${p.id} class="card" style="--c:${p.color}">
      <span class="pos">${place(list, p)}º</span><${Avatar} p=${p} size="sm" /><h3>${p.name}</h3>
      <small>${plural(p.hits, 'acerto', 'acertos')}</small><p class="score">${p.score}</p></li>`)}</ol>
    <button class="primary" onClick=${() => send({ t: 'reset' })}>Jogar de novo</button>
  </main>`;
}

function App() {
  const [s, setS] = useState(null);
  const [online, setOnline] = useState(true);
  useEffect(() => { send = connect(() => ({ t: 'host' }), m => m.t === 'state' && setS(m.state), setOnline); }, []);
  if (!s) return null;
  return html`<div class="tv">
    <div class="top"><${Logo} />${s.phase !== 'lobby' && html`<span class="join">Entre em <b>${s.url.replace('http://', '')}</b></span>`}</div>
    ${s.phase === 'lobby' ? html`<${Lobby} s=${s} />` : s.phase === 'final' ? html`<${Final} s=${s} />` : html`<${Round} s=${s} />`}
    ${!online && html`<p class="toast" role="alert">O servidor do jogo parou. Tentando reconectar…</p>`}
  </div>`;
}
render(html`<${App} />`, document.getElementById('app'));
