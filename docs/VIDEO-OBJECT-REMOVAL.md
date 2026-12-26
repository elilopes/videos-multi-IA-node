# Remoção generativa de objetos em vídeo

## Estado atual

O painel `VideoObjectRemovalPanel` informa que a remoção generativa ainda não está disponível. A operação exige adaptadores nativos validados para segmentação, tracking temporal, propagação de máscaras, inpainting de vídeo e codificação do resultado.

Workflows JSON externos podem ser importados para inspeção e migração, mas não são executados como runtime. Nós sem adaptador nativo permanecem não executáveis.

## Recursos disponíveis enquanto isso

- O editor de pós-produção aceita overlays e máscaras de pixels.
- O FFmpeg aplica desfoque/ocultação nas regiões selecionadas.
- A máscara de pixels não reconstrói o fundo, não remove objetos sem vestígios e não substitui inpainting generativo.

O vídeo original não é sobrescrito. O painel de remoção permanece como aviso de capacidade indisponível até que o pipeline nativo seja implementado, testado e homologado.
