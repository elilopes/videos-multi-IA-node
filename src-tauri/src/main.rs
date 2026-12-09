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
    let api_key = match secret_entry(&provider_id)?.get_password() {
        Ok(value) => value,
        Err(keyring::Error::NoEntry) => return Ok(serde_json::json!({
            "provider_id": provider_id, "state": "unconfigured", "balance": null, "unit": "",
            "label": "Nenhuma chave cadastrada", "used": null, "total": null,
            "checked_at": checked_at, "message": "Cadastre uma API Key no cofre seguro."
        })),
        Err(e) => return Err(format!("Não foi possível ler a chave do cofre: {e}")),
    };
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
    let api_key = match secret_entry(&provider_id)?.get_password() {
        Ok(value) => value,
        Err(keyring::Error::NoEntry) => return Err(format!("Nenhuma API Key cadastrada para {provider_id}.")),
        Err(e) => return Err(format!("Não foi possível ler a credencial do cofre: {e}")),
    };
    let allowed_hosts: &[&str] = match provider_id.as_str() {
        "openai" | "openai-image" => &["api.openai.com"],
        "gemini" | "veo" => &["generativelanguage.googleapis.com", "aiplatform.googleapis.com"],
        "claude" => &["api.anthropic.com"],
        "kling" => &["api-singapore.klingai.com", "api.klingai.com"],
        "runway" => &["api.dev.runwayml.com"],
        "elevenlabs" => &["api.elevenlabs.io"],
        "minimax" => &["api.minimax.io", "www.minimax.io"],
        "huggingface" => &["router.huggingface.co", "api-inference.huggingface.co"],
        _ => return Err("Provedor sem política de host aprovada para transporte autenticado.".into()),
    };
    let base = reqwest::Url::parse(&base_url).map_err(|_| "Base URL inválida.".to_string())?;
    if base.scheme() != "https" || base.host_str().is_none() || !allowed_hosts.contains(&base.host_str().unwrap_or("")) || base.username() != "" || base.password().is_some()
        || base.query().is_some() || base.fragment().is_some() {
        return Err("O endpoint do provedor deve ser uma URL HTTPS válida, sem usuário, senha, query ou fragmento.".into());
    }
    if endpoint.is_empty() || endpoint.starts_with("//") || endpoint.contains('\\') ||
        endpoint.split('/').any(|part| part == ".." || part == ".") ||
        endpoint.contains("://") || endpoint.contains('#') {
        return Err("Caminho de API inválido. Informe somente um caminho relativo ao endpoint configurado.".into());
    }
    let mut normalized_base = base.clone();
    if !normalized_base.path().ends_with('/') { normalized_base.set_path(&format!("{}/", normalized_base.path())); }
    let url = normalized_base.join(endpoint.trim_start_matches('/')).map_err(|_| "Caminho de API inválido.".to_string())?;
    if url.scheme() != "https" || url.host_str() != base.host_str() || url.port_or_known_default() != base.port_or_known_default() {
        return Err("A requisição não pode sair da origem HTTPS configurada.".into());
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
    match auth_mode.as_str() {
        "bearer" => { request = request.bearer_auth(&api_key); }
        "x-api-key" => { request = request.header("x-api-key", &api_key); }
        "xi-api-key" => { request = request.header("xi-api-key", &api_key); }
        _ => return Err("Modo de autenticação não permitido.".into()),
    }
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
        Ok(value) => Some(value),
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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![save_api_key, get_api_key_status, remove_api_key, get_provider_credits, secure_provider_request, download_hf_model])
        .run(tauri::generate_context!())
        .expect("failed to run MultiAI Film Studio");
}
