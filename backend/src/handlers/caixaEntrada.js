// GET /setores/{id}/caixa-entrada
// Lista os documentos que estão no setor, dos mais recentes para os mais antigos.
const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { db } = require('../lib/aws');
const { resposta } = require('../lib/http');
const { usuarioDaRequisicao } = require('../lib/token');

exports.handler = async (event) => {
  const usuario = usuarioDaRequisicao(event);
  if (!usuario) return resposta(401, { erro: 'Faça login novamente' });

  // Cada usuário só vê a caixa de entrada do próprio setor
  const setorId = event.pathParameters.id;
  if (setorId !== usuario.setorId) {
    return resposta(403, { erro: 'Você só pode ver a caixa de entrada do seu setor' });
  }

  // O índice porSetor tem setorAtual como chave e atualizadoEm como ordenação
  const resultado = await db.send(new QueryCommand({
    TableName: 'Documentos',
    IndexName: 'porSetor',
    KeyConditionExpression: 'setorAtual = :setor',
    ExpressionAttributeValues: { ':setor': setorId },
    ScanIndexForward: false, // ordem decrescente: mais recentes primeiro
  }));

  return resposta(200, { documentos: resultado.Items });
};
