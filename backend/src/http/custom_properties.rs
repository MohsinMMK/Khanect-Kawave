//! Properties a shop adds itself to its customers, suppliers, catalog items,
//! models, brands, services and devices, and each record's value for them.
//! Everyone who reads the records reads them, apart from a property the
//! owner hid from their role; one the owner made read-only for a role is
//! never changed by it (`custom_property_access`). Adding, changing, reordering
//! and removing a property changes the shop's setup, so it needs
//! `schema_manage` and the right to read the kind; setting a record's value
//! needs the right to change that kind of record. A cashier never sets up
//! anything that reads purchasing records.
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::custom_properties::{
    BuiltInFieldCheck, BuiltInFieldCopy, BuiltInLabelWrite, CustomProperty,
    CustomPropertyAccessWrite, CustomPropertyChange, CustomPropertyChanged, CustomPropertyCreate,
    CustomPropertyOrder, CustomPropertyRemove, CustomPropertyRemoved, CustomPropertySet,
    CustomTypeCheck, CustomTypeCheckResult, CustomValue, CustomValueWrite, RecordKind, RecordLabel,
    change_custom_property, check_built_in_field, check_type_change, copy_built_in_field,
    create_custom_property, custom_property_kind, list_custom_properties, remove_custom_property,
    reorder_custom_properties, search_people, search_records, set_built_in_label, set_custom_value,
    set_property_access,
};
use crate::error::AppError;

/// Whoever may change a kind of record may set its custom property values.
fn write_capability(kind: RecordKind) -> Capability {
    match kind {
        RecordKind::Customer | RecordKind::Supplier => Capability::PartyWrite,
        RecordKind::CatalogItem
        | RecordKind::CatalogProduct
        | RecordKind::CatalogBrand
        | RecordKind::CatalogCategory
        | RecordKind::CatalogService => Capability::CatalogWrite,
        RecordKind::Device => Capability::StockManage,
        // A posted invoice is labelled by those who may correct it, never
        // by a cashier unless the owner allows it; quotes by whoever drafts
        // them; purchases and purchase orders by whoever records purchases.
        RecordKind::Sale => Capability::CorrectionIssue,
        RecordKind::Quote => Capability::SalesDocumentWrite,
        RecordKind::Purchase | RecordKind::PurchaseOrder => Capability::PurchaseRecord,
    }
}

/// Everyone on the staff reads a kind's properties and values, apart from
/// purchases and purchase orders, which a cashier never sees.
fn require_read(user: &AuthUser, kind: RecordKind) -> Result<(), AppError> {
    if matches!(kind, RecordKind::Purchase | RecordKind::PurchaseOrder) {
        user.require_role(&[Role::Owner, Role::Accountant])
    } else {
        user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
    }
}

/// Changing a kind's setup needs `schema_manage` and the right to read the
/// kind; a cashier never sets up a purchase or purchase order, nor a link,
/// lookup or rollup that leads to one, whatever capabilities they hold.
fn require_schema(
    user: &AuthUser,
    kind: RecordKind,
    targets: &[Option<RecordKind>],
) -> Result<(), AppError> {
    user.require_capability(Capability::SchemaManage)?;
    require_read(user, kind)?;
    if user.role == Role::Cashier
        && targets
            .iter()
            .any(|target| target.is_some_and(RecordKind::is_purchasing))
    {
        return Err(AppError::forbidden());
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
pub struct ListQuery {
    record_kind: RecordKind,
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ListQuery>,
) -> Result<Json<CustomPropertySet>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_read(&user, query.record_kind)?;
    let set = list_custom_properties(&pool, query.record_kind, user.role).await?;
    Ok(Json(if user.role == Role::Cashier {
        set.without_purchasing()
    } else {
        set
    }))
}

#[derive(Debug, Deserialize)]
pub struct RecordsQuery {
    record_kind: RecordKind,
    #[serde(default)]
    q: String,
}

/// The records a linked record property may link to, by name.
pub async fn records(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<RecordsQuery>,
) -> Result<Json<Vec<RecordLabel>>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_read(&user, query.record_kind)?;
    Ok(Json(
        search_records(&pool, query.record_kind, &query.q).await?,
    ))
}

#[derive(Debug, Deserialize)]
pub struct PeopleQuery {
    #[serde(default)]
    q: String,
}

/// The shop's active staff a person property may name, by name.
pub async fn people(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<PeopleQuery>,
) -> Result<Json<Vec<RecordLabel>>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    Ok(Json(search_people(&pool, &query.q).await?))
}

/// What changing a property to another type would clear, before the screen
/// asks. Nothing is changed.
pub async fn type_check(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CustomTypeCheck>,
) -> Result<Json<CustomTypeCheckResult>, AppError> {
    let pool = user.tenant_pool(&state)?;
    // Setup is refused before a property is looked up, so a role without
    // it learns nothing about which properties exist.
    user.require_capability(Capability::SchemaManage)?;
    let (kind, target) = custom_property_kind(&pool, &id).await?;
    require_schema(&user, kind, &[target, body.target_kind])?;
    Ok(Json(check_type_change(&pool, user.role, &id, body).await?))
}

/// What turning a built-in column into the shop's own property of a type
/// would keep, before the screen asks. Nothing is changed.
pub async fn field_check(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<BuiltInFieldCheck>,
) -> Result<Json<CustomTypeCheckResult>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_schema(&user, body.record_kind, &[])?;
    Ok(Json(check_built_in_field(&pool, body).await?))
}

/// One record's history, newest first: who changed what, and when.
pub async fn activity(
    State(state): State<AppState>,
    user: AuthUser,
    Path((kind, record_id)): Path<(RecordKind, String)>,
) -> Result<Json<Vec<crate::domain::record_activity::RecordActivity>>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_read(&user, kind)?;
    Ok(Json(
        crate::domain::record_activity::record_activity(&pool, user.role, kind, &record_id).await?,
    ))
}

/// Renames a built-in column for the whole shop; no label goes back to
/// Kawave's name. Returns the kind's names after the change.
pub async fn label(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<BuiltInLabelWrite>,
) -> Result<Json<std::collections::BTreeMap<String, String>>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_schema(&user, body.record_kind, &[])?;
    Ok(Json(set_built_in_label(&pool, &user.id, body).await?))
}

/// Change type on a built-in column: a new property of the shop's own with
/// each record's value converted. The built-in field stays as it is.
pub async fn from_field(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<BuiltInFieldCopy>,
) -> Result<(StatusCode, Json<CustomPropertyChanged>), AppError> {
    let pool = user.tenant_pool(&state)?;
    require_schema(&user, body.record_kind, &[])?;
    Ok((
        StatusCode::CREATED,
        Json(copy_built_in_field(&pool, &user.id, body).await?),
    ))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CustomPropertyCreate>,
) -> Result<(StatusCode, Json<CustomProperty>), AppError> {
    let pool = user.tenant_pool(&state)?;
    require_schema(
        &user,
        body.record_kind,
        &[
            body.target_kind,
            body.source.as_ref().and_then(|source| source.target_kind),
        ],
    )?;
    Ok((
        StatusCode::CREATED,
        Json(create_custom_property(&pool, &user.id, user.role, body).await?),
    ))
}

pub async fn change(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CustomPropertyChange>,
) -> Result<Json<CustomPropertyChanged>, AppError> {
    let pool = user.tenant_pool(&state)?;
    // Setup is refused before a property is looked up, so a role without
    // it learns nothing about which properties exist.
    user.require_capability(Capability::SchemaManage)?;
    let (kind, target) = custom_property_kind(&pool, &id).await?;
    require_schema(
        &user,
        kind,
        &[
            target,
            body.target_kind,
            body.source.as_ref().and_then(|source| source.target_kind),
        ],
    )?;
    Ok(Json(
        change_custom_property(&pool, &user.id, user.role, &id, body).await?,
    ))
}

/// Puts a kind's properties in a new order. Every property in use is listed
/// once with the version the caller read.
pub async fn reorder(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CustomPropertyOrder>,
) -> Result<Json<Vec<CustomProperty>>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_schema(&user, body.record_kind, &[])?;
    Ok(Json(
        reorder_custom_properties(&pool, &user.id, user.role, body).await?,
    ))
}

pub async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CustomPropertyRemove>,
) -> Result<Json<CustomPropertyRemoved>, AppError> {
    let pool = user.tenant_pool(&state)?;
    // Setup is refused before a property is looked up, so a role without
    // it learns nothing about which properties exist.
    user.require_capability(Capability::SchemaManage)?;
    let (kind, target) = custom_property_kind(&pool, &id).await?;
    require_schema(&user, kind, &[target])?;
    Ok(Json(
        remove_custom_property(&pool, &user.id, user.role, &id, body).await?,
    ))
}

pub async fn set_value(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, record_id)): Path<(String, String)>,
    Json(body): Json<CustomValueWrite>,
) -> Result<Json<CustomValue>, AppError> {
    let pool = user.tenant_pool(&state)?;
    let (kind, target) = custom_property_kind(&pool, &id).await?;
    user.require_capability(write_capability(kind))?;
    // A cashier never sees purchases, so never links to them.
    if user.role == Role::Cashier && target.is_some_and(RecordKind::is_purchasing) {
        return Err(AppError::forbidden());
    }
    Ok(Json(
        set_custom_value(&pool, &user.id, user.role, &id, &record_id, body).await?,
    ))
}

/// Who may see and change a property: the accountant's and the cashier's
/// access, each `edit`, `read` or `hidden`. Only the owner sets it.
pub async fn access(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CustomPropertyAccessWrite>,
) -> Result<Json<CustomProperty>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    Ok(Json(set_property_access(&pool, &user.id, &id, body).await?))
}
