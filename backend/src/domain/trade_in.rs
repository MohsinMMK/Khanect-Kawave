use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

use crate::error::AppError;
use crate::ids::new_id;

use super::commerce::{load_party_flags, money_positive};
use super::ledger::{
    DocumentView, LedgerPost, account_by_purpose, credit, debit, hash_payload, load_document,
    lock_idempotency, post_ledger, record_idempotency, require_idempotency_key,
};
use super::purchase::{PurchaseRequest, post_purchase_tx};
use super::sale::{SaleRequest, post_sale_tx};
use super::subledger::{allocate, entry_for_document};

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TradeInRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub party_id: String,
    pub memo: Option<String>,
    pub offset_amount: String,
    pub purchase: PurchaseRequest,
    pub sale: SaleRequest,
}

#[derive(Debug, Serialize)]
pub struct TradeInView {
    pub purchase: DocumentView,
    pub sale: DocumentView,
    pub offset_amount: String,
}

pub async fn post_trade_in(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    can_override_credit: bool,
    mut request: TradeInRequest,
) -> Result<TradeInView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let sale = load_document(&mut tx, &document_id).await?;
        let purchase_id = sale
            .linked_document_id
            .clone()
            .ok_or_else(AppError::internal)?;
        let purchase = load_document(&mut tx, &purchase_id).await?;
        // The offset is stored on the offset document, not on the sale.
        let offset: Option<Decimal> = sqlx::query_scalar(
            "SELECT offset_amount FROM documents
             WHERE originating_document_id = $1 AND doc_type = 'trade_in_offset'
             ORDER BY created_at LIMIT 1",
        )
        .bind(&sale.id)
        .fetch_optional(&mut *tx)
        .await?
        .flatten();
        tx.commit().await?;
        return Ok(TradeInView {
            offset_amount: offset
                .map(crate::money::money_string)
                .unwrap_or_else(|| crate::money::money_string(rust_decimal::Decimal::ZERO)),
            purchase,
            sale,
        });
    }
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    super::capabilities::require(&mut tx, super::capabilities::Capability::TradeIns).await?;
    super::capabilities::require(&mut tx, super::capabilities::Capability::DeviceIdentity).await?;
    super::transaction_date::admit_today(&mut tx, actor_id).await?;

    super::locations::lock_location_state(&mut tx).await?;
    // Purchase side keeps stock locks until nested sale posting. Take both sale
    // policy locks first so trade-in follows location -> credit -> pricing -> party -> stock.
    super::credit::lock_credit_truth(&mut tx).await?;
    super::pricing::lock_pricing_truth(&mut tx).await?;

    let (is_customer, is_supplier, _) = load_party_flags(&mut tx, &request.party_id).await?;
    if !is_customer || !is_supplier {
        return Err(AppError::validation(
            "The trade-in customer must also be set up as a supplier.",
        ));
    }
    let offset = money_positive(&request.offset_amount, "offset_amount")?;
    if offset <= Decimal::ZERO {
        return Err(AppError::validation("Enter a trade-in value above zero."));
    }

    request.purchase.party_id = request.party_id.clone();
    request.purchase.period_id = request.period_id.clone();
    request.purchase.source = "individual".into();
    request.sale.party_id = Some(request.party_id.clone());
    request.sale.period_id = request.period_id.clone();

    let purchase_id = new_id();
    let sale_id = new_id();

    let purchase = post_purchase_tx(
        &mut tx,
        actor_id,
        request.purchase,
        Some(purchase_id.clone()),
        None,
        None,
        false,
    )
    .await?;
    let sale = post_sale_tx(
        &mut tx,
        actor_id,
        can_override_price,
        can_override_credit,
        request.sale,
        Some(sale_id.clone()),
        Some(purchase.id.clone()),
        None,
        false,
        false,
        true,
    )
    .await?;

    let purchase_total = line_total(&purchase);
    let sale_net = line_total(&sale);
    if offset > purchase_total || offset > sale_net {
        return Err(AppError::validation(
            "The trade-in value cannot be more than the purchase or the sale total.",
        ));
    }

    let (ap_entry, ap_open) =
        entry_for_document(&mut tx, &purchase.id, "payable", &request.party_id)
            .await
            .map_err(|_| {
                AppError::validation(
                    "The trade-in purchase must be left unpaid so its value can be offset.",
                )
            })?;
    let (ar_entry, ar_open) =
        entry_for_document(&mut tx, &sale.id, "receivable", &request.party_id)
            .await
            .map_err(|_| {
                AppError::validation(
                    "The sale must be left unpaid so the trade-in value can be offset.",
                )
            })?;
    if offset > ap_open.abs() || offset > ar_open.abs() {
        return Err(AppError::conflict(
            "The trade-in value is more than is still owed. Pay the rest on each document.",
        ));
    }

    let ap_acct = account_by_purpose(&mut tx, "ap").await?;
    let ar_acct = account_by_purpose(&mut tx, "ar").await?;
    let offset_doc = new_id();
    let posted = post_ledger(
        &mut tx,
        actor_id,
        LedgerPost {
            document_id: offset_doc,
            doc_type: "trade_in_offset",
            number_prefix: "TO",
            period_id: request.period_id.clone(),
            party_id: Some(request.party_id.clone()),
            originating_document_id: Some(sale.id.clone()),
            linked_document_id: Some(purchase.id.clone()),
            offset_amount: Some(offset),
            memo: request.memo.clone().unwrap_or_default(),
            lines: vec![
                debit(
                    ap_acct,
                    offset,
                    Some(request.party_id.clone()),
                    "trade-in offset",
                ),
                credit(
                    ar_acct,
                    offset,
                    Some(request.party_id.clone()),
                    "trade-in offset",
                ),
            ],
            reversal_of_journal_id: None,
            source: "trade_in_offset",
        },
    )
    .await?;
    allocate(
        &mut tx,
        &ap_entry,
        &ar_entry,
        offset,
        &posted.document_id,
        actor_id,
        "payable",
        "receivable",
    )
    .await?;

    record_idempotency(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &hash,
        &sale.id,
        sale.journal_id.as_deref(),
    )
    .await?;
    let purchase = load_document(&mut tx, &purchase.id).await?;
    let sale = load_document(&mut tx, &sale.id).await?;
    tx.commit().await?;
    Ok(TradeInView {
        offset_amount: crate::money::money_string(offset),
        purchase,
        sale,
    })
}

fn line_total(doc: &DocumentView) -> Decimal {
    doc.lines
        .iter()
        .filter(|line| line.line_kind != "account")
        .filter_map(|line| rust_decimal::Decimal::from_str_exact(&line.line_amount).ok())
        .sum()
}
