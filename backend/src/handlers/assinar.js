// POST /documentos/{id}/assinar
// Registra o pedido de assinatura e manda para a fila. O carimbo no PDF é feito
// depois pela Lambda carimbarPdf, então respondemos 202 (Aceito) sem esperar.
const { GetCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { SendMessageCommand } = require('@aws-sdk/client-sqs');
const { randomBytes } = require('crypto');
const { db, sqs } = require('../lib/aws');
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

  if (documento.status !== 'ATIVO') {
    return resposta(409, { erro: 'O documento ainda não recebeu o arquivo PDF' });
  }

  // Só quem está no setor onde o documento está pode assiná-lo
  if (documento.setorAtual !== usuario.setorId) {
    return resposta(403, { erro: 'O documento não está no seu setor' });
  }

  // Código de 8 caracteres hexadecimais (ex.: A1B2C3D4) usado na verificação pública
  const codigoVerificacao = randomBytes(4).toString('hex').toUpperCase();

  try {
    await db.send(new PutCommand({
      TableName: 'Assinaturas',
      Item: {
        docId,
        usuarioId: usuario.usuarioId,
        usuarioNome: usuario.nome,
        setorId: usuario.setorId,
        status: 'PENDENTE',
        dataHora: new Date().toISOString(),
        codigoVerificacao,
        hashAssinado: null, // preenchido pela carimbarPdf
        versaoS3: null, // preenchido pela carimbarPdf
      },
      // A chave é docId + usuarioId: se o item já existe, a pessoa já assinou.
      // A condição impede a segunda assinatura.
      ConditionExpression: 'attribute_not_exists(docId)',
    }));
  } catch (erro) {
    if (erro.name === 'ConditionalCheckFailedException') {
      return resposta(409, { erro: 'Você já assinou este documento' });
    }
    throw erro;
  }

  // Fila FIFO agrupada por documento: assinaturas do mesmo documento são
  // carimbadas uma de cada vez, e uma não sobrescreve o carimbo da outra.
  await sqs.send(new SendMessageCommand({
    QueueUrl: process.env.FILA_ASSINATURAS_URL,
    MessageBody: JSON.stringify({ docId, usuarioId: usuario.usuarioId }),
    MessageGroupId: docId,
    MessageDeduplicationId: `${docId}-${usuario.usuarioId}`,
  }));

  return resposta(202, {
    mensagem: 'Assinatura registrada. O PDF carimbado fica pronto em alguns segundos.',
    codigoVerificacao,
    status: 'PENDENTE',
  });
};
