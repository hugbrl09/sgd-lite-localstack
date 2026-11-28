// GET /documentos/{id}
// Devolve os dados do documento e, se o usuário tiver permissão, um link de download.
const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { db, s3Publico } = require('../lib/aws');
const { resposta } = require('../lib/http');
const { usuarioDaRequisicao } = require('../lib/token');

exports.handler = async (event) => {
  const usuario = usuarioDaRequisicao(event);
  if (!usuario) return resposta(401, { erro: 'Faça login novamente' });

  const docId = event.pathParameters.id;
  const resultado = await db.send(new GetCommand({
    TableName: 'Documentos',
    Key: { docId },
  }));
  const documento = resultado.Item;
  if (!documento) return resposta(404, { erro: 'Documento não encontrado' });

  // O bucket é privado: o link de download só é gerado para quem é do setor
  // onde o documento está, e só depois que o PDF já foi enviado (ATIVO).
  let urlDownload = null;
  if (documento.setorAtual === usuario.setorId && documento.status === 'ATIVO') {
    // Sem VersionId o S3 entrega a versão mais recente (a última assinada)
    urlDownload = await getSignedUrl(s3Publico, new GetObjectCommand({
      Bucket: process.env.BUCKET_DOCUMENTOS,
      Key: documento.s3Key,
    }), { expiresIn: 300 });
  }

  return resposta(200, { documento, urlDownload });
};
