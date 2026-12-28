//! The public API, version 1. One table lists every route with the access it
//! needs; both the router and `openapi.json` are built from it, so neither
//! can say something the other does not.
use axum::body::Bytes;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{MethodRouter, delete, get, patch, post};
use axum::{Extension, Json, Router};
use base64::Engine;
use chrono::{Days, NaiveDate};
use schemars::{JsonSchema, Schema, SchemaGenerator};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::Scope;
use super::caller::{ApiCaller, Needs, lacks};
use super::events::{self, checked_events};
use super::incoming::{self, IncomingEvent, IncomingEventBody};
use super::records::{
    self, Customer, Document, Item, LowItem, Page, Payment, Quote, Span, Supplier,
};
use super::webhooks::{self, By, EndpointRow, NewEndpoint};
use crate::AppState;
use crate::auth::session::hash_token;
use crate::domain::party::{Author, PartyEntityType, PartyWrite, create_party, update_party};
use crate::error::AppError;

pub(crate) const BASE: &str = "/api/v1";
const DEFAULT_PAGE: i64 = 50;
const LARGEST_PAGE: i64 = 100;
/// The furthest a cursor reaches, so a forged one cannot ask for a scan.
const LAST_OFFSET: i64 = 1_000_000;
const LONGEST_SUMMARY_DAYS: i64 = 92;

/// A query parameter and what it does.
struct Param {
    name: &'static str,
    about: &'static str,
    kind: &'static str,
}

const fn param(name: &'static str, kind: &'static str, about: &'static str) -> Param {
    Param { name, about, kind }
}

const LIMIT: Param = param("limit", "integer", "How many, 1 to 100. 50 when left out.");
const CURSOR: Param = param(
    "cursor",
    "string",
    "The `next_cursor` of the page before this one. A record added or archived \
     between two pages can come twice or be passed over.",
);
const FROM: Param = param("date_from", "date", "From this shop day, included.");
const TO: Param = param("date_to", "date", "To this shop day, included.");

type SchemaOf = fn(&mut SchemaGenerator) -> Schema;

/// One route of the public API.
struct Endpoint {
    method: &'static str,
    path: &'static str,
    id: &'static str,
    summary: &'static str,
    /// `None`: any key that works.
    needs: Option<Scope>,
    query: &'static [Param],
    body: Option<SchemaOf>,
    answer: SchemaOf,
    status: StatusCode,
    handler: MethodRouter<AppState>,
}

fn schema<T: JsonSchema>(generator: &mut SchemaGenerator) -> Schema {
    generator.subschema_for::<T>()
}

impl Endpoint {
    fn get(
        path: &'static str,
        id: &'static str,
        needs: Option<Scope>,
        summary: &'static str,
        answer: SchemaOf,
        handler: MethodRouter<AppState>,
    ) -> Self {
        Self {
            method: "get",
            path,
            id,
            summary,
            needs,
            query: &[],
            body: None,
            answer,
            status: StatusCode::OK,
            handler,
        }
    }

    const fn query(mut self, query: &'static [Param]) -> Self {
        self.query = query;
        self
    }
}

fn endpoints() -> Vec<Endpoint> {
    use Scope::{
        CustomersRead, CustomersWrite, IncomingRead, PaymentsRead, PurchasesRead, SalesRead,
        StockRead, WebhooksManage,
    };
    vec![
        Endpoint::get(
            "/me",
            "getMe",
            None,
            "The shop this key belongs to and what the key may do. Use it to test a connection.",
            schema::<Me>,
            get(me),
        ),
        Endpoint::get(
            "/sales",
            "listSales",
            Some(SalesRead),
            "Sales, newest first, without their lines.",
            schema::<List<Document>>,
            get(list_sales),
        )
        .query(&[LIMIT, CURSOR, FROM, TO, SEARCH_DOCUMENTS]),
        Endpoint::get(
            "/sales/summary",
            "getSalesSummary",
            Some(SalesRead),
            "Sales totals for each day, up to 92 days. The last 30 days when no dates are given.",
            schema::<SalesTotals>,
            get(sales_totals),
        )
        .query(&[FROM, TO]),
        Endpoint::get(
            "/sales/{id}",
            "getSale",
            Some(SalesRead),
            "One sale or sale return with its lines and payments.",
            schema::<Document>,
            get(one_sale),
        ),
        Endpoint::get(
            "/quotes/{id}",
            "getQuote",
            Some(SalesRead),
            "A quote's newest version, as the customer was shown it.",
            schema::<Quote>,
            get(one_quote),
        ),
        Endpoint::get(
            "/items",
            "listItems",
            Some(StockRead),
            "Items on sale by item code, with prices and units in stock.",
            schema::<List<Item>>,
            get(list_items),
        )
        .query(&[LIMIT, CURSOR, SEARCH_ITEMS]),
        Endpoint::get(
            "/items/low-stock",
            "listLowStock",
            Some(StockRead),
            "Items at or under the level the shop set for ordering more.",
            schema::<List<LowItem>>,
            get(list_low_stock),
        ),
        Endpoint::get(
            "/items/{id}",
            "getItem",
            Some(StockRead),
            "One item.",
            schema::<Item>,
            get(one_item),
        ),
        Endpoint::get(
            "/customers",
            "listCustomers",
            Some(CustomersRead),
            "Customers, newest first, with what they owe.",
            schema::<List<Customer>>,
            get(list_customers),
        )
        .query(&[LIMIT, CURSOR, SEARCH_PEOPLE]),
        Endpoint {
            method: "post",
            path: "/customers",
            id: "createCustomer",
            summary: "Add a customer. Send an Idempotency-Key header so a repeat never adds two.",
            needs: Some(CustomersWrite),
            query: &[],
            body: Some(schema::<NewCustomer>),
            answer: schema::<Customer>,
            status: StatusCode::CREATED,
            handler: post(add_customer),
        },
        Endpoint::get(
            "/customers/{id}",
            "getCustomer",
            Some(CustomersRead),
            "One customer.",
            schema::<Customer>,
            get(one_customer),
        ),
        Endpoint {
            method: "patch",
            path: "/customers/{id}",
            id: "updateCustomer",
            summary: "Change the fields that are sent. Null clears one; a field left out stays.",
            needs: Some(CustomersWrite),
            query: &[],
            body: Some(schema::<CustomerChange>),
            answer: schema::<Customer>,
            status: StatusCode::OK,
            handler: patch(change_customer),
        },
        Endpoint::get(
            "/payments",
            "listPayments",
            Some(PaymentsRead),
            "Money received and paid, newest first.",
            schema::<List<Payment>>,
            get(list_payments),
        )
        .query(&[LIMIT, CURSOR, FROM, TO, SEARCH_DOCUMENTS]),
        Endpoint::get(
            "/payments/{id}",
            "getPayment",
            Some(PaymentsRead),
            "One payment.",
            schema::<Payment>,
            get(one_payment),
        ),
        Endpoint::get(
            "/purchases",
            "listPurchases",
            Some(PurchasesRead),
            "Bills, newest first, without their lines.",
            schema::<List<Document>>,
            get(list_purchases),
        )
        .query(&[LIMIT, CURSOR, FROM, TO, SEARCH_DOCUMENTS]),
        Endpoint::get(
            "/purchases/{id}",
            "getPurchase",
            Some(PurchasesRead),
            "One bill with its lines and costs.",
            schema::<Document>,
            get(one_purchase),
        ),
        Endpoint::get(
            "/suppliers",
            "listSuppliers",
            Some(PurchasesRead),
            "Suppliers, newest first.",
            schema::<List<Supplier>>,
            get(list_suppliers),
        )
        .query(&[LIMIT, CURSOR, SEARCH_PEOPLE]),
        Endpoint::get(
            "/webhooks",
            "listWebhooks",
            Some(WebhooksManage),
            "The webhooks this key added.",
            schema::<List<Webhook>>,
            get(list_webhooks),
        ),
        Endpoint {
            method: "post",
            path: "/webhooks",
            id: "createWebhook",
            summary: "Send events to an address. The answer has the signing secret, once.",
            needs: Some(WebhooksManage),
            query: &[],
            body: Some(schema::<NewWebhook>),
            answer: schema::<Webhook>,
            status: StatusCode::CREATED,
            handler: post(add_webhook),
        },
        Endpoint {
            method: "delete",
            path: "/webhooks/{id}",
            id: "deleteWebhook",
            summary: "Stop sending to an address this key added.",
            needs: Some(WebhooksManage),
            query: &[],
            body: None,
            answer: schema::<Removed>,
            status: StatusCode::OK,
            handler: delete(remove_webhook),
        },
        Endpoint::get(
            "/webhooks/samples/{type}",
            "getWebhookSample",
            Some(WebhooksManage),
            "A list with one made-up event of this type, every field filled.",
            schema::<Vec<serde_json::Map<String, Value>>>,
            get(webhook_sample),
        ),
        Endpoint::get(
            "/incoming",
            "listIncoming",
            Some(IncomingRead),
            "Events other apps sent to the shop's incoming addresses in the last 30 days, newest first, without their bodies.",
            schema::<List<IncomingEvent>>,
            get(list_incoming),
        )
        .query(&[LIMIT, CURSOR]),
        Endpoint::get(
            "/incoming/{id}",
            "getIncoming",
            Some(IncomingRead),
            "One event with what was sent.",
            schema::<IncomingEventBody>,
            get(one_incoming),
        ),
    ]
}

const SEARCH_PEOPLE: Param = param("search", "string", "Part of a name, phone number or email.");
const SEARCH_ITEMS: Param = param(
    "search",
    "string",
    "Part of the name, or a whole item code or barcode.",
);
const SEARCH_DOCUMENTS: Param = param("search", "string", "Part of a number or a name.");

/// The router, for merging after the staff Origin check: no cookie is read
/// here, so there is nothing for another site to borrow.
pub(crate) fn routes() -> Router<AppState> {
    let mut router = Router::new().route("/openapi.json", get(open_api));
    for endpoint in endpoints() {
        router = router.route(
            endpoint.path,
            endpoint.handler.layer(Extension(Needs(endpoint.needs))),
        );
    }
    Router::new().nest(
        BASE,
        router
            .fallback(no_such_address)
            .method_not_allowed_fallback(not_this_way)
            .layer(middleware::from_fn(private_headers)),
    )
}

pub(super) async fn private_headers(request: axum::extract::Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .entry(header::CACHE_CONTROL)
        .or_insert(header::HeaderValue::from_static("private, no-store"));
    response
}

async fn no_such_address() -> AppError {
    AppError::not_found("There is no such address. See /api/v1/openapi.json for the list.")
}

async fn not_this_way() -> AppError {
    AppError::new(
        StatusCode::METHOD_NOT_ALLOWED,
        "method_not_allowed",
        "This address does not take this method. See /api/v1/openapi.json for the list.",
    )
}

// ---- lists ----

/// A page of records.
#[derive(Serialize, JsonSchema)]
#[schemars(rename = "{T}List")]
struct List<T> {
    data: Vec<T>,
    /// Send it as `cursor` for the next page. Null on the last page.
    next_cursor: Option<String>,
    /// The whole address of the next page. Null on the last page.
    next_url: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ListQuery {
    pub(super) limit: Option<String>,
    pub(super) cursor: Option<String>,
    pub(super) search: Option<String>,
    pub(super) date_from: Option<String>,
    pub(super) date_to: Option<String>,
}

type Asked<T> = Result<Query<T>, QueryRejection>;

pub(super) fn day(name: &str, value: Option<&str>) -> Result<Option<NaiveDate>, AppError> {
    value
        .map(|text| {
            NaiveDate::parse_from_str(text.trim(), "%Y-%m-%d").map_err(|_| {
                AppError::validation(format!("{name} must be a date like 2026-12-28."))
            })
        })
        .transpose()
}

fn encode_cursor(offset: i64) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(format!("o{offset}"))
}

fn decode_cursor(cursor: &str) -> Option<i64> {
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(cursor)
        .ok()?;
    let offset = std::str::from_utf8(&bytes)
        .ok()?
        .strip_prefix('o')?
        .parse()
        .ok()?;
    (0..=LAST_OFFSET).contains(&offset).then_some(offset)
}

/// Which records a list asks for, checked. A filter this list does not have
/// is refused: ignoring it would answer with records nobody asked for.
pub(super) fn span_of(query: ListQuery, dates: bool) -> Result<Span, AppError> {
    if !dates && (query.date_from.is_some() || query.date_to.is_some()) {
        return Err(AppError::validation("This list has no dates to filter by."));
    }
    let limit = match query.limit.as_deref() {
        None => DEFAULT_PAGE,
        Some(text) => text
            .trim()
            .parse()
            .ok()
            .filter(|limit| (1..=LARGEST_PAGE).contains(limit))
            .ok_or_else(|| AppError::validation("limit must be 1 to 100."))?,
    };
    let offset = match query.cursor.as_deref() {
        None | Some("") => 0,
        Some(cursor) => decode_cursor(cursor).ok_or_else(|| {
            AppError::validation("cursor must be the next_cursor of an earlier page.")
        })?,
    };
    let search = query
        .search
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty());
    if search
        .as_ref()
        .is_some_and(|text| text.chars().count() > 100)
    {
        return Err(AppError::validation(
            "search must be 100 characters or fewer.",
        ));
    }
    let (from, to) = (
        day("date_from", query.date_from.as_deref())?,
        day("date_to", query.date_to.as_deref())?,
    );
    if from.zip(to).is_some_and(|(from, to)| from > to) {
        return Err(AppError::validation(
            "date_from must be on or before date_to.",
        ));
    }
    Ok(Span {
        offset,
        limit,
        search,
        date_from: from,
        date_to: to,
    })
}

pub(super) fn next_cursor<T>(span: &Span, page: &Page<T>) -> Option<String> {
    let next = span.offset + span.limit;
    (page.has_more && next <= LAST_OFFSET).then(|| encode_cursor(next))
}

/// A checked request for a list and where that list is, for its next page.
struct Listing {
    path: &'static str,
    span: Span,
}

fn listing(path: &'static str, asked: Asked<ListQuery>, dates: bool) -> Result<Listing, AppError> {
    let Query(query) = asked.map_err(|error| AppError::validation(error.body_text()))?;
    let span = span_of(query, dates)?;
    Ok(Listing { path, span })
}

impl Listing {
    fn answer<T>(self, state: &AppState, page: Page<T>) -> Json<List<T>> {
        let next_cursor = next_cursor(&self.span, &page);
        let next_url = next_cursor.as_ref().map(|cursor| {
            let day = |date: Option<NaiveDate>| date.map(|date| date.to_string());
            let mut query = url::form_urlencoded::Serializer::new(String::new());
            query.append_pair("limit", &self.span.limit.to_string());
            query.append_pair("cursor", cursor);
            for (name, value) in [
                ("search", self.span.search.clone()),
                ("date_from", day(self.span.date_from)),
                ("date_to", day(self.span.date_to)),
            ] {
                if let Some(value) = value {
                    query.append_pair(name, &value);
                }
            }
            format!(
                "{}{BASE}{}?{}",
                state.integrations.origin(),
                self.path,
                query.finish()
            )
        });
        Json(List {
            data: page.rows,
            next_cursor,
            next_url,
        })
    }
}

type Listed<T> = Result<Json<List<T>>, AppError>;

async fn list_sales(
    State(state): State<AppState>,
    caller: ApiCaller,
    asked: Asked<ListQuery>,
) -> Listed<Document> {
    let list = listing("/sales", asked, true)?;
    let page = records::documents(caller.pool(), "sale", &list.span).await?;
    Ok(list.answer(&state, page))
}

async fn list_purchases(
    State(state): State<AppState>,
    caller: ApiCaller,
    asked: Asked<ListQuery>,
) -> Listed<Document> {
    let list = listing("/purchases", asked, true)?;
    let page = records::documents(caller.pool(), "purchases", &list.span).await?;
    Ok(list.answer(&state, page))
}

async fn list_payments(
    State(state): State<AppState>,
    caller: ApiCaller,
    asked: Asked<ListQuery>,
) -> Listed<Payment> {
    let list = listing("/payments", asked, true)?;
    let page = records::payments(caller.pool(), &list.span, None).await?;
    Ok(list.answer(&state, page))
}

async fn list_customers(
    State(state): State<AppState>,
    caller: ApiCaller,
    asked: Asked<ListQuery>,
) -> Listed<Customer> {
    let list = listing("/customers", asked, false)?;
    let page = records::customers(caller.pool(), &list.span).await?;
    Ok(list.answer(&state, page))
}

async fn list_suppliers(
    State(state): State<AppState>,
    caller: ApiCaller,
    asked: Asked<ListQuery>,
) -> Listed<Supplier> {
    let list = listing("/suppliers", asked, false)?;
    let page = records::suppliers(caller.pool(), &list.span).await?;
    Ok(list.answer(&state, page))
}

async fn list_items(
    State(state): State<AppState>,
    caller: ApiCaller,
    asked: Asked<ListQuery>,
) -> Listed<Item> {
    let list = listing("/items", asked, false)?;
    let page = records::items(caller.pool(), &list.span, None).await?;
    Ok(list.answer(&state, page))
}

async fn list_low_stock(caller: ApiCaller) -> Listed<LowItem> {
    Ok(Json(List {
        data: records::low_stock(caller.pool()).await?,
        next_cursor: None,
        next_url: None,
    }))
}

async fn list_incoming(
    State(state): State<AppState>,
    caller: ApiCaller,
    asked: Asked<ListQuery>,
) -> Listed<IncomingEvent> {
    let list = listing("/incoming", asked, false)?;
    if list.span.search.is_some() {
        return Err(AppError::validation("This list has no search."));
    }
    let mut conn = caller.pool().acquire().await?;
    let page = incoming::events(&mut conn, &caller.app.business_id, None, &list.span).await?;
    Ok(list.answer(&state, page))
}

// ---- one record ----

async fn one_incoming(
    caller: ApiCaller,
    Path(id): Path<String>,
) -> Result<Json<IncomingEventBody>, AppError> {
    let mut conn = caller.pool().acquire().await?;
    incoming::event(&mut conn, &caller.app.business_id, &id)
        .await
        .map(Json)
}

pub(super) fn only<T>(page: Page<T>) -> Result<T, AppError> {
    page.rows
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("Not found."))
}

pub(super) fn one() -> Span {
    Span {
        limit: 1,
        ..Span::default()
    }
}

async fn one_sale(caller: ApiCaller, Path(id): Path<String>) -> Result<Json<Document>, AppError> {
    records::document(caller.pool(), &id, &["sale", "return"])
        .await
        .map(Json)
}

async fn one_purchase(
    caller: ApiCaller,
    Path(id): Path<String>,
) -> Result<Json<Document>, AppError> {
    records::document(caller.pool(), &id, &["purchase"])
        .await
        .map(Json)
}

async fn one_payment(caller: ApiCaller, Path(id): Path<String>) -> Result<Json<Payment>, AppError> {
    only(records::payments(caller.pool(), &one(), Some(&id)).await?).map(Json)
}

async fn one_item(caller: ApiCaller, Path(id): Path<String>) -> Result<Json<Item>, AppError> {
    only(records::items(caller.pool(), &one(), Some(&id)).await?).map(Json)
}

async fn one_customer(
    caller: ApiCaller,
    Path(id): Path<String>,
) -> Result<Json<Customer>, AppError> {
    records::customer(caller.pool(), &id).await.map(Json)
}

async fn one_quote(caller: ApiCaller, Path(id): Path<String>) -> Result<Json<Quote>, AppError> {
    records::quote(caller.pool(), &id, None).await.map(Json)
}

/// Who a key belongs to.
#[derive(Serialize, JsonSchema)]
pub(crate) struct Me {
    shop: ShopName,
    app: AppName,
    /// The shop's currency. Every amount is in it.
    currency: String,
    /// The shop's time zone. Every date is a day there.
    time_zone: String,
    /// What this key may do.
    access: Vec<&'static str>,
}

#[derive(Serialize, JsonSchema)]
pub(crate) struct ShopName {
    pub(crate) id: String,
    pub(crate) name: String,
}

#[derive(Serialize, JsonSchema)]
struct AppName {
    id: String,
    name: String,
}

pub(crate) async fn shop_facts(caller: &ApiCaller) -> Result<Me, AppError> {
    let (name, time_zone): (String, String) =
        sqlx::query_as("SELECT shop_name, business_time_zone() FROM shop_settings WHERE id = 1")
            .fetch_one(caller.pool())
            .await?;
    Ok(Me {
        shop: ShopName {
            id: caller.app.business_id.clone(),
            name,
        },
        app: AppName {
            id: caller.app.app_id.clone(),
            name: caller.app.name.clone(),
        },
        currency: crate::money::book_currency(),
        time_zone,
        access: Scope::ALL
            .into_iter()
            .filter(|scope| caller.app.may(*scope))
            .map(Scope::as_str)
            .collect(),
    })
}

async fn me(caller: ApiCaller) -> Result<Json<Me>, AppError> {
    shop_facts(&caller).await.map(Json)
}

/// Sales totals of a run of shop days.
#[derive(Serialize, JsonSchema)]
pub(crate) struct SalesTotals {
    date_from: NaiveDate,
    date_to: NaiveDate,
    currency: String,
    sales_count: i64,
    /// Sales as made, before returns.
    sales_total: String,
    /// Sales of these days still owed and not late.
    unpaid: Owed,
    /// Sales of these days past their due date.
    overdue: Owed,
    days: Vec<DayTotal>,
}

#[derive(Serialize, JsonSchema)]
struct Owed {
    count: i64,
    amount: String,
}

#[derive(Serialize, JsonSchema)]
struct DayTotal {
    date: String,
    sales_count: i64,
    sales_total: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct DaysQuery {
    date_from: Option<String>,
    date_to: Option<String>,
}

pub(crate) async fn totals(
    pool: &sqlx::PgPool,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
) -> Result<SalesTotals, AppError> {
    let mut conn = pool.acquire().await?;
    let to = match to {
        Some(to) => to,
        None => {
            sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
                .fetch_one(&mut *conn)
                .await?
        }
    };
    let from = from.unwrap_or_else(|| to.checked_sub_days(Days::new(29)).unwrap_or(to));
    let days = (to - from).num_days() + 1;
    if !(1..=LONGEST_SUMMARY_DAYS).contains(&days) {
        return Err(AppError::validation(
            "Choose 1 to 92 days, with date_from on or before date_to.",
        ));
    }
    let rows = crate::domain::sales_figures::daily_sales(
        &mut conn,
        to,
        i32::try_from(days).map_err(|_| AppError::internal())?,
    )
    .await?;
    drop(conn);
    let owed = crate::domain::ledger::sales_summary(pool, Some(from), Some(to)).await?;
    let mut count = 0;
    let mut total = rust_decimal::Decimal::ZERO;
    let days = rows
        .into_iter()
        .map(|row| {
            let text = |name: &str| row[name].as_str().unwrap_or_default().to_string();
            let day = DayTotal {
                date: text("date"),
                sales_count: row["sales_count"].as_i64().unwrap_or_default(),
                sales_total: text("sales"),
            };
            count += day.sales_count;
            total += day
                .sales_total
                .parse::<rust_decimal::Decimal>()
                .map_err(|_| AppError::internal())?;
            Ok(day)
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(SalesTotals {
        date_from: from,
        date_to: to,
        currency: crate::money::book_currency(),
        sales_count: count,
        sales_total: crate::money::money_string(total),
        unpaid: Owed {
            count: owed.open.count,
            amount: owed.open.amount,
        },
        overdue: Owed {
            count: owed.overdue.count,
            amount: owed.overdue.amount,
        },
        days,
    })
}

async fn sales_totals(
    caller: ApiCaller,
    asked: Asked<DaysQuery>,
) -> Result<Json<SalesTotals>, AppError> {
    let Query(query) = asked.map_err(|error| AppError::validation(error.body_text()))?;
    let from = day("date_from", query.date_from.as_deref())?;
    let to = day("date_to", query.date_to.as_deref())?;
    totals(caller.pool(), from, to).await.map(Json)
}

// ---- customers written by an app ----

/// A customer to add. Only the name is needed.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct NewCustomer {
    name: String,
    /// `person` or `company`.
    #[serde(rename = "type")]
    entity: Option<PartyEntityType>,
    legal_name: Option<String>,
    /// With the country code, or as dialled in the shop's country.
    phone: Option<String>,
    email: Option<String>,
    address: Option<String>,
    contact_name: Option<String>,
    contact_phone: Option<String>,
    contact_email: Option<String>,
}

/// The fields to change.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct CustomerChange {
    name: Option<String>,
    #[serde(rename = "type")]
    entity: Option<PartyEntityType>,
    #[serde(default, deserialize_with = "sent")]
    legal_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "sent")]
    phone: Option<Option<String>>,
    #[serde(default, deserialize_with = "sent")]
    email: Option<Option<String>>,
    #[serde(default, deserialize_with = "sent")]
    address: Option<Option<String>>,
    #[serde(default, deserialize_with = "sent")]
    contact_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "sent")]
    contact_phone: Option<Option<String>>,
    #[serde(default, deserialize_with = "sent")]
    contact_email: Option<Option<String>>,
}

/// Null was sent, which is not the same as nothing sent.
fn sent<'de, D: serde::Deserializer<'de>>(de: D) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(de).map(Some)
}

/// The body as JSON, whatever content type the tool named. The parser's own
/// words tell a developer which field is wrong.
fn read_body<T: DeserializeOwned>(body: &Bytes) -> Result<T, AppError> {
    serde_json::from_slice(body)
        .map_err(|error| AppError::validation(format!("The body could not be read: {error}")))
}

fn repeat_key(headers: &HeaderMap) -> Result<Option<&str>, AppError> {
    headers
        .get("idempotency-key")
        .map(|value| {
            value
                .to_str()
                .ok()
                .map(str::trim)
                .filter(|key| (1..=80).contains(&key.len()))
                .ok_or_else(|| {
                    AppError::validation("Idempotency-Key must be 1 to 80 plain characters.")
                })
        })
        .transpose()
}

/// An empty profile write: whatever is not named here is not for an app.
fn profile(name: String) -> PartyWrite {
    PartyWrite {
        entity_type: None,
        display_name: name,
        legal_name: None,
        address: None,
        contact_name: None,
        contact_email: None,
        contact_role: None,
        contact_phone: None,
        map_url: None,
        extra_phones: None,
        extra_emails: None,
        contact_extra_phones: None,
        contact_extra_emails: None,
        is_customer: true,
        is_supplier: false,
        notes: None,
        phone: None,
        email: None,
        source_context: None,
        is_active: None,
        customer_group_id: None,
        customer_payment_terms_days: None,
        customer_credit_limit: None,
        supplier_payment_terms_days: None,
        expected_updated_at: None,
    }
}

async fn add_customer(
    caller: ApiCaller,
    headers: HeaderMap,
    body: Bytes,
) -> Result<(StatusCode, Json<Customer>), AppError> {
    let new: NewCustomer = read_body(&body)?;
    let key = repeat_key(&headers)?;
    let hash = hash_token(&String::from_utf8_lossy(&body));
    let write = PartyWrite {
        entity_type: new.entity,
        legal_name: new.legal_name.map(Some),
        address: new.address.map(Some),
        contact_name: new.contact_name.map(Some),
        contact_email: new.contact_email.map(Some),
        contact_phone: new.contact_phone.map(Some),
        phone: new.phone,
        email: new.email,
        source_context: Some("directory".to_string()),
        ..profile(new.name)
    };
    let author = Author::App {
        app_id: &caller.app.app_id,
        name: &caller.app.name,
        repeat: key.map(|key| (key, hash.as_str())),
    };
    let party = create_party(caller.pool(), author, write, false).await?;
    let customer = records::customer(caller.pool(), &party.id).await?;
    Ok((StatusCode::CREATED, Json(customer)))
}

async fn change_customer(
    caller: ApiCaller,
    Path(id): Path<String>,
    body: Bytes,
) -> Result<Json<Customer>, AppError> {
    let change: CustomerChange = read_body(&body)?;
    // Only a customer is found here, so an app without `purchases.read`
    // never learns of a supplier.
    records::customer(caller.pool(), &id).await?;
    let before = crate::domain::party::get_party(caller.pool(), &id).await?;
    let write = PartyWrite {
        entity_type: change.entity,
        legal_name: change.legal_name,
        address: change.address,
        contact_name: change.contact_name,
        contact_email: change.contact_email,
        contact_phone: change.contact_phone,
        // These two are never null in the profile; clearing leaves them empty.
        phone: change.phone.map(Option::unwrap_or_default),
        email: change.email.map(Option::unwrap_or_default),
        is_supplier: before.is_supplier,
        expected_updated_at: Some(before.updated_at),
        ..profile(change.name.unwrap_or(before.display_name))
    };
    let author = Author::App {
        app_id: &caller.app.app_id,
        name: &caller.app.name,
        repeat: None,
    };
    update_party(caller.pool(), author, &id, write, false).await?;
    records::customer(caller.pool(), &id).await.map(Json)
}

// ---- webhooks an app adds for itself ----

/// Where to send events.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct NewWebhook {
    /// Starts with https://.
    url: String,
    /// Event types, such as `sale.created`. Each needs the access that reads
    /// the same record.
    events: Vec<String>,
    /// How the shop's owner sees it. The key's name when left out.
    name: Option<String>,
}

#[derive(Serialize, JsonSchema)]
struct Webhook {
    id: String,
    name: String,
    url: String,
    events: Vec<String>,
    /// `on`, `off` or `stopped`.
    status: String,
    created_at: String,
    /// Only when it is added: signs every request (Standard Webhooks).
    #[serde(skip_serializing_if = "Option::is_none")]
    secret: Option<String>,
}

#[derive(Serialize, JsonSchema)]
struct Removed {
    id: String,
    removed: bool,
}

impl Webhook {
    fn of(row: EndpointRow, secret: Option<String>) -> Self {
        Self {
            id: row.endpoint_id,
            name: row.name,
            url: row.url,
            events: row.events,
            status: row.status,
            created_at: row.created_at.to_rfc3339(),
            secret,
        }
    }
}

async fn list_webhooks(caller: ApiCaller) -> Listed<Webhook> {
    let mut conn = caller.pool().acquire().await?;
    let app = &caller.app;
    let rows = webhooks::list(&mut conn, &app.business_id, Some(&app.app_id)).await?;
    Ok(Json(List {
        data: rows.into_iter().map(|row| Webhook::of(row, None)).collect(),
        next_cursor: None,
        next_url: None,
    }))
}

async fn add_webhook(
    State(state): State<AppState>,
    caller: ApiCaller,
    body: Bytes,
) -> Result<(StatusCode, Json<Webhook>), AppError> {
    let asked: NewWebhook = read_body(&body)?;
    let app = &caller.app;
    let events = checked_events(&asked.events)?;
    // An app is never told of a record it could not read.
    if let Some(event) = events.iter().find(|event| !app.may(event.needs())) {
        return Err(lacks(event.needs()));
    }
    let new = NewEndpoint {
        name: asked.name.unwrap_or_else(|| app.name.clone()),
        url: asked.url,
        events,
        headers: Vec::new(),
    };
    let by = By::App {
        id: &app.app_id,
        name: &app.name,
    };
    let mut tx = caller.pool().begin().await?;
    let (row, secret) =
        webhooks::create(&mut tx, &state.integrations, &app.business_id, by, &new).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(Webhook::of(row, Some(secret)))))
}

async fn remove_webhook(
    caller: ApiCaller,
    Path(id): Path<String>,
) -> Result<Json<Removed>, AppError> {
    let app = &caller.app;
    let by = By::App {
        id: &app.app_id,
        name: &app.name,
    };
    let mut tx = caller.pool().begin().await?;
    webhooks::remove(&mut tx, &app.business_id, by, &id).await?;
    tx.commit().await?;
    Ok(Json(Removed { id, removed: true }))
}

async fn webhook_sample(
    caller: ApiCaller,
    Path(name): Path<String>,
) -> Result<Json<Value>, AppError> {
    let event = events::Event::parse(&name)
        .ok_or_else(|| AppError::not_found("There is no such event type."))?;
    if !caller.app.may(event.needs()) {
        return Err(lacks(event.needs()));
    }
    let facts = shop_facts(&caller).await?;
    let shop = events::Shop {
        id: &facts.shop.id,
        name: &facts.shop.name,
    };
    events::sample_value(event, shop, &facts.currency).map(Json)
}

// ---- the description ----

async fn open_api(State(state): State<AppState>) -> Json<Value> {
    Json(describe(state.integrations.origin()))
}

fn describe(origin: &str) -> Value {
    let mut generator = schemars::generate::SchemaSettings::draft2020_12()
        .with(|settings| settings.definitions_path = "/components/schemas".into())
        .into_generator();
    let mut paths = serde_json::Map::new();
    let problem = |about: &str| {
        json!({ "description": about, "content": { "application/json": {
        "schema": { "$ref": "#/components/schemas/Error" } } } })
    };
    for endpoint in endpoints() {
        let mut parameters: Vec<Value> = endpoint
            .query
            .iter()
            .map(|query| {
                let schema = match query.kind {
                    "date" => json!({ "type": "string", "format": "date" }),
                    kind => json!({ "type": kind }),
                };
                json!({ "name": query.name, "in": "query", "description": query.about,
                        "schema": schema })
            })
            .collect();
        let in_path = endpoint
            .path
            .split_once('{')
            .and_then(|(_, rest)| rest.split_once('}'))
            .map(|(name, _)| name);
        if let Some(name) = in_path {
            parameters.push(json!({ "name": name, "in": "path", "required": true,
                "schema": { "type": "string" } }));
        }
        if endpoint.id == "createCustomer" {
            parameters.push(json!({ "name": "Idempotency-Key", "in": "header",
                "description": "Your own name for this request. A repeat with the same body \
                    answers with the same record.",
                "schema": { "type": "string", "maxLength": 80 } }));
        }
        let mut operation = json!({
            "operationId": endpoint.id,
            "summary": endpoint.summary,
            "description": endpoint.needs.map_or_else(
                || "Any key that works.".to_string(),
                |scope| format!("Needs the access `{}`.", scope.as_str()),
            ),
            "parameters": parameters,
            "responses": {
                endpoint.status.as_str(): { "description": "Done.", "content": {
                    "application/json": { "schema": (endpoint.answer)(&mut generator) } } },
                "401": problem("The key is missing, wrong or no longer works."),
                "403": problem("The key does not have this access."),
                "400": problem("Something sent is not valid."),
                "429": problem("Too many requests. Wait for Retry-After."),
            },
        });
        if in_path.is_some() {
            operation["responses"]["404"] = problem("Not found in this shop.");
        }
        if let Some(body) = endpoint.body {
            operation["requestBody"] = json!({ "required": true, "content": {
                "application/json": { "schema": body(&mut generator) } } });
        }
        let path = paths.entry(endpoint.path).or_insert_with(|| json!({}));
        path[endpoint.method] = operation;
    }
    let mut schemas = Value::Object(generator.take_definitions(true));
    schemas["Error"] = json!({ "type": "object", "required": ["error"], "properties": {
        "error": { "type": "object", "required": ["code", "message"], "properties": {
            "code": { "type": "string", "description": "Stays the same; branch on it." },
            "message": { "type": "string" },
            "details": {} } } } });
    json!({
        "openapi": "3.1.0",
        "info": {
            "title": "Kawave",
            "version": "1",
            "description": "A shop's own records for the apps its owner connects. Amounts and \
                quantities are decimal strings, dates are the shop's own days, times are UTC.",
        },
        "servers": [{ "url": format!("{origin}{BASE}") }],
        "security": [{ "key": [] }],
        "components": {
            "securitySchemes": { "key": { "type": "http", "scheme": "bearer",
                "description": "An API key from Settings, Integrations." } },
            "schemas": schemas,
        },
        "paths": paths,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cursor_reads_back_and_a_made_up_one_does_not() {
        for offset in [0, 50, LAST_OFFSET] {
            assert_eq!(decode_cursor(&encode_cursor(offset)), Some(offset));
        }
        for cursor in [
            "50",
            "b",
            "%",
            &encode_cursor(-1),
            &encode_cursor(LAST_OFFSET + 1),
        ] {
            assert_eq!(decode_cursor(cursor), None, "{cursor}");
        }
    }

    #[test]
    fn a_list_refuses_what_it_does_not_know() {
        let ask = |text: &str| {
            let uri = format!("http://x/?{text}").parse().unwrap();
            listing("/items", Query::<ListQuery>::try_from_uri(&uri), false)
        };
        let list = ask("limit=2&search=%20tea%20").unwrap();
        assert_eq!((list.span.limit, list.span.offset), (2, 0));
        assert_eq!(list.span.search.as_deref(), Some("tea"));
        assert_eq!(ask("").unwrap().span.limit, DEFAULT_PAGE);
        for wrong in [
            "limit=0",
            "limit=101",
            "limit=x",
            "cursor=x",
            "sort=name",
            "date_from=2026-01-01",
        ] {
            assert_eq!(ask(wrong).err().unwrap().status, 400, "{wrong}");
        }
    }

    #[test]
    fn the_description_names_every_route_and_resolves() {
        let described = describe("https://shop.example");
        let text = described.to_string();
        let mut ids = std::collections::HashSet::new();
        for endpoint in endpoints() {
            let operation = &described["paths"][endpoint.path][endpoint.method];
            assert_eq!(operation["operationId"], endpoint.id);
            assert!(ids.insert(endpoint.id), "{} twice", endpoint.id);
            // Changing something always needs access chosen for it.
            assert!(endpoint.method == "get" || endpoint.needs.is_some());
        }
        for part in text.split("\"$ref\":\"").skip(1) {
            let name = part.split('"').next().unwrap();
            let name = name.strip_prefix("#/components/schemas/").expect(name);
            assert!(
                described["components"]["schemas"].get(name).is_some(),
                "{name} is not described"
            );
        }
        // Kept inside the shop; see the module note in `records`.
        for hidden in ["profit", "credit_limit", "notes", "posted_by", "cashier"] {
            assert!(!text.contains(hidden), "{hidden}");
        }
    }
}
