import { useCallback, useEffect, useState } from 'react';
import { Database, RefreshCw, Search, Sparkles, AlertTriangle, Trash2 } from 'lucide-react';
import AuthNoticeText from './AuthNoticeText';

type VectorIndexStats = {
  documents: number;
  chunks: number;
  models: string[];
  dimensions: number[];
  queryCacheEntries: number;
  recovery?: { recovered?: boolean; reason?: string; timestamp?: string } | null;
};

type SearchHit = {
  collection: string;
  id?: string;
  relevance?: number;
  record?: Record<string, any>;
  excerpt?: string;
  rerank?: {
    semantic?: number;
    lexical?: number;
    termOverlap?: number;
    exactPhrase?: boolean;
  };
};

type SearchResponse = {
  results: SearchHit[];
  total?: number;
  strategy?: string;
  vectorAvailable?: boolean;
  queryEmbeddingCached?: boolean;
  embeddingModel?: string | null;
  dimensionMismatch?: boolean;
};

type Props = {
  projectId: string;
  onNotice?: (message: string) => void;
};

const collectionLabels: Record<string, string> = {
  projects: 'Projeto',
  scenes: 'Cena',
  storyboards: 'Storyboard',
  characters: 'Personagem',
  characterVersions: 'Versão de personagem',
  environments: 'Ambiente',
  messages: 'Mensagem',
  conversations: 'Conversa',
  memories: 'Memória',
  videos: 'Vídeo',
  jobs: 'Job de vídeo',
  scripts: 'Roteiro',
  assets: 'Ativo de mídia',
  projectAssets: 'Ativo do projeto',
  files: 'Arquivo',
  documents: 'Documento',
  personas: 'Persona',
  crews: 'Equipe de agentes',
  comparisons: 'Comparação',
  agentRuns: 'Execução de agente',
  productionSequences: 'Sequência de timeline',
  timelineVersions: 'Versão de timeline',
  generationHistory: 'Histórico de geração',
  editHistory: 'Histórico de edição',
  events: 'Evento',
  projectEvents: 'Evento do projeto',
};

function hitTitle(hit: SearchHit): string {
  const r = hit.record || {};
  return String(r.title || r.name || r.filename || r.request || hit.id || hit.collection).slice(0, 120);
}

function hitExcerpt(hit: SearchHit): string {
  if (hit.excerpt) return hit.excerpt;
  const r = hit.record || {};
  const text = [r.content, r.description, r.synopsis, r.sourceText, r.visualIdentity, r.appearance, r.summary, r.request]
    .filter(value => typeof value === 'string' && value.trim())
    .join(' — ');
  return text.slice(0, 320);
}

export default function ProjectSemanticSearchPanel({ projectId, onNotice }: Props) {
  const [stats, setStats] = useState<VectorIndexStats | null>(null);
  const [statsError, setStatsError] = useState('');
  const [loadingStats, setLoadingStats] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [reindexMessage, setReindexMessage] = useState('');
  const [reindexIsError, setReindexIsError] = useState(false);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchData, setSearchData] = useState<SearchResponse | null>(null);

  const loadStats = useCallback(async () => {
    if (!projectId) {
      setStats(null);
      setStatsError('');
      return;
    }
    setLoadingStats(true);
    setStatsError('');
    try {
      const response = await fetch('/api/project-data/vector-index?projectId=' + encodeURIComponent(projectId), {
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Falha ao consultar índice vetorial (HTTP ' + response.status + ').');
      setStats(data as VectorIndexStats);
    } catch (error) {
      setStats(null);
      setStatsError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoadingStats(false);
    }
  }, [projectId]);

  useEffect(() => {
    setSearchData(null);
    setSearchError('');
    setReindexMessage('');
    setReindexIsError(false);
    setConfirmClear(false);
    void loadStats();
  }, [loadStats]);

  const handleReindex = async () => {
    if (!projectId) return;
    setReindexing(true);
    setReindexMessage('');
    setReindexIsError(false);
    try {
      const response = await fetch('/api/project-data/vector-index/reindex', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId, mode: 'rebuild' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg = data.error || 'Não foi possível reindexar o projeto (HTTP ' + response.status + ').';
        setReindexIsError(true);
        setReindexMessage(msg);
        onNotice?.(msg);
        return;
      }
      if (data.stats) setStats(data.stats as VectorIndexStats);
      else await loadStats();
      const msg =
        (data.rebuilt ? 'Reconstrução concluída: ' : 'Reindexação concluída: ') +
        Number(data.indexedRecords ?? data.indexed ?? 0) +
        ' registros indexados, ' +
        Number(data.chunks ?? 0) +
        ' trechos' +
        (Number(data.clearedChunks ?? 0) > 0 ? ', ' + Number(data.clearedChunks) + ' trechos antigos limpos' : '') +
        (Number(data.unchanged ?? 0) > 0 ? ', ' + Number(data.unchanged) + ' inalterados' : '') +
        (Number(data.failed ?? 0) > 0 ? ', ' + Number(data.failed) + ' falhas' : '') +
        '.';
      setReindexIsError(false);
      setReindexMessage(msg);
      onNotice?.(msg);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setReindexIsError(true);
      setReindexMessage(msg);
      onNotice?.(msg);
    } finally {
      setReindexing(false);
    }
  };

  const handleClearEmbeddings = async () => {
    if (!projectId) return;
    setClearing(true);
    setReindexMessage('');
    setReindexIsError(false);
    try {
      const response = await fetch('/api/project-data/vector-index?projectId=' + encodeURIComponent(projectId), {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg = data.error || 'Não foi possível limpar os embeddings (HTTP ' + response.status + ').';
        setReindexIsError(true);
        setReindexMessage(msg);
        onNotice?.(msg);
        return;
      }
      if (data.stats) setStats(data.stats as VectorIndexStats);
      else await loadStats();
      setSearchData(null);
      setConfirmClear(false);
      const msg =
        'Embeddings removidos: ' +
        Number(data.removed ?? 0) +
        ' trecho(s) e ' +
        Number(data.recordsRemoved ?? 0) +
        ' registro(s) limpos deste projeto.';
      setReindexIsError(false);
      setReindexMessage(msg);
      onNotice?.(msg);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setReindexIsError(true);
      setReindexMessage(msg);
      onNotice?.(msg);
    } finally {
      setClearing(false);
    }
  };

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (!projectId || !trimmed) return;
    setSearching(true);
    setSearchError('');
    try {
      const response = await fetch(
        '/api/project-data/search?projectId=' +
          encodeURIComponent(projectId) +
          '&q=' +
          encodeURIComponent(trimmed) +
          '&limit=14',
        { credentials: 'same-origin' }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Falha na busca do projeto (HTTP ' + response.status + ').');
      setSearchData(data as SearchResponse);
    } catch (error) {
      setSearchData(null);
      setSearchError(error instanceof Error ? error.message : String(error));
    } finally {
      setSearching(false);
    }
  };

  const hasEmbeddings = Boolean(stats && stats.chunks > 0 && stats.models.length > 0);

  return (
    <section className="semantic-search-panel">
      <div className="semantic-search-head">
        <div>
          <span className="eyebrow">
            <Sparkles size={13} /> BUSCA SEMÂNTICA E ÍNDICE VETORIAL
          </span>
          <h3>Pesquisa inteligente do projeto</h3>
          <p>
            Combina busca vetorial (quando há embeddings indexados) com ranqueamento lexical sobre cenas, personagens,
            roteiros, memórias e conversas sincronizadas.
          </p>
        </div>
        <div className="semantic-search-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={loadingStats || !projectId}
            onClick={() => void loadStats()}
          >
            <RefreshCw size={14} /> {loadingStats ? 'Atualizando…' : 'Atualizar índice'}
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={reindexing || clearing || !projectId}
            onClick={() => void handleReindex()}
          >
            <Database size={14} /> {reindexing ? 'Reindexando…' : 'Reindexar projeto'}
          </button>
          {confirmClear ? (
            <>
              <button
                type="button"
                className="secondary-button"
                disabled={clearing}
                onClick={() => void handleClearEmbeddings()}
              >
                <Trash2 size={14} /> {clearing ? 'Limpando…' : 'Confirmar limpeza'}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={clearing}
                onClick={() => setConfirmClear(false)}
              >
                Cancelar
              </button>
            </>
          ) : (
            <button
              type="button"
              className="secondary-button"
              disabled={clearing || reindexing || !projectId || !stats || (stats.chunks === 0 && stats.documents === 0)}
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={14} /> Limpar embeddings
            </button>
          )}
        </div>
      </div>

      {statsError && (
        <div className="semantic-alert error" role="alert">
          <AlertTriangle size={14} />
          <span><AuthNoticeText message={statsError} /></span>
        </div>
      )}

      {stats && (
        <div className="semantic-stats-grid">
          <div>
            <small>Estado dos embeddings</small>
            <strong>{hasEmbeddings ? 'Ativo' : 'Fallback lexical'}</strong>
          </div>
          <div>
            <small>Documentos / trechos</small>
            <strong>
              {stats.documents} / {stats.chunks}
            </strong>
          </div>
          <div>
            <small>Modelos / dimensões</small>
            <strong>
              {stats.models.length ? stats.models.join(', ') : 'Nenhum modelo indexado'}
              {stats.dimensions.length ? ' · ' + stats.dimensions.join('/') + 'd' : ''}
            </strong>
          </div>
          <div>
            <small>Cache de consultas</small>
            <strong>{stats.queryCacheEntries}</strong>
          </div>
        </div>
      )}

      {stats?.recovery?.recovered && (
        <p className="semantic-note">
          Índice recuperado automaticamente{stats.recovery.reason ? ' (' + stats.recovery.reason + ')' : ''}.
        </p>
      )}

      {reindexMessage && (
        <div className={'semantic-alert ' + (reindexIsError ? 'error' : 'info')} role="status">
          {reindexIsError && <AlertTriangle size={14} />}
          <span><AuthNoticeText message={reindexMessage} /></span>
        </div>
      )}

      <form
        className="semantic-query-bar"
        onSubmit={event => {
          event.preventDefault();
          void handleSearch();
        }}
      >
        <input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Buscar por personagem, cena, decisão, fala ou conceito..."
          maxLength={1000}
          aria-label="Pesquisar no projeto"
        />
        <button type="submit" className="primary-button" disabled={searching || !query.trim() || !projectId}>
          <Search size={14} /> {searching ? 'Buscando…' : 'Pesquisar'}
        </button>
      </form>

      {searchError && (
        <div className="semantic-alert error" role="alert">
          <AlertTriangle size={14} />
          <span><AuthNoticeText message={searchError} /></span>
        </div>
      )}

      {searchData && (
        <div className="semantic-results">
          <div className="semantic-results-meta">
            <span>
              Estratégia:{' '}
              <strong>
                {searchData.strategy === 'hybrid-semantic-rerank'
                  ? 'Híbrida (semântica + rerank lexical)'
                  : 'Lexical (fallback sem embeddings ativos)'}
              </strong>
            </span>
            <span>
              {searchData.vectorAvailable ? 'Embeddings disponíveis na consulta' : 'Sem vetor de consulta disponível'}
              {searchData.embeddingModel ? ' · ' + searchData.embeddingModel : ''}
              {searchData.queryEmbeddingCached ? ' · cache' : ''}
              {searchData.dimensionMismatch ? ' · incompatibilidade de dimensão detectada' : ''}
            </span>
            <span>{searchData.results.length} resultado(s)</span>
          </div>

          {!searchData.results.length ? (
            <p className="semantic-note">Nenhum registro encontrado para esta consulta neste projeto.</p>
          ) : (
            <ul className="semantic-hit-list">
              {searchData.results.map((hit, index) => (
                <li key={(hit.collection || 'item') + '-' + (hit.id || index)} className="semantic-hit">
                  <div className="semantic-hit-head">
                    <span className="semantic-collection">{collectionLabels[hit.collection] || hit.collection}</span>
                    <strong>{hitTitle(hit)}</strong>
                    {typeof hit.relevance === 'number' && (
                      <small>relevância {hit.relevance.toFixed(3)}</small>
                    )}
                  </div>
                  {hitExcerpt(hit) && <p>{hitExcerpt(hit)}</p>}
                  {hit.rerank && (
                    <small className="semantic-rerank">
                      semântico {Number(hit.rerank.semantic || 0).toFixed(2)} · lexical{' '}
                      {Number(hit.rerank.lexical || 0).toFixed(2)} · sobreposição{' '}
                      {Number(hit.rerank.termOverlap || 0).toFixed(2)}
                      {hit.rerank.exactPhrase ? ' · frase exata' : ''}
                    </small>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
