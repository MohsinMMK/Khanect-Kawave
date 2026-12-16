//! The look-ups an answer may use. Each reads what the person asking already
//! sees on a screen, through the same read as that screen, in its own
//! read-only transaction. Names leave here as codes only.

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use chrono::NaiveDate;
// Rig's own `tool` module does not pass this one on.
use rig::__core::tool::args_schema;
use rig::completion::ToolAnnotations;
use rig::message::ToolName;
use rig::schemars::JsonSchema;
use rig::tool::{DynamicTool, ToolOutput};
use rust_decimal::Decimal;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};

use super::names::{Coder, Kind, plain, unbracket};
use crate::auth::extract::{AuthUser, Role};
use crate::domain::daily_money::{DueQueueRow, due_queue_on};
use crate::domain::home_summary::home_summary_on;
use crate::domain::reorder::list_suggestions_on;
use crate::domain::sales_figures::{business_date, daily_sales};
use crate::error::AppError;
use crate::money::{Book, money_string, with_book};

/// Model calls in one answer that may ask for look-ups.
pub(crate) const MAX_ROUNDS: usize = 4;
const MAX_LOOKUPS: usize = 8;
const MAX_ROWS: usize = 20;
/// Every day is sent, so the AI never guesses one between two others.
const MAX_DAYS: i64 = 31;
/// A little over the 5 seconds PostgreSQL gives the reads.
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LookUp {
    SalesToday,
    SalesByDay,
    WhoOwes,
    WhatWeOwe,
    LowStock,
}

#[derive(Deserialize, JsonSchema)]
#[schemars(crate = "rig::schemars")]
struct DaysArgs {
    /// First day, as YYYY-MM-DD. Leave out for the 7 days before the last day.
    from: Option<String>,
    /// Last day, as YYYY-MM-DD. Leave out for today.
    to: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
#[schemars(crate = "rig::schemars")]
struct OwedArgs {
    /// Only names with this in them: a code such as [[C1]], or part of a name.
    name: Option<String>,
    /// Only money that is past its due date.
    overdue_only: Option<bool>,
}

/// The shop's side of one run: what every look-up of it shares.
pub(crate) struct Desk {
    pool: PgPool,
    book: Book,
    user: AuthUser,
    coder: Arc<Mutex<Coder>>,
    left: AtomicUsize,
}

pub(crate) fn lock(coder: &Mutex<Coder>) -> MutexGuard<'_, Coder> {
    coder.lock().unwrap_or_else(PoisonError::into_inner)
}

impl LookUp {
    const ALL: [Self; 5] = [
        Self::SalesToday,
        Self::SalesByDay,
        Self::WhoOwes,
        Self::WhatWeOwe,
        Self::LowStock,
    ];

    pub(crate) const fn name(self) -> &'static str {
        match self {
            Self::SalesToday => "sales_today",
            Self::SalesByDay => "sales_by_day",
            Self::WhoOwes => "who_owes",
            Self::WhatWeOwe => "what_we_owe",
            Self::LowStock => "low_stock",
        }
    }

    /// The part of `agents.can_read` it belongs to.
    const fn area(self) -> &'static str {
        match self {
            Self::SalesToday | Self::SalesByDay => "sales",
            Self::WhoOwes => "money",
            Self::WhatWeOwe => "purchases",
            Self::LowStock => "stock",
        }
    }

    /// The gate of the screen with the same figures (`http/business.rs`).
    const fn roles(self) -> &'static [Role] {
        match self {
            Self::SalesToday | Self::SalesByDay | Self::WhoOwes => {
                &[Role::Owner, Role::Accountant, Role::Cashier]
            }
            Self::WhatWeOwe | Self::LowStock => &[Role::Owner, Role::Accountant],
        }
    }

    const fn describe(self) -> &'static str {
        match self {
            Self::SalesToday => {
                "Today's sales so far: the total without tips, how many sales, and for a cafe or \
                 restaurant the average bill, open tables and best sellers."
            }
            Self::SalesByDay => {
                "Sales for each day of a period of at most 31 days, with the total. Tips are \
                 included."
            }
            Self::WhoOwes => {
                "Customers who owe the shop money now, largest first, with the part that is past \
                 its due date."
            }
            Self::WhatWeOwe => {
                "Suppliers the shop owes money to now, largest first, with the part that is past \
                 its due date."
            }
            Self::LowStock => {
                "Items at or below their reorder level, with what is in stock and on order. Only \
                 items with a reorder rule are known."
            }
        }
    }

    fn parameters(self) -> Value {
        match self {
            Self::SalesToday | Self::LowStock => {
                json!({"type": "object", "properties": {}, "additionalProperties": false})
            }
            Self::SalesByDay => args_schema::<DaysArgs>(),
            Self::WhoOwes | Self::WhatWeOwe => args_schema::<OwedArgs>(),
        }
    }

    pub(crate) fn tool(self, desk: Arc<Desk>) -> DynamicTool {
        DynamicTool::new(
            ToolName::new(self.name()).expect("a look-up has a name"),
            self.describe(),
            self.parameters(),
            move |args| {
                let desk = desk.clone();
                Box::pin(async move { Ok(ToolOutput::json(desk.answer(self, args).await)) })
            },
        )
        .with_annotations(ToolAnnotations::default().with_read_only(true))
    }
}

/// The look-ups this person may use through this agent.
pub(crate) fn offered(user: &AuthUser, can_read: &[String]) -> Vec<LookUp> {
    LookUp::ALL
        .into_iter()
        .filter(|look_up| can_read.iter().any(|area| area == look_up.area()))
        .filter(|look_up| user.require_role(look_up.roles()).is_ok())
        .collect()
}

impl Desk {
    pub(crate) fn new(pool: PgPool, book: Book, user: AuthUser, coder: Arc<Mutex<Coder>>) -> Self {
        Self {
            pool,
            book,
            user,
            coder,
            left: AtomicUsize::new(MAX_LOOKUPS),
        }
    }

    /// What the AI reads. A failure never says why: the words of a database
    /// error could hold a record.
    async fn answer(&self, look_up: LookUp, args: Value) -> Value {
        let allowed = self
            .left
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |left| {
                left.checked_sub(1)
            });
        if allowed.is_err() {
            return json!({"result": "No more look-ups. Answer from what you have."});
        }
        let work = with_book(self.book, self.look(look_up, args));
        match tokio::time::timeout(LOOKUP_TIMEOUT, work).await {
            Ok(Ok(found)) => found,
            Ok(Err(error)) => {
                tracing::warn!(
                    look_up = look_up.name(),
                    code = error.code,
                    "An AI look-up failed"
                );
                not_available()
            }
            Err(_) => {
                tracing::warn!(look_up = look_up.name(), "An AI look-up took too long");
                not_available()
            }
        }
    }

    async fn look(&self, look_up: LookUp, args: Value) -> Result<Value, AppError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SET LOCAL statement_timeout = '5s'")
            .execute(&mut *tx)
            .await?;
        // Their work may have changed since the question was asked.
        let same: bool = sqlx::query_scalar(concat!(
            "SELECT EXISTS (SELECT 1 FROM (SELECT is_active, ",
            crate::job_sql!("job", "role"),
            " FROM users WHERE id = $1) person WHERE is_active AND job = $2)"
        ))
        .bind(&self.user.id)
        .bind(self.user.job.as_str())
        .fetch_one(&mut *tx)
        .await?;
        if !same {
            return Ok(not_available());
        }
        let found = match look_up {
            LookUp::SalesToday => self.sales_today(&mut tx).await?,
            LookUp::SalesByDay => self.sales_by_day(&mut tx, args).await?,
            LookUp::WhoOwes => self.owed(&mut tx, args, "receivable").await?,
            LookUp::WhatWeOwe => self.owed(&mut tx, args, "payable").await?,
            LookUp::LowStock => self.low_stock(&mut tx).await?,
        };
        tx.rollback().await?;
        Ok(found)
    }

    async fn sales_today(&self, conn: &mut PgConnection) -> Result<Value, AppError> {
        let summary = home_summary_on(conn).await?;
        let mut found = json!({
            "date": business_date(conn).await?,
            "currency": self.book.currency(),
            "sales": summary.sales_total,
            "number_of_sales": summary.transactions,
        });
        if let Some(tables) = summary.table_service {
            found["average_bill"] = json!(tables.average_bill);
            found["open_tables"] = json!(tables.open_tables);
            found["best_sellers"] = tables
                .top_items
                .iter()
                .map(|item| json!({"item": unbracket(&item.name), "quantity": item.quantity}))
                .collect();
        }
        Ok(found)
    }

    async fn sales_by_day(&self, conn: &mut PgConnection, args: Value) -> Result<Value, AppError> {
        let Some(args) = self.args::<DaysArgs>(args) else {
            return Ok(wrong_args());
        };
        let today = business_date(conn).await?;
        let day = |text: Option<String>| match text.as_deref().map(str::trim) {
            None | Some("") => Ok(None),
            Some(text) => NaiveDate::from_str(text).map(Some),
        };
        let (Ok(from), Ok(to)) = (day(args.from), day(args.to)) else {
            return Ok(wrong_args());
        };
        let to = to.unwrap_or(today).min(today);
        let from = from.unwrap_or(to - chrono::Duration::days(6));
        let days = (to - from).num_days() + 1;
        if !(1..=MAX_DAYS).contains(&days) {
            return Ok(json!({
                "result": "Choose a period of 1 to 31 days that is not in the future.",
                "today": today,
            }));
        }
        let rows = daily_sales(conn, to, i32::try_from(days).unwrap_or(1)).await?;
        let mut total = Decimal::ZERO;
        let mut sales_count = 0;
        for row in &rows {
            total += amount(row["sales"].as_str().unwrap_or_default())?;
            sales_count += row["sales_count"].as_i64().unwrap_or_default();
        }
        Ok(json!({
            "from": from,
            "to": to,
            "currency": self.book.currency(),
            "total": money_string(total),
            "number_of_sales": sales_count,
            "days": rows
                .iter()
                .map(|row| json!({
                    "date": row["date"],
                    "sales": row["sales"],
                    "number_of_sales": row["sales_count"],
                }))
                .collect::<Vec<_>>(),
        }))
    }

    async fn owed(
        &self,
        conn: &mut PgConnection,
        args: Value,
        entry_kind: &str,
    ) -> Result<Value, AppError> {
        let Some(args) = self.args::<OwedArgs>(args) else {
            return Ok(wrong_args());
        };
        let overdue_only = args.overdue_only.unwrap_or(false);
        let wanted = args.name.map(|name| plain(&name)).filter(|n| !n.is_empty());
        let parties = by_party(due_queue_on(conn, entry_kind).await?, overdue_only)?;
        let exact = wanted
            .as_ref()
            .is_some_and(|wanted| parties.iter().any(|party| plain(&party.name) == *wanted));
        let parties: Vec<Party> = parties
            .into_iter()
            .filter(|party| match &wanted {
                None => true,
                // A whole name means that party, not every longer name.
                Some(wanted) if exact => plain(&party.name) == *wanted,
                Some(wanted) => plain(&party.name).contains(wanted.as_str()),
            })
            .collect();
        let (who, kind) = if entry_kind == "receivable" {
            ("customer", Kind::Customer)
        } else {
            ("supplier", Kind::Supplier)
        };
        let mut coder = lock(&self.coder);
        let rows: Vec<Value> = parties
            .iter()
            .take(MAX_ROWS)
            .map(|party| {
                json!({
                    who: coder.party(kind, &party.name),
                    "owed": money_string(party.owed),
                    "past_due": money_string(party.past_due),
                    "first_due_on": party.first_due_on,
                })
            })
            .collect();
        Ok(json!({
            "currency": self.book.currency(),
            "only_past_due": overdue_only,
            "count": parties.len(),
            "total_owed": money_string(parties.iter().map(|party| party.owed).sum()),
            "total_past_due": money_string(parties.iter().map(|party| party.past_due).sum()),
            "shown": rows.len(),
            "rows": rows,
        }))
    }

    async fn low_stock(&self, conn: &mut PgConnection) -> Result<Value, AppError> {
        let rules = list_suggestions_on(conn).await?;
        let with_rule = rules.len();
        let low: Vec<_> = rules
            .into_iter()
            .filter(|item| item.needs_reorder)
            .collect();
        let mut coder = lock(&self.coder);
        let rows: Vec<Value> = low
            .iter()
            .take(MAX_ROWS)
            .map(|item| {
                json!({
                    "item": unbracket(&item.product_name),
                    "variant": unbracket(&item.variant_name),
                    "code": unbracket(&item.sku),
                    "unit": item.base_unit_symbol,
                    "in_stock": item.on_hand,
                    "on_order": item.outstanding_quantity,
                    "reorder_level": item.reorder_point,
                    "suggested_order": item.suggested_quantity,
                    "can_be_ordered": item.item_eligible,
                    "supplier": item
                        .preferred_supplier_name
                        .as_deref()
                        .map(|name| coder.party(Kind::Supplier, name)),
                })
            })
            .collect();
        Ok(json!({
            "items_with_a_reorder_rule": with_rule,
            "count": low.len(),
            "shown": rows.len(),
            "rows": rows,
        }))
    }

    /// The AI's arguments, with the codes in them turned back into names.
    fn args<T: DeserializeOwned>(&self, mut args: Value) -> Option<T> {
        if let Some(fields) = args.as_object_mut() {
            let coder = lock(&self.coder);
            for value in fields.values_mut() {
                if let Value::String(text) = value {
                    *text = coder.restore(text);
                }
            }
        } else if args.is_null() {
            args = json!({});
        }
        serde_json::from_value(args).ok()
    }
}

fn not_available() -> Value {
    json!({"result": "not available"})
}

fn wrong_args() -> Value {
    json!({"result": "not available", "reason": "The values given could not be read."})
}

struct Party {
    name: String,
    owed: Decimal,
    past_due: Decimal,
    first_due_on: Option<String>,
}

fn amount(text: &str) -> Result<Decimal, AppError> {
    Decimal::from_str(text).map_err(|_| AppError::internal())
}

/// The Money owed rows, one per party, largest first.
fn by_party(rows: Vec<DueQueueRow>, overdue_only: bool) -> Result<Vec<Party>, AppError> {
    let mut parties: HashMap<String, Party> = HashMap::new();
    for row in rows {
        let overdue = row.due_status == "overdue";
        if overdue_only && !overdue {
            continue;
        }
        let open = amount(&row.open_amount)?;
        let party = parties.entry(row.party_id).or_insert_with(|| Party {
            name: row.party_name,
            owed: Decimal::ZERO,
            past_due: Decimal::ZERO,
            first_due_on: None,
        });
        party.owed += open;
        if overdue {
            party.past_due += open;
        }
        // The rows come soonest first, those without a date last.
        if party.first_due_on.is_none() {
            party.first_due_on = row.due_on;
        }
    }
    let mut parties: Vec<Party> = parties.into_values().collect();
    parties.sort_by(|a, b| b.owed.cmp(&a.owed).then_with(|| a.name.cmp(&b.name)));
    Ok(parties)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parameters_are_plain_schemas() {
        for look_up in LookUp::ALL {
            let schema = look_up.parameters();
            assert_eq!(schema["type"], "object", "{}", look_up.name());
            assert_eq!(schema["additionalProperties"], false);
            assert!(schema.get("required").is_none());
            assert!(schema.get("$schema").is_none());
        }
        let owed = LookUp::WhoOwes.parameters();
        assert_eq!(owed["properties"]["overdue_only"]["type"], "boolean");
        assert_eq!(owed["properties"]["name"]["type"], "string");
    }
}
