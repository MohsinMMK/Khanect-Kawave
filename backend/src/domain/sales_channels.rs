//! Delivery channels (migration 0125, café step P6): the apps and services
//! that deliver a shop's orders, each with the commission percent it keeps
//! and, for an app that pays the shop, the customer it pays as. A delivery
//! sale may name a channel, whose name and percent are frozen on the sale;
//! the app's payout is a customer receipt that may carry the commission.
//! Channels are turned off, never deleted, so frozen sales keep their link.
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{parse_percent, percent_string};

use super::working_state::{MAX_ID_CHARS, audit_tx, optional_id, timestamp};

/// At most this many channels per shop.
pub const SALES_CHANNELS_MAX: i64 = 50;
const NAME_MAX_CHARS: usize = 60;
const AUDIT_ENTITY: &str = "sales_channel";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SalesChannel {
    pub id: String,
    pub name: String,
    /// Percent of the sale the app keeps, at two decimals ("15.00").
    pub commission_percent: String,
    /// The customer the app pays as, or null (own delivery).
    pub customer_id: Option<String>,
    pub customer_name: Option<String>,
    pub active: bool,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SalesChannelWrite {
    pub name: String,
    pub commission_percent: String,
    #[serde(default)]
    pub customer_id: Option<String>,
    /// A new channel is on when omitted; an edit keeps its state.
    #[serde(default)]
    pub active: Option<bool>,
}

#[derive(Debug, PartialEq, Eq)]
struct CheckedChannel {
    name: String,
    commission_percent: Decimal,
    customer_id: Option<String>,
}

fn check(write: &SalesChannelWrite) -> Result<CheckedChannel, AppError> {
    let name = write.name.trim();
    if name.is_empty() {
        return Err(AppError::validation("Enter the channel name."));
    }
    if name.chars().count() > NAME_MAX_CHARS || name.chars().any(char::is_control) {
        return Err(AppError::validation(format!(
            "Use at most {NAME_MAX_CHARS} characters for the channel name."
        )));
    }
    let commission_percent = parse_percent(write.commission_percent.trim())
        .ok()
        .filter(|percent| *percent >= Decimal::ZERO && *percent <= Decimal::ONE_HUNDRED)
        .ok_or_else(|| AppError::validation("Enter a commission from 0 to 100 percent."))?;
    let customer_id = write
        .customer_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(str::to_string);
    optional_id(customer_id.as_deref(), "customer_id", MAX_ID_CHARS)?;
    Ok(CheckedChannel {
        name: name.to_string(),
        commission_percent,
        customer_id,
    })
}

fn map_write_error(error: sqlx::Error) -> AppError {
    if let sqlx::Error::Database(database) = &error {
        match database.constraint() {
            Some("sales_channels_name_unique") => {
                return AppError::conflict("Another channel already has this name.");
            }
            Some("sales_channels_customer_unique") => {
                return AppError::conflict("Another channel already pays as this customer.");
            }
            _ => {}
        }
    }
    error.into()
}

fn map_channel(row: &sqlx::postgres::PgRow) -> Result<SalesChannel, AppError> {
    Ok(SalesChannel {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        commission_percent: percent_string(row.try_get("commission_percent")?),
        customer_id: row.try_get("customer_id")?,
        customer_name: row.try_get("customer_name")?,
        active: row.try_get("active")?,
        updated_at: timestamp(row.try_get("updated_at")?),
    })
}

/// The customer a channel pays as must be an active customer.
async fn require_channel_customer(
    tx: &mut Transaction<'_, Postgres>,
    customer_id: Option<&str>,
) -> Result<(), AppError> {
    let Some(customer_id) = customer_id else {
        return Ok(());
    };
    let usable: Option<bool> =
        sqlx::query_scalar("SELECT is_customer AND is_active FROM parties WHERE id = $1")
            .bind(customer_id)
            .fetch_optional(&mut **tx)
            .await?;
    if usable != Some(true) {
        return Err(AppError::validation(
            "Choose an active customer for the channel to pay as.",
        ));
    }
    Ok(())
}

async fn load_channel_tx(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<SalesChannel, AppError> {
    let row = sqlx::query(concat!(
        "SELECT c.id, c.name, c.commission_percent, c.customer_id, ",
        "p.display_name AS customer_name, c.active, c.updated_at ",
        "FROM sales_channels c LEFT JOIN parties p ON p.id = c.customer_id WHERE c.id = $1"
    ))
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Channel not found."))?;
    map_channel(&row)
}

/// Every channel, active first, then by name.
pub async fn list_sales_channels(pool: &PgPool) -> Result<Vec<SalesChannel>, AppError> {
    sqlx::query(concat!(
        "SELECT c.id, c.name, c.commission_percent, c.customer_id, ",
        "p.display_name AS customer_name, c.active, c.updated_at ",
        "FROM sales_channels c LEFT JOIN parties p ON p.id = c.customer_id ",
        "ORDER BY c.active DESC, lower(c.name), c.id"
    ))
    .fetch_all(pool)
    .await?
    .iter()
    .map(map_channel)
    .collect()
}

pub async fn create_sales_channel(
    pool: &PgPool,
    actor_id: &str,
    write: SalesChannelWrite,
) -> Result<SalesChannel, AppError> {
    let checked = check(&write)?;
    let mut tx = pool.begin().await?;
    sqlx::query("LOCK TABLE sales_channels IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM sales_channels")
        .fetch_one(&mut *tx)
        .await?;
    if count >= SALES_CHANNELS_MAX {
        return Err(AppError::validation(format!(
            "A shop can list at most {SALES_CHANNELS_MAX} channels."
        )));
    }
    require_channel_customer(&mut tx, checked.customer_id.as_deref()).await?;
    let id = new_id();
    sqlx::query(
        "INSERT INTO sales_channels (id, name, commission_percent, customer_id, active)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(&id)
    .bind(&checked.name)
    .bind(checked.commission_percent)
    .bind(&checked.customer_id)
    .bind(write.active.unwrap_or(true))
    .execute(&mut *tx)
    .await
    .map_err(map_write_error)?;
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor_id,
        "sales_channel.create",
        &id,
        json!({"name": checked.name, "commission_percent": percent_string(checked.commission_percent)}),
    )
    .await?;
    let channel = load_channel_tx(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(channel)
}

pub async fn replace_sales_channel(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: SalesChannelWrite,
) -> Result<SalesChannel, AppError> {
    optional_id(Some(id), "channel_id", MAX_ID_CHARS)?;
    let checked = check(&write)?;
    let mut tx = pool.begin().await?;
    // Only a newly chosen customer is checked, so a channel whose customer
    // was later closed can still be renamed or turned off.
    let current: Option<Option<String>> =
        sqlx::query_scalar("SELECT customer_id FROM sales_channels WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    if current.as_ref() != Some(&checked.customer_id) {
        require_channel_customer(&mut tx, checked.customer_id.as_deref()).await?;
    }
    let updated = sqlx::query(
        "UPDATE sales_channels
         SET name = $2, commission_percent = $3, customer_id = $4,
             active = COALESCE($5, active), updated_at = clock_timestamp()
         WHERE id = $1",
    )
    .bind(id)
    .bind(&checked.name)
    .bind(checked.commission_percent)
    .bind(&checked.customer_id)
    .bind(write.active)
    .execute(&mut *tx)
    .await
    .map_err(map_write_error)?;
    if updated.rows_affected() == 0 {
        return Err(AppError::not_found("Channel not found."));
    }
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor_id,
        "sales_channel.update",
        id,
        json!({
            "name": checked.name,
            "commission_percent": percent_string(checked.commission_percent),
            "active": write.active,
        }),
    )
    .await?;
    let channel = load_channel_tx(&mut tx, id).await?;
    tx.commit().await?;
    Ok(channel)
}

/// A channel as a sale uses it: what is frozen on the sale, and the
/// customer the sale must be to.
#[derive(Debug, Clone)]
pub struct SaleChannel {
    pub id: String,
    pub name: String,
    pub commission_percent: Decimal,
    pub customer_id: Option<String>,
}

/// The active channel a delivery sale names, read under a share lock so it
/// cannot change before the sale commits.
pub async fn sale_channel_tx(
    tx: &mut Transaction<'_, Postgres>,
    channel_id: &str,
) -> Result<SaleChannel, AppError> {
    let row = sqlx::query(
        "SELECT id, name, commission_percent, customer_id, active
         FROM sales_channels WHERE id = $1 FOR SHARE",
    )
    .bind(channel_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::validation("The delivery channel was not found."))?;
    if !row.try_get::<bool, _>("active")? {
        return Err(AppError::validation("The delivery channel is turned off."));
    }
    Ok(SaleChannel {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        commission_percent: row.try_get("commission_percent")?,
        customer_id: row.try_get("customer_id")?,
    })
}

/// Freezes the channel on a posted sale, inside its posting transaction.
pub async fn capture_sale_channel_tx(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    channel: &SaleChannel,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO document_issue_sale_channels
             (document_id, channel_id, channel_name, commission_percent)
         VALUES ($1, $2, $3, $4)",
    )
    .bind(document_id)
    .bind(&channel.id)
    .bind(&channel.name)
    .bind(channel.commission_percent)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// True when some channel (on or off) pays as this customer, so a receipt
/// from it may carry the app's commission.
pub async fn customer_is_channel_tx(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
) -> Result<bool, AppError> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM sales_channels WHERE customer_id = $1)")
            .bind(party_id)
            .fetch_one(&mut **tx)
            .await?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(name: &str, percent: &str, customer: Option<&str>) -> SalesChannelWrite {
        SalesChannelWrite {
            name: name.into(),
            commission_percent: percent.into(),
            customer_id: customer.map(str::to_string),
            active: None,
        }
    }

    #[test]
    fn channel_writes_are_trimmed_and_bounded() {
        let checked = check(&write("  Talabat ", "17.5", Some(" "))).unwrap();
        assert_eq!(checked.name, "Talabat");
        assert_eq!(percent_string(checked.commission_percent), "17.50");
        assert_eq!(checked.customer_id, None);
        assert!(check(&write(" ", "0", None)).is_err());
        assert!(check(&write(&"x".repeat(61), "0", None)).is_err());
        assert!(check(&write("Keeta", "-1", None)).is_err());
        assert!(check(&write("Keeta", "100.01", None)).is_err());
        assert!(check(&write("Keeta", "12.345", None)).is_err());
        assert!(check(&write("Keeta", "abc", None)).is_err());
        assert!(check(&write("Own delivery", "0", None)).is_ok());
        assert!(check(&write("Snoonu", "100", Some("party-1"))).is_ok());
    }
}
