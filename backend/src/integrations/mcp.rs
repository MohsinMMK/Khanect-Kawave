//! The address an assistant connects to (Model Context Protocol). The
//! protocol is the official library's; this file says which tools there are.
//! They only read, through the same reads as the public API.
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, LazyLock};

use axum::Router;
use axum::extract::{Request, State};
use axum::http::request::Parts;
use axum::http::{StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use rmcp::model::{
    CacheScope, CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, ErrorData,
    Implementation, JsonObject, ListToolsResult, PaginatedRequestParams, ServerCapabilities,
    ServerConfig, Tool, ToolAnnotations,
};
use rmcp::service::RequestContext;
use rmcp::transport::streamable_http_server::session::local::LocalSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{RoleServer, ServerHandler};
use schemars::generate::SchemaSettings;
use schemars::{JsonSchema, SchemaGenerator};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Scope;
use super::api::{self, ListQuery, Me, SalesTotals};
use super::caller::{ApiCaller, KnownApp, lacks, network_address, recognise};
use super::records::{
    self, Customer, Document, Item, LowItem, Page, Payment, Quote, Span, Supplier,
};
use crate::AppState;
use crate::error::AppError;

pub(crate) const PATH: &str = "/api/mcp";
/// A question to a tool is short.
const MAX_BODY_BYTES: usize = 64 * 1024;
/// How long a client may keep the list of tools before asking again.
const TOOLS_FRESH_MS: u64 = 5 * 60 * 1000;

/// An assistant reads the start of this first, and some read no further.
const INSTRUCTIONS: &str = "Kawave runs a shop: its sales, stock, customers, payments and bills. \
These tools only read; nothing here can change a record. Call get_shop first for the shop's name, \
currency and time zone. Every amount is a decimal string in that currency and every date is a day \
in that time zone. For totals use get_sales_summary; do not add up pages of list_sales. Lists are \
newest first and give next_cursor while there is more.";

pub(crate) fn routes(state: &AppState) -> Router<AppState> {
    // No session is kept, so a restart or a second call never finds one
    // missing. The Host is not checked: that guards servers which trust
    // whoever reaches them, and here every call carries a key. A page of
    // another site is still refused by its Origin.
    let config = StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .with_max_request_body_bytes(MAX_BODY_BYTES)
        .disable_allowed_hosts()
        .with_allowed_origins(own_origin(state.integrations.origin()))
        .enforce_origin_validation();
    let held = state.clone();
    let service = StreamableHttpService::new(
        move || {
            Ok(Assistant {
                state: held.clone(),
            })
        },
        Arc::new(LocalSessionManager::default()),
        config,
    );
    Router::new()
        .route_service(PATH, service)
        .layer(middleware::from_fn_with_state(state.clone(), let_in))
        .layer(middleware::from_fn(api::private_headers))
}

/// Our own origin with its port written out, as the library wants it.
fn own_origin(origin: &str) -> Option<String> {
    let url = url::Url::parse(origin).ok()?;
    Some(format!(
        "{}://{}:{}",
        url.scheme(),
        url.host_str()?,
        url.port_or_known_default()?
    ))
}

/// Every message needs a key that works, before the protocol reads it.
async fn let_in(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let (mut parts, body) = request.into_parts();
    let from = network_address(&mut parts, &state).await;
    match recognise(&state, &parts.headers, &from).await {
        Ok(app) => {
            parts.extensions.insert(app);
            next.run(Request::from_parts(parts, body)).await
        }
        Err(refused) => {
            let mut response = refused.into_response();
            if response.status() == StatusCode::UNAUTHORIZED
                && state.integrations.discovery()
                && let Ok(told) = super::oauth::challenge(state.integrations.origin()).parse()
            {
                response
                    .headers_mut()
                    .insert(header::WWW_AUTHENTICATE, told);
            }
            response
        }
    }
}

// ---- what the tools take and give ----

#[derive(Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Nothing {}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct ById {
    /// The record's `id`, from a list or another record.
    id: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Days {
    /// First shop day, like 2026-12-01. 30 days before the last day when left out.
    date_from: Option<String>,
    /// Last shop day, like 2026-12-28. Today when left out.
    date_to: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Search {
    /// Part of a name, phone number, email, item code or barcode.
    search: Option<String>,
    /// How many, 1 to 100. 50 when left out.
    limit: Option<i64>,
    /// The `next_cursor` of the page before this one.
    cursor: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct DatedSearch {
    /// Part of a document number or a name.
    search: Option<String>,
    /// From this shop day, like 2026-12-01, included.
    date_from: Option<String>,
    /// To this shop day, like 2026-12-28, included.
    date_to: Option<String>,
    /// How many, 1 to 100. 50 when left out.
    limit: Option<i64>,
    /// The `next_cursor` of the page before this one.
    cursor: Option<String>,
}

impl Search {
    fn span(self) -> Result<Span, AppError> {
        let query = ListQuery {
            limit: self.limit.map(|limit| limit.to_string()),
            cursor: self.cursor,
            search: self.search,
            ..ListQuery::default()
        };
        api::span_of(query, false)
    }
}

impl DatedSearch {
    fn span(self) -> Result<Span, AppError> {
        let query = ListQuery {
            limit: self.limit.map(|limit| limit.to_string()),
            cursor: self.cursor,
            search: self.search,
            date_from: self.date_from,
            date_to: self.date_to,
        };
        api::span_of(query, true)
    }
}

#[derive(Serialize, JsonSchema)]
struct Rows<T> {
    data: Vec<T>,
    /// Send it as `cursor` for the next page. Null on the last page.
    next_cursor: Option<String>,
}

impl<T> Rows<T> {
    fn of(span: &Span, page: Page<T>) -> Self {
        Self {
            next_cursor: api::next_cursor(span, &page),
            data: page.rows,
        }
    }
}

// ---- the tools ----

type Answer = Pin<Box<dyn Future<Output = Result<Value, AppError>> + Send>>;

struct ReadTool {
    needs: Option<Scope>,
    shown: Tool,
    run: Box<dyn Fn(ApiCaller, JsonObject) -> Answer + Send + Sync>,
}

/// The shape of a type with nothing referred to elsewhere, and without naming
/// a schema version: the checker in some clients refuses one it does not hold.
fn shape<T: JsonSchema>(settings: SchemaSettings) -> Arc<JsonObject> {
    let settings = settings.with(|settings| {
        settings.inline_subschemas = true;
        settings.meta_schema = None;
    });
    let schema = SchemaGenerator::new(settings).into_root_schema_for::<T>();
    let mut shape = schema.as_object().cloned().unwrap_or_default();
    // The type's own name says nothing, and some clients need the list of
    // fields even when it is empty.
    shape.remove("title");
    shape
        .entry("properties")
        .or_insert_with(|| JsonObject::new().into());
    Arc::new(shape)
}

fn tool<A, T, F, W>(
    name: &'static str,
    title: &'static str,
    needs: Option<Scope>,
    about: &'static str,
    run: F,
) -> ReadTool
where
    A: DeserializeOwned + JsonSchema + Send + 'static,
    T: Serialize + JsonSchema + 'static,
    F: Fn(ApiCaller, A) -> W + Copy + Send + Sync + 'static,
    W: Future<Output = Result<T, AppError>> + Send + 'static,
{
    let shown = Tool::new(
        name,
        about,
        shape::<A>(SchemaSettings::draft2020_12().for_deserialize()),
    )
    .with_title(title)
    .with_raw_output_schema(shape::<T>(SchemaSettings::draft2020_12().for_serialize()))
    .with_annotations(ToolAnnotations::from_raw(
        Some(title.to_string()),
        Some(true),
        Some(false),
        Some(true),
        Some(false),
    ));
    ReadTool {
        needs,
        shown,
        run: Box::new(move |caller, sent| {
            Box::pin(async move {
                let asked = serde_json::from_value(Value::Object(sent)).map_err(|error| {
                    AppError::validation(format!("The arguments could not be read: {error}"))
                })?;
                let answer = run(caller, asked).await?;
                serde_json::to_value(answer).map_err(|_| AppError::internal())
            })
        }),
    }
}

static TOOLS: LazyLock<Vec<ReadTool>> = LazyLock::new(|| {
    use Scope::{CustomersRead, PaymentsRead, PurchasesRead, SalesRead, StockRead};
    vec![
        tool(
            "get_shop",
            "Shop details",
            None,
            "The shop's name, currency and time zone, and what this connection may read.",
            async |caller: ApiCaller, _: Nothing| -> Result<Me, AppError> {
                api::shop_facts(&caller).await
            },
        ),
        tool(
            "get_sales_summary",
            "Sales totals",
            Some(SalesRead),
            "Sales totals for each day and for the whole run, up to 92 days, with what is still unpaid and overdue. The last 30 days when no dates are given.",
            async |caller: ApiCaller, asked: Days| -> Result<SalesTotals, AppError> {
                let from = api::day("date_from", asked.date_from.as_deref())?;
                let to = api::day("date_to", asked.date_to.as_deref())?;
                api::totals(caller.pool(), from, to).await
            },
        ),
        tool(
            "list_sales",
            "Find sales",
            Some(SalesRead),
            "Sales, newest first, with customer, total and what is still owed, without their lines.",
            async |caller: ApiCaller, asked: DatedSearch| -> Result<Rows<Document>, AppError> {
                let span = asked.span()?;
                let page = records::documents(caller.pool(), "sale", &span).await?;
                Ok(Rows::of(&span, page))
            },
        ),
        tool(
            "get_sale",
            "One sale",
            Some(SalesRead),
            "One sale or sale return with its lines and payments.",
            async |caller: ApiCaller, asked: ById| -> Result<Document, AppError> {
                records::document(caller.pool(), &asked.id, &["sale", "return"]).await
            },
        ),
        tool(
            "get_quote",
            "One quote",
            Some(SalesRead),
            "A quote's newest version, as the customer was shown it.",
            async |caller: ApiCaller, asked: ById| -> Result<Quote, AppError> {
                records::quote(caller.pool(), &asked.id, None).await
            },
        ),
        tool(
            "list_items",
            "Find items",
            Some(StockRead),
            "Items on sale by item code, with prices and units in stock. Search by part of a name, or a whole item code or barcode.",
            async |caller: ApiCaller, asked: Search| -> Result<Rows<Item>, AppError> {
                let span = asked.span()?;
                let page = records::items(caller.pool(), &span, None).await?;
                Ok(Rows::of(&span, page))
            },
        ),
        tool(
            "list_low_stock",
            "Items to order",
            Some(StockRead),
            "Items at or under the level the shop set for ordering more.",
            async |caller: ApiCaller, _: Nothing| -> Result<Rows<LowItem>, AppError> {
                Ok(Rows {
                    data: records::low_stock(caller.pool()).await?,
                    next_cursor: None,
                })
            },
        ),
        tool(
            "list_customers",
            "Find customers",
            Some(CustomersRead),
            "Customers, newest first, with what they owe. Search by part of a name, phone number or email.",
            async |caller: ApiCaller, asked: Search| -> Result<Rows<Customer>, AppError> {
                let span = asked.span()?;
                let page = records::customers(caller.pool(), &span).await?;
                Ok(Rows::of(&span, page))
            },
        ),
        tool(
            "get_customer",
            "One customer",
            Some(CustomersRead),
            "One customer with contact details and what they owe.",
            async |caller: ApiCaller, asked: ById| -> Result<Customer, AppError> {
                records::customer(caller.pool(), &asked.id).await
            },
        ),
        tool(
            "list_payments",
            "Find payments",
            Some(PaymentsRead),
            "Money received and paid, newest first.",
            async |caller: ApiCaller, asked: DatedSearch| -> Result<Rows<Payment>, AppError> {
                let span = asked.span()?;
                let page = records::payments(caller.pool(), &span, None).await?;
                Ok(Rows::of(&span, page))
            },
        ),
        tool(
            "list_purchases",
            "Find bills",
            Some(PurchasesRead),
            "Bills from suppliers, newest first, without their lines.",
            async |caller: ApiCaller, asked: DatedSearch| -> Result<Rows<Document>, AppError> {
                let span = asked.span()?;
                let page = records::documents(caller.pool(), "purchases", &span).await?;
                Ok(Rows::of(&span, page))
            },
        ),
        tool(
            "get_purchase",
            "One bill",
            Some(PurchasesRead),
            "One bill with its lines and costs.",
            async |caller: ApiCaller, asked: ById| -> Result<Document, AppError> {
                records::document(caller.pool(), &asked.id, &["purchase"]).await
            },
        ),
        tool(
            "list_suppliers",
            "Find suppliers",
            Some(PurchasesRead),
            "Suppliers, newest first. Search by part of a name, phone number or email.",
            async |caller: ApiCaller, asked: Search| -> Result<Rows<Supplier>, AppError> {
                let span = asked.span()?;
                let page = records::suppliers(caller.pool(), &span).await?;
                Ok(Rows::of(&span, page))
            },
        ),
    ]
});

struct Assistant {
    state: AppState,
}

/// The app that [`let_in`] recognised for this message.
fn app_of(context: &RequestContext<RoleServer>) -> Result<Arc<KnownApp>, ErrorData> {
    context
        .extensions
        .get::<Parts>()
        .and_then(|parts| parts.extensions.get::<Arc<KnownApp>>())
        .cloned()
        .ok_or_else(|| {
            tracing::error!("an assistant's message carries no recognised app");
            ErrorData::internal_error("This could not be done. Try again.", None)
        })
}

impl ServerHandler for Assistant {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(
                Implementation::new("kawave", env!("CARGO_PKG_VERSION")).with_title("Kawave"),
            )
            .with_instructions(INSTRUCTIONS)
    }

    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let app = app_of(&context)?;
        let mut list = ListToolsResult::with_all_items(
            TOOLS
                .iter()
                .filter(|tool| tool.needs.is_none_or(|needed| app.may(needed)))
                .map(|tool| tool.shown.clone())
                .collect(),
        );
        list.ttl_ms = Some(TOOLS_FRESH_MS);
        // Another key may see other tools.
        list.cache_scope = Some(CacheScope::Private);
        Ok(list)
    }

    async fn call_tool(
        &self,
        asked: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let app = app_of(&context)?;
        let tool = TOOLS
            .iter()
            .find(|tool| tool.shown.name == asked.name)
            .ok_or_else(|| ErrorData::invalid_params("There is no such tool.", None))?;
        // The library answers in a task of its own, which does not have the
        // request's book: money would be written in the wrong currency.
        let answer = crate::money::own_book(async {
            if let Some(needed) = tool.needs
                && !app.may(needed)
            {
                return Err(lacks(needed));
            }
            let caller = ApiCaller::enter(&self.state, app, false).await?;
            (tool.run)(caller, asked.arguments.unwrap_or_default()).await
        })
        .await;
        Ok(match answer {
            Ok(value) => CallToolResult::structured(value),
            // Told to the assistant as an answer, so it can correct itself.
            Err(error) => CallToolResult::error(vec![ContentBlock::text(error.message)]),
        }
        .into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_tool_says_it_only_reads_and_has_plain_shapes() {
        let mut names: Vec<_> = TOOLS.iter().map(|tool| &tool.shown.name).collect();
        names.sort();
        names.dedup();
        assert_eq!(names.len(), TOOLS.len());
        for tool in TOOLS.iter() {
            let shown = serde_json::to_value(&tool.shown).unwrap();
            assert_eq!(
                shown["annotations"],
                serde_json::json!({
                    "title": shown["title"], "readOnlyHint": true, "destructiveHint": false,
                    "idempotentHint": true, "openWorldHint": false
                })
            );
            for side in ["inputSchema", "outputSchema"] {
                assert_eq!(shown[side]["type"], "object", "{} {side}", tool.shown.name);
                assert!(shown[side]["properties"].is_object(), "{}", shown[side]);
                let text = shown[side].to_string();
                assert!(
                    !text.contains("$ref") && !text.contains("$schema"),
                    "{text}"
                );
            }
        }
    }

    #[test]
    fn what_matters_is_said_in_the_first_part() {
        assert!(
            INSTRUCTIONS.chars().count() <= 512,
            "{}",
            INSTRUCTIONS.len()
        );
    }

    #[test]
    fn our_own_origin_names_its_port() {
        assert_eq!(
            own_origin("https://shop.example").as_deref(),
            Some("https://shop.example:443")
        );
        assert_eq!(
            own_origin("http://127.0.0.1:15200").as_deref(),
            Some("http://127.0.0.1:15200")
        );
        assert_eq!(own_origin(""), None);
    }
}
