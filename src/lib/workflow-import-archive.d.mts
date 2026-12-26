export type LegacyWorkflowStore = 'comfyRuns' | 'comfySettings' | 'comfyWorkflows';
export type WorkflowImportArchiveRecord = {
  id: string;
  sourceStore: LegacyWorkflowStore;
  sourceId: string;
  payload: unknown;
  archivedAt: string;
};
export type WorkflowArchiveTransaction = {
  table(name: string): {
    toArray(): Promise<unknown[]>;
    bulkPut(records: WorkflowImportArchiveRecord[]): Promise<unknown>;
  };
};
export function archiveLegacyWorkflowStores(tx: WorkflowArchiveTransaction, archivedAt?: string): Promise<void>;
