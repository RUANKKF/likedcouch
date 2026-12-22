// Links do TikTok/Instagram: reconhecer, normalizar e baixar com yt-dlp.
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readdir, rename, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = import.meta.dirname;
export const MEDIA = path.join(tmpdir(), `likedcouch-${process.pid}`);
const BIN = path.join(ROOT, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const COOKIES = path.join(ROOT, 'cookies.txt');
const DAY = 86_400_000;

const sourceOf = host => /(^|\.)tiktok\.com$/.test(host) ? 'tiktok' : /(^|\.)instagram\.com$/.test(host) ? 'instagram' : null;

function parse(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const source = sourceOf(u.hostname.toLowerCase());
  if (!source || !/^https?:$/.test(u.protocol) || u.port || u.username) return null;
  u.protocol = 'https:';
  return { u, source };
}

/** Acha links em texto solto (o "compartilhar" costuma colar legenda junto). */
export function extractLinks(text) {
  const found = String(text).match(/(?:https?:\/\/|(?<![\w\/.@-]))(?:[\w-]+\.)*(?:tiktok|instagram)\.com\/[^\s"'<>]+/gi) ?? [];
  return [...new Set(found.map(s => parse(/^https?:/i.test(s) ? s : `https://${s}`)?.u.href).filter(Boolean))];
}

export function identify(url) {
  const p = parse(url);
  if (!p) return null;
  const { u, source } = p;
  if (source === 'tiktok') {
    const id = u.pathname.match(/\/(?:video|v|embed\/v2|player\/v1)\/(\d+)/)?.[1];
    return id && {
      source, key: `tt:${id}`, url: `https://www.tiktok.com${u.pathname.includes('/@') ? u.pathname : `/@_/video/${id}`}`,
      embed: `https://www.tiktok.com/player/v1/${id}?autoplay=1&description=0&music_info=0&rel=0`,
    };
  }
  const id = u.pathname.match(/^\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]{5,})/)?.[1];
  return id && { source, key: `ig:${id}`, url: `https://www.instagram.com/reel/${id}/`, embed: `https://www.instagram.com/reel/${id}/embed/` };
}

/** Links curtos (vm.tiktok.com, instagram.com/share) viram o link final, sem sair dos dois domínios. */
export async function resolveLink(url) {
  let at = url;
  for (let i = 0; i < 6; i++) {
    const known = identify(at);
    if (known) return known;
    if (/tiktok\.com\/.*\/photo\//.test(at)) throw new Error('Post de fotos não funciona, só vídeo.');
    const res = await fetch(at, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0' } }).catch(() => null);
    await res?.body?.cancel();
    const to = res?.headers.get('location');
    const next = to && parse(new URL(to, at).href);
    if (!next) break;
    at = next.u.href;
  }
  // Não deu para resolver: links curtos o yt-dlp ainda pode entender; o resto é perfil, hashtag etc.
  const { u, source } = parse(url);
  if (/^(vm|vt)\./.test(u.hostname) || /^\/(t|share)\//.test(u.pathname)) {
    return { source, key: u.origin + u.pathname, url: u.origin + u.pathname, embed: null };
  }
  throw new Error('Esse link não é de um vídeo.');
}

// --- yt-dlp ---
let tool;
export const ytdlp = () => tool ??= prepare().catch(e => { tool = null; throw e; });

async function prepare() {
  await mkdir(MEDIA, { recursive: true });
  if (process.env.YTDLP) return process.env.YTDLP;
  // As redes mudam toda hora, então yt-dlp velho para de funcionar: renova a cada 3 dias.
  if (existsSync(BIN) && Date.now() - statSync(BIN).mtimeMs < 3 * DAY) return BIN;
  const arm = process.arch === 'arm64';
  const asset = { win32: 'yt-dlp.exe', darwin: 'yt-dlp_macos' }[process.platform] ?? (arm ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux');
  try {
    console.log('Baixando o yt-dlp mais recente...');
    const res = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`, { signal: AbortSignal.timeout(180_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await mkdir(path.dirname(BIN), { recursive: true });
    await writeFile(`${BIN}.new`, Buffer.from(await res.arrayBuffer()));
    await chmod(`${BIN}.new`, 0o755);
    await rename(`${BIN}.new`, BIN);
    console.log('yt-dlp pronto.');
  } catch (e) {
    if (!existsSync(BIN)) throw new Error(`Não consegui baixar o yt-dlp (${e.message}).`);
    console.warn(`Sem atualizar o yt-dlp (${e.message}); usando o que já existe.`);
  }
  return BIN;
}

let running = 0;
const waiting = [];
async function slot(fn) {
  if (running >= 3) await new Promise(r => waiting.push(r)); else running++;
  try { return await fn(); } finally { const n = waiting.shift(); if (n) n(); else running--; }
}

/** Baixa e devolve { status, file, error }. Nunca lança. */
export const download = video => slot(async () => {
  try {
    const bin = await ytdlp();
    const args = ['--ignore-config', '--no-warnings', '--no-progress', '--playlist-items', '1', '--no-mtime', '--no-part',
      '--socket-timeout', '20', '--retries', '2', '--max-filesize', '200M', '--match-filter', 'duration<=?600',
      '-f', 'b/bv*+ba', '--merge-output-format', 'mp4', '-S', 'vcodec:h264,res:1080,ext:mp4', '-o', path.join(MEDIA, `${video.id}.%(ext)s`)];
    if (process.env.COOKIES_BROWSER) args.push('--cookies-from-browser', process.env.COOKIES_BROWSER);
    else if (existsSync(COOKIES)) args.push('--cookies', COOKIES);
    const { code, err } = await run(bin, [...args, '--', video.url]);
    const file = (await readdir(MEDIA)).find(f => f.startsWith(`${video.id}.`));
    if (code === 0 && file && /\.(mp4|webm|mov|m4v)$/.test(file)) return { status: 'ready', file: path.join(MEDIA, file), error: null };
    if (code === 0) return { status: 'error', error: file ? 'Esse post não tem vídeo.' : 'Vídeo longo demais (máximo 10 minutos).' };
    console.warn(`[yt-dlp] ${video.url}\n  ${err.trim().split('\n').at(-1)}`);
    if (/no video|unsupported url/i.test(err)) return { status: 'error', error: 'Esse post não tem vídeo.' };
    if (/\bprivate\b|removed|HTTP Error 404|status code 10204/i.test(err)) return { status: 'error', error: 'Vídeo privado ou apagado.' };
  } catch (e) { console.warn(`[yt-dlp] ${e.message}`); }
  return video.embed ? { status: 'embed', error: null } : { status: 'error', error: 'Não consegui baixar. Tente o link completo.' };
});

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let err = '';
    p.stderr.on('data', d => { err = (err + d).slice(-4000); });
    const t = setTimeout(() => { err += '\ntempo esgotado'; p.kill('SIGKILL'); }, 90_000);
    p.on('error', e => { clearTimeout(t); reject(e); });
    p.on('close', code => { clearTimeout(t); resolve({ code, err }); });
  });
}

export const discard = video => video.file && rm(video.file, { force: true }).catch(() => {});
