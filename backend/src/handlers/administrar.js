// POST /admin/setores e POST /admin/usuarios (só administradores)
// Uma única Lambda atende as duas rotas de cadastro.
const { GetCommand, PutCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const bcrypt = require('bcryptjs');
const { randomUUID } = require('crypto');
const { db } = require('../lib/aws');
const { resposta, lerCorpo } = require('../lib/http');
const { usuarioDaRequisicao } = require('../lib/token');

exports.handler = async (event) => {
  const usuario = usuarioDaRequisicao(event);
  if (!usuario) return resposta(401, { erro: 'Faça login novamente' });

  if (usuario.perfil !== 'ADMIN') {
    return resposta(403, { erro: 'Apenas administradores podem fazer cadastros' });
  }

  // event.resource é o caminho da rota no API Gateway, ex.: "/admin/setores"
  const rota = event.resource || event.path;
  const corpo = lerCorpo(event);

  if (rota.endsWith('/admin/setores')) return criarSetor(corpo);
  if (rota.endsWith('/admin/usuarios')) return criarUsuario(corpo);
  return resposta(404, { erro: 'Rota não encontrada' });
};

// Cadastra um setor novo
async function criarSetor(corpo) {
  const { setorId, nome, sigla } = corpo;
  if (!setorId || !nome || !sigla) {
    return resposta(400, { erro: 'Informe setorId, nome e sigla' });
  }

  const setor = { setorId, nome, sigla };
  try {
    await db.send(new PutCommand({
      TableName: 'Setores',
      Item: setor,
      // Não deixa sobrescrever um setor que já existe
      ConditionExpression: 'attribute_not_exists(setorId)',
    }));
  } catch (erro) {
    if (erro.name === 'ConditionalCheckFailedException') {
      return resposta(409, { erro: 'Já existe um setor com esse identificador' });
    }
    throw erro;
  }

  return resposta(201, { setor });
}

// Cadastra um usuário novo
async function criarUsuario(corpo) {
  const { nome, email, senha, setorId } = corpo;
  const perfil = corpo.perfil || 'SERVIDOR'; // perfil padrão

  if (!nome || !email || !senha || !setorId) {
    return resposta(400, { erro: 'Informe nome, e-mail, senha e setor' });
  }
  if (perfil !== 'SERVIDOR' && perfil !== 'ADMIN') {
    return resposta(400, { erro: 'O perfil deve ser SERVIDOR ou ADMIN' });
  }

  // Todo usuário precisa estar vinculado a um setor existente
  const setor = await db.send(new GetCommand({
    TableName: 'Setores',
    Key: { setorId },
  }));
  if (!setor.Item) return resposta(400, { erro: 'Setor não encontrado' });

  // O e-mail é usado no login, então não pode se repetir
  const mesmoEmail = await db.send(new QueryCommand({
    TableName: 'Usuarios',
    IndexName: 'porEmail',
    KeyConditionExpression: 'email = :email',
    ExpressionAttributeValues: { ':email': email },
  }));
  if (mesmoEmail.Items.length > 0) {
    return resposta(409, { erro: 'Já existe um usuário com esse e-mail' });
  }

  const novoUsuario = { usuarioId: randomUUID(), nome, email, setorId, perfil };

  // Guarda só o hash bcrypt da senha, nunca a senha em texto
  await db.send(new PutCommand({
    TableName: 'Usuarios',
    Item: { ...novoUsuario, senhaHash: bcrypt.hashSync(senha, 10) },
  }));

  // A resposta não inclui o senhaHash
  return resposta(201, { usuario: novoUsuario });
}
