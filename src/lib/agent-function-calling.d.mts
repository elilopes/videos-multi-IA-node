export type ProviderToolProtocol='openai'|'openai-compatible'|'gemini'|'claude';
export type ProviderToolDefinition={id?:string;name:string;description:string;parameters:{type:string;properties?:Record<string,any>;required?:string[];additionalProperties?:boolean;[key:string]:unknown}};
export type ParsedProviderToolCall={id:string;name:string;args:Record<string,unknown>};
export function buildProviderToolDefinitions(providerId:ProviderToolProtocol,definitions:ProviderToolDefinition[]):unknown[];
export function validateProviderToolCalls(calls:ParsedProviderToolCall[],definitions:ProviderToolDefinition[],options?:{maxCalls?:number;maxArgumentBytes?:number}):ParsedProviderToolCall[];
export function parseProviderToolResponse(providerId:ProviderToolProtocol,raw:unknown,definitions?:ProviderToolDefinition[]):{content:string;calls:ParsedProviderToolCall[];assistantMessage:any};
export function createProviderToolResult(providerId:ProviderToolProtocol,call:{id:string;name:string},content:string,options?:{isError?:boolean}):any;
export function getAgentToolSchemas():Record<string,{type:string;properties?:Record<string,any>;required?:string[];additionalProperties?:boolean;[key:string]:unknown}>;
