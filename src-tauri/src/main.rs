#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{fs, path::PathBuf, process::Command};
use tauri::{AppHandle, Manager};

const KEYRING_SERVICE: &str = "com.elilopes.multiaifilmstudio";

fn secret_entry(provider_id: &str) -> Result<keyring::Entry, String> {
    if provider_id.trim().is_empty() || provider_id.len() > 100 {
        return Err("Identificador de provedor inválido.".into());
    }
    keyring::Entry::new(KEYRING_SERVICE, provider_id).map_err(|e| format!("Cofre do sistema indisponível: {e}"))
}

#[tauri::command]
fn save_api_key(provider_id: String, api_key: String) -> Result<(), String> {
    if api_key.trim().is_empty() || api_key.len() > 16_384 {
        return Err("Chave de API vazia ou com tamanho inválido.".into());
    }
    secret_entry(&provider_id)?.set_password(api_key.trim()).map_err(|e| format!("Não foi possível salvar no cofre do sistema: {e}"))
}

#[tauri::command]
fn save_provider_config(provider_id: String, api_key: String, base_url: String, model: String) -> Result<(), String> {
    if api_key.trim().is_empty() || api_key.len() > 16_384 || base_url.len() > 2048 || model.len() > 256 {
        return Err("Credencial, endpoint ou modelo possui tamanho inválido.".into());
    }
    let value = serde_json::json!({"kind":"provider-config","apiKey":api_key.trim(),"baseUrl":base_url.trim(),"model":model.trim()});
    secret_entry(&provider_id)?.set_password(&value.to_string()).map_err(|e| format!("Não foi possível salvar a configuração no cofre do sistema: {e}"))
}

fn unpack_provider_secret(raw: String) -> (String, String) {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
        if value.get("kind").and_then(|v|v.as_str()) == Some("provider-config") {
            return (value.get("apiKey").and_then(|v|v.as_str()).unwrap_or("").to_string(), value.get("baseUrl").and_then(|v|v.as_str()).unwrap_or("").to_string());
        }
    }
    (raw, String::new())
}

#[tauri::command]
fn get_api_key_status(provider_id: String) -> Result<bool, String> {
    match secret_entry(&provider_id)?.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(e) => Err(format!("Não foi possível consultar o cofre do sistema: {e}")),
    }
}

#[tauri::command]
fn remove_api_key(provider_id: String) -> Result<(), String> {
    match secret_entry(&provider_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Não foi possível remover a credencial: {e}")),
    }
}


#[tauri::command]
async fn get_provider_credits(provider_id: String) -> Result<serde_json::Value, String> {
    let checked_at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs().to_string();
    let stored_secret = match secret_entry(&provider_id)?.get_password() {
        Ok(value) => value,
        Err(keyring::Error::NoEntry) => return Ok(serde_json::json!({
            "provider_id": provider_id, "state": "unconfigured", "balance": null, "unit": "",
            "label": "Nenhuma chave cadastrada", "used": null, "total": null,
            "checked_at": checked_at, "message": "Cadastre uma API Key no cofre seguro."
        })),
        Err(e) => return Err(format!("Não foi possível ler a chave do cofre: {e}")),
    };
    let (api_key, _) = unpack_provider_secret(stored_secret);
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(20)).build()
        .map_err(|e| format!("Não foi possível preparar a consulta: {e}"))?;
    let (balance, unit, label, used, total) = match provider_id.as_str() {
        "runway" => {
            let response = client.get("https://api.dev.runwayml.com/v1/organization").bearer_auth(&api_key)
                .header("X-Runway-Version", "2024-11-06").send().await
                .map_err(|e| format!("Falha de conexão com Runway: {e}"))?;
            let status = response.status();
            if !status.is_success() { let body=response.text().await.unwrap_or_default(); return Err(format!("Runway HTTP {}: {}",status,body.chars().take(500).collect::<String>())); }
            let data: serde_json::Value=response.json().await.map_err(|e|format!("Resposta inválida do Runway: {e}"))?;
            let value=data.get("creditBalance").and_then(|v|v.as_f64()).ok_or_else(||"A API Runway não retornou creditBalance.".to_string())?;
            (value,"créditos".to_string(),"Saldo real da organização Runway".to_string(),None,None)
        }
        "elevenlabs" => {
            let response=client.get("https://api.elevenlabs.io/v1/user/subscription").header("xi-api-key",&api_key)
                .send().await.map_err(|e|format!("Falha de conexão com ElevenLabs: {e}"))?;
            let status=response.status();
            if !status.is_success(){let body=response.text().await.unwrap_or_default();return Err(format!("ElevenLabs HTTP {}: {}",status,body.chars().take(500).collect::<String>()));}
            let data:serde_json::Value=response.json().await.map_err(|e|format!("Resposta inválida do ElevenLabs: {e}"))?;
            let used=data.get("character_count").and_then(|v|v.as_f64()).ok_or_else(||"A API ElevenLabs não retornou character_count.".to_string())?;
            let total=data.get("character_limit").and_then(|v|v.as_f64()).ok_or_else(||"A API ElevenLabs não retornou character_limit.".to_string())?;
            ((total-used).max(0.0),"caracteres".to_string(),"Caracteres restantes no período de cobrança".to_string(),Some(used),Some(total))
        }
        "kling" => {
            let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
            let start_ms = now_ms.saturating_sub(365_u128 * 24 * 60 * 60 * 1000).to_string();
            let end_ms = now_ms.to_string();
            let response = client.get("https://api-singapore.klingai.com/account/costs")
                .bearer_auth(&api_key).query(&[("start_time", start_ms.as_str()), ("end_time", end_ms.as_str())])
                .send().await.map_err(|e| format!("Falha de conexão com Kling: {e}"))?;
            let status = response.status();
            if !status.is_success() { let body=response.text().await.unwrap_or_default(); return Err(format!("Kling HTTP {}: {}",status,body.chars().take(500).collect::<String>())); }
            let data:serde_json::Value=response.json().await.map_err(|e|format!("Resposta inválida do Kling: {e}"))?;
            let api_code=data.get("code").and_then(|v|v.as_i64()).unwrap_or(0);
            if api_code != 0 { return Err(format!("Kling API {}: {}",api_code,data.get("message").and_then(|v|v.as_str()).unwrap_or("erro reportado pelo provedor"))); }
            let packages=data.pointer("/data/resource_pack_subscribe_infos").and_then(|v|v.as_array())
                .ok_or_else(||"A API Kling não retornou a lista de pacotes de recursos.".to_string())?;
            let mut remaining=0.0_f64; let mut package_total=0.0_f64; let mut active=0_u64;
            for package in packages {
                if package.get("status").and_then(|v|v.as_str()) == Some("online") {
                    remaining += package.get("remaining_quantity").and_then(|v|v.as_f64()).unwrap_or(0.0);
                    package_total += package.get("total_quantity").and_then(|v|v.as_f64()).unwrap_or(0.0);
                    active += 1;
                }
            }
            (remaining,"unidades".to_string(),format!("{} pacote(s) ativo(s); consulta pode ter atraso de até 12 horas",active),Some((package_total-remaining).max(0.0)),Some(package_total))
        }
        "minimax" => {
            let response=client.get("https://www.minimax.io/v1/token_plan/remains").bearer_auth(&api_key)
                .header("Content-Type","application/json").send().await
                .map_err(|e|format!("Falha de conexão com MiniMax: {e}"))?;
            let status=response.status();
            if !status.is_success(){let body=response.text().await.unwrap_or_default();return Err(format!("MiniMax HTTP {}: {}",status,body.chars().take(500).collect::<String>()));}
            let data:serde_json::Value=response.json().await.map_err(|e|format!("Resposta inválida do MiniMax: {e}"))?;
            if let Some(code)=data.pointer("/base_resp/status_code").and_then(|v|v.as_i64()) {
                if code != 0 { return Err(format!("MiniMax API {}: {}",code,data.pointer("/base_resp/status_msg").and_then(|v|v.as_str()).unwrap_or("chave ou plano não reconhecido"))); }
            }
            let rows=data.get("model_remains").and_then(|v|v.as_array()).ok_or_else(||"A API MiniMax não retornou model_remains. Verifique se a chave é de um Token Plan.".to_string())?;
            let row=rows.iter().find(|r|r.get("model_name").and_then(|v|v.as_str()).map(|n|n.to_ascii_lowercase().contains("h3")||n.to_ascii_lowercase().contains("video")).unwrap_or(false))
                .or_else(||rows.first()).ok_or_else(||"A API MiniMax não retornou cotas para esta conta.".to_string())?;
            let percent=row.get("current_interval_remaining_percent").and_then(|v|v.as_f64())
                .or_else(||row.get("current_weekly_remaining_percent").and_then(|v|v.as_f64()))
                .ok_or_else(||"A resposta MiniMax não contém percentual de cota restante.".to_string())?;
            let model_name=row.get("model_name").and_then(|v|v.as_str()).unwrap_or("modelo");
            let weekly=row.get("current_weekly_remaining_percent").and_then(|v|v.as_f64());
            let label=if let Some(weekly_percent)=weekly { format!("Cota restante de {} · janela atual; semanal: {:.0}%",model_name,weekly_percent) } else { format!("Cota restante de {} · janela atual",model_name) };
            (percent,"%".to_string(),label,None,None)
        }
        _ => return Ok(serde_json::json!({
            "provider_id": provider_id, "state": "unsupported", "balance": null, "unit": "",
            "label": "Saldo não exposto por API para esta credencial", "used": null, "total": null,
            "checked_at": checked_at, "message": "O provedor não disponibiliza endpoint oficial de saldo para esta chave. Nenhum valor foi estimado."
        })),
    };
    Ok(serde_json::json!({
        "provider_id": provider_id, "state": "ok", "balance": balance, "unit": unit,
        "label": label, "used": used, "total": total, "checked_at": checked_at, "message": null
    }))
}


#[tauri::command]
async fn secure_provider_request(
    provider_id: String,
    base_url: String,
    endpoint: String,
    method: String,
    auth_mode: String,
    body: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    // The secret is read and used only inside the native process; it is never
    // returned to JavaScript, persisted in the webview, or written to logs.
    let stored_secret = match secret_entry(&provider_id)?.get_password() {
        Ok(value) => value,
        Err(keyring::Error::NoEntry) => return Err(format!("Nenhuma API Key cadastrada para {provider_id}.")),
        Err(e) => return Err(format!("Não foi possível ler a credencial do cofre: {e}")),
    };
    let (api_key, stored_base_url) = unpack_provider_secret(stored_secret);
    let base_url = if base_url.trim().is_empty() && !stored_base_url.is_empty() { stored_base_url } else { base_url };
    let allowed_hosts: &[&str] = match provider_id.as_str() {
        "openai" | "openai-image" => &["api.openai.com"],
        "openai-compatible" => &[],
        "gemini" | "veo" => &["generativelanguage.googleapis.com", "aiplatform.googleapis.com"],
        "claude" => &["api.anthropic.com"],
        "kling" => &["api-singapore.klingai.com", "api.klingai.com"],
        "runway" => &["api.dev.runwayml.com"],
        "elevenlabs" => &["api.elevenlabs.io"],
        "minimax" => &["api.minimax.io", "www.minimax.io"],
        "byteplus" => &["ark.ap-southeast.bytepluses.com"],
        "alibaba" => &["dashscope-intl.aliyuncs.com"],
        "luma" => &["api.lumalabs.ai"],
        "xai" => &["api.x.ai"],
        "bfl" => &["api.bfl.ai"],
        "hpcai" => &["api.hpc-ai.com"],
        "fal" => &["fal.run", "queue.fal.run"],
        "replicate" => &["api.replicate.com"],
        "siliconflow" => &["api.siliconflow.com"],
        "apiframe" => &["api.apiframe.ai"],
        "kie" => &["api.kie.ai"],
        "runapi" => &["runapi.ai"],
        "geodd" => &["geodd.com"],
        "higgsfield" => &["higgsfield.ai"],
        "omniakey" => &["omniakey.com"],
        "huggingface" => &["router.huggingface.co", "api-inference.huggingface.co"],
        _ => return Err("Provedor sem política de host aprovada para transporte autenticado.".into()),
    };
    let base = reqwest::Url::parse(&base_url).map_err(|_| "Base URL inválida.".to_string())?;
    let custom_compatible = provider_id == "openai-compatible";
    let local_host = matches!(base.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    let scheme_ok = base.scheme() == "https" || (custom_compatible && base.scheme() == "http" && local_host);
    if !scheme_ok || base.host_str().is_none() || (!custom_compatible && !allowed_hosts.contains(&base.host_str().unwrap_or(""))) || base.username() != "" || base.password().is_some()
        || base.query().is_some() || base.fragment().is_some() {
        return Err("O endpoint deve usar HTTPS; HTTP só é permitido para endpoints locais OpenAI-compatible em localhost.".into());
    }
    if endpoint.is_empty() || endpoint.starts_with("//") || endpoint.contains('\\') ||
        endpoint.split('/').any(|part| part == ".." || part == ".") ||
        endpoint.contains("://") || endpoint.contains('#') {
        return Err("Caminho de API inválido. Informe somente um caminho relativo ao endpoint configurado.".into());
    }
    let mut normalized_base = base.clone();
    if !normalized_base.path().ends_with('/') { normalized_base.set_path(&format!("{}/", normalized_base.path())); }
    let endpoint_path = if custom_compatible && base.path().trim_end_matches('/').ends_with("/v1") && endpoint.starts_with("/v1/") { &endpoint[4..] } else { endpoint.trim_start_matches('/') };
    let url = normalized_base.join(endpoint_path).map_err(|_| "Caminho de API inválido.".to_string())?;
    if url.scheme() != base.scheme() || url.host_str() != base.host_str() || url.port_or_known_default() != base.port_or_known_default() {
        return Err("A requisição não pode sair da origem configurada.".into());
    }
    let method = match method.to_ascii_uppercase().as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "DELETE" => reqwest::Method::DELETE,
        _ => return Err("Método HTTP não permitido. Use GET, POST ou DELETE.".into()),
    };
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::none())
        .build().map_err(|e| format!("Não foi possível preparar transporte seguro: {e}"))?;
    let mut request = client.request(method, url);
    if api_key != "__NO_AUTH__" { match auth_mode.as_str() {
        "bearer" => { request = request.bearer_auth(&api_key); }
        "x-api-key" => { request = request.header("x-api-key", &api_key); }
        "xi-api-key" => { request = request.header("xi-api-key", &api_key); }
        "x-goog-api-key" => { request = request.header("x-goog-api-key", &api_key); }
        "fal-key" => { request = request.header("Authorization", format!("Key {}", api_key)); }
        _ => return Err("Modo de autenticação não permitido.".into()),
    }}
    if provider_id == "claude" { request = request.header("anthropic-version", "2023-06-01"); }
    if let Some(payload) = body {
        request = request.json(&payload);
    }
    let mut response = request.send().await.map_err(|e| format!("Falha na chamada autenticada ao provedor: {e}"))?;
    let status = response.status().as_u16();
    let content_type = response.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let retry_after = response.headers().get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
    if response.content_length().map(|n| n > MAX_RESPONSE_BYTES as u64).unwrap_or(false) {
        return Err("Resposta do provedor excede o limite seguro de 8 MiB.".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("Falha ao ler resposta do provedor: {e}"))? {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("Resposta do provedor excede o limite seguro de 8 MiB.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let response_body = String::from_utf8(bytes).map_err(|_| "O provedor retornou uma resposta não textual; use o fluxo de download de arquivos.".to_string())?;
    Ok(serde_json::json!({
        "status": status,
        "ok": (200..300).contains(&status),
        "content_type": content_type,
        "retry_after": retry_after,
        "body": response_body
    }))
}

#[tauri::command]
async fn download_hf_model(app: AppHandle, model_id: String) -> Result<String, String> {
    let allowed = [
        ("ltx23", "Lightricks/LTX-2.3"),
        ("ltx2", "Lightricks/LTX-2"),
        ("wan21", "Wan-AI/Wan2.1-T2V-1.3B"),
        ("wan21i2v", "Wan-AI/Wan2.1-I2V-14B-480P"),
        ("wan22", "Wan-AI/Wan2.2-TI2V-5B"),
        ("minimaxh3", "MiniMaxAI/MiniMax-H3"),
        ("onlyflow", "obvious-research/onlyflow"),
        ("wan22prime", "batteryphil/Wan2.2-TI2V-5B-PRIME-Quant"),
        ("whisperprime", "ajajali09/whisper_prime_v2.2"),
        ("prime3b", "Klevin/PRIME-3B-v2.2"),
        ("one2345", "One-2-3-45/code"),
    ];
    let repo_owned = if let Some(value) = model_id.strip_prefix("custom:") {
        let parts: Vec<&str> = value.split("/").collect();
        let valid_part = |part: &str| !part.is_empty() && part.len() <= 96 && part != "." && part != ".." && part.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
        if parts.len() != 2 || !parts.iter().all(|part| valid_part(part)) {
            return Err("ID de repositório inválido. Use organização/modelo, sem espaços ou caminhos.".into());
        }
        value.to_string()
    } else {
        allowed.iter().find(|(id, _)| *id == model_id).map(|(_, repo)| repo.to_string())
            .ok_or_else(|| "Modelo não autorizado para download.".to_string())?
    };
    let base = app.path().app_data_dir().map_err(|e| format!("Pasta de dados indisponível: {e}"))?;
    let destination: PathBuf = base.join("models").join(repo_owned.replace("/", "--"));
    fs::create_dir_all(&destination).map_err(|e| format!("Não foi possível criar a pasta de modelos: {e}"))?;
    let destination_text = destination.to_string_lossy().to_string();
    let repo_for_command = repo_owned.clone();
    let token = match secret_entry("huggingface")?.get_password() {
        Ok(value) => Some(unpack_provider_secret(value).0),
        Err(keyring::Error::NoEntry) => None,
        Err(e) => return Err(format!("Não foi possível acessar o token Hugging Face: {e}")),
    };
    let output = tauri::async_runtime::spawn_blocking(move || {
        let mut command = Command::new("hf");
        command.args(["download", &repo_for_command, "--local-dir", &destination_text]);
        if let Some(token) = token { command.env("HF_TOKEN", token); }
        command.output()
    }).await.map_err(|e| format!("Falha ao iniciar o processo de download: {e}"))?
      .map_err(|e| format!("Comando 'hf' não encontrado. Instale huggingface_hub no desktop (python -m pip install -U huggingface_hub). Detalhe: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Download Hugging Face falhou: {}", stderr.chars().take(1800).collect::<String>()));
    }
    Ok(destination.to_string_lossy().to_string())
}


// Desktop video jobs are intentionally in-memory in this iteration.
// Durable persistence/recovery is deferred to the separate Rust runtime.
#[derive(Default)]
struct DesktopVideoJobs {
    jobs: std::sync::Mutex<Vec<serde_json::Value>>,
}

fn job_now() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let seconds = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    format!("{}", seconds)
}

fn valid_job_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 &&
        value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[tauri::command]
async fn tauri_video_job_submit(
    state: tauri::State<'_, DesktopVideoJobs>,
    input: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let provider = input.get("providerId").and_then(|v| v.as_str()).unwrap_or("");
    if provider != "kling" && provider != "runway" {
        return Err("No desktop, esta etapa oferece jobs Kling e Runway. Veo/Vertex AI ainda depende da integração nativa de Service Account.".into());
    }
    let project_id = input.get("projectId").and_then(|v| v.as_str()).unwrap_or("");
    let video_id = input.get("videoId").and_then(|v| v.as_str()).unwrap_or("");
    if !valid_job_id(project_id) || !valid_job_id(video_id) {
        return Err("projectId e videoId são obrigatórios e devem ser identificadores válidos.".into());
    }
    let prompt = input.get("prompt").and_then(|v| v.as_str()).unwrap_or("").trim();
    if prompt.is_empty() || prompt.len() > 2500 {
        return Err("Informe um prompt de 1 a 2500 caracteres.".into());
    }
    if provider == "runway" {
        let model_label = input.get("model").and_then(|v|v.as_str()).unwrap_or("Gen-4.5");
        let model = match model_label { "Gen-4 Turbo" | "gen4_turbo" => "gen4_turbo", "Gen-4.5" | "gen4.5" => "gen4.5", _ => return Err("Modelo Runway não permitido. Selecione Gen-4 Turbo ou Gen-4.5.".into()) };
        let mode = if input.get("mode").and_then(|v|v.as_str()) == Some("image-to-video") { "image-to-video" } else { "text-to-video" };
        if model == "gen4_turbo" && mode != "image-to-video" { return Err("Runway Gen-4 Turbo exige imagem inicial; para texto-para-vídeo selecione Gen-4.5.".into()); }
        if prompt.len() > 1000 { return Err("Runway aceita prompts de até 1.000 caracteres.".into()); }
        let duration = input.get("durationSeconds").and_then(|v|v.as_u64()).unwrap_or(5);
        if duration < 2 || duration > 10 { return Err("Runway aceita duração de 2 a 10 segundos.".into()); }
        let aspect = input.get("aspectRatio").and_then(|v|v.as_str()).unwrap_or("16:9");
        let ratio = match (mode, aspect) {
            ("image-to-video","9:16") => "720:1280",
            ("image-to-video","1:1") => "960:960",
            ("image-to-video",_) => "1280:720",
            ("text-to-video","9:16") => "720:1280",
            ("text-to-video","16:9") => "1280:720",
            _ => return Err("Runway text-to-video aceita somente proporções 16:9 e 9:16.".into())
        };
        let mut payload = serde_json::json!({ "model":model, "promptText":prompt, "ratio":ratio, "duration":duration, "audio":input.get("audioMode").and_then(|v|v.as_str())==Some("with-audio") });
        if mode == "image-to-video" {
            let image = input.get("sourceImage").and_then(|v|v.as_str()).unwrap_or("");
            if !(image.starts_with("data:image/png;base64,") || image.starts_with("data:image/jpeg;base64,")) || image.len() > 5 * 1024 * 1024 {
                return Err("Runway image-to-video exige PNG/JPEG em data URI de até 5 MiB.".into());
            }
            payload["promptImage"] = serde_json::json!(image);
        }
        let stored_secret = secret_entry("runway")?.get_password().map_err(|_|"Nenhuma API Key Runway cadastrada no cofre do sistema.".to_string())?;
        let (api_key, _) = unpack_provider_secret(stored_secret);
        let endpoint = if mode == "image-to-video" { "https://api.dev.runwayml.com/v1/image_to_video" } else { "https://api.dev.runwayml.com/v1/text_to_video" };
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(180)).redirect(reqwest::redirect::Policy::none()).build().map_err(|e|e.to_string())?;
        let response = client.post(endpoint).bearer_auth(api_key).header("X-Runway-Version","2024-11-06").json(&payload).send().await.map_err(|e|format!("Falha ao enviar job Runway: {e}"))?;
        let status = response.status();
        let data: serde_json::Value = response.json().await.map_err(|e|format!("Resposta Runway inválida: {e}"))?;
        if !status.is_success() { return Err(format!("Runway rejeitou o job (HTTP {}): {}",status.as_u16(),data.get("error").and_then(|v|v.as_str()).unwrap_or("erro sem mensagem"))); }
        let task_id = data.get("id").and_then(|v|v.as_str()).ok_or_else(||"Runway respondeu sem ID de tarefa.".to_string())?;
        let job = serde_json::json!({
            "id":format!("desktop-runway-{}-{}",job_now(),task_id),"projectId":project_id,"videoId":video_id,
            "sceneId":input.get("sceneId").cloned().unwrap_or(serde_json::Value::Null),
            "providerId":"runway","mode":mode,"prompt":prompt,"model":model_label,
            "status":"queued","progress":0,"providerTaskId":task_id,"cancelSupported":true,
            "createdAt":job_now(),"updatedAt":job_now()
        });
        state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?.insert(0,job.clone());
        return Ok(job);
    }
    let model = input.get("model").and_then(|v| v.as_str()).unwrap_or("kling-3.0");
    if !["kling-4.0","kling-4.0-flash","kling-3.0","kling-2.6","kling-2.5-turbo"].contains(&model) {
        return Err("Modelo Kling não permitido nesta integração.".into());
    }
    let mode = if input.get("mode").and_then(|v|v.as_str()) == Some("image-to-video") { "image-to-video" } else { "text-to-video" };
    let duration = input.get("durationSeconds").and_then(|v|v.as_u64()).unwrap_or(5);
    let max_duration = if model == "kling-4.0" { 30 } else if model == "kling-4.0-flash" { 20 } else { 15 };
    if duration < 3 || duration > max_duration { return Err(format!("Duração incompatível com {} (3 a {} segundos).", model, max_duration)); }
    let resolution = match input.get("resolution").and_then(|v|v.as_str()).unwrap_or("720p").to_ascii_lowercase().as_str() {
        "4k" if model == "kling-4.0" => "4k",
        "1080p" => "1080p",
        _ => "720p",
    };
    let aspect = match input.get("aspectRatio").and_then(|v|v.as_str()).unwrap_or("16:9") {
        "9:16" => "9:16", "1:1" => "1:1", _ => "16:9"
    };
    let mut settings = serde_json::json!({
        "resolution": resolution,
        "duration": duration,
        "audio": if input.get("audioMode").and_then(|v|v.as_str()) == Some("with-audio") {"native"} else {"off"},
        "multi_shot": false
    });
    let mut payload = serde_json::json!({
        "prompt": prompt,
        "settings": settings.clone(),
        "options": {"watermark_info":{"enabled":false}}
    });
    if mode == "image-to-video" {
        let source = input.get("sourceImage").and_then(|v|v.as_str()).unwrap_or("");
        let (mime, encoded) = source.split_once(";base64,").ok_or_else(||"Imagem inválida. Envie PNG/JPEG como data URL.".to_string())?;
        if !["data:image/png","data:image/jpeg"].contains(&mime) || encoded.is_empty() || encoded.len() > 11_200_000 {
            return Err("Imagem inválida. Use PNG ou JPEG com até 8 MiB.".into());
        }
        payload.as_object_mut().unwrap().remove("prompt");
        payload["contents"] = serde_json::json!([
            {"type":"prompt","text":prompt},
            {"type":"first_frame","url":encoded}
        ]);
    } else {
        settings["aspect_ratio"] = serde_json::json!(aspect);
        payload["settings"] = settings;
    }
    let stored_secret = secret_entry("kling")?.get_password()
        .map_err(|_|"Nenhuma API Key Kling cadastrada no cofre do sistema.".to_string())?;
    let (api_key, _) = unpack_provider_secret(stored_secret);
    let endpoint = format!("https://api-singapore.klingai.com/{}/{}", mode, model);
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(|e|e.to_string())?;
    let response = client.post(endpoint).bearer_auth(api_key).json(&payload).send().await
        .map_err(|e|format!("Falha ao enviar job Kling: {e}"))?;
    let status = response.status();
    let data: serde_json::Value = response.json().await.map_err(|e|format!("Resposta Kling inválida: {e}"))?;
    if !status.is_success() || data.get("code").and_then(|v|v.as_i64()).unwrap_or(0) != 0 {
        return Err(format!("Kling rejeitou o job (HTTP {}): {}", status.as_u16(), data.get("message").and_then(|v|v.as_str()).unwrap_or("erro sem mensagem")));
    }
    let task_id = data.pointer("/data/id").and_then(|v|v.as_str()).ok_or_else(||"Kling respondeu sem ID de tarefa.".to_string())?;
    let id = format!("desktop-{}-{}", job_now(), task_id);
    let job = serde_json::json!({
        "id":id,"projectId":project_id,"videoId":video_id,
        "sceneId":input.get("sceneId").cloned().unwrap_or(serde_json::Value::Null),
        "providerId":"kling","mode":mode,"prompt":prompt,"model":model,
        "status":"queued","progress":0,"providerTaskId":task_id,
        "cancelSupported":false,"createdAt":job_now(),"updatedAt":job_now()
    });
    state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?.insert(0, job.clone());
    Ok(job)
}

#[tauri::command]
fn tauri_video_jobs_list(state: tauri::State<'_, DesktopVideoJobs>, project_id: String) -> Result<Vec<serde_json::Value>, String> {
    let jobs = state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?;
    Ok(jobs.iter().filter(|j| project_id.is_empty() || j.get("projectId").and_then(|v|v.as_str()) == Some(project_id.as_str())).cloned().collect())
}

#[tauri::command]
async fn tauri_video_job_poll(state: tauri::State<'_, DesktopVideoJobs>, job_id: String) -> Result<serde_json::Value, String> {
    let (task_id, provider) = {
        let jobs = state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?;
        let job = jobs.iter().find(|j|j.get("id").and_then(|v|v.as_str())==Some(job_id.as_str())).ok_or_else(||"Job não encontrado nesta sessão desktop.".to_string())?;
        (job.get("providerTaskId").and_then(|v|v.as_str()).unwrap_or("").to_string(), job.get("providerId").and_then(|v|v.as_str()).unwrap_or("").to_string())
    };
    if provider == "runway" {
        let stored_secret = secret_entry("runway")?.get_password().map_err(|_|"Credencial Runway não encontrada no cofre.".to_string())?;
        let (api_key, _) = unpack_provider_secret(stored_secret);
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(45)).redirect(reqwest::redirect::Policy::none()).build().map_err(|e|e.to_string())?;
        let response = client.get(format!("https://api.dev.runwayml.com/v1/tasks/{}",task_id)).bearer_auth(api_key).header("X-Runway-Version","2024-11-06").send().await.map_err(|e|format!("Falha ao consultar Runway: {e}"))?;
        let status = response.status();
        let data: serde_json::Value = response.json().await.map_err(|e|format!("Resposta Runway inválida: {e}"))?;
        if !status.is_success() { return Err(format!("Consulta Runway falhou (HTTP {}).",status.as_u16())); }
        let remote = data.get("status").and_then(|v|v.as_str()).unwrap_or("PENDING");
        let state_name = match remote { "PENDING"|"THROTTLED"=>"queued", "RUNNING"=>"running", "SUCCEEDED"=>"succeeded", "FAILED"=>"failed", "CANCELED"=>"cancelled", _=>"running" };
        let output = data.get("output").and_then(|v|v.as_array()).and_then(|a|a.iter().find_map(|v|v.as_str())).map(|v|serde_json::json!(v)).unwrap_or(serde_json::Value::Null);
        let mut jobs = state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?;
        let job = jobs.iter_mut().find(|j|j.get("id").and_then(|v|v.as_str())==Some(job_id.as_str())).ok_or_else(||"Job não encontrado nesta sessão desktop.".to_string())?;
        job["status"] = serde_json::json!(state_name);
        job["progress"] = serde_json::json!(if state_name=="succeeded" {100} else {0});
        job["resultUrl"] = output;
        if state_name=="failed" { job["error"] = data.get("failure").cloned().unwrap_or(serde_json::json!("Runway informou falha na geração.")); }
        job["updatedAt"] = serde_json::json!(job_now());
        return Ok(job.clone());
    }
    if provider != "kling" { return Err("Provedor desktop não suportado para polling.".into()); }
    let stored_secret = secret_entry("kling")?.get_password().map_err(|_|"Credencial Kling não encontrada no cofre.".to_string())?;
    let (api_key, _) = unpack_provider_secret(stored_secret);
    let url = reqwest::Url::parse_with_params("https://api-singapore.klingai.com/tasks", &[("task_ids",task_id.as_str())]).map_err(|e|e.to_string())?;
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(45))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(|e|e.to_string())?;
    let response = client.get(url).bearer_auth(api_key).send().await.map_err(|e|format!("Falha ao consultar Kling: {e}"))?;
    let status = response.status();
    let data: serde_json::Value = response.json().await.map_err(|e|format!("Resposta Kling inválida: {e}"))?;
    if !status.is_success() || data.get("code").and_then(|v|v.as_i64()).unwrap_or(0)!=0 {
        return Err(format!("Consulta Kling falhou (HTTP {}).",status.as_u16()));
    }
    let item = data.pointer("/data/0").cloned().unwrap_or(serde_json::Value::Null);
    let remote = item.get("status").and_then(|v|v.as_str()).unwrap_or("processing");
    let state_name = match remote {"submitted"=>"queued","processing"=>"running","succeeded"=>"succeeded","failed"=>"failed",_=>"running"};
    let video_url = item.get("outputs").and_then(|v|v.as_array()).and_then(|a|a.iter().find(|v|v.get("type").and_then(|x|x.as_str())==Some("video"))).and_then(|v|v.get("url")).cloned().unwrap_or(serde_json::Value::Null);
    let mut jobs = state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?;
    let job = jobs.iter_mut().find(|j|j.get("id").and_then(|v|v.as_str())==Some(job_id.as_str())).ok_or_else(||"Job não encontrado nesta sessão desktop.".to_string())?;
    job["status"] = serde_json::json!(state_name);
    job["progress"] = serde_json::json!(if state_name=="succeeded" {100} else {0});
    job["resultUrl"] = video_url;
    if state_name=="failed" { job["error"] = item.get("message").cloned().unwrap_or(serde_json::json!("Kling informou falha na geração.")); }
    job["updatedAt"] = serde_json::json!(job_now());
    Ok(job.clone())
}

#[tauri::command]
async fn tauri_video_job_cancel(state: tauri::State<'_, DesktopVideoJobs>, job_id: String) -> Result<serde_json::Value, String> {
    let (provider, task_id, current) = {
        let jobs = state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?;
        let job = jobs.iter().find(|j|j.get("id").and_then(|v|v.as_str())==Some(job_id.as_str())).ok_or_else(||"Job não encontrado nesta sessão desktop.".to_string())?;
        (job.get("providerId").and_then(|v|v.as_str()).unwrap_or("").to_string(),job.get("providerTaskId").and_then(|v|v.as_str()).unwrap_or("").to_string(),job.get("status").and_then(|v|v.as_str()).unwrap_or("").to_string())
    };
    if ["succeeded","failed","cancelled","cancelled_local"].contains(&current.as_str()) {
        let jobs = state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?;
        return jobs.iter().find(|j|j.get("id").and_then(|v|v.as_str())==Some(job_id.as_str())).cloned().ok_or_else(||"Job não encontrado.".into());
    }
    if provider == "runway" {
        let stored_secret = secret_entry("runway")?.get_password().map_err(|_|"Credencial Runway não encontrada no cofre.".to_string())?;
        let (api_key, _) = unpack_provider_secret(stored_secret);
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(45)).redirect(reqwest::redirect::Policy::none()).build().map_err(|e|e.to_string())?;
        let response = client.delete(format!("https://api.dev.runwayml.com/v1/tasks/{}",task_id)).bearer_auth(api_key).header("X-Runway-Version","2024-11-06").send().await.map_err(|e|format!("Falha ao cancelar Runway: {e}"))?;
        if !response.status().is_success() { return Err(format!("Runway não confirmou o cancelamento (HTTP {}).",response.status().as_u16())); }
        let mut jobs = state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?;
        let job = jobs.iter_mut().find(|j|j.get("id").and_then(|v|v.as_str())==Some(job_id.as_str())).ok_or_else(||"Job não encontrado.".to_string())?;
        job["status"] = serde_json::json!("cancel_requested");
        job["cancelSupported"] = serde_json::json!(true);
        job["cancellationNote"] = serde_json::json!("Pedido de cancelamento remoto enviado ao Runway.");
        job["updatedAt"] = serde_json::json!(job_now());
        return Ok(job.clone());
    }
    let mut jobs = state.jobs.lock().map_err(|_|"Estado de jobs desktop indisponível.".to_string())?;
    let job = jobs.iter_mut().find(|j|j.get("id").and_then(|v|v.as_str())==Some(job_id.as_str())).ok_or_else(||"Job não encontrado nesta sessão desktop.".to_string())?;
    job["status"] = serde_json::json!("cancelled_local");
    job["cancelSupported"] = serde_json::json!(false);
    job["cancellationNote"] = serde_json::json!("A API Kling não oferece cancelamento remoto para esta tarefa. O acompanhamento local foi encerrado; a geração e eventual cobrança podem continuar no provedor.");
    job["updatedAt"] = serde_json::json!(job_now());
    Ok(job.clone())
}

fn main() {
    tauri::Builder::default()
        .manage(DesktopVideoJobs::default())
        .invoke_handler(tauri::generate_handler![save_api_key, save_provider_config, get_api_key_status, remove_api_key, get_provider_credits, secure_provider_request, download_hf_model, tauri_video_job_submit, tauri_video_jobs_list, tauri_video_job_poll, tauri_video_job_cancel])
        .run(tauri::generate_context!())
        .expect("failed to run MultiAI Film Studio");
}
