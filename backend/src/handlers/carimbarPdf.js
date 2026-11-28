// Lambda carimbarPdf — consome a fila assinaturas.fifo.
// Para cada pedido de assinatura: baixa o PDF, aplica o carimbo (nome, setor,
// data e hora, código de verificação e QR code), salva a nova versão no S3,
// marca a assinatura como CONCLUIDA e publica o evento DocumentoAssinado.
//
// A fila é FIFO e agrupada pelo docId (MessageGroupId). Enquanto uma mensagem
// de um documento está sendo processada, a próxima do MESMO documento espera.
// Assim duas assinaturas do mesmo documento nunca são carimbadas ao mesmo
// tempo, e uma não sobrescreve o carimbo da outra.
const crypto = require('crypto');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const QRCode = require('qrcode');
const { GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const { GetCommand, QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { db, s3 } = require('../lib/aws');
const { publicarEvento } = require('../lib/eventos');

// Desenha o carimbo na parte de baixo da última página e devolve os bytes do novo PDF.
// Função "pura" (não usa a AWS), por isso dá para testar no computador.
// posicao = quantas assinaturas o documento já tem: cada carimbo sobe 70pt,
// para um não ficar em cima do outro.
async function carimbar(pdfBytes, { nome, setor, dataHora, codigo, urlVerificacao, posicao }) {
  const pdf = await PDFDocument.load(pdfBytes);
  const fonte = await pdf.embedFont(StandardFonts.Helvetica);
  const paginas = pdf.getPages();
  const pagina = paginas[paginas.length - 1];
  const larguraPagina = pagina.getWidth();

  // Retângulo do carimbo: 65pt de altura, com 30pt de margem nas laterais
  const x = 30;
  const y = 20 + posicao * 70;
  pagina.drawRectangle({
    x,
    y,
    width: larguraPagina - 60,
    height: 65,
    borderColor: rgb(0.3, 0.3, 0.3),
    borderWidth: 1,
  });

  // QR code à esquerda, apontando para a página de verificação
  const qrPng = await QRCode.toBuffer(urlVerificacao, { margin: 1 });
  const qrImagem = await pdf.embedPng(qrPng);
  pagina.drawImage(qrImagem, { x: x + 5, y: y + 5, width: 55, height: 55 });

  // Data e hora no formato brasileiro e no fuso de Brasília
  const dataFormatada = new Date(dataHora).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

  // 4 linhas de texto à direita do QR code, de cima para baixo
  const linhas = [
    `Documento assinado eletronicamente por ${nome}`,
    `${setor} — ${dataFormatada}`,
    `Código de verificação: ${codigo}`,
    `Confira em: ${urlVerificacao}`,
  ];
  linhas.forEach((texto, i) => {
    pagina.drawText(texto, { x: x + 70, y: y + 47 - i * 12, size: 8, font: fonte, color: rgb(0, 0, 0) });
  });

  return pdf.save();
}

exports.handler = async (event) => {
  for (const record of event.Records) {
    // Mensagem enviada pela Lambda assinar
    const { docId, usuarioId } = JSON.parse(record.body);

    // IDEMPOTÊNCIA: o SQS pode entregar a mesma mensagem mais de uma vez.
    // Só carimba se a assinatura ainda está PENDENTE.
    const { Item: assinatura } = await db.send(new GetCommand({
      TableName: 'Assinaturas',
      Key: { docId, usuarioId },
    }));
    if (!assinatura || assinatura.status !== 'PENDENTE') {
      console.log(`Assinatura ${docId}/${usuarioId} não está PENDENTE; mensagem ignorada.`);
      continue;
    }

    // Documento e setor de quem assina (o carimbo mostra o nome e a sigla do setor)
    const { Item: documento } = await db.send(new GetCommand({ TableName: 'Documentos', Key: { docId } }));
    const { Item: setor } = await db.send(new GetCommand({ TableName: 'Setores', Key: { setorId: assinatura.setorId } }));

    // Quantas assinaturas já foram carimbadas: define a altura do novo carimbo
    const { Items: assinaturas } = await db.send(new QueryCommand({
      TableName: 'Assinaturas',
      KeyConditionExpression: 'docId = :docId',
      ExpressionAttributeValues: { ':docId': docId },
    }));
    const posicao = assinaturas.filter((a) => a.status === 'CONCLUIDA').length;

    // Baixa o PDF atual (pode já ter carimbos de assinaturas anteriores)
    const arquivo = await s3.send(new GetObjectCommand({ Bucket: process.env.BUCKET_DOCUMENTOS, Key: documento.s3Key }));
    const pdfAtual = await arquivo.Body.transformToByteArray();

    const pdfAssinado = await carimbar(pdfAtual, {
      nome: assinatura.usuarioNome,
      setor: `${setor.nome} (${setor.sigla})`,
      dataHora: assinatura.dataHora,
      codigo: assinatura.codigoVerificacao,
      urlVerificacao: `${process.env.URL_VERIFICACAO}?codigo=${assinatura.codigoVerificacao}`,
      posicao,
    });

    // Salva no MESMO arquivo: o versionamento do S3 guarda a versão anterior,
    // e a resposta traz o id da nova versão (VersionId).
    // Este upload dispara a processarUpload de novo, que o ignora (documento já ATIVO).
    const salvo = await s3.send(new PutObjectCommand({
      Bucket: process.env.BUCKET_DOCUMENTOS,
      Key: documento.s3Key,
      Body: pdfAssinado,
      ContentType: 'application/pdf',
    }));

    // Hash da versão assinada: qualquer alteração posterior no arquivo muda esse valor
    const hash = crypto.createHash('sha256').update(pdfAssinado).digest('hex');

    await db.send(new UpdateCommand({
      TableName: 'Assinaturas',
      Key: { docId, usuarioId },
      UpdateExpression: 'SET #status = :concluida, hashAssinado = :hash, versaoS3 = :versao',
      ExpressionAttributeNames: { '#status': 'status' }, // "status" é palavra reservada do DynamoDB
      ExpressionAttributeValues: { ':concluida': 'CONCLUIDA', ':hash': hash, ':versao': salvo.VersionId },
    }));

    await db.send(new UpdateCommand({
      TableName: 'Documentos',
      Key: { docId },
      UpdateExpression: 'SET hashAtual = :hash, atualizadoEm = :agora',
      ExpressionAttributeValues: { ':hash': hash, ':agora': new Date().toISOString() },
    }));

    // O evento segue para as filas notificacoes e auditoria
    await publicarEvento({
      tipo: 'DocumentoAssinado',
      docId,
      usuarioId,
      dados: {
        titulo: documento.titulo,
        setorId: assinatura.setorId,
        codigoVerificacao: assinatura.codigoVerificacao,
        hash,
        usuarioNome: assinatura.usuarioNome,
      },
    });

    console.log(`Documento ${docId} assinado por ${assinatura.usuarioNome}. Versão S3: ${salvo.VersionId}`);
  }
};

// Exportada para poder ser testada sem a AWS
exports.carimbar = carimbar;
