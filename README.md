# LikedCouch

Jogo de sofá: cada pessoa manda pelo celular vídeos que curtiu no TikTok e no Instagram, a TV toca um por um e todo mundo vota em quem curtiu.

## Rodar

Precisa do [Node.js](https://nodejs.org) 20 ou mais novo, no PC ligado na TV.

- **Windows:** dois cliques em `iniciar.bat`.
- **Mac e Linux:** `npm install` e depois `npm start`.

O navegador abre em `http://localhost:3000` com a tela da TV. Os celulares entram pelo QR code, no mesmo Wi-Fi. Na primeira vez o jogo baixa o [yt-dlp](https://github.com/yt-dlp/yt-dlp) (uns 40 MB) e depois o renova a cada 3 dias.

Se o Windows perguntar sobre o firewall, permita em **redes privadas**; sem isso os celulares não conectam.

## Como se joga

1. No celular: nome, foto e links dos vídeos (Compartilhar, Copiar link).
2. Na TV: escolha as regras e clique em **Começar**.
3. Vote enquanto o vídeo toca. Quando ele acaba, sobram 10 segundos. Se todos votarem, a resposta aparece na hora.
4. O dono do vídeo também vota, só para disfarçar.

| Regra | Pontos |
|---|---|
| Acerto | +1 |
| Rapidez (opcional) | +2 para o primeiro a acertar, +1 para o segundo |
| Blefe (opcional) | +1 para o dono por pessoa enganada |

Se duas pessoas mandarem o mesmo vídeo, votar em qualquer uma delas vale.

Atalhos na TV: `Enter`, `espaço` ou `→` avançam; clicar no vídeo pausa.

## Se um vídeo do Instagram não baixar

O Instagram às vezes exige login. Sem ele, o jogo usa o player oficial, que não avisa quando o vídeo acaba: o host dá play e clica em **Encerrar vídeo**. Para baixar com login, escolha um:

- exporte os cookies do Instagram para um arquivo `cookies.txt` nesta pasta (formato Netscape); ou
- defina `COOKIES_BROWSER=firefox` antes de iniciar, para usar o login do navegador.

O `cookies.txt` dá acesso à conta. Não compartilhe; ele já está no `.gitignore`.

Os vídeos ficam numa pasta temporária e são apagados ao fechar o jogo. Baixar pode contrariar os termos das redes; use só entre amigos.

## Ajustes

Variáveis de ambiente: `PORT` (padrão 3000), `HOST_IP` (se o QR mostrar o endereço errado, comum com VPN), `NO_OPEN=1` (não abre o navegador), `YTDLP` (caminho de outro yt-dlp).

Testes: `npm test` (regras, fuzz e servidor) e `npm run playtest` (toque e mouse reais no navegador; usa o plugin [game-playtest-skills](https://github.com/jrejaud/claude-game-playtest-skills), declarado em `.claude/settings.json`; em Mac ou Linux).
