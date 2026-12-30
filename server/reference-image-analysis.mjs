const SUPPORTED_PROVIDERS = new Set(['openai', 'gemini', 'claude', 'openai-compatible', 'local-gguf', 'local-transformers']);
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const REFERENCE_IMAGE_ANALYSIS_SYSTEM = [
  'Você é um diretor de fotografia e supervisor de continuidade audiovisual.',
  'Analise objetivamente a imagem de referência do projeto fornecida.',
  'Descreva somente o que está visível na imagem; não invente nomes, histórias, marcas ou detalhes ausentes.',
  'Responda em português do Brasil, em texto claro e editável, organizado nos seguintes tópicos curtos:',
  '- Estilo visual e estética',
  '- Cenário e ambiente',
  '- Iluminação e atmosfera',
  '- Paleta de cores',
  '- Composição e enquadramento',
  '- Elementos importantes para continuidade',
].join('\n');

const DEFAULT_PROMPT = 'Analise esta imagem de referência do projeto para orientar estilo visual, cenários, iluminação e continuidade nas próximas cenas e gerações de vídeo.';

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function normalizeMimeType(mimeType) {
  const lower = String(mimeType || '').toLowerCase();
  return lower === 'image/jpg' ? 'image/jpeg' : lower;
}

function parseImageDataUrl(dataUrl) {
  const value = String(dataUrl || '').trim();
  const match = value.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) {
    throw fail('Imagem de referência inválida. Envie um arquivo PNG, JPEG, WebP ou GIF válido.', 400);
  }
  const mimeType = normalizeMimeType(match[1]);
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw fail('Formato de imagem não suportado para análise visual. Use PNG, JPEG, WebP ou GIF.', 400);
  }
  const base64 = match[2].replace(/\s+/g, '');
  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes <= 0 || estimatedBytes > MAX_IMAGE_BYTES) {
    throw fail('A imagem de referência excede o limite de 10 MB para análise.', 413);
  }
  return { mimeType, base64, dataUrl: `data:${mimeType};base64,${base64}` };
}

function defaultModelFor(providerId) {
  if (providerId === 'openai') return 'gpt-4o-mini';
  if (providerId === 'gemini') return 'gemini-3.5-flash-lite';
  if (providerId === 'claude') return 'claude-3-5-haiku-latest';
  return '';
}

function extractErrorDetail(body, status) {
  const raw = body?.error?.message || body?.message || body?.error || '';
  if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 400);
  return `HTTP ${status}`;
}

export function createReferenceImageAnalyzer({ callProvider, callLocalGgufVision, callLocalTransformersVision } = {}) {
  return async function analyzeReferenceImage(input = {}) {
    const projectId = String(input.projectId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(projectId)) {
      throw fail('projectId inválido.', 400);
    }

    const providerId = String(input.providerId || 'openai').trim();
    if (!SUPPORTED_PROVIDERS.has(providerId)) {
      throw fail('Provedor inválido para análise de imagem.', 400);
    }

    const model = String(input.model || defaultModelFor(providerId)).trim();
    if (!model || model.length > 200) {
      throw fail('Informe um modelo com suporte a visão válido.', 400);
    }

    const parsedImage = parseImageDataUrl(input.image);
    const projectTitle = String(input.projectTitle || '').trim().slice(0, 140);
    const userPrompt = projectTitle
      ? `Projeto: ${projectTitle}\n${DEFAULT_PROMPT}`
      : DEFAULT_PROMPT;

    let text = '';

    if (providerId === 'local-gguf') {
      if (typeof callLocalGgufVision !== 'function') {
        throw fail('Runtime local GGUF de visão indisponível neste servidor.', 503);
      }
      const result = await callLocalGgufVision({
        model,
        messages: [
          { role: 'system', content: REFERENCE_IMAGE_ANALYSIS_SYSTEM },
          {
            role: 'user',
            content: [
              { type: 'text', text: userPrompt },
              { type: 'image_url', image_url: { url: parsedImage.dataUrl, detail: 'high' } },
            ],
          },
        ],
        temperature: 0.2,
        maxTokens: 1200,
      });
      text = String(result?.choices?.[0]?.message?.content || result?.text || '').trim();
    } else if (providerId === 'local-transformers') {
      if (typeof callLocalTransformersVision !== 'function') {
        throw fail('Runtime local Transformers de visão indisponível neste servidor.', 503);
      }
      const result = await callLocalTransformersVision({
        id: model,
        imageBase64: parsedImage.base64,
        prompt: `${REFERENCE_IMAGE_ANALYSIS_SYSTEM}\n\n${userPrompt}`,
        maxTokens: 1200,
      });
      text = String(result?.text || result?.choices?.[0]?.message?.content || '').trim();
    } else {
      if (typeof callProvider !== 'function') {
        throw fail('Cliente de provedores indisponível neste servidor.', 500);
      }

      let endpoint = '';
      let body;
      let extract;

      if (providerId === 'openai' || providerId === 'openai-compatible') {
        endpoint = '/v1/chat/completions';
        body = {
          model,
          temperature: 0.2,
          max_tokens: 1200,
          messages: [
            { role: 'system', content: REFERENCE_IMAGE_ANALYSIS_SYSTEM },
            {
              role: 'user',
              content: [
                { type: 'text', text: userPrompt },
                { type: 'image_url', image_url: { url: parsedImage.dataUrl, detail: 'high' } },
              ],
            },
          ],
        };
        extract = result => (result?.choices?.[0]?.message?.content || '');
      } else if (providerId === 'claude') {
        endpoint = '/v1/messages';
        body = {
          model,
          max_tokens: 1200,
          system: REFERENCE_IMAGE_ANALYSIS_SYSTEM,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: userPrompt },
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: parsedImage.mimeType,
                    data: parsedImage.base64,
                  },
                },
              ],
            },
          ],
        };
        extract = result => (Array.isArray(result?.content) ? result.content.map(part => part?.text || '').join('\n') : '');
      } else {
        endpoint = `/v1beta/models/${encodeURIComponent(model)}:generateContent`;
        body = {
          systemInstruction: { parts: [{ text: REFERENCE_IMAGE_ANALYSIS_SYSTEM }] },
          contents: [
            {
              role: 'user',
              parts: [
                { text: userPrompt },
                { inlineData: { mimeType: parsedImage.mimeType, data: parsedImage.base64 } },
              ],
            },
          ],
          generationConfig: { temperature: 0.2, maxOutputTokens: 1200 },
        };
        extract = result => (Array.isArray(result?.candidates?.[0]?.content?.parts)
          ? result.candidates[0].content.parts.map(part => part?.text || '').join('\n')
          : '');
      }

      const response = await callProvider(providerId, endpoint, 'POST', body);
      if (!response?.ok) {
        const status = response?.status >= 400 && response?.status < 500 ? response.status : 502;
        throw fail(`Falha ao analisar imagem com ${providerId}: ${extractErrorDetail(response?.body, response?.status || 502)}`, status);
      }
      text = String(extract(response.body) || '').trim();
    }

    if (!text) {
      throw fail('O modelo de IA concluiu a solicitação, mas não retornou texto de análise.', 502);
    }

    return {
      ok: true,
      projectId,
      providerId,
      model,
      analysis: text.slice(0, 12000),
      analyzedAt: new Date().toISOString(),
    };
  };
}
