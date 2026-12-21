# Online video capabilities, duration and cost estimates

The generation planner consumes a server-side capability catalog. The catalog distinguishes documented model limits from models whose schemas are controlled by Replicate/fal.ai.

## Current catalog

| Provider / model | One generation | Output tiers in this adapter | Native audio |
|---|---:|---|---|
| Kling 4.5 Preview | 3–45 s | 480p Draft, 1080p | Yes; this endpoint is treated as audio-native |
| Kling 4.0 | 3–30 s | 720p, 1080p, 4K | Optional |
| Kling 4.0 Flash | 3–20 s | 720p | Optional |
| Kling 3.0 | 3–15 s | 720p, 1080p, 4K | Optional; audio tier changes price |
| Veo 3.1 | 4, 6 or 8 s; image-to-video is 8 s | 720p, 1080p, 4K | Optional |
| Veo 3.1 Fast | 4, 6 or 8 s; image-to-video is 8 s | 720p, 1080p | Optional |
| Runway Gen-4.5 | 2–10 s | 720p in this adapter | Not exposed by this endpoint |
| Runway Gen-4 Turbo | 5 or 10 s | 720p in this adapter | Not exposed by this endpoint |

Extension capabilities may exist at provider level, but are marked as not integrated until the studio implements and tests the relevant extension API. The catalog does not claim that a provider feature is already wired into the studio.

Replicate and fal.ai use model-specific input schemas. Unless a model is explicitly registered, the studio marks duration/audio/resolution limits as unverified and does not invent a maximum or a price. The aggregator endpoint remains the final validator.

## Cost estimate rules

The estimate is an advisory preview, not a quote or a credit-balance lookup.

- Kling 4.5 Preview: Kling API Units per output second, tiered by 480p/1080p.
- Kling 4.0 and 4.0 Flash: Kling API Units per output second, tiered by resolution.
- Kling 3.0: per-second rate differs with native audio.
- Veo 3.1 / Fast / Lite: Google Cloud published USD price per generated output, tiered by resolution and audio. Duration does not multiply this per-output price.
- Runway Gen-4.5: Runway Dev credits per second; verify that the billing product/endpoint attached to the key uses this tariff.

Prices are read from the public provider price pages at the time this catalog was authored and can change. A provider may expose different pricing in its consumer app, API, reseller or aggregator. The UI displays the pricing source and unit next to each estimate. Do not compare Kling Units, Runway credits and USD as if they were the same currency.

### Project budget enforcement

The existing project-budget reservation remains based on `MULTIAI_VIDEO_PRICING_JSON` configured by the administrator. Numeric entries are interpreted as a per-second rate in one common configured accounting currency. Configure comparable rates for every provider that participates in automatic routing. The public estimate shown in the UI is not silently converted into that accounting currency.

Example:

```json
{
  "kling": { "kling-4.0": 0.10, "kling-4.5-preview": 0.07 },
  "veo": { "veo-3.1-fast-generate-001": 0.12 },
  "runway": { "Gen-4.5": 0.12 }
}
```

This is an administrator-supplied example rate table, not a claim about provider prices. Use rates expressed in the same accounting currency before enabling automatic cost comparison and budget enforcement.

## API

- `GET /api/video-orchestrator/capabilities`: model capabilities and pricing metadata.
- `POST /api/video-orchestrator/estimate`: validates a requested model configuration and returns the estimate. For `providerId: "automatic"`, it returns estimates for currently configured and allowed providers.
- `POST /api/video-orchestrator/plan`: the existing server-side routing planner. Manual selection now fails explicitly when the selected provider/model cannot satisfy duration, resolution, audio or mode, rather than silently selecting another provider.

The planner validates model duration/resolution/mode/audio before queueing. For automatic requests above 30 seconds, the Kling candidate switches to Kling 4.5 Preview (3–45 seconds) when the requested resolution/audio mode is compatible and the provider is enabled. A manual model incompatibility is rejected before any job is created.

## Primary references

- Kling 4.5 Preview limits and native audio: https://kling.ai/release-note/release-notes/Kling_4_5_Preview
- Kling 4.5 Preview API and 3–45 s image-to-video schema: https://kling.ai/document-api/api/video/4-5-preview/image-to-video
- Kling API prices: https://kling.ai/document-api/pricing/base/video
- Kling 4.0 / Flash duration and model comparison: https://kling.ai/quickstart/kling-4-model-user-guide
- Veo 3.1 durations and audio capability: https://docs.cloud.google.com/gemini/platform/models/veo/3-1-generate
- Google Cloud Veo 3.1 output resolutions (4K only on standard generate-001): https://docs.cloud.google.com/gemini/platform/models/veo/3-1-generate\n- Google Cloud Veo prices: https://cloud.google.com/model-garden/pricing
- Runway API duration and Gen-4.5 endpoint limits: https://docs.dev.runwayml.com/api/
- Runway Dev price list: https://docs.dev.runwayml.com/guides/pricing/


## Live provider account status

- `GET /api/provider-accounts/status` queries account information only from the Node backend; API keys and service-account credentials are never sent to the browser.
- Kling: reads active resource packages from `GET /account/costs`. The provider documents that remaining-quantity statistics can lag by up to 12 hours. The UI therefore labels this as package balance, not an exact real-time wallet balance.
- Runway Dev: reads `creditBalance` from `GET /v1/organization`, scoped to the API organization/key.
- Google Veo: the generation API does not expose a monetary account balance. The UI points to Google Cloud Billing rather than fabricating an amount.
- Replicate and fal.ai: no live balance is displayed until a supported account-balance endpoint is integrated for the configured account.
- An API error for one provider does not prevent the other provider balances from being returned. Refresh is manual and occurs when the user opens the video-generation panel or changes provider settings.

Primary account-status references:
- Kling account resource packages: https://kling.ai/document-api/apiReference/accountInfoInquiry
- Kling balance deduction reporting and delay notes: https://kling.ai/document-api/api/assets/billing-deduction/balance
- Runway organization credit balance: https://docs.dev.runwayml.com/api/
- Runway API credits are distinct from credits in the consumer web app: https://help.runwayml.com/hc/en-us/articles/21668552945171-Runway-API-FAQs


## Veo 3.1 video extension

The studio exposes extension only for a completed Veo 3.1 job whose generated MP4 is stored as a `gs://` object. The source must be 1–30 seconds, 24 fps, 720p/1080p/4K and 16:9 or 9:16. Each extension adds exactly 7 seconds and the documented output can reach 37 seconds. The adapter sends a new long-running Veo `:predictLongRunning` operation with the source video URI and a distinct output prefix under the configured GCS destination.

The extension is a separate child job linked to the original job. The original GCS object and project video record are not overwritten; the extension result is registered as a separate generated asset. The UI requires a continuation prompt and exposes progress/cancellation through the existing video-job lifecycle.

This initial integration intentionally does not chain another extension from the 37-second output: the documented Veo input limit for extension is 30 seconds. Imported/local videos, non-GCS URLs, non-MP4 objects, jobs without a successful result, and unsupported metadata are rejected. The provider remains responsible for validating the actual media stream (including frame rate); the studio records the source metadata from its own generation job and does not claim to inspect remote GCS bytes.

Official documentation: https://docs.cloud.google.com/gemini/platform/models/video/extend-videos


## Kling O1 next-shot continuation

For a completed Kling job, the panel can submit a separate Kling O1 generation using the original result as a `feature_video` reference at `POST /omni-video/kling-o1`. The prompt asks the model to generate the next shot while preserving character appearance, wardrobe, environment and visual style. The source video must be 3–10 seconds in this adapter; the new generated segment is 3–10 seconds at 720p or 1080p. The request can retain the reference video's original audio or disable it.

This is **video-reference continuation**, not a guaranteed frame-accurate extension. Kling O1 generates a new shot guided by the reference; it does not guarantee that the first output frame matches the final source frame, and the studio does not concatenate the two files automatically. Each continuation is stored as a separate child job and media asset. The original video record is not overwritten, and this initial UI does not allow chaining a continuation from another continuation.

The provider documentation specifies MP4/MOV reference video, up to 200 MB, 3–10 seconds, 24–60 fps, and supported dimensions between 700 and 2160 pixels. The studio checks the known source duration and HTTPS result URL; it does not download or inspect remote media bytes, so Kling remains the final validator for codec, file size, dimensions and frame rate. This flow uses the current `/omni-video/kling-o1` endpoint and `/tasks` polling API. It does not use the legacy V1.0-only video-extension endpoint.

Official references:
- Kling O1 video generation and feature-video reference: https://kling.ai/document-api/api/video/o1
- Kling O1 API task polling: https://kling.ai/document-api/apiReference/model/OmniVideo
- Kling legacy video extension release note (V1.0 only): https://kling.ai/document-api/updates/api


## Montagem de extensões e continuações na timeline

Jobs concluídos de extensão Veo e continuação Kling O1 são registrados como ativos de vídeo com metadados de origem (job pai, vídeo/cena, tipo do segmento e duração). No Editor de sequência, a área **Trechos gerados disponíveis** permite inserir esses ativos como novos clipes. O clipe mantém a referência ao vídeo/cena de origem, mas usa o arquivo do segmento como fonte de mídia; o original não é substituído.

A pré-visualização reproduz os clipes selecionados individualmente e permite avançar pela sequência automaticamente. Ela não simula a composição de transições: cortes, fades, dissolves e wipes são aplicados pelo renderizador FFmpeg na exportação final. O exportador envia cada fonte de mídia para o armazenamento temporário do projeto, renderiza um único MP4 H.264/AAC no backend e remove os objetos temporários após a renderização. Os arquivos de origem e segmentos continuam na biblioteca.
