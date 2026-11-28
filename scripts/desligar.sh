#!/bin/bash
# Desliga o SGD Lite sem deixar nada rodando. Uso: ./scripts/desligar.sh
#
# Por que não basta o "docker compose down"?
# Os containers das Lambdas são criados pelo próprio LocalStack (pelo docker.sock),
# fora do docker-compose. Ao desligar, o LocalStack não termina de apagá-los,
# e eles continuariam rodando no Docker.
cd "$(dirname "$0")/.." || exit 1

echo "==> Desligando o LocalStack"
docker compose down

echo "==> Apagando os containers das Lambdas que sobraram"
SOBRAS=$(docker ps -aq --filter "name=localstack-main-lambda")
if [ -n "$SOBRAS" ]; then
  docker rm -f $SOBRAS > /dev/null
fi

# Agora que nenhum container usa a rede do projeto, o "down" consegue apagá-la
echo "==> Apagando a rede do projeto"
docker compose down > /dev/null 2>&1

echo "Pronto: nada do SGD Lite ficou rodando."
