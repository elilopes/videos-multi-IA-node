export const BACKEND_AUTH_LINK_LABEL = 'faça a autenticação';
export const BACKEND_AUTH_REQUIRED_PREFIX = 'Sessão expirada ou não autenticada. Algumas funções do backend estão bloqueadas, ';
export const BACKEND_AUTH_REQUIRED_MESSAGE = `${BACKEND_AUTH_REQUIRED_PREFIX}${BACKEND_AUTH_LINK_LABEL}`;

export const isBackendAuthMessage = (text: string) =>
  /sessão expirada|não autenticada|autenticação necessária|faça a autenticação/i.test(text);

export function openBackendAuthSettings() {
  window.dispatchEvent(new CustomEvent('multiai-open-auth'));
}

export default function AuthNoticeText({
  message,
  onOpenAuth,
}: {
  message: string;
  onOpenAuth?: () => void;
}) {
  if (!message) return null;
  if (!isBackendAuthMessage(message)) return <>{message}</>;
  return (
    <>
      {BACKEND_AUTH_REQUIRED_PREFIX}
      <a
        href="#configuracoes-seguranca"
        className="studio-error-link"
        onClick={event => {
          event.preventDefault();
          if (onOpenAuth) onOpenAuth();
          else openBackendAuthSettings();
        }}
      >
        {BACKEND_AUTH_LINK_LABEL}
      </a>
    </>
  );
}
