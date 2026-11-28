#!/bin/bash
# =============================================================================
# SGD Lite — cria toda a infraestrutura no LocalStack
#
# Este script roda DENTRO do container do LocalStack, sozinho, quando ele fica
# pronto (pasta /etc/localstack/init/ready.d). Lá dentro já existe o comando
# "awslocal", que é o AWS CLI apontando para o LocalStack.
#
# No plano Hobby nada fica salvo: a cada "docker compose up" tudo é criado de novo.
# Para ver se deu certo: docker compose logs localstack
# =============================================================================
set -euo pipefail   # para no primeiro erro (e se usar variável que não existe)

export AWS_DEFAULT_REGION=us-east-1
# O LocalStack marcou o "awslocal" como descontinuado e imprime um aviso enorme
# a cada comando. Ele continua funcionando; esta variável só esconde o aviso.
export DISABLE_DEPRECATION_NOTICE=1
REGIAO=us-east-1
CONTA=000000000000   # conta fixa do LocalStack

# Nomes usados em mais de um bloco
BUCKET_DOCUMENTOS=sgd-documentos
BUCKET_FRONTEND=sgd-frontend
EMAIL_REMETENTE=nao-responda@sgdlite.local
ZIP_LAMBDAS=/opt/sgd/build/lambdas.zip

# O ARN de uma fila segue sempre o formato arn:aws:sqs:<região>:<conta>:<nome>
ARN_FILA_NOTIFICACOES="arn:aws:sqs:${REGIAO}:${CONTA}:notificacoes"
ARN_FILA_AUDITORIA="arn:aws:sqs:${REGIAO}:${CONTA}:auditoria"
ARN_FILA_ASSINATURAS="arn:aws:sqs:${REGIAO}:${CONTA}:assinaturas.fifo"


# -----------------------------------------------------------------------------
echo "==> Conferindo o pacote das Lambdas"
# -----------------------------------------------------------------------------
# O zip é gerado antes pelo serviço "empacotar-lambdas" do docker-compose
if [ ! -f "$ZIP_LAMBDAS" ]; then
  echo "ERRO: não encontrei $ZIP_LAMBDAS (build/lambdas.zip no projeto)." >&2
  echo "      Ele é gerado pelo serviço empacotar-lambdas do docker-compose." >&2
  echo "      Veja o erro com: docker compose logs empacotar-lambdas" >&2
  exit 1
fi


# -----------------------------------------------------------------------------
echo "==> IAM: papéis sgd-lambda e sgd-auditar"
# -----------------------------------------------------------------------------
# No plano Hobby o LocalStack não aplica as políticas, mas elas ficam criadas
# (menor privilégio) para valerem na AWS real.
awslocal iam create-role \
  --role-name sgd-lambda \
  --assume-role-policy-document file:///opt/sgd/politicas/confianca-lambda.json > /dev/null
awslocal iam put-role-policy \
  --role-name sgd-lambda \
  --policy-name sgd-lambda \
  --policy-document file:///opt/sgd/politicas/sgd-lambda.json

# Papel só da Lambda auditar: pode apenas inserir na tabela Auditoria
awslocal iam create-role \
  --role-name sgd-auditar \
  --assume-role-policy-document file:///opt/sgd/politicas/confianca-lambda.json > /dev/null
awslocal iam put-role-policy \
  --role-name sgd-auditar \
  --policy-name sgd-auditar \
  --policy-document file:///opt/sgd/politicas/sgd-auditar.json


# -----------------------------------------------------------------------------
echo "==> DynamoDB: 7 tabelas"
# -----------------------------------------------------------------------------
# PAY_PER_REQUEST: paga por uso, sem definir capacidade.
# Nas --attribute-definitions entram só os campos usados em chaves e índices.

# Documentos + índice porSetor (caixa de entrada do setor, mais recentes primeiro)
awslocal dynamodb create-table \
  --table-name Documentos \
  --billing-mode PAY_PER_REQUEST \
  --attribute-definitions \
    AttributeName=docId,AttributeType=S \
    AttributeName=setorAtual,AttributeType=S \
    AttributeName=atualizadoEm,AttributeType=S \
  --key-schema AttributeName=docId,KeyType=HASH \
  --global-secondary-indexes \
    'IndexName=porSetor,KeySchema=[{AttributeName=setorAtual,KeyType=HASH},{AttributeName=atualizadoEm,KeyType=RANGE}],Projection={ProjectionType=ALL}' \
  > /dev/null

# Tramitacoes: só recebe inserções (é o histórico do documento)
awslocal dynamodb create-table \
  --table-name Tramitacoes \
  --billing-mode PAY_PER_REQUEST \
  --attribute-definitions \
    AttributeName=docId,AttributeType=S \
    AttributeName=dataHoraId,AttributeType=S \
  --key-schema AttributeName=docId,KeyType=HASH AttributeName=dataHoraId,KeyType=RANGE \
  > /dev/null

# Assinaturas: a chave docId + usuarioId impede assinar duas vezes.
# Índice porCodigo: verificação pública pelo código.
awslocal dynamodb create-table \
  --table-name Assinaturas \
  --billing-mode PAY_PER_REQUEST \
  --attribute-definitions \
    AttributeName=docId,AttributeType=S \
    AttributeName=usuarioId,AttributeType=S \
    AttributeName=codigoVerificacao,AttributeType=S \
  --key-schema AttributeName=docId,KeyType=HASH AttributeName=usuarioId,KeyType=RANGE \
  --global-secondary-indexes \
    'IndexName=porCodigo,KeySchema=[{AttributeName=codigoVerificacao,KeyType=HASH}],Projection={ProjectionType=ALL}' \
  > /dev/null

# Usuarios + índices porSetor (quem notificar) e porEmail (login)
awslocal dynamodb create-table \
  --table-name Usuarios \
  --billing-mode PAY_PER_REQUEST \
  --attribute-definitions \
    AttributeName=usuarioId,AttributeType=S \
    AttributeName=setorId,AttributeType=S \
    AttributeName=email,AttributeType=S \
  --key-schema AttributeName=usuarioId,KeyType=HASH \
  --global-secondary-indexes \
    'IndexName=porSetor,KeySchema=[{AttributeName=setorId,KeyType=HASH}],Projection={ProjectionType=ALL}' \
    'IndexName=porEmail,KeySchema=[{AttributeName=email,KeyType=HASH}],Projection={ProjectionType=ALL}' \
  > /dev/null

# Setores
awslocal dynamodb create-table \
  --table-name Setores \
  --billing-mode PAY_PER_REQUEST \
  --attribute-definitions AttributeName=setorId,AttributeType=S \
  --key-schema AttributeName=setorId,KeyType=HASH \
  > /dev/null

# Notificacoes de cada usuário, ordenadas pela data
awslocal dynamodb create-table \
  --table-name Notificacoes \
  --billing-mode PAY_PER_REQUEST \
  --attribute-definitions \
    AttributeName=usuarioId,AttributeType=S \
    AttributeName=dataHora,AttributeType=S \
  --key-schema AttributeName=usuarioId,KeyType=HASH AttributeName=dataHora,KeyType=RANGE \
  > /dev/null

# Auditoria: só recebe inserções (log de todos os eventos)
awslocal dynamodb create-table \
  --table-name Auditoria \
  --billing-mode PAY_PER_REQUEST \
  --attribute-definitions \
    AttributeName=docId,AttributeType=S \
    AttributeName=dataHoraEventoId,AttributeType=S \
  --key-schema AttributeName=docId,KeyType=HASH AttributeName=dataHoraEventoId,KeyType=RANGE \
  > /dev/null


# -----------------------------------------------------------------------------
echo "==> S3: buckets $BUCKET_DOCUMENTOS e $BUCKET_FRONTEND"
# -----------------------------------------------------------------------------
# Bucket dos PDFs: privado (acesso só por URL pré-assinada)
awslocal s3api create-bucket --bucket "$BUCKET_DOCUMENTOS" > /dev/null

# Versionamento: o original e cada versão assinada ficam guardados
awslocal s3api put-bucket-versioning \
  --bucket "$BUCKET_DOCUMENTOS" \
  --versioning-configuration Status=Enabled

# CORS: o navegador envia (PUT) e baixa (GET) o PDF direto no bucket
cat > /tmp/cors-documentos.json <<'EOF'
{
  "CORSRules": [
    {
      "AllowedOrigins": ["*"],
      "AllowedMethods": ["GET", "PUT"],
      "AllowedHeaders": ["*"]
    }
  ]
}
EOF
awslocal s3api put-bucket-cors \
  --bucket "$BUCKET_DOCUMENTOS" \
  --cors-configuration file:///tmp/cors-documentos.json

# Bucket do frontend: site estático com leitura pública
awslocal s3api create-bucket --bucket "$BUCKET_FRONTEND" > /dev/null

cat > /tmp/politica-frontend.json <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "LeituraPublica",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::${BUCKET_FRONTEND}/*"
    }
  ]
}
EOF
awslocal s3api put-bucket-policy \
  --bucket "$BUCKET_FRONTEND" \
  --policy file:///tmp/politica-frontend.json

awslocal s3 website "s3://${BUCKET_FRONTEND}" --index-document index.html

# Envia os arquivos HTML/JS/CSS da pasta frontend para o bucket
awslocal s3 sync /opt/sgd/frontend "s3://${BUCKET_FRONTEND}"


# -----------------------------------------------------------------------------
echo "==> SES: verificando o remetente $EMAIL_REMETENTE"
# -----------------------------------------------------------------------------
# O SES só envia a partir de endereços verificados.
# No LocalStack os e-mails não saem: ficam em http://localhost:4566/_aws/ses
awslocal ses verify-email-identity --email-address "$EMAIL_REMETENTE"


# -----------------------------------------------------------------------------
echo "==> SNS e SQS: tópico eventos-documento, filas e DLQs"
# -----------------------------------------------------------------------------
TOPICO_ARN=$(awslocal sns create-topic \
  --name eventos-documento \
  --query TopicArn --output text)

# Cria a DLQ e depois a fila principal ligada a ela.
# Depois de 3 tentativas com erro, a mensagem sai da fila e vai para a DLQ.
# VisibilityTimeout 60 s: maior que o timeout da Lambda (30 s), como a AWS exige.
# Uso: criar_fila_com_dlq <fila> <dlq>
criar_fila_com_dlq() {
  local fila="$1"
  local dlq="$2"
  local arn_dlq="arn:aws:sqs:${REGIAO}:${CONTA}:${dlq}"

  # Fila FIFO (nome termina em .fifo) precisa do atributo FifoQueue,
  # e a DLQ de uma fila FIFO também precisa ser FIFO.
  local fifo=""
  if [[ "$fila" == *.fifo ]]; then
    fifo='"FifoQueue": "true",'
  fi

  # 1) DLQ
  cat > /tmp/atributos-dlq.json <<EOF
{
  ${fifo}
  "VisibilityTimeout": "60"
}
EOF
  awslocal sqs create-queue \
    --queue-name "$dlq" \
    --attributes file:///tmp/atributos-dlq.json > /dev/null

  # 2) Fila principal. O RedrivePolicy é um JSON guardado como texto,
  #    por isso as aspas de dentro aparecem escapadas (\").
  cat > /tmp/atributos-fila.json <<EOF
{
  ${fifo}
  "VisibilityTimeout": "60",
  "RedrivePolicy": "{\"deadLetterTargetArn\": \"${arn_dlq}\", \"maxReceiveCount\": \"3\"}"
}
EOF
  awslocal sqs create-queue \
    --queue-name "$fila" \
    --attributes file:///tmp/atributos-fila.json > /dev/null
}

criar_fila_com_dlq notificacoes notificacoes-dlq
criar_fila_com_dlq auditoria auditoria-dlq
criar_fila_com_dlq assinaturas.fifo assinaturas-dlq.fifo   # FIFO: ordem garantida por documento

# A Lambda assinar precisa da URL da fila FIFO para enviar as mensagens
FILA_ASSINATURAS_URL=$(awslocal sqs get-queue-url \
  --queue-name assinaturas.fifo \
  --query QueueUrl --output text)

# Inscrições SNS -> SQS (fan-out).
# RawMessageDelivery=true: a fila recebe o JSON do evento puro, sem o "envelope" do SNS.

# notificacoes: só os eventos que geram aviso (filtro pelo atributo "tipo" da mensagem)
cat > /tmp/inscricao-notificacoes.json <<'EOF'
{
  "RawMessageDelivery": "true",
  "FilterPolicy": "{\"tipo\": [\"DocumentoTramitado\", \"DocumentoAssinado\"]}"
}
EOF
awslocal sns subscribe \
  --topic-arn "$TOPICO_ARN" \
  --protocol sqs \
  --notification-endpoint "$ARN_FILA_NOTIFICACOES" \
  --attributes file:///tmp/inscricao-notificacoes.json > /dev/null

# auditoria: recebe todos os eventos (sem filtro)
awslocal sns subscribe \
  --topic-arn "$TOPICO_ARN" \
  --protocol sqs \
  --notification-endpoint "$ARN_FILA_AUDITORIA" \
  --attributes RawMessageDelivery=true > /dev/null


# -----------------------------------------------------------------------------
echo "==> Lambda: 16 funções (todas do mesmo zip)"
# -----------------------------------------------------------------------------
# Variáveis de ambiente iguais para todas as Lambdas.
# (AWS_ENDPOINT_URL é colocada pelo próprio LocalStack.)
cat > /tmp/ambiente-lambdas.json <<EOF
{
  "Variables": {
    "JWT_SEGREDO": "segredo-sgd-lite-local",
    "BUCKET_DOCUMENTOS": "${BUCKET_DOCUMENTOS}",
    "TOPICO_EVENTOS_ARN": "${TOPICO_ARN}",
    "FILA_ASSINATURAS_URL": "${FILA_ASSINATURAS_URL}",
    "S3_ENDPOINT_PUBLICO": "http://localhost:4566",
    "URL_VERIFICACAO": "http://localhost:4566/sgd-frontend/verificar.html",
    "EMAIL_REMETENTE": "${EMAIL_REMETENTE}"
  }
}
EOF

# Cria uma Lambda e espera ela ficar ativa.
# O handler é o arquivo src/handlers/<nome>.js, função "handler".
# Uso: criar_lambda <nome> [papel] [memoria]
criar_lambda() {
  local nome="$1"
  local papel="${2:-sgd-lambda}"
  local memoria="${3:-256}"

  echo "    - $nome"
  awslocal lambda create-function \
    --function-name "$nome" \
    --runtime nodejs22.x \
    --handler "src/handlers/${nome}.handler" \
    --role "arn:aws:iam::${CONTA}:role/${papel}" \
    --zip-file "fileb://${ZIP_LAMBDAS}" \
    --timeout 30 \
    --memory-size "$memoria" \
    --environment file:///tmp/ambiente-lambdas.json > /dev/null

  # A função nasce "Pending" enquanto o LocalStack a prepara; esperamos ficar "Active"
  awslocal lambda wait function-active-v2 --function-name "$nome"
}

# Lambdas chamadas pelo API Gateway
criar_lambda login
criar_lambda autorizador
criar_lambda criarDocumento
criar_lambda obterDocumento
criar_lambda historico
criar_lambda tramitar
criar_lambda assinar
criar_lambda listarSetores
criar_lambda caixaEntrada
criar_lambda listarNotificacoes
criar_lambda verificar
criar_lambda administrar

# Lambdas assíncronas (acionadas pelo S3 e pelas filas)
criar_lambda processarUpload
criar_lambda carimbarPdf sgd-lambda 512   # mexer no PDF gasta mais memória
criar_lambda notificar
criar_lambda auditar sgd-auditar          # papel próprio: só insere na Auditoria


# -----------------------------------------------------------------------------
echo "==> Gatilhos: S3 -> processarUpload e filas SQS -> Lambdas"
# -----------------------------------------------------------------------------
# Todo PDF novo em documentos/ aciona a Lambda processarUpload
cat > /tmp/notificacao-s3.json <<EOF
{
  "LambdaFunctionConfigurations": [
    {
      "Id": "pdf-enviado",
      "LambdaFunctionArn": "arn:aws:lambda:${REGIAO}:${CONTA}:function:processarUpload",
      "Events": ["s3:ObjectCreated:*"],
      "Filter": {
        "Key": {
          "FilterRules": [{ "Name": "prefix", "Value": "documentos/" }]
        }
      }
    }
  ]
}
EOF
awslocal s3api put-bucket-notification-configuration \
  --bucket "$BUCKET_DOCUMENTOS" \
  --notification-configuration file:///tmp/notificacao-s3.json

# Cada fila aciona a sua Lambda, uma mensagem por vez (batch size 1)
awslocal lambda create-event-source-mapping \
  --function-name notificar \
  --event-source-arn "$ARN_FILA_NOTIFICACOES" \
  --batch-size 1 > /dev/null

awslocal lambda create-event-source-mapping \
  --function-name auditar \
  --event-source-arn "$ARN_FILA_AUDITORIA" \
  --batch-size 1 > /dev/null

awslocal lambda create-event-source-mapping \
  --function-name carimbarPdf \
  --event-source-arn "$ARN_FILA_ASSINATURAS" \
  --batch-size 1 > /dev/null


# -----------------------------------------------------------------------------
echo "==> API Gateway REST (id fixo: sgdlite)"
# -----------------------------------------------------------------------------
# A tag _custom_id_ faz o LocalStack usar o id "sgdlite" em vez de um aleatório,
# assim a URL da API é sempre a mesma.
API_ID=$(awslocal apigateway create-rest-api \
  --name sgd-lite \
  --tags '{"_custom_id_": "sgdlite"}' \
  --query id --output text)

# Recurso raiz "/" (criado junto com a API)
ID_RAIZ=$(awslocal apigateway get-resources \
  --rest-api-id "$API_ID" \
  --query "items[?path=='/'].id" --output text)

# Endereço que o API Gateway usa para chamar uma Lambda
uri_lambda() {
  echo "arn:aws:apigateway:${REGIAO}:lambda:path/2015-03-31/functions/arn:aws:lambda:${REGIAO}:${CONTA}:function:$1/invocations"
}

# Autorizador: antes das rotas protegidas, o API Gateway chama a Lambda
# autorizador com o cabeçalho Authorization. Cache 0 = valida o token toda vez.
# ATENÇÃO: no plano Hobby o LocalStack cria o autorizador, mas não o executa.
# Por isso cada Lambda também confere o token (usuarioDaRequisicao) e responde 401.
# Na AWS real (ou no plano Student) o autorizador barra antes de chamar a Lambda.
AUTORIZADOR_ID=$(awslocal apigateway create-authorizer \
  --rest-api-id "$API_ID" \
  --name autorizador \
  --type TOKEN \
  --authorizer-uri "$(uri_lambda autorizador)" \
  --identity-source method.request.header.Authorization \
  --authorizer-result-ttl-in-seconds 0 \
  --query id --output text)

# Cria um pedaço do caminho (ex.: "documentos" ou "{id}") e devolve o id dele.
# Uso: criar_recurso <idPai> <caminho>
criar_recurso() {
  awslocal apigateway create-resource \
    --rest-api-id "$API_ID" \
    --parent-id "$1" \
    --path-part "$2" \
    --query id --output text
}

# Liga um método HTTP de um recurso a uma Lambda.
# Uso: criar_rota <idRecurso> <metodo> <lambda> <publica|protegida>
criar_rota() {
  local recurso="$1"
  local metodo="$2"
  local lambda="$3"
  local acesso="$4"

  if [ "$acesso" = "publica" ]; then
    # Rota pública: não pede token (login e verificação)
    awslocal apigateway put-method \
      --rest-api-id "$API_ID" --resource-id "$recurso" --http-method "$metodo" \
      --authorization-type NONE > /dev/null
  else
    # Rota protegida: passa antes pelo autorizador
    awslocal apigateway put-method \
      --rest-api-id "$API_ID" --resource-id "$recurso" --http-method "$metodo" \
      --authorization-type CUSTOM --authorizer-id "$AUTORIZADOR_ID" > /dev/null
  fi

  # AWS_PROXY: a requisição inteira vai para a Lambda e a resposta dela volta como está.
  # O API Gateway sempre chama a Lambda com POST, seja qual for o método da rota.
  awslocal apigateway put-integration \
    --rest-api-id "$API_ID" --resource-id "$recurso" --http-method "$metodo" \
    --type AWS_PROXY \
    --integration-http-method POST \
    --uri "$(uri_lambda "$lambda")" > /dev/null
}

# Arquivos usados pelo OPTIONS de CORS (iguais para todos os recursos)
# MOCK: o próprio API Gateway responde, sem chamar Lambda
cat > /tmp/cors-mock.json <<'EOF'
{ "application/json": "{\"statusCode\": 200}" }
EOF
# Cabeçalhos que a resposta do OPTIONS pode ter...
cat > /tmp/cors-cabecalhos.json <<'EOF'
{
  "method.response.header.Access-Control-Allow-Origin": true,
  "method.response.header.Access-Control-Allow-Headers": true,
  "method.response.header.Access-Control-Allow-Methods": true
}
EOF
# ...e o valor de cada um (entre aspas simples = valor fixo)
cat > /tmp/cors-valores.json <<'EOF'
{
  "method.response.header.Access-Control-Allow-Origin": "'*'",
  "method.response.header.Access-Control-Allow-Headers": "'Content-Type,Authorization'",
  "method.response.header.Access-Control-Allow-Methods": "'GET,POST,OPTIONS'"
}
EOF

# CORS: antes de um POST com JSON ou com Authorization, o navegador manda um
# OPTIONS ("preflight") perguntando se pode. Este método responde que sim.
# Uso: liberar_cors <idRecurso>
liberar_cors() {
  local recurso="$1"

  awslocal apigateway put-method \
    --rest-api-id "$API_ID" --resource-id "$recurso" --http-method OPTIONS \
    --authorization-type NONE > /dev/null

  awslocal apigateway put-integration \
    --rest-api-id "$API_ID" --resource-id "$recurso" --http-method OPTIONS \
    --type MOCK \
    --request-templates file:///tmp/cors-mock.json > /dev/null

  awslocal apigateway put-method-response \
    --rest-api-id "$API_ID" --resource-id "$recurso" --http-method OPTIONS \
    --status-code 200 \
    --response-parameters file:///tmp/cors-cabecalhos.json > /dev/null

  awslocal apigateway put-integration-response \
    --rest-api-id "$API_ID" --resource-id "$recurso" --http-method OPTIONS \
    --status-code 200 \
    --response-parameters file:///tmp/cors-valores.json > /dev/null
}

# --- Rotas ---

# POST /login (pública)
ID_LOGIN=$(criar_recurso "$ID_RAIZ" login)
criar_rota "$ID_LOGIN" POST login publica
liberar_cors "$ID_LOGIN"

# POST /documentos
ID_DOCUMENTOS=$(criar_recurso "$ID_RAIZ" documentos)
criar_rota "$ID_DOCUMENTOS" POST criarDocumento protegida
liberar_cors "$ID_DOCUMENTOS"

# GET /documentos/{id}
ID_DOCUMENTO=$(criar_recurso "$ID_DOCUMENTOS" '{id}')
criar_rota "$ID_DOCUMENTO" GET obterDocumento protegida
liberar_cors "$ID_DOCUMENTO"

# GET /documentos/{id}/historico
ID_HISTORICO=$(criar_recurso "$ID_DOCUMENTO" historico)
criar_rota "$ID_HISTORICO" GET historico protegida
liberar_cors "$ID_HISTORICO"

# POST /documentos/{id}/tramitar
ID_TRAMITAR=$(criar_recurso "$ID_DOCUMENTO" tramitar)
criar_rota "$ID_TRAMITAR" POST tramitar protegida
liberar_cors "$ID_TRAMITAR"

# POST /documentos/{id}/assinar
ID_ASSINAR=$(criar_recurso "$ID_DOCUMENTO" assinar)
criar_rota "$ID_ASSINAR" POST assinar protegida
liberar_cors "$ID_ASSINAR"

# GET /setores (lista usada pelo frontend na tela de tramitar)
ID_SETORES=$(criar_recurso "$ID_RAIZ" setores)
criar_rota "$ID_SETORES" GET listarSetores protegida
liberar_cors "$ID_SETORES"

# GET /setores/{id}/caixa-entrada
# (/setores/{id} é só um pedaço do caminho: não tem método, então não precisa de CORS)
ID_SETOR=$(criar_recurso "$ID_SETORES" '{id}')
ID_CAIXA_ENTRADA=$(criar_recurso "$ID_SETOR" caixa-entrada)
criar_rota "$ID_CAIXA_ENTRADA" GET caixaEntrada protegida
liberar_cors "$ID_CAIXA_ENTRADA"

# GET /notificacoes
ID_NOTIFICACOES=$(criar_recurso "$ID_RAIZ" notificacoes)
criar_rota "$ID_NOTIFICACOES" GET listarNotificacoes protegida
liberar_cors "$ID_NOTIFICACOES"

# GET /verificacao/{codigo} (pública)
ID_VERIFICACAO=$(criar_recurso "$ID_RAIZ" verificacao)
ID_CODIGO=$(criar_recurso "$ID_VERIFICACAO" '{codigo}')
criar_rota "$ID_CODIGO" GET verificar publica
liberar_cors "$ID_CODIGO"

# POST /admin/setores e POST /admin/usuarios (a mesma Lambda administrar atende as duas)
ID_ADMIN=$(criar_recurso "$ID_RAIZ" admin)

ID_ADMIN_SETORES=$(criar_recurso "$ID_ADMIN" setores)
criar_rota "$ID_ADMIN_SETORES" POST administrar protegida
liberar_cors "$ID_ADMIN_SETORES"

ID_ADMIN_USUARIOS=$(criar_recurso "$ID_ADMIN" usuarios)
criar_rota "$ID_ADMIN_USUARIOS" POST administrar protegida
liberar_cors "$ID_ADMIN_USUARIOS"

# Erros gerados pelo próprio API Gateway (ex.: 401/403 do autorizador) também
# precisam do cabeçalho de CORS; sem ele o navegador esconde o erro real.
cat > /tmp/cors-erros.json <<'EOF'
{ "gatewayresponse.header.Access-Control-Allow-Origin": "'*'" }
EOF
awslocal apigateway put-gateway-response \
  --rest-api-id "$API_ID" \
  --response-type DEFAULT_4XX \
  --response-parameters file:///tmp/cors-erros.json > /dev/null
awslocal apigateway put-gateway-response \
  --rest-api-id "$API_ID" \
  --response-type DEFAULT_5XX \
  --response-parameters file:///tmp/cors-erros.json > /dev/null

# Publica a API no estágio "dev" (sem deployment as rotas não respondem)
awslocal apigateway create-deployment \
  --rest-api-id "$API_ID" \
  --stage-name dev > /dev/null


# -----------------------------------------------------------------------------
echo "==> Dados de teste: 3 setores e 4 usuários"
# -----------------------------------------------------------------------------
# Formato do DynamoDB: cada valor vai com o tipo ("S" = texto).
# Aspas simples por fora: o hash bcrypt tem "$", que o bash trocaria por variável.

awslocal dynamodb put-item --table-name Setores --item \
  '{"setorId": {"S": "protocolo"}, "nome": {"S": "Protocolo Geral"}, "sigla": {"S": "PROT"}}'
awslocal dynamodb put-item --table-name Setores --item \
  '{"setorId": {"S": "juridico"}, "nome": {"S": "Assessoria Jurídica"}, "sigla": {"S": "JUR"}}'
awslocal dynamodb put-item --table-name Setores --item \
  '{"setorId": {"S": "gabinete"}, "nome": {"S": "Gabinete"}, "sigla": {"S": "GAB"}}'

# Senha de todos: senha123 (guardada só como hash bcrypt)
awslocal dynamodb put-item --table-name Usuarios --item '{
  "usuarioId": {"S": "u-admin"},
  "nome": {"S": "Administrador"},
  "email": {"S": "admin@sgd.local"},
  "senhaHash": {"S": "$2a$10$4PCSSqVfOvtccW91/FfmCeEIBKTtReWB6Bb6wAJOSeQ2ASJSrOsRm"},
  "setorId": {"S": "gabinete"},
  "perfil": {"S": "ADMIN"}
}'
awslocal dynamodb put-item --table-name Usuarios --item '{
  "usuarioId": {"S": "u-ana"},
  "nome": {"S": "Ana Souza"},
  "email": {"S": "ana@sgd.local"},
  "senhaHash": {"S": "$2a$10$4PCSSqVfOvtccW91/FfmCeEIBKTtReWB6Bb6wAJOSeQ2ASJSrOsRm"},
  "setorId": {"S": "protocolo"},
  "perfil": {"S": "SERVIDOR"}
}'
awslocal dynamodb put-item --table-name Usuarios --item '{
  "usuarioId": {"S": "u-bruno"},
  "nome": {"S": "Bruno Lima"},
  "email": {"S": "bruno@sgd.local"},
  "senhaHash": {"S": "$2a$10$4PCSSqVfOvtccW91/FfmCeEIBKTtReWB6Bb6wAJOSeQ2ASJSrOsRm"},
  "setorId": {"S": "juridico"},
  "perfil": {"S": "SERVIDOR"}
}'
awslocal dynamodb put-item --table-name Usuarios --item '{
  "usuarioId": {"S": "u-carla"},
  "nome": {"S": "Carla Mendes"},
  "email": {"S": "carla@sgd.local"},
  "senhaHash": {"S": "$2a$10$4PCSSqVfOvtccW91/FfmCeEIBKTtReWB6Bb6wAJOSeQ2ASJSrOsRm"},
  "setorId": {"S": "gabinete"},
  "perfil": {"S": "SERVIDOR"}
}'


# -----------------------------------------------------------------------------
echo "==> Aquecendo as Lambdas (evita a demora no primeiro acesso)"
# -----------------------------------------------------------------------------
# A primeira chamada de cada Lambda cria o container dela (cold start), o que
# pode levar vários segundos. Chamamos cada uma uma vez agora, com um evento
# "vazio" que não altera nada: as da API respondem 401 (sem token) e as das
# filas recebem uma lista de mensagens vazia. O "&" chama todas ao mesmo tempo
# e o "wait" espera todas terminarem.
echo '{"pathParameters": {"id": "aquecimento", "codigo": "aquecimento"}}' > /tmp/evento-api.json
echo '{"Records": []}' > /tmp/evento-fila.json

for nome in login criarDocumento obterDocumento historico tramitar assinar \
            listarSetores caixaEntrada listarNotificacoes verificar administrar; do
  awslocal lambda invoke --function-name "$nome" \
    --payload file:///tmp/evento-api.json /tmp/saida-"$nome".json > /dev/null &
done
for nome in processarUpload carimbarPdf notificar auditar; do
  awslocal lambda invoke --function-name "$nome" \
    --payload file:///tmp/evento-fila.json /tmp/saida-"$nome".json > /dev/null &
done
wait


# -----------------------------------------------------------------------------
# Resumo
# -----------------------------------------------------------------------------
cat <<EOF

=====================================================================
 SGD Lite pronto!
---------------------------------------------------------------------
 Frontend: http://localhost:4566/${BUCKET_FRONTEND}/index.html
 API:      http://${API_ID}.execute-api.localhost.localstack.cloud:4566/dev
           (alternativa: http://localhost:4566/_aws/execute-api/${API_ID}/dev)
 E-mails:  http://localhost:4566/_aws/ses
---------------------------------------------------------------------
 Logins de teste (senha de todos: senha123)
   admin@sgd.local   Administrador   Gabinete     ADMIN
   ana@sgd.local     Ana Souza       Protocolo    SERVIDOR
   bruno@sgd.local   Bruno Lima      Jurídico     SERVIDOR
   carla@sgd.local   Carla Mendes    Gabinete     SERVIDOR
=====================================================================
EOF
