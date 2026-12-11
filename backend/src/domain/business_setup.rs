//! Persisted managed business configuration using current server authority.
use crate::domain::business_access::{
    ManagedActor, lock_actor, receipt, replay, scoped_request_hash,
};
use crate::domain::settings::{SettingsPatch, ShopSettings, get_settings_tx, patch_settings_tx};
use crate::domain::starter::{self, StarterPart};
use crate::error::AppError;
use serde::Deserialize;
use serde_json::Value;
use sqlx::{Postgres, Transaction};

#[derive(Deserialize)]
pub struct ConfigurationCommand {
    pub expected_version: i32,
    pub idempotency_key: String,
    pub settings: SettingsPatch,
    /// The parts of the starter setup the owner kept; used only by the first
    /// completion, and none are added when it is left out.
    #[serde(default)]
    pub starter: Vec<StarterPart>,
    /// What a night in a starter room costs, when the owner gave it.
    #[serde(default)]
    pub starter_room_price: Option<String>,
}
async fn sync_business_name(
    tx: &mut Transaction<'_, Postgres>,
    actor: &ManagedActor,
    settings: &ShopSettings,
) -> Result<(), AppError> {
    sqlx::query("UPDATE kawave_control.businesses SET display_name=$2 WHERE business_id=$1")
        .bind(&actor.meta.business_id)
        .bind(&settings.shop_name)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
pub async fn get(actor: &ManagedActor) -> Result<Value, AppError> {
    let mut tx = actor.pool.begin().await?;
    lock_actor(&mut tx, actor, &[], true, None).await?;
    let settings = get_settings_tx(&mut tx, false).await?;
    tx.commit().await?;
    Ok(serde_json::json!({"business_id":actor.meta.business_id,"settings":settings}))
}
pub async fn save(
    actor: &ManagedActor,
    request: ConfigurationCommand,
    complete: bool,
) -> Result<Value, AppError> {
    save_with_access(actor, request, complete, None).await
}
/// `save`, plus the shop-access request on completion: a shop waiting for
/// approval gets its access code and approve link in the same transaction,
/// and the approver email is queued when `approver` is set.
pub async fn save_with_access(
    actor: &ManagedActor,
    request: ConfigurationCommand,
    complete: bool,
    approver: Option<&crate::auth::shop_access::ApproverMail>,
) -> Result<Value, AppError> {
    let operation = if complete {
        "configuration.complete"
    } else {
        "configuration.save"
    };
    let mut hashed = serde_json::json!({"expected_version":request.expected_version,"settings":request.settings});
    // Only when sent, so a request from before this field still matches.
    if !request.starter.is_empty() {
        hashed["starter"] = serde_json::json!(request.starter);
    }
    if let Some(price) = &request.starter_room_price {
        hashed["starter_room_price"] = serde_json::json!(price);
    }
    let hash = scoped_request_hash(actor, operation, hashed)?;
    let mut tx = actor.pool.begin().await?;
    lock_actor(&mut tx, actor, &[], true, None).await?;
    if let Some(body) = replay(&mut tx, actor, operation, &request.idempotency_key, &hash).await? {
        tx.commit().await?;
        return Ok(body);
    }
    let settings = patch_settings_tx(
        &mut tx,
        &actor.meta.actor_user_id,
        request.settings,
        Some(request.expected_version),
    )
    .await?;
    sync_business_name(&mut tx, actor, &settings).await?;
    if complete {
        // The Console's sign-up settings as they are now: a first completion
        // in a country that is not open is refused, and one while approval
        // is off lets the shop in at once.
        let console = crate::auth::console::settings::read_tx(&mut tx).await?;
        let first: bool = sqlx::query_scalar(
            "SELECT onboarding_completed_at IS NULL FROM shop_settings WHERE id=1",
        )
        .fetch_one(&mut *tx)
        .await?;
        if first && !console.allows_country(&settings.country_code) {
            return Err(crate::auth::console::settings::country_closed());
        }
        // A shop set up from now on starts its record tables empty (0107).
        if first {
            sqlx::query("UPDATE shop_settings SET starts_empty=TRUE WHERE id=1")
                .execute(&mut *tx)
                .await?;
            starter::add_tx(
                &mut tx,
                &actor.meta.actor_user_id,
                settings.business_profile,
                &request.starter,
                request.starter_room_price.as_deref(),
            )
            .await?;
        }
        // First completion instant is stable across later configuration saves.
        sqlx::query("UPDATE shop_settings SET onboarding_completed_at=COALESCE(onboarding_completed_at,clock_timestamp()) WHERE id=1")
            .execute(&mut *tx).await?;
        crate::domain::period::open_first_year_tx(&mut tx, &actor.meta.actor_user_id).await?;
        if first && !console.approval_required {
            crate::auth::shop_access::approve_tx(
                &mut tx,
                &actor.meta.business_id,
                crate::auth::shop_access::ApprovedVia::Automatic,
            )
            .await?;
        } else {
            crate::auth::shop_access::request_access_tx(
                &mut tx,
                &actor.meta.business_id,
                &actor.meta.identity_id,
                approver,
            )
            .await?;
        }
    }
    let settings = get_settings_tx(&mut tx, false).await?;
    let body = serde_json::json!({"business_id":actor.meta.business_id,"settings":settings});
    sqlx::query("INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload) VALUES($1,$2,$3,'shop_settings','1',$4)")
        .bind(crate::ids::new_id()).bind(&actor.meta.actor_user_id).bind(operation)
        .bind(serde_json::json!({"business_id":actor.meta.business_id,"configuration_version":settings.configuration_version,"request_key":request.idempotency_key.trim(),"complete":complete}))
        .execute(&mut *tx).await?;
    receipt(
        &mut tx,
        actor,
        operation,
        &request.idempotency_key,
        &hash,
        &body,
    )
    .await?;
    tx.commit().await?;
    Ok(body)
}
/// Compatible /api/settings patch still revalidates managed authority under
/// its credential/business locks before changing any tenant data.
pub async fn patch_compatible(
    actor: &ManagedActor,
    patch: SettingsPatch,
) -> Result<ShopSettings, AppError> {
    let mut tx = actor.pool.begin().await?;
    lock_actor(&mut tx, actor, &[], true, None).await?;
    let settings = patch_settings_tx(&mut tx, &actor.meta.actor_user_id, patch, None).await?;
    sync_business_name(&mut tx, actor, &settings).await?;
    tx.commit().await?;
    Ok(settings)
}
