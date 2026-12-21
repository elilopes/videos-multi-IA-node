# MultiAI Film Studio SDK (TypeScript / JavaScript)

A small fetch-based client for the external `/api/v1` API. Works in Node.js 22+ and modern browsers.

## Install

```sh
npm install
npm run build
```

## Usage

```ts
import { MultiAIClient } from '@multiai-film-studio/sdk';

const api = new MultiAIClient({
  baseUrl: 'http://127.0.0.1:8787/api/v1',
  token: process.env.MULTIAI_API_TOKEN!
});

const { projects } = await api.listProjects();
const { jobs } = await api.listGenerationJobs(projects[0].projectId as string);
const created = await api.createGenerationJob({
  projectId: 'project_123',
  videoId: 'video_123',
  prompt: 'A cinematic establishing shot'
});
const latest = await api.getGenerationJob(created.jobs[0].id);
if (latest.job.cancellable) await api.cancelGenerationJob(latest.job.id);
```

## API methods

- `health()`
- `listProjects()`, `getProject(projectId)`
- `createGenerationJob(input, idempotencyKey?)`
- `listGenerationJobs(projectId, { limit, offset })`
- `getGenerationJob(jobId)`
- `retryGenerationJob(jobId)`
- `cancelGenerationJob(jobId)`

The optional idempotency key is persisted per client. Replaying the same key and payload returns the original jobs; reusing it with a different payload returns HTTP 409. Cancellation is guaranteed only while a job remains queued. Failed/interrupted jobs can be retried when their original request payload is available. Once submitted to a provider or running, the API returns HTTP 409 rather than claiming a remote cancellation.

Set the API base URL to the full versioned root, for example `http://127.0.0.1:8787/api/v1`. Keep tokens in environment variables or a server-side secret manager; never embed privileged tokens in browser bundles.
