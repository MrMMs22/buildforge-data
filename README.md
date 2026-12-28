# buildforge-data

Dados diários das builds recomendadas do app BuildForge.

Todo dia o GitHub Actions roda os scripts abaixo e publica o resultado na branch `data`. Só a branch `data` é lida pelo app, e ela guarda apenas o dia mais recente, para o repositório não crescer.

| Arquivo | Fonte | O que tem |
|---|---|---|
| `data/lol.json` | API oficial da Riot (partidas de Mestre+ na Coreia, Europa Oeste e América do Norte, e ARAM) | Build recomendada, outra rota, núcleo alternativo e ARAM: runas, feitiços, ordem de habilidades, itens e itens situacionais |
| `data/dota.json` | API pública do OpenDota (sem chave) | Itens que os profissionais mais compram com cada herói, por fase do jogo |
| `data/wow.json` | API v2 do Warcraft Logs | Talentos e equipamentos mais usados nos melhores registros de raide mítica e Mítica+ |
| `data/mop.json` | API v2 do Warcraft Logs (Classic) | Talentos e equipamentos mais usados na raide atual de MoP Classic |

## Chaves

Em **Settings > Secrets and variables > Actions**:

- `RIOT_API_KEY`: chave pessoal da Riot (developer.riotgames.com).
- `WCL_CLIENT_ID` e `WCL_CLIENT_SECRET`: cliente da API do Warcraft Logs.

Sem uma chave, o script daquele jogo é pulado e os outros continuam.

## Ajustes opcionais (variáveis do workflow)

- `LOL_PLATFORMS` (padrão `kr:asia,euw1:europe,na1:americas`)
- `LOL_MINUTES` (padrão 75): tempo máximo de coleta por dia.
- `LOL_RANKED`, `LOL_ARAM`, `LOL_PLAYERS`: quantas partidas e jogadores por região.

Os dados de LoL somam os últimos 10 dias do patch atual e recomeçam quando sai um patch novo.

BuildForge não é afiliado à Riot Games, Blizzard Entertainment ou Warcraft Logs.
