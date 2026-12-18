# LIBRAS Rig Editor — reconhecimento e mapeamento

## Fluxo
1. Cadastre um avatar GLB ou GLTF na seção 5 da Central de Treinamento e Biblioteca de Libras.
2. O navegador carrega o modelo com Three.js/GLTFLoader, percorre a hierarquia e identifica bones e morph targets.
3. O reconhecimento automático sugere o mapeamento de tronco, braços, cabeça, 30 falanges (15 por mão) e ossos faciais.
4. O usuário pode clicar em um osso no esqueleto 3D ou na região do avatar para selecioná-lo, escolher a função anatômica de destino e confirmar a associação. Os seletores manuais também permitem alterar qualquer campo ou limpá-lo.
5. Salve o perfil para persistir o mapeamento sem perder keyframes já existentes.

## Reconhecimento
- Aliases de nomes cobrem nomenclaturas comuns em rigs humanoides, Mixamo e Blender.
- As sugestões usam nomes, caminho hierárquico e lateralidade. Quando os nomes não ajudam, uma heurística espacial normalizada pode propor cabeça, tronco e segmentos proximais dos braços. Essas inferências ficam sempre abaixo de 70% de confiança; o lado esquerdo presume +X e precisa ser confirmado, pois a orientação local do avatar pode variar. A confiança não é uma medida estatística nem prova de equivalência anatômica.
- Um osso é usado no máximo uma vez durante a sugestão automática, evitando que um mesmo nó preencha várias funções.
- A sugestão automática preenche somente campos ainda vazios; ela não sobrescreve uma correção manual já salva.
- O identificador preferido é o índice do nó no documento glTF (gltf-node:<index>). Quando indisponível, é usado o caminho hierárquico. O nome do osso continua armazenado para compatibilidade com o retargeting legado.

## Morph targets
As expressões faciais são mapeadas separadamente dos bones. O perfil guarda o identificador estável do nó do mesh, caminho, nome do target, índice do morph target e identificador exclusivo da associação. Um modelo sem morph targets não recebe expressões faciais fictícias; os campos permanecem não mapeados.

## Arquivos GLTF com dependências externas
É possível selecionar o .gltf junto com seus arquivos .bin e texturas na mesma operação. O editor incorpora os recursos locais como data URIs antes de armazenar o documento, para que o avatar possa ser carregado a partir do armazenamento de objetos. Recursos externos remotos não são copiados. GLB continua sendo a opção recomendada para distribuição.

## Limites
- O sistema não cria ossos ausentes nem infere 30 falanges quando o rig não as contém.
- Rigs sem nomes anatômicos reconhecíveis podem exigir mapeamento manual.
- Um arquivo pode ter bones sem skinning útil, hierarquia não humanoide ou eixos locais incompatíveis; o mapeamento deve ser testado visualmente antes de retargeting.
- Morph targets são reconhecidos por nome e associados ao mesh que os contém; a qualidade visual de cada expressão ainda requer teste.
- Esta etapa persiste o mapa anatômico e os identificadores estáveis. O retargeting final e a aplicação automática dos morph targets no renderizador de produção continuam sendo etapas separadas e devem validar convenções de eixos, rest pose e limites de cada avatar.