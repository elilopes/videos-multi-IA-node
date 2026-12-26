# Continuidade central de personagens e ambientes

O backend mantém os ambientes na coleção `environments` do armazenamento criptografado de dados do projeto. O contexto de geração é montado em `server/narrative-context.mjs` e é consultado por `POST /api/project-data/context/build`.

## Personagens

O construtor reúne identidade visual, aparência, corpo/proporções, figurino, personalidade, comportamento, evolução narrativa e notas de continuidade já persistidas no registro do personagem. A evolução aprovada pela interface de memória narrativa é armazenada em `evolution` e `continuityNotes`. Sugestões pendentes não são lidas como fatos aprovados.

## Ambientes persistentes

A biblioteca é acessível na aba Biblioteca persistente de ambientes do projeto. Cada ambiente pode manter:

- Imagem de referência PNG, JPEG ou WebP (até 8 MiB).
- Descrição arquitetônica e geográfica.
- Objetos permanentes com posição e descrição.
- Iluminação, clima, estilo visual e notas.
- Estado atual e histórico de atualizações explicitamente salvas pelo usuário.

A seleção automática compara o texto da cena (título, sinopse, localização e notas) com nome e descrições dos ambientes. Quando houver correspondência fraca ou inexistente, nenhum ambiente é imposto; o usuário pode selecionar um manualmente.

## Condicionamento em workflows nativos

O contexto textual é acrescentado ao prompt quando a memória visual do projeto está ativada. A imagem de referência do ambiente exige o mapeamento de um operador nativo de entrada de imagem no editor de workflows. Antes da execução, o engine nativo valida os tipos e as portas declaradas pelo adaptador; nós sem implementação permanecem não executáveis. A mesma validação é aplicada às referências de personagem e ao último frame da cena anterior.

A validação estrutural não prova que o modelo respeitará semanticamente a imagem. O comportamento depende do adaptador, do modelo e do mecanismo de condicionamento utilizado.

## Limites operacionais

- A extração automática do último frame ainda usa a API de mídia do navegador (video element + canvas); codecs ausentes, mídia não decodificável ou restrições do navegador podem impedir a captura.
- A injeção de contexto e as imagens de ambiente dependem de adaptadores nativos ou de provedores específicos. Cada integração precisa mapear explicitamente os campos de referência; não se deve presumir compatibilidade universal.
- SAM2, ProPainter e E2FGVI não são instalados/configurados automaticamente por esta entrega. A instalação de pesos, versões e dependências CUDA continua específica do modelo e da máquina. O gerenciador de dependências não habilita automaticamente tracking nem inpainting temporal.
- Atualizações do estado do ambiente são registradas como aprovadas quando o usuário salva explicitamente o novo estado. Não há inferência automática de mudanças ambientais sem revisão humana.
