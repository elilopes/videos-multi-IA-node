# Biblioteca de workflows ComfyUI

A aba Sistema → ComfyUI → Workflows contém links para exemplos mantidos pelos próprios autores dos modelos e pelo projeto ComfyUI. O estúdio não redistribui esses arquivos nem presume que os custom nodes estejam instalados.

## Workflows oficiais disponíveis

| Família | Workflow | Finalidade | Fonte |
|---|---|---|---|
| LTX-2.5 | T2V / I2V Two Stage Distilled | Texto/imagem para vídeo, duas etapas, vídeo e áudio | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_T2V_I2V_Two_Stage_Distilled.json |
| LTX-2.5 | T2V / I2V Single Stage Distilled | Geração em uma etapa | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_T2V_I2V_Single_Stage_Distilled.json |
| LTX-2.5 | A2V Two Stage | Áudio para vídeo | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_A2V_Two_Stage_Distilled.json |
| LTX-2.5 | T2A Single Stage | Texto para áudio | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_T2A_Single_Stage_Distilled.json |
| LTX-2.5 | IC-LoRA Inpaint | Inpainting localizado de vídeo | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_ICLoRA_Inpaint_Two_Stage_Distilled.json |
| LTX-2.5 | IC-LoRA Outpaint | Expansão de quadro | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_ICLoRA_Outpaint_Two_Stage_Distilled.json |
| LTX-2.5 | IC-LoRA Union Control | Controle por profundidade, pose e bordas | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_ICLoRA_Union_Control_Distilled.json |
| LTX-2.5 | V2V IC-LoRA | Transformação de vídeo para vídeo | https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_V2V_ICLoRA_Single_Stage_Distilled.json |
| Wan 2.1 | Fun Control | Controle de movimento/guia com custom nodes Wan | https://github.com/Comfy-Org/example_workflows/tree/main/wan2.1_fun_control |
| HunyuanVideo | T2V / I2V | Geração por texto e imagem | https://github.com/Comfy-Org/example_workflows/tree/main/hunyuan-video |
| Wan 2.1 | Fun Inpainting | Edição localizada por máscara | https://github.com/Comfy-Org/example_workflows/tree/main/wan2.1_fun_inp |
| Wan 2.1 | First / Last Frame | Condicionamento por quadro inicial e final | https://github.com/Comfy-Org/example_workflows/tree/main/wan2.1_flf2v |
| Várias famílias | Catálogo oficial ComfyUI | Wan 2.1/2.2, LTX, HunyuanVideo, CogVideoX, Mochi e mais | https://comfy.org/workflows/tag/video-generation/ |

## Biblioteca persistente por projeto no MultiAI Film Studio

A aba **Workflows** também mantém uma biblioteca local vinculada ao projeto ativo. Ela permite:

- Salvar o workflow atual sem substituir os arquivos importados.
- Manter o JSON visual original e o grafo API convertido em campos separados.
- Atualizar uma entrada existente pelo nome dentro do mesmo projeto, com incremento de revisão.
- Carregar novamente um workflow salvo, duplicar, exportar ou excluir.
- Manter workflows de projetos diferentes separados.

Os registros são armazenados no IndexedDB do navegador (Dexie), na tabela `comfyWorkflows`. Portanto, nesta etapa a biblioteca é persistente no mesmo perfil/navegador e não deve ser considerada sincronizada entre dispositivos ou usuários. A sincronização multiusuário deverá ser conectada à camada de armazenamento de projetos do backend em uma etapa posterior.

## Como importar corretamente

1. Abra a fonte oficial e baixe o workflow no formato visual/editor.
2. Abra o JSON no ComfyUI conectado e confira a lista de nós ausentes, modelos, LoRAs, encoders e arquivos de entrada.
3. Instale somente os custom nodes e pesos exigidos pelo workflow. O instalador de pesos do estúdio não instala código de custom nodes.
4. No ComfyUI, use **Save (API Format)**. O formato visual/editor não é o grafo de execução aceito por POST /prompt.
5. Importe o JSON API na aba Workflows do estúdio.
6. Revise os mapeamentos explícitos de prompt, prompt negativo, dimensões, frames, seed e imagens. O estúdio não altera nós ou parâmetros não mapeados.
7. Execute primeiro um teste curto e confira o histórico e os arquivos reais de saída.

## Compatibilidade e segurança

- Workflows LTX 2.5 podem exigir ComfyUI atualizado, ComfyUI-LTXVideo e checkpoints separados em diffusion_models, text_encoders e vae.
- Workflows Wan, HunyuanVideo e outros modelos podem exigir versões específicas do ComfyUI, custom nodes, VAE e text encoders.
- Um workflow pode conter caminhos locais, imagens de exemplo ou nomes de checkpoints inexistentes na máquina. Revise antes de executar.
- O estúdio não baixa nem executa automaticamente repositórios arbitrários de custom nodes.
- O workflow precisa produzir um arquivo de vídeo para ser usado no fluxo de geração de vídeo; saídas apenas de imagem/áudio não são convertidas artificialmente em vídeo.

## Referências

- ComfyUI: https://github.com/Comfy-Org/ComfyUI
- ComfyUI workflows oficiais: https://github.com/Comfy-Org/workflows
- LTXVideo custom nodes e workflows: https://github.com/Lightricks/ComfyUI-LTXVideo
- LTX 2.5 workflow guide: https://docs.ltx.io/open-source-model/integration-tools/comfy-ui/
