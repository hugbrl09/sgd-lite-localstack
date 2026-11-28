// GET /documentos/{id}/historico
// Monta a linha do tempo do documento: tramitações + assinaturas, em ordem de data.
const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { db } = require('../lib/aws');
const { resposta } = require('../lib/http');
const { usuarioDaRequisicao } = require('../lib/token');

exports.handler = async (event) => {
  const usuario = usuarioDaRequisicao(event);
  if (!usuario) return resposta(401, { erro: 'Faça login novamente' });

  const docId = event.pathParameters.id;

  // Uma consulta em cada tabela pela chave de partição docId
  const tramitacoes = await db.send(new QueryCommand({
    TableName: 'Tramitacoes',
    KeyConditionExpression: 'docId = :docId',
    ExpressionAttributeValues: { ':docId': docId },
  }));
  const assinaturas = await db.send(new QueryCommand({
    TableName: 'Assinaturas',
    KeyConditionExpression: 'docId = :docId',
    ExpressionAttributeValues: { ':docId': docId },
  }));

  // Junta as duas listas num formato único para o frontend
  const linhaDoTempo = [];
  for (const t of tramitacoes.Items) {
    linhaDoTempo.push({
      tipo: t.tipo, // CRIACAO ou TRAMITACAO
      dataHora: t.dataHora,
      setorOrigem: t.setorOrigem,
      setorDestino: t.setorDestino,
      usuarioNome: t.usuarioNome,
      despacho: t.despacho,
    });
  }
  for (const a of assinaturas.Items) {
    linhaDoTempo.push({
      tipo: 'ASSINATURA',
      dataHora: a.dataHora,
      usuarioNome: a.usuarioNome,
      setorId: a.setorId,
      status: a.status,
      codigoVerificacao: a.codigoVerificacao,
    });
  }

  // Datas no formato ISO podem ser comparadas como texto
  linhaDoTempo.sort((a, b) => a.dataHora.localeCompare(b.dataHora));

  return resposta(200, { linhaDoTempo });
};
