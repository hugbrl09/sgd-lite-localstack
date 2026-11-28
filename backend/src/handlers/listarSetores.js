// GET /setores
// Lista todos os setores (o frontend usa para escolher o destino da tramitação).
const { ScanCommand } = require('@aws-sdk/lib-dynamodb');
const { db } = require('../lib/aws');
const { resposta } = require('../lib/http');
const { usuarioDaRequisicao } = require('../lib/token');

exports.handler = async (event) => {
  const usuario = usuarioDaRequisicao(event);
  if (!usuario) return resposta(401, { erro: 'Faça login novamente' });

  // Scan lê a tabela inteira. Aqui não tem problema porque há poucos setores.
  const resultado = await db.send(new ScanCommand({ TableName: 'Setores' }));
  const setores = resultado.Items.sort((a, b) => a.nome.localeCompare(b.nome));

  return resposta(200, { setores });
};
