// Endereço da API REST criada no API Gateway do LocalStack.
// Formato: http://<id-da-api>.execute-api.localhost.localstack.cloud:4566/<estágio>
// - "sgdlite" é o id fixo da API, definido pela tag _custom_id_ no infra/init-aws.sh;
// - "dev" é o estágio (stage) em que a API foi publicada.
// O nome *.localhost.localstack.cloud aponta para 127.0.0.1, ou seja, para o LocalStack local.
const API_URL = 'http://sgdlite.execute-api.localhost.localstack.cloud:4566/dev';
