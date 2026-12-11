use axum::Json;
use axum::extract::{Path, Query, RawQuery, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::IntoResponse;
use chrono::NaiveDate;
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::business_access::ManagedActor;
use crate::domain::card::{CardSettlementRequest, post_card_settlement};
use crate::domain::cash::{
    CloseSessionRequest, MovementRequest, OpenSessionRequest, close_session, get_session,
    get_session_for_user, list_sessions, list_sessions_for_user, move_cash, open_session,
};
use crate::domain::custom_properties::{RecordKind, custom_query_from_raw};
use crate::domain::daily_money::{
    ExpenseCategoryWrite, create_expense_category, due_queue, list_expense_categories,
    reconciliation, update_expense_category,
};
use crate::domain::devices::{
    DeviceFilter, DevicePatch, DeviceView, IdentifierCorrection, WriteOffRequest,
    correct_identifier, get_device, list_device_page_filtered, list_devices_filtered, release_hold,
    update_device, write_off,
};
use crate::domain::document_corrections::{
    InvoiceCorrectionRequest, correct_legacy, correct_managed, invoice_date_window,
};
use crate::domain::home_summary::home_summary;
use crate::domain::invoice_drafts::DraftPostingLink;
use crate::domain::ledger::{
    DocumentSummary, DocumentView, RegisterPageFilter, RegisterPaymentFilter, RegisterSort,
    list_document_register_page_filtered, list_documents, list_origin_returns, load_document_pool,
};
use crate::domain::opening::{OpeningRequest, post_opening_dated};
use crate::domain::operational_reports::{
    OperationalReportFilter, operational_alerts, operational_report, operational_report_csv,
};
use crate::domain::party::get_party;
use crate::domain::payments::{
    CreditApplyRequest, ExpenseRequest, MoneyRequest, apply_customer_credit,
    apply_supplier_advance, post_advance_refund, post_customer_deposit_dated,
    post_customer_receipt_dated, post_deposit_refund, post_expense, post_supplier_advance_dated,
    post_supplier_payment_dated,
};
use crate::domain::pos_held_carts::{HeldCartPostingLink, HeldLinkedSale};
use crate::domain::purchase::{PurchaseRequest, post_purchase_dated};
use crate::domain::reports::{
    balance_sheet, balance_sheet_csv, general_ledger, party_csv, party_open, party_open_documents,
    party_statement, profit_and_loss, profit_and_loss_csv, stock_csv, stock_valuation,
    trial_balance, trial_balance_csv,
};
use crate::domain::returns::{
    PurchaseReturnRequest, SaleReturnPreview, SaleReturnPreviewRequest, SaleReturnRequest,
    post_purchase_return, post_sale_return, preview_sale_return,
};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleCommand, post_sale_authorized_command};
use crate::domain::stock_movements::{
    StockMovementFilter, list_stock_movements, stock_movements_csv,
};
use crate::domain::trade_in::{TradeInRequest, post_trade_in};
use crate::domain::transaction_date::DatedRequest;
use crate::domain::warranty::{
    ClaimPatch, ClaimWrite, PolicyWrite, create_claim, create_policy, get_warranty_snapshot,
    list_claim_page, list_claims, list_device_warranties, list_policies,
    list_warranty_snapshot_page, patch_claim,
};
use crate::error::AppError;

/// Next-page cursor on a paged CSV download (stock movements); absent on the
/// last page.
pub const NEXT_CURSOR_HEADER: &str = "x-next-cursor";

fn staff(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

/// Completing sales and running a till: staff whose job takes money.
fn sells(user: &AuthUser) -> Result<(), AppError> {
    staff(user)?;
    user.require_capability(Capability::SalesDocumentIssue)
}

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

/// A CSV download of the books also needs the export capability, checked
/// before the report query runs. JSON reads stay on the `books` role check.
fn financial_csv(user: &AuthUser, format: Option<&str>) -> Result<bool, AppError> {
    if format != Some("csv") {
        return Ok(false);
    }
    user.require_capability(Capability::FinancialExport)?;
    Ok(true)
}

pub(crate) fn cashier_may_view_doc(doc_type: &str) -> bool {
    matches!(
        doc_type,
        "sale"
            | "sale_return"
            | "customer_receipt"
            | "customer_deposit"
            | "customer_deposit_refund"
            | "cash_movement"
            | "warranty_claim"
    )
}

fn redact_for_role(mut view: DocumentView, role: Role) -> DocumentView {
    if role == Role::Cashier {
        for line in &mut view.lines {
            line.unit_cost = None;
        }
        view.journal_lines.clear();
    }
    view
}

fn redact_device_for_role(mut view: DeviceView, role: Role) -> DeviceView {
    if role == Role::Cashier {
        view.acquisition_cost = None;
        view.current_cost = None;
    }
    view
}

fn json_document(view: DocumentView, role: Role) -> Json<serde_json::Value> {
    Json(serde_json::to_value(redact_for_role(view, role)).unwrap())
}

fn created_document(view: DocumentView, role: Role) -> (StatusCode, Json<serde_json::Value>) {
    (StatusCode::CREATED, json_document(view, role))
}

#[derive(Debug, Deserialize)]
pub struct TypeQuery {
    pub doc_type: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DocumentPageQuery {
    pub scope: String,
    pub search: Option<String>,
    pub date_from: Option<NaiveDate>,
    pub date_to: Option<NaiveDate>,
    pub oldest_first: Option<bool>,
    pub offset: Option<i64>,
    pub limit: Option<i64>,
    /// Comma-separated `open | overdue | paid | due_soon`, sale scope only;
    /// filtered before paging. A row matches any listed state; `due_soon`
    /// rows are also `open`.
    pub payment_state: Option<String>,
    /// `<date|due|total|customer|number>_<asc|desc>`; overrides
    /// `oldest_first`. Due and total are sale scope only.
    pub sort: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DeviceQuery {
    pub imei: Option<String>,
    pub serial: Option<String>,
    pub status: Option<String>,
    pub variant_id: Option<String>,
    pub location_id: Option<String>,
    /// Comma-separated device ids, at most [`DEVICE_IDS_MAX`].
    pub ids: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DevicePageQuery {
    pub imei: Option<String>,
    pub serial: Option<String>,
    pub status: Option<String>,
    pub variant_id: Option<String>,
    pub location_id: Option<String>,
    /// Comma-separated device ids, at most [`DEVICE_IDS_MAX`].
    pub ids: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

/// Most device ids one `ids` lookup may name; screens ask in chunks.
const DEVICE_IDS_MAX: usize = 100;

/// Optional exact location filter for the transfer picker.
fn device_location_filter(value: Option<&str>) -> Result<Option<&str>, AppError> {
    match value {
        Some(id) if id.is_empty() || id.len() > 128 || id.chars().any(char::is_control) => {
            Err(AppError::validation("Choose a valid location."))
        }
        other => Ok(other),
    }
}

/// The `ids` list as separate device ids: blanks dropped, duplicates kept
/// once, at most [`DEVICE_IDS_MAX`].
fn device_ids_filter(value: Option<&str>) -> Result<Option<Vec<String>>, AppError> {
    let Some(raw) = value else {
        return Ok(None);
    };
    let mut ids: Vec<String> = Vec::new();
    for id in raw.split(',').map(str::trim).filter(|id| !id.is_empty()) {
        if id.len() > 128 || id.chars().any(char::is_control) {
            return Err(AppError::validation("Choose valid devices."));
        }
        if !ids.iter().any(|known| known == id) {
            ids.push(id.to_string());
        }
    }
    if ids.is_empty() {
        return Err(AppError::validation("Choose valid devices."));
    }
    if ids.len() > DEVICE_IDS_MAX {
        return Err(AppError::validation(format!(
            "Look up at most {DEVICE_IDS_MAX} devices at a time."
        )));
    }
    Ok(Some(ids))
}

#[cfg(test)]
mod device_filter_tests {
    use super::{DEVICE_IDS_MAX, device_ids_filter, device_location_filter};

    #[test]
    fn device_ids_are_split_trimmed_and_kept_once() {
        assert_eq!(device_ids_filter(None).unwrap(), None);
        assert_eq!(
            device_ids_filter(Some(" dev-1, dev-2,,dev-1 ")).unwrap(),
            Some(vec!["dev-1".to_string(), "dev-2".to_string()])
        );
        assert!(device_ids_filter(Some(" , ")).is_err());
        assert!(device_ids_filter(Some("dev-1,\u{7}")).is_err());
        let too_many = (0..=DEVICE_IDS_MAX)
            .map(|n| format!("dev-{n}"))
            .collect::<Vec<_>>()
            .join(",");
        assert!(device_ids_filter(Some(&too_many)).is_err());
    }

    #[test]
    fn device_location_must_be_a_plain_id() {
        assert_eq!(device_location_filter(None).unwrap(), None);
        assert_eq!(
            device_location_filter(Some("loc-main")).unwrap(),
            Some("loc-main")
        );
        assert!(device_location_filter(Some("")).is_err());
    }
}

/// Optional exact model filter for the editors' unit picker.
fn device_variant_filter(value: Option<&str>) -> Result<Option<&str>, AppError> {
    match value {
        Some(id) if id.is_empty() || id.len() > 128 || id.chars().any(char::is_control) => {
            Err(AppError::validation("Choose a valid item."))
        }
        other => Ok(other),
    }
}

#[derive(Debug, Deserialize)]
pub struct ReportQuery {
    pub as_of: Option<NaiveDate>,
    pub from_date: Option<NaiveDate>,
    pub to_date: Option<NaiveDate>,
    pub account_id: Option<String>,
    pub format: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct OpenDocumentsQuery {
    pub entry_kind: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DueQueueQuery {
    pub entry_kind: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ExpenseCategoryQuery {
    pub include_inactive: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct StockMovementQuery {
    pub from_date: Option<NaiveDate>,
    pub to_date: Option<NaiveDate>,
    pub location_id: Option<String>,
    pub variant_id: Option<String>,
    pub device_id: Option<String>,
    pub event_kind: Option<String>,
    pub search: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
    pub format: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct OperationalReportQuery {
    pub from_date: Option<NaiveDate>,
    pub to_date: Option<NaiveDate>,
    pub location_id: Option<String>,
    pub entry_kind: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
    pub format: Option<String>,
}

pub async fn create_purchase(
    State(state): State<AppState>,
    user: AuthUser,
    body: DatedRequest<PurchaseRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::PurchaseRecord)?;
    let pool = &__tenant_pool;
    let view = post_purchase_dated(pool, &user.id, body.command, body.date).await?;
    Ok(created_document(view, user.role))
}

pub async fn create_sale(
    State(state): State<AppState>,
    user: AuthUser,
    body: HeldLinkedSale,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    sells(&user)?;
    // Promotion review is enforced inside the sale transaction: a preview
    // token is required only when an automatic promotion actually applies,
    // so plain walk-in sales without promotions stay token-free.
    let pool = &__tenant_pool;
    // A linked invoice draft carries no authority: the sale is fully
    // revalidated and the draft is consumed in the same transaction.
    let draft = body.draft.map(|link| DraftPostingLink {
        link,
        sees_all: user.role != Role::Cashier,
    });
    let held_cart = match body.held_cart {
        Some(link) => Some(HeldCartPostingLink {
            link,
            sees_all: super::pos_held_carts::sees_all(&user, pool).await?,
        }),
        None => None,
    };
    // Price changes follow the effective per-person permission (role
    // default, cashier grant or accountant restriction); credit override
    // stays owner-only.
    let view = post_sale_authorized_command(
        pool,
        &user.id,
        user.can(Capability::PriceOverride),
        user.role == Role::Owner,
        SaleCommand {
            request: body.sale.command,
            date_input: body.sale.date,
            draft,
            held_cart,
        },
    )
    .await?;
    state.live.orders_changed(&user);
    Ok(created_document(view, user.role))
}

pub async fn sale_return_preview(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<SaleReturnPreviewRequest>,
) -> Result<Json<SaleReturnPreview>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::SaleReturn)?;
    Ok(Json(preview_sale_return(&__tenant_pool, body).await?))
}

pub async fn create_sale_return(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<SaleReturnRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::SaleReturn)?;
    let pool = &__tenant_pool;
    let view = post_sale_return(pool, &user.id, body).await?;
    Ok(created_document(view, user.role))
}

pub async fn create_purchase_return(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<PurchaseReturnRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::PurchaseRecord)?;
    let pool = &__tenant_pool;
    let view = post_purchase_return(pool, &user.id, body).await?;
    Ok(created_document(view, user.role))
}

pub async fn create_trade_in(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<TradeInRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    // A trade-in records a supplier purchase and a sale: it follows the
    // per-person `purchase_record` permission, and its sale prices follow
    // `price_override` like any other sale.
    user.require_capability(Capability::PurchaseRecord)?;
    let pool = &__tenant_pool;
    let view = post_trade_in(
        pool,
        &user.id,
        user.can(Capability::PriceOverride),
        user.role == Role::Owner,
        body,
    )
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::to_value(view).unwrap()),
    ))
}

pub async fn create_receipt(
    State(state): State<AppState>,
    user: AuthUser,
    body: DatedRequest<MoneyRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::CustomerPaymentRecord)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(
            post_customer_receipt_dated(pool, &user.id, body.command, body.date).await?,
            user.role,
        ),
    ))
}

pub async fn create_payment(
    State(state): State<AppState>,
    user: AuthUser,
    body: DatedRequest<MoneyRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::SupplierPaymentRecord)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(
            post_supplier_payment_dated(pool, &user.id, body.command, body.date).await?,
            user.role,
        ),
    ))
}

pub async fn create_deposit(
    State(state): State<AppState>,
    user: AuthUser,
    body: DatedRequest<MoneyRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::CustomerPaymentRecord)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(
            post_customer_deposit_dated(pool, &user.id, body.command, body.date).await?,
            user.role,
        ),
    ))
}

pub async fn create_advance(
    State(state): State<AppState>,
    user: AuthUser,
    body: DatedRequest<MoneyRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::SupplierPaymentRecord)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(
            post_supplier_advance_dated(pool, &user.id, body.command, body.date).await?,
            user.role,
        ),
    ))
}

pub async fn refund_deposit(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<MoneyRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    // Customer deposits (taking and refunding) follow the per-person
    // `customer_payment_record` permission.
    user.require_capability(Capability::CustomerPaymentRecord)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(post_deposit_refund(pool, &user.id, body).await?, user.role),
    ))
}

pub async fn refund_advance(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<MoneyRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::SupplierPaymentRecord)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(post_advance_refund(pool, &user.id, body).await?, user.role),
    ))
}

/// Spend a customer's open deposits and store credit on their open invoices.
/// Same permission as taking a deposit; posts today only.
pub async fn apply_deposit(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreditApplyRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::CustomerPaymentRecord)?;
    let pool = &__tenant_pool;
    Ok(created_document(
        apply_customer_credit(pool, &user.id, body).await?,
        user.role,
    ))
}

/// Spend a supplier's open advances on their open bills. Same permission as
/// sending an advance; posts today only.
pub async fn apply_advance(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreditApplyRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::SupplierPaymentRecord)?;
    let pool = &__tenant_pool;
    Ok(created_document(
        apply_supplier_advance(pool, &user.id, body).await?,
        user.role,
    ))
}

pub async fn create_expense(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<ExpenseRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::SupplierPaymentRecord)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(post_expense(pool, &user.id, body).await?, user.role),
    ))
}

pub async fn create_opening(
    State(state): State<AppState>,
    user: AuthUser,
    body: DatedRequest<OpeningRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(
            post_opening_dated(pool, &user.id, body.command, body.date).await?,
            user.role,
        ),
    ))
}

pub async fn documents(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<TypeQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    if user.role == Role::Cashier
        && let Some(doc_type) = query.doc_type.as_deref()
        && !cashier_may_view_doc(doc_type)
    {
        return Err(AppError::forbidden());
    }
    let pool = &__tenant_pool;
    let mut rows: Vec<DocumentSummary> = list_documents(pool, query.doc_type.as_deref()).await?;
    if user.role == Role::Cashier {
        rows.retain(|row| cashier_may_view_doc(&row.doc_type));
    }
    Ok(Json(serde_json::to_value(rows).unwrap()))
}

/// The register query a page, its totals and its counts share: the shop's
/// own property filters and sort, the payment states and the order.
pub(crate) struct RegisterQueryParts {
    pub custom: crate::domain::custom_properties::CustomRecordQuery,
    pub payment_states: Vec<RegisterPaymentFilter>,
    pub sort: Option<RegisterSort>,
}

pub(crate) async fn register_query_parts(
    pool: &sqlx::PgPool,
    user: &AuthUser,
    query: &DocumentPageQuery,
    raw_query: Option<&str>,
) -> Result<RegisterQueryParts, AppError> {
    // `cp_filter` (repeatable) and `cp_sort` by the shop's sale or purchase
    // properties; the register rejects a scope the user may not read.
    let custom_kind = if matches!(query.scope.as_str(), "sale" | "sale_return") {
        RecordKind::Sale
    } else {
        RecordKind::Purchase
    };
    let custom = if user.role == Role::Cashier && custom_kind.is_purchasing() {
        // Left to the register, which forbids purchase scopes to cashiers.
        Default::default()
    } else {
        custom_query_from_raw(pool, custom_kind, user.role, raw_query).await?
    };
    let payment_states = query
        .payment_state
        .as_deref()
        .map(RegisterPaymentFilter::parse_list)
        .transpose()?
        .unwrap_or_default();
    let sort = query.sort.as_deref().map(RegisterSort::parse).transpose()?;
    Ok(RegisterQueryParts {
        custom,
        payment_states,
        sort,
    })
}

pub async fn documents_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<DocumentPageQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    let parts = register_query_parts(pool, &user, &query, raw_query.as_deref()).await?;
    let page = list_document_register_page_filtered(
        pool,
        &RegisterPageFilter {
            scope: &query.scope,
            cashier_only: user.role == Role::Cashier,
            search: query.search.as_deref(),
            date_from: query.date_from,
            date_to: query.date_to,
            oldest_first: query.oldest_first.unwrap_or(false),
            offset: query.offset.unwrap_or(0),
            limit: query.limit.unwrap_or(50),
            payment_states: &parts.payment_states,
            sort: parts.sort,
            custom: &parts.custom,
        },
    )
    .await?;
    Ok(Json(serde_json::to_value(page).unwrap()))
}

pub async fn home_summary_get(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(home_summary(pool).await?).unwrap(),
    ))
}

pub async fn document(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    let view = load_document_pool(pool, &id).await?;
    if user.role == Role::Cashier && !cashier_may_view_doc(&view.doc_type) {
        return Err(AppError::forbidden());
    }
    Ok(json_document(view, user.role))
}

pub async fn document_returns(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    let origin = load_document_pool(pool, &id).await?;
    if user.role == Role::Cashier && !cashier_may_view_doc(&origin.doc_type) {
        return Err(AppError::forbidden());
    }
    let returns = list_origin_returns(pool, &id)
        .await?
        .into_iter()
        .map(|view| serde_json::to_value(redact_for_role(view, user.role)).unwrap())
        .collect::<Vec<_>>();
    Ok(Json(serde_json::to_value(returns).unwrap()))
}

pub async fn reverse(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<ReverseRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::DocumentReverse)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(
            reverse_document(pool, &user.id, &id, body).await?,
            user.role,
        ),
    ))
}

/// `GET /api/documents/{id}/corrections/date-window`: the dates the owner may
/// move a posted invoice to, or the plain reason it keeps its date.
pub async fn invoice_correction_date_window(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    if let crate::tenancy::TenantSelection::Managed(_) = &user.tenant {
        user.require_capability(Capability::CorrectionIssue)?;
    }
    Ok(Json(
        serde_json::to_value(invoice_date_window(&pool, &id).await?)
            .map_err(|_| AppError::internal())?,
    ))
}

/// `POST /api/documents/{id}/corrections`: the owner edits the customer, due
/// date, customer reference or notes of a posted invoice nothing is built on
/// (owner decision 18 Oct 2026). Current-password step-up; managed businesses
/// also need the canonical admin role under the business_access lock order.
pub async fn correct_invoice(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<InvoiceCorrectionRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    match &user.tenant {
        crate::tenancy::TenantSelection::Managed(_) => {
            user.require_capability(Capability::CorrectionIssue)?;
            correct_managed(&ManagedActor::from_user(&user)?, &id, body).await?;
        }
        crate::tenancy::TenantSelection::Legacy => {
            correct_legacy(&pool, &user, &id, body).await?;
        }
    }
    Ok(json_document(
        load_document_pool(&pool, &id).await?,
        user.role,
    ))
}

pub async fn devices(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<DeviceQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    let ids = device_ids_filter(query.ids.as_deref())?;
    let rows = list_devices_filtered(
        pool,
        DeviceFilter {
            imei: query.imei.as_deref(),
            serial: query.serial.as_deref(),
            status: query.status.as_deref(),
            variant_id: device_variant_filter(query.variant_id.as_deref())?,
            location_id: device_location_filter(query.location_id.as_deref())?,
            ids: ids.as_deref(),
            custom: None,
        },
    )
    .await?;
    let rows: Vec<DeviceView> = rows
        .into_iter()
        .map(|row| redact_device_for_role(row, user.role))
        .collect();
    Ok(Json(serde_json::to_value(rows).unwrap()))
}

pub async fn devices_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<DevicePageQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let limit = query.limit.unwrap_or(50);
    if !(1..=100).contains(&limit) {
        return Err(AppError::validation(
            "Choose between 1 and 100 rows per page.",
        ));
    }
    if query
        .cursor
        .as_ref()
        .is_some_and(|cursor| cursor.is_empty() || cursor.len() > 128)
    {
        return Err(AppError::validation(
            "The list could not be loaded further. Reload and try again.",
        ));
    }
    let ids = device_ids_filter(query.ids.as_deref())?;
    // `cp_filter` (repeatable) by the shop's device properties; `cp_sort`
    // is refused, since the pages follow the device id.
    let custom = custom_query_from_raw(
        &__tenant_pool,
        RecordKind::Device,
        user.role,
        raw_query.as_deref(),
    )
    .await?;
    let mut page = list_device_page_filtered(
        &__tenant_pool,
        DeviceFilter {
            imei: query.imei.as_deref(),
            serial: query.serial.as_deref(),
            status: query.status.as_deref(),
            variant_id: device_variant_filter(query.variant_id.as_deref())?,
            location_id: device_location_filter(query.location_id.as_deref())?,
            ids: ids.as_deref(),
            custom: Some(&custom),
        },
        query.cursor.as_deref(),
        limit,
    )
    .await?;
    page.items = page
        .items
        .into_iter()
        .map(|row| redact_device_for_role(row, user.role))
        .collect();
    Ok(Json(serde_json::to_value(page).unwrap()))
}

pub async fn device(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(redact_device_for_role(
            get_device(pool, &id).await?,
            user.role,
        ))
        .unwrap(),
    ))
}

pub async fn device_patch(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    body: Result<Json<DevicePatch>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    // An unreadable body or unknown field is reported after the role check,
    // as the standard validation envelope, not Axum's plain-text 422.
    let Json(body) = body.map_err(|_| {
        AppError::validation("This request could not be read. Reload and try again.")
    })?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(update_device(pool, &user.id, &id, body).await?).unwrap(),
    ))
}

pub async fn identifier_correct(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<IdentifierCorrection>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(correct_identifier(pool, &user.id, &id, body).await?).unwrap(),
    ))
}

pub async fn device_release(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(release_hold(pool, &user.id, &id).await?).unwrap(),
    ))
}

pub async fn device_write_off(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<WriteOffRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        json_document(write_off(pool, &user.id, &id, body).await?, user.role),
    ))
}

pub async fn cash_open(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<OpenSessionRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    sells(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::to_value(open_session(pool, &user.id, body).await?).unwrap()),
    ))
}

pub async fn cash_list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    let sessions = if user.role == Role::Cashier {
        list_sessions_for_user(pool, &user.id).await?
    } else {
        list_sessions(pool).await?
    };
    Ok(Json(serde_json::to_value(sessions).unwrap()))
}

pub async fn cash_get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    let session = if user.role == Role::Cashier {
        get_session_for_user(pool, &id, &user.id).await?
    } else {
        get_session(pool, &id).await?
    };
    Ok(Json(serde_json::to_value(session).unwrap()))
}

pub async fn cash_reconciliation(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    let cashier_scope = (user.role == Role::Cashier).then_some(user.id.as_str());
    Ok(Json(
        serde_json::to_value(
            reconciliation(pool, &id, cashier_scope, user.role != Role::Cashier).await?,
        )
        .unwrap(),
    ))
}

pub async fn cash_z_report(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    let cashier_scope = (user.role == Role::Cashier).then_some(user.id.as_str());
    Ok(Json(
        serde_json::to_value(crate::domain::z_report::z_report(pool, &id, cashier_scope).await?)
            .unwrap(),
    ))
}

pub async fn expense_categories_list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ExpenseCategoryQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(
            list_expense_categories(pool, query.include_inactive.unwrap_or(false)).await?,
        )
        .unwrap(),
    ))
}

pub async fn expense_categories_create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<ExpenseCategoryWrite>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::to_value(create_expense_category(pool, &user.id, body).await?).unwrap()),
    ))
}

pub async fn expense_categories_update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<ExpenseCategoryWrite>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(update_expense_category(pool, &user.id, &id, body).await?).unwrap(),
    ))
}

pub async fn due_queue_list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<DueQueueQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let kind = query.entry_kind.as_deref().unwrap_or("receivable");
    if user.role == Role::Cashier && kind != "receivable" {
        return Err(AppError::forbidden());
    }
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(due_queue(pool, kind).await?).unwrap(),
    ))
}

pub async fn cash_move(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<MovementRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    sells(&user)?;
    let pool = &__tenant_pool;
    if user.role == Role::Cashier {
        get_session_for_user(pool, &id, &user.id).await?;
    }
    Ok((
        StatusCode::CREATED,
        json_document(move_cash(pool, &user.id, &id, body).await?, user.role),
    ))
}

pub async fn cash_close(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CloseSessionRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    sells(&user)?;
    let pool = &__tenant_pool;
    if user.role == Role::Cashier {
        get_session_for_user(pool, &id, &user.id).await?;
    }
    Ok(Json(
        serde_json::to_value(close_session(pool, &user.id, &id, body).await?).unwrap(),
    ))
}

pub async fn card_settle(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CardSettlementRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::to_value(post_card_settlement(pool, &user.id, body).await?).unwrap()),
    ))
}

pub async fn report_trial_balance(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ReportQuery>,
) -> Result<axum::response::Response, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let csv = financial_csv(&user, query.format.as_deref())?;
    let pool = &__tenant_pool;
    let report = trial_balance(pool, query.as_of).await?;
    if csv {
        return Ok((
            [(header::CONTENT_TYPE, "text/csv")],
            trial_balance_csv(&report),
        )
            .into_response());
    }
    Ok(Json(report).into_response())
}

pub async fn report_pnl(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ReportQuery>,
) -> Result<axum::response::Response, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let csv = financial_csv(&user, query.format.as_deref())?;
    let pool = &__tenant_pool;
    let report = profit_and_loss(pool, query.from_date, query.to_date).await?;
    if csv {
        return Ok((
            [(header::CONTENT_TYPE, "text/csv")],
            profit_and_loss_csv(&report),
        )
            .into_response());
    }
    Ok(Json(report).into_response())
}

pub async fn report_bs(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ReportQuery>,
) -> Result<axum::response::Response, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let csv = financial_csv(&user, query.format.as_deref())?;
    let pool = &__tenant_pool;
    let report = balance_sheet(pool, query.as_of).await?;
    if csv {
        return Ok((
            [(header::CONTENT_TYPE, "text/csv")],
            balance_sheet_csv(&report),
        )
            .into_response());
    }
    Ok(Json(report).into_response())
}

pub async fn report_gl(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ReportQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(
            general_ledger(
                pool,
                query.account_id.as_deref(),
                query.from_date,
                query.to_date,
            )
            .await?,
        )
        .unwrap(),
    ))
}

pub async fn report_stock(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ReportQuery>,
) -> Result<axum::response::Response, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let csv = financial_csv(&user, query.format.as_deref())?;
    let pool = &__tenant_pool;
    let report = stock_valuation(pool).await?;
    if csv {
        return Ok(([(header::CONTENT_TYPE, "text/csv")], stock_csv(&report)).into_response());
    }
    Ok(Json(report).into_response())
}

pub async fn stock_movements(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<StockMovementQuery>,
) -> Result<axum::response::Response, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let csv = financial_csv(&user, query.format.as_deref())?;
    let pool = &__tenant_pool;
    let format = query.format.clone();
    let page = list_stock_movements(
        pool,
        StockMovementFilter {
            from_date: query.from_date,
            to_date: query.to_date,
            location_id: query.location_id,
            variant_id: query.variant_id,
            device_id: query.device_id,
            event_kind: query.event_kind,
            search: query.search,
            cursor: query.cursor,
            limit: query.limit,
        },
    )
    .await?;
    if csv {
        // The CSV body has no cursor, so the next page's cursor travels in a
        // header; an export then asks for each page once.
        let mut response = (
            [(header::CONTENT_TYPE, "text/csv; charset=utf-8")],
            stock_movements_csv(&page),
        )
            .into_response();
        if let Some(cursor) = page.next_cursor.as_deref() {
            let value = HeaderValue::from_str(cursor).map_err(|_| AppError::internal())?;
            response.headers_mut().insert(NEXT_CURSOR_HEADER, value);
        }
        return Ok(response);
    }
    if format.is_some() {
        return Err(AppError::validation("Only CSV exports are available."));
    }
    Ok(Json(page).into_response())
}

pub async fn report_ar(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ReportQuery>,
) -> Result<axum::response::Response, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let csv = financial_csv(&user, query.format.as_deref())?;
    let pool = &__tenant_pool;
    let rows = party_open(pool, "receivable").await?;
    if csv {
        return Ok(([(header::CONTENT_TYPE, "text/csv")], party_csv(&rows)).into_response());
    }
    Ok(Json(rows).into_response())
}

pub async fn report_ap(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ReportQuery>,
) -> Result<axum::response::Response, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let csv = financial_csv(&user, query.format.as_deref())?;
    let pool = &__tenant_pool;
    let rows = party_open(pool, "payable").await?;
    if csv {
        return Ok(([(header::CONTENT_TYPE, "text/csv")], party_csv(&rows)).into_response());
    }
    Ok(Json(rows).into_response())
}

pub async fn operational_report_get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(kind): Path<String>,
    Query(query): Query<OperationalReportQuery>,
) -> Result<axum::response::Response, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    let include_books = user.role != Role::Cashier;
    let format = query.format.as_deref();
    if format.is_some() && format != Some("csv") {
        return Err(AppError::validation("Only CSV exports are available."));
    }
    if format == Some("csv") && query.cursor.is_some() {
        return Err(AppError::validation(
            "A full export cannot be paged. Reload and try again.",
        ));
    }
    let requested_limit = query.limit.unwrap_or(50);
    if format.is_none() && !(1..=100).contains(&requested_limit) {
        return Err(AppError::validation(
            "Choose between 1 and 100 rows per page.",
        ));
    }
    let report = operational_report(
        pool,
        &kind,
        OperationalReportFilter {
            from_date: query.from_date,
            to_date: query.to_date,
            location_id: query.location_id,
            entry_kind: query.entry_kind,
            cursor: query.cursor,
            limit: if format == Some("csv") {
                5001
            } else {
                requested_limit
            },
        },
        &user.id,
        include_books,
        format != Some("csv"),
    )
    .await?;
    if format == Some("csv") {
        if report.next_cursor.is_some() || report.rows.len() > 5000 {
            return Err(AppError::conflict(
                "This export has more than 5000 rows. Narrow the filters and try again.",
            ));
        }
        return Ok((
            [(header::CONTENT_TYPE, "text/csv; charset=utf-8")],
            operational_report_csv(&report),
        )
            .into_response());
    }
    Ok(Json(report).into_response())
}

pub async fn operational_alerts_get(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(operational_alerts(pool, &user.id, user.role != Role::Cashier).await?)
            .unwrap(),
    ))
}

pub async fn statement(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(party_statement(pool, &id).await?).unwrap(),
    ))
}

pub async fn open_documents(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Query(query): Query<OpenDocumentsQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let kind = query.entry_kind.as_deref().unwrap_or("");
    if !matches!(
        kind,
        "receivable" | "payable" | "customer_deposit" | "supplier_advance"
    ) {
        return Err(AppError::validation("Choose what kind of amount this is."));
    }
    if user.role == Role::Cashier && !matches!(kind, "receivable" | "customer_deposit") {
        return Err(AppError::forbidden());
    }
    let pool = &__tenant_pool;
    get_party(pool, &id).await?;
    Ok(Json(
        serde_json::to_value(party_open_documents(pool, &id, kind).await?).unwrap(),
    ))
}

pub async fn device_warranties(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(list_device_warranties(pool, None).await?).unwrap(),
    ))
}

#[derive(Debug, Deserialize)]
pub struct WarrantySnapshotPageQuery {
    pub search: Option<String>,
    pub status: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

pub async fn device_warranties_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<WarrantySnapshotPageQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    Ok(Json(
        serde_json::to_value(
            list_warranty_snapshot_page(
                &__tenant_pool,
                query.search.as_deref(),
                query.status.as_deref(),
                query.cursor.as_deref(),
                query.limit.unwrap_or(50),
            )
            .await?,
        )
        .unwrap(),
    ))
}

/// One saved warranty in the paged row shape; 404 when the id is not in the
/// signed-in business.
pub async fn device_warranties_get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    Ok(Json(
        serde_json::to_value(get_warranty_snapshot(&__tenant_pool, &id).await?).unwrap(),
    ))
}

pub async fn warranty_policies_list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(list_policies(pool).await?).unwrap(),
    ))
}

pub async fn warranty_policies_create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<PolicyWrite>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::to_value(create_policy(pool, &user.id, body).await?).unwrap()),
    ))
}

pub async fn warranty_claims_list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(list_claims(pool).await?).unwrap(),
    ))
}

#[derive(Debug, Deserialize)]
pub struct ClaimPageQuery {
    pub search: Option<String>,
    pub status: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

pub async fn warranty_claims_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ClaimPageQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    Ok(Json(
        serde_json::to_value(
            list_claim_page(
                &__tenant_pool,
                query.search.as_deref(),
                query.status.as_deref(),
                query.cursor.as_deref(),
                query.limit.unwrap_or(50),
            )
            .await?,
        )
        .unwrap(),
    ))
}

pub async fn warranty_claims_get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(crate::domain::warranty::get_claim(pool, &id).await?).unwrap(),
    ))
}

pub async fn warranty_claims_create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<ClaimWrite>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::to_value(create_claim(pool, &user.id, body).await?).unwrap()),
    ))
}

pub async fn warranty_claims_patch(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<ClaimPatch>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(patch_claim(pool, &user.id, &id, body).await?).unwrap(),
    ))
}
