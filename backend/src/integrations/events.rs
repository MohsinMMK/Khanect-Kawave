//! What a shop can announce (`docs/specs/integrations.md`, Outgoing
//! webhooks) and the body a receiver gets. The change log's trigger
//! (business migration 0138) names the record; this reads it seconds later,
//! in the same shape the API answers with.
use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::PgPool;

use super::Scope;
use super::records::{
    self, Applied, Customer, Document, Item, Line, Named, Payment, Quote, QuoteLine, Span, Tender,
};
use crate::domain::party::PartyEntityType;
use crate::error::AppError;

/// The shape of `data`. A change that would break a receiver gets the next.
const VERSION: &str = "1";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Event {
    SaleCreated,
    SaleCancelled,
    SaleReturned,
    QuoteIssued,
    QuoteApproved,
    QuoteDeclined,
    PaymentReceived,
    PaymentCancelled,
    PurchaseCreated,
    PurchaseCancelled,
    CustomerCreated,
    CustomerUpdated,
    ItemCreated,
    ItemUpdated,
}

impl Event {
    pub(crate) const ALL: [Self; 14] = [
        Self::SaleCreated,
        Self::SaleCancelled,
        Self::SaleReturned,
        Self::QuoteIssued,
        Self::QuoteApproved,
        Self::QuoteDeclined,
        Self::PaymentReceived,
        Self::PaymentCancelled,
        Self::PurchaseCreated,
        Self::PurchaseCancelled,
        Self::CustomerCreated,
        Self::CustomerUpdated,
        Self::ItemCreated,
        Self::ItemUpdated,
    ];

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::SaleCreated => "sale.created",
            Self::SaleCancelled => "sale.cancelled",
            Self::SaleReturned => "sale.returned",
            Self::QuoteIssued => "quote.issued",
            Self::QuoteApproved => "quote.approved",
            Self::QuoteDeclined => "quote.declined",
            Self::PaymentReceived => "payment.received",
            Self::PaymentCancelled => "payment.cancelled",
            Self::PurchaseCreated => "purchase.created",
            Self::PurchaseCancelled => "purchase.cancelled",
            Self::CustomerCreated => "customer.created",
            Self::CustomerUpdated => "customer.updated",
            Self::ItemCreated => "item.created",
            Self::ItemUpdated => "item.updated",
        }
    }

    pub(crate) fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|event| event.as_str() == value)
    }

    /// Each event beside each access that opens it, for `may_have_sql!`.
    pub(crate) fn opening() -> Vec<String> {
        let mut pairs = Vec::new();
        for event in Self::ALL {
            for scope in Scope::ALL {
                if scope.opens(event.needs()) {
                    pairs.push(format!("{} {}", event.as_str(), scope.as_str()));
                }
            }
        }
        pairs
    }

    /// The access that opens the same record in the API.
    pub(crate) const fn needs(self) -> Scope {
        match self {
            Self::SaleCreated
            | Self::SaleCancelled
            | Self::SaleReturned
            | Self::QuoteIssued
            | Self::QuoteApproved
            | Self::QuoteDeclined => Scope::SalesRead,
            Self::PaymentReceived | Self::PaymentCancelled => Scope::PaymentsRead,
            Self::PurchaseCreated | Self::PurchaseCancelled => Scope::PurchasesRead,
            Self::CustomerCreated | Self::CustomerUpdated => Scope::CustomersRead,
            Self::ItemCreated | Self::ItemUpdated => Scope::StockRead,
        }
    }
}

/// The chosen events, each once and in the fixed order.
pub(crate) fn checked_events(chosen: &[String]) -> Result<Vec<Event>, AppError> {
    if chosen.iter().any(|value| Event::parse(value).is_none()) {
        return Err(AppError::validation("Choose events from the list."));
    }
    let events: Vec<Event> = Event::ALL
        .into_iter()
        .filter(|event| chosen.iter().any(|value| value == event.as_str()))
        .collect();
    if events.is_empty() {
        return Err(AppError::validation("Choose at least one event."));
    }
    Ok(events)
}

/// An event waiting for its body.
#[derive(Debug, Clone, sqlx::FromRow)]
pub(crate) struct Waiting {
    pub(crate) event_id: String,
    pub(crate) event_type: String,
    pub(crate) record_id: String,
    pub(crate) record_part: Option<String>,
    pub(crate) app_id: Option<String>,
    pub(crate) occurred_at: DateTime<Utc>,
}

/// What every receiver gets: one object, never a list, since some tools run
/// once for each element.
#[derive(Serialize)]
struct Body<'a> {
    id: &'a str,
    #[serde(rename = "type")]
    event: &'a str,
    version: &'static str,
    /// When it happened, not when it was sent.
    timestamp: String,
    /// Sent by the owner from Settings to try the address.
    test: bool,
    /// The connected app whose request caused it, so it can skip its own.
    app_id: Option<&'a str>,
    shop: Shop<'a>,
    data: Value,
}

#[derive(Serialize, Clone, Copy)]
pub(crate) struct Shop<'a> {
    pub(crate) id: &'a str,
    pub(crate) name: &'a str,
}

fn when(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn shown<T: Serialize>(record: T) -> Result<Value, AppError> {
    serde_json::to_value(record).map_err(|_| AppError::internal())
}

/// The record itself. A cancelled one is named by what cancelled it.
async fn data(pool: &PgPool, event: Event, waiting: &Waiting) -> Result<Value, AppError> {
    let id = waiting.record_id.as_str();
    let one = Span {
        limit: 1,
        ..Span::default()
    };
    let first = |rows: Option<Value>| rows.ok_or_else(|| AppError::not_found("Not found."));
    match event {
        Event::SaleCreated => shown(records::document(pool, id, &["sale"]).await?),
        Event::SaleReturned => shown(records::document(pool, id, &["return"]).await?),
        Event::PurchaseCreated => shown(records::document(pool, id, &["purchase"]).await?),
        Event::SaleCancelled => {
            shown(records::document(pool, &cancelled(pool, id).await?, &["sale"]).await?)
        }
        Event::PurchaseCancelled => {
            shown(records::document(pool, &cancelled(pool, id).await?, &["purchase"]).await?)
        }
        Event::PaymentReceived => {
            let page = records::payments(pool, &one, Some(id)).await?;
            first(page.rows.into_iter().next().map(shown).transpose()?)
        }
        Event::PaymentCancelled => {
            let id = cancelled(pool, id).await?;
            let page = records::payments(pool, &one, Some(&id)).await?;
            first(page.rows.into_iter().next().map(shown).transpose()?)
        }
        Event::QuoteIssued | Event::QuoteApproved | Event::QuoteDeclined => {
            shown(records::quote(pool, id, waiting.record_part.as_deref()).await?)
        }
        Event::CustomerCreated | Event::CustomerUpdated => {
            shown(records::customer(pool, id).await?)
        }
        Event::ItemCreated | Event::ItemUpdated => {
            let page = records::items(pool, &one, Some(id)).await?;
            first(page.rows.into_iter().next().map(shown).transpose()?)
        }
    }
}

async fn cancelled(pool: &PgPool, reversal: &str) -> Result<String, AppError> {
    sqlx::query_scalar::<_, Option<String>>(
        "SELECT originating_document_id FROM documents WHERE id = $1",
    )
    .bind(reversal)
    .fetch_optional(pool)
    .await?
    .flatten()
    .ok_or_else(|| AppError::not_found("Not found."))
}

/// The body for an event, read from the shop. Run inside the shop's book.
pub(crate) async fn body(
    pool: &PgPool,
    shop: Shop<'_>,
    waiting: &Waiting,
) -> Result<String, AppError> {
    let event =
        Event::parse(&waiting.event_type).ok_or_else(|| AppError::not_found("Not found."))?;
    let data = data(pool, event, waiting).await?;
    written(&Body {
        id: &waiting.event_id,
        event: event.as_str(),
        version: VERSION,
        timestamp: when(waiting.occurred_at),
        test: false,
        app_id: waiting.app_id.as_deref(),
        shop,
        data,
    })
}

fn written(body: &Body<'_>) -> Result<String, AppError> {
    serde_json::to_string(body).map_err(|_| AppError::internal())
}

/// A made-up event with every field filled, so a tool that learns its fields
/// from the first request learns them all.
pub(crate) fn sample(
    event: Event,
    id: &str,
    shop: Shop<'_>,
    currency: &str,
    now: DateTime<Utc>,
) -> Result<String, AppError> {
    written(&Body {
        id,
        event: event.as_str(),
        version: VERSION,
        timestamp: when(now),
        test: true,
        app_id: None,
        shop,
        data: sample_data(event, currency, now)?,
    })
}

fn sample_data(event: Event, currency: &str, now: DateTime<Utc>) -> Result<Value, AppError> {
    let currency = currency.to_string();
    let at = when(now);
    let today: NaiveDate = now.date_naive();
    let text = str::to_string;
    let party = |name: &str| {
        Some(Named {
            id: Some(text("00000000-0000-4000-8000-000000000001")),
            name: text(name),
        })
    };
    let cancelled = matches!(
        event,
        Event::SaleCancelled | Event::PurchaseCancelled | Event::PaymentCancelled
    );
    let status = if cancelled { "cancelled" } else { "completed" };
    let paid = vec![Tender {
        method: text("cash"),
        amount: text("20.00"),
    }];
    let document = |kind: &'static str, number: &str| {
        let (sale, bill) = (kind == "sale", kind == "purchase");
        Document {
            id: text("00000000-0000-4000-8000-000000000002"),
            kind,
            number: text(number),
            status,
            date: Some(today),
            created_at: Some(at.clone()),
            currency: currency.clone(),
            customer: (!bill).then(|| party("Sample Customer")).flatten(),
            supplier: bill.then(|| party("Sample Supplier")).flatten(),
            total: text("50.00"),
            balance_due: sale.then(|| text("30.00")),
            due_on: sale.then_some(today),
            payment_status: sale.then(|| text("partially_paid")),
            has_returns: sale.then_some(false),
            sale_id: (kind == "return").then(|| text("00000000-0000-4000-8000-000000000003")),
            lines: Some(vec![Line {
                line: 1,
                kind: "item",
                item_id: Some(text("00000000-0000-4000-8000-000000000004")),
                service_id: None,
                name: text("Sample Item"),
                sku: Some(text("SAMPLE-1")),
                serial_numbers: vec![text("SAMPLE-SERIAL")],
                quantity: text("2"),
                unit: Some(text("pc")),
                unit_price: text("25.00"),
                unit_cost: bill.then(|| text("25.00")),
                amount: text("50.00"),
            }]),
            payments: Some(paid.clone()),
        }
    };
    match event {
        Event::SaleCreated | Event::SaleCancelled => shown(document("sale", "SAMPLE-0001")),
        Event::SaleReturned => shown(document("return", "SAMPLE-0002")),
        Event::PurchaseCreated | Event::PurchaseCancelled => {
            shown(document("purchase", "SAMPLE-0003"))
        }
        Event::PaymentReceived | Event::PaymentCancelled => shown(Payment {
            id: text("00000000-0000-4000-8000-000000000005"),
            kind: text("receipt"),
            direction: "in",
            number: text("SAMPLE-0004"),
            status,
            date: today,
            created_at: Some(at),
            currency,
            party: party("Sample Customer"),
            amount: text("20.00"),
            payments: paid,
            applied_to: vec![Applied {
                id: text("00000000-0000-4000-8000-000000000002"),
                number: text("SAMPLE-0001"),
                amount: text("20.00"),
            }],
        }),
        Event::QuoteIssued | Event::QuoteApproved | Event::QuoteDeclined => shown(Quote {
            id: text("00000000-0000-4000-8000-000000000006"),
            number: text("SAMPLE-Q1"),
            version: 1,
            status: match event {
                Event::QuoteApproved => "approved",
                Event::QuoteDeclined => "declined",
                _ => "open",
            },
            issued_at: at.clone(),
            valid_until: when(now + chrono::Duration::days(14)),
            currency,
            customer: party("Sample Customer"),
            subtotal: text("55.00"),
            discount: text("5.00"),
            total: text("50.00"),
            lines: vec![QuoteLine {
                line: 1,
                name: text("Sample Item"),
                sku: Some(text("SAMPLE-1")),
                quantity: text("2"),
                unit: Some(text("pc")),
                unit_price: text("27.50"),
                amount: text("50.00"),
            }],
            declined_reason: (event == Event::QuoteDeclined).then(|| text("Sample reason")),
        }),
        Event::CustomerCreated | Event::CustomerUpdated => shown(Customer {
            id: text("00000000-0000-4000-8000-000000000001"),
            name: text("Sample Customer"),
            entity: PartyEntityType::Company,
            legal_name: Some(text("Sample Customer LLC")),
            phone: Some(text("+15550100")),
            email: Some(text("customer@example.com")),
            address: Some(text("1 Sample Street")),
            contact_name: Some(text("Sample Contact")),
            contact_phone: Some(text("+15550101")),
            contact_email: Some(text("contact@example.com")),
            balance_due: text("30.00"),
            overdue: text("0.00"),
            active: true,
            created_at: at.clone(),
            updated_at: at,
        }),
        Event::ItemCreated | Event::ItemUpdated => shown(Item {
            id: text("00000000-0000-4000-8000-000000000004"),
            product_id: text("00000000-0000-4000-8000-000000000007"),
            product: text("Sample Item"),
            name: text("Blue"),
            brand: Some(text("Sample Brand")),
            category: Some(text("Sample Category")),
            sku: text("SAMPLE-1"),
            barcode: Some(text("0000000000000")),
            price: Some(text("25.00")),
            currency,
            unit: Some(text("pc")),
            in_stock: Some(text("8")),
            sold_out: false,
            active: true,
            updated_at: at,
        }),
    }
}

/// A sample as the API lists it.
pub(crate) fn sample_value(
    event: Event,
    shop: Shop<'_>,
    currency: &str,
) -> Result<Value, AppError> {
    let text = sample(event, "evt_test_sample", shop, currency, Utc::now())?;
    Ok(json!([
        serde_json::from_str::<Value>(&text).map_err(|_| AppError::internal())?
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_choice_of_events_is_checked_and_put_in_order() {
        let choose = |names: &[&str]| {
            checked_events(
                &names
                    .iter()
                    .map(|name| name.to_string())
                    .collect::<Vec<_>>(),
            )
        };
        assert_eq!(
            choose(&["item.updated", "sale.created", "item.updated"]).unwrap(),
            [Event::SaleCreated, Event::ItemUpdated]
        );
        assert!(choose(&[]).is_err());
        assert!(choose(&["sale.created", "sale.deleted"]).is_err());
        for event in Event::ALL {
            assert_eq!(Event::parse(event.as_str()), Some(event));
        }
    }

    #[test]
    fn every_event_has_a_whole_sample() {
        let shop = Shop {
            id: "shop-1",
            name: "Corner Shop",
        };
        for event in Event::ALL {
            let text = sample(event, "evt_test_1", shop, "QAR", Utc::now()).unwrap();
            assert!(text.len() < 20_000);
            let body: Value = serde_json::from_str(&text).unwrap();
            assert_eq!(body["type"], event.as_str());
            assert_eq!(body["test"], true);
            assert_eq!(body["shop"]["name"], "Corner Shop");
            assert_eq!(body["data"]["currency"].as_str().unwrap_or("QAR"), "QAR");
            assert!(body["data"]["id"].is_string());
            let own: String = event.as_str().split('.').next().unwrap().into();
            assert!(!own.is_empty() && event.as_str().contains('.'));
        }
    }
}
