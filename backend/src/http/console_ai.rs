//! Console AI routes (`docs/specs/ai.md`, Console). Thin handlers over
//! `auth::console::ai`; `ConsoleSession` guards every one.
use axum::extract::{Path, State};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::Value;

use crate::AppState;
use crate::ai::plans::{Method, Start};
use crate::auth::console::ai::{self, AiOverview, AiPlanWrite, PaymentWrite, PlanKind, ShopAi};
use crate::auth::console::audit::TableAction;
use crate::auth::console::session::ConsoleSession;
use crate::error::AppError;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/console/ai", get(overview))
        .route("/api/console/ai/service", put(set_service))
        .route("/api/console/ai/plans", post(create_plan))
        .route("/api/console/ai/plans/{plan_id}", patch(update_plan))
        .route("/api/console/shops/{business_id}/ai", get(shop))
        .route(
            "/api/console/shops/{business_id}/ai/payments",
            post(record_payment),
        )
        .route(
            "/api/console/shops/{business_id}/ai/payments/{payment_id}/reverse",
            post(reverse_payment),
        )
        .route("/api/console/shops/{business_id}/ai/gift", post(gift))
}

async fn overview(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<AiOverview>, AppError> {
    Ok(Json(ai::overview(&state).await?))
}

async fn shop(
    State(state): State<AppState>,
    _session: ConsoleSession,
    Path(business_id): Path<String>,
) -> Result<Json<ShopAi>, AppError> {
    Ok(Json(ai::shop(&state, &business_id).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ServiceRequest {
    paused: bool,
    how_to_pay: String,
    daily_questions: i32,
    expected_version: i32,
    reason: String,
    idempotency_key: String,
}

async fn set_service(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<ServiceRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    let write = ai::ServiceWrite {
        paused: body.paused,
        how_to_pay: body.how_to_pay,
        daily_questions: body.daily_questions,
        expected_version: body.expected_version,
    };
    Ok(Json(
        ai::set_service(&state, &session, &write, &action).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PlanRequest {
    kind: PlanKind,
    name: String,
    questions: i32,
    currency: String,
    price_1: Option<String>,
    price_6: Option<String>,
    price_12: Option<String>,
    offered: bool,
    position: i32,
    expected_version: Option<i32>,
    reason: String,
    idempotency_key: String,
}

impl PlanRequest {
    fn write(self) -> AiPlanWrite {
        AiPlanWrite {
            kind: self.kind,
            name: self.name,
            questions: self.questions,
            currency: self.currency,
            price_1: self.price_1,
            price_6: self.price_6,
            price_12: self.price_12,
            offered: self.offered,
            position: self.position,
        }
    }
}

async fn create_plan(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<PlanRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        ai::create_plan(&state, &session, &body.write(), &action).await?,
    ))
}

async fn update_plan(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(plan_id): Path<String>,
    Json(body): Json<PlanRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    let expected = body
        .expected_version
        .ok_or_else(|| AppError::validation("Reload the page and try again."))?;
    Ok(Json(
        ai::update_plan(&state, &session, &plan_id, &body.write(), expected, &action).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PaymentRequest {
    plan_id: String,
    months: i32,
    amount: String,
    currency: String,
    method: Method,
    reference: String,
    received_on: chrono::NaiveDate,
    request_id: Option<String>,
    start: Start,
    reason: String,
    idempotency_key: String,
}

async fn record_payment(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(business_id): Path<String>,
    Json(body): Json<PaymentRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    let write = PaymentWrite {
        plan_id: body.plan_id,
        months: body.months,
        amount: body.amount,
        currency: body.currency,
        method: body.method,
        reference: body.reference,
        received_on: body.received_on,
        request_id: body.request_id,
        start: body.start,
    };
    Ok(Json(
        ai::record_payment(&state, &session, &business_id, &write, &action).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReverseRequest {
    reason: String,
    idempotency_key: String,
}

async fn reverse_payment(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path((business_id, payment_id)): Path<(String, String)>,
    Json(body): Json<ReverseRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        ai::reverse_payment(&state, &session, &business_id, &payment_id, &action).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GiftRequest {
    questions: i32,
    days: i32,
    reason: String,
    idempotency_key: String,
}

async fn gift(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(business_id): Path<String>,
    Json(body): Json<GiftRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        ai::gift(
            &state,
            &session,
            &business_id,
            body.questions,
            body.days,
            &action,
        )
        .await?,
    ))
}
