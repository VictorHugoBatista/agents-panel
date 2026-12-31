# agents-panel — Hosaka // Ono-Sendai Cyberspace 7

Painel web local para deixar aberto numa tela enquanto agentes de IA rodam.
O nome na tela é uma homenagem a Neuromancer: a Hosaka e o console
Ono-Sendai Cyberspace 7. O projeto em si se chama `agents-panel`.

Mostra um letreiro gigante em letras bloco — `ROBOS TRABALHANDO` em ciano,
`AGUARDANDO ACAO` em âmbar quando algum agente espera você e `ROBOS EM REPOUSO`
em azul acinzentado quando não há agente ativo nem pendência — além de uma
faixa de limites de uso e um cartão por agente com projeto, tarefa, ação
atual, modelo e tempo decorrido.

## Abrir

Com o serviço de usuário ativo:

```
http://127.0.0.1:8787
```

Atalhos na página: `F` ou botão `[ TELA CHEIA ]` alternam tela cheia; `T` ou
o botão pequeno `☀ CLARO` alternam entre tema escuro e claro (a escolha fica
salva no navegador); `S` alterna entre as abas AGENTES, SISTEMA e CONTAINERS
(também salva no navegador); o cursor some sozinho depois de 4 segundos parado.

## Operar o serviço

```
systemctl --user status agents-panel
systemctl --user restart agents-panel
journalctl --user -u agents-panel -f
```

## Fontes lidas

- **OpenCode**: API local do `opencode serve` (endereço e senha em
  `~/.local/state/opencode/service.json`, complementados pela descoberta de
  servidores ativos via `/proc`) e leitura do
  `~/.local/share/opencode/opencode.db` apenas para mostrar a ferramenta em
  execução. Sessões aguardando permissão ou resposta aparecem como
  `AGUARDANDO VOCÊ`. Os limites vêm de `GET /api/experimental/usage/limits`
  no mesmo servidor local (rotativo, semanal e mensal do OpenCode Go).
- **Claude Code**: arquivos de registro em `~/.claude/sessions/*.json`,
  complementados pelo final do transcript em `~/.claude/projects/` para
  título e ação atual. Os limites (janela de 5h, semanal e Fable semanal) são
  lidos das leituras que o status line do Orca grava em
  `~/.config/orca/orca-usage-readings.json`; elas só se atualizam quando há
  sessão Claude rodando, então o painel mostra “lido há X” e esmaece o grupo
  quando a última leitura tem mais de 15 minutos.

Sessões concluídas ficam visíveis por 30 minutos. Para mudar isso, ajuste
`RECENT_MINUTES` no `Environment` do serviço (ou rode `node server.mjs` com a
variável). `HOST` e `PORT` também são configuráveis; o padrão é escutar só em
`127.0.0.1`.

### Aba SISTEMA

A segunda aba mostra telemetria do próprio host, exposta em `GET /api/sys`:
uso de CPU (delta entre leituras de `/proc/stat`, com barras por núcleo),
uso de memória e swap (`/proc/meminfo`), load average e temperaturas de
`/sys/class/hwmon` (com fallback para `/sys/class/thermal/thermal_zone*`).
Sem hwmon nem thermal_zone — caso comum em guests de VM — a seção de
temperaturas mostra "nenhum sensor encontrado" e o resto segue funcionando.

Dois gráficos acompanham a aba: uso (CPU e memória, escala 0–100%) e
temperaturas (uma linha por sensor). Eles cobrem a última hora, com uma
amostra a cada 2 minutos coletada pela página aberta, e ficam apenas na
memória do navegador — recarregar zera o histórico e nada é gravado em
disco ou no servidor; amostras com mais de 1 hora são descartadas.

### Aba CONTAINERS

A terceira aba lista todos os containeres Docker do host, expostos em
`GET /api/docker`, e é somente de visualização — nenhuma ação é executada
sobre eles. Os dados vêm de três comandos de leitura (`docker ps -a --size`,
`docker stats --no-stream` e `docker system df`, com cache de 5 segundos no
servidor): estado, imagem, tempo de atividade, uso de memória e CPU e uso de
disco (camada gravável e tamanho virtual da imagem), além do resumo de
imagens, containeres, volumes e build cache. Sem Docker instalado, com o
daemon fora do ar ou sem permissão na socket, a aba mostra o motivo ("docker
não instalado neste host", por exemplo) e o resto do painel segue funcionando.

## Rodar sem systemd

```
NODE_NO_WARNINGS=1 node /home/victor/Documents/agents-panel/server.mjs
```

Sem dependências além do Node 24 (usa o módulo nativo `node:sqlite`).

## Segurança

O painel escuta só em `127.0.0.1` por padrão e valida o cabeçalho `Host`
(aceita loopback, o hostname/IPs locais da máquina e nomes extras em
`ALLOWED_HOSTS`, separados por vírgula), o que bloqueia DNS rebinding.
As respostas incluem `Content-Security-Policy`, `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` e
`Cross-Origin-Opener-Policy: same-origin`.

Não há autenticação. Se o acesso vier de outra máquina, use um túnel SSH ou
VPN; não exponha o painel diretamente na rede.

Testes de segurança (sobem um servidor temporário em porta aleatória):

```
node --test test/security.test.mjs
```
