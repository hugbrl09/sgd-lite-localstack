// Funções de apoio para as Lambdas chamadas pelo API Gateway.

// Monta a resposta no formato que o API Gateway espera (integração proxy).
// O cabeçalho Access-Control-Allow-Origin libera o navegador (CORS).
function resposta(statusCode, corpo) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
    body: JSON.stringify(corpo),
  };
}

// Lê o corpo JSON da requisição (ou devolve um objeto vazio).
function lerCorpo(event) {
  try {
    return JSON.parse(event.body || '{}');
  } catch {
    return {};
  }
}

module.exports = { resposta, lerCorpo };
