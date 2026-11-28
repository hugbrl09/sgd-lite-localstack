// Funções compartilhadas pelas páginas internas do SGD Lite.
// (A página pública verificar.html não usa este arquivo.)
// Depende de config.js, que define API_URL.

// ---------- Sessão (guardada no localStorage do navegador) ----------

function salvarSessao(token, usuario) {
  localStorage.setItem('sgd-token', token);
  // O localStorage só guarda texto, por isso o usuário é salvo como JSON
  localStorage.setItem('sgd-usuario', JSON.stringify(usuario));
}

function obterToken() {
  return localStorage.getItem('sgd-token');
}

// Devolve { usuarioId, nome, email, setorId, perfil } ou null
function obterUsuario() {
  const texto = localStorage.getItem('sgd-usuario');
  return texto ? JSON.parse(texto) : null;
}

function limparSessao() {
  localStorage.removeItem('sgd-token');
  localStorage.removeItem('sgd-usuario');
}

// Usada no topo das páginas internas: quem não está logado volta para o login.
function exigirLogin() {
  const usuario = obterUsuario();
  if (!obterToken() || !usuario) {
    window.location.href = 'index.html';
    // O erro interrompe o restante do script da página enquanto o navegador troca de página
    throw new Error('Usuário não está logado.');
  }
  return usuario;
}

function sair() {
  limparSessao();
  window.location.href = 'index.html';
}

// ---------- Chamadas à API ----------

// Chama uma rota da API e devolve o corpo da resposta já convertido de JSON.
// Exemplo: const dados = await api('POST', '/documentos', { titulo, tipo });
async function api(metodo, caminho, corpo) {
  const opcoes = {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
  };

  // O token vai em toda chamada: o autorizador do API Gateway confere antes de chamar a Lambda
  const token = obterToken();
  if (token) {
    opcoes.headers.Authorization = 'Bearer ' + token;
  }
  if (corpo) {
    opcoes.body = JSON.stringify(corpo);
  }

  let resposta;
  try {
    resposta = await fetch(API_URL + caminho, opcoes);
  } catch (erro) {
    // O fetch só falha aqui quando nem consegue falar com o servidor
    throw new Error('Não foi possível falar com a API. O LocalStack está rodando?');
  }

  // Lê o corpo como JSON; se vier vazio ou em outro formato, usa um objeto vazio
  const dados = await resposta.json().catch(() => ({}));

  // 401 = token ausente, inválido ou vencido. (No /login, 401 é só senha errada.)
  if (resposta.status === 401 && caminho !== '/login') {
    limparSessao();
    window.location.href = 'index.html';
    throw new Error('Sessão expirada. Faça login novamente.');
  }

  if (!resposta.ok) {
    // As Lambdas devolvem { erro }; o próprio API Gateway devolve { message }
    throw new Error(dados.erro || dados.message || 'Erro ' + resposta.status);
  }
  return dados;
}

// ---------- Setores (para mostrar nomes em vez de ids) ----------

let setores = []; // lista de { setorId, nome, sigla }

async function carregarSetores() {
  try {
    const dados = await api('GET', '/setores');
    setores = dados.setores;
  } catch (erro) {
    // Sem a lista, a página continua funcionando e mostra os ids dos setores
    console.error('Não foi possível carregar os setores:', erro.message);
  }
  return setores;
}

function nomeDoSetor(setorId) {
  const setor = setores.find((s) => s.setorId === setorId);
  return setor ? setor.nome : setorId;
}

// ---------- Ajudantes de tela ----------

// Mostra nome e setor do usuário no cabeçalho; o link de administração só aparece para ADMIN
function preencherCabecalho(usuario) {
  document.getElementById('usuario-logado').textContent =
    usuario.nome + ' · ' + nomeDoSetor(usuario.setorId);
  const linkAdmin = document.getElementById('link-admin');
  if (linkAdmin && usuario.perfil === 'ADMIN') {
    linkAdmin.hidden = false;
  }
}

// Converte a data ISO (ex.: 2026-11-27T23:30:00.000Z) para o formato brasileiro, no fuso local
function formatarData(iso) {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('pt-BR');
}

// Mostra um aviso na tela. tipo: 'sucesso', 'erro' ou 'info'. Texto vazio esconde o aviso.
function mostrarMensagem(elemento, texto, tipo) {
  elemento.textContent = texto;
  elemento.className = 'mensagem ' + (tipo || '');
}

// Troca caracteres especiais antes de montar HTML com innerHTML.
// Evita que um título como "<script>..." vire código executado na página.
function escaparHtml(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Selo colorido para o status de documentos e assinaturas (cores definidas no estilo.css)
const TEXTO_STATUS = {
  AGUARDANDO_ARQUIVO: 'Aguardando arquivo',
  ATIVO: 'Ativo',
  PENDENTE: 'Pendente',
  CONCLUIDA: 'Concluída',
};

function seloStatus(status) {
  const texto = TEXTO_STATUS[status] || status;
  return '<span class="selo selo-' + escaparHtml(String(status).toLowerCase()) + '">' +
    escaparHtml(texto) + '</span>';
}
