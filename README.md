# SGD Lite — Sistema de Gestão de Documentos na AWS (LocalStack)

O SGD Lite tramita documentos em PDF entre setores de uma organização. Ele guarda o histórico de cada movimentação, permite assinar documentos eletronicamente e qualquer pessoa pode conferir se um documento assinado é autêntico.

A arquitetura é **serverless e orientada a eventos**. Ela usa **S3, Lambda, DynamoDB, SQS, SNS e API Gateway** (mais o SES para e-mail), e tudo roda localmente no **LocalStack**, dentro do Docker.

A proposta completa, com arquitetura, fluxos e modelo de dados, está em [`docs/`](docs/).

---

## Arquitetura

```mermaid
flowchart LR
  N[Navegador<br/>frontend no S3] -->|REST| AG[API Gateway]
  N -->|PDF por URL pré-assinada| S3[(S3<br/>sgd-documentos)]
  AG --> L[Lambdas da API]
  L <--> DB[(DynamoDB<br/>7 tabelas)]
  L -->|pede assinatura| FIFO[[SQS<br/>assinaturas.fifo]]
  L -->|DocumentoTramitado| SNS{{SNS<br/>eventos-documento}}
  S3 -->|evento de upload| PU[Lambda<br/>processarUpload]
  PU -->|DocumentoCriado| SNS
  FIFO --> CP[Lambda<br/>carimbarPdf]
  CP -->|DocumentoAssinado| SNS
  SNS --> QN[[SQS<br/>notificacoes]] --> NO[Lambda<br/>notificar] --> SES[SES<br/>e-mail]
  SNS --> QA[[SQS<br/>auditoria]] --> AU[Lambda<br/>auditar]
```

Toda operação tem duas partes:
- **Síncrona** (navegador → API Gateway → Lambda): responde rápido ao usuário.
- **Assíncrona** (SNS → SQS → Lambda): acontece logo depois, sem o usuário esperar. Avisar o setor, registrar a auditoria e carimbar o PDF ficam nessa parte.

### Onde cada serviço aparece no código

| Serviço | Papel | Onde ver |
|---|---|---|
| **S3** | PDFs em bucket privado com versionamento; frontend em outro bucket | [`criarDocumento.js`](backend/src/handlers/criarDocumento.js) (URL pré-assinada), [`carimbarPdf.js`](backend/src/handlers/carimbarPdf.js) (nova versão) |
| **API Gateway** | 12 rotas REST, uma Lambda por rota | [`infra/init-aws.sh`](infra/init-aws.sh) (bloco "API Gateway") |
| **Lambda** | Todo o backend: 16 funções | [`backend/src/handlers/`](backend/src/handlers/) |
| **DynamoDB** | Documentos, tramitações, assinaturas, usuários, setores, notificações e auditoria | [`tramitar.js`](backend/src/handlers/tramitar.js) (transação com condição) |
| **SNS** | Tópico `eventos-documento` (fan-out para as filas) | [`lib/eventos.js`](backend/src/lib/eventos.js) |
| **SQS** | Filas `notificacoes`, `auditoria` e `assinaturas.fifo`, cada uma com DLQ | [`assinar.js`](backend/src/handlers/assinar.js) (envia para a FIFO), [`auditar.js`](backend/src/handlers/auditar.js) (consome) |
| **SES** | E-mail para o setor que recebe o documento | [`notificar.js`](backend/src/handlers/notificar.js) |

---

## Estrutura do projeto

```
├── docker-compose.yml           sobe o empacotador das Lambdas e o LocalStack
├── .env.example                 modelo do .env (token do LocalStack)
├── infra/
│   ├── init-aws.sh              cria TODOS os recursos quando o LocalStack fica pronto
│   └── politicas/               políticas IAM (menor privilégio)
├── backend/
│   ├── package.json             dependências: bcryptjs, jsonwebtoken, pdf-lib, qrcode
│   └── src/
│       ├── lib/                 código compartilhado (clientes AWS, token JWT, eventos, HTTP)
│       └── handlers/            uma Lambda por arquivo
├── frontend/                    site estático (HTML + CSS + JS puro)
├── scripts/
│   ├── desligar.sh              desliga tudo, inclusive os containers das Lambdas
│   ├── empacotar-lambdas.sh     gera build/lambdas.zip (roda dentro de um container Node)
│   └── testar-fluxo.py          teste de ponta a ponta pela API
├── exemplos/oficio-exemplo.pdf  PDF para usar na demonstração
└── docs/                        documento da proposta (PDF e DOCX)
```

---

## Como rodar

### Pré-requisitos
- **Docker Desktop** com a integração do WSL ligada (Settings → Resources → WSL integration).
- Uma **conta no LocalStack** e o token de acesso: [app.localstack.cloud](https://app.localstack.cloud) → Auth Token. O plano gratuito **Hobby** já basta.
- Python 3, só para o teste automático (já vem no Ubuntu do WSL).

Não é preciso instalar Node, AWS CLI nem `zip`: tudo roda dentro de containers.

### Passo a passo (terminal do WSL, na pasta do projeto)

1. Configure o token:
   ```bash
   cp .env.example .env
   # edite o .env e cole o token em LOCALSTACK_AUTH_TOKEN=
   ```
2. Suba o ambiente:
   ```bash
   docker compose up -d
   ```
3. Acompanhe a criação dos recursos (leva de 4 a 8 minutos, conforme o computador) até aparecer **"SGD Lite pronto!"**:
   ```bash
   docker compose logs -f localstack
   ```
4. Abra o sistema: **http://localhost:4566/sgd-frontend/index.html**

O que acontece por trás:
1. O serviço `empacotar-lambdas` instala as dependências e gera o `build/lambdas.zip`.
2. O LocalStack sobe e roda o [`infra/init-aws.sh`](infra/init-aws.sh), que cria buckets, tabelas, tópico, filas, as 16 Lambdas, a API e os dados de teste.

> No plano Hobby **nada fica salvo** ao desligar o LocalStack. A cada `docker compose up` tudo é criado de novo, do zero.

Para desligar:
```bash
./scripts/desligar.sh
```

O script roda o `docker compose down` e também apaga os containers das Lambdas. Eles são criados pelo próprio LocalStack, fora do `docker-compose.yml`, e o LocalStack não termina de apagá-los ao desligar. Só com o `docker compose down`, eles continuariam rodando no Docker.

### Usuários de teste (senha de todos: `senha123`)

| E-mail | Nome | Setor | Perfil |
|---|---|---|---|
| ana@sgd.local | Ana Souza | Protocolo Geral | Servidor |
| bruno@sgd.local | Bruno Lima | Assessoria Jurídica | Servidor |
| carla@sgd.local | Carla Mendes | Gabinete | Servidor |
| admin@sgd.local | Administrador | Gabinete | Administrador |

### Endereços úteis

| O quê | Endereço |
|---|---|
| Sistema (frontend) | http://localhost:4566/sgd-frontend/index.html |
| Verificação pública | http://localhost:4566/sgd-frontend/verificar.html |
| API | http://sgdlite.execute-api.localhost.localstack.cloud:4566/dev |
| E-mails enviados (SES) | http://localhost:4566/_aws/ses |

### Teste automático

Com o ambiente no ar, este script percorre o ciclo inteiro pela API: login, criar, enviar PDF, assinar, tramitar, notificar, segunda assinatura, verificação e linha do tempo.

```bash
python3 scripts/testar-fluxo.py
```

---

## Roteiro para a apresentação

1. **Login** como `ana@sgd.local` (Protocolo).
2. **Criar documento**: título, tipo e o arquivo [`exemplos/oficio-exemplo.pdf`](exemplos/oficio-exemplo.pdf).
   - O PDF vai **direto para o S3** por URL pré-assinada, sem passar pelo API Gateway.
   - Por alguns segundos o documento aparece como *Aguardando arquivo*, até a Lambda `processarUpload` calcular o hash e ativá-lo (**consistência eventual**).
3. **Assinar**: a resposta é `202 Aceito` na hora e a assinatura fica *Pendente*. A Lambda `carimbarPdf` consome a fila FIFO, carimba o PDF com QR code e salva uma **nova versão** no S3. Baixe o PDF para mostrar o carimbo.
4. **Tramitar** para a Assessoria Jurídica com um despacho. A tramitação é gravada no DynamoDB em uma **transação com condição**, e o evento `DocumentoTramitado` vai para o SNS.
5. **Login** como `bruno@sgd.local`: o documento está na **caixa de entrada** do Jurídico e chegou uma **notificação**. O e-mail aparece em http://localhost:4566/_aws/ses.
6. **Assinar de novo** como Bruno: o segundo carimbo fica acima do primeiro.
7. **Verificação pública**:
   - Abra o link do código (ou leia o QR code), sem login.
   - Escolha o PDF baixado: o navegador calcula o SHA-256 e compara com o registrado.
   - Edite o PDF (ou escolha outro arquivo) e mostre que a verificação acusa a diferença.
8. **Linha do tempo** do documento: criação, tramitação e assinaturas.

### Comandos para mostrar os bastidores

No WSL, crie um atalho para o AWS CLI de dentro do LocalStack:
```bash
alias awslocal='docker exec -e DISABLE_DEPRECATION_NOTICE=1 localstack-main awslocal'
```

```bash
# Log de auditoria (só inserções)
awslocal dynamodb scan --table-name Auditoria --query "Items[].[tipoEvento.S, dataHora.S]" --output text

# Versões do PDF guardadas no S3 (original + uma por assinatura)
awslocal s3api list-object-versions --bucket sgd-documentos --query "Versions[].[Key, VersionId, IsLatest]" --output text

# Filas e quantidade de mensagens nas DLQs
awslocal sqs list-queues

# Logs de uma Lambda (ex.: carimbarPdf)
awslocal logs filter-log-events --log-group-name /aws/lambda/carimbarPdf --query "events[].message" --output text
```

---

## Conceitos de sistemas distribuídos no código

| Conceito | Onde aparece |
|---|---|
| Comunicação síncrona | Navegador → API Gateway → Lambda (ex.: o `200` de [`tramitar.js`](backend/src/handlers/tramitar.js)) |
| Comunicação assíncrona | Lambda → SNS → SQS → Lambda ([`notificar.js`](backend/src/handlers/notificar.js), [`auditar.js`](backend/src/handlers/auditar.js)) |
| Publicação/assinatura (fan-out) | Um evento do SNS chega a duas filas; a fila `notificacoes` tem filtro por tipo ([`lib/eventos.js`](backend/src/lib/eventos.js)) |
| Fila ponto a ponto | `assinaturas.fifo`: [`assinar.js`](backend/src/handlers/assinar.js) produz e [`carimbarPdf.js`](backend/src/handlers/carimbarPdf.js) consome |
| Idempotência | `carimbarPdf` só carimba assinatura PENDENTE; `auditar` usa o `eventoId` na chave; `processarUpload` ignora o upload feito pelo carimbo |
| Tolerância a falhas | Erro na Lambda → a mensagem volta para a fila → depois de 3 tentativas vai para a DLQ ([`notificar.js`](backend/src/handlers/notificar.js)) |
| Consistência eventual | Documento *Aguardando arquivo* e assinatura *Pendente* por alguns segundos |
| Controle de concorrência | Transação com `setorAtual = origem` em [`tramitar.js`](backend/src/handlers/tramitar.js); grupo FIFO por documento |
| Segurança | Senha com bcrypt e token JWT ([`login.js`](backend/src/handlers/login.js), [`lib/token.js`](backend/src/lib/token.js)); bucket privado com URLs de 5 minutos |

---

## Diferenças do LocalStack (plano Hobby) e decisões de implementação

- **Autorizador do API Gateway:** a Lambda [`autorizador`](backend/src/handlers/autorizador.js) é criada e ligada às rotas, mas **o plano Hobby não a executa**. Por isso cada Lambda também confere o token e responde `401` sem ele. Na AWS real, o autorizador barra a requisição antes.
- **Políticas IAM:** as políticas de menor privilégio estão em [`infra/politicas/`](infra/politicas/) (por exemplo, a `auditar` só pode inserir na tabela Auditoria). O LocalStack Hobby não as aplica, mas elas valem na AWS real.
- **Login sem Cognito:** o Cognito não está no plano Hobby. A Lambda `login` confere a senha (bcrypt) e emite um JWT.
- **Rota extra `GET /setores`:** o frontend precisa da lista de setores para tramitar.
- **Índice `porEmail` na tabela Usuarios:** permite achar o usuário pelo e-mail no login.
- **SDK da AWS:** ele já vem no runtime `nodejs22.x` da Lambda, por isso não está no `package.json`.

---

## Problemas comuns

| Sintoma | Solução |
|---|---|
| `Defina o LOCALSTACK_AUTH_TOKEN no arquivo .env` | Crie o `.env` a partir do `.env.example` e cole o token |
| A página não abre ou mostra `NoSuchBucket` | O LocalStack ainda está criando os recursos: espere "SGD Lite pronto!" no log |
| Erro 502 ou "Internal server error" numa ação | A Lambda demorou para iniciar o container (*cold start*). O `init-aws.sh` já aquece todas no final; se acontecer, espere alguns segundos e tente de novo |
| Log com `Permission denied` no `init-aws.sh` | No WSL: `chmod +x infra/init-aws.sh`, depois `./scripts/desligar.sh` e `docker compose up -d` |
| Containers `localstack-main-lambda-...` continuam no Docker depois de desligar | O `docker compose down` não apaga os containers das Lambdas. Desligue com `./scripts/desligar.sh`, que apaga tudo |
| Erro estranho de `\r` nos scripts `.sh` | O arquivo ficou com quebra de linha do Windows (CRLF). No WSL: `sed -i 's/\r$//' infra/init-aws.sh scripts/*.sh` |
| Frontend diz que não consegue falar com a API | Confira se o log mostrou "SGD Lite pronto!". Se o seu roteador bloquear o endereço `*.localhost.localstack.cloud`, troque a `API_URL` em [`frontend/config.js`](frontend/config.js) por `http://localhost:4566/_aws/execute-api/sgdlite/dev` e reenvie o site: `awslocal s3 sync /opt/sgd/frontend s3://sgd-frontend` (com o atalho `awslocal` acima) |
| Quero ver a saída das Lambdas no log | Rode com `DEBUG=1 docker compose up -d` |
