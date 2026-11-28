"""
Teste de ponta a ponta do SGD Lite (rode com o LocalStack no ar):

    python3 scripts/testar-fluxo.py

Percorre o ciclo completo de um documento usando a API, igual ao frontend:
login -> criar -> enviar PDF -> assinar -> tramitar -> notificar -> verificar.
Usa só a biblioteca padrão do Python.
"""
import hashlib
import json
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "http://sgdlite.execute-api.localhost.localstack.cloud:4566/dev"
PDF = Path(__file__).parent.parent / "exemplos" / "oficio-exemplo.pdf"


def chamar(metodo, caminho, corpo=None, token=None):
    """Chama a API e devolve (status, json)."""
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    dados = json.dumps(corpo).encode() if corpo is not None else None
    req = urllib.request.Request(API + caminho, data=dados, headers=headers, method=metodo)
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as erro:
        texto = erro.read()
        try:
            return erro.code, json.loads(texto)
        except ValueError:
            return erro.code, {"erro": texto.decode(errors="ignore")}


def conferir(condicao, mensagem):
    if not condicao:
        raise SystemExit("FALHOU: " + mensagem)
    print("  ok  " + mensagem)


def esperar(descricao, funcao, segundos=90):
    """Consistência eventual: tenta de novo até a parte assíncrona terminar."""
    limite = time.time() + segundos
    while time.time() < limite:
        resultado = funcao()
        if resultado:
            return resultado
        time.sleep(2)
    raise SystemExit("FALHOU: tempo esgotado esperando " + descricao)


def login(email):
    status, corpo = chamar("POST", "/login", {"email": email, "senha": "senha123"})
    conferir(status == 200, f"login de {email}")
    return corpo["token"]


def assinatura_concluida(doc_id, token, nome):
    _, corpo = chamar("GET", f"/documentos/{doc_id}/historico", token=token)
    for item in corpo.get("linhaDoTempo", []):
        if item["tipo"] == "ASSINATURA" and item["usuarioNome"] == nome and item["status"] == "CONCLUIDA":
            return item
    return None


print("1. Autenticação")
status, _ = chamar("GET", "/notificacoes")
conferir(status in (401, 403), "rota protegida recusa quem não tem token")
status, _ = chamar("POST", "/login", {"email": "ana@sgd.local", "senha": "errada"})
conferir(status == 401, "senha errada é recusada")
token_ana = login("ana@sgd.local")

print("2. Criar documento e enviar o PDF direto para o S3")
status, corpo = chamar("POST", "/documentos", {"titulo": "Ofício de teste", "tipo": "Ofício"}, token_ana)
conferir(status == 201, "documento criado (status AGUARDANDO_ARQUIVO)")
doc_id = corpo["docId"]
upload = urllib.request.Request(corpo["urlUpload"], data=PDF.read_bytes(), method="PUT",
                                headers={"Content-Type": "application/pdf"})
with urllib.request.urlopen(upload) as resp:
    conferir(resp.status == 200, "PDF enviado pela URL pré-assinada")


def documento_ativo():
    _, corpo = chamar("GET", f"/documentos/{doc_id}", token=token_ana)
    return corpo if corpo["documento"]["status"] == "ATIVO" else None


doc = esperar("processarUpload ativar o documento", documento_ativo)
conferir(doc["documento"]["hashAtual"] == hashlib.sha256(PDF.read_bytes()).hexdigest(),
         "processarUpload calculou o SHA-256 e ativou o documento")

print("3. Assinar (fila FIFO + carimbarPdf)")
status, corpo = chamar("POST", f"/documentos/{doc_id}/assinar", token=token_ana)
conferir(status == 202, "assinatura aceita na hora (202, PENDENTE)")
status, _ = chamar("POST", f"/documentos/{doc_id}/assinar", token=token_ana)
conferir(status == 409, "a mesma pessoa não assina duas vezes")
esperar("carimbarPdf concluir a assinatura", lambda: assinatura_concluida(doc_id, token_ana, "Ana Souza"))
conferir(True, "carimbarPdf carimbou o PDF e concluiu a assinatura")

print("4. Tramitar para o Jurídico")
status, corpo = chamar("POST", f"/documentos/{doc_id}/tramitar",
                       {"setorDestino": "juridico", "despacho": "Para análise jurídica."}, token_ana)
conferir(status == 200, "tramitação gravada (200)")
status, _ = chamar("POST", f"/documentos/{doc_id}/tramitar",
                   {"setorDestino": "gabinete", "despacho": "De novo"}, token_ana)
conferir(status == 403, "quem não está no setor atual não tramita")

print("5. Caixa de entrada e notificação do setor de destino")
token_bruno = login("bruno@sgd.local")
_, corpo = chamar("GET", "/setores/juridico/caixa-entrada", token=token_bruno)
conferir(any(d["docId"] == doc_id for d in corpo["documentos"]), "documento na caixa do Jurídico")


def notificacao_chegou():
    _, corpo = chamar("GET", "/notificacoes", token=token_bruno)
    return any(n["docId"] == doc_id for n in corpo["notificacoes"])


esperar("notificar avisar o Bruno", notificacao_chegou)
conferir(True, "Lambda notificar avisou o setor (SNS -> SQS -> Lambda)")

print("6. Segunda assinatura e verificação pública")
status, corpo = chamar("POST", f"/documentos/{doc_id}/assinar", token=token_bruno)
conferir(status == 202, "Bruno assina o documento")
codigo = corpo["codigoVerificacao"]
esperar("carimbarPdf concluir a 2ª assinatura", lambda: assinatura_concluida(doc_id, token_bruno, "Bruno Lima"))
status, verificacao = chamar("GET", f"/verificacao/{codigo}")
conferir(status == 200 and verificacao["assinatura"]["usuarioNome"] == "Bruno Lima",
         "verificação pública pelo código, sem login")

_, doc = chamar("GET", f"/documentos/{doc_id}", token=token_bruno)
with urllib.request.urlopen(doc["urlDownload"]) as resp:
    baixado = resp.read()
conferir(hashlib.sha256(baixado).hexdigest() == verificacao["assinatura"]["hashAssinado"],
         "hash do PDF baixado confere com o hash registrado na assinatura")

print("7. Linha do tempo")
_, corpo = chamar("GET", f"/documentos/{doc_id}/historico", token=token_bruno)
tipos = [item["tipo"] for item in corpo["linhaDoTempo"]]
conferir(tipos.count("ASSINATURA") == 2 and "CRIACAO" in tipos and "TRAMITACAO" in tipos,
         "histórico com criação, tramitação e duas assinaturas")

print("\nTudo certo! Documento de teste:", doc_id)
