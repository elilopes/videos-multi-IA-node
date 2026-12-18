# Recuperação e alteração da senha de acesso

O MultiAI Film Studio envia links de recuperação usando SMTP. A senha da conta não é enviada por e-mail: somente um token aleatório temporário é enviado, e o servidor armazena apenas o hash SHA-256 desse token.

## Configuração SMTP

Copie as variáveis abaixo para o arquivo `.env` do backend e substitua os valores de exemplo:

```dotenv
SMTP_HOST=smtp.seuprovedor.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=usuario@seudominio.com
SMTP_PASSWORD=sua-senha-ou-senha-de-aplicativo
SMTP_FROM_EMAIL=MultiAI Film Studio <no-reply@seudominio.com>
MULTIAI_RECOVERY_EMAIL=destino-para-recuperacao@seudominio.com
APP_ORIGIN=https://seu-dominio-publico.com
```

- Porta **587**: use `SMTP_SECURE=false` (STARTTLS).
- Porta **465**: use `SMTP_SECURE=true` (TLS implícito).
- Use uma senha de aplicativo quando o provedor exigir; não desative a validação TLS.
- O remetente deve ser autorizado pelo seu provedor SMTP.
- `MULTIAI_RECOVERY_EMAIL` é o endereço fixo de recuperação administrado no servidor. Não é informado pelo visitante do formulário.
- `APP_ORIGIN` deve ser a origem pública correta do aplicativo para que o link enviado abra a tela de redefinição.

Após salvar o `.env`, reinicie o backend. Não publique nem compartilhe o arquivo `.env`.

## Fluxo de recuperação

Em **Configurações → Segurança**, escolha **Esqueci minha senha** e solicite o link. O servidor limita as solicitações por endereço IP. O token expira em 15 minutos, é armazenado somente como hash e é invalidado depois do primeiro uso. A nova senha deve ter pelo menos 8 caracteres.

## Alteração com sessão ativa

Na mesma tela, informe a senha atual, a nova senha e a confirmação. O backend verifica a senha atual e grava a nova senha usando scrypt. Senhas não são armazenadas em texto puro.

## Dependência

O envio SMTP é realizado pelo Nodemailer, instalado como dependência do backend.
