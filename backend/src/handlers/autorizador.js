// Autorizador do API Gateway (tipo TOKEN).
// O API Gateway chama esta Lambda ANTES de cada rota protegida.
// Se ela liberar, a requisição segue para a Lambda da rota; se não, o
// próprio API Gateway responde 401 e a Lambda da rota nem é chamada.
const { validarToken } = require('../lib/token');

exports.handler = async (event) => {
  // O cabeçalho chega como "Bearer <token>"
  const token = (event.authorizationToken || '').replace('Bearer ', '');
  const usuario = validarToken(token);

  // Exatamente esta mensagem faz o API Gateway responder 401
  if (!usuario) {
    throw new Error('Unauthorized');
  }

  // Política IAM que permite chamar a rota pedida (methodArn)
  return {
    principalId: usuario.usuarioId,
    policyDocument: {
      Version: '2012-10-17',
      Statement: [
        {
          Action: 'execute-api:Invoke',
          Effect: 'Allow',
          Resource: event.methodArn,
        },
      ],
    },
    // Dados extras que ficam disponíveis para a Lambda da rota
    context: {
      usuarioId: usuario.usuarioId,
      setorId: usuario.setorId,
      perfil: usuario.perfil,
    },
  };
};
