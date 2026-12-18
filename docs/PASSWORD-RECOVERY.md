# Recuperação e alteração da senha de acesso

O administrador configura os dois serviços de envio em **Configurações → Segurança**: Resend e SMTP. As credenciais são armazenadas criptografadas no cofre do backend e não são retornadas à interface depois de salvas.

## Configurar Resend

1. Crie uma API Key no painel do Resend.
2. Verifique o domínio remetente no Resend.
3. Em **Configurações → Segurança → Serviços de recuperação de senha**, informe a API Key e o remetente autorizado.
4. Salve. Para substituir uma chave existente, preencha novamente o campo; deixá-lo vazio mantém a chave atual.

## Configurar SMTP

Informe host, porta, tipo de TLS, usuário, senha (ou senha de aplicativo) e remetente. Exemplos comuns:

- Porta 587: STARTTLS; deixe desmarcado **TLS implícito**.
- Porta 465: TLS implícito; marque **TLS implícito**.

O remetente deve ser autorizado pelo provedor SMTP. Configure também o endereço de e-mail que receberá os links de recuperação.

## Uso pelo usuário

Na tela **Esqueci minha senha**, o usuário escolhe Resend ou SMTP. Somente métodos configurados ficam disponíveis. O servidor envia um link contendo um token aleatório; a senha nunca é enviada por e-mail.

O token expira em 15 minutos, é armazenado somente como hash SHA-256 e pode ser usado uma única vez. Há limite de solicitações por endereço IP. A nova senha deve ter pelo menos 8 caracteres.

## Alteração com sessão ativa

Na mesma tela, informe a senha atual, a nova senha e a confirmação. O backend verifica a senha atual e grava a nova senha usando scrypt.

## Segurança

- As chaves Resend e a senha SMTP são criptografadas com AES-256-GCM no cofre do backend.
- A API nunca devolve os segredos armazenados.
- Não publique nem compartilhe a pasta `data` ou o arquivo de chave mestra do backend.
