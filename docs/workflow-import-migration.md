# Importação e migração de workflows

## Limite de responsabilidade

O módulo `server/workflow-import.mjs` é o único conversor de formatos antigos mantido. Ele é chamado somente pelo endpoint `POST /api/workflows/native/import`. O conversor transforma a estrutura JSON em `multiai.workflow` para inspeção e migração; ele não executa o grafo, inicia processos externos nem instala extensões.

Nós sem adaptador nativo implementado são marcados como `import.unsupported` e recusados pelo engine de execução. Os nomes dos tipos de nós de origem permanecem no mapa de importação apenas para reconhecer arquivos existentes.

## Migração dos dados locais

As versões Dexie 20 e 21 mantêm temporariamente os stores antigos para que a versão 21 copie seus registros, sem alteração do payload, para `workflowImportArchive`. A versão 22 remove os stores de origem depois da cópia. O arquivo de migração preserva o nome do store de origem, o identificador original, o payload integral e a data do arquivamento.

A cópia inclui execuções, configurações e definições de workflows. Definições antigas que já tenham sido copiadas para `nativeWorkflows` pela migração anterior continuam preservadas nesse store.

**Limite de recuperação:** se uma instalação já tiver atualizado para uma versão anterior que removeu os stores de execuções/configurações antes deste patch, esses registros não existem mais no IndexedDB e não podem ser reconstruídos por uma migração posterior. A nova sequência evita essa perda para bancos que ainda conservam os stores de origem.
