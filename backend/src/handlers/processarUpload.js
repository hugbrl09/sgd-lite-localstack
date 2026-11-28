// Lambda processarUpload — acionada pelo S3 (evento s3:ObjectCreated) quando
// um PDF chega ao bucket sgd-documentos, na pasta documentos/.
// Calcula o hash do arquivo, ativa o documento, grava a primeira entrada da
// linha do tempo e publica o evento DocumentoCriado.
const crypto = require('crypto');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { UpdateCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { db, s3 } = require('../lib/aws');
const { publicarEvento } = require('../lib/eventos');

exports.handler = async (event) => {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    // O S3 manda o nome do arquivo codificado como URL (espaço vira "+")
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
    // "documentos/<docId>.pdf" -> "<docId>"
    const docId = key.replace('documentos/', '').replace('.pdf', '');

    // Baixa o arquivo e calcula o hash SHA-256 (a "impressão digital" do PDF)
    const arquivo = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const bytes = await arquivo.Body.transformToByteArray();
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    const agora = new Date().toISOString();

    // Ativa o documento, mas só se ele ainda estava esperando o arquivo.
    // IDEMPOTÊNCIA: quando a carimbarPdf salva a versão assinada no mesmo
    // arquivo, o S3 gera outro evento de upload. Nesse caso o documento já
    // está ATIVO, a condição falha e o evento é ignorado.
    let documento;
    try {
      const resultado = await db.send(new UpdateCommand({
        TableName: 'Documentos',
        Key: { docId },
        UpdateExpression: 'SET #status = :ativo, hashAtual = :hash, atualizadoEm = :agora',
        ConditionExpression: '#status = :aguardando',
        ExpressionAttributeNames: { '#status': 'status' }, // "status" é palavra reservada do DynamoDB
        ExpressionAttributeValues: {
          ':ativo': 'ATIVO',
          ':aguardando': 'AGUARDANDO_ARQUIVO',
          ':hash': hash,
          ':agora': agora,
        },
        ReturnValues: 'ALL_NEW', // devolve o documento já atualizado
      }));
      documento = resultado.Attributes;
    } catch (erro) {
      if (erro.name === 'ConditionalCheckFailedException') {
        console.log(`Documento ${docId} não está aguardando arquivo; evento ignorado.`);
        continue;
      }
      throw erro; // erro inesperado: deixa estourar para a Lambda tentar de novo
    }

    // Primeira entrada da linha do tempo (a tabela Tramitacoes só recebe inserções)
    await db.send(new PutCommand({
      TableName: 'Tramitacoes',
      Item: {
        docId,
        dataHoraId: `${agora}#${crypto.randomUUID()}`,
        tipo: 'CRIACAO',
        setorOrigem: null, // na criação o documento não veio de nenhum setor
        setorDestino: documento.setorAtual,
        usuarioId: documento.criadoPor,
        usuarioNome: documento.criadoPorNome,
        despacho: 'Documento criado',
        dataHora: agora,
      },
    }));

    // Avisa o resto do sistema (a fila de auditoria recebe este evento)
    await publicarEvento({
      tipo: 'DocumentoCriado',
      docId,
      usuarioId: documento.criadoPor,
      dados: { titulo: documento.titulo, setorId: documento.setorAtual, hash },
    });

    console.log(`Documento ${docId} ativado. Hash: ${hash}`);
  }
};
