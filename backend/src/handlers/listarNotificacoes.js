// GET /notificacoes
// Lista as notificações do usuário logado (gravadas pela Lambda notificar).
const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { db } = require('../lib/aws');
const { resposta } = require('../lib/http');
const { usuarioDaRequisicao } = require('../lib/token');

exports.handler = async (event) => {
  const usuario = usuarioDaRequisicao(event);
  if (!usuario) return resposta(401, { erro: 'Faça login novamente' });

  // A chave de ordenação é dataHora: ScanIndexForward false traz as mais recentes primeiro
  const resultado = await db.send(new QueryCommand({
    TableName: 'Notificacoes',
    KeyConditionExpression: 'usuarioId = :usuarioId',
    ExpressionAttributeValues: { ':usuarioId': usuario.usuarioId },
    ScanIndexForward: false,
    Limit: 50, // só as 50 últimas
  }));

  return resposta(200, { notificacoes: resultado.Items });
};
