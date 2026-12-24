# Native workflow engine

The MultiAI workflow format is `multiai.workflow@1`. Execution is performed by the MultiAI Node.js engine and registered native node adapters; it does not start, call, install, or download ComfyUI.

## Contract

- A workflow contains `nodes`, directed `edges`, and named `outputs`.
- Node adapters are registered by stable type identifier and expose an async `execute({ node, inputs, context, signal })` function.
- The engine validates node identifiers, connections, duplicate edges, cycles, and executor availability before execution.
- Cancellation is cooperative through `AbortSignal`.
- Importing ComfyUI JSON is a data conversion only. Unsupported custom nodes remain visible as non-executable nodes with an explicit reason. The importer never claims that arbitrary custom nodes are compatible.

## Import

Use `convertComfyWorkflow(json)` from `server/workflow-import-comfyui.mjs`. It accepts graph JSON and API-prompt JSON. The conversion report lists converted node types, unsupported nodes, and warnings.

## Execution

Use `createWorkflowEngine({ nodeTypes, onNodeState, signal }).execute(workflow, context)`. Register only implementations that have been independently implemented and tested by MultiAI. The engine is a foundational graph executor; model-specific image/video operators are added as separately validated adapters.

## Python and model environments

Python/PyTorch/Diffusers environment detection and reuse remains the responsibility of the local runtime manager. The workflow engine does not create Python environments or install packages. A compatible environment should be reused according to the user's configured runtime policy; isolated environments are created only when required and authorized.
