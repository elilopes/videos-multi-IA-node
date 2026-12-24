export type ComfyMediaFile = { name: string; type?: string };
export type ComfyMediaMapping = { nodeId: string; inputName: string; fileName: string };
export type ComfyMediaUploadAdapter = { kind: 'image' | 'video' | 'audio'; endpoint: string; formField: string; uploadType: 'input' };
export function parseComfyMediaMappings(value: string): ComfyMediaMapping[];
export function getComfyMediaUploadAdapter(nodeType: string | undefined, inputName: string | undefined, file: ComfyMediaFile): ComfyMediaUploadAdapter | null;
export function getComfyUploadedInputValue(uploaded: { name?: string; subfolder?: string }): string;
