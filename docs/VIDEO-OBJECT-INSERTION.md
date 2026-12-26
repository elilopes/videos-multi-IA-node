# Inserção generativa de objetos em vídeo

## Estado atual

O painel `VideoObjectInsertionPanel` informa que a inserção generativa ainda não está disponível. A operação exige um adaptador nativo validado para composição temporal de vídeo, posicionamento, perspectiva, oclusão e renderização de saída.

Workflows JSON externos podem ser importados para inspeção e migração, mas não são executados como runtime. Nós sem adaptador nativo permanecem não executáveis.

## Recursos disponíveis enquanto isso

- A timeline permite inserir ativos de imagem como overlays em intervalos definidos.
- A pós-produção FFmpeg aplica composição visual e máscaras básicas.
- Esses recursos não fazem tracking semântico, não resolvem perspectiva/oclusões automaticamente e não equivalem à inserção generativa de objetos.

O arquivo original permanece preservado. Não anuncie inserção generativa como concluída até que o adaptador nativo seja implementado e validado com vídeos reais.
