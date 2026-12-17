# Editor de legendas e enquadramento superior do avatar

## Editor de legendas na timeline

Depois de uma transcrição bem-sucedida, o painel de legendas abre uma faixa temporal proporcional à duração dos segmentos. É possível selecionar cada bloco, editar texto e entrada/saída em segundos, dividir um bloco em dois, excluir segmentos e exportar uma nova versão SRT ou VTT. O arquivo original permanece intacto.

**Limite desta etapa:** as alterações são mantidas no estado do editor durante a sessão e exportadas como arquivo local. Ainda não há gravação das edições no histórico de assets do projeto nem composição/burn-in automático dessas legendas no render final.

## Enquadramento automático do avatar

Na operação vídeo + áudio, o rastreador associa amostras faciais YuNet com landmarks do MediaPipe Pose (nariz, ombros e quadris) e MediaPipe Hands (21 pontos por mão). O crop considera largura dos ombros, extensão das mãos detectadas e região até o quadril, aplica limites do quadro e interpola os pontos ao longo do tempo para reduzir saltos de câmera.

O preflight verifica as dependências de pose. A instalação do ambiente do motor inclui `mediapipe==0.10.14`. O rastreamento corporal usa MediaPipe Pose, que estima uma pessoa por frame; a associação do nariz à face selecionada reduz a chance de usar landmarks de outra pessoa. Quando landmarks corporais não aparecem, o crop usa o fallback facial ampliado e a UI exibe a cobertura observada.

**Limites:** a detecção de mãos é baseada em pontos de mão (não garante que cada dedo permaneça visível em todos os frames); o enquadramento automático está ligado ao fluxo vídeo + áudio. No fluxo imagem + áudio, a imagem de referência ainda precisa estar enquadrada da cintura para cima.

## Validação

A pipeline CI valida a sintaxe Python do rastreador, os testes do servidor, o build TypeScript/Vite e o check Tauri. A inferência com vídeo real, MediaPipe instalado e GPU do ambiente do usuário ainda precisa de validação operacional.
