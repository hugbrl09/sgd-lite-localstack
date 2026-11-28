// POST /login (rota pública)
// Confere o e-mail e a senha e devolve um token JWT para as próximas requisições.
const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
const bcrypt = require('bcryptjs');
const { db } = require('../lib/aws');
const { resposta, lerCorpo } = require('../lib/http');
const { gerarToken } = require('../lib/token');

exports.handler = async (event) => {
  const { email, senha } = lerCorpo(event);
  if (!email || !senha) {
    return resposta(400, { erro: 'Informe o e-mail e a senha' });
  }

  // Busca o usuário pelo e-mail usando o índice (GSI) porEmail
  const resultado = await db.send(new QueryCommand({
    TableName: 'Usuarios',
    IndexName: 'porEmail',
    KeyConditionExpression: 'email = :email',
    ExpressionAttributeValues: { ':email': email },
  }));
  const usuario = resultado.Items[0];

  // A senha nunca é guardada: comparamos com o hash bcrypt.
  // A mensagem é a mesma para e-mail inexistente e senha errada,
  // assim ninguém descobre quais e-mails estão cadastrados.
  if (!usuario || !bcrypt.compareSync(senha, usuario.senhaHash)) {
    return resposta(401, { erro: 'E-mail ou senha inválidos' });
  }

  return resposta(200, {
    token: gerarToken(usuario),
    // Devolve só os dados públicos (nunca o senhaHash)
    usuario: {
      usuarioId: usuario.usuarioId,
      nome: usuario.nome,
      email: usuario.email,
      setorId: usuario.setorId,
      perfil: usuario.perfil,
    },
  });
};
