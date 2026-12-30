const TOOL_POLICY = Object.freeze({
  'project.inspect': { approval: false, permission: 'project:read', description: 'Consultar cenas, personagens, roteiros, mídia, jobs, workflows e timeline do projeto.' },
  'project.search': { approval: false, permission: 'project:read', description: 'Pesquisar conversas, roteiros, documentos, personagens e eventos do projeto.' },
  'timeline.inspect': { approval: false, permission: 'project:read', description: 'Consultar sequências, clipes, trilhas e versões da timeline.' },
  'character.list': { approval: false, permission: 'project:read', description: 'Listar personagens e memórias visuais do projeto.' },
  'media.list': { approval: false, permission: 'project:read', description: 'Listar arquivos de mídia e vídeos gerados do projeto.' },
  'video.job_status': { approval: false, permission: 'project:read', description: 'Consultar status de jobs de geração de vídeo no orquestrador.' },
  'workflow.list': { approval: false, permission: 'project:read', description: 'Listar workflows nativos salvos no projeto.' },
  'vector_index.stats': { approval: false, permission: 'project:read', description: 'Consultar cobertura e disponibilidade do índice vetorial do projeto.' },
  'consistency.check': { approval: false, permission: 'project:read', description: 'Verificar consistência entre arquivos físicos, metadados, referências e índice vetorial.' },
  'script.analyze': { approval: true, permission: 'script:analyze', description: 'Analisar um roteiro e salvar o resultado no projeto.' },
  'script.import_assets': { approval: true, permission: 'project:write', description: 'Criar personagens, cenários, objetos e cenas a partir de uma análise.' },
  'character.create': { approval: true, permission: 'project:write', description: 'Criar um personagem com identidade visual no projeto.' },
  'character.update': { approval: true, permission: 'project:write', description: 'Atualizar identidade visual, figurino ou notas de continuidade de um personagem.' },
  'scene.update': { approval: true, permission: 'storyboard:write', description: 'Atualizar sinopse, câmera, figurino, iluminação ou elenco de uma cena.' },
  'vector_index.reindex': { approval: true, permission: 'project:write', description: 'Reconstruir o índice vetorial/embeddings do projeto.' },
  'storyboard.create_scenes': { approval: true, permission: 'storyboard:write', description: 'Criar cenas no storyboard do projeto.' },
  'library.create_assets': { approval: true, permission: 'library:write', description: 'Adicionar ativos à biblioteca do projeto.' },
  'video.submit': { approval: true, permission: 'video:generate', description: 'Enviar uma solicitação de geração de vídeo.' },
  'video.extract_short': { approval: true, permission: 'timeline:write', description: 'Extrair um Short vertical 9:16 via FFmpeg a partir de um vídeo do projeto.' },
  'video.cancel': { approval: true, permission: 'video:generate', description: 'Solicitar cancelamento de um job de vídeo do projeto.' },
  'workflow.submit': { approval: true, permission: 'workflow:execute', description: 'Executar um workflow nativo salvo no projeto.' },
  'timeline.edit': { approval: true, permission: 'timeline:write', description: 'Editar a montagem e o tratamento audiovisual.' },
  'timeline.restore_version': { approval: true, permission: 'timeline:restore', description: 'Restaurar uma versão anterior da timeline sem apagar o histórico.' }
});
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export function listAgentTools({ permissions = [] } = {}) {
  const granted = new Set(Array.isArray(permissions) ? permissions : []);
  return Object.entries(TOOL_POLICY)
    .filter(([, policy]) => granted.has(policy.permission))
    .map(([id, policy]) => ({ id, description: policy.description, approval: policy.approval, permission: policy.permission }));
}
export function validateAgentToolCalls(toolCalls, { permissions = [], maxCalls = 12 } = {}) {
  if (!Array.isArray(toolCalls) || toolCalls.length > maxCalls) throw fail('O plano deve conter no máximo ' + maxCalls + ' chamadas de ferramentas.', 502);
  const granted = new Set(Array.isArray(permissions) ? permissions : []);
  return toolCalls.map((call, index) => {
    if (!call || typeof call !== 'object' || Array.isArray(call) || typeof call.toolId !== 'string') throw fail('Chamada de ferramenta inválida na posição ' + (index + 1) + '.', 502);
    const policy = TOOL_POLICY[call.toolId];
    if (!policy || !granted.has(policy.permission)) throw fail('Ferramenta não autorizada: ' + String(call.toolId), 403);
    if (!call.input || typeof call.input !== 'object' || Array.isArray(call.input)) throw fail('Os argumentos da ferramenta devem ser um objeto.', 502);
    const encoded = JSON.stringify(call.input);
    if (encoded.length > 128 * 1024) throw fail('Os argumentos da ferramenta excedem 128 KiB.', 413);
    return { toolId: call.toolId, input: call.input, approvalRequired: policy.approval, permission: policy.permission, status: policy.approval ? 'pending_approval' : 'ready' };
  });
}

export function getAgentToolPolicy(toolId){ return TOOL_POLICY[toolId] || null; }
