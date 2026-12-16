//! The AI providers through Rig: one streaming model for a payer's key, the
//! one-word key try, and what a provider's failure means. Provider error
//! text is never logged, stored or shown; only its status and stable code
//! decide anything.

use std::time::Duration;

use rig::completion::{CompletionRequest, Effort, GenerationOptions, PromptError, Usage};
use rig::error::{ErrorKind, ErrorReport, ProviderError};
use rig::http_client::ReqwestClient;
use rig::providers::openai::wire::{DEEPSEEK, OPENAI, OpenAIConfig, OpenAiWire};

use super::ledger::{Access, Spent};
use super::{AiConfig, Payer, Provider, SecretKey, StopCode};
use crate::outbound::AI_IDLE_TIMEOUT;

/// Shorter than a request may take, so the form always gets an answer.
const TRY_TIMEOUT: Duration = Duration::from_secs(30);
/// The smallest answer OpenAI lets a request ask for.
const TRY_TOKENS: u64 = 16;

/// A provider's model on one key. Both wires stream, take tools and work
/// with `AgentBuilder`.
pub(crate) type AnswerModel = rig::driver::Model<OpenAiWire, ReqwestClient>;

/// The model for one key, or `None` when the provider is off on this server.
pub(crate) fn answer_model(
    config: &AiConfig,
    provider: Provider,
    model: &str,
    key: &SecretKey,
) -> Option<AnswerModel> {
    let (url, http) = config.reach(provider)?;
    let dialect = match provider {
        Provider::OpenAi => &OPENAI,
        Provider::DeepSeek => &DEEPSEEK,
    };
    let transport = ReqwestClient::from(http);
    // The address is always given, so Rig never reads one from the
    // environment.
    let client = OpenAIConfig::with_key(dialect, key.expose())
        .with_base_url(url)
        .connect(transport.clone());
    let wire = match provider {
        Provider::OpenAi => OpenAiWire::Responses(client.responses(model).wire.with_store(false)),
        Provider::DeepSeek => OpenAiWire::Chat(client.chat(model).wire),
    };
    Some(AnswerModel::new(wire, transport).with_idle_timeout(Some(AI_IDLE_TIMEOUT)))
}

/// What trying a key showed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum KeyTry {
    Works,
    Refused,
    NoCredit,
    /// The provider could not be asked, so the key is neither good nor bad.
    Unreachable,
}

/// Ask for one word with a key. Not a list of models, so a key limited to
/// answering works too.
pub(crate) async fn try_key(config: &AiConfig, provider: Provider, key: &SecretKey) -> KeyTry {
    let Some(model) = answer_model(config, provider, config.model_name(provider), key) else {
        return KeyTry::Unreachable;
    };
    let mut request = CompletionRequest::new("Reply with the word: ready");
    request.max_tokens = Some(TRY_TOKENS);
    let mut options = GenerationOptions::new();
    options.reasoning = Some(Effort::Low.into());
    request.options = options;
    let error = match tokio::time::timeout(TRY_TIMEOUT, model.call(request)).await {
        Err(_) => return KeyTry::Unreachable,
        Ok(Ok(_)) => return KeyTry::Works,
        Ok(Err(error)) => error,
    };
    // The provider took the request and answered, only not with a word.
    if matches!(error, ProviderError::Response(_)) {
        return KeyTry::Works;
    }
    match stop_of(&error) {
        StopCode::KeyRefused => KeyTry::Refused,
        StopCode::KeyNoCredit => KeyTry::NoCredit,
        _ => {
            let report = error.report();
            tracing::warn!(
                provider = provider.as_str(),
                status = report.http_status,
                code = stable_code(&report),
                "an AI key could not be tried"
            );
            KeyTry::Unreachable
        }
    }
}

/// The report's code when it looks like one: lower-case words, never text.
fn stable_code(report: &ErrorReport) -> Option<&str> {
    report.code.as_deref().filter(|code| {
        (1..=60).contains(&code.len())
            && code
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
    })
}

/// What a provider's failure means, from its status and stable code only.
pub(crate) fn stop_of(error: &ProviderError) -> StopCode {
    if let ProviderError::Http(transport) = error
        && let rig::http_client::Error::Transient(source) = &**transport
        && let Some(source) = source.downcast_ref::<reqwest::Error>()
        && source.is_timeout()
        && !source.is_connect()
    {
        return StopCode::TooSlow;
    }
    stop_of_report(&error.report())
}

pub(crate) fn stop_of_report(report: &ErrorReport) -> StopCode {
    match stable_code(report) {
        Some(
            "insufficient_quota"
            | "billing_hard_limit_reached"
            | "billing_not_active"
            | "insufficient_balance"
            | "credit_balance_exhausted"
            | "organization_usage_limit_exceeded"
            | "project_usage_limit_exceeded",
        ) => return StopCode::KeyNoCredit,
        Some(code) if code.ends_with("_spend_limit_exceeded") => return StopCode::KeyNoCredit,
        Some("invalid_api_key" | "account_deactivated") => return StopCode::KeyRefused,
        // The server's place or settings, not the key.
        Some("unsupported_country_region_territory" | "model_not_found") => {
            return StopCode::ServiceDown;
        }
        _ => {}
    }
    match (report.kind, report.http_status) {
        (_, Some(401 | 403)) => StopCode::KeyRefused,
        (_, Some(402)) => StopCode::KeyNoCredit,
        (_, Some(408 | 504)) | (ErrorKind::Timeout, _) => StopCode::TooSlow,
        _ => StopCode::ServiceDown,
    }
}

/// `stop_of` for a whole agent run.
pub(crate) fn stop_of_run(error: &PromptError) -> StopCode {
    match error {
        PromptError::Provider(error) => stop_of(error),
        PromptError::Report(report) => stop_of_report(report),
        // Every round went to look-ups and no answer was written.
        PromptError::MaxTurns { .. } => StopCode::Empty,
        _ => StopCode::ServiceDown,
    }
}

/// Log a failed answer: an error when Kawave's own key or service is the
/// trouble, because only the operator can fix that.
pub(crate) fn log_stop(access: &Access, report: Option<&ErrorReport>, stop: StopCode) {
    let status = report.and_then(|report| report.http_status);
    let code = report.and_then(stable_code);
    let provider = access.provider.as_str();
    if access.payer == Payer::Kawave {
        tracing::error!(
            provider,
            status,
            code,
            stop = stop.as_str(),
            "Kawave AI did not answer"
        );
    } else {
        tracing::info!(
            provider,
            status,
            code,
            stop = stop.as_str(),
            "a shop's AI key did not answer"
        );
    }
}

fn add(total: &mut Option<i64>, more: Option<i64>) {
    if let Some(more) = more {
        *total = Some(total.unwrap_or(0).saturating_add(more));
    }
}

impl Spent {
    /// Add one model call's tokens.
    pub(crate) fn add_usage(&mut self, usage: &Usage) {
        let tokens = |count: Option<u64>| count.and_then(|count| i64::try_from(count).ok());
        add(&mut self.tokens_in, tokens(usage.input_tokens));
        add(&mut self.tokens_cached, tokens(usage.cached_input_tokens));
        add(&mut self.tokens_out, tokens(usage.output_tokens));
    }

    /// What the tokens cost, in millionths of a US dollar, rounded up. Both
    /// providers count cached tokens inside the tokens they read. `None` for
    /// a model without a price here.
    ///
    /// Not Rig's own figure: its price list has only DeepSeek's cheaper hours,
    /// and it would change with a Rig update.
    pub(crate) fn price(&mut self, provider: Provider, model: &str) {
        // Hundredths of a millionth of a dollar for one token: read, read
        // from cache, written.
        let (read, cached, written) = match (provider, model) {
            (Provider::OpenAi, "gpt-6-luna") => (10, 1, 50),
            // DeepSeek's dearest hours.
            (Provider::DeepSeek, "deepseek-flash") => (30, 30, 120),
            _ => return,
        };
        let (Some(tokens_in), Some(tokens_out)) = (self.tokens_in, self.tokens_out) else {
            return;
        };
        let tokens_cached = self.tokens_cached.unwrap_or(0).clamp(0, tokens_in);
        let hundredths = (tokens_in - tokens_cached)
            .saturating_mul(read)
            .saturating_add(tokens_cached.saturating_mul(cached))
            .saturating_add(tokens_out.saturating_mul(written));
        self.cost_micros = Some(hundredths.saturating_add(99) / 100);
    }
}

#[cfg(test)]
mod tests {
    use axum::http::StatusCode;

    use super::*;

    fn failure(status: u16, body: &str) -> ProviderError {
        ProviderError::from_http_response(StatusCode::from_u16(status).unwrap(), body)
    }

    #[test]
    fn failures_map_by_status_and_stable_code() {
        let quota = r#"{"error":{"message":"You exceeded","type":"insufficient_quota","code":"insufficient_quota"}}"#;
        let credit = r#"{"error":{"message":"No","code":"credit_balance_exhausted"}}"#;
        let spend = r#"{"error":{"message":"No","code":"project_spend_limit_exceeded"}}"#;
        let project = r#"{"error":{"message":"No","code":"project_usage_limit_exceeded"}}"#;
        let organization =
            r#"{"error":{"message":"No","code":"organization_usage_limit_exceeded"}}"#;
        let pace =
            r#"{"error":{"message":"Slow down","type":"requests","code":"rate_limit_exceeded"}}"#;
        let region = r#"{"error":{"message":"No","code":"unsupported_country_region_territory"}}"#;
        let model = r#"{"error":{"message":"No","code":"model_not_found"}}"#;
        for (status, body, stop) in [
            (
                401,
                r#"{"error":{"message":"Incorrect API key","code":"invalid_api_key"}}"#,
                StopCode::KeyRefused,
            ),
            (401, "", StopCode::KeyRefused),
            (403, "", StopCode::KeyRefused),
            (403, region, StopCode::ServiceDown),
            (
                402,
                r#"{"error":{"message":"Insufficient Balance"}}"#,
                StopCode::KeyNoCredit,
            ),
            (429, quota, StopCode::KeyNoCredit),
            (429, credit, StopCode::KeyNoCredit),
            (403, spend, StopCode::KeyNoCredit),
            (429, project, StopCode::KeyNoCredit),
            (429, organization, StopCode::KeyNoCredit),
            (429, pace, StopCode::ServiceDown),
            (404, model, StopCode::ServiceDown),
            (400, "", StopCode::ServiceDown),
            (408, "", StopCode::TooSlow),
            (504, "", StopCode::TooSlow),
            (500, "", StopCode::ServiceDown),
            (503, "", StopCode::ServiceDown),
            // Text that only talks about credit changes nothing.
            (
                500,
                r#"{"error":{"message":"insufficient_quota invalid_api_key"}}"#,
                StopCode::ServiceDown,
            ),
        ] {
            assert_eq!(stop_of(&failure(status, body)), stop, "{status} {body}");
        }
        assert_eq!(
            stop_of(&ProviderError::Stalled(Duration::from_secs(60))),
            StopCode::TooSlow
        );
        assert_eq!(stop_of(&ProviderError::Truncated), StopCode::ServiceDown);
    }

    #[test]
    fn a_whole_run_fails_like_the_call_that_failed() {
        let error = PromptError::Provider(failure(402, ""));
        assert_eq!(stop_of_run(&error), StopCode::KeyNoCredit);
        for payer in [Payer::Kawave, Payer::OwnKey] {
            log_stop(
                &Access {
                    payer,
                    provider: Provider::OpenAi,
                    model: "stand-in".into(),
                    key: SecretKey::parse("test-key-not-a-real-one").unwrap(),
                },
                Some(&failure(402, "").report()),
                StopCode::KeyNoCredit,
            );
        }
    }

    #[test]
    fn a_code_that_reads_like_text_is_never_logged() {
        let report = failure(400, r#"{"error":{"code":"Your key test-key is bad"}}"#).report();
        assert!(report.code.is_some());
        assert_eq!(stable_code(&report), None);
    }

    #[test]
    fn usage_adds_up_and_keeps_unknown_figures_unknown() {
        let mut spent = Spent::default();
        spent.add_usage(&Usage::new());
        assert_eq!(spent.tokens_in, None);
        let mut usage = Usage::new();
        usage.input_tokens = Some(900);
        usage.cached_input_tokens = Some(100);
        usage.output_tokens = Some(40);
        spent.add_usage(&usage);
        spent.add_usage(&usage);
        assert_eq!(spent.tokens_in, Some(1800));
        assert_eq!(spent.tokens_cached, Some(200));
        assert_eq!(spent.tokens_out, Some(80));
        assert_eq!(spent.cost_micros, None);
        spent.price(Provider::OpenAi, "another-model");
        assert_eq!(spent.cost_micros, None);
        // 1600 at 0.10, 200 at 0.01 and 80 at 0.50: 202, and nothing twice.
        spent.price(Provider::OpenAi, "gpt-6-luna");
        assert_eq!(spent.cost_micros, Some(202));
        spent.price(Provider::DeepSeek, "deepseek-flash");
        assert_eq!(spent.cost_micros, Some(636));
        let mut unknown = Spent::default();
        unknown.price(Provider::OpenAi, "gpt-6-luna");
        assert_eq!(unknown.cost_micros, None);
        let mut small = Spent {
            tokens_in: Some(1),
            tokens_out: Some(0),
            ..Spent::default()
        };
        small.price(Provider::OpenAi, "gpt-6-luna");
        assert_eq!(small.cost_micros, Some(1));
    }
}
