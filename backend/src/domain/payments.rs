use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

use super::commerce::{
    AllocationInput, SettlementInput, load_party_flags, money_positive, parse_settlements,
    record_settlements, settlement_gl_lines,
};
use super::ledger::{
    DocumentView, LedgerPost, account_by_purpose, credit, debit, hash_payload, load_document,
    lock_idempotency, parse_money_field, post_ledger, record_idempotency, require_idempotency_key,
};
use super::subledger::{
    allocate, entry_for_document, insert_entry, lock_allocation_documents, lock_subledger_party,
};

#[path = "payment_credits.rs"]
pub mod credits;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MoneyRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub party_id: String,
    pub memo: Option<String>,
    pub settlements: Vec<SettlementInput>,
    pub allocations: Option<Vec<AllocationInput>>,
    /// A delivery app's commission on its payout (0125): only on a receipt
    /// from a channel's customer. The customer is cleared by the money plus
    /// the commission, which posts to the commission expense. Omitted when
    /// absent so existing idempotency hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commission_amount: Option<String>,
}

/// Omitted-date compatibility entry point retained for existing domain tests/callers.
#[cfg(test)]
pub async fn post_customer_receipt(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
) -> Result<DocumentView, AppError> {
    post_customer_receipt_dated(
        pool,
        actor_id,
        request,
        super::transaction_date::DateInput::default(),
    )
    .await
}

pub async fn post_customer_receipt_dated(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
    date_input: super::transaction_date::DateInput,
) -> Result<DocumentView, AppError> {
    post_money(
        pool,
        actor_id,
        request,
        date_input,
        MoneyKind {
            doc_type: "customer_receipt",
            prefix: "CR",
            require_customer: true,
            require_supplier: false,
            inbound: true,
            control_purpose: "ar",
            entry_kind: "receivable",
            entry_positive: false,
            allocate_target_kind: "receivable",
        },
    )
    .await
}

pub async fn post_supplier_payment_dated(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
    date_input: super::transaction_date::DateInput,
) -> Result<DocumentView, AppError> {
    post_money(
        pool,
        actor_id,
        request,
        date_input,
        MoneyKind {
            doc_type: "supplier_payment",
            prefix: "SP",
            require_customer: false,
            require_supplier: true,
            inbound: false,
            control_purpose: "ap",
            entry_kind: "payable",
            entry_positive: false,
            allocate_target_kind: "payable",
        },
    )
    .await
}

/// Omitted-date compatibility entry point retained for existing domain tests/callers.
#[cfg(test)]
pub async fn post_customer_deposit(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
) -> Result<DocumentView, AppError> {
    post_customer_deposit_dated(
        pool,
        actor_id,
        request,
        super::transaction_date::DateInput::default(),
    )
    .await
}

pub async fn post_customer_deposit_dated(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
    date_input: super::transaction_date::DateInput,
) -> Result<DocumentView, AppError> {
    post_money(
        pool,
        actor_id,
        request,
        date_input,
        MoneyKind {
            doc_type: "customer_deposit",
            prefix: "CD",
            require_customer: true,
            require_supplier: false,
            inbound: true,
            control_purpose: "customer_deposit",
            entry_kind: "customer_deposit",
            entry_positive: true,
            allocate_target_kind: "receivable",
        },
    )
    .await
}

/// Omitted-date compatibility entry point retained for existing domain tests/callers.
#[cfg(test)]
pub async fn post_supplier_advance(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
) -> Result<DocumentView, AppError> {
    post_supplier_advance_dated(
        pool,
        actor_id,
        request,
        super::transaction_date::DateInput::default(),
    )
    .await
}

pub async fn post_supplier_advance_dated(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
    date_input: super::transaction_date::DateInput,
) -> Result<DocumentView, AppError> {
    post_money(
        pool,
        actor_id,
        request,
        date_input,
        MoneyKind {
            doc_type: "supplier_advance",
            prefix: "SA",
            require_customer: false,
            require_supplier: true,
            inbound: false,
            control_purpose: "supplier_advance",
            entry_kind: "supplier_advance",
            entry_positive: true,
            allocate_target_kind: "payable",
        },
    )
    .await
}

pub async fn post_deposit_refund(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
) -> Result<DocumentView, AppError> {
    post_money(
        pool,
        actor_id,
        request,
        super::transaction_date::DateInput::default(),
        MoneyKind {
            doc_type: "customer_deposit_refund",
            prefix: "CDR",
            require_customer: true,
            require_supplier: false,
            inbound: false,
            control_purpose: "customer_deposit",
            entry_kind: "customer_deposit",
            entry_positive: false,
            allocate_target_kind: "customer_deposit",
        },
    )
    .await
}

pub async fn post_advance_refund(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
) -> Result<DocumentView, AppError> {
    post_money(
        pool,
        actor_id,
        request,
        super::transaction_date::DateInput::default(),
        MoneyKind {
            doc_type: "supplier_advance_refund",
            prefix: "SAR",
            require_customer: false,
            require_supplier: true,
            inbound: true,
            control_purpose: "supplier_advance",
            entry_kind: "supplier_advance",
            entry_positive: false,
            allocate_target_kind: "supplier_advance",
        },
    )
    .await
}

/// Spend credit the customer or supplier already holds: open customer deposits
/// and store credit (credit notes given as customer credit), or open supplier
/// advances, against their own open invoices or bills. Posts today only.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CreditApplyRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub party_id: String,
    pub allocations: Vec<AllocationInput>,
}

pub async fn apply_customer_credit(
    pool: &PgPool,
    actor_id: &str,
    request: CreditApplyRequest,
) -> Result<DocumentView, AppError> {
    apply_open_credit(pool, actor_id, request, CreditSide::Customer).await
}

pub async fn apply_supplier_advance(
    pool: &PgPool,
    actor_id: &str,
    request: CreditApplyRequest,
) -> Result<DocumentView, AppError> {
    apply_open_credit(pool, actor_id, request, CreditSide::Supplier).await
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum CreditSide {
    Customer,
    Supplier,
}

impl CreditSide {
    fn credit_kind(self) -> &'static str {
        match self {
            Self::Customer => "customer_deposit",
            Self::Supplier => "supplier_advance",
        }
    }

    fn target_kind(self) -> &'static str {
        match self {
            Self::Customer => "receivable",
            Self::Supplier => "payable",
        }
    }
}

/// Same lock order as a deposit or advance refund: idempotency, the party's
/// credit lock, every credit and target document, the party, then the open
/// credit rows. Credit is used oldest first; each piece posts its own apply
/// journal (Dr deposit Cr AR, or Dr AP Cr advance) and allocation, dated by
/// that apply document. The first apply document answers the request.
async fn apply_open_credit(
    pool: &PgPool,
    actor_id: &str,
    request: CreditApplyRequest,
    side: CreditSide,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let hash = hash_payload(&super::transaction_date::dated_payload(
        serde_json::to_value(&request).map_err(|_| AppError::internal())?,
        &super::transaction_date::DateInput::default(),
    )?);
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;

    if request.allocations.is_empty() {
        return Err(AppError::validation(match side {
            CreditSide::Customer => "Choose the invoice to pay with the customer's credit.",
            CreditSide::Supplier => "Choose the bill to pay with the supplier's advance.",
        }));
    }
    let mut requested = Vec::with_capacity(request.allocations.len());
    for item in &request.allocations {
        let amount = parse_money_field(&item.amount, "allocation amount")?;
        if amount <= Decimal::ZERO {
            return Err(AppError::validation(
                "Enter an amount above zero for each document.",
            ));
        }
        if requested
            .iter()
            .any(|(document_id, _): &(String, Decimal)| *document_id == item.document_id)
        {
            return Err(AppError::validation("Choose each document only once."));
        }
        requested.push((item.document_id.clone(), amount));
    }
    let requested_documents = requested
        .iter()
        .map(|(document_id, _)| document_id.clone())
        .collect::<Vec<_>>();
    super::transaction_date::validate_sources(&mut tx, &requested_documents).await?;

    let credit_kind = side.credit_kind();
    let target_kind = side.target_kind();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("party-sub:{}:{}", request.party_id, credit_kind))
        .execute(&mut *tx)
        .await?;
    let candidate_ids: Vec<String> = sqlx::query_scalar(
        "SELECT document_id FROM subledger_entries
         WHERE party_id=$1 AND entry_kind=$2 AND open_amount>0 ORDER BY document_id",
    )
    .bind(&request.party_id)
    .bind(credit_kind)
    .fetch_all(&mut *tx)
    .await?;
    let mut locked_documents = candidate_ids.clone();
    locked_documents.extend(requested_documents);
    lock_allocation_documents(&mut tx, &locked_documents).await?;
    lock_subledger_party(&mut tx, &request.party_id).await?;
    let (is_customer, is_supplier, _) = load_party_flags(&mut tx, &request.party_id).await?;
    match side {
        CreditSide::Customer if !is_customer => {
            return Err(AppError::validation("Choose a customer."));
        }
        CreditSide::Supplier if !is_supplier => {
            return Err(AppError::validation("Choose a supplier."));
        }
        _ => {}
    }
    let open_rows = sqlx::query(
        "SELECT id, document_id, open_amount FROM subledger_entries
         WHERE party_id = $1 AND entry_kind = $2 AND open_amount > 0
           AND document_id = ANY($3)
         ORDER BY created_at, id
         FOR UPDATE",
    )
    .bind(&request.party_id)
    .bind(credit_kind)
    .bind(&candidate_ids)
    .fetch_all(&mut *tx)
    .await?;
    let mut credits = open_rows
        .iter()
        .map(|row| {
            Ok::<_, AppError>((
                row.try_get::<String, _>("id")?,
                row.try_get::<String, _>("document_id")?,
                row.try_get::<Decimal, _>("open_amount")?,
            ))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let available: Decimal = credits.iter().map(|(_, _, open)| *open).sum();
    let total: Decimal = requested.iter().map(|(_, amount)| *amount).sum();
    if total > available {
        let held = match side {
            CreditSide::Customer => "The customer has",
            CreditSide::Supplier => "The supplier has",
        };
        return Err(AppError::conflict(format!(
            "{held} only {} of credit to use.",
            money_string(available)
        )));
    }

    let mut first_apply: Option<(String, String)> = None;
    for (document_id, amount) in requested {
        let (target_id, target_open) =
            entry_for_document(&mut tx, &document_id, target_kind, &request.party_id).await?;
        if target_open <= Decimal::ZERO {
            return Err(AppError::conflict("Nothing is still owed on this."));
        }
        if amount > target_open {
            return Err(AppError::conflict(format!(
                "That is more than the {} still owed.",
                money_string(target_open)
            )));
        }
        let mut remain = amount;
        for (credit_entry, credit_document, credit_open) in credits.iter_mut() {
            if remain <= Decimal::ZERO {
                break;
            }
            if *credit_open <= Decimal::ZERO {
                continue;
            }
            let take = remain.min(*credit_open);
            let posted = match side {
                CreditSide::Customer => {
                    apply_deposit_to_invoice(
                        &mut tx,
                        actor_id,
                        &request.period_id,
                        &request.party_id,
                        take,
                        credit_document,
                    )
                    .await?
                }
                CreditSide::Supplier => {
                    apply_advance_to_bill(
                        &mut tx,
                        actor_id,
                        &request.period_id,
                        &request.party_id,
                        take,
                        credit_document,
                    )
                    .await?
                }
            };
            allocate(
                &mut tx,
                credit_entry,
                &target_id,
                take,
                &posted.document_id,
                actor_id,
                credit_kind,
                target_kind,
            )
            .await?;
            *credit_open -= take;
            remain -= take;
            if first_apply.is_none() {
                first_apply = Some((posted.document_id, posted.journal_id));
            }
        }
        if remain > Decimal::ZERO {
            return Err(AppError::conflict(
                "The credit changed. Reload and try again.",
            ));
        }
    }
    let (document_id, journal_id) = first_apply.ok_or_else(AppError::internal)?;
    record_idempotency(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &hash,
        &document_id,
        Some(&journal_id),
    )
    .await?;
    let view = load_document(&mut tx, &document_id).await?;
    tx.commit().await?;
    Ok(view)
}

struct MoneyKind {
    doc_type: &'static str,
    prefix: &'static str,
    require_customer: bool,
    require_supplier: bool,
    inbound: bool,
    control_purpose: &'static str,
    entry_kind: &'static str,
    entry_positive: bool,
    allocate_target_kind: &'static str,
}

async fn post_money(
    pool: &PgPool,
    actor_id: &str,
    request: MoneyRequest,
    date_input: super::transaction_date::DateInput,
    kind: MoneyKind,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let hash = hash_payload(&super::transaction_date::dated_payload(
        serde_json::to_value(&request).map_err(|_| AppError::internal())?,
        &date_input,
    )?);
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    let historical_supported = matches!(
        kind.doc_type,
        "customer_receipt" | "supplier_payment" | "customer_deposit" | "supplier_advance"
    );
    let date_context =
        super::transaction_date::admit(&mut tx, actor_id, &date_input, historical_supported)
            .await?;
    if date_context.is_historical {
        super::transaction_date::historical_tenders(&request.settlements, false)?;
    }

    let settlements = parse_settlements(&request.settlements)?;
    if settlements.iter().any(|item| item.method == "on_account") {
        return Err(AppError::validation(
            "A payment cannot be put on account. Choose the invoices or purchases it pays.",
        ));
    }
    let total: Decimal = settlements.iter().map(|item| item.amount).sum();
    let mut allocations = request.allocations.clone().unwrap_or_default();
    let is_refund =
        !kind.entry_positive && matches!(kind.entry_kind, "customer_deposit" | "supplier_advance");
    let requested_documents = allocations
        .iter()
        .map(|item| item.document_id.clone())
        .collect::<Vec<_>>();
    super::transaction_date::validate_sources(&mut tx, &requested_documents).await?;
    if !is_refund {
        lock_allocation_documents(&mut tx, &requested_documents).await?;
        lock_subledger_party(&mut tx, &request.party_id).await?;
    }
    if is_refund {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
            .bind(format!(
                "party-sub:{}:{}",
                request.party_id, kind.entry_kind
            ))
            .execute(&mut *tx)
            .await?;
        let candidate_ids: Vec<String> = sqlx::query_scalar(
            "SELECT document_id FROM subledger_entries
             WHERE party_id=$1 AND entry_kind=$2 AND open_amount>0 ORDER BY document_id",
        )
        .bind(&request.party_id)
        .bind(kind.entry_kind)
        .fetch_all(&mut *tx)
        .await?;
        let mut refund_documents = candidate_ids.clone();
        refund_documents.extend(requested_documents);
        lock_allocation_documents(&mut tx, &refund_documents).await?;
        lock_subledger_party(&mut tx, &request.party_id).await?;
        let open_rows = sqlx::query(
            "SELECT id, document_id, open_amount FROM subledger_entries
             WHERE party_id = $1 AND entry_kind = $2 AND open_amount > 0
               AND document_id = ANY($3)
             ORDER BY created_at, id
             FOR UPDATE",
        )
        .bind(&request.party_id)
        .bind(kind.entry_kind)
        .bind(&candidate_ids)
        .fetch_all(&mut *tx)
        .await?;
        let available = open_rows.iter().try_fold(Decimal::ZERO, |sum, row| {
            Ok::<_, AppError>(sum + row.try_get::<Decimal, _>("open_amount")?)
        })?;
        if total > available {
            return Err(AppError::conflict(
                "The refund is more than the deposit or advance still available.",
            ));
        }
        if allocations.is_empty() {
            let mut remain = total;
            for row in &open_rows {
                if remain <= Decimal::ZERO {
                    break;
                }
                let open: Decimal = row.try_get("open_amount")?;
                let take = remain.min(open);
                let document_id: String = row.try_get("document_id")?;
                allocations.push(AllocationInput {
                    document_id,
                    amount: money_string(take),
                });
                remain -= take;
            }
        }
        let alloc_total: Decimal = allocations.iter().try_fold(Decimal::ZERO, |sum, item| {
            Ok::<_, AppError>(sum + parse_money_field(&item.amount, "allocation amount")?)
        })?;
        if alloc_total != total {
            return Err(AppError::validation(
                "The amounts you chose must add up to the refund.",
            ));
        }
    }
    let (is_customer, is_supplier, _) = load_party_flags(&mut tx, &request.party_id).await?;
    if kind.require_customer && !is_customer {
        return Err(AppError::validation("Choose a customer."));
    }
    if kind.require_supplier && !is_supplier {
        return Err(AppError::validation("Choose a supplier."));
    }
    let commission = match request.commission_amount.as_deref() {
        None => Decimal::ZERO,
        Some(amount) => {
            let amount = parse_money_field(amount, "commission amount")?;
            if amount < Decimal::ZERO {
                return Err(AppError::validation("Enter a commission of zero or more."));
            }
            if amount > Decimal::ZERO
                && (kind.doc_type != "customer_receipt"
                    || !super::sales_channels::customer_is_channel_tx(&mut tx, &request.party_id)
                        .await?)
            {
                return Err(AppError::validation(
                    "A commission goes only on a payout from a delivery channel's customer.",
                ));
            }
            // The app keeps its commission out of what it owes, so it can
            // never clear more than that and leave credit no money paid for.
            if amount > Decimal::ZERO {
                let owed: Decimal = sqlx::query_scalar(
                    "SELECT COALESCE(SUM(open_amount), 0) FROM subledger_entries
                     WHERE party_id = $1 AND entry_kind = 'receivable'",
                )
                .bind(&request.party_id)
                .fetch_one(&mut *tx)
                .await?;
                if amount > owed {
                    return Err(AppError::validation(format!(
                        "The commission is more than the {} this app still owes.",
                        money_string(owed.max(Decimal::ZERO))
                    )));
                }
            }
            amount
        }
    };
    // What the receipt clears for the customer: the money and the commission.
    let cleared = total + commission;
    let (pay_lines, _) = settlement_gl_lines(
        &mut tx,
        &settlements,
        None,
        kind.inbound,
        kind.control_purpose,
    )
    .await?;
    let control = account_by_purpose(&mut tx, kind.control_purpose).await?;
    let mut gl = pay_lines;
    if commission > Decimal::ZERO {
        let expense = account_by_purpose(&mut tx, "channel_commission").await?;
        gl.push(debit(expense, commission, None, "channel_commission"));
    }
    if kind.inbound {
        gl.push(credit(
            control,
            cleared,
            Some(request.party_id.clone()),
            kind.doc_type,
        ));
    } else {
        gl.push(debit(
            control,
            total,
            Some(request.party_id.clone()),
            kind.doc_type,
        ));
    }

    let document_id = new_id();
    let posted = post_ledger(
        &mut tx,
        actor_id,
        LedgerPost {
            document_id: document_id.clone(),
            doc_type: kind.doc_type,
            number_prefix: kind.prefix,
            period_id: request.period_id.clone(),
            party_id: Some(request.party_id.clone()),
            originating_document_id: None,
            linked_document_id: None,
            offset_amount: None,
            memo: request.memo.clone().unwrap_or_default(),
            lines: gl,
            reversal_of_journal_id: None,
            source: kind.doc_type,
        },
    )
    .await?;
    record_settlements(&mut tx, &posted.document_id, actor_id, &settlements).await?;
    let entry_amount = if kind.entry_positive {
        cleared
    } else {
        -cleared
    };
    let source_entry = insert_entry(
        &mut tx,
        &request.party_id,
        kind.entry_kind,
        &posted.document_id,
        &posted.journal_id,
        entry_amount,
    )
    .await?;

    let mut allocated = Decimal::ZERO;
    for item in allocations {
        let amount = parse_money_field(&item.amount, "allocation amount")?;
        if amount <= Decimal::ZERO {
            return Err(AppError::validation(
                "Enter an amount above zero for each document.",
            ));
        }
        let (target_id, _) = entry_for_document(
            &mut tx,
            &item.document_id,
            kind.allocate_target_kind,
            &request.party_id,
        )
        .await?;
        if kind.doc_type == "customer_deposit" {
            apply_deposit_to_invoice(
                &mut tx,
                actor_id,
                &request.period_id,
                &request.party_id,
                amount,
                &posted.document_id,
            )
            .await?;
        }
        if kind.doc_type == "supplier_advance" {
            apply_advance_to_bill(
                &mut tx,
                actor_id,
                &request.period_id,
                &request.party_id,
                amount,
                &posted.document_id,
            )
            .await?;
        }
        allocate(
            &mut tx,
            &source_entry,
            &target_id,
            amount,
            &posted.document_id,
            actor_id,
            kind.entry_kind,
            kind.allocate_target_kind,
        )
        .await?;
        allocated += amount;
    }
    if allocated > cleared {
        return Err(AppError::conflict(
            "The amounts are more than the document total.",
        ));
    }

    record_idempotency(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &hash,
        &posted.document_id,
        Some(&posted.journal_id),
    )
    .await?;
    let view = load_document(&mut tx, &posted.document_id).await?;
    tx.commit().await?;
    Ok(view)
}

/// Deposit cash already credited liability. Allocating to an invoice: Dr deposit Cr AR.
async fn apply_deposit_to_invoice(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    period_id: &str,
    party_id: &str,
    amount: Decimal,
    source_document_id: &str,
) -> Result<super::ledger::PostedLedger, AppError> {
    let deposit = account_by_purpose(tx, "customer_deposit").await?;
    let ar = account_by_purpose(tx, "ar").await?;
    post_ledger(
        tx,
        actor_id,
        LedgerPost {
            document_id: new_id(),
            doc_type: "customer_receipt",
            number_prefix: "CDA",
            period_id: period_id.to_string(),
            party_id: Some(party_id.to_string()),
            originating_document_id: Some(source_document_id.to_string()),
            linked_document_id: None,
            offset_amount: Some(amount),
            memo: "allocate deposit to invoice".into(),
            lines: vec![
                debit(deposit, amount, Some(party_id.to_string()), "deposit apply"),
                credit(ar, amount, Some(party_id.to_string()), "deposit apply"),
            ],
            reversal_of_journal_id: None,
            source: "deposit_apply",
        },
    )
    .await
}

async fn apply_advance_to_bill(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    period_id: &str,
    party_id: &str,
    amount: Decimal,
    source_document_id: &str,
) -> Result<super::ledger::PostedLedger, AppError> {
    let advance = account_by_purpose(tx, "supplier_advance").await?;
    let ap = account_by_purpose(tx, "ap").await?;
    post_ledger(
        tx,
        actor_id,
        LedgerPost {
            document_id: new_id(),
            doc_type: "supplier_payment",
            number_prefix: "SAA",
            period_id: period_id.to_string(),
            party_id: Some(party_id.to_string()),
            originating_document_id: Some(source_document_id.to_string()),
            linked_document_id: None,
            offset_amount: Some(amount),
            memo: "allocate advance to bill".into(),
            lines: vec![
                debit(ap, amount, Some(party_id.to_string()), "advance apply"),
                credit(advance, amount, Some(party_id.to_string()), "advance apply"),
            ],
            reversal_of_journal_id: None,
            source: "advance_apply",
        },
    )
    .await
}

pub async fn post_expense(
    pool: &PgPool,
    actor_id: &str,
    request: ExpenseRequest,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    let amount = money_positive(&request.amount, "amount")?;
    if amount <= Decimal::ZERO {
        return Err(AppError::validation("Enter an amount above zero."));
    }
    let settlements = parse_settlements(&request.settlements)?;
    if settlements.iter().map(|item| item.amount).sum::<Decimal>() != amount {
        return Err(AppError::validation(
            "The payments must add up to the expense amount.",
        ));
    }
    if settlements.iter().any(|item| item.method == "on_account") {
        return Err(AppError::validation(
            "A cash expense cannot be put on account.",
        ));
    }
    let category = if let Some(category_id) = request.category_id.as_deref() {
        Some(
            sqlx::query(
                "SELECT name, account_id FROM expense_categories
                 WHERE id = $1 AND is_active = TRUE FOR SHARE",
            )
            .bind(category_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::validation("Choose an active expense category."))?,
        )
    } else {
        None
    };
    let category_account: Option<String> = category
        .as_ref()
        .map(|row| row.try_get("account_id"))
        .transpose()?;
    if let (Some(requested), Some(categorized)) =
        (request.account_id.as_deref(), category_account.as_deref())
        && requested != categorized
    {
        return Err(AppError::validation(
            "The account must be the one for the expense category.",
        ));
    }
    let selected_account = category_account
        .as_deref()
        .or(request.account_id.as_deref());
    let opex = if let Some(account_id) = selected_account {
        let allowed: Option<bool> = sqlx::query_scalar(
            "SELECT manual_posting_allowed FROM accounts WHERE id = $1 AND is_active = TRUE",
        )
        .bind(account_id)
        .fetch_optional(&mut *tx)
        .await?;
        match allowed {
            Some(true) => account_id.to_string(),
            Some(false) => return Err(AppError::forbidden()),
            None => return Err(AppError::validation("Account not found.")),
        }
    } else {
        account_by_purpose(&mut tx, "opex").await?
    };
    let (pay_lines, _) = settlement_gl_lines(&mut tx, &settlements, None, false, "cash").await?;
    let mut gl = vec![debit(opex.clone(), amount, None, "expense")];
    gl.extend(pay_lines);
    let posted = post_ledger(
        &mut tx,
        actor_id,
        LedgerPost {
            document_id: new_id(),
            doc_type: "cash_expense",
            number_prefix: "EX",
            period_id: request.period_id.clone(),
            party_id: None,
            originating_document_id: None,
            linked_document_id: None,
            offset_amount: None,
            memo: request.memo.clone().unwrap_or_default(),
            lines: gl,
            reversal_of_journal_id: None,
            source: "cash_expense",
        },
    )
    .await?;
    record_settlements(&mut tx, &posted.document_id, actor_id, &settlements).await?;
    if let Some(category) = category {
        sqlx::query(
            "INSERT INTO expense_document_categories (
                document_id, category_id, category_name_snapshot, account_id_snapshot
             ) VALUES ($1,$2,$3,$4)",
        )
        .bind(&posted.document_id)
        .bind(request.category_id.as_deref())
        .bind(category.try_get::<String, _>("name")?)
        .bind(&opex)
        .execute(&mut *tx)
        .await?;
    }
    record_idempotency(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &hash,
        &posted.document_id,
        Some(&posted.journal_id),
    )
    .await?;
    let view = load_document(&mut tx, &posted.document_id).await?;
    tx.commit().await?;
    Ok(view)
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ExpenseRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub amount: String,
    pub category_id: Option<String>,
    pub account_id: Option<String>,
    pub memo: Option<String>,
    pub settlements: Vec<SettlementInput>,
}
