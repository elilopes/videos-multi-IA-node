export type ComfyConversionIssue = { code: string; nodeId?: string; nodeType?: string; input?: string; message: string };
export type ComfyConversionResult = {
  ok: boolean;
  prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  errors: ComfyConversionIssue[];
  warnings: ComfyConversionIssue[];
  sourceFormat: 'visual';
};
export function isComfyApiPrompt(value: unknown): boolean;
export function inspectComfyWorkflow(value: unknown): 'api' | 'visual' | 'invalid';
export function convertComfyVisualWorkflow(
  workflow: unknown,
  objectInfo?: Record<string, unknown>,
  options?: { allowComboInputs?: Set<string> | string[] },
): ComfyConversionResult;
