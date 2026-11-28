// Clientes da AWS usados por todas as Lambdas.
// O SDK da AWS (v3) já vem instalado no runtime nodejs22.x da Lambda,
// por isso ele não aparece no package.json.
//
// Dentro do LocalStack, a variável AWS_ENDPOINT_URL é preenchida
// automaticamente, e o SDK passa a falar com o LocalStack em vez da AWS real.
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { S3Client } = require('@aws-sdk/client-s3');
const { SNSClient } = require('@aws-sdk/client-sns');
const { SQSClient } = require('@aws-sdk/client-sqs');
const { SESClient } = require('@aws-sdk/client-ses');

const config = {
  region: process.env.AWS_REGION || 'us-east-1',
  endpoint: process.env.AWS_ENDPOINT_URL,
};

// DocumentClient: permite gravar e ler objetos JavaScript comuns no DynamoDB
const db = DynamoDBDocumentClient.from(new DynamoDBClient(config));

// forcePathStyle: endereço no formato http://host/bucket/arquivo (padrão do LocalStack)
const s3 = new S3Client({ ...config, forcePathStyle: true });

// Cliente usado só para gerar URLs pré-assinadas.
// A URL vai para o NAVEGADOR, então precisa de um endereço que o navegador alcance.
// requestChecksumCalculation: sem isso o SDK põe na URL o checksum de um
// arquivo vazio, e o S3 recusa o PDF enviado pelo navegador.
const s3Publico = new S3Client({
  ...config,
  endpoint: process.env.S3_ENDPOINT_PUBLICO || config.endpoint,
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
});

const sns = new SNSClient(config);
const sqs = new SQSClient(config);
const ses = new SESClient(config);

module.exports = { db, s3, s3Publico, sns, sqs, ses };
