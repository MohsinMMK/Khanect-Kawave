//! A hotel's rooms (migration 0135): each room's name, its type and whether it
//! is clean. A room's type is an ordinary made-to-order item, so a night sells
//! like anything else on the menu.
use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{decimal_places_rule, money_string, parse_money};

use super::capabilities::{self, Capability};
use super::plan_limits::{Limit, ensure_room_here_tx};
use super::working_state::{MAX_ID_CHARS, audit_tx, optional_id};

const ROOMS_MAX: i64 = 500;
const NAME_MAX_CHARS: usize = 40;
const TYPE_NAME_MAX_CHARS: usize = 80;
const AUDIT_ENTITY: &str = "room";

#[derive(Debug, Serialize)]
pub struct Room {
    pub id: String,
    pub label: String,
    pub area: Option<String>,
    pub variant_id: String,
    pub type_name: String,
    /// The item's price, which a new booking starts from.
    pub nightly_price: Option<String>,
    pub housekeeping: String,
}

/// An item some room is sold as.
#[derive(Debug, Serialize)]
pub struct RoomType {
    pub variant_id: String,
    pub name: String,
    pub nightly_price: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Rooms {
    pub rooms: Vec<Room>,
    pub types: Vec<RoomType>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewRoomType {
    pub name: String,
    pub nightly_price: String,
}

/// A room as it is saved: of a type the shop has, or of a new one.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RoomSave {
    pub label: String,
    #[serde(default)]
    pub area: Option<String>,
    #[serde(default)]
    pub variant_id: Option<String>,
    #[serde(default)]
    pub new_type: Option<NewRoomType>,
}

#[derive(Debug)]
pub(crate) struct RoomWrite {
    pub label: String,
    pub area: Option<String>,
    pub variant_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Housekeeping {
    Clean,
    Dirty,
    OutOfUse,
}

impl Housekeeping {
    fn as_str(self) -> &'static str {
        match self {
            Self::Clean => "clean",
            Self::Dirty => "dirty",
            Self::OutOfUse => "out_of_use",
        }
    }
}

/// A room as housekeeping sees it: no guest and no money.
#[derive(Debug, Serialize)]
pub struct HousekeepingRoom {
    pub id: String,
    pub label: String,
    pub area: Option<String>,
    pub housekeeping: String,
    pub occupied: bool,
    pub leaving_today: bool,
    pub arriving_today: bool,
}

/// Rooms as they read in a list: by area, then name, "9" before "10".
const ROOM_ORDER: &str = "r.area NULLS LAST, r.sort_order, length(r.label), lower(r.label), r.id";

const TYPE_NAME: &str =
    "CASE WHEN v.name IN ('', p.name) THEN p.name ELSE p.name || ' ' || v.name END";

fn checked(write: RoomWrite) -> Result<RoomWrite, AppError> {
    let trimmed = |value: &str, what: &str| {
        let value = value.trim().to_owned();
        if value.chars().count() > NAME_MAX_CHARS || value.chars().any(char::is_control) {
            return Err(AppError::validation(format!(
                "Use at most {NAME_MAX_CHARS} characters for the {what}."
            )));
        }
        Ok(value)
    };
    let label = trimmed(&write.label, "room")?;
    if label.is_empty() {
        return Err(AppError::validation("Enter the room's name or number."));
    }
    let area = write
        .area
        .as_deref()
        .map(|area| trimmed(area, "floor"))
        .transpose()?
        .filter(|area| !area.is_empty());
    optional_id(Some(&write.variant_id), "item", MAX_ID_CHARS)?;
    Ok(RoomWrite {
        label,
        area,
        variant_id: write.variant_id,
    })
}

fn map_write_error(error: sqlx::Error) -> AppError {
    if let sqlx::Error::Database(database) = &error {
        match database.constraint() {
            Some("rooms_label_unique") => {
                return AppError::conflict("Another room already has this name.");
            }
            Some("stays_room_fk") => {
                return AppError::conflict(
                    "This room has bookings, so it stays. Mark it out of use instead.",
                );
            }
            _ => {}
        }
    }
    error.into()
}

pub async fn rooms(pool: &PgPool) -> Result<Rooms, AppError> {
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT r.id, r.label, r.area, r.variant_id, r.housekeeping,
                v.base_selling_price, {TYPE_NAME} AS type_name
         FROM rooms r JOIN variants v ON v.id = r.variant_id JOIN products p ON p.id = v.product_id
         ORDER BY {ROOM_ORDER}"
    )))
    .fetch_all(pool)
    .await?;
    let rooms = rows
        .iter()
        .map(|row| {
            Ok(Room {
                id: row.try_get("id")?,
                label: row.try_get("label")?,
                area: row.try_get("area")?,
                variant_id: row.try_get("variant_id")?,
                type_name: row.try_get("type_name")?,
                nightly_price: row
                    .try_get::<Option<Decimal>, _>("base_selling_price")?
                    .map(money_string),
                housekeeping: row.try_get("housekeeping")?,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let mut types: Vec<RoomType> = Vec::new();
    for room in &rooms {
        if !types
            .iter()
            .any(|known| known.variant_id == room.variant_id)
        {
            types.push(RoomType {
                variant_id: room.variant_id.clone(),
                name: room.type_name.clone(),
                nightly_price: room.nightly_price.clone(),
            });
        }
    }
    types.sort_by_key(|kind| kind.name.to_lowercase());
    Ok(Rooms { rooms, types })
}

/// A room type: a made-to-order item. Priced later when `price` is none.
pub(crate) async fn create_room_type_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    name: &str,
    price: Option<Decimal>,
) -> Result<String, AppError> {
    ensure_room_here_tx(tx, Limit::Products, 1).await?;
    let (product_id, variant_id) = (new_id(), new_id());
    sqlx::query(
        "INSERT INTO products (id, name, brand, notes, is_active, created_by_user_id, category_id)
         VALUES ($1, $2, '', '', TRUE, $3,
                 (SELECT id FROM catalog_categories WHERE lower(name) = 'rooms' LIMIT 1))",
    )
    .bind(&product_id)
    .bind(name)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;
    super::catalog_media::audit(tx, actor_id, "product.create", "product", &product_id).await?;
    sqlx::query(
        "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default,
                               stock_mode, base_selling_price)
         VALUES ($1, $2, $3, $4, 'quantity', 'new', 'made_to_order', $5)",
    )
    .bind(&variant_id)
    .bind(&product_id)
    .bind(format!(
        "ROOM-{}",
        &variant_id[variant_id.len().saturating_sub(8)..]
    ))
    .bind(name)
    .bind(price)
    .execute(&mut **tx)
    .await?;
    super::catalog_media::audit(tx, actor_id, "variant.create", "variant", &variant_id).await?;
    Ok(variant_id)
}

async fn require_room_type_tx(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<(), AppError> {
    let sells: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM variants v JOIN products p ON p.id = v.product_id
          WHERE v.id = $1 AND v.stock_mode = 'made_to_order' AND v.is_active AND p.is_active)",
    )
    .bind(variant_id)
    .fetch_one(&mut **tx)
    .await?;
    if sells {
        Ok(())
    } else {
        Err(AppError::validation(
            "Choose a room type that is made to order and not archived.",
        ))
    }
}

pub(crate) async fn create_room_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    write: RoomWrite,
) -> Result<String, AppError> {
    let write = checked(write)?;
    require_room_type_tx(tx, &write.variant_id).await?;
    sqlx::query("LOCK TABLE rooms IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut **tx)
        .await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM rooms")
        .fetch_one(&mut **tx)
        .await?;
    if count >= ROOMS_MAX {
        return Err(AppError::validation(format!(
            "A shop can list at most {ROOMS_MAX} rooms."
        )));
    }
    let id = new_id();
    sqlx::query("INSERT INTO rooms (id, label, area, variant_id) VALUES ($1, $2, $3, $4)")
        .bind(&id)
        .bind(&write.label)
        .bind(&write.area)
        .bind(&write.variant_id)
        .execute(&mut **tx)
        .await
        .map_err(map_write_error)?;
    audit_tx(
        tx,
        AUDIT_ENTITY,
        actor_id,
        "room.create",
        &id,
        json!({"label": write.label}),
    )
    .await?;
    Ok(id)
}

pub(crate) fn parse_nightly_price(value: &str) -> Result<Decimal, AppError> {
    parse_money(value.trim())
        .ok()
        .filter(|price| *price > Decimal::ZERO)
        .ok_or_else(|| {
            AppError::validation(format!(
                "Enter a price for a night above 0, with {}.",
                decimal_places_rule()
            ))
        })
}

/// The room to write, its new type made first.
async fn resolved_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    save: RoomSave,
) -> Result<RoomWrite, AppError> {
    let variant_id = match (save.variant_id, save.new_type) {
        (Some(id), None) => id,
        (None, Some(kind)) => {
            let name = kind.name.trim();
            if name.is_empty()
                || name.chars().count() > TYPE_NAME_MAX_CHARS
                || name.chars().any(char::is_control)
            {
                return Err(AppError::validation("Enter the room type's name."));
            }
            let price = parse_nightly_price(&kind.nightly_price)?;
            create_room_type_tx(tx, actor_id, name, Some(price)).await?
        }
        _ => return Err(AppError::validation("Choose the room's type.")),
    };
    Ok(RoomWrite {
        label: save.label,
        area: save.area,
        variant_id,
    })
}

pub async fn create_room(pool: &PgPool, actor_id: &str, save: RoomSave) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    capabilities::require(&mut tx, Capability::Rooms).await?;
    let write = resolved_tx(&mut tx, actor_id, save).await?;
    create_room_tx(&mut tx, actor_id, write).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn replace_room(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    save: RoomSave,
) -> Result<(), AppError> {
    optional_id(Some(id), "room", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    capabilities::require(&mut tx, Capability::Rooms).await?;
    let write = checked(resolved_tx(&mut tx, actor_id, save).await?)?;
    require_room_type_tx(&mut tx, &write.variant_id).await?;
    let saved = sqlx::query(
        "UPDATE rooms SET label = $2, area = $3, variant_id = $4, updated_at = clock_timestamp()
         WHERE id = $1",
    )
    .bind(id)
    .bind(&write.label)
    .bind(&write.area)
    .bind(&write.variant_id)
    .execute(&mut *tx)
    .await
    .map_err(map_write_error)?;
    if saved.rows_affected() == 0 {
        return Err(room_not_found());
    }
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor_id,
        "room.update",
        id,
        json!({"label": write.label}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub(super) fn room_not_found() -> AppError {
    AppError::not_found("Room not found.")
}

pub async fn remove_room(pool: &PgPool, actor_id: &str, id: &str) -> Result<(), AppError> {
    optional_id(Some(id), "room", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    let label: String = sqlx::query_scalar("DELETE FROM rooms WHERE id = $1 RETURNING label")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_write_error)?
        .ok_or_else(room_not_found)?;
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor_id,
        "room.remove",
        id,
        json!({"label": label}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn housekeeping(pool: &PgPool) -> Result<Vec<HousekeepingRoom>, AppError> {
    let mut tx = pool.begin().await?;
    let today: NaiveDate = super::kitchen::shop_today_tx(&mut tx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT r.id, r.label, r.area, r.housekeeping,
                EXISTS (SELECT 1 FROM stays s WHERE s.room_id = r.id
                         AND s.status = 'in_house') AS occupied,
                EXISTS (SELECT 1 FROM stays s WHERE s.room_id = r.id
                         AND s.status = 'in_house' AND s.departs_on <= $1) AS leaving_today,
                EXISTS (SELECT 1 FROM stays s WHERE s.room_id = r.id
                         AND s.status = 'booked' AND s.arrives_on = $1) AS arriving_today
         FROM rooms r ORDER BY {ROOM_ORDER}"
    )))
    .bind(today)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    rows.iter()
        .map(|row| {
            Ok(HousekeepingRoom {
                id: row.try_get("id")?,
                label: row.try_get("label")?,
                area: row.try_get("area")?,
                housekeeping: row.try_get("housekeeping")?,
                occupied: row.try_get("occupied")?,
                leaving_today: row.try_get("leaving_today")?,
                arriving_today: row.try_get("arriving_today")?,
            })
        })
        .collect()
}

pub async fn set_housekeeping(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    status: Housekeeping,
) -> Result<(), AppError> {
    optional_id(Some(id), "room", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    capabilities::require(&mut tx, Capability::Rooms).await?;
    let saved = sqlx::query(
        "UPDATE rooms SET housekeeping = $2, updated_at = clock_timestamp() WHERE id = $1",
    )
    .bind(id)
    .bind(status.as_str())
    .execute(&mut *tx)
    .await?;
    if saved.rows_affected() == 0 {
        return Err(room_not_found());
    }
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor_id,
        "room.housekeeping",
        id,
        json!({"status": status}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rooms_are_trimmed_and_bounded() {
        let write = |label: &str, area: Option<&str>| {
            checked(RoomWrite {
                label: label.into(),
                area: area.map(str::to_owned),
                variant_id: "v".into(),
            })
        };
        let room = write("  101 ", Some(" ")).unwrap();
        assert_eq!((room.label.as_str(), room.area), ("101", None));
        assert!(write(" ", None).is_err());
        assert!(write(&"x".repeat(41), None).is_err());
        assert!(write("101", Some(&"x".repeat(41))).is_err());
    }
}
