//! Lane A tenant foundation: control-plane contracts, schema-pinned pools,
//! provisioning, and the managed session directory.
//!
//! Application tenancy, not a PostgreSQL privilege boundary: every pool uses
//! the same runtime database role. Isolation comes from (1) tenant pools
//! pinned at CONNECT time to exactly one schema via the `search_path`
//! startup parameter (never `SET search_path` on a shared pool, never
//! public/control in a tenant search_path), (2) server-resolved membership
//! looked up from the qualified `kawave_control.*` tables, and (3) fail-
//! closed handling: unknown context never falls back to the legacy business.
//!
//! Connection budget: `WORST_CASE_CONNECTIONS` adds up the control pool, the
//! legacy pool, every cached shop pool, one dedicated provision connection
//! and the minute sweep's one-off connection to a shop that is not cached
//! (never in the cache). The build fails if it passes
//! `TOTAL_CONNECTION_BUDGET`. Provisioning admits a single provisioner at a
//! time (`PROVISION_CONCURRENCY` = 1) with a bounded gate wait. Startup
//! migrations, the operator commands and backups connect for a short time
//! outside the budget, so it stays well under PostgreSQL's `max_connections`.
//!
//! Lease pinning: every checkout of a cached tenant pool is counted. The
//! cache stores pool/business metadata ONLY (never per-user role/actor);
//! per-request membership travels in `TenantContext.session`. Eviction
//! closes only unleased idle entries, and the close is awaited after the
//! entry leaves the map but before the freed slot is handed out, so no live
//! clone is ever closed underfoot (`PgPool::close` stops ALL clones).

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{Connection as _, Postgres, Transaction};

use crate::error::AppError;

/// Most connections the API may open at once. PostgreSQL's default
/// `max_connections` is 100; the rest is for startup migrations, operator
/// commands, backups and reserved administrator connections.
pub const TOTAL_CONNECTION_BUDGET: u32 = 40;
/// Every pool full at the same moment. Must fit the budget, or the build fails.
pub const WORST_CASE_CONNECTIONS: u32 = CONTROL_POOL_MAX
    + LEGACY_POOL_MAX
    + TENANT_POOL_MAX * TENANT_CACHE_MAX as u32
    + PROVISION_CONNECTIONS
    + SWEEP_CONNECTIONS;
const _: () = assert!(WORST_CASE_CONNECTIONS <= TOTAL_CONNECTION_BUDGET);
/// Control-plane pool (qualified `kawave_control.*` queries), pinned at
/// connect time to the control schema.
pub const CONTROL_POOL_MAX: u32 = 3;
/// Legacy public-schema business pool (pre-tenancy users/history).
pub const LEGACY_POOL_MAX: u32 = 5;
/// Per-tenant schema-pinned pool ceiling.
pub const TENANT_POOL_MAX: u32 = 3;
/// Maximum live tenant pools in the process cache: how many shops can be busy
/// at the same moment before one is refused.
pub const TENANT_CACHE_MAX: usize = 10;
/// Dedicated provision connections: exactly one per provisioning worker,
/// explicitly counted in the budget (never a detached pool).
pub const PROVISION_CONNECTIONS: u32 = 1;
/// Single durable provisioner at a time.
pub const PROVISION_CONCURRENCY: usize = 1;
/// Bounded wait for the provision gate; expiry fails closed (503).
pub const PROVISION_GATE_TIMEOUT: Duration = Duration::from_secs(30);
/// Finite acquire timeout; saturation fails closed (503), never queues forever.
pub const POOL_ACQUIRE_TIMEOUT: Duration = Duration::from_secs(2);
/// Idle tenant pools older than this are evicted (closed before slot reuse).
/// Under cache pressure the oldest unleased entry is evicted immediately
/// without waiting for this age; fully leased caches fail closed (503).
pub const TENANT_IDLE_EVICT_AFTER: Duration = Duration::from_secs(600);

/// Legacy business marker: the pre-tenancy public-schema shop.
pub const LEGACY_BUSINESS_ID: &str = "legacy-public";
pub const LEGACY_SCHEMA: &str = "public";

/// Canonical membership roles. `Admin` maps to the existing domain `owner`
/// alias in business permission checks; the other two map 1:1.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CanonicalRole {
    Admin,
    Accountant,
    Cashier,
}

impl CanonicalRole {
    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "admin" => Ok(Self::Admin),
            "accountant" => Ok(Self::Accountant),
            "cashier" => Ok(Self::Cashier),
            _ => Err(AppError::internal()),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Admin => "admin",
            Self::Accountant => "accountant",
            Self::Cashier => "cashier",
        }
    }

    /// Domain alias used by existing `Role` permission checks.
    pub fn domain_alias(self) -> &'static str {
        match self {
            Self::Admin => "owner",
            Self::Accountant => "accountant",
            Self::Cashier => "cashier",
        }
    }
}

/// Authoritative per-session metadata from the control-plane directory.
/// Lane C/D consume these fields to synchronize projection, directory and
/// membership under one transaction.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagedSessionMeta {
    /// Actual `kawave_control.sessions.session_id` (never fabricated).
    pub session_id: String,
    pub identity_id: String,
    pub business_id: String,
    pub actor_user_id: String,
    pub canonical_role: CanonicalRole,
    pub credential_version: i32,
    pub membership_version: i32,
}

/// Authenticated tenant context: exactly one business, one schema, one
/// lease-pinned pool. The pool is pinned at connect time and never carries
/// another schema. Cloning extends the lease; dropping the last clone
/// releases it. Per-request membership travels in `session`, never in the
/// shared pool cache.
#[derive(Clone)]
pub struct TenantContext {
    pub business_id: String,
    pub schema: String,
    pub pool: PgPool,
    lease: TenantLease,
    pub session: Option<ManagedSessionMeta>,
    /// Control-plane pool for a managed session (set with the session), so
    /// person-wide state such as step-up wrong tries is counted once per
    /// person in `kawave_control`, never once per shop (BE-22).
    pub control: Option<PgPool>,
}

impl std::fmt::Debug for TenantContext {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TenantContext")
            .field("business_id", &self.business_id)
            .field("schema", &self.schema)
            .field("lease", &self.lease.business_id)
            .field("session", &self.session)
            .finish()
    }
}

impl TenantContext {
    /// Bind a lease-pinned pool to one business. The lease lives as long as    /// the context (and its clones); dropping the last clone releases it.
    pub fn from_lease(lease: TenantLease) -> Self {
        Self {
            business_id: lease.business_id.clone(),
            schema: lease.schema.clone(),
            pool: lease.pool.clone(),
            lease,
            session: None,
            control: None,
        }
    }

    /// Attach directory metadata resolved for this request and the control
    /// pool that resolved it. The pool/lease binding is unchanged; only the
    /// per-request session and control slots are set.
    pub fn with_session(mut self, meta: ManagedSessionMeta, control: PgPool) -> Self {
        self.session = Some(meta);
        self.control = Some(control);
        self
    }

    /// The lease pinning this context's pool. Tests use it to prove
    /// directory/pool binding (a token for business A never validates
    /// against business B's lease, even for the same identity and roles).
    pub fn lease(&self) -> &TenantLease {
        &self.lease
    }
}

/// A public-resource lookup pins the registered business pool but does not
/// authorize a document. Caller must validate its scoped resource capability.
/// Legacy public is explicitly registered and connect-time pinned too.
#[derive(Clone)]
pub struct RegisteredBusinessLease {
    business_id: String,
    pool: PgPool,
    managed: Option<TenantLease>,
    book: crate::money::Book,
}
impl RegisteredBusinessLease {
    pub fn business_id(&self) -> &str {
        &self.business_id
    }
    /// The business's currency and minor units.
    pub fn book(&self) -> crate::money::Book {
        self.book
    }
    pub fn pool(&self) -> &PgPool {
        &self.pool
    }
    pub fn schema(&self) -> &str {
        self.managed
            .as_ref()
            .map_or(LEGACY_SCHEMA, TenantLease::schema)
    }
}

/// Resolve only registered ready businesses. No caller schema/search path.
/// This is a lease lookup, not recipient authorization or resource disclosure.
pub async fn resolve_registered_business(
    state: &crate::AppState,
    business_id: &str,
) -> Result<RegisteredBusinessLease, AppError> {
    let control = crate::db::require_pool(&state.control)?;
    if business_id == LEGACY_BUSINESS_ID {
        let registered: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM kawave_control.legacy_business WHERE business_id=$1 AND schema_name='public')")
            .bind(LEGACY_BUSINESS_ID).fetch_one(control).await?;
        if !registered {
            return Err(AppError::not_found("Not found."));
        }
        let pool = crate::db::require_pool(&state.database)?.clone();
        return RegisteredBusinessLease::pinned(business_id, pool, None).await;
    }
    let id = uuid::Uuid::parse_str(business_id).map_err(|_| AppError::not_found("Not found."))?;
    if id.to_string() != business_id {
        return Err(AppError::not_found("Not found."));
    }
    let base = state
        .connect_options
        .clone()
        .ok_or_else(AppError::unavailable)?;
    let lease = state
        .tenants
        .acquire(control, &base, business_id)
        .await
        .map_err(|error| {
            if error.is_auth_failure() {
                AppError::not_found("Not found.")
            } else {
                error
            }
        })?;
    let pool = lease.pool().clone();
    RegisteredBusinessLease::pinned(business_id, pool, Some(lease)).await
}

impl RegisteredBusinessLease {
    /// Reads the business's book and, inside a request, makes it the
    /// request's book (public links have no session to carry it).
    async fn pinned(
        business_id: &str,
        pool: PgPool,
        managed: Option<TenantLease>,
    ) -> Result<Self, AppError> {
        let book = crate::money::load_book(&pool).await?;
        crate::money::set_book(book);
        Ok(Self {
            business_id: business_id.into(),
            pool,
            managed,
            book,
        })
    }
}

/// Which business a request is bound to. Legacy sessions stay on the public
/// schema pool with the legacy policy; managed sessions resolve via the
/// control-plane directory. Missing context fails closed.
#[derive(Debug, Clone)]
pub enum TenantSelection {
    Legacy,
    Managed(Box<TenantContext>),
}

/// Schema names come ONLY from internally generated UUIDs: `biz_<32 hex>`.
/// Client input never selects a schema.
pub fn schema_for_business_id(business_id: &str) -> Result<String, AppError> {
    let parsed: uuid::Uuid = business_id
        .parse()
        .map_err(|_| AppError::unauthenticated())?;
    Ok(format!("biz_{}", parsed.simple()))
}

/// Validate a schema name read back from the control plane. Rejects anything
/// that is not a generated tenant schema (including `public`).
pub fn validate_tenant_schema(schema: &str) -> Result<(), AppError> {
    if schema.len() != 36 || !schema.starts_with("biz_") {
        return Err(AppError::internal());
    }
    if !schema[4..].bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::internal());
    }
    Ok(())
}

/// Build a schema-pinned pool. Tenant search_paths are set only in
/// `tenant_connect_options`, via the connect-time startup parameter. No
/// `SET search_path` commands, no public/control fallback in the path.
pub fn connect_tenant_pool(base: &PgConnectOptions, schema: &str) -> Result<PgPool, AppError> {
    let options = tenant_connect_options(base, schema)?;
    Ok(PgPoolOptions::new()
        .max_connections(TENANT_POOL_MAX)
        .min_connections(0)
        .acquire_timeout(POOL_ACQUIRE_TIMEOUT)
        .idle_timeout(Some(Duration::from_secs(300)))
        .connect_lazy_with(options))
}

/// Connect options shared by the cached shop pool and the sweep's one-off
/// connection: the schema pinned through the `search_path` startup
/// parameter plus the request statement and idle-transaction limits.
fn tenant_connect_options(
    base: &PgConnectOptions,
    schema: &str,
) -> Result<PgConnectOptions, AppError> {
    validate_tenant_schema(schema)?;
    Ok(base
        .clone()
        .options([("search_path", schema)])
        .options(crate::config::request_pool_session_limits()))
}

/// Connections background work (the minute sweep, events for connected apps)
/// may open outside the shop cache: one one-off connection at a time, for a
/// shop whose pool is not cached. `TenantRegistry::sweep_gate` holds it.
pub const SWEEP_CONNECTIONS: u32 = 1;

/// Where the minute sweep runs one shop's work. A shop already in the cache
/// is swept through a lease on its cached pool; a cold shop gets a one-off
/// single-connection pool that never enters the cache, so the sweep never
/// builds, evicts or refreshes a cached entry. Call `finish` when done: it
/// closes a one-off pool and releases a lease.
#[derive(Debug)]
pub enum SweepPool {
    Cached(TenantLease),
    OneOff(PgPool, tokio::sync::OwnedSemaphorePermit),
}

impl SweepPool {
    /// Lease the shop's cached pool, or build a one-off pool (lazy: the
    /// connection opens on first use, inside the per-shop sweep work).
    pub async fn open(
        registry: &Arc<TenantRegistry>,
        base: &PgConnectOptions,
        business_id: &str,
        schema: &str,
    ) -> Result<Self, AppError> {
        validate_tenant_schema(schema)?;
        if let Some(lease) = registry.lease_if_cached(business_id).await {
            return Ok(Self::Cached(lease));
        }
        // Another background job may hold the one connection; wait for it.
        let turn = registry
            .sweep_gate
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| AppError::internal())?;
        Ok(Self::OneOff(connect_sweep_pool(base, schema)?, turn))
    }

    pub fn pool(&self) -> &PgPool {
        match self {
            Self::Cached(lease) => lease.pool(),
            Self::OneOff(pool, _) => pool,
        }
    }

    #[cfg(test)]
    pub fn is_cached(&self) -> bool {
        matches!(self, Self::Cached(_))
    }

    /// Close a one-off pool (its connection ends now, not at idle timeout)
    /// or drop the lease on a cached pool (the cached pool stays open).
    pub async fn finish(self) {
        match self {
            Self::Cached(lease) => drop(lease),
            Self::OneOff(pool, turn) => {
                pool.close().await;
                drop(turn);
            }
        }
    }
}

/// One-off pool for sweeping a cold shop: at most `SWEEP_CONNECTIONS`
/// connection, with exactly the cached pool's connect options.
fn connect_sweep_pool(base: &PgConnectOptions, schema: &str) -> Result<PgPool, AppError> {
    let options = tenant_connect_options(base, schema)?;
    Ok(PgPoolOptions::new()
        .max_connections(SWEEP_CONNECTIONS)
        .min_connections(0)
        .acquire_timeout(POOL_ACQUIRE_TIMEOUT)
        .connect_lazy_with(options))
}

/// Bounded wait for one pool close during eviction. Closes only touch
/// unleased pools (no live checkouts by the lease invariant), so this is a
/// backstop, not a normal path.
pub const POOL_CLOSE_TIMEOUT: Duration = Duration::from_secs(5);

/// Build the control-plane pool from the same database URL, pinned at
/// connect time to `kawave_control`. Immutable: no caller can retarget it.
pub fn connect_control_pool(url: &str) -> Result<PgPool, crate::db::DbUrlError> {
    let options: PgConnectOptions = url.parse().map_err(|_| crate::db::DbUrlError)?;
    let pinned = options
        .options([("search_path", crate::db::CONTROL_SCHEMA)])
        .options(crate::config::request_pool_session_limits());
    Ok(PgPoolOptions::new()
        .max_connections(CONTROL_POOL_MAX)
        .min_connections(0)
        .acquire_timeout(POOL_ACQUIRE_TIMEOUT)
        .connect_lazy_with(pinned))
}

/// Dedicated provision connection options, pinned to one tenant schema.
/// Provisioning opens exactly ONE such connection (counted as
/// `PROVISION_CONNECTIONS` in the budget) and holds a session-level
/// PostgreSQL advisory lock on it through DDL/migrate/seed. Dropping the
/// connection (including on cancellation) closes the TCP session, which
/// releases the server-side lock at once — pooled state is never poisoned.
pub fn provision_connect_options(
    base: &PgConnectOptions,
    schema: &str,
) -> Result<PgConnectOptions, AppError> {
    validate_tenant_schema(schema)?;
    // Tag ONLY the provision path: queued/admitted provision connections
    // are measurable in pg_stat_activity without touching control, legacy
    // or tenant pools.
    Ok(base
        .clone()
        .application_name("kawave-provision")
        .options([("search_path", schema)]))
}

/// Open the single dedicated provision connection. Counted explicitly in
/// the budget; closed by the caller (drop closes the TCP session and
/// releases the server-side advisory lock, including on cancellation).
pub async fn provision_connect(
    base: &PgConnectOptions,
    schema: &str,
) -> Result<sqlx::PgConnection, AppError> {
    use sqlx::ConnectOptions;
    provision_connect_options(base, schema)?
        .connect()
        .await
        .map_err(|_| AppError::unavailable())
}

/// Acquire the physical per-business provision lock on an explicitly held
/// connection, bounded in time. A second registry/process whose worker is
/// still doing schema work holds this lock, so the caller waits here and
/// returns saturated instead of entering overlapping work — even if the
/// durable metadata lease expired. Cancellation-safe: the session lock dies
/// with the TCP connection.
pub async fn acquire_provision_lock(
    conn: &mut sqlx::PgConnection,
    business_id: &str,
    timeout: Duration,
) -> Result<(), AppError> {
    let key = format!("provision:{business_id}");
    let deadline = Instant::now() + timeout;
    loop {
        let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock(hashtext($1))")
            .bind(&key)
            .fetch_one(&mut *conn)
            .await?;
        if locked {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(AppError::saturated());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// Release the physical provision lock. Best effort after completion; the
/// connection close below releases it regardless.
pub async fn release_provision_lock(
    conn: &mut sqlx::PgConnection,
    business_id: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_unlock(hashtext($1))")
        .bind(format!("provision:{business_id}"))
        .execute(&mut *conn)
        .await?;
    Ok(())
}

struct CachedPool {
    pool: PgPool,
    schema: String,
    business_id: String,
    last_used: Instant,
}

impl std::fmt::Debug for CachedPool {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CachedPool")
            .field("business_id", &self.business_id)
            .field("schema", &self.schema)
            .finish()
    }
}

/// Explicit lease on one cached tenant pool. The held `PgPool` clone keeps
/// connections usable, and the registry counter keeps the entry unevictable
/// until every clone is dropped. Clone to share, drop to release.
#[derive(Debug)]
pub struct TenantLease {
    pool: PgPool,
    business_id: String,
    schema: String,
    registry: Arc<TenantRegistry>,
}

impl Clone for TenantLease {
    fn clone(&self) -> Self {
        self.registry.lease_retain(&self.business_id);
        Self {
            pool: self.pool.clone(),
            business_id: self.business_id.clone(),
            schema: self.schema.clone(),
            registry: self.registry.clone(),
        }
    }
}

impl Drop for TenantLease {
    fn drop(&mut self) {
        self.registry.lease_release(&self.business_id);
    }
}

impl TenantLease {
    pub fn pool(&self) -> &PgPool {
        &self.pool
    }

    pub fn business_id(&self) -> &str {
        &self.business_id
    }

    pub fn schema(&self) -> &str {
        &self.schema
    }
}

/// Bounded tenant-pool cache with singleflight construction and explicit
/// lease pinning. The cache stores pool/business metadata ONLY, never
/// per-user role/actor data.
///
/// Close-before-publication: evicted pools are closed (bounded wait) before
/// a replacement entry is published or the new lease is handed out, so live
/// connection allocation never exceeds the cache bound even transiently.
/// Admission counts live entries plus in-flight closes.
///
/// Cancellation safety: the lease object is fully constructed UNDER the map
/// lock, so there is no window where a counter exists without its owner.
/// If the future is cancelled while awaiting victim closes, the owned
/// `PendingClose` set finishes the closes on a detached task (still counted
/// until each close actually completes) and the slot reservation is freed
/// by its RAII guard — no phantom leases, no leaked capacity.
///
/// Locking: `pools` (async) guards the map; `leases` (blocking) guards
/// counters and is only ever taken while `pools` is held, briefly, with no
/// I/O inside — so `Drop` can release safely and the registry mutex is never
/// held across network waits. Pool construction itself is synchronous (lazy
/// pools open no connections); the only I/O on the acquire path is the
/// control-plane lookup, which runs BEFORE any lock is taken and is bounded
/// by the pool acquire timeout.
#[derive(Debug)]
pub struct TenantRegistry {
    pools: tokio::sync::Mutex<HashMap<String, CachedPool>>,
    leases: std::sync::Mutex<HashMap<String, usize>>,
    /// Pools removed from the map whose close has not finished yet.
    closing: Arc<std::sync::atomic::AtomicUsize>,
    provision_gate: tokio::sync::Semaphore,
    sweep_gate: Arc<tokio::sync::Semaphore>,
}

/// Owned set of evicted pools awaiting close. Every pool removed from the
/// map increments the registry `closing` counter exactly once (at removal,
/// under lock) and decrements it exactly once when its close finishes.
/// `spawn_all` hands each close to a spawned task (which survives
/// cancellation of the awaiting caller); `await_closes` waits with a bounded
/// timeout per close. Timeouts never publish and never release budget
/// early: the counter settles only on actual completion.
struct PendingClose {
    pools: Vec<PgPool>,
    closing: Arc<std::sync::atomic::AtomicUsize>,
}

impl PendingClose {
    fn empty(closing: &Arc<std::sync::atomic::AtomicUsize>) -> Self {
        Self {
            pools: Vec::new(),
            closing: closing.clone(),
        }
    }

    /// Hand every pending close to a spawned task. The tasks outlive
    /// cancellation of the caller; each decrements the counter only when
    /// its own close actually completes.
    fn spawn_all(mut self) -> Vec<tokio::task::JoinHandle<()>> {
        let mut joins = Vec::with_capacity(self.pools.len());
        for pool in self.pools.drain(..) {
            let closing = self.closing.clone();
            joins.push(tokio::spawn(async move {
                pool.close().await;
                closing.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
            }));
        }
        joins
    }
}

/// Await spawned closes with a bounded timeout each. Returns true only if
/// every close finished; on timeout (or caller cancellation) the
/// still-running closes keep their budget counted until they complete, and
/// the caller must not publish.
async fn await_closes(joins: Vec<tokio::task::JoinHandle<()>>) -> bool {
    for join in joins {
        if tokio::time::timeout(POOL_CLOSE_TIMEOUT, join)
            .await
            .is_err()
        {
            return false;
        }
    }
    true
}

impl Drop for PendingClose {
    fn drop(&mut self) {
        // Backstop for paths that never call `run`: finish closes detached
        // so allocation accounting still settles.
        for pool in self.pools.drain(..) {
            let closing = self.closing.clone();
            tokio::spawn(async move {
                pool.close().await;
                closing.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
            });
        }
    }
}

impl TenantRegistry {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            pools: tokio::sync::Mutex::new(HashMap::new()),
            leases: std::sync::Mutex::new(HashMap::new()),
            closing: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
            provision_gate: tokio::sync::Semaphore::new(PROVISION_CONCURRENCY),
            sweep_gate: Arc::new(tokio::sync::Semaphore::new(SWEEP_CONNECTIONS as usize)),
        })
    }

    fn lease_retain(&self, business_id: &str) {
        if let Ok(mut leases) = self.leases.lock() {
            *leases.entry(business_id.to_string()).or_insert(0) += 1;
        }
    }

    fn lease_release(&self, business_id: &str) {
        if let Ok(mut leases) = self.leases.lock()
            && let Some(count) = leases.get_mut(business_id)
        {
            *count = count.saturating_sub(1);
        }
    }

    /// Acquire (or singleflight-build) a lease-pinned pool for a ready
    /// business. Fails closed: unknown business (401), not-ready business
    /// (503), fully leased cache (503, never legacy fallback).
    pub async fn acquire(
        self: &Arc<Self>,
        control: &PgPool,
        base: &PgConnectOptions,
        business_id: &str,
    ) -> Result<TenantLease, AppError> {
        // Control lookup first, lock-free and timeout-bounded by the pool.
        let row: Option<(String, String)> = sqlx::query_as(
            "SELECT schema_name, status FROM kawave_control.businesses WHERE business_id = $1",
        )
        .bind(business_id)
        .fetch_optional(control)
        .await?;
        let Some((schema, status)) = row else {
            return Err(AppError::unauthenticated());
        };
        if status != "ready" {
            return Err(AppError::unavailable());
        }
        self.acquire_ready(base, business_id, &schema).await
    }

    /// Lease for a business whose directory row (schema, `ready` status) the
    /// caller has just read, so the request does not read it twice.
    ///
    /// Strict close-before-publish: an evicted victim's close COMPLETES
    /// before any replacement for the freed capacity is published. The new
    /// entry is inserted only after admission is rechecked under lock
    /// post-close, so a concurrent cached-hit can never observe the intended
    /// replacement while its victim still closes. Timeouts return 503
    /// without publishing and without releasing budget early. Live entries
    /// plus in-flight closes are counted against capacity on every branch,
    /// so repeated evictions cannot accumulate unbounded closing allocation
    /// (at most TENANT_CACHE_MAX outstanding at once).
    pub async fn acquire_ready(
        self: &Arc<Self>,
        base: &PgConnectOptions,
        business_id: &str,
        schema: &str,
    ) -> Result<TenantLease, AppError> {
        use std::sync::atomic::Ordering::SeqCst;
        validate_tenant_schema(schema)?;
        let schema = schema.to_string();
        // Bounded admission rounds: evict, await closes, recheck, publish.
        for _ in 0..3 {
            enum Step {
                /// Existing entry leased; evictions (if any) settle detached.
                Hit,
                /// Victims removed; await their closes, then recheck.
                Drain(PendingClose),
                /// No room and no victim; idle evictions settle detached.
                Saturated(PendingClose),
            }
            let (lease, step) = {
                let mut guard = self.pools.lock().await;
                let mut leases = self.leases.lock().map_err(|_| AppError::internal())?;
                let unleased = |key: &String| leases.get(key).copied().unwrap_or(0) == 0;
                if let Some(cached) = guard.get_mut(business_id) {
                    cached.last_used = Instant::now();
                    *leases.entry(business_id.to_string()).or_insert(0) += 1;
                    // Counter + owner constructed together under lock: no
                    // gap in which the entry exists unleasable, and no
                    // counter without its lease object (no phantoms).
                    let lease = TenantLease {
                        pool: cached.pool.clone(),
                        business_id: business_id.to_string(),
                        schema: cached.schema.clone(),
                        registry: self.clone(),
                    };
                    (Some(lease), Step::Hit)
                } else {
                    let mut pending = PendingClose::empty(&self.closing);
                    // Idle eviction: only unleased entries may close.
                    let idle_keys: Vec<String> = guard
                        .iter()
                        .filter(|(key, entry)| {
                            entry.last_used.elapsed() > TENANT_IDLE_EVICT_AFTER && unleased(key)
                        })
                        .map(|(key, _)| key.clone())
                        .collect();
                    for key in idle_keys {
                        if let Some(entry) = guard.remove(&key) {
                            pending.pools.push(entry.pool);
                            self.closing.fetch_add(1, SeqCst);
                        }
                    }
                    if guard.len() + self.closing.load(SeqCst) >= TENANT_CACHE_MAX {
                        // Under pressure, evict the oldest unleased entry.
                        // Fully leased caches fail closed, never evicting
                        // live work.
                        let victim = guard
                            .iter()
                            .filter(|(key, _)| unleased(key))
                            .min_by_key(|(_, entry)| entry.last_used)
                            .map(|(key, _)| key.clone());
                        match victim {
                            Some(key) => {
                                if let Some(entry) = guard.remove(&key) {
                                    pending.pools.push(entry.pool);
                                    self.closing.fetch_add(1, SeqCst);
                                }
                                (None, Step::Drain(pending))
                            }
                            None => (None, Step::Saturated(pending)),
                        }
                    } else if pending.pools.is_empty() {
                        // Capacity free with nothing to wait for: publish now.
                        // Lazy construction does no I/O, so building under
                        // the lock is safe, and a cached hit builds nothing.
                        let fresh = connect_tenant_pool(base, &schema)?;
                        guard.insert(
                            business_id.to_string(),
                            CachedPool {
                                pool: fresh.clone(),
                                schema: schema.clone(),
                                business_id: business_id.to_string(),
                                last_used: Instant::now(),
                            },
                        );
                        *leases.entry(business_id.to_string()).or_insert(0) += 1;
                        let lease = TenantLease {
                            pool: fresh,
                            business_id: business_id.to_string(),
                            schema: schema.clone(),
                            registry: self.clone(),
                        };
                        (Some(lease), Step::Hit)
                    } else {
                        // Idle evictions alone: recheck after their closes.
                        (None, Step::Drain(pending))
                    }
                }
            };
            match (lease, step) {
                (Some(lease), Step::Hit) => return Ok(lease),
                (None, Step::Drain(pending)) => {
                    // Victims removed: closes must COMPLETE before any
                    // replacement is published. Timeout (or caller
                    // cancellation) yields 503 with budget still counted;
                    // spawned closes outlive cancellation and settle it.
                    if !await_closes(pending.spawn_all()).await {
                        return Err(AppError::saturated());
                    }
                    // Recheck next round: publish only into actually free
                    // capacity, or take a hit if a concurrent task
                    // published our business meanwhile.
                    continue;
                }
                (None, Step::Saturated(pending)) => {
                    drop(pending.spawn_all());
                    return Err(AppError::saturated());
                }
                _ => return Err(AppError::internal()),
            }
        }
        Err(AppError::saturated())
    }

    /// Lease a shop's pool only if it is already cached. Never builds an
    /// entry, never evicts, and leaves `last_used` alone, so background work
    /// cannot push a live shop out of the cache or keep an idle pool open.
    pub async fn lease_if_cached(self: &Arc<Self>, business_id: &str) -> Option<TenantLease> {
        let guard = self.pools.lock().await;
        let cached = guard.get(business_id)?;
        let mut leases = self.leases.lock().ok()?;
        *leases.entry(business_id.to_string()).or_insert(0) += 1;
        // Counter and owner built together under the map lock (no phantoms).
        Some(TenantLease {
            pool: cached.pool.clone(),
            business_id: business_id.to_string(),
            schema: cached.schema.clone(),
            registry: self.clone(),
        })
    }

    #[cfg(test)]
    pub async fn cached_businesses(&self) -> Vec<String> {
        self.pools.lock().await.keys().cloned().collect()
    }

    /// Pools removed from the map whose close has not finished. Test and
    /// capacity observability: admission counts these until each close
    /// actually completes.
    #[cfg(test)]
    pub fn closing_slots(&self) -> usize {
        self.closing.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// Live lease counts per business. Test observability for phantom-lease
    /// regression (counts must return to zero when owners are dropped).
    #[cfg(test)]
    pub fn leased_slots(&self) -> Vec<(String, usize)> {
        self.leases
            .lock()
            .map(|leases| {
                leases
                    .iter()
                    .map(|(key, count)| (key.clone(), *count))
                    .collect()
            })
            .unwrap_or_default()
    }

    pub async fn provision_permit(&self) -> Result<tokio::sync::SemaphorePermit<'_>, AppError> {
        tokio::time::timeout(PROVISION_GATE_TIMEOUT, self.provision_gate.acquire())
            .await
            .map_err(|_| AppError::saturated())?
            .map_err(|_| AppError::internal())
    }
}

/// Register the pre-tenancy public schema as the legacy business. Idempotent.
pub async fn register_legacy_business(control: &PgPool) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO kawave_control.legacy_business (business_id, schema_name)
         VALUES ($1, 'public') ON CONFLICT (business_id) DO NOTHING",
    )
    .bind(LEGACY_BUSINESS_ID)
    .execute(control)
    .await?;
    Ok(())
}

/// Provisioning outcome for durable retry loops.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProvisionOutcome {
    Ready,
    Provisioning,
}

/// Bounded claim attempts for a contested provision lease.
const PROVISION_CLAIM_ATTEMPTS: u32 = 150;
/// Poll interval between claim attempts.
const PROVISION_CLAIM_WAIT: Duration = Duration::from_millis(200);
/// Lease time-to-live: a crashed holder stops blocking others after this.
const PROVISION_LEASE_TTL_SECS: i64 = 60;

/// Durable provision ownership. The lease row (`kawave_control.provisions`)
/// serializes workers across processes: only the owner named in the row may
/// complete, and completion is fenced on owner + attempt counter, so stale
/// or crashed completions are rejected instead of overwriting fresh state.
/// Lanes C/D reuse this for membership finalization handoff.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProvisionLease {
    pub business_id: String,
    pub owner: String,
    pub attempts: i32,
}

/// Claim the durable provision lease for a business, bounded in time.
/// Takeover rule: an unexpired lease held by another owner is respected
/// (retry until the budget); an expired lease is claimable (crash
/// recovery). Contended timeout fails closed as saturated, never silent.
#[cfg(test)]
pub async fn claim_provision_lease(
    control: &PgPool,
    business_id: &str,
    owner: &str,
) -> Result<ProvisionLease, AppError> {
    for _ in 0..PROVISION_CLAIM_ATTEMPTS {
        if let Some(lease) = try_claim_provision_lease(control, business_id, owner).await? {
            return Ok(lease);
        }
        tokio::time::sleep(PROVISION_CLAIM_WAIT).await;
    }
    Err(AppError::saturated())
}

/// Single claim attempt: returns `Ok(None)` when another live owner holds
/// the lease (caller retries or observes readiness). Ready businesses are
/// never claimable — callers check readiness first.
pub async fn try_claim_provision_lease(
    control: &PgPool,
    business_id: &str,
    owner: &str,
) -> Result<Option<ProvisionLease>, AppError> {
    let claimed: Option<i32> = sqlx::query_scalar(
        "UPDATE kawave_control.provisions
             SET lease_owner = $2,
                 lease_until = now() + ($3 || ' seconds')::interval,
                 attempts = attempts + 1,
                 state = 'provisioning',
                 updated_at = now()
             WHERE business_id = $1
               AND state IN ('provisioning', 'failed')
               AND (lease_until <= now() OR lease_owner = $2 OR lease_owner = '')
             RETURNING attempts",
    )
    .bind(business_id)
    .bind(owner)
    .bind(PROVISION_LEASE_TTL_SECS.to_string())
    .fetch_optional(control)
    .await?;
    Ok(claimed.map(|attempts| ProvisionLease {
        business_id: business_id.to_string(),
        owner: owner.to_string(),
        attempts,
    }))
}

/// Fenced provision completion: business status + ledger state commit in ONE
/// transaction, applied only while this owner still holds this attempt AND
/// the lease has not expired (`lease_until` is compared against the
/// database clock). An expired owner without takeover CANNOT mark ready —
/// completion is rejected as conflict and the caller must re-claim (which
/// re-establishes ownership) before any terminal write lands.
/// A stale owner (superseded by takeover, or racing a second completer)
/// affects zero ledger rows and gets `conflict`, never overwrites.
pub async fn complete_provision(
    control: &PgPool,
    lease: &ProvisionLease,
    ready: bool,
    stage: &str,
) -> Result<(), AppError> {
    let mut tx = control.begin().await?;
    let fenced: Option<i32> = sqlx::query_scalar(
        "UPDATE kawave_control.provisions
         SET state = CASE WHEN $4 THEN 'ready' ELSE 'failed' END,
             lease_owner = '',
             last_error = CASE WHEN $4 THEN '' ELSE $3 END,
             updated_at = now()
         WHERE business_id = $1 AND lease_owner = $2 AND attempts = $5
           AND lease_until > now()
         RETURNING attempts",
    )
    .bind(&lease.business_id)
    .bind(&lease.owner)
    .bind(stage)
    .bind(ready)
    .bind(lease.attempts)
    .fetch_optional(&mut *tx)
    .await?;
    if fenced.is_none() {
        tx.rollback().await?;
        return Err(AppError::conflict(
            "Setting up this shop was interrupted. Try again.",
        ));
    }
    sqlx::query(
        "UPDATE kawave_control.businesses
         SET status = CASE WHEN $2 THEN 'ready' ELSE 'failed' END,
             ready_at = CASE WHEN $2 THEN now() ELSE ready_at END,
             last_error = CASE WHEN $2 THEN '' ELSE $3 END
         WHERE business_id = $1",
    )
    .bind(&lease.business_id)
    .bind(ready)
    .bind(stage)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Durable idempotent provisioning, serialized across workers by the
/// durable provision lease (owner + attempt fencing) plus the in-process
/// gate. Creates the control row + ledger, claims ownership, then creates
/// the schema, runs the BUSINESS migrator on a bounded temporary pool,
/// seeds structural rows only (chart, settings, transit location; never
/// stock/sales/balances), drops the legacy singleton-owner index inside
/// the tenant schema, and marks schema-ready via fenced completion.
/// Stale completions are rejected; crashed holders stop blocking after the
/// lease TTL and a new worker takes over. `ready` means SCHEMA-ready only;
/// first-admin membership is lanes C/D.
/// Bounded physical-lock wait for one provision attempt. Production default
/// covers a full contested migrate; tests pass a short bound.
pub const PROVISION_LOCK_TIMEOUT: Duration = Duration::from_secs(30);

/// Provision tuning. `lock_timeout` bounds physical-lock acquisition per
/// attempt; the durable-claim loop keeps its own `PROVISION_CLAIM_ATTEMPTS`
/// budget. Tests use a short timeout to prove saturation without sleeping
/// through production bounds.
#[derive(Debug, Clone, Copy)]
pub struct ProvisionOptions {
    pub lock_timeout: Duration,
}

impl Default for ProvisionOptions {
    fn default() -> Self {
        Self {
            lock_timeout: PROVISION_LOCK_TIMEOUT,
        }
    }
}

/// Whether the Console paused this shop. A legacy shop never is.
pub async fn business_suspended(
    state: &crate::AppState,
    business_id: &str,
) -> Result<bool, AppError> {
    let control = crate::db::require_pool(&state.control)?;
    let suspended: Option<bool> = sqlx::query_scalar(
        "SELECT suspended_at IS NOT NULL FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(business_id)
    .fetch_optional(control)
    .await?;
    Ok(suspended.unwrap_or(false))
}

/// Durable idempotent provisioning, serialized across workers FIRST by the
/// physical session lock on ONE dedicated tenant-pinned connection and then
/// by the durable provision lease (owner + attempt fencing). The dedicated
/// connection runs setup DDL, the BUSINESS migrator and the structural seed
/// (chart, settings, transit location; never stock/sales/balances), then the
/// legacy singleton-owner index drop inside the tenant schema. A second
/// registry/process whose worker is still doing schema work holds the
/// physical lock, so latecomers wait here and return saturated instead of
/// entering overlapping work — even if the durable metadata lease expired.
/// Dropping the connection (including on cancellation) closes the TCP
/// session, releasing the server-side lock at once; pooled state is never
/// poisoned. Fenced completion marks schema-ready; stage tags (never
/// secrets) record durable failures. `ready` means SCHEMA-ready only;
/// first-admin membership is lanes C/D.
pub async fn provision_business_with_id(
    control: &PgPool,
    base: &PgConnectOptions,
    business_id: &str,
    display_name: &str,
    registry: &TenantRegistry,
) -> Result<ProvisionOutcome, AppError> {
    provision_business_with_options(
        control,
        base,
        business_id,
        display_name,
        registry,
        ProvisionOptions::default(),
    )
    .await
}

/// Provisioning with explicit bounds (see [`ProvisionOptions`]).
pub async fn provision_business_with_options(
    control: &PgPool,
    base: &PgConnectOptions,
    business_id: &str,
    display_name: &str,
    registry: &TenantRegistry,
    options: ProvisionOptions,
) -> Result<ProvisionOutcome, AppError> {
    let schema = schema_for_business_id(business_id)?;
    // Setup rows without locks: concurrent creators converge via INSERT
    // ... ON CONFLICT DO NOTHING, then serialize physically + durably. Both
    // business_id and schema_name are unique: naming only the ID arbiter can
    // reject a concurrent identical insert on the schema index. The subsequent
    // identity check still rejects any schema owned by a different business.
    sqlx::query(
        "INSERT INTO kawave_control.businesses
         (business_id, schema_name, display_name, status, provision_attempts)
         VALUES ($1, $2, $3, 'provisioning', 0)
         ON CONFLICT DO NOTHING",
    )
    .bind(business_id)
    .bind(&schema)
    .bind(display_name)
    .execute(control)
    .await?;
    let existing_schema: Option<String> = sqlx::query_scalar(
        "SELECT schema_name FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(business_id)
    .fetch_optional(control)
    .await?;
    if existing_schema.as_deref() != Some(schema.as_str()) {
        return Err(AppError::internal());
    }
    // A new shop starts on the default plan (CON-5); a retry keeps the
    // plan the Console has set since.
    sqlx::query(
        "INSERT INTO kawave_control.business_plans (business_id, plan_id)
         SELECT $1, plan_id FROM kawave_control.console_plans WHERE is_default
         ON CONFLICT (business_id) DO NOTHING",
    )
    .bind(business_id)
    .execute(control)
    .await?;
    sqlx::query(
        "INSERT INTO kawave_control.provisions (business_id, state, attempts)
         VALUES ($1, 'provisioning', 0)
         ON CONFLICT (business_id) DO NOTHING",
    )
    .bind(business_id)
    .execute(control)
    .await?;

    // Admission BEFORE any physical resource: the single-provisioner permit
    // gates dedicated-connection creation, physical-lock waiting and lease
    // claims. Queued callers hold no provision connection while waiting;
    // the permit is retained through connection cleanup and terminal state.
    // Gate timeout fails closed here, opening zero connections.
    let _permit = registry.provision_permit().await?;

    // ONE dedicated connection for all schema work, pinned to the tenant
    // schema. Counted as PROVISION_CONNECTIONS in the budget.
    let mut conn = provision_connect(base, &schema).await?;
    // Physical serialization BEFORE durable claim/takeover: whoever holds
    // this lock owns the actual work, regardless of metadata TTL.
    acquire_provision_lock(&mut conn, business_id, options.lock_timeout).await?;

    // Race loop: a concurrent worker may finish first; re-observe readiness
    // before every claim attempt so the loser returns Ready instead of
    // timing out against a completed business.
    let owner = uuid::Uuid::new_v4().to_string();
    let mut lease = None;
    for _ in 0..PROVISION_CLAIM_ATTEMPTS {
        if let Some(status) = sqlx::query_scalar::<_, String>(
            "SELECT status FROM kawave_control.businesses WHERE business_id = $1",
        )
        .bind(business_id)
        .fetch_optional(control)
        .await?
            && status == "ready"
        {
            release_provision_lock(&mut conn, business_id).await.ok();
            conn.close().await.ok();
            return Ok(ProvisionOutcome::Ready);
        }
        if let Some(claimed) = try_claim_provision_lease(control, business_id, &owner).await? {
            lease = Some(claimed);
            break;
        }
        tokio::time::sleep(PROVISION_CLAIM_WAIT).await;
    }
    let lease = lease.ok_or_else(AppError::saturated)?;
    sqlx::query(
        "UPDATE kawave_control.businesses
         SET provision_attempts = provision_attempts + 1 WHERE business_id = $1",
    )
    .bind(business_id)
    .execute(control)
    .await?;

    let quoted = format!("\"{schema}\"");
    // Schema name is validated ^biz_[0-9a-f]{32}$ above, so interpolation is safe.
    let stage = async {
        sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
            "CREATE SCHEMA IF NOT EXISTS {quoted}"
        )))
        .execute(&mut conn)
        .await
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
        crate::db::migrate_business_on(&mut conn).await?;
        crate::seed_on_connection(&mut conn)
            .await
            .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
        if let Some(shop_name) = provisioning_shop_name(display_name) {
            // Seed data only: preserve user edits and configuration metadata,
            // including on retries after an interrupted provisioning attempt.
            sqlx::query(PROVISION_SHOP_NAME_SQL)
                .bind(shop_name)
                .execute(&mut conn)
                .await?;
        }
        // Belt-and-suspenders with migration 0048's guarded drop: managed
        // schemas must not keep the singleton-owner index.
        sqlx::query("DROP INDEX IF EXISTS users_one_owner")
            .execute(&mut conn)
            .await?;
        Ok::<(), sqlx::Error>(())
    }
    .await;
    // Release the physical lock before fenced completion: completion only
    // writes terminal state, which the lease fence already serializes.
    // Connection close below releases anything still held regardless.
    release_provision_lock(&mut conn, business_id).await.ok();
    conn.close().await.ok();

    match stage {
        Ok(()) => {
            complete_provision(control, &lease, true, "").await?;
            Ok(ProvisionOutcome::Ready)
        }
        Err(error) => {
            let _ = error;
            // Stage tag only, never raw text: no secrets.
            complete_provision(control, &lease, false, "provision-step").await?;
            Err(AppError::unavailable())
        }
    }
}

const PROVISION_SHOP_NAME_SQL: &str = "UPDATE shop_settings SET shop_name = $1
     WHERE id = 1 AND shop_name = 'Khanect shop' AND updated_by_user_id IS NULL";

/// Same limit as `domain::settings` shop_name validation (trimmed, 1..=120
/// bytes), so a seeded name always survives an unchanged save.
fn provisioning_shop_name(display_name: &str) -> Option<&str> {
    let shop_name = display_name.trim();
    if shop_name.is_empty() || shop_name.len() > 120 {
        return None;
    }
    Some(shop_name)
}

/// Derive the stable per-schema actor id for an identity: the full canonical
/// UUID, never truncated. Truncation (e.g. first-12-hex = 48 bits) collides
/// across members; the complete id is globally unique and stable, so the
/// projection preserves it 1:1.
pub fn actor_id_for_identity(identity_id: &str) -> Result<String, AppError> {
    let parsed: uuid::Uuid = identity_id
        .parse()
        .map_err(|_| AppError::validation("Something went wrong. Reload and try again."))?;
    Ok(parsed.to_string())
}

/// Project (or refresh) the per-schema actor row for a membership inside the
/// caller's transaction, so lanes C/D can synchronize projection, directory
/// and membership under ONE Postgres transaction. The row keeps the domain
/// `owner` alias for canonical admins. A new role starts at its own job.
pub async fn project_actor_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
    canonical_role: CanonicalRole,
) -> Result<String, AppError> {
    let actor_id = actor_id_for_identity(identity_id)?;
    let domain_role = canonical_role.domain_alias();
    let prior_role: Option<String> =
        sqlx::query_scalar("SELECT role FROM users WHERE id = $1 FOR UPDATE")
            .bind(&actor_id)
            .fetch_optional(&mut **tx)
            .await?;
    sqlx::query(
        "INSERT INTO users (id, username, password_hash, role, is_active)
         VALUES ($1, $2, '!', $3, TRUE)
         ON CONFLICT (id) DO UPDATE SET role = $3, is_active = TRUE,
             job = CASE WHEN users.role = $3 THEN users.job END",
    )
    .bind(&actor_id)
    .bind(format!("managed-{actor_id}"))
    .bind(domain_role)
    .execute(&mut **tx)
    .await?;
    // A role change starts the person again from the new role's defaults,
    // in the same transaction as the projection (migration 0083).
    if prior_role.is_some_and(|prior| prior != domain_role) {
        crate::domain::staff_permissions::reset_for_role_change_tx(tx, &actor_id).await?;
    }
    Ok(actor_id)
}

/// Pool convenience wrapper: runs `project_actor_tx` in its own transaction.
/// Prefer the `_tx` variant when composing with membership/directory writes.
#[cfg(test)]
pub async fn project_actor(
    tenant: &PgPool,
    identity_id: &str,
    canonical_role: CanonicalRole,
) -> Result<String, AppError> {
    let mut tx = tenant.begin().await?;
    let actor = project_actor_tx(&mut tx, identity_id, canonical_role).await?;
    tx.commit().await?;
    Ok(actor)
}

/// Managed session registration inside the caller's transaction (lane C/D
/// composition). Binds token hash to identity + business + current
/// credential/membership versions. Raw tokens never touch storage or logs.
pub async fn register_managed_session_tx(
    tx: &mut Transaction<'_, Postgres>,
    session_id: &str,
    token_hash: &str,
    csrf_token: &str,
    identity_id: &str,
    business_id: &str,
    actor_user_id: &str,
    credential_version: i32,
    membership_version: i32,
    ttl: Duration,
) -> Result<(), AppError> {
    // A suspension locks the business row and revokes its sessions in one
    // transaction; the share lock waits for one in flight, so no session is
    // issued into a shop that was just paused.
    let suspended: Option<bool> = sqlx::query_scalar(
        "SELECT suspended_at IS NOT NULL FROM kawave_control.businesses
         WHERE business_id = $1 FOR SHARE",
    )
    .bind(business_id)
    .fetch_optional(&mut **tx)
    .await?;
    if suspended == Some(true) {
        return Err(AppError::shop_suspended());
    }
    let expires_at =
        chrono::Utc::now() + chrono::Duration::from_std(ttl).unwrap_or(chrono::Duration::hours(12));
    sqlx::query(
        "INSERT INTO kawave_control.sessions
         (session_id, token_hash, csrf_token, identity_id, business_id,
          actor_user_id, credential_version, membership_version, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    )
    .bind(session_id)
    .bind(token_hash)
    .bind(csrf_token)
    .bind(identity_id)
    .bind(business_id)
    .bind(actor_user_id)
    .bind(credential_version)
    .bind(membership_version)
    .bind(expires_at)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Pool convenience wrapper for session registration (own transaction).
#[cfg(test)]
pub async fn register_managed_session(
    control: &PgPool,
    session_id: &str,
    token_hash: &str,
    csrf_token: &str,
    identity_id: &str,
    business_id: &str,
    actor_user_id: &str,
    credential_version: i32,
    membership_version: i32,
    ttl: Duration,
) -> Result<(), AppError> {
    let mut tx = control.begin().await?;
    register_managed_session_tx(
        &mut tx,
        session_id,
        token_hash,
        csrf_token,
        identity_id,
        business_id,
        actor_user_id,
        credential_version,
        membership_version,
        ttl,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// One managed request's directory state, read in a single statement: the
/// session, its business, the identity and the membership. Identity and
/// membership are outer-joined, so a missing row fails the same check, in
/// the same order, as when each was read on its own.
#[derive(sqlx::FromRow)]
pub struct ManagedDirectoryRow {
    pub session_id: String,
    pub identity_id: String,
    pub business_id: String,
    pub actor_user_id: String,
    pub schema_name: String,
    pub business_status: String,
    pub credential_version: i32,
    pub membership_version: i32,
    pub csrf_token: String,
    /// The business is waiting for access, or was declined.
    pub access_pending: bool,
    /// The Console suspended the business.
    pub suspended: bool,
    /// The identity still owes its first password (also true without an
    /// identity row, which `verify_managed_session` refuses first).
    pub password_pending: Option<bool>,
    identity_active: Option<bool>,
    identity_credential_version: Option<i32>,
    credential_ready: Option<bool>,
    member_role: Option<String>,
    member_status: Option<String>,
    member_version: Option<i32>,
    member_actor: Option<String>,
    /// `last_seen_at` is a minute old, or the browser is not named yet.
    touch_due: bool,
}

/// Local actor projection row: (role, active, id, username, override
/// permissions, override allowed flags, the shop's currency and money scale,
/// job).
type ActorProjection = (
    String,
    bool,
    String,
    String,
    Vec<String>,
    Vec<bool>,
    String,
    i32,
    Option<String>,
);

/// Local actor projection of a verified managed session.
pub struct ManagedActor {
    pub user_id: String,
    pub username: String,
    pub override_keys: Vec<String>,
    pub override_allowed: Vec<bool>,
    pub job: Option<String>,
}

/// Directory state for a live (known, unrevoked, unexpired) session token.
/// `None` means the token authenticates nothing.
pub async fn load_managed_directory(
    control: &PgPool,
    token_hash: &str,
    device: Option<&str>,
) -> Result<Option<ManagedDirectoryRow>, AppError> {
    Ok(sqlx::query_as(concat!(
        "SELECT s.session_id, s.identity_id, s.business_id, s.actor_user_id,
                b.schema_name, b.status AS business_status,
                s.credential_version, s.membership_version, s.csrf_token,
                b.access_status <> 'approved' AS access_pending,
                b.suspended_at IS NOT NULL AS suspended,
                NOT ",
        crate::password_ready_sql!("i."),
        " AS password_pending,
                i.is_active AS identity_active,
                i.credential_version AS identity_credential_version, ",
        crate::credential_ready_sql!("i."),
        " AS credential_ready,
                m.canonical_role AS member_role, m.status AS member_status,
                m.membership_version AS member_version,
                m.actor_user_id AS member_actor,
                s.last_seen_at <= now() - interval '1 minute'
                    OR (s.user_agent IS NULL AND $2::text IS NOT NULL) AS touch_due
         FROM kawave_control.sessions s
         JOIN kawave_control.businesses b ON b.business_id = s.business_id
         LEFT JOIN kawave_control.identities i ON i.identity_id = s.identity_id
         LEFT JOIN kawave_control.memberships m
                ON m.business_id = s.business_id AND m.identity_id = s.identity_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()"
    ))
    .bind(token_hash)
    .bind(device)
    .fetch_optional(control)
    .await?)
}

/// Canonical managed session lookup: verified + password-ready active
/// identity, ready business, active membership, matching credential and
/// membership versions, directory actor equal to the membership actor AND
/// the full identity projection id, and a consistent local actor
/// projection. The pool is not taken as proof: callers pass the
/// lease-pinned `TenantLease`, whose business/schema must equal the
/// directory row — an A-business token presented with a B-business lease
/// fails even for the same identity with identical role projections.
/// Any mismatch fails closed with `unauthenticated` (no legacy fallback,
/// no business selected). Returns directory metadata; the caller attaches
/// it to a lease-pinned `TenantContext`.
#[cfg(test)]
pub async fn load_managed_session(
    control: &PgPool,
    lease: &TenantLease,
    token_hash: &str,
    device: Option<&str>,
) -> Result<(ManagedSessionMeta, CanonicalRole), AppError> {
    let row = load_managed_directory(control, token_hash, device)
        .await?
        .ok_or_else(AppError::unauthenticated)?;
    let (meta, role, _actor) = verify_managed_session(control, lease, &row, device).await?;
    Ok((meta, role))
}

/// Every check of `load_managed_session`, applied to a directory row the
/// caller read before taking the lease, plus the local actor projection.
/// Ends with the session touch when one is due.
pub async fn verify_managed_session(
    control: &PgPool,
    lease: &TenantLease,
    row: &ManagedDirectoryRow,
    device: Option<&str>,
) -> Result<(ManagedSessionMeta, CanonicalRole, ManagedActor), AppError> {
    if row.business_status != "ready" {
        return Err(AppError::unauthenticated());
    }
    validate_tenant_schema(&row.schema_name)?;
    // Pool binding: the lease must be the directory-owned business/schema.
    // A raw pool handle alone is never authorization proof.
    if lease.business_id() != row.business_id || lease.schema() != row.schema_name {
        return Err(AppError::unauthenticated());
    }

    let (Some(active), Some(cred_ver), Some(credential_ready)) = (
        row.identity_active,
        row.identity_credential_version,
        row.credential_ready,
    ) else {
        return Err(AppError::unauthenticated());
    };
    if !active || !credential_ready || cred_ver != row.credential_version {
        return Err(AppError::unauthenticated());
    }

    let (Some(canonical_role), Some(mem_status), Some(mem_ver), Some(member_actor)) = (
        row.member_role.as_deref(),
        row.member_status.as_deref(),
        row.member_version,
        row.member_actor.as_deref(),
    ) else {
        return Err(AppError::unauthenticated());
    };
    if mem_status != "active" || mem_ver != row.membership_version {
        return Err(AppError::unauthenticated());
    }
    let role = CanonicalRole::parse(canonical_role)?;
    // Actor binding: the session actor must equal the membership actor AND
    // the full identity projection id. A substituted same-role actor fails
    // even when every other check would pass.
    if row.actor_user_id != member_actor || member_actor != row.identity_id {
        return Err(AppError::unauthenticated());
    }

    // Local actor consistency: the projection must exist, be active, and
    // carry the mapped domain role. The membership row stays the authority;
    // this only proves the projection was not tampered with. The same read
    // returns the display name and per-person permission adjustments.
    let actor: Option<ActorProjection> = sqlx::query_as(
        "SELECT u.role, u.is_active, u.id, u.username,
                ARRAY(SELECT o.permission FROM staff_permission_adjustments o
                      WHERE o.user_id = u.id ORDER BY o.permission),
                ARRAY(SELECT o.allowed FROM staff_permission_adjustments o
                      WHERE o.user_id = u.id ORDER BY o.permission),
                business_currency(), business_money_scale(), u.job
         FROM users u WHERE u.id = $1",
    )
    .bind(&row.actor_user_id)
    .fetch_optional(lease.pool())
    .await?;
    let Some((
        actor_role,
        actor_active,
        user_id,
        username,
        override_keys,
        override_allowed,
        book_currency,
        money_scale,
        job,
    )) = actor
    else {
        return Err(AppError::unauthenticated());
    };
    // Money in this request is in the shop's currency and minor units.
    crate::money::set_book(crate::money::Book::new(&book_currency, money_scale));
    if !actor_active || actor_role != role.domain_alias() {
        return Err(AppError::unauthenticated());
    }

    // One write a minute, decided on the database clock, plus the first
    // request that names the browser. The directory read already knows
    // whether either applies; the WHERE still guards concurrent requests.
    if row.touch_due {
        sqlx::query(
            "UPDATE kawave_control.sessions
             SET last_seen_at = CASE WHEN last_seen_at <= now() - interval '1 minute'
                                     THEN now() ELSE last_seen_at END,
                 user_agent = COALESCE(user_agent, $2)
             WHERE session_id = $1
               AND (last_seen_at <= now() - interval '1 minute'
                    OR (user_agent IS NULL AND $2::text IS NOT NULL))",
        )
        .bind(&row.session_id)
        .bind(device)
        .execute(control)
        .await?;
    }

    Ok((
        ManagedSessionMeta {
            session_id: row.session_id.clone(),
            identity_id: row.identity_id.clone(),
            business_id: row.business_id.clone(),
            actor_user_id: row.actor_user_id.clone(),
            canonical_role: role,
            credential_version: row.credential_version,
            membership_version: row.membership_version,
        },
        role,
        ManagedActor {
            user_id,
            username,
            override_keys,
            override_allowed,
            job,
        },
    ))
}

/// Revoke one managed session (sign-out / session rotation) in the caller's
/// transaction.
pub async fn revoke_managed_session_tx(
    tx: &mut Transaction<'_, Postgres>,
    session_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.sessions SET revoked_at = now()
         WHERE session_id = $1 AND revoked_at IS NULL",
    )
    .bind(session_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Pool convenience wrapper for single-session revocation.
pub async fn revoke_managed_session(control: &PgPool, session_id: &str) -> Result<(), AppError> {
    let mut tx = control.begin().await?;
    revoke_managed_session_tx(&mut tx, session_id).await?;
    tx.commit().await?;
    Ok(())
}

/// Revoke all managed sessions for an identity within a business (access
/// change / credential change fanout) in the caller's transaction.
pub async fn revoke_managed_sessions_for_member_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    identity_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.sessions SET revoked_at = now()
         WHERE business_id = $1 AND identity_id = $2 AND revoked_at IS NULL",
    )
    .bind(business_id)
    .bind(identity_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Pool convenience wrapper for member-wide revocation.
#[cfg(test)]
pub async fn revoke_managed_sessions_for_member(
    control: &PgPool,
    business_id: &str,
    identity_id: &str,
) -> Result<(), AppError> {
    let mut tx = control.begin().await?;
    revoke_managed_sessions_for_member_tx(&mut tx, business_id, identity_id).await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provisioning_shop_name_uses_trimmed_signup_name() {
        assert_eq!(provisioning_shop_name("  My shop \n"), Some("My shop"));
    }

    #[test]
    fn provisioning_shop_name_skips_empty_names() {
        assert_eq!(provisioning_shop_name(""), None);
        assert_eq!(provisioning_shop_name(" \t\n"), None);
    }

    #[test]
    fn provisioning_shop_name_matches_settings_byte_limit() {
        let at_limit = "a".repeat(120);
        assert_eq!(provisioning_shop_name(&at_limit), Some(at_limit.as_str()));
        let padded = format!("  {at_limit}  ");
        assert_eq!(provisioning_shop_name(&padded), Some(at_limit.as_str()));
        // 40 three-byte characters are exactly 120 bytes; settings accepts them.
        let multibyte = "店".repeat(40);
        assert_eq!(provisioning_shop_name(&multibyte), Some(multibyte.as_str()));
    }

    #[test]
    fn provisioning_shop_name_skips_names_over_limit_without_truncation() {
        assert_eq!(provisioning_shop_name(&"a".repeat(121)), None);
        // 41 three-byte characters exceed what settings would accept on save.
        assert_eq!(provisioning_shop_name(&"店".repeat(41)), None);
    }

    #[test]
    fn provisioning_shop_name_sql_writes_only_untouched_default() {
        // The database evaluates these guards atomically; inspect the actual
        // statement used in provisioning without requiring a live database.
        let (update, guard) = PROVISION_SHOP_NAME_SQL.split_once("WHERE").unwrap();
        assert_eq!(update.trim(), "UPDATE shop_settings SET shop_name = $1");
        assert_eq!(
            guard.trim(),
            "id = 1 AND shop_name = 'Khanect shop' AND updated_by_user_id IS NULL"
        );
    }

    #[test]
    fn schema_names_derive_from_uuid_only() {
        let id = uuid::Uuid::new_v4().to_string();
        let schema = schema_for_business_id(&id).unwrap();
        assert!(schema.starts_with("biz_"));
        assert_eq!(schema.len(), 36);
        validate_tenant_schema(&schema).unwrap();
        assert!(schema_for_business_id("public").is_err());
        assert!(schema_for_business_id("../evil").is_err());
        assert!(validate_tenant_schema("public").is_err());
        assert!(validate_tenant_schema("biz_evil'; DROP--").is_err());
    }

    #[test]
    fn canonical_admin_maps_to_owner_alias() {
        assert_eq!(CanonicalRole::Admin.domain_alias(), "owner");
        assert_eq!(CanonicalRole::Accountant.domain_alias(), "accountant");
        assert_eq!(CanonicalRole::Cashier.domain_alias(), "cashier");
    }

    #[test]
    fn actor_ids_preserve_full_identity() {
        let id = uuid::Uuid::new_v4().to_string();
        assert_eq!(actor_id_for_identity(&id).unwrap(), id);
        // Uppercase input canonicalizes; truncated or malformed ids rejected.
        assert_eq!(
            actor_id_for_identity(&id.to_uppercase()).unwrap(),
            id.to_lowercase()
        );
        assert!(actor_id_for_identity("actor-0123456789ab").is_err());
        assert!(actor_id_for_identity(&id[..24]).is_err());
        assert!(actor_id_for_identity("not-a-uuid").is_err());
        // Two members never share a projection id (full 122-bit space).
        let other = uuid::Uuid::new_v4().to_string();
        assert_ne!(
            actor_id_for_identity(&id).unwrap(),
            actor_id_for_identity(&other).unwrap()
        );
    }

    #[test]
    fn auth_failure_classification_preserves_infra_errors() {
        assert!(AppError::unauthenticated().is_auth_failure());
        assert!(!AppError::unavailable().is_auth_failure());
        assert!(!AppError::saturated().is_auth_failure());
        assert!(!AppError::forbidden().is_auth_failure());
    }

    /// Unreachable base options: every pool below is lazy, so these tests
    /// never open a connection.
    fn offline_base() -> PgConnectOptions {
        PgConnectOptions::new_without_pgpass()
            .host("127.0.0.1")
            .port(1)
            .username("sweep_test")
            .database("sweep_test")
    }

    fn shop(n: u8) -> (String, String) {
        (format!("shop-{n}"), format!("biz_{n:032x}"))
    }

    fn lease_count(registry: &TenantRegistry, business_id: &str) -> usize {
        registry
            .leased_slots()
            .into_iter()
            .find(|(key, _)| key == business_id)
            .map(|(_, count)| count)
            .unwrap_or(0)
    }

    async fn sorted_cache(registry: &TenantRegistry) -> Vec<String> {
        let mut cached = registry.cached_businesses().await;
        cached.sort();
        cached
    }

    /// Fill the cache with `TENANT_CACHE_MAX` idle (unleased) shop pools.
    async fn full_idle_cache(base: &PgConnectOptions) -> Arc<TenantRegistry> {
        let registry = TenantRegistry::new();
        for n in 0..TENANT_CACHE_MAX as u8 {
            let (id, schema) = shop(n);
            drop(
                registry
                    .acquire_ready(base, &id, &schema)
                    .await
                    .expect("cache"),
            );
        }
        registry
    }

    #[test]
    fn sweep_connection_uses_the_cached_pool_settings() {
        let (_, schema) = shop(1);
        let options = tenant_connect_options(&offline_base(), &schema).expect("options");
        let startup = options.get_options().expect("startup options");
        assert!(startup.contains(&format!("-c search_path={schema}")));
        for (key, value) in crate::config::request_pool_session_limits() {
            assert!(startup.contains(&format!("-c {key}={value}")), "{key}");
        }
        // Compiling register queries cost more than running them.
        assert!(startup.contains("-c jit=off"));
        assert!(tenant_connect_options(&offline_base(), "public").is_err());
    }

    #[tokio::test]
    async fn lease_if_cached_never_builds_or_evicts() {
        let base = offline_base();
        let registry = full_idle_cache(&base).await;
        let before = sorted_cache(&registry).await;
        assert_eq!(before.len(), TENANT_CACHE_MAX);

        // A cold shop is not leased, not built and evicts nobody.
        let (cold, _) = shop(TENANT_CACHE_MAX as u8);
        assert!(registry.lease_if_cached(&cold).await.is_none());
        assert_eq!(sorted_cache(&registry).await, before);
        assert_eq!(registry.closing_slots(), 0);

        // A cached shop is leased (pinned) and released on drop.
        let (warm, warm_schema) = shop(0);
        let lease = registry.lease_if_cached(&warm).await.expect("cached lease");
        assert_eq!(lease.business_id(), warm);
        assert_eq!(lease.schema(), warm_schema);
        assert_eq!(lease_count(&registry, &warm), 1);
        drop(lease);
        assert_eq!(lease_count(&registry, &warm), 0);
        assert_eq!(sorted_cache(&registry).await, before);
    }

    #[tokio::test]
    async fn sweep_pool_splits_cached_and_cold_shops() {
        let base = offline_base();
        let registry = full_idle_cache(&base).await;
        let before = sorted_cache(&registry).await;

        let (warm, warm_schema) = shop(2);
        let cached = SweepPool::open(&registry, &base, &warm, &warm_schema)
            .await
            .expect("cached sweep pool");
        assert!(cached.is_cached());
        assert_eq!(lease_count(&registry, &warm), 1);
        cached.finish().await;
        assert_eq!(lease_count(&registry, &warm), 0);

        let (cold, cold_schema) = shop(TENANT_CACHE_MAX as u8);
        let one_off = SweepPool::open(&registry, &base, &cold, &cold_schema)
            .await
            .expect("one-off sweep pool");
        assert!(!one_off.is_cached());
        assert_eq!(
            one_off.pool().options().get_max_connections(),
            SWEEP_CONNECTIONS
        );
        one_off.finish().await;

        // The cache is untouched: same shops, nothing closing, no leases.
        assert_eq!(sorted_cache(&registry).await, before);
        assert_eq!(registry.closing_slots(), 0);
        assert_eq!(lease_count(&registry, &cold), 0);
        assert!(
            SweepPool::open(&registry, &base, &cold, "public")
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn sweep_lease_pins_its_cached_shop_against_eviction() {
        let base = offline_base();
        let registry = TenantRegistry::new();
        let mut held = Vec::new();
        for n in 1..TENANT_CACHE_MAX as u8 {
            let (id, schema) = shop(n);
            held.push(
                registry
                    .acquire_ready(&base, &id, &schema)
                    .await
                    .expect("busy"),
            );
        }
        let (swept, swept_schema) = shop(0);
        drop(
            registry
                .acquire_ready(&base, &swept, &swept_schema)
                .await
                .expect("idle"),
        );
        let sweep = SweepPool::open(&registry, &base, &swept, &swept_schema)
            .await
            .expect("sweep lease");
        assert!(sweep.is_cached());

        // Every entry is leased, so one more shop fails closed, evicting nobody.
        let (extra, extra_schema) = shop(TENANT_CACHE_MAX as u8);
        assert!(
            registry
                .acquire_ready(&base, &extra, &extra_schema)
                .await
                .is_err()
        );
        assert!(registry.cached_businesses().await.contains(&swept));

        // Once the sweep finishes, its shop is the only eviction candidate.
        sweep.finish().await;
        drop(
            registry
                .acquire_ready(&base, &extra, &extra_schema)
                .await
                .expect("extra"),
        );
        let cached = registry.cached_businesses().await;
        assert!(!cached.contains(&swept));
        assert!(cached.contains(&extra));
        drop(held);
    }
}
