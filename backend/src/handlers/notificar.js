// Lambda notificar — consome a fila notificacoes.
// Avisa os usuários do setor interessado: grava uma notificação no DynamoDB
// (aparece no sistema) e envia um e-mail pelo SES.
//
// TOLERÂNCIA A FALHAS: esta Lambda NÃO captura erros inesperados. Se algo
// falhar (DynamoDB ou SES fora do ar, por exemplo), o erro estoura, a mensagem
// volta para a fila e é entregue de novo. Depois de 3 tentativas
// (maxReceiveCount), o SQS move a mensagem para a DLQ notificacoes-dlq, onde
// ela pode ser analisada e reprocessada. A tramitação, que já terminou, não é afetada.
const { QueryCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { SendEmailCommand } = require('@aws-sdk/client-ses');
const { db, ses } = require('../lib/aws');

exports.handler = async (event) => {
  for (const record of event.Records) {
    // Entrega "raw" do SNS: o corpo da mensagem já é o próprio evento
    const evento = JSON.parse(record.body);
    const { titulo } = evento.dados;

    // Descobre qual setor avisar e monta a mensagem
    let setorId;
    let mensagem;
    if (evento.tipo === 'DocumentoTramitado') {
      setorId = evento.dados.setorDestino;
      mensagem = `O documento "${titulo}" chegou ao seu setor`;
    } else if (evento.tipo === 'DocumentoAssinado') {
      setorId = evento.dados.setorId;
      mensagem = `O documento "${titulo}" foi assinado por ${evento.dados.usuarioNome}`;
    } else {
      // O filtro da inscrição no SNS já barra os outros tipos; isto é só por garantia
      console.log(`Tipo de evento ${evento.tipo} não gera notificação.`);
      continue;
    }

    // Usuários do setor, pelo índice porSetor da tabela Usuarios
    const { Items: usuarios } = await db.send(new QueryCommand({
      TableName: 'Usuarios',
      IndexName: 'porSetor',
      KeyConditionExpression: 'setorId = :setorId',
      ExpressionAttributeValues: { ':setorId': setorId },
    }));

    for (const usuario of usuarios) {
      // Quem gerou o evento não precisa ser avisado do que ele mesmo fez
      if (usuario.usuarioId === evento.usuarioId) continue;

      // A data do evento é a chave de ordenação: se o SQS entregar a mesma
      // mensagem duas vezes, a notificação é sobrescrita em vez de duplicada.
      await db.send(new PutCommand({
        TableName: 'Notificacoes',
        Item: {
          usuarioId: usuario.usuarioId,
          dataHora: evento.dataHora,
          docId: evento.docId,
          mensagem,
          lida: false,
        },
      }));

      // No LocalStack o e-mail não chega a uma caixa real: fica em http://localhost:4566/_aws/ses
      await ses.send(new SendEmailCommand({
        Source: process.env.EMAIL_REMETENTE,
        Destination: { ToAddresses: [usuario.email] },
        Message: {
          Subject: { Data: `SGD Lite: ${mensagem}`, Charset: 'UTF-8' },
          Body: {
            Text: {
              Data: `Olá, ${usuario.nome}.\n\n${mensagem}.\n\nAcesse o SGD Lite para ver os detalhes.`,
              Charset: 'UTF-8',
            },
          },
        },
      }));
    }

    console.log(`Evento ${evento.eventoId}: setor ${setorId} notificado.`);
  }
};
