use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::domain::csv::csv_text;
use crate::error::AppError;
use crate::money::money_string;

#[derive(Debug, Clone, Serialize)]
pub struct AccountBalance {
    pub account_id: String,
    pub code: String,
    pub name: String,
    pub nature: String,
    pub report_group: String,
    pub account_purpose: String,
    pub debit: String,
    pub credit: String,
    pub balance: String,
}

#[derive(Debug, Serialize)]
pub struct TrialBalance {
    pub as_of: Option<String>,
    pub accounts: Vec<AccountBalance>,
    pub total_debit: String,
    pub total_credit: String,
}

#[derive(Debug, Serialize)]
pub struct ProfitAndLoss {
    pub from_date: Option<String>,
    pub to_date: Option<String>,
    pub income: Vec<AccountBalance>,
    pub cogs: Vec<AccountBalance>,
    pub expenses: Vec<AccountBalance>,
    pub gross_profit: String,
    pub net_result: String,
}

#[derive(Debug, Serialize)]
pub struct BalanceSheet {
    pub as_of: Option<String>,
    pub assets: Vec<AccountBalance>,
    pub liabilities: Vec<AccountBalance>,
    pub equity: Vec<AccountBalance>,
    pub current_result: String,
    pub total_assets: String,
    pub total_liabilities_and_equity: String,
}

#[derive(Debug, Serialize)]
pub struct StockValuation {
    pub location_context: StockLocationContext,
    pub locations: Vec<LocationStockValuation>,
    pub devices: Vec<DeviceStock>,
    pub accessories: Vec<AccessoryStock>,
    pub device_total: String,
    pub accessory_total: String,
    pub total: String,
}

#[derive(Debug, Serialize)]
pub struct LocationStockValuation {
    pub id: String,
    pub code: String,
    pub name: String,
    pub device_count: i64,
    pub accessory_count: i64,
    pub device_total: String,
    pub accessory_total: String,
    pub total: String,
}

#[derive(Debug, Serialize)]
pub struct StockLocationContext {
    pub id: String,
    pub code: String,
    pub name: String,
    pub allocation_status: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct DeviceStock {
    pub device_id: String,
    pub variant_id: String,
    pub status: String,
    pub current_cost: String,
    pub location_id: String,
    pub location_code: String,
    pub location_name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AccessoryStock {
    pub variant_id: String,
    pub sku: String,
    pub base_unit_symbol: Option<String>,
    pub quantity: String,
    pub active_pack_name: Option<String>,
    pub active_pack_symbol: Option<String>,
    pub active_pack_stock_numerator: Option<String>,
    pub active_pack_stock_denominator: Option<String>,
    pub transaction_quantity_equivalent: Option<String>,
    pub value: String,
    pub average_unit_cost: String,
    pub location_id: String,
    pub location_code: String,
    pub location_name: String,
}

#[derive(Debug, Serialize)]
pub struct PartyBalance {
    pub party_id: String,
    pub display_name: String,
    pub entry_kind: String,
    pub open_amount: String,
}

#[derive(Debug, Serialize)]
pub struct OpenPartyDocument {
    pub document_id: String,
    pub doc_number: String,
    pub doc_type: String,
    pub entry_kind: String,
    pub open_amount: String,
}

#[derive(Debug, Serialize)]
pub struct LedgerLine {
    pub transaction_date: NaiveDate,
    pub transaction_sequence: Option<i64>,
    pub transaction_date_source: String,
    pub posted_at: String,
    pub journal_id: String,
    pub document_id: String,
    pub account_id: String,
    pub debit: String,
    pub credit: String,
    pub memo: String,
}

// The date filters below test `transaction_date` directly and fall back to
// the posting day only for legacy rows without one. They keep exactly the
// rows `COALESCE(transaction_date, posting day)` kept, but the journal date
// index can serve them.
pub async fn trial_balance(
    pool: &PgPool,
    as_of: Option<NaiveDate>,
) -> Result<TrialBalance, AppError> {
    let mut tx = begin_report(pool).await?;
    let rows = sqlx::query(
        "SELECT a.id, a.code, a.name, a.nature, a.report_group, a.account_purpose,
                COALESCE(SUM(jl.debit_amount), 0) AS debit,
                COALESCE(SUM(jl.credit_amount), 0) AS credit
         FROM accounts a
         LEFT JOIN journal_lines jl ON jl.account_id = a.id
         LEFT JOIN journals j ON j.id = jl.journal_id
         WHERE ($1::date IS NULL OR j.id IS NULL
                OR j.transaction_date <= $1
                OR (j.transaction_date IS NULL
                    AND (j.posted_at AT TIME ZONE business_time_zone())::date <= $1))
         GROUP BY a.id, a.code, a.name, a.nature, a.report_group, a.account_purpose
         ORDER BY a.code",
    )
    .bind(as_of)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let mut accounts = Vec::new();
    let mut total_debit = Decimal::ZERO;
    let mut total_credit = Decimal::ZERO;
    for row in rows {
        let debit: Decimal = row.try_get("debit")?;
        let credit: Decimal = row.try_get("credit")?;
        total_debit += debit;
        total_credit += credit;
        let nature: String = row.try_get("nature")?;
        let balance = nature_balance(&nature, debit, credit);
        accounts.push(AccountBalance {
            account_id: row.try_get("id")?,
            code: row.try_get("code")?,
            name: row.try_get("name")?,
            nature,
            report_group: row.try_get("report_group")?,
            account_purpose: row.try_get("account_purpose")?,
            debit: money_string(debit),
            credit: money_string(credit),
            balance: money_string(balance),
        });
    }
    Ok(TrialBalance {
        as_of: as_of.map(|d| d.to_string()),
        accounts,
        total_debit: money_string(total_debit),
        total_credit: money_string(total_credit),
    })
}

/// Statement limit for the financial reports (trial balance, P&L, balance
/// sheet, general ledger, aged balances). It is transaction-local, so COMMIT
/// or ROLLBACK ends it, including the rollback sqlx queues when a dropped
/// request abandons the report; a pooled connection never keeps it. A
/// cancelled statement (SQLSTATE 57014) maps to 503 `statement_timeout`.
async fn begin_report(
    pool: &PgPool,
) -> Result<sqlx::Transaction<'static, sqlx::Postgres>, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT set_config('statement_timeout', '10s', true)")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

fn nature_balance(nature: &str, debit: Decimal, credit: Decimal) -> Decimal {
    match nature {
        "asset" | "expense" => debit - credit,
        _ => credit - debit,
    }
}

pub async fn profit_and_loss(
    pool: &PgPool,
    from_date: Option<NaiveDate>,
    to_date: Option<NaiveDate>,
) -> Result<ProfitAndLoss, AppError> {
    let tb = ranged_accounts(pool, from_date, to_date).await?;
    let income: Vec<_> = tb
        .iter()
        .filter(|row| row.nature == "revenue")
        .cloned()
        .collect();
    let cogs: Vec<_> = tb
        .iter()
        .filter(|row| row.report_group == "cogs")
        .cloned()
        .collect();
    let expenses: Vec<_> = tb
        .iter()
        .filter(|row| row.nature == "expense" && row.report_group != "cogs")
        .cloned()
        .collect();
    let income_total: Decimal = income
        .iter()
        .filter_map(|row| Decimal::from_str_exact(&row.balance).ok())
        .sum();
    let cogs_total: Decimal = cogs
        .iter()
        .filter_map(|row| Decimal::from_str_exact(&row.balance).ok())
        .sum();
    let exp_total: Decimal = expenses
        .iter()
        .filter_map(|row| Decimal::from_str_exact(&row.balance).ok())
        .sum();
    Ok(ProfitAndLoss {
        from_date: from_date.map(|d| d.to_string()),
        to_date: to_date.map(|d| d.to_string()),
        income,
        cogs,
        expenses,
        gross_profit: money_string(income_total - cogs_total),
        net_result: money_string(income_total - cogs_total - exp_total),
    })
}

pub async fn balance_sheet(
    pool: &PgPool,
    as_of: Option<NaiveDate>,
) -> Result<BalanceSheet, AppError> {
    let tb = trial_balance(pool, as_of).await?;
    let assets: Vec<_> = tb
        .accounts
        .iter()
        .filter(|row| row.nature == "asset")
        .cloned()
        .collect();
    let liabilities: Vec<_> = tb
        .accounts
        .iter()
        .filter(|row| row.nature == "liability")
        .cloned()
        .collect();
    let equity: Vec<_> = tb
        .accounts
        .iter()
        .filter(|row| row.nature == "equity")
        .cloned()
        .collect();
    let income: Decimal = tb
        .accounts
        .iter()
        .filter(|row| row.nature == "revenue")
        .filter_map(|row| Decimal::from_str_exact(&row.balance).ok())
        .sum();
    let expense: Decimal = tb
        .accounts
        .iter()
        .filter(|row| row.nature == "expense")
        .filter_map(|row| Decimal::from_str_exact(&row.balance).ok())
        .sum();
    let current_result = income - expense;
    let total_assets: Decimal = assets
        .iter()
        .filter_map(|row| Decimal::from_str_exact(&row.balance).ok())
        .sum();
    let total_l: Decimal = liabilities
        .iter()
        .filter_map(|row| Decimal::from_str_exact(&row.balance).ok())
        .sum();
    let total_e: Decimal = equity
        .iter()
        .filter_map(|row| Decimal::from_str_exact(&row.balance).ok())
        .sum();
    Ok(BalanceSheet {
        as_of: as_of.map(|d| d.to_string()),
        assets,
        liabilities,
        equity,
        current_result: money_string(current_result),
        total_assets: money_string(total_assets),
        total_liabilities_and_equity: money_string(total_l + total_e + current_result),
    })
}

async fn ranged_accounts(
    pool: &PgPool,
    from_date: Option<NaiveDate>,
    to_date: Option<NaiveDate>,
) -> Result<Vec<AccountBalance>, AppError> {
    let mut tx = begin_report(pool).await?;
    let rows = sqlx::query(
        "SELECT a.id, a.code, a.name, a.nature, a.report_group, a.account_purpose,
                COALESCE(SUM(jl.debit_amount), 0) AS debit,
                COALESCE(SUM(jl.credit_amount), 0) AS credit
         FROM accounts a
         LEFT JOIN journal_lines jl ON jl.account_id = a.id
         LEFT JOIN journals j ON j.id = jl.journal_id
         WHERE (($1::date IS NULL OR j.transaction_date >= $1)
                AND ($2::date IS NULL OR j.transaction_date <= $2))
            OR (j.transaction_date IS NULL
                AND ($1::date IS NULL OR (j.posted_at AT TIME ZONE business_time_zone())::date >= $1)
                AND ($2::date IS NULL OR (j.posted_at AT TIME ZONE business_time_zone())::date <= $2))
         GROUP BY a.id, a.code, a.name, a.nature, a.report_group, a.account_purpose
         ORDER BY a.code",
    )
    .bind(from_date)
    .bind(to_date)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    rows.into_iter()
        .map(|row| {
            let debit: Decimal = row.try_get("debit")?;
            let credit: Decimal = row.try_get("credit")?;
            let nature: String = row.try_get("nature")?;
            Ok(AccountBalance {
                account_id: row.try_get("id")?,
                code: row.try_get("code")?,
                name: row.try_get("name")?,
                nature: nature.clone(),
                report_group: row.try_get("report_group")?,
                account_purpose: row.try_get("account_purpose")?,
                debit: money_string(debit),
                credit: money_string(credit),
                balance: money_string(nature_balance(&nature, debit, credit)),
            })
        })
        .collect()
}

/// The most lines one general ledger read returns. The screen says to narrow
/// the dates when exactly this many come back.
pub const GENERAL_LEDGER_LINE_LIMIT: i64 = 2000;

pub async fn general_ledger(
    pool: &PgPool,
    account_id: Option<&str>,
    from_date: Option<NaiveDate>,
    to_date: Option<NaiveDate>,
) -> Result<Vec<LedgerLine>, AppError> {
    let mut tx = begin_report(pool).await?;
    let rows = sqlx::query(
        "SELECT j.posted_at, j.id AS journal_id, j.document_id, jl.account_id,
                COALESCE(j.transaction_date,(j.posted_at AT TIME ZONE business_time_zone())::date) AS transaction_date,j.transaction_sequence,
                COALESCE(j.transaction_date_source,'legacy_recorded') AS transaction_date_source,
                jl.debit_amount, jl.credit_amount, jl.memo
         FROM journal_lines jl
         JOIN journals j ON j.id = jl.journal_id
         WHERE ($1::text IS NULL OR jl.account_id = $1)
           AND ((($2::date IS NULL OR j.transaction_date >= $2)
                 AND ($3::date IS NULL OR j.transaction_date <= $3))
             OR (j.transaction_date IS NULL
                 AND ($2::date IS NULL OR (j.posted_at AT TIME ZONE business_time_zone())::date >= $2)
                 AND ($3::date IS NULL OR (j.posted_at AT TIME ZONE business_time_zone())::date <= $3)))
         ORDER BY COALESCE(j.transaction_date,(j.posted_at AT TIME ZONE business_time_zone())::date),COALESCE(j.transaction_sequence,0),j.posted_at,j.id,jl.line_no
         LIMIT $4",
    )
    .bind(account_id)
    .bind(from_date)
    .bind(to_date)
    .bind(GENERAL_LEDGER_LINE_LIMIT)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    rows.into_iter()
        .map(|row| {
            Ok(LedgerLine {
                transaction_date: row.try_get("transaction_date")?,
                transaction_sequence: row.try_get("transaction_sequence")?,
                transaction_date_source: row.try_get("transaction_date_source")?,
                posted_at: row
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("posted_at")?
                    .to_rfc3339(),
                journal_id: row.try_get("journal_id")?,
                document_id: row.try_get("document_id")?,
                account_id: row.try_get("account_id")?,
                debit: money_string(row.try_get("debit_amount")?),
                credit: money_string(row.try_get("credit_amount")?),
                memo: row.try_get("memo")?,
            })
        })
        .collect()
}

fn stock_pack_equivalent(
    stock_quantity: Decimal,
    numerator: i64,
    denominator: i64,
    precision: Option<&str>,
) -> Option<String> {
    if stock_quantity <= Decimal::ZERO
        || numerator <= 0
        || denominator <= 0
        || !matches!(precision, Some("whole" | "measured"))
    {
        return None;
    }
    let precision = match precision {
        Some("whole") => super::catalog_units::StockPrecisionClass::Whole,
        Some("measured") => super::catalog_units::StockPrecisionClass::Measured,
        _ => return None,
    };
    super::catalog_units::convert_stock_quantity_to_pack(
        stock_quantity,
        numerator,
        denominator,
        precision,
    )
    .map(crate::money::quantity_string)
}

pub async fn stock_valuation(pool: &PgPool) -> Result<StockValuation, AppError> {
    let location_row = sqlx::query(
        "SELECT l.id, l.code, l.name
         FROM shop_settings s
         JOIN inventory_locations l ON l.id = s.current_location_id
         WHERE s.id = 1",
    )
    .fetch_one(pool)
    .await?;
    let location_context = StockLocationContext {
        id: location_row.try_get("id")?,
        code: location_row.try_get("code")?,
        name: location_row.try_get("name")?,
        allocation_status: "persisted_location_routing",
    };
    let devices_rows = sqlx::query(
        "SELECT d.id, d.variant_id, d.status, d.current_cost,
                l.id AS location_id, l.code AS location_code, l.name AS location_name
         FROM devices d
         JOIN inventory_locations l ON l.id = d.location_id
         -- In-transit devices stay business-owned stock: they value at the
         -- TRANSIT subpool so per-location reconciliations still sum to the
         -- global total while legs post no GL.
         WHERE d.status IN ('available', 'return_hold', 'in_transit') ORDER BY d.id",
    )
    .fetch_all(pool)
    .await?;
    let mut devices = Vec::new();
    let mut device_total = Decimal::ZERO;
    for row in devices_rows {
        let cost: Decimal = row.try_get("current_cost")?;
        device_total += cost;
        devices.push(DeviceStock {
            device_id: row.try_get("id")?,
            variant_id: row.try_get("variant_id")?,
            status: row.try_get("status")?,
            current_cost: money_string(cost),
            location_id: row.try_get("location_id")?,
            location_code: row.try_get("location_code")?,
            location_name: row.try_get("location_name")?,
        });
    }
    let acc_rows = sqlx::query(
        "SELECT v.id, v.sku, u.symbol AS base_unit_symbol, v.stock_precision_class,
                pack.name AS active_pack_name, pack.symbol AS active_pack_symbol,
                pack.stock_numerator AS active_pack_stock_numerator,
                pack.stock_denominator AS active_pack_stock_denominator,
                l.id AS location_id, l.code AS location_code, l.name AS location_name,
                COALESCE(SUM(e.quantity), 0) AS qty,
                COALESCE(SUM(e.value_amount), 0) AS value
         FROM variants v
         LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
         LEFT JOIN stock_cost_events e ON e.variant_id = v.id AND e.device_id IS NULL
         LEFT JOIN LATERAL (
             SELECT MIN(name) AS name, MIN(symbol) AS symbol,
                    MIN(stock_numerator) AS stock_numerator,
                    MIN(stock_denominator) AS stock_denominator
             FROM catalog_pack_versions
             WHERE variant_id = v.id AND is_active
             HAVING COUNT(*) = 1
         ) pack ON TRUE
         JOIN inventory_locations l ON l.id = e.location_id
         WHERE v.tracking_mode = 'quantity'
         GROUP BY v.id, v.sku, u.symbol, v.stock_precision_class,
                  pack.name, pack.symbol, pack.stock_numerator, pack.stock_denominator,
                  l.id, l.code, l.name
         HAVING COALESCE(SUM(e.quantity), 0) <> 0
         ORDER BY v.sku",
    )
    .fetch_all(pool)
    .await?;
    let mut accessories = Vec::new();
    let mut accessory_total = Decimal::ZERO;
    for row in acc_rows {
        let qty: Decimal = row.try_get("qty")?;
        let value: Decimal = row.try_get("value")?;
        accessory_total += value;
        let avg = if qty > Decimal::ZERO {
            crate::money::round_money(value / qty)
        } else {
            Decimal::ZERO
        };
        let active_pack_stock_numerator: Option<i64> =
            row.try_get("active_pack_stock_numerator")?;
        let active_pack_stock_denominator: Option<i64> =
            row.try_get("active_pack_stock_denominator")?;
        let precision: Option<String> = row.try_get("stock_precision_class")?;
        let transaction_quantity_equivalent = active_pack_stock_numerator
            .zip(active_pack_stock_denominator)
            .and_then(|(numerator, denominator)| {
                stock_pack_equivalent(qty, numerator, denominator, precision.as_deref())
            });
        accessories.push(AccessoryStock {
            variant_id: row.try_get("id")?,
            sku: row.try_get("sku")?,
            base_unit_symbol: row.try_get("base_unit_symbol")?,
            quantity: crate::money::quantity_string(qty),
            active_pack_name: row.try_get("active_pack_name")?,
            active_pack_symbol: row.try_get("active_pack_symbol")?,
            active_pack_stock_numerator: active_pack_stock_numerator.map(|value| value.to_string()),
            active_pack_stock_denominator: active_pack_stock_denominator
                .map(|value| value.to_string()),
            transaction_quantity_equivalent,
            value: money_string(value),
            average_unit_cost: money_string(avg),
            location_id: row.try_get("location_id")?,
            location_code: row.try_get("location_code")?,
            location_name: row.try_get("location_name")?,
        });
    }
    let location_rows = sqlx::query(
        "SELECT l.id, l.code, l.name
         FROM inventory_locations l
         CROSS JOIN shop_settings s
         WHERE s.id = 1
         ORDER BY (l.id = s.current_location_id) DESC, l.name, l.id",
    )
    .fetch_all(pool)
    .await?;
    let mut locations = Vec::new();
    for location in location_rows {
        let id: String = location.try_get("id")?;
        let mut device_count = 0i64;
        let mut location_device_total = Decimal::ZERO;
        for row in devices.iter().filter(|row| row.location_id == id) {
            device_count += 1;
            if let Ok(cost) = Decimal::from_str_exact(&row.current_cost) {
                location_device_total += cost;
            }
        }
        let mut accessory_count = 0i64;
        let mut location_accessory_total = Decimal::ZERO;
        for row in accessories.iter().filter(|row| row.location_id == id) {
            accessory_count += 1;
            if let Ok(value) = Decimal::from_str_exact(&row.value) {
                location_accessory_total += value;
            }
        }
        locations.push(LocationStockValuation {
            id,
            code: location.try_get("code")?,
            name: location.try_get("name")?,
            device_count,
            accessory_count,
            device_total: money_string(location_device_total),
            accessory_total: money_string(location_accessory_total),
            total: money_string(location_device_total + location_accessory_total),
        });
    }
    Ok(StockValuation {
        location_context,
        locations,
        devices,
        accessories,
        device_total: money_string(device_total),
        accessory_total: money_string(accessory_total),
        total: money_string(device_total + accessory_total),
    })
}

pub async fn party_open(pool: &PgPool, entry_kind: &str) -> Result<Vec<PartyBalance>, AppError> {
    let mut tx = begin_report(pool).await?;
    let rows = sqlx::query(
        "SELECT p.id, p.display_name, $1 AS entry_kind, COALESCE(SUM(s.open_amount), 0) AS open_amount
         FROM parties p
         JOIN subledger_entries s ON s.party_id = p.id AND s.entry_kind = $1
         GROUP BY p.id, p.display_name
         HAVING COALESCE(SUM(s.open_amount), 0) <> 0
         ORDER BY p.display_name",
    )
    .bind(entry_kind)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    rows.into_iter()
        .map(|row| {
            Ok(PartyBalance {
                party_id: row.try_get("id")?,
                display_name: row.try_get("display_name")?,
                entry_kind: row.try_get("entry_kind")?,
                open_amount: money_string(row.try_get("open_amount")?),
            })
        })
        .collect()
}

pub async fn party_statement(
    pool: &PgPool,
    party_id: &str,
) -> Result<Vec<serde_json::Value>, AppError> {
    let rows = sqlx::query(
        "SELECT d.id, d.doc_type, d.doc_number, d.posted_at, s.entry_kind, s.amount, s.open_amount,
                COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) AS transaction_date,d.transaction_sequence,
                CASE WHEN d.transaction_date IS NOT NULL THEN d.transaction_date_source WHEN d.posted_at IS NOT NULL THEN 'legacy_recorded' END AS transaction_date_source
         FROM subledger_entries s
         JOIN documents d ON d.id = s.document_id
         WHERE s.party_id = $1
         ORDER BY COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date),COALESCE(d.transaction_sequence,0),d.posted_at,d.doc_number",
    )
    .bind(party_id)
    .fetch_all(pool)
    .await?;
    rows
        .into_iter()
        .map(|row| {
            Ok(serde_json::json!({
                "document_id": row.try_get::<String, _>("id")?,
                "doc_type": row.try_get::<String, _>("doc_type")?,
                "doc_number": row.try_get::<String, _>("doc_number")?,
                "posted_at": row.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("posted_at")
                    ?
                    .map(|v| v.to_rfc3339()),
                "transaction_date": row.try_get::<Option<NaiveDate>,_>("transaction_date")?,
                "transaction_sequence": row.try_get::<Option<i64>,_>("transaction_sequence")?,
                "transaction_date_source": row.try_get::<Option<String>,_>("transaction_date_source")?,
                "entry_kind": row.try_get::<String, _>("entry_kind")?,
                "amount": money_string(row.try_get::<Decimal, _>("amount")?),
                "open_amount": money_string(row.try_get::<Decimal, _>("open_amount")?),
            }))
        })
        .collect::<Result<Vec<_>, AppError>>()
}

pub async fn party_open_documents(
    pool: &PgPool,
    party_id: &str,
    entry_kind: &str,
) -> Result<Vec<OpenPartyDocument>, AppError> {
    let rows = sqlx::query(
        "SELECT d.id, d.doc_type, d.doc_number, s.entry_kind,
                SUM(s.open_amount) AS open_amount
         FROM subledger_entries s
         JOIN documents d ON d.id = s.document_id
         WHERE s.party_id = $1 AND s.entry_kind = $2
         GROUP BY d.id, d.doc_type, d.doc_number, s.entry_kind
         HAVING SUM(s.open_amount) > 0
         ORDER BY MIN(d.posted_at), d.doc_number",
    )
    .bind(party_id)
    .bind(entry_kind)
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(OpenPartyDocument {
                document_id: row.try_get("id")?,
                doc_type: row.try_get("doc_type")?,
                doc_number: row.try_get("doc_number")?,
                entry_kind: row.try_get("entry_kind")?,
                open_amount: money_string(row.try_get("open_amount")?),
            })
        })
        .collect()
}

fn csv_row(fields: &[&str]) -> String {
    fields.join(",") + "\n"
}

pub fn profit_and_loss_csv(report: &ProfitAndLoss) -> String {
    let mut out = String::from("section,code,name,debit,credit,balance\n");
    for (section, rows) in [
        ("income", report.income.as_slice()),
        ("cogs", report.cogs.as_slice()),
        ("expenses", report.expenses.as_slice()),
    ] {
        for row in rows {
            out.push_str(&csv_row(&[
                section,
                &csv_text(&row.code),
                &csv_text(&row.name),
                &row.debit,
                &row.credit,
                &row.balance,
            ]));
        }
    }
    out.push_str(&format!(
        "summary,gross_profit,,,,{}\nsummary,net_result,,,,{}\n",
        report.gross_profit, report.net_result
    ));
    out
}

pub fn balance_sheet_csv(report: &BalanceSheet) -> String {
    let mut out = String::from("section,code,name,debit,credit,balance\n");
    for (section, rows) in [
        ("assets", report.assets.as_slice()),
        ("liabilities", report.liabilities.as_slice()),
        ("equity", report.equity.as_slice()),
    ] {
        for row in rows {
            out.push_str(&csv_row(&[
                section,
                &csv_text(&row.code),
                &csv_text(&row.name),
                &row.debit,
                &row.credit,
                &row.balance,
            ]));
        }
    }
    out.push_str(&format!(
        "summary,current_result,,,,{}\nsummary,total_assets,,,,{}\nsummary,total_liabilities_and_equity,,,,{}\n",
        report.current_result, report.total_assets, report.total_liabilities_and_equity
    ));
    out
}

pub fn trial_balance_csv(report: &TrialBalance) -> String {
    let mut out = String::from("code,name,nature,debit,credit,balance\n");
    for row in &report.accounts {
        out.push_str(&csv_row(&[
            &csv_text(&row.code),
            &csv_text(&row.name),
            &csv_text(&row.nature),
            &row.debit,
            &row.credit,
            &row.balance,
        ]));
    }
    out
}

/// The location every shop starts with (migration 0017). Its stored name
/// stays "Current shop" until an owner renames it; staff see "Main shop", as
/// the screens do (`frontend/src/lib/location-label.ts`).
const SEEDED_LOCATION_ID: &str = "loc_current_shop";
const SEEDED_LOCATION_NAME: &str = "Current shop";

fn location_csv_name(location_id: &str, name: &str) -> String {
    if location_id == SEEDED_LOCATION_ID && name.trim() == SEEDED_LOCATION_NAME {
        csv_text("Main shop")
    } else {
        csv_text(name)
    }
}

pub fn stock_csv(report: &StockValuation) -> String {
    let mut out = String::from(
        "kind,id,status_or_sku,qty_or_cost,transaction_quantity_equivalent,pack_name,pack_symbol,value,location_code,location_name\n",
    );
    for row in &report.devices {
        out.push_str(&csv_row(&[
            "device",
            &csv_text(&row.device_id),
            &csv_text(&row.status),
            "1",
            "",
            "",
            "",
            &row.current_cost,
            &csv_text(&row.location_code),
            &location_csv_name(&row.location_id, &row.location_name),
        ]));
    }
    for row in &report.accessories {
        let pack_name = row
            .active_pack_name
            .as_deref()
            .map(csv_text)
            .unwrap_or_default();
        let pack_symbol = row
            .active_pack_symbol
            .as_deref()
            .map(csv_text)
            .unwrap_or_default();
        out.push_str(&csv_row(&[
            "accessory",
            &csv_text(&row.variant_id),
            &csv_text(&row.sku),
            &row.quantity,
            row.transaction_quantity_equivalent.as_deref().unwrap_or(""),
            &pack_name,
            &pack_symbol,
            &row.value,
            &csv_text(&row.location_code),
            &location_csv_name(&row.location_id, &row.location_name),
        ]));
    }
    out
}

pub fn party_csv(rows: &[PartyBalance]) -> String {
    let mut out = String::from("party_id,display_name,entry_kind,open_amount\n");
    for row in rows {
        out.push_str(&csv_row(&[
            &csv_text(&row.party_id),
            &csv_text(&row.display_name),
            &csv_text(&row.entry_kind),
            &row.open_amount,
        ]));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pnl_csv_has_header_and_summaries() {
        let csv = profit_and_loss_csv(&ProfitAndLoss {
            from_date: None,
            to_date: None,
            income: vec![],
            cogs: vec![],
            expenses: vec![],
            gross_profit: "1.00".into(),
            net_result: "2.00".into(),
        });
        assert!(csv.starts_with("section,code,name,debit,credit,balance\n"));
        assert!(csv.contains("summary,gross_profit,,,,1.00\n"));
        assert!(csv.contains("summary,net_result,,,,2.00\n"));
        assert!(csv.lines().all(|line| line.split(',').count() == 6));
    }

    #[test]
    fn stock_csv_has_no_trailing_space_on_device_row() {
        let csv = stock_csv(&StockValuation {
            location_context: StockLocationContext {
                id: "loc_current_shop".into(),
                code: "MAIN".into(),
                name: "Current shop".into(),
                allocation_status: "persisted_location_routing",
            },
            locations: vec![],
            devices: vec![DeviceStock {
                device_id: "d1".into(),
                variant_id: "v1".into(),
                status: "available".into(),
                current_cost: "10.00".into(),
                location_id: "loc_current_shop".into(),
                location_code: "MAIN".into(),
                location_name: "Current shop".into(),
            }],
            accessories: vec![],
            device_total: "10.00".into(),
            accessory_total: "0.00".into(),
            total: "10.00".into(),
        });
        assert!(csv.contains("device,d1,available,1,,,,10.00,MAIN,Main shop\n"));
        assert!(!csv.contains("Current shop"));
        assert!(!csv.contains("10.00 \n"));
    }

    #[test]
    fn stock_csv_keeps_other_location_names() {
        assert_eq!(
            location_csv_name("loc_current_shop", "Current shop"),
            "Main shop"
        );
        assert_eq!(
            location_csv_name("loc_current_shop", "Doha branch"),
            "Doha branch"
        );
        assert_eq!(
            location_csv_name("loc_other", "Current shop"),
            "Current shop"
        );
    }

    #[test]
    fn stock_pack_equivalent_reduces_large_ratios_before_checked_math() {
        assert_eq!(
            stock_pack_equivalent(
                Decimal::from_str_exact("1000000000000").unwrap(),
                9_000_000_000_000_000_000,
                9_000_000_000_000_000_000,
                Some("whole"),
            ),
            Some("1000000000000.0000".into())
        );
    }

    #[test]
    fn csv_quotes_commas_and_neutralizes_formulas() {
        assert_eq!(csv_text("Acme, Inc"), "\"Acme, Inc\"");
        assert_eq!(csv_text("say \"hi\""), "\"say \"\"hi\"\"\"");
        assert_eq!(csv_text("line\nbreak"), "\"line\nbreak\"");
        assert_eq!(csv_text("line\rbreak"), "\"line\rbreak\"");
        assert_eq!(csv_text("line\r\nbreak"), "\"line\r\nbreak\"");
        assert_eq!(csv_text("=CMD()"), "'=CMD()");
        assert_eq!(csv_text("+1+1"), "'+1+1");
        assert_eq!(csv_text("-total"), "'-total");
        assert_eq!(csv_text("@SUM"), "'@SUM");
        assert_eq!(csv_text("=1,2"), "\"'=1,2\"");
        let csv = party_csv(&[PartyBalance {
            party_id: "p1".into(),
            display_name: "Acme, Inc".into(),
            entry_kind: "receivable".into(),
            open_amount: "1.00".into(),
        }]);
        assert!(csv.contains("\"Acme, Inc\""));
        let formula = party_csv(&[PartyBalance {
            party_id: "p2".into(),
            display_name: "=1+1".into(),
            entry_kind: "payable".into(),
            open_amount: "2.00".into(),
        }]);
        assert!(formula.contains("'=1+1"));
    }
}
