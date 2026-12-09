export type ProviderDefinition = {
  id: string; name: string; category: 'Texto' | 'Imagem' | 'Vídeo' | 'Áudio';
  capabilities: string[]; connection: 'planned' | 'adapter-ready';
};
export const providers: ProviderDefinition[] = [
  { id: 'openai', name: 'OpenAI', category: 'Texto', capabilities: ['chat', 'contexto de projeto', 'roteiro', 'resumo'], connection: 'adapter-ready' },
  { id: 'gemini', name: 'Google Gemini', category: 'Texto', capabilities: ['chat', 'contexto de projeto', 'roteiro', 'análise'], connection: 'adapter-ready' },
  { id: 'claude', name: 'Anthropic Claude', category: 'Texto', capabilities: ['chat', 'contexto de projeto', 'roteiro', 'análise'], connection: 'adapter-ready' },
  { id: 'openai-compatible', name: 'OpenAI-compatible / Ollama / LM Studio', category: 'Texto', capabilities: ['chat', 'detecção narrativa', 'modelos online e offline'], connection: 'adapter-ready' },
  { id: 'openai-image', name: 'OpenAI Images', category: 'Imagem', capabilities: ['text-to-image', 'referência'], connection: 'planned' },
  { id: 'veo', name: 'Google Veo', category: 'Vídeo', capabilities: ['text-to-video', 'image-to-video', 'jobs', 'polling', 'recovery'], connection: 'adapter-ready' },
  { id: 'kling', name: 'Kling', category: 'Vídeo', capabilities: ['text-to-video', 'image-to-video', 'jobs', 'polling'], connection: 'adapter-ready' },
  { id: 'runway', name: 'Runway', category: 'Vídeo', capabilities: ['text-to-video', 'image-to-video'], connection: 'planned' },
  { id: 'elevenlabs', name: 'ElevenLabs', category: 'Áudio', capabilities: ['voz', 'narração'], connection: 'planned' },
  { id: 'minimax', name: 'MiniMax', category: 'Vídeo', capabilities: ['text-to-video', 'image-to-video', 'áudio'], connection: 'planned' },
  { id: 'huggingface', name: 'Hugging Face', category: 'Vídeo', capabilities: ['modelos abertos', 'downloads locais'], connection: 'planned' }
];