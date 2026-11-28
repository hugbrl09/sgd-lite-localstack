// POST /documentos/{id}/tramitar
// Envia o documento do setor atual para outro setor, com um despacho.
const { GetCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { randomUUID } = require('crypto');
const { db } = require('../lib/aws');
const { resposta, lerCorpo } = require('../lib/http');
const { usuarioDaRequisicao } = require('../lib/token');
const { publicarEvento } = require('../lib/eventos');

exports.handler = async (event) => {
  const usuario = usuarioDaRequisicao(event);
  if (!usuario) return resposta(401, { erro: 'Faça login novamente' });

  const docId = event.pathParameters.id;
  const { setorDestino, despacho } = lerCorpo(event);

  const resultado = await db.send(new GetCommand({
    TableName: 'Documentos',
    Key: { docId },
  }));
  const documento = resultado.Item;
  if (!documento) return resposta(404, { erro: 'Documento não encontrado' });

  if (documento.status !== 'ATIVO') {
    return resposta(409, { erro: 'O documento ainda não recebeu o arquivo PDF' });
  }

  // Só quem está no setor onde o documento está pode tramitá-lo
  if (documento.setorAtual !== usuario.setorId) {
    return resposta(403, { erro: 'O documento não está no seu setor' });
  }

  if (!setorDestino || !despacho) {
    return resposta(400, { erro: 'Informe o setor de destino e o despacho' });
  }
  if (setorDestino === documento.setorAtual) {
    return resposta(400, { erro: 'O documento já está nesse setor' });
  }

  const setor = await db.send(new GetCommand({
    TableName: 'Setores',
    Key: { setorId: setorDestino },
  }));
  if (!setor.Item) return resposta(400, { erro: 'Setor de destino não encontrado' });

  const setorOrigem = documento.setorAtual;
  const agora = new Date().toISOString();

  // Transação: as duas gravações acontecem juntas ou nenhuma acontece.
  try {
    await db.send(new TransactWriteCommand({
      TransactItems: [
        {
          // 1) Registra a tramitação no histórico (tabela só de inserção)
          Put: {
            TableName: 'Tramitacoes',
            Item: {
              docId,
              dataHoraId: `${agora}#${randomUUID()}`,
              tipo: 'TRAMITACAO',
              setorOrigem,
              setorDestino,
              usuarioId: usuario.usuarioId,
              usuarioNome: usuario.nome,
              despacho,
              dataHora: agora,
            },
          },
        },
        {
          // 2) Move o documento para o setor de destino.
          // A condição evita que duas pessoas tramitem ao mesmo tempo:
          // se outra pessoa já moveu o documento, setorAtual mudou e a transação falha.
          Update: {
            TableName: 'Documentos',
            Key: { docId },
            UpdateExpression: 'SET setorAtual = :destino, atualizadoEm = :agora',
            ConditionExpression: 'setorAtual = :origem',
            ExpressionAttributeValues: {
              ':destino': setorDestino,
              ':agora': agora,
              ':origem': setorOrigem,
            },
          },
        },
      ],
    }));
  } catch (erro) {
    if (erro.name === 'TransactionCanceledException') {
      return resposta(409, { erro: 'O documento já foi tramitado por outra pessoa' });
    }
    throw erro;
  }

  // Avisa o resto do sistema (notificar e auditar) pelo tópico SNS
  await publicarEvento({
    tipo: 'DocumentoTramitado',
    docId,
    usuarioId: usuario.usuarioId,
    dados: {
      titulo: documento.titulo,
      setorOrigem,
      setorDestino,
      despacho,
      usuarioNome: usuario.nome,
    },
  });

  return resposta(200, { mensagem: 'Documento tramitado com sucesso', setorAtual: setorDestino });
};
