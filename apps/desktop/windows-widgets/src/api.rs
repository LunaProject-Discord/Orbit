//! ウィジェットに出す内容をサーバーから取得する (apps/api の routes/widgets.ts)。
use std::sync::mpsc;
use std::time::Duration;

use chrono::NaiveDate;
use serde_json::Value;
use windows::core::{Result as WinResult, HSTRING};
use windows::Foundation::Uri;
use windows::Web::Http::Filters::{
    HttpBaseProtocolFilter, HttpCacheReadBehavior, HttpCacheWriteBehavior, HttpCookieUsageBehavior,
};
use windows::Web::Http::Headers::{
    HttpCredentialsHeaderValue, HttpMediaTypeWithQualityHeaderValue,
};
use windows::Web::Http::{HttpClient, HttpStatusCode};

use crate::cards::AGENDA_DAYS;
use crate::config::Config;
use crate::dates::add_days;

/// 取得できなかった理由。
#[derive(Debug)]
pub enum Failure {
    /// ログインが切れている。
    SignedOut,
    /// サーバーが古く、ウィジェットの口が無い。
    Unsupported,
    Failed(String),
}

const TIMEOUT: Duration = Duration::from_secs(15);

pub fn mail(config: &Config) -> Result<Value, Failure> {
    get(config, "/v1/widgets/mail")
}

pub fn agenda(config: &Config, today: NaiveDate) -> Result<Value, Failure> {
    let zone = iana_time_zone::get_timezone()
        .map_err(|error| Failure::Failed(format!("タイムゾーンが分からない: {error}")))?;
    let to = add_days(today, AGENDA_DAYS);
    get(
        config,
        &format!(
            "/v1/widgets/agenda?from={today}&to={to}&timeZone={}",
            zone.replace('+', "%2B")
        ),
    )
}

fn get(config: &Config, path: &str) -> Result<Value, Failure> {
    let failed = |error: windows::core::Error| Failure::Failed(format!("{error:?}"));
    let (status, body) = request(config, path).map_err(failed)?;
    match status {
        HttpStatusCode::Ok => match serde_json::from_str(&body) {
            Ok(value @ Value::Object(_)) => Ok(value),
            _ => Err(Failure::Failed("応答が JSON ではない".to_owned())),
        },
        HttpStatusCode::Unauthorized => Err(Failure::SignedOut),
        HttpStatusCode::NotFound => Err(Failure::Unsupported),
        other => Err(Failure::Failed(format!("HTTP {}", other.0))),
    }
}

fn request(config: &Config, path: &str) -> WinResult<(HttpStatusCode, String)> {
    let filter = HttpBaseProtocolFilter::new()?;
    // 転送先へログインのトークンを持ち出さない。
    filter.SetAllowAutoRedirect(false)?;
    filter.SetAllowUI(false)?;
    filter.SetCookieUsageBehavior(HttpCookieUsageBehavior::NoCookies)?;
    let cache = filter.CacheControl()?;
    cache.SetReadBehavior(HttpCacheReadBehavior::NoCache)?;
    cache.SetWriteBehavior(HttpCacheWriteBehavior::NoCache)?;
    let client = HttpClient::Create(&filter)?;
    let headers = client.DefaultRequestHeaders()?;
    headers.SetAuthorization(&HttpCredentialsHeaderValue::CreateFromSchemeWithToken(
        &HSTRING::from("Bearer"),
        &HSTRING::from(config.session_token.as_str()),
    )?)?;
    headers
        .Accept()?
        .Append(&HttpMediaTypeWithQualityHeaderValue::CreateFromMediaType(
            &HSTRING::from("application/json"),
        )?)?;

    let uri = Uri::CreateUri(&HSTRING::from(format!("{}{path}", config.server_url)))?;
    let operation = client.GetAsync(&uri)?;
    let (sender, receiver) = mpsc::channel();
    operation.when(move |result| {
        let _ = sender.send(result);
    })?;
    let response = match receiver.recv_timeout(TIMEOUT) {
        Ok(result) => result?,
        Err(_) => {
            operation.Cancel()?;
            receiver
                .recv()
                .unwrap_or_else(|_| Err(windows::core::Error::empty()))?
        }
    };
    let status = response.StatusCode()?;
    // 既定の GetAsync は本文まで読み終えてから返るので、ここでは待たない。
    let body = response.Content()?.ReadAsStringAsync()?.join()?;
    Ok((status, body.to_string()))
}
