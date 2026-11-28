// Publica eventos no tópico SNS "eventos-documento".
// Quem publica não sabe quem vai consumir: o SNS entrega o evento
// para todas as filas inscritas (fan-out).
const { PublishCommand } = require('@aws-sdk/client-sns');
const { randomUUID } = require('crypto');
const { sns } = require('./aws');

async function publicarEvento({ tipo, docId, usuarioId, dados }) {
  const evento = {
    eventoId: randomUUID(), // usado pela Lambda auditar para não duplicar o log
    tipo, // DocumentoCriado | DocumentoTramitado | DocumentoAssinado
    dataHora: new Date().toISOString(),
    docId,
    usuarioId,
    dados,
  };

  await sns.send(new PublishCommand({
    TopicArn: process.env.TOPICO_EVENTOS_ARN,
    Message: JSON.stringify(evento),
    // O atributo "tipo" é usado pelo filtro da inscrição da fila notificacoes
    MessageAttributes: {
      tipo: { DataType: 'String', StringValue: tipo },
    },
  }));

  return evento;
}

module.exports = { publicarEvento };
