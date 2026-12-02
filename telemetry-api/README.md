# Telemetria do Bricks ’66

O navegador mede ações e transições em memória, por adesão opcional. No começo da contagem regressiva de cada partida, escolhe aleatoriamente uma métrica. Partidas que nunca lançaram a bola ficam fora das amostras. Quando há uma observação elegível, converte o valor em faixa e envia uma contribuição após um atraso aleatório. Sinais ausentes são descartados, sem novo sorteio. A API do ranking segue outro caminho.

O coletor recebe `POST /api/v1/telemetry` com `schema`, `metric` e `bucket`. O banco guarda apenas contagens de faixas por semana UTC. O contrato não aceita nickname, IDs, pontuação exata, horário de evento, coordenadas ou comandos brutos. A publicação de relatórios omite células abaixo de 20 contribuições, sem totais ou filtros de cruzamento.

## Consumir agregados

- `GET /api/v1/metrics` retorna a última semana encerrada de segunda-feira a domingo UTC.
- `GET /api/v1/metrics?week=AAAA-MM-DD` consulta uma segunda-feira dentro da retenção.
- Exemplo de resposta vazia. Ela indica que nenhuma faixa atingiu os critérios de publicação para a semana.

```json
{"schema":1,"week_start_utc":"2026-11-23","buckets":[]}
```

Cada faixa disponível tem `metric`, `bucket` e `contributions`. A contagem representa amostras, com possíveis contribuições repetidas da mesma pessoa e perdas por adesão, interrupção e rede. As distribuições são independentes. A primeira ação de jogo inclui comandos de teclado reconhecidos e deslocamentos efetivos por ponteiro. Use essa latência como indicador geral de interação, sem comparar modalidades. Por exemplo, as faixas de tempo até uma ação na tela final abrangem casos em que houve ação observada nesse intervalo.

O Site privado aceita acesso do proprietário via login. Clientes de máquina usam a credencial de serviço daquele Site em `OAI-Sites-Authorization`, quando disponibilizada pelo Sites. O Worker standalone exige `Authorization: Bearer` com `TELEMETRY_READ_TOKEN` protegido no runtime. Mantenha credenciais fora do navegador, do código e dos logs.

## Operação

O deploy privado de leitura bloqueia ingestão no código. No Worker standalone, a ingestão vem desligada. Uma implantação autorizada de coleta precisa comprovar que CDN, proxy, provedor e observabilidade não permitem associação razoável entre contribuições e jogadores, metadados de rede ou ranking. O atraso de envio e o limiar ajudam, e a ativação exige essa revisão independente de configuração e retenção.

Após a revisão, configure `TELEMETRY_INGEST_ENABLED` e `TELEMETRY_ALLOWED_ORIGIN` num coletor separado com acesso ao armazenamento de agregados aprovado. Configure o endpoint dedicado e a origem no CSP do frontend. Preserve acesso restrito à leitura. Agende `scheduled` diariamente no Worker standalone para excluir fisicamente semanas fora da retenção de 90 dias, mesmo sem tráfego. A API já oculta semanas fora da retenção e o coletor também limpa durante ingestão. Verifique o prazo de recuperação de backups junto ao provedor.

O contador global de 100 mil contribuições por semana limita volume sem usar identificadores por visitante. Uma origem de navegador permitida não autentica a amostra. Considere envios abusivos e volume baixo ao interpretar os relatórios.
