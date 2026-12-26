const safeModel = value => /^[a-z0-9][a-z0-9-]{0,63}$/.test(String(value || ''));
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
export function createMultimodalRuntime({ llm, audio, objectStorage = null, vectorIndex = null, embeddingModel = process.env.MULTIAI_GGUF_EMBEDDING_MODEL || '' } = {}) {
  const load = async (model, task) => {
    if (!safeModel(model)) throw bad('ID de modelo local inválido.');
    return llm.loadModel({ id: model, task, contextSize: 4096, gpuLayers: 'auto' });
  };
  const chat = async input => { await load(input.model, 'chat'); return llm.chat(input); };
  const vision = async input => { await load(input.model, 'vision'); return llm.chat(input); };
  const embed = async input => {
    const model = input.model || embeddingModel;
    if (!model) throw bad('Configure MULTIAI_GGUF_EMBEDDING_MODEL com o ID de um modelo GGUF treinado para embeddings.', 409);
    await load(model, 'embeddings');
    const result = await llm.embeddings({ input: input.input, model });
    return (result.data || []).sort((a, b) => (a.index || 0) - (b.index || 0)).map(item => item.embedding);
  };
  const transcribe = async input => {
    if (!audio) throw bad('Runtime de áudio não configurado.', 503);
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(String(input.projectId || '')) || !/^[a-zA-Z0-9_-]{1,128}$/.test(String(input.mediaId || ''))) throw bad('Projeto ou mídia inválidos.');
    if (!objectStorage) throw bad('Armazenamento de mídia não configurado.', 503);
    const media = await objectStorage.get(input.projectId, input.mediaId), mime = String(media.metadata?.mimeType || '').toLowerCase();
    if (!mime.startsWith('audio/') && !mime.startsWith('video/')) throw bad('O arquivo precisa conter áudio ou vídeo.', 415);
    const state = await audio.inspect();
    if (!state.installed) throw bad('O runtime local faster-whisper/FFmpeg ainda não está instalado. Instale-o pelo Studio de legendas.', 409);
    return audio.submit({ projectId: input.projectId, mediaId: input.mediaId, model: input.audioModel || 'small', language: input.language || 'auto', formats: input.formats || ['srt', 'vtt'], wordTimestamps: input.wordTimestamps !== false });
  };
  const agentPlan = async input => {
    const tools = Array.isArray(input.tools) ? input.tools.slice(0, 32) : [];
    const system = 'Você é o planejador de agentes do Multi IA. Retorne somente JSON válido no formato {"plan":"...","toolCalls":[{"toolId":"...","input":{}}]}. Nunca execute ferramentas nem declare alterações concluídas. Use somente toolId da lista fornecida. Solicite aprovação humana para qualquer operação que altere projeto, arquivos, timeline ou gere mídia.';
    const messages = [{ role: 'system', content: system + '\nFerramentas disponíveis: ' + JSON.stringify(tools) }, { role: 'user', content: String(input.prompt || '').slice(0, 24000) }];
    const result = await chat({ model: input.model, messages, temperature: 0.2, maxTokens: 2048 });
    const text = result.choices?.[0]?.message?.content || '';
    let plan; try { plan = JSON.parse(text); } catch { throw bad('O modelo local não retornou um plano JSON válido.', 502); }
    const allowed = new Set(tools.map(tool => tool.id));
    if (!Array.isArray(plan.toolCalls) || plan.toolCalls.some(call => !allowed.has(call.toolId))) throw bad('O plano contém ferramenta não autorizada.', 502);
    return { plan: String(plan.plan || ''), toolCalls: plan.toolCalls, requiresHumanApproval: true, executed: false, model: input.model };
  };
  const status = async () => ({ llm: await llm.status(), audio: audio ? await audio.inspect() : null, embeddings: { configured: Boolean(embeddingModel), model: embeddingModel || null, local: true }, vectorIndex: vectorIndex ? vectorIndex.stats() : null, modalities: { chat: true, vision: true, embeddings: true, audio: Boolean(audio), agents: true } });
  return { chat, vision, embed, transcribe, agentPlan, status };
}
