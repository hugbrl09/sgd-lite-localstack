#!/bin/sh
# Gera o pacote único das Lambdas: build/lambdas.zip
#
# Roda DENTRO do container node:22-alpine (serviço "empacotar-lambdas" do docker-compose):
#   /app   -> pasta backend do projeto (somente leitura)
#   /build -> pasta build do projeto (onde o zip é salvo)
#
# Todas as 16 Lambdas usam este mesmo zip; o que muda é o handler de cada uma.
set -e   # para no primeiro erro

echo "==> Instalando o programa zip..."
apk add --no-cache zip > /dev/null

echo "==> Copiando o código do backend para uma pasta temporária..."
# Copiamos só o necessário. O node_modules da sua máquina NÃO entra:
# ele pode ter sido instalado no Windows, e a Lambda roda em Linux.
PASTA=/tmp/lambdas
rm -rf "$PASTA"
mkdir -p "$PASTA"
cp /app/package.json /app/package-lock.json "$PASTA"/
cp -r /app/src "$PASTA"/src

echo "==> Instalando as dependências de produção (npm ci)..."
cd "$PASTA"
npm ci --omit=dev --no-audit --no-fund

echo "==> Gerando build/lambdas.zip..."
# Apaga o zip antigo: o comando zip só acrescenta arquivos e deixaria lixo de versões anteriores
rm -f /build/lambdas.zip
# package.json, src/ e node_modules/ ficam na raiz do zip (o handler é src/handlers/<nome>.handler)
zip -r -q /build/lambdas.zip package.json src node_modules

TAMANHO=$(du -h /build/lambdas.zip | cut -f1)
echo "==> Pronto: build/lambdas.zip criado ($TAMANHO)"
