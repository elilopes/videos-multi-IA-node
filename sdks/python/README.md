# MultiAI Film Studio — Python SDK

Cliente oficial Python para a API externa versionada `/api/v1`. Usa somente a biblioteca padrão, sem dependências de runtime.

## Requisitos e instalação

- Python 3.10 ou superior.
- Token de aplicação emitido pelo administrador do workspace.

Na raiz do repositório:

```bash
python -m pip install ./sdks/python
```

## Exemplo

```python
import os
from multiai_film_studio import MultiAIClient

api = MultiAIClient(
    base_url=os.getenv("MULTIAI_API_URL", "http://127.0.0.1:8787/api/v1"),
    token=os.environ["MULTIAI_API_TOKEN"],
)

projects = api.list_projects()["projects"]
created = api.create_project("Filme de demonstração")
estimate = api.estimate_generation({
    "projectId": created["projectId"],
    "providerId": "automatic",
    "prompt": "Uma tomada cinematográfica",
})
print(projects, estimate)
```

## Obtenção do token

O administrador do workspace cria e gerencia o cliente externo pelas rotas administrativas locais protegidas pela sessão do workspace: `GET/POST /api/external-clients`, `POST /api/external-clients/{clientId}/rotate` e `DELETE /api/external-clients/{clientId}`. O token completo é exibido somente na criação/rotação. Selecione apenas os scopes e as permissões de projeto necessários. Nunca embuta o token em frontend público, aplicativo distribuído sem armazenamento seguro ou repositório.

## Recursos

Projetos, cenas, personagens, contexto, provedores, metadados de credenciais, estimativas, jobs de geração, mídia binária e pós-produção.

## Segurança e limites conhecidos

- O token segue no cabeçalho Bearer; mantenha-o em variável de ambiente ou secret manager.
- Credenciais dos provedores são write-only. O SDK não tenta recuperar segredos.
- A criação de jobs aceita `idempotency_key`.
- Upload e download de mídia usam bytes sem Base64.
- Renderização FFmpeg é síncrona; o timeout padrão do método é 600 segundos.
- O SDK não faz retry automático nem tenta renovar tokens.

## Testes

```bash
PYTHONPATH=src python -m unittest discover -s tests -v
```
