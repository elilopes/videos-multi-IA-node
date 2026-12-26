export const LEGACY_WORKFLOW_STORES = Object.freeze(['comfyRuns','comfySettings','comfyWorkflows']);

export async function archiveLegacyWorkflowStores(tx, archivedAt = new Date().toISOString()) {
  const archiveTable = tx.table('workflowImportArchive');
  for (const sourceStore of LEGACY_WORKFLOW_STORES) {
    const records = await tx.table(sourceStore).toArray();
    if (!records.length) continue;
    await archiveTable.bulkPut(records.map((payload, index) => {
      const hasId = payload !== null && typeof payload === 'object' && 'id' in payload && payload.id !== null && payload.id !== undefined;
      const sourceId = String(hasId ? payload.id : index);
      return { id: sourceStore + ':' + sourceId, sourceStore, sourceId, payload, archivedAt };
    }));
  }
}
