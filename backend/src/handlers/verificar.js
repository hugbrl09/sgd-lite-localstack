// GET /verificacao/{codigo} (rota PÚBLICA, sem login)
// Qualquer pessoa confere se uma assinatura existe a partir do código de verificação.
const { QueryCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');
const { db } = require('../lib/aws');
const { resposta } = require('../lib/http');

exports.handler = async (event) => {
  // Os códigos são gravados em maiúsculas; aceita o que a pessoa digitar
  const codigo = event.pathParameters.codigo.toUpperCase();

  // Busca a assinatura pelo código usando o índice (GSI) porCodigo
  const resultado = await db.send(new QueryCommand({
    TableName: 'Assinaturas',
    IndexName: 'porCodigo',
    KeyConditionExpression: 'codigoVerificacao = :codigo',
    ExpressionAttributeValues: { ':codigo': codigo },
  }));
  const assinatura = resultado.Items[0];
  if (!assinatura) return resposta(404, { erro: 'Código de verificação não encontrado' });

  const doc = await db.send(new GetCommand({
    TableName: 'Documentos',
    Key: { docId: assinatura.docId },
  }));
  const documento = doc.Item;
  if (!documento) return resposta(404, { erro: 'Documento não encontrado' });

  // Rota pública: devolve só o necessário para conferir a autenticidade.
  // Nunca o conteúdo do PDF nem o caminho dele no S3 (s3Key).
  return resposta(200, {
    codigoVerificacao: assinatura.codigoVerificacao,
    documento: {
      docId: documento.docId,
      titulo: documento.titulo,
      tipo: documento.tipo,
      hashAtual: documento.hashAtual,
    },
    assinatura: {
      usuarioNome: assinatura.usuarioNome,
      setorId: assinatura.setorId,
      dataHora: assinatura.dataHora,
      status: assinatura.status,
      hashAssinado: assinatura.hashAssinado,
    },
  });
};
