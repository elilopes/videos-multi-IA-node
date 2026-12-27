export type AgentToolExecutionResult={summary:string;data?:unknown;createdIds?:string[]};
export type AgentToolExecutionRecord={callId:string;toolId:string;status:'executing'|'completed'|'uncertain';startedAt:string;updatedAt:string;result?:AgentToolExecutionResult;error?:string};
export function claimToolExecution(ledger:AgentToolExecutionRecord[],args:{callId:string;toolId:string;now:string}):{ledger:AgentToolExecutionRecord[];record:AgentToolExecutionRecord;replay:boolean};
export function completeToolExecution(ledger:AgentToolExecutionRecord[],callId:string,result:AgentToolExecutionResult,now:string):AgentToolExecutionRecord[];
export function markToolExecutionUncertain(ledger:AgentToolExecutionRecord[],callId:string,error:string,now:string):AgentToolExecutionRecord[];
export function assertToolExecutionAllowed(args:{toolId:string;allowedToolIds:string[];requiresApproval:boolean;approvalGranted:boolean}):true;
