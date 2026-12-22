// Regras do jogo. Não conhece HTTP nem WebSocket: recebe ações, avisa por onChange().
import { randomBytes, randomInt } from 'node:crypto';

export const COLORS = ['#E5484D', '#0A84E8', '#2B9A66', '#D98600', '#8E4EC6', '#E93D82',
  '#0797B9', '#F0620C', '#5B5BD6', '#6B9400', '#9A5B34', '#12A594'];
export const EXTRA_MS = 10_000;   // tempo para votar depois que o vídeo acaba
export const NEXT_MS = 8_000;     // tempo mínimo na tela de resultado
const AFTER_END_MS = 3_000;       // folga se o vídeo acaba já no resultado
const AWAY_MS = 45_000;           // celular bloqueado conta como presente por esse tempo
const SPEED_BONUS = [2, 1];       // 1º e 2º a acertar

const id = () => randomBytes(9).toString('base64url');
export class GameError extends Error {}

export class Game {
  phase = 'lobby'; // lobby | playing | reveal | final
  players = new Map();
  videos = [];
  opts = { speed: true, bluff: true, max: 5 };
  queue = [];
  round = 0;
  total = 0;
  video = null;
  votes = new Map();
  ended = false;
  deadline = null;
  result = null;
  #timer = null;

  constructor({ onChange = () => {}, onDrop = () => {} } = {}) {
    this.onChange = onChange;
    this.onDrop = onDrop; // vídeo saiu do jogo, pode apagar o arquivo
  }

  // --- jogadores ---
  join({ name, photo }) {
    name = String(name ?? '').replace(/\s+/g, ' ').trim();
    name = [...name].slice(0, 14).join(''); // por caractere, para não partir emoji
    if (!name) throw new GameError('Escreva seu nome.');
    const all = [...this.players.values()];
    if (all.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new GameError('Já tem alguém com esse nome na sala.');
    const color = COLORS.find(c => !all.some(p => p.color === c));
    if (!color) throw new GameError(`A sala está cheia (${COLORS.length} pessoas).`);
    const p = { id: id(), token: id() + id(), name, color, photo: photo ?? null, score: 0, hits: 0, fooled: 0, sockets: 0, seen: Date.now() };
    this.players.set(p.id, p);
    this.onChange();
    return p;
  }

  byToken(token) {
    return token ? [...this.players.values()].find(p => p.token === token) : undefined;
  }

  connect(p) { p.sockets++; p.seen = Date.now(); this.onChange(); }
  disconnect(p) { p.sockets--; p.seen = Date.now(); this.onChange(); }

  kick(pid) {
    if (this.phase !== 'lobby' || !this.players.delete(pid)) return;
    for (const v of [...this.videos]) this.#disown(v, pid);
    this.onChange();
  }

  // --- vídeos ---
  videosOf(pid) { return this.videos.filter(v => v.owners.includes(pid)); }

  /** Devolve o vídeo e se ele é novo (precisa baixar). Link repetido ganha mais um dono. */
  addVideo(pid, { key, url, source, embed }) {
    if (this.phase !== 'lobby') throw new GameError('O jogo já começou.');
    if (!this.players.has(pid)) throw new GameError('Entre na sala primeiro.');
    const mine = this.videosOf(pid);
    const same = this.videos.find(v => v.key === key && v.status !== 'error');
    if (same?.owners.includes(pid)) throw new GameError('Você já mandou esse vídeo.');
    if (mine.filter(v => v.status !== 'error').length >= this.opts.max) throw new GameError(`O limite é ${this.opts.max} vídeos por pessoa.`);
    if (same) { same.owners.push(pid); this.onChange(); return { video: same, fresh: false }; }
    for (const v of mine) if (v.key === key) this.#disown(v, pid); // nova tentativa de um link que falhou
    const video = { id: id(), key, url, source, embed, owners: [pid], status: 'loading', file: null, error: null };
    this.videos.push(video);
    this.onChange();
    return { video, fresh: true };
  }

  removeVideo(pid, vid) {
    const v = this.videos.find(v => v.id === vid);
    if (this.phase !== 'lobby' || !v?.owners.includes(pid)) return;
    this.#disown(v, pid);
    this.onChange();
  }

  #disown(v, pid) {
    v.owners = v.owners.filter(o => o !== pid);
    if (v.owners.length) return;
    this.videos = this.videos.filter(x => x !== v);
    this.onDrop(v);
  }

  // --- partida ---
  setOpts(o) {
    if (this.phase !== 'lobby') return;
    for (const k of ['speed', 'bluff']) if (typeof o[k] === 'boolean') this.opts[k] = o[k];
    if ([3, 5, 10].includes(o.max)) this.opts.max = o.max;
    this.onChange();
  }

  get playable() { return this.videos.filter(v => v.status === 'ready' || v.status === 'embed'); }
  get canStart() {
    return this.phase === 'lobby' && this.players.size >= 2 && this.playable.length > 0 && !this.videos.some(v => v.status === 'loading');
  }

  start() {
    if (!this.canStart) return;
    this.queue = this.playable;
    for (let i = this.queue.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [this.queue[i], this.queue[j]] = [this.queue[j], this.queue[i]];
    }
    this.total = this.queue.length;
    this.round = 0;
    this.next();
  }

  next() {
    this.#clear();
    this.votes = new Map();
    this.result = null;
    this.ended = false;
    this.video = this.queue.shift() ?? null;
    if (this.video) { this.round++; this.phase = 'playing'; } else this.phase = 'final';
    this.onChange();
  }

  vote(pid, target) {
    if (this.phase !== 'playing' || pid === target || !this.players.has(pid) || !this.players.has(target)) return;
    if (this.votes.get(pid) === target) return;
    this.votes.delete(pid); // trocar o voto manda para o fim da fila de rapidez
    this.votes.set(pid, target);
    // O dono também "vota" para não se entregar; por isso esperamos todo mundo.
    const waiting = [...this.players.values()].some(p =>
      !this.votes.has(p.id) && (p.sockets > 0 || Date.now() - p.seen < AWAY_MS));
    if (waiting) this.onChange(); else this.reveal();
  }

  videoEnded() {
    if (this.ended || !this.video) return;
    if (this.phase === 'playing') {
      this.ended = true;
      this.#arm(EXTRA_MS, () => this.reveal());
    } else if (this.phase === 'reveal') {
      this.ended = true;
      this.#arm(Math.max(AFTER_END_MS, this.revealedAt + NEXT_MS - Date.now()), () => this.next());
    } else return;
    this.onChange();
  }

  reveal() {
    if (this.phase !== 'playing') return;
    this.#clear();
    this.phase = 'reveal';
    this.revealedAt = Date.now();
    const owners = this.video.owners;
    const valid = [...this.votes].filter(([from]) => !owners.includes(from));
    const right = valid.filter(([, to]) => owners.includes(to)).map(([from]) => from);
    const fooled = valid.length - right.length;
    const gains = {};
    right.forEach((pid, i) => {
      const p = this.players.get(pid);
      const speed = this.opts.speed ? SPEED_BONUS[i] ?? 0 : 0;
      gains[pid] = { hit: 1, speed, bluff: 0, total: 1 + speed };
      p.hits++;
    });
    for (const pid of owners) {
      const bluff = this.opts.bluff ? fooled : 0;
      gains[pid] = { hit: 0, speed: 0, bluff, total: bluff };
      this.players.get(pid).fooled += fooled;
    }
    for (const [pid, g] of Object.entries(gains)) this.players.get(pid).score += g.total;
    this.result = { owners, votes: valid.map(([from, to]) => ({ from, to })), gains, fooled };
    if (this.ended) this.#arm(NEXT_MS, () => this.next());
    this.onChange();
  }

  /** Botão principal do host. */
  advance() {
    if (this.phase === 'reveal') this.next();
    else if (this.phase === 'playing') this.ended ? this.reveal() : this.videoEnded();
  }

  skip() { if (this.phase === 'playing') this.next(); }

  /** O navegador não conseguiu tocar o arquivo: tenta o player oficial. */
  broken(vid) {
    if (!this.video || this.video.id !== vid || this.video.status !== 'ready') return;
    if (!this.video.embed) return this.phase === 'playing' ? this.next() : undefined;
    this.video.status = 'embed';
    this.onChange();
  }

  reset() {
    if (this.phase !== 'final') return;
    this.#clear();
    this.videos.forEach(v => this.onDrop(v));
    Object.assign(this, { phase: 'lobby', videos: [], queue: [], video: null, result: null, round: 0, total: 0, votes: new Map() });
    for (const p of this.players.values()) Object.assign(p, { score: 0, hits: 0, fooled: 0 });
    this.onChange();
  }

  #arm(ms, fn) {
    this.#clear();
    this.deadline = Date.now() + ms;
    this.#timer = setTimeout(fn, ms);
  }
  #clear() { clearTimeout(this.#timer); this.deadline = null; }

  // --- o que cada tela enxerga ---
  #common() {
    return {
      phase: this.phase, opts: this.opts, round: this.round, total: this.total, ended: this.ended,
      remaining: this.deadline ? Math.max(0, this.deadline - Date.now()) : null, // relativo: relógios dos celulares variam
      result: this.result,
      players: [...this.players.values()].map(p => ({
        id: p.id, name: p.name, color: p.color, photo: p.photo ? `/foto/${p.id}` : null,
        score: p.score, hits: p.hits, fooled: p.fooled, online: p.sockets > 0, voted: this.votes.has(p.id),
        videos: this.videosOf(p.id).filter(v => v.status !== 'error').length,
      })),
    };
  }
  hostView() {
    const v = this.phase === 'playing' || this.phase === 'reveal' ? this.video : null;
    return {
      ...this.#common(), canStart: this.canStart,
      loading: this.videos.filter(v => v.status === 'loading').length, ready: this.playable.length,
      video: v && { id: v.id, source: v.source, embed: v.status === 'embed' ? v.embed : null },
    };
  }
  playerView(p) {
    return {
      ...this.#common(), me: p.id, vote: this.votes.get(p.id) ?? null,
      mine: this.phase === 'playing' && this.video.owners.includes(p.id),
      videos: this.phase === 'lobby'
        ? this.videosOf(p.id).map(({ id, url, source, status, error }) => ({ id, url, source, status, error })) : [],
    };
  }
}
