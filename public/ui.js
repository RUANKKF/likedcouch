// Peças comuns às duas telas.
import { html, render, useEffect, useLayoutEffect, useRef, useState } from '/preact.js';
export { html, render, useEffect, useLayoutEffect, useRef, useState };

export function connect(hello, onMessage, onOnline) {
  let ws, retry;
  const open = () => {
    clearTimeout(retry);
    ws = new WebSocket(`ws://${location.host}`);
    ws.onopen = () => { onOnline(true); ws.send(JSON.stringify(hello())); };
    ws.onmessage = e => onMessage(JSON.parse(e.data));
    ws.onclose = () => { onOnline(false); retry = setTimeout(open, 1000); };
  };
  open();
  // Celular desbloqueado: a conexão pode ter morrido sem o navegador perceber, então troca por uma nova.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
    open();
  });
  return msg => ws.readyState === 1 && ws.send(JSON.stringify(msg));
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const names = list => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} e ${list.at(-1)}`;
export const byScore = list => [...list].sort((a, b) => b.score - a.score || b.hits - a.hits);
/** Posição com empate: quem tem a mesma pontuação divide o lugar. */
export const place = (list, p) => 1 + list.filter(o => o.score > p.score).length;

export const Avatar = ({ p, size = '' }) => html`
  <span class="avatar ${size}" style="--c:${p.color}">
    ${p.photo ? html`<img src=${p.photo} alt="" />` : html`<b>${[...p.name][0].toUpperCase()}</b>`}
  </span>`;

/** Segundos restantes, a partir do que o servidor mandou. */
export function useCountdown(state) {
  const [now, setNow] = useState(0);
  const end = useRef(null);
  useLayoutEffect(() => {
    end.current = state.remaining == null ? null : performance.now() + state.remaining;
    setNow(performance.now());
    if (state.remaining == null) return;
    const t = setInterval(() => setNow(performance.now()), 200);
    return () => clearInterval(t);
  }, [state]);
  return state.remaining == null || end.current == null ? null : Math.max(0, Math.ceil((end.current - now) / 1000));
}

export const Logo = () => html`<span class="logo">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21S2 14.600 2 8.200C2 5 4.500 3 7.200 3c2 0 3.800 1 4.800 2.700C13 4 14.800 3 16.800 3 19.500 3 22 5 22 8.200 22 14.600 12 21 12 21z"/></svg>LikedCouch</span>`;
