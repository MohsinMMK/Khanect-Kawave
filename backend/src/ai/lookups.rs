//! The look-ups an answer may use. Each reads what the person asking already
//! sees on a screen, through the same read as that screen, in its own
//! read-only transaction. Names leave here as codes only.

use std::collections::{HashMap, HashSet};
use std::str::FromStr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use chrono::NaiveDate;
use futures_util::StreamExt;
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
use sqlx::{PgConnection, PgPool, Row};
use tokio::sync::Semaphore;

use super::names::{Coder, Kind, clean, may_be, plain, unbracket, written};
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
    /// The one customer or supplier asked about: a code such as [[C1]] exactly as it is written, or
    /// part of a name. Always give it when the question is about one name.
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
    /// The places all answers of this shop read through.
    reads: Arc<Semaphore>,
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
                 its due date. With a name, matched_by says which name fitted and names_found how \
                 many have it: 0 owed then means that they owe nothing."
            }
            Self::WhatWeOwe => {
                "Suppliers the shop owes money to now, largest first, with the part that is past \
                 its due date. With a name, matched_by says which name fitted and names_found how \
                 many have it: 0 owed then means that they are owed nothing."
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
    pub(crate) fn new(
        pool: PgPool,
        book: Book,
        user: AuthUser,
        coder: Arc<Mutex<Coder>>,
        reads: Arc<Semaphore>,
    ) -> Self {
        Self {
            pool,
            book,
            user,
            coder,
            reads,
            left: AtomicUsize::new(MAX_LOOKUPS),
        }
    }

    /// What the AI reads. A failure never says why: the words of a database
    /// error could hold a record.
    async fn answer(self: Arc<Self>, look_up: LookUp, args: Value) -> Value {
        let allowed = self
            .left
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |left| {
                left.checked_sub(1)
            });
        if allowed.is_err() {
            return json!({"result": "No more look-ups. Answer from what you have."});
        }
        // Waiting for a place is not part of the look-up's own time.
        let Ok(place) = self.reads.clone().acquire_owned().await else {
            return not_available();
        };
        // A task of its own: the database goes on after nobody waits any more,
        // and the place is taken for as long as the connection is.
        let work = tokio::spawn(with_book(self.book, async move {
            let _place = place;
            self.look(look_up, args).await
        }));
        match tokio::time::timeout(LOOKUP_TIMEOUT, work).await {
            Ok(Ok(Ok(found))) => found,
            Ok(Err(_)) => {
                tracing::error!(look_up = look_up.name(), "An AI look-up broke off");
                not_available()
            }
            Ok(Ok(Err(error))) => {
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
        // A code is a whole name. Words may be part of one.
        let code = args["name"].as_str().and_then(|name| {
            lock(&self.coder)
                .whole_code(name)
                .map(|n| n.map(str::to_owned))
        });
        let Some(args) = self.args::<OwedArgs>(args) else {
            return Ok(wrong_args());
        };
        let overdue_only = args.overdue_only.unwrap_or(false);
        let wanted = match (code, args.name) {
            (Some(None), _) => return Ok(no_such_name()),
            (Some(Some(name)), _) => Some((name, true)),
            (None, Some(name)) if !name.trim().is_empty() => Some((name, false)),
            (None, _) => None,
        };
        let asked_for = match wanted {
            None => None,
            Some((name, whole)) => match Named::find(conn, &name, whole).await? {
                Some(named) => Some(named),
                None => return Ok(no_such_name()),
            },
        };
        let mut rows = due_queue_on(conn, entry_kind).await?;
        if let Some(named) = &asked_for {
            rows.retain(|row| named.ids.contains(&row.party_id));
        }
        let parties = by_party(rows, overdue_only)?;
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
        let mut found = json!({
            "currency": self.book.currency(),
            "only_past_due": overdue_only,
            "count": parties.len(),
            "total_owed": money_string(parties.iter().map(|party| party.owed).sum()),
            "total_past_due": money_string(parties.iter().map(|party| party.past_due).sum()),
            "shown": rows.len(),
            "rows": rows,
        });
        if let Some(named) = asked_for {
            found["matched_by"] = json!(named.by.as_str());
            found["names_found"] = json!(named.ids.len());
            if named.by.is_part() {
                found["note"] = json!(
                    "Nobody has exactly this name. These only have it as a part of theirs: say so, \
                     and say whose money it is."
                );
            }
        }
        Ok(found)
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
                    "unit": unbracket(&item.base_unit_symbol),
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

/// Not the same as a party that owes nothing.
fn no_such_name() -> Value {
    json!({
        "result": "not found",
        "reason": "No customer or supplier has this name. Say that you did not find the name, \
                   never that nothing is owed.",
    })
}

fn not_available() -> Value {
    json!({"result": "not available"})
}

fn wrong_args() -> Value {
    json!({"result": "not available", "reason": "The values given could not be read."})
}

/// Which saved names a name in a question fits.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MatchedBy {
    Name,
    LegalName,
    Contact,
    /// The legal name of one party and the contact person of another.
    LegalNameOrContact,
    PartOfName,
    PartOfLegalName,
    PartOfContact,
}

impl MatchedBy {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Name => "whole name",
            Self::LegalName => "whole legal name",
            Self::Contact => "name of the contact person",
            Self::LegalNameOrContact => "whole legal name or name of the contact person",
            Self::PartOfName => "part of the name",
            Self::PartOfLegalName => "part of the legal name",
            Self::PartOfContact => "part of the contact person's name",
        }
    }

    const fn is_part(self) -> bool {
        matches!(
            self,
            Self::PartOfName | Self::PartOfLegalName | Self::PartOfContact
        )
    }
}

/// How well a name fits; the smallest is the best. `Coder` gives a typed name
/// the code of its best fit in the same order, so a code that stands for
/// several parties leads to each of them and to nobody else.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Fit {
    Name(Likeness),
    /// Which of these two a name is says nothing about whom it means.
    LegalNameOrContact(Likeness),
    PartOfName,
    PartOfLegalName,
    PartOfContact,
}

/// How much a whole name is written like the saved one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Likeness {
    /// Letter for letter: "MARIAM" is not "Mariam".
    Same,
    /// In another letter case or spelling, with the same signs.
    Written,
    /// The same letters with other signs that still make one name.
    Letters,
}

struct Wanted {
    name: String,
    written: String,
    plain: String,
    letters: String,
    /// Only a whole name fits.
    whole: bool,
}

impl Wanted {
    fn new(name: &str, whole: bool) -> Self {
        let plain = plain(name);
        Self {
            name: clean(name),
            written: written(name),
            letters: plain.replace(' ', ""),
            plain,
            whole,
        }
    }

    fn fit(&self, display: &str, legal: &str, contact: &str) -> Option<(Fit, MatchedBy)> {
        let names = [display, legal, contact].map(|name| (name, plain(name)));
        let [name, legal, contact] = names.each_ref().map(|name| self.likeness(name));
        let part = |nth: usize| {
            !self.whole && !self.plain.is_empty() && names[nth].1.contains(&self.plain)
        };
        if let Some(how) = name {
            return Some((Fit::Name(how), MatchedBy::Name));
        }
        let either = match (legal, contact) {
            (Some(legal), Some(contact)) if contact < legal => Some((contact, MatchedBy::Contact)),
            (Some(legal), _) => Some((legal, MatchedBy::LegalName)),
            (None, contact) => contact.map(|how| (how, MatchedBy::Contact)),
        };
        if let Some((how, by)) = either {
            return Some((Fit::LegalNameOrContact(how), by));
        }
        [
            (Fit::PartOfName, MatchedBy::PartOfName),
            (Fit::PartOfLegalName, MatchedBy::PartOfLegalName),
            (Fit::PartOfContact, MatchedBy::PartOfContact),
        ]
        .into_iter()
        .enumerate()
        .find_map(|(nth, fit)| part(nth).then_some(fit))
    }

    fn likeness(&self, (name, plain): &(&str, String)) -> Option<Likeness> {
        if self.written.is_empty() || plain.replace(' ', "") != self.letters {
            None
        } else if clean(name) == self.name {
            Some(Likeness::Same)
        } else if written(name) == self.written {
            Some(Likeness::Written)
        } else {
            (!plain.is_empty() && may_be(&self.name, name)).then_some(Likeness::Letters)
        }
    }
}

/// The parties a question names, whether or not they have anything open.
struct Named {
    fit: Fit,
    by: MatchedBy,
    ids: HashSet<String>,
}

impl Named {
    /// Only the best fit counts: the party with this name before one with a
    /// longer name, so nobody gets another party's debt.
    async fn find(
        conn: &mut PgConnection,
        name: &str,
        whole: bool,
    ) -> Result<Option<Self>, AppError> {
        let wanted = Wanted::new(name, whole);
        let mut best: Option<Self> = None;
        let mut rows =
            sqlx::query("SELECT id, display_name, legal_name, contact_name FROM parties")
                .fetch(conn);
        while let Some(row) = rows.next().await {
            let row = row?;
            let (legal, contact): (Option<&str>, Option<&str>) =
                (row.try_get("legal_name")?, row.try_get("contact_name")?);
            let fit = wanted.fit(
                row.try_get("display_name")?,
                legal.unwrap_or_default(),
                contact.unwrap_or_default(),
            );
            if let Some((fit, by)) = fit {
                Self::keep_best(&mut best, fit, by, row.try_get("id")?);
            }
        }
        Ok(best)
    }

    fn keep_best(best: &mut Option<Self>, fit: Fit, by: MatchedBy, id: String) {
        match best {
            Some(best) if best.fit < fit => {}
            Some(best) if best.fit == fit => {
                if best.by != by {
                    best.by = MatchedBy::LegalNameOrContact;
                }
                best.ids.insert(id);
            }
            _ => {
                *best = Some(Self {
                    fit,
                    by,
                    ids: HashSet::from([id]),
                });
            }
        }
    }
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

    /// The parties a name leads to, by their place in the list.
    fn found(name: &str, whole: bool, parties: &[[&str; 3]]) -> Option<(String, MatchedBy)> {
        let wanted = Wanted::new(name, whole);
        let mut best = None;
        for (nth, [display, legal, contact]) in parties.iter().enumerate() {
            if let Some((fit, by)) = wanted.fit(display, legal, contact) {
                Named::keep_best(&mut best, fit, by, nth.to_string());
            }
        }
        best.map(|best| {
            let mut ids: Vec<String> = best.ids.into_iter().collect();
            ids.sort();
            (ids.join(" "), best.by)
        })
    }

    #[test]
    fn the_best_fit_of_a_name_is_told_from_the_rest() {
        let trading = [["Ahmed Ali Trading", "Gulf Foods WLL", "Maryam Al-Thani"]];
        let by = |name: &str, whole| found(name, whole, &trading).map(|(_, by)| by);
        assert_eq!(by("Ahmed Ali", true), None);
        for (name, wanted) in [
            ("ahmed  ali trading", MatchedBy::Name),
            ("Ahmed Ali-Trading", MatchedBy::Name),
            ("gulf foods wll", MatchedBy::LegalName),
            ("Maryam Al Thani", MatchedBy::Contact),
        ] {
            assert_eq!(by(name, true), Some(wanted), "{name}");
            assert!(!wanted.is_part());
        }
        for (name, wanted) in [
            ("Ahmed Ali", MatchedBy::PartOfName),
            ("foods", MatchedBy::PartOfLegalName),
            ("maryam", MatchedBy::PartOfContact),
        ] {
            assert_eq!(by(name, false), Some(wanted), "{name}");
            assert!(wanted.is_part());
        }
        // A name of signs only is a name, and an empty field fits nothing.
        let signs = [["***", "", ""], ["---", "", ""]];
        assert_eq!(
            found("***", true, &signs),
            Some(("0".into(), MatchedBy::Name))
        );
        assert_eq!(found("+++", false, &signs), None);
        assert_eq!(found("\u{7}", false, &signs), None);
        assert_eq!(found("\u{200f}", true, &signs), None);
    }

    #[test]
    fn a_name_leads_to_everybody_it_may_mean_and_to_nobody_else() {
        use MatchedBy::{Contact, LegalNameOrContact, Name};
        let parties = [
            ["Mariam", "", ""],
            ["MARIAM", "", ""],
            ["Ahmed Ali", "", "Huda Nasser"],
            ["Ahmed-Ali", "Huda Nasser", ""],
            ["Doha Cables", "", "HUDA NASSER"],
            ["A+ Garage", "", "Mariam"],
            ["A- Garage", "Huda Nasser", "Huda Nasser"],
            // One word is not two, and a list of two names is not one name.
            ["HudaNasser", "", ""],
            ["Sara Said", "", ""],
            ["Doha Mills", "", "Sara, Said"],
            ["\u{200f}", "", ""],
        ];
        for (name, ids, by) in [
            // The code of a row, which is written as it is saved.
            ("Mariam", "0", Name),
            ("MARIAM", "1", Name),
            ("A- Garage", "6", Name),
            // Typed text that fits several.
            ("mariam", "0 1", Name),
            ("ahmedali", "2 3", Name),
            ("AHMED_ALI", "2 3", Name),
            ("a garage", "5 6", Name),
            ("Huda Nasser", "2 3 6", LegalNameOrContact),
            ("huda nasser", "2 3 4 6", LegalNameOrContact),
            ("HUDA NASSER", "4", Contact),
            ("hudanasser", "7", Name),
            ("Sara, Said", "9", Contact),
            ("sara-said", "8", Name),
        ] {
            let wanted = Some((ids.to_owned(), by));
            assert_eq!(found(name, true, &parties), wanted, "{name}");
        }
    }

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
