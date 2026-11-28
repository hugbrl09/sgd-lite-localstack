// Geração e validação do token JWT (substitui o Cognito).
// O token é assinado com uma chave secreta guardada em variável de ambiente.
const jwt = require('jsonwebtoken');

const SEGREDO = process.env.JWT_SEGREDO || 'segredo-local';

// Cria o token com os dados que as outras Lambdas precisam saber do usuário.
function gerarToken(usuario) {
  const dados = {
    sub: usuario.usuarioId,
    nome: usuario.nome,
    email: usuario.email,
    setorId: usuario.setorId,
    perfil: usuario.perfil,
  };
  return jwt.sign(dados, SEGREDO, { expiresIn: '2h' });
}

// Confere a assinatura e a validade do token. Devolve os dados ou null.
function validarToken(token) {
  try {
    const dados = jwt.verify(token, SEGREDO);
    return {
      usuarioId: dados.sub,
      nome: dados.nome,
      email: dados.email,
      setorId: dados.setorId,
      perfil: dados.perfil,
    };
  } catch {
    return null;
  }
}

// Lê o usuário a partir do cabeçalho "Authorization: Bearer <token>".
function usuarioDaRequisicao(event) {
  const headers = event.headers || {};
  const cabecalho = headers.Authorization || headers.authorization || '';
  return validarToken(cabecalho.replace('Bearer ', ''));
}

module.exports = { gerarToken, validarToken, usuarioDaRequisicao };
