# Remoção generativa de objetos em vídeo

## Estado atual

O painel `VideoObjectRemovalPanel` informa que a remoção generativa ainda não está disponível. A operação exige adaptadores nativos validados para segmentação, tracking temporal, propagação de máscaras, inpainting de vídeo e codificação do resultado.

Workflows JSON externos podem ser importados para inspeção e migração, mas não são executados como runtime. Nós sem adaptador nativo permanecem não executáveis.

## Aprovação obrigatória antes do inpainting

Os nós nativos ProPainter e E2FGVI exigem aprovação explícita no momento de executar o workflow:

1. Revise o vídeo de origem, a máscara e o intervalo temporal na pré-visualização/timeline.
2. Ao executar um workflow que contenha nós de inpainting, o editor apresenta uma confirmação com os nós que serão executados.
3. Se a confirmação for recusada, nenhum job é enfileirado.
4. Se aprovada, o editor envia a aprovação vinculada ao ID do workflow, ao nó e ao tipo de operação.
5. O backend valida a aprovação e sua validade temporal antes de chamar o runtime. Aprovações ausentes, vencidas ou vinculadas a outro nó/workflow são rejeitadas.

A aprovação autoriza apenas a execução solicitada; não substitui a revisão do resultado. O processamento produz um novo vídeo e preserva o original.

## Recursos disponíveis enquanto isso

- O editor de pós-produção aceita overlays e máscaras de pixels.
- O FFmpeg aplica desfoque/ocultação nas regiões selecionadas.
- A máscara de pixels não reconstrói o fundo, não remove objetos sem vestígios e não substitui inpainting generativo.

O vídeo original não é sobrescrito. O painel de remoção permanece como aviso de capacidade indisponível até que o pipeline nativo seja implementado, testado e homologado.
