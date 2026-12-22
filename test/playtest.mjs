// Playtest da interface com toque, mouse e teclado reais, pela CLI web-playtest
// (plugin game-playtest-skills). Uso: npm run playtest
import { execFile, spawn, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
const run = promisify(execFile), sleep = ms => new Promise(r => setTimeout(r, ms));
const CLI = process.env.WEB_PLAYTEST ?? execFileSync('sh', ['-c', `ls -d ${homedir()}/.claude/plugins/cache/game-playtest/game-playtest-skills/*/skills/web-playtest/scripts/web-playtest | tail -1`]).toString().trim();
const PORT = 3198, U = `http://localhost:${PORT}`;
// Mesma regra de autoplay do Chrome de verdade.
const env = { ...process.env, WEB_PLAYTEST_ARGS: '--autoplay-policy=document-user-activation-required' };
async function w(s, ...a) {
  try { return JSON.parse((await run(CLI, [...a, '--session', `lc-${s}`], { env })).stdout); }
  catch (e) { throw new Error(`${s}: ${a.join(' ')} -> ${(e.stdout || e.stderr || e.message).trim()}`); }
}
const js = async (s, x) => (await w(s, 'eval', x)).value;
const until = async (s, x, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(s, x)) return true; await sleep(80); } return false; };
const has = (sel, txt) => `[...document.querySelectorAll('${sel}')].some(e=>e.textContent.includes('${txt}'))`;
let bad = 0;
const check = (name, ok) => { console.log(ok ? 'PASS' : 'FAIL', name); if (!ok) bad++; };

const srv = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], { stdio: 'ignore', env: { ...process.env, PORT, NO_OPEN: 1, HOST_IP: 'localhost', YTDLP: fileURLToPath(new URL('fixtures/fake-ytdlp.mjs', import.meta.url)) } });
const S = ['tv', 'ana', 'beto', 'caio'];
try {
  await sleep(800);
  await Promise.all([w('tv', 'start', U, '--replace'), ...['iphone', 'pixel', 'iPhone SE'].map((d, i) => w(S[i + 1], 'start', `${U}/jogar`, '--device', d, '--replace'))]);
  await Promise.all(S.slice(1).map(async s => {
    await w(s, 'tap', '.field input'); await w(s, 'type', s); await w(s, 'tap', '.primary');
    await until(s, "!!document.querySelector('#link')");
  }));
  check('três celulares entram por toque', await until('tv', "document.querySelectorAll('.person').length===3"));

  // colar com texto em volta envia sozinho
  const paste = (s, t) => js(s, `(()=>{const d=new DataTransfer();d.setData('text','${t}');document.querySelector('#link').dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))})()`);
  await paste('ana', 'olha isso https://www.tiktok.com/@a/video/1 kkk https://www.tiktok.com/@a/video/2');
  await paste('beto', 'https://www.tiktok.com/@a/video/3');
  await paste('caio', 'https://www.tiktok.com/@a/video/777'); // arquivo corrompido
  check('colar envia e baixa', await until('tv', has('footer p', '4 vídeos prontos')));

  await w('tv', 'click', '.rule[role=switch] >> nth=0');
  check('desligar a rapidez pelo mouse', await until('tv', "document.querySelector('[role=switch]').ariaChecked==='false'"));
  await w('tv', 'click', 'footer .primary');
  await until('tv', "!!document.querySelector('.stage')");

  // percorre as rodadas; cada cenário usa a primeira rodada em que cabe
  const todo = new Set(['encerrar', 'reload', 'pular']);
  let corrupt = false;
  const playing = "document.querySelector('video')&&!document.querySelector('video').paused&&document.querySelector('video').currentTime>0";
  for (let r = 1; r <= 4; r++) {
    await until('tv', has('.count', `Vídeo ${r} de 4`));
    if (!await until('tv', playing, 1500)) {
      check('arquivo corrompido cai no player oficial', !corrupt && await js('tv', "!!document.querySelector('iframe')"));
      corrupt = true;
    } else if (todo.delete('encerrar')) {
      check('vídeo toca sozinho com som', await js('tv', "!document.querySelector('video').muted"));
      await w('tv', 'click', '.right .primary');
      await until('tv', has('.right .sub', 'para votar'));
      check('Encerrar vídeo para o vídeo', await until('tv', "document.querySelector('video').paused", 1000));
    } else if (todo.delete('reload')) {
      await w('tv', 'reload');
      check('TV recarregada pede um clique para tocar', await until('tv', "!!document.querySelector('.unblock')"));
      await w('tv', 'click', '.unblock');
      check('e o clique toca o vídeo', await until('tv', playing));
    } else if (todo.delete('pular')) {
      await w('tv', 'click', '.right .quiet');
      await until('tv', r < 4 ? has('.count', `Vídeo ${r + 1} de 4`) : "!!document.querySelector('.final')");
      await w('tv', 'press', 'Enter'); await sleep(300);
      check('Enter depois de Pular não pula o próximo', await js('tv', r < 4 ? has('.count', `Vídeo ${r + 1} de 4`) : 'true'));
      continue;
    }
    if (r === 1 || todo.size === 0) {
      // celular que bloqueou e voltou: a conexão antiga pode estar morta sem avisar
      await js('ana', `(()=>{const N=WebSocket;window.__s=[];window.WebSocket=class extends N{constructor(...a){super(...a);window.__s.push(this)}};
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.__h});window.__h=true;document.dispatchEvent(new Event('visibilitychange'));window.__h=false;document.dispatchEvent(new Event('visibilitychange'))})()`);
      await sleep(1500);
      check('celular desbloqueado abre uma conexão nova, e só uma', await js('ana', 'window.__s.filter(x=>x.readyState===1).length') === 1);
      await js('ana', 'location.reload()').catch(() => {}); await until('ana', "!!document.querySelector('.choice')");
    }
    for (const s of S.slice(1)) await w(s, 'tap', '.choice >> nth=0');
    check(`rodada ${r}: votos por toque revelam`, await until('tv', "!!document.querySelector('.player.owner')"));
    await until('ana', "!!document.querySelector('.owners')");
    await w('tv', 'press', 'Enter');
  }
  check('chega ao placar final', await until('tv', "!!document.querySelector('.final')"));
  await w('tv', 'click', '.final .primary');
  check('jogar de novo volta para a sala', await until('ana', "!!document.querySelector('#link')"));
  // girar o celular e telas pequenas
  await w('caio', 'resize', '320', '480');
  check('sem rolagem lateral em 320px', await js('caio', 'document.documentElement.scrollWidth<=innerWidth'));
  for (const s of S) { const l = (await w(s, 'console')).lines.filter(x => /pageerror/.test(x)); check(`${s}: sem erro de JavaScript${l.length ? ' ' + l : ''}`, !l.length); }
} catch (e) { check(e.message, false); } finally {
  await Promise.all(S.map(s => w(s, 'stop').catch(() => {})));
  srv.kill();
}
process.exit(bad ? 1 : 0);
