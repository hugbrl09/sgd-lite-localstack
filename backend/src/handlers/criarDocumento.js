// POST /documentos
// Cria o registro do documento e devolve uma URL para o navegador enviar o PDF
// direto ao S3 (o arquivo não passa pelo API Gateway nem pela Lambda).
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { randomUUID } = require('crypto');
const { db, s3Publico } = require('../lib/aws');
const { resposta, lerCorpo } = require('../lib/http');
const { usuarioDaRequisicao } = require('../lib/token');

exports.handler = async (event) => {
  const usuario = usuarioDaRequisicao(event);
  if (!usuario) return resposta(401, { erro: 'Faça login novamente' });

  const { titulo, tipo } = lerCorpo(event);
  if (!titulo || !tipo) {
    return resposta(400, { erro: 'Informe o título e o tipo do documento' });
  }

  const docId = randomUUID();
  const agora = new Date().toISOString();
  const documento = {
    docId,
    titulo,
    tipo,
    s3Key: `documentos/${docId}.pdf`,
    setorAtual: usuario.setorId, // o documento nasce no setor de quem criou
    // Fica aguardando até o PDF chegar ao S3; a Lambda processarUpload
    // calcula o hash e muda o status para ATIVO.
    status: 'AGUARDANDO_ARQUIVO',
    hashAtual: null,
    criadoPor: usuario.usuarioId,
    criadoPorNome: usuario.nome,
    criadoEm: agora,
    atualizadoEm: agora,
  };
  await db.send(new PutCommand({ TableName: 'Documentos', Item: documento }));

  // URL pré-assinada de envio (PUT), válida por 5 minutos.
  // O navegador precisa mandar o cabeçalho Content-Type: application/pdf.
  const urlUpload = await getSignedUrl(s3Publico, new PutObjectCommand({
    Bucket: process.env.BUCKET_DOCUMENTOS,
    Key: documento.s3Key,
    ContentType: 'application/pdf',
  }), { expiresIn: 300 });

  return resposta(201, { docId, urlUpload });
};
