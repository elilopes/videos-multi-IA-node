# Editor unificado de vídeo e filtros convencionais

O Production Editor oferece ajustes manuais e filtros convencionais no modal **Editar vídeo** do clipe selecionado.

## Recursos disponíveis

1. **Edição manual** — ajustes de brilho, contraste, saturação e recorte.
2. **Filtros sem IA** — presets convencionais pré-visualizados no navegador e aplicados pelo FFmpeg na renderização final.

A restauração automática por IA e a super-resolução neural não estão disponíveis atualmente: os endpoints correspondentes retornam `available: false` e HTTP 501 até que seus adaptadores nativos sejam implementados e validados. Não são substituídos por filtros convencionais.

## Fluxo do modal

- Abra **Editar vídeo** no clipe da timeline.
- Ajuste os controles manuais ou selecione um preset.
- A prévia mostra a edição temporária; **Comparar com original** alterna a aparência de referência.
- **Cancelar** descarta as mudanças temporárias.
- **Aceitar alterações** grava os parâmetros no estado do clipe da timeline. Salve a timeline para persistir o projeto.
- O arquivo de origem não é sobrescrito. Os filtros são incorporados ao arquivo final quando a timeline é exportada.

A prévia de filtros usa CSS para resposta rápida no navegador. O resultado exportado é processado no backend com filtros FFmpeg convencionais; a renderização final é a referência de qualidade.

## Presets sem IA

| Preset | Tratamento |
|---|---|
| Sem filtro | Nenhum tratamento adicional |
| Natural | Pequeno reforço de contraste e saturação |
| Vívido | Saturação e contraste reforçados |
| Cinematográfico | Contraste, saturação moderada e balanço de cor |
| Preto e branco | Conversão para escala de cinza |
| Vintage | Saturação reduzida, tonalidade quente e vinheta |
| Quente | Balanço de cor para tons quentes |
| Frio | Balanço de cor para tons frios |
| Alto contraste | Contraste reforçado |

Todos os presets possuem intensidade ajustável de 0 a 100%. A intensidade zero desativa o efeito do preset.

## Renderização

Os parâmetros `filterPreset` e `filterIntensity` são persistidos no objeto do clipe da timeline. Na exportação, o serviço `server/video-post-production.mjs` compõe a cadeia FFmpeg após escala, crop e correções manuais. A resposta da renderização informa `filteredClips`.

Os filtros são determinísticos e convencionais. Não fazem análise semântica, restauração generativa, interpolação ou super-resolução por IA.
