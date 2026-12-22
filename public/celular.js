import { html, render, useEffect, useRef, useState, connect, plural, names, byScore, place, Avatar, Logo, useCountdown } from '/ui.js';

let send = () => {};
const store = { // modo privado pode bloquear o localStorage
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* segue sem salvar */ } },
};

/** Corta no centro e reduz para 320px antes de enviar. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
    c.width = c.height = 320;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 320, 320);
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 320, 320);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

function Join({ setError }) {
  const [name, setName] = useState(store.get('name') ?? '');
  const [photo, setPhoto] = useState(store.get('photo') || null);
  const pick = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try { setPhoto(await shrink(file)); } catch { setError('Não consegui abrir essa foto. Tente outra.'); }
  };
  const go = e => {
    e.preventDefault();
    store.set('name', name.trim()); store.set('photo', photo ?? '');
    send({ t: 'join', name, photo });
  };
  return html`<main class="join-screen"><${Logo} />
    <form class="card" onSubmit=${go}>
      <label class="photo ${photo ? 'has' : ''}">
        ${photo ? html`<img src=${photo} alt="Sua foto" />` : html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.500"/></svg>`}
        <span>${photo ? 'Trocar foto' : 'Colocar foto'}</span>
        <input type="file" accept="image/*" onChange=${pick} />
      </label>
      <label class="field"><span>Seu nome</span>
        <input value=${name} onInput=${e => setName(e.target.value)} maxlength="14" autocomplete="given-name" enterkeyhint="go" /></label>
      <button class="primary" disabled=${!name.trim()}>Entrar</button>
    </form>
  </main>`;
}

const LABEL = { loading: 'Baixando…', ready: 'Pronto', embed: 'Pronto (player oficial)' };

function Lobby({ s, me, busy, setBusy }) {
  const [text, setText] = useState('');
  const count = s.videos.filter(v => v.status !== 'error').length;
  const full = count >= s.opts.max;
  const add = t => { if (!t.trim() || full) return; setBusy(true); send({ t: 'links', text: t }); setText(''); };
  const paste = e => { // colou um link: já envia
    const t = e.clipboardData?.getData('text') ?? '';
    if (/(tiktok|instagram)\.com\//i.test(t)) { e.preventDefault(); add(t); }
  };
  return html`<main>
    <header class="me" style="--c:${me.color}"><${Avatar} p=${me} /><div><h1>${me.name}</h1><p>Você está na sala</p></div></header>
    <section class="card add">
      <div class="row"><h2>Seus vídeos curtidos</h2><b>${count}/${s.opts.max}</b></div>
      ${full ? html`<p class="hint">Tudo certo! Agora é só esperar o jogo começar na TV.</p>` : html`
        <form class="field" onSubmit=${e => { e.preventDefault(); add(text); }}>
          <label for="link">Link do TikTok ou Instagram</label>
          <div class="row"><input id="link" value=${text} onInput=${e => setText(e.target.value)} onPaste=${paste} inputmode="url" autocomplete="off" autocapitalize="off" placeholder="Cole aqui" />
          <button class="primary" disabled=${!text.trim()}>Enviar</button></div>
        </form>
        <p class="hint">${busy ? 'Conferindo o link…' : 'No vídeo, toque em Compartilhar e depois em Copiar link. Pode colar vários de uma vez.'}</p>`}
    </section>
    <ul class="videos">${[...s.videos].reverse().map(v => html`<li key=${v.id} class="card ${v.status}">
      ${v.status === 'ready' ? html`<video src="/video/${v.id}#t=0.5" muted playsinline preload="metadata"></video>` : html`<span class="thumb ${v.status}"></span>`}
      <div><b>${v.source === 'tiktok' ? 'TikTok' : 'Instagram'}</b><p>${v.error ?? LABEL[v.status]}</p></div>
      <button class="x" aria-label="Remover vídeo" onClick=${() => send({ t: 'remove', id: v.id })}>×</button></li>`)}</ul>
  </main>`;
}

function Vote({ s, me }) {
  const left = useCountdown(s);
  return html`<main class="vote">
    <header><p class="count">Vídeo ${s.round} de ${s.total}</p>
      <h1>${s.mine ? 'Esse é seu! Disfarça' : 'De quem é esse like?'}</h1>
      <p class="sub">${s.mine ? 'Vote em alguém para ninguém desconfiar. Não vale ponto.' : left != null ? `Últimos ${left}s para votar` : s.vote ? 'Voto feito. Dá para trocar até revelar.' : 'Toque em quem você acha que curtiu.'}</p></header>
    <div class="grid">${s.players.filter(p => p.id !== me.id).map(p => html`
      <button key=${p.id} class="card choice" style="--c:${p.color}" aria-pressed=${s.vote === p.id}
        onClick=${() => { navigator.vibrate?.(15); send({ t: 'vote', id: p.id, round: s.round }); }}><${Avatar} p=${p} /><b>${p.name}</b></button>`)}</div>
  </main>`;
}

function Reveal({ s, me }) {
  const r = s.result, g = r.gains[me.id];
  const owners = r.owners.map(id => s.players.find(p => p.id === id));
  const mine = r.owners.includes(me.id);
  const title = mine ? (r.fooled ? `Você enganou ${plural(r.fooled, 'pessoa', 'pessoas')}` : 'Ninguém caiu') : g ? 'Acertou!' : r.votes.some(v => v.from === me.id) ? 'Errou' : 'Você não votou';
  return html`<main class="result">
    <div class="owners">${owners.map(p => html`<${Avatar} key=${p.id} p=${p} size="xl" />`)}</div>
    <p class="sub">${mine ? 'O vídeo era seu' : `O vídeo é de ${names(owners.map(p => p.name))}`}</p>
    <h1>${title}</h1>
    ${g?.total > 0 && html`<p class="gain" style="--c:${me.color}">+${g.total}</p>`}
    <p class="sub">${plural(me.score, 'ponto', 'pontos')} no total, ${place(s.players, me)}º lugar</p>
  </main>`;
}

function Final({ s, me }) {
  const list = byScore(s.players);
  return html`<main class="result">
    <${Avatar} p=${me} size="xl" />
    <h1>${me.score > 0 && place(list, me) === 1 ? 'Você venceu!' : `${place(list, me)}º lugar`}</h1>
    <p class="sub">${plural(me.score, 'ponto', 'pontos')}, ${plural(me.hits, 'acerto', 'acertos')}, ${plural(me.fooled, 'pessoa enganada', 'pessoas enganadas')}</p>
    <ol class="ranking">${list.map(p => html`<li key=${p.id} class="card" style="--c:${p.color}"><span class="pos">${place(list, p)}º</span><${Avatar} p=${p} size="sm" /><h3>${p.name}</h3><p class="score">${p.score}</p></li>`)}</ol>
  </main>`;
}

function App() {
  const [s, setS] = useState(null);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef();
  const show = t => { setError(t); clearTimeout(timer.current); timer.current = setTimeout(() => setError(null), 4500); };
  useEffect(() => {
    send = connect(() => ({ t: 'hello', token: store.get('token') }), m => {
      if (m.t === 'state') setS(m.state);
      if (m.t === 'token') store.set('token', m.token);
      if (m.t === 'error') { show(m.text); setBusy(false); }
      if (m.t === 'linksDone') setBusy(false);
    }, setOnline);
  }, []);
  useEffect(() => { scrollTo(0, 0); }, [s?.phase]);
  const count = s?.videos?.length;
  useEffect(() => setBusy(false), [count]);
  if (!s) return null;
  const me = s.players?.find(p => p.id === s.me);
  const Screen = { lobby: Lobby, playing: Vote, reveal: Reveal, final: Final }[s.phase] ?? Join;
  return html`<div class="phone"><${Screen} s=${s} me=${me} busy=${busy} setBusy=${setBusy} setError=${show} />
    ${(error || !online) && html`<p class="toast" role="alert">${online ? error : 'Sem conexão com a sala. Reconectando…'}</p>`}</div>`;
}
render(html`<${App} />`, document.getElementById('app'));
