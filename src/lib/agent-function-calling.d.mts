export type ProviderToolProtocol='openai'|'openai-compatible'|'gemini'|'claude';
export type ProviderToolDefinition={name:string;description:string;parameters:{type:string;properties?:Record<string,{type?:string;description?:string}>;[key:string]:unknown}};
export type ParsedProviderToolCall={id:string;name:string;args:Record<string,unknown>};
export function buildProviderToolDefinitions(providerId:ProviderToolProtocol,definitions:ProviderToolDefinition[]):unknown[];
export function parseProviderToolResponse(providerId:ProviderToolProtocol,raw:unknown):{content:string;calls:ParsedProviderToolCall[];assistantMessage:any};
export function createProviderToolResult(providerId:ProviderToolProtocol,call:{id:string;name:string},content:string):any;
