// Lambda auditar — consome a fila auditoria (recebe TODOS os eventos do SNS).
// Grava um log de auditoria para cada evento. A tabela Auditoria só recebe
// inserções: nenhum log é alterado ou apagado (rastreabilidade).
//
// MENOR PRIVILÉGIO: esta Lambda usa o papel IAM "sgd-auditar", que só permite
// dynamodb:PutItem na tabela Auditoria. Mesmo que o código tivesse um erro,
// ela não conseguiria alterar (UpdateItem) nem apagar (DeleteItem) um log.
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { db } = require('../lib/aws');

exports.handler = async (event) => {
  for (const record of event.Records) {
    // Entrega "raw" do SNS: o corpo da mensagem já é o próprio evento
    const evento = JSON.parse(record.body);

    try {
      await db.send(new PutCommand({
        TableName: 'Auditoria',
        Item: {
          docId: evento.docId,
          // A chave usa o eventoId, que é único para cada evento publicado
          dataHoraEventoId: `${evento.dataHora}#${evento.eventoId}`,
          eventoId: evento.eventoId,
          tipoEvento: evento.tipo,
          usuarioId: evento.usuarioId,
          dataHora: evento.dataHora,
          detalhes: evento.dados,
        },
        // IDEMPOTÊNCIA: só grava se ainda não existe um log com esta chave.
        // Se o SQS entregar a mesma mensagem duas vezes, a segunda gravação é
        // recusada. Sem a condição, o PutItem substituiria o log já gravado.
        ConditionExpression: 'attribute_not_exists(docId)',
      }));
    } catch (erro) {
      if (erro.name === 'ConditionalCheckFailedException') {
        console.log(`Evento ${evento.eventoId} já estava auditado; entrega repetida ignorada.`);
        continue;
      }
      // Erro inesperado: estoura para a mensagem voltar à fila (e ir para a DLQ após 3 tentativas)
      throw erro;
    }

    console.log(`Evento ${evento.eventoId} (${evento.tipo}) auditado.`);
  }
};
