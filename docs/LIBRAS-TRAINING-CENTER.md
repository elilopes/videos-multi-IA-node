# Central de Treinamento e Biblioteca de Libras

A Central fica dentro de cada projeto, na aba **Treinamento e Biblioteca Libras**.

## Importar e anotar
1. Importe vídeos MP4/MOV/WebM pelo painel. O original vai para o armazenamento de objetos do projeto, não para o Git.
2. Use o player e os botões **Marcar início** / **Marcar fim** para definir os limites de cada sinal.
3. Cadastre palavra, glosa, categoria, descrição articulatória, região e variante.
4. Salve o registro. A marcação de limites fica como `human_checked`; a revisão linguística começa como `pending`.
5. Um revisor informa identificador e perfil (pessoa surda nativa de Libras ou profissional fluente) e aprova ou devolve o sinal.
6. Após aprovação, **Extrair clipe individual** chama o FFmpeg no backend e guarda um MP4 separado no armazenamento do projeto.

## Publicar dicionário para o avatar
O botão **Publicar para avatar 3D** sincroniza somente sinais aprovados para `data/libras/project-libraries/<projectId>.json`. O runtime pode consultar `GET /api/libras/library?projectId=<id>&q=<palavra-ou-glosa>`; a resposta inclui URL do clipe extraído (quando houver) ou do vídeo de origem, além dos limites temporais. `POST /api/libras/library` substitui atomicamente o manifesto do projeto. Essa biblioteca fornece busca e vídeo de referência; a geração de movimento 3D exige animações/keyframes retargetados para o rig e aprovação independente.

## Exportar dataset
- **CSV de anotações**: exporta todos os registros para conferência/extração.
- **Corpus aprovado JSONL**: exporta somente sinais aprovados, com proveniência e permissão declarada pelo responsável pelo upload.
- Os clipes individuais ficam como objetos no armazenamento; `clip_object_id` vincula cada amostra ao MP4 extraído. O JSONL de exportação é um manifesto do corpus, não um pacote contendo os arquivos binários.

O treinamento visual exige etapa offline para reunir os clipes, extrair sequências de pose/mãos/face, dividir os dados por pessoa sinalizante e gravação para evitar vazamento, treinar e avaliar. A aprovação de uma palavra/glosa não substitui avaliação visual e linguística do conjunto.

## Editor de movimentos do rig
O editor salva um perfil de rig com mapeamento semântico de ossos e keyframes (translação em metros, rotação em graus, 30 FPS). Exporta `multiai-libras-rig-animation.json`.

Para aplicar o arquivo a um GLB usando Blender:

```bash
blender --background --python tools/libras/apply_rig_animation.py -- --avatar avatar.glb --animation multiai-libras-rig-animation.json --output avatar-libras-animated.glb
```

O script aplica keyframes no espaço local dos ossos mapeados e exporta um GLB animado. O painel não contém viewport 3D em tempo real; antes de usar a animação, inspecione o rig, confira eixos/pose neutra/escala, limites e colisões dos dedos e valide a execução no Blender. O mapeamento de ossos é explícito: nomes inexistentes interrompem a exportação em vez de gerar movimento silenciosamente incorreto.

## Limites
- Os tempos são definidos manualmente; não há reconhecimento automático de fronteiras ainda.
- O sistema não inventa rótulos para os vídeos. Palavra, glosa, descrição e categoria são inseridas e revisadas.
- O reconhecimento visual e a geração de Libras são tarefas distintas. O corpus preparado é matéria-prima para treinamento, não um modelo treinado.
- A autorização é registrada com base na declaração do responsável pelo envio. Mantenha documentos de autorização fora do repositório.
