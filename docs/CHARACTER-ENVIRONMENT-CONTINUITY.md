# Continuidade central de personagens e ambientes

O backend mantém os ambientes na coleção `environments` do armazenamento criptografado de dados do projeto. O contexto de geração é montado em `server/narrative-context.mjs` e é consultado por `POST /api/project-data/context/build`.

## Personagens

O construtor reúne identidade visual, aparência, corpo/proporções, figurino, personalidade, comportamento, evolução narrativa e notas de continuidade já persistidas no registro do personagem. A evolução aprovada pela interface de memória narrativa é armazenada em `evolution` e `continuityNotes`. Sugestões pendentes não são lidas como fatos aprovados.

## Ambientes persistentes

A biblioteca é acessível na aba ComfyUI → Gerar → Biblioteca persistente de ambientes. Cada ambiente pode manter:

- Imagem de referência PNG, JPEG ou WebP (até 8 MiB).
- Descrição arquitetônica e geográfica.
- Objetos permanentes com posição e descrição.
- Iluminação, clima, estilo visual e notas.
- Estado atual e histórico de atualizações explicitamente salvas pelo usuário.

A seleção automática compara o texto da cena (título, sinopse, localização e notas) com nome e descrições dos ambientes. Quando houver correspondência fraca ou inexistente, nenhum ambiente é imposto; o usuário pode selecionar um manualmente.

## Condicionamento no ComfyUI

O contexto textual é acrescentado ao prompt quando a memória visual do projeto está ativada. A imagem de referência do ambiente exige o mapeamento de um nó Load Image dedicado na aba Workflows. Antes de enviar o workflow, o estúdio valida que o nó existe, é um Load Image e tem sua saída conectada a outro nó do grafo. A mesma validação é aplicada às referências de personagem e ao último frame da cena anterior.

A validação confirma a conexão no grafo, mas não prova semanticamente que o modelo final respeitará a imagem. O comportamento depende do workflow, do modelo e do nó de condicionamento utilizados.

## Limites operacionais

- A extração automática do último frame ainda usa a API de mídia do navegador (video element + canvas); codecs ausentes, mídia não decodificável ou restrições do navegador podem impedir a captura.
- A injeção de contexto e as imagens de ambiente estão integradas ao fluxo ComfyUI. Os provedores online precisam de adaptadores específicos para mapear o mesmo contexto em seus campos de referência; não se deve presumir compatibilidade universal.
- SAM2, ProPainter e E2FGVI não são instalados/configurados automaticamente por esta entrega. A instalação de nós, pesos, versões, dependências CUDA e workflows continua específica do modelo e da máquina. O carregador de máscaras existente não substitui tracking nem inpainting temporal.
- Atualizações do estado do ambiente são registradas como aprovadas quando o usuário salva explicitamente o novo estado. Não há inferência automática de mudanças ambientais sem revisão humana.
