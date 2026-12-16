# Avatar & Lip Sync Studio

## Escopo inicial

O módulo oferece dois fluxos independentes por projeto:

- `image-audio`: imagem de referência + áudio de voz para avatar falante.
- `video-audio`: vídeo de origem + novo áudio para sincronização labial.

Os arquivos são enviados ao armazenamento privado do projeto pelo backend Node. O navegador é apenas interface de seleção e estado; não executa inferência nem codifica o vídeo final.

## Motores catalogados

| Motor | Repositório | Operações | Licença declarada |
|---|---|---|---|
| MuseTalk | https://github.com/TMElyralab/MuseTalk | imagem+áudio, vídeo+áudio | MIT |
| EchoMimicV3 | https://github.com/antgroup/echomimic_v3 | imagem+áudio | Apache-2.0 |
| LatentSync | https://github.com/bytedance/LatentSync | vídeo+áudio | Apache-2.0 |
| SadTalker | https://github.com/OpenTalker/SadTalker | imagem+áudio | Revisão necessária |

Licença do código não implica automaticamente licença comercial de todos os pesos, datasets ou componentes auxiliares. SadTalker permanece marcado para revisão.

## API inicial

- `GET /api/avatar-lipsync/catalog`: catálogo e tarefas declaradas.
- `POST /api/avatar-lipsync/preflight`: valida projeto, motor, tarefa e presença do manifesto/runtime.
- `PUT /api/storage/objects/:id?projectId=...&filename=...`: upload privado de mídia já existente.

O preflight procura `models/avatar-lipsync/:engine/multiai-model.json` e `multiai-avatar-runtime.json`. O segundo deve declarar o runner oficial validado. A presença desses arquivos não substitui a validação de Python, PyTorch, CUDA, VRAM, dependências e checkpoints.

## Configuração futura do runner

O adaptador por motor deverá fornecer um comando controlado pelo servidor, com argumentos estruturados, sem aceitar comandos arbitrários do cliente. O processo deverá produzir quadros/vídeo intermediário e áudio sincronizado; o pipeline FFmpeg do backend fará composição, áudio e MP4 final. Jobs terão estados explícitos e persistentes, logs saneados e cancelamento.

Nenhum job de inferência é declarado como implementado nesta etapa. A interface informa claramente que preflight não gera vídeo.
