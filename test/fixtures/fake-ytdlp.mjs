#!/usr/bin/env node
// yt-dlp de mentira: copia o vídeo de teste. O id do link escolhe o comportamento.
import { copyFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2), url = args.at(-1), out = args[args.indexOf('-o') + 1];
const die = m => { console.error(`ERROR: ${m}`); process.exit(1); };
await new Promise(r => setTimeout(r, /slow|888/.test(url) ? 1500 : 60));
if (/999/.test(url)) die('login required');
if (/404/.test(url)) die('HTTP Error 404: Not Found');
if (/777/.test(url)) writeFileSync(out.replace('%(ext)s', 'mp4'), 'isto nao e um video');
else copyFileSync(new URL('video.webm', import.meta.url), out.replace('%(ext)s', 'webm'));
