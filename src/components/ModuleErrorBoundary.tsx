import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

type Props = {
  resetKey?: string;
  children: ReactNode;
};

type State = {
  hasError: boolean;
  message: string;
  isDynamicImportError: boolean;
};

function isChunkLoadError(error: unknown) {
  const text = error instanceof Error ? error.message : String(error || '');
  return /failed to fetch dynamically imported module|loading chunk|importing a module script failed|error loading dynamically imported module/i.test(text);
}

export default class ModuleErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '', isDynamicImportError: false };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Erro inesperado ao carregar este módulo.',
      isDynamicImportError: isChunkLoadError(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Module render error:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: '', isDynamicImportError: false });
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <section className="studio-panel" role="alert">
        <div className="studio-panel-title">
          <AlertTriangle />
          <div>
            <h3>{this.state.isDynamicImportError ? 'Módulo desatualizado após reinício' : 'Não foi possível exibir este módulo'}</h3>
            <p>
              {this.state.isDynamicImportError
                ? 'O servidor de desenvolvimento foi reiniciado ou este módulo mudou desde o último carregamento da página. Recarregue a página para atualizar os arquivos.'
                : this.state.message}
            </p>
          </div>
        </div>
        <div className="studio-actions">
          <button
            type="button"
            className="primary-button"
            onClick={() => window.location.reload()}
          >
            <RefreshCw size={14} /> Recarregar página
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => this.setState({ hasError: false, message: '', isDynamicImportError: false })}
          >
            Tentar novamente
          </button>
        </div>
      </section>
    );
  }
}
