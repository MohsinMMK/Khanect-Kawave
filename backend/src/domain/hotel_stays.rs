//! Stays in a hotel's rooms, from booking to check-out (migration 0135), and
//! the guest's bill. The bill is an ordinary held cart: check-in opens it with
//! the nights on it, staff add to it in Sell, and completing it there is an
//! ordinary sale. Nothing here posts.
use chrono::{Days, NaiveDate};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{decimal_places_rule, money_string, parse_money};

use super::capabilities::{self, Capability};
use super::held_order_moves::save_tx;
use super::hotel_rooms::room_not_found;
use super::kitchen::shop_today_tx;
use super::pos_held_carts::{
    HeldCartActor, PosHeldCartContent, PosHeldCartLine, content_payload_hash, validate_content,
};
use super::working_state::{MAX_ID_CHARS, audit_tx, bounded_text, optional_id};

const AUDIT_ENTITY: &str = "stay";
/// The bill line that holds the nights.
const NIGHTS_LINE: &str = "stay-nights";
const NATIONALITY_MAX_CHARS: usize = 60;
const NOTE_MAX_CHARS: usize = 500;
const NIGHTS_MAX: i64 = 366;
/// The most days one read covers.
const RANGE_DAYS_MAX: i64 = 400;

#[derive(Debug, Serialize)]
pub struct Stay {
    pub id: String,
    pub room_id: String,
    pub room_label: String,
    pub party_id: String,
    pub guest_name: String,
    pub guest_phone: String,
    pub arrives_on: String,
    pub departs_on: String,
    pub nightly_rate: String,
    pub guests: i32,
    pub nationality: Option<String>,
    pub note: Option<String>,
    pub status: String,
    pub version: i32,
    /// Nights on completed sales that were not reversed.
    pub nights_billed: i64,
    /// The held cart that bills the rest, while one is open.
    pub open_bill_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Stays {
    /// The shop's date now.
    pub today: String,
    pub stays: Vec<Stay>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StayWrite {
    /// A new stay's id, made by the screen, so a retry books once.
    #[serde(default)]
    pub id: Option<String>,
    /// The version being changed; absent for a new stay.
    #[serde(default)]
    pub expected_version: Option<i32>,
    pub room_id: String,
    pub party_id: String,
    pub arrives_on: NaiveDate,
    pub departs_on: NaiveDate,
    pub nightly_rate: String,
    pub guests: i32,
    #[serde(default)]
    pub nationality: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChargedNights {
    /// The nights the guest stayed, at least one.
    Stayed,
    /// Every night booked, even when the guest leaves early.
    Booked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case", tag = "to")]
pub enum StayMove {
    CheckIn,
    CheckOut { charge: ChargedNights },
    Cancel,
    NoShow,
}

#[derive(Debug, Deserialize)]
pub struct StayMoveRequest {
    pub expected_version: i32,
    #[serde(flatten)]
    pub change: StayMove,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BillThrough {
    /// Nights up to today: the bill so far.
    Today,
    /// Every night of the stay.
    Departure,
}

/// A stay row locked for a change.
struct Locked {
    id: String,
    room_id: String,
    party_id: String,
    arrives_on: NaiveDate,
    departs_on: NaiveDate,
    nightly_rate: Decimal,
    status: String,
    version: i32,
}

struct CheckedWrite {
    rate: Decimal,
    nationality: Option<String>,
    note: Option<String>,
}

fn changed() -> AppError {
    AppError::conflict("Someone else changed this stay. Reload and try again.")
}

fn taken() -> AppError {
    AppError::conflict("The room is already booked on some of these nights.")
}

fn check(write: &StayWrite) -> Result<CheckedWrite, AppError> {
    for (id, what) in [(&write.room_id, "room"), (&write.party_id, "customer")] {
        optional_id(Some(id), what, MAX_ID_CHARS)?;
    }
    let nights = (write.departs_on - write.arrives_on).num_days();
    if !(1..=NIGHTS_MAX).contains(&nights) {
        return Err(AppError::validation(format!(
            "Choose a departure 1 to {NIGHTS_MAX} nights after the arrival."
        )));
    }
    if !(1..=20).contains(&write.guests) {
        return Err(AppError::validation("Enter 1 to 20 guests."));
    }
    let rate = parse_money(write.nightly_rate.trim())
        .ok()
        .filter(|rate| *rate > Decimal::ZERO)
        .ok_or_else(|| {
            AppError::validation(format!(
                "Enter a price for a night above 0, with {}.",
                decimal_places_rule()
            ))
        })?;
    let text = |value: &Option<String>| {
        value
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    };
    let (nationality, note) = (text(&write.nationality), text(&write.note));
    bounded_text(
        nationality.as_deref(),
        "nationality",
        NATIONALITY_MAX_CHARS,
        false,
    )?;
    bounded_text(note.as_deref(), "note", NOTE_MAX_CHARS, true)?;
    super::pos_held_carts::reject_card_number(note.as_deref())?;
    Ok(CheckedWrite {
        rate,
        nationality,
        note,
    })
}

/// What a completed sale billed, without the sales that were reversed.
macro_rules! nights_billed_sql {
    ($stay:literal) => {
        concat!(
            "COALESCE((SELECT sum(l.quantity) FROM stay_bills sb
                JOIN pos_held_carts h ON h.id = sb.held_cart_id
                JOIN documents d ON d.id = h.consumed_document_id AND d.status <> 'reversed'
                JOIN document_lines l ON l.document_id = d.id AND l.variant_id = sb.variant_id
               WHERE sb.stay_id = ",
            $stay,
            " AND NOT EXISTS (SELECT 1 FROM documents rev
                    WHERE rev.originating_document_id = d.id
                      AND rev.doc_type = 'reversal' AND rev.status = 'posted')), 0)::bigint"
        )
    };
}

/// Stays that touch `from` up to `to`, and every one that still needs
/// something: a guest in the house, an arrival nobody settled, an open bill.
pub async fn stays(pool: &PgPool, from: NaiveDate, to: NaiveDate) -> Result<Stays, AppError> {
    if to <= from || (to - from).num_days() > RANGE_DAYS_MAX {
        return Err(AppError::validation("Choose a shorter range of dates."));
    }
    let mut tx = pool.begin().await?;
    let today = shop_today_tx(&mut tx).await?;
    let rows = sqlx::query(concat!(
        "SELECT * FROM (
         SELECT s.id, s.room_id, r.label AS room_label, s.party_id, p.display_name, p.phone,
                s.arrives_on, s.departs_on, s.nightly_rate, s.guests, s.nationality, s.note,
                s.status, s.version, ",
        nights_billed_sql!("s.id"),
        " AS nights_billed,
                (SELECT h.id FROM stay_bills sb JOIN pos_held_carts h ON h.id = sb.held_cart_id
                  WHERE sb.stay_id = s.id AND h.status = 'open' LIMIT 1) AS open_bill_id
         FROM stays s
         JOIN rooms r ON r.id = s.room_id
         JOIN parties p ON p.id = s.party_id
         WHERE s.status IN ('booked', 'in_house')
            OR (s.status = 'checked_out' AND (s.departs_on >= $1 OR EXISTS (
                  SELECT 1 FROM stay_bills sb JOIN pos_held_carts h ON h.id = sb.held_cart_id
                   WHERE sb.stay_id = s.id AND h.status = 'open')))
         ) listed
         WHERE status = 'in_house' OR open_bill_id IS NOT NULL
            OR (status = 'booked' AND arrives_on < $2)
            OR (arrives_on < $2 AND departs_on >= $1)
         ORDER BY arrives_on, room_label, id"
    ))
    .bind(from)
    .bind(to)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let stays = rows
        .iter()
        .map(|row| {
            Ok(Stay {
                id: row.try_get("id")?,
                room_id: row.try_get("room_id")?,
                room_label: row.try_get("room_label")?,
                party_id: row.try_get("party_id")?,
                guest_name: row.try_get("display_name")?,
                guest_phone: row.try_get("phone")?,
                arrives_on: row.try_get::<NaiveDate, _>("arrives_on")?.to_string(),
                departs_on: row.try_get::<NaiveDate, _>("departs_on")?.to_string(),
                nightly_rate: money_string(row.try_get("nightly_rate")?),
                guests: row.try_get("guests")?,
                nationality: row.try_get("nationality")?,
                note: row.try_get("note")?,
                status: row.try_get("status")?,
                version: row.try_get("version")?,
                nights_billed: row.try_get("nights_billed")?,
                open_bill_id: row.try_get("open_bill_id")?,
            })
        })
        .collect::<Result<_, AppError>>()?;
    Ok(Stays {
        today: today.to_string(),
        stays,
    })
}

async fn lock_tx(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    expected_version: Option<i32>,
) -> Result<Locked, AppError> {
    optional_id(Some(id), "stay", MAX_ID_CHARS)?;
    let row = sqlx::query(
        "SELECT id, room_id, party_id, arrives_on, departs_on, nightly_rate, status, version
         FROM stays WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Stay not found."))?;
    let stay = Locked {
        id: row.try_get("id")?,
        room_id: row.try_get("room_id")?,
        party_id: row.try_get("party_id")?,
        arrives_on: row.try_get("arrives_on")?,
        departs_on: row.try_get("departs_on")?,
        nightly_rate: row.try_get("nightly_rate")?,
        status: row.try_get("status")?,
        version: row.try_get("version")?,
    };
    if expected_version.is_some_and(|version| version != stay.version) {
        return Err(changed());
    }
    Ok(stay)
}

/// Locks the room, so two people booking it wait for each other, and refuses
/// nights another stay holds. A guest who has not left holds today too.
async fn hold_room_tx(
    tx: &mut Transaction<'_, Postgres>,
    stay_id: &str,
    room_id: &str,
    arrives_on: NaiveDate,
    departs_on: NaiveDate,
    today: NaiveDate,
) -> Result<(), AppError> {
    sqlx::query("SELECT 1 FROM rooms WHERE id = $1 FOR UPDATE")
        .bind(room_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(room_not_found)?;
    let overlaps: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM stays
          WHERE room_id = $1 AND id <> $2 AND status IN ('booked', 'in_house')
            AND arrives_on < $4
            AND CASE status WHEN 'in_house' THEN GREATEST(departs_on, $5) ELSE departs_on END > $3)",
    )
    .bind(room_id)
    .bind(stay_id)
    .bind(arrives_on)
    .bind(departs_on)
    .bind(today)
    .fetch_one(&mut **tx)
    .await?;
    if overlaps { Err(taken()) } else { Ok(()) }
}

/// The rate must be the room's price unless this person may change prices.
async fn check_rate_tx(
    tx: &mut Transaction<'_, Postgres>,
    room_id: &str,
    rate: Decimal,
    may_change_price: bool,
) -> Result<(), AppError> {
    let price: Option<Decimal> = sqlx::query_scalar(
        "SELECT v.base_selling_price FROM rooms r JOIN variants v ON v.id = r.variant_id
          WHERE r.id = $1",
    )
    .bind(room_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(room_not_found)?;
    match price {
        Some(price) if price != rate && !may_change_price => Err(AppError::validation(
            "You can't change prices. Use the room's own price, or ask a manager to book it.",
        )),
        _ => Ok(()),
    }
}

async fn check_guest_tx(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
) -> Result<(), AppError> {
    let known: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM parties WHERE id = $1 AND is_customer AND is_active)",
    )
    .bind(party_id)
    .fetch_one(&mut **tx)
    .await?;
    if known {
        Ok(())
    } else {
        Err(AppError::validation(
            "Choose a customer who is not archived.",
        ))
    }
}

pub async fn book(
    pool: &PgPool,
    actor_id: &str,
    may_change_price: bool,
    write: StayWrite,
) -> Result<(), AppError> {
    let checked = check(&write)?;
    let id = write
        .id
        .as_deref()
        .filter(|id| !id.trim().is_empty())
        .ok_or_else(|| AppError::validation("Reload and try again."))?;
    optional_id(Some(id), "stay", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    capabilities::require(&mut tx, Capability::Rooms).await?;
    let today = shop_today_tx(&mut tx).await?;
    // The room's lock also makes a double tap wait, then find its stay.
    sqlx::query("SELECT 1 FROM rooms WHERE id = $1 FOR UPDATE")
        .bind(&write.room_id)
        .execute(&mut *tx)
        .await?;
    let saved: Option<String> =
        sqlx::query_scalar("SELECT created_by_user_id FROM stays WHERE id = $1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    if let Some(by) = saved {
        return if by == actor_id {
            Ok(())
        } else {
            Err(AppError::idempotency_mismatch())
        };
    }
    if write.arrives_on < today {
        return Err(AppError::validation("Choose an arrival from today on."));
    }
    hold_room_tx(
        &mut tx,
        id,
        &write.room_id,
        write.arrives_on,
        write.departs_on,
        today,
    )
    .await?;
    check_rate_tx(&mut tx, &write.room_id, checked.rate, may_change_price).await?;
    check_guest_tx(&mut tx, &write.party_id).await?;
    sqlx::query(
        "INSERT INTO stays (id, room_id, party_id, arrives_on, departs_on, nightly_rate, guests,
                            nationality, note, created_by_user_id, updated_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)",
    )
    .bind(id)
    .bind(&write.room_id)
    .bind(&write.party_id)
    .bind(write.arrives_on)
    .bind(write.departs_on)
    .bind(checked.rate)
    .bind(write.guests)
    .bind(&checked.nationality)
    .bind(&checked.note)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor_id,
        "stay.book",
        id,
        json!({"room_id": write.room_id, "arrives_on": write.arrives_on, "departs_on": write.departs_on}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Changes a booking, or the room, rate or departure of a guest in the house.
pub async fn change(
    pool: &PgPool,
    actor_id: &str,
    may_change_price: bool,
    id: &str,
    write: StayWrite,
) -> Result<(), AppError> {
    let checked = check(&write)?;
    let mut tx = pool.begin().await?;
    capabilities::require(&mut tx, Capability::Rooms).await?;
    let today = shop_today_tx(&mut tx).await?;
    let mut stay = lock_tx(&mut tx, id, write.expected_version).await?;
    match stay.status.as_str() {
        "booked" => {
            if write.arrives_on < today && write.arrives_on != stay.arrives_on {
                return Err(AppError::validation("Choose an arrival from today on."));
            }
        }
        "in_house" => {
            if write.arrives_on != stay.arrives_on {
                return Err(AppError::validation(
                    "The guest has arrived, so the arrival stays as it is.",
                ));
            }
        }
        _ => return Err(AppError::conflict("This stay is over.")),
    }
    hold_room_tx(
        &mut tx,
        id,
        &write.room_id,
        write.arrives_on,
        write.departs_on,
        today,
    )
    .await?;
    if checked.rate != stay.nightly_rate || write.room_id != stay.room_id {
        check_rate_tx(&mut tx, &write.room_id, checked.rate, may_change_price).await?;
    }
    if write.party_id != stay.party_id {
        check_guest_tx(&mut tx, &write.party_id).await?;
    }
    if stay.status == "in_house" && write.room_id != stay.room_id {
        refuse_out_of_use_tx(&mut tx, &write.room_id).await?;
        dirty_tx(&mut tx, &stay.room_id).await?;
    }
    sqlx::query(
        "UPDATE stays SET room_id = $2, party_id = $3, arrives_on = $4, departs_on = $5,
                nightly_rate = $6, guests = $7, nationality = $8, note = $9,
                version = version + 1, updated_by_user_id = $10, updated_at = clock_timestamp()
         WHERE id = $1",
    )
    .bind(id)
    .bind(&write.room_id)
    .bind(&write.party_id)
    .bind(write.arrives_on)
    .bind(write.departs_on)
    .bind(checked.rate)
    .bind(write.guests)
    .bind(&checked.nationality)
    .bind(&checked.note)
    .bind(actor_id)
    .execute(&mut *tx)
    .await
    .map_err(map_write_error)?;
    let in_house = stay.status == "in_house";
    let same_bill = write.room_id == stay.room_id
        && checked.rate == stay.nightly_rate
        && write.departs_on == stay.departs_on
        && write.party_id == stay.party_id;
    stay.room_id = write.room_id;
    let guest_was = std::mem::replace(&mut stay.party_id, write.party_id);
    stay.departs_on = write.departs_on;
    stay.nightly_rate = checked.rate;
    if in_house && !same_bill {
        sync_bill_tx(&mut tx, actor_id, &stay, stay.departs_on, Some(&guest_was)).await?;
    }
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor_id,
        "stay.change",
        id,
        json!({"room_id": stay.room_id, "arrives_on": write.arrives_on, "departs_on": write.departs_on}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

fn map_write_error(error: sqlx::Error) -> AppError {
    if let sqlx::Error::Database(database) = &error
        && database.constraint() == Some("stays_one_guest_per_room")
    {
        return AppError::conflict("Another guest is still in this room. Check them out first.");
    }
    error.into()
}

async fn refuse_out_of_use_tx(
    tx: &mut Transaction<'_, Postgres>,
    room_id: &str,
) -> Result<(), AppError> {
    let status: String = sqlx::query_scalar("SELECT housekeeping FROM rooms WHERE id = $1")
        .bind(room_id)
        .fetch_one(&mut **tx)
        .await?;
    if status == "out_of_use" {
        return Err(AppError::conflict(
            "This room is out of use. Choose another room.",
        ));
    }
    Ok(())
}

async fn dirty_tx(tx: &mut Transaction<'_, Postgres>, room_id: &str) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE rooms SET housekeeping = 'dirty', updated_at = clock_timestamp()
         WHERE id = $1 AND housekeeping = 'clean'",
    )
    .bind(room_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Moves a stay on: in, out, cancelled or a no-show. Answers the bill to
/// complete, when there is one.
pub async fn move_stay(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: StayMoveRequest,
) -> Result<Option<String>, AppError> {
    let mut tx = pool.begin().await?;
    capabilities::require(&mut tx, Capability::Rooms).await?;
    let today = shop_today_tx(&mut tx).await?;
    let mut stay = lock_tx(&mut tx, id, Some(request.expected_version)).await?;
    let (status, action) = match (stay.status.as_str(), request.change) {
        ("booked", StayMove::CheckIn) => ("in_house", "stay.check_in"),
        ("in_house", StayMove::CheckOut { .. }) => ("checked_out", "stay.check_out"),
        ("booked" | "in_house", StayMove::Cancel) => ("cancelled", "stay.cancel"),
        ("booked", StayMove::NoShow) => ("no_show", "stay.no_show"),
        _ => return Err(changed()),
    };
    match request.change {
        StayMove::CheckIn => {
            if today < stay.arrives_on || today >= stay.departs_on {
                return Err(AppError::validation(
                    "Today is not one of the nights booked. Change the dates first.",
                ));
            }
            refuse_out_of_use_tx(&mut tx, &stay.room_id).await?;
        }
        StayMove::CheckOut { charge } => {
            stay.departs_on = departure(charge, stay.arrives_on, stay.departs_on, today)?;
        }
        StayMove::NoShow if today < stay.arrives_on => {
            return Err(AppError::validation(
                "The guest is not due yet. Cancel the booking instead.",
            ));
        }
        StayMove::Cancel if stay.status == "in_house" => {
            // The bill first: a sale taking its payment holds it, and the
            // nights it bills count only once it is done.
            open_bill_tx(&mut tx, id).await?;
            if nights_billed_tx(&mut tx, id).await? > 0 {
                return Err(AppError::conflict(
                    "Nights of this stay are already paid. Check the guest out instead.",
                ));
            }
            discard_bill_tx(&mut tx, actor_id, id).await?;
            dirty_tx(&mut tx, &stay.room_id).await?;
        }
        _ => {}
    }
    sqlx::query(
        "UPDATE stays SET status = $2, departs_on = $3, version = version + 1,
                updated_by_user_id = $4, updated_at = clock_timestamp()
         WHERE id = $1",
    )
    .bind(id)
    .bind(status)
    .bind(stay.departs_on)
    .bind(actor_id)
    .execute(&mut *tx)
    .await
    .map_err(map_write_error)?;
    let bill = match request.change {
        StayMove::CheckIn => sync_bill_tx(&mut tx, actor_id, &stay, stay.departs_on, None).await?,
        StayMove::CheckOut { .. } => {
            dirty_tx(&mut tx, &stay.room_id).await?;
            sync_bill_tx(&mut tx, actor_id, &stay, stay.departs_on, None).await?
        }
        StayMove::Cancel | StayMove::NoShow => None,
    };
    audit_tx(&mut tx, AUDIT_ENTITY, actor_id, action, id, json!({})).await?;
    tx.commit().await?;
    Ok(bill)
}

/// The departure a check-out today leaves: a guest who stayed on past the
/// booking owes those nights either way.
fn departure(
    charge: ChargedNights,
    arrives_on: NaiveDate,
    departs_on: NaiveDate,
    today: NaiveDate,
) -> Result<NaiveDate, AppError> {
    let first = arrives_on + Days::new(1);
    let departs_on = match charge {
        ChargedNights::Stayed => today.max(first),
        ChargedNights::Booked => today.max(departs_on),
    };
    if (departs_on - arrives_on).num_days() > NIGHTS_MAX {
        return Err(AppError::validation(format!(
            "A stay can be at most {NIGHTS_MAX} nights."
        )));
    }
    Ok(departs_on)
}

/// Opens or brings up to date the bill of a guest in the house, or of one who
/// left without paying, and answers the held cart to complete in Sell.
pub async fn open_bill(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    through: BillThrough,
) -> Result<String, AppError> {
    let mut tx = pool.begin().await?;
    capabilities::require(&mut tx, Capability::Rooms).await?;
    let today = shop_today_tx(&mut tx).await?;
    let stay = lock_tx(&mut tx, id, None).await?;
    let until = match (stay.status.as_str(), through) {
        ("in_house", BillThrough::Today) => today.max(stay.arrives_on + Days::new(1)),
        ("in_house", BillThrough::Departure) => today.max(stay.departs_on),
        ("checked_out", _) => stay.departs_on,
        _ => {
            return Err(AppError::conflict(
                "Only a guest who has checked in has a bill.",
            ));
        }
    };
    let bill = sync_bill_tx(&mut tx, actor_id, &stay, until, None).await?;
    // Nothing to bill leaves everything as it was.
    let bill =
        bill.ok_or_else(|| AppError::conflict("Every night up to then is already billed."))?;
    tx.commit().await?;
    Ok(bill)
}

async fn nights_billed_tx(
    tx: &mut Transaction<'_, Postgres>,
    stay_id: &str,
) -> Result<i64, AppError> {
    Ok(
        sqlx::query_scalar(concat!("SELECT ", nights_billed_sql!("$1")))
            .bind(stay_id)
            .fetch_one(&mut **tx)
            .await?,
    )
}

/// The stay's open bill, locked: its held cart, version and content, and the
/// item its nights are sold as.
async fn open_bill_tx(
    tx: &mut Transaction<'_, Postgres>,
    stay_id: &str,
) -> Result<Option<(String, i32, PosHeldCartContent, String)>, AppError> {
    sqlx::query(
        "SELECT h.id, h.version, h.content, sb.variant_id FROM pos_held_carts h
          JOIN stay_bills sb ON sb.held_cart_id = h.id
         WHERE sb.stay_id = $1 AND h.status = 'open' FOR UPDATE OF h",
    )
    .bind(stay_id)
    .fetch_optional(&mut **tx)
    .await?
    .map(|row| {
        Ok((
            row.try_get("id")?,
            row.try_get("version")?,
            serde_json::from_value(row.try_get("content")?).map_err(|_| AppError::internal())?,
            row.try_get("variant_id")?,
        ))
    })
    .transpose()
}

/// Puts the nights up to `until` that no sale has billed on the stay's open
/// bill, opening one when there is none, and leaves everything else on it. A
/// bill still in the name of `guest_was` moves to the stay's guest.
async fn sync_bill_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    stay: &Locked,
    until: NaiveDate,
    guest_was: Option<&str>,
) -> Result<Option<String>, AppError> {
    // Locks the bill before counting its nights: a sale taking its payment
    // holds it, and the nights that sale bills count only once it is done.
    let open_bill = open_bill_tx(tx, &stay.id).await?;
    let nights = (until - stay.arrives_on).num_days() - nights_billed_tx(tx, &stay.id).await?;
    let (variant_id, room): (String, String) =
        sqlx::query_as("SELECT variant_id, label FROM rooms WHERE id = $1")
            .bind(&stay.room_id)
            .fetch_one(&mut **tx)
            .await?;
    let actor = HeldCartActor {
        user_id: actor_id,
        sees_all: true,
    };
    let Some((cart_id, version, mut content, sold_as)) = open_bill else {
        if nights <= 0 {
            return Ok(None);
        }
        let mut content = PosHeldCartContent {
            schema_version: 1,
            party_id: Some(stay.party_id.clone()),
            memo: Some(format!("Room {room}")),
            ..PosHeldCartContent::default()
        };
        set_nights(
            &mut content,
            &variant_id,
            &variant_id,
            nights,
            stay.nightly_rate,
        );
        let facts = validate_content(&content)?;
        let cart_id = new_id();
        sqlx::query(
            "INSERT INTO pos_held_carts
                (id, status, version, party_id, content, line_count, estimated_gross,
                 created_by_user_id, updated_by_user_id, idempotency_key, payload_hash)
             VALUES ($1, 'open', 1, $2, $3, $4, $5, $6, $6, $1, $7)",
        )
        .bind(&cart_id)
        .bind(&stay.party_id)
        .bind(serde_json::to_value(&content).map_err(|_| AppError::internal())?)
        .bind(facts.line_count)
        .bind(facts.estimated_gross)
        .bind(actor_id)
        .bind(content_payload_hash(&content)?)
        .execute(&mut **tx)
        .await?;
        sqlx::query(
            "INSERT INTO stay_bills (held_cart_id, stay_id, variant_id) VALUES ($1, $2, $3)",
        )
        .bind(&cart_id)
        .bind(&stay.id)
        .bind(&variant_id)
        .execute(&mut **tx)
        .await?;
        return Ok(Some(cart_id));
    };
    let before = content.clone();
    if guest_was.is_some() && content.party_id.as_deref() == guest_was {
        content.party_id = Some(stay.party_id.clone());
    }
    set_nights(
        &mut content,
        &sold_as,
        &variant_id,
        nights,
        stay.nightly_rate,
    );
    if content.lines.is_empty() {
        discard_bill_tx(tx, actor_id, &stay.id).await?;
        return Ok(None);
    }
    if sold_as != variant_id {
        sqlx::query("UPDATE stay_bills SET variant_id = $2 WHERE held_cart_id = $1")
            .bind(&cart_id)
            .bind(&variant_id)
            .execute(&mut **tx)
            .await?;
    }
    if content != before {
        save_tx(tx, actor, &cart_id, version, &content, None).await?;
    }
    Ok(Some(cart_id))
}

/// Replaces the nights on a bill, first on it; none takes them off.
fn set_nights(
    content: &mut PosHeldCartContent,
    sold_as: &str,
    variant_id: &str,
    nights: i64,
    rate: Decimal,
) {
    let on_bill = content.lines.iter().position(|line| {
        line.client_line_id == NIGHTS_LINE || line.variant_id.as_deref() == Some(sold_as)
    });
    if nights <= 0 {
        if let Some(index) = on_bill {
            content.lines.remove(index);
        }
        return;
    }
    let index = on_bill.unwrap_or_else(|| {
        content.lines.insert(
            0,
            PosHeldCartLine {
                client_line_id: NIGHTS_LINE.into(),
                kind: "accessory".into(),
                device_id: None,
                variant_id: None,
                service_id: None,
                quantity: None,
                unit_price: String::new(),
                pack_version_id: None,
                discount_amount: None,
                discount_percent: None,
                note: None,
                options: None,
            },
        );
        0
    });
    let line = &mut content.lines[index];
    line.variant_id = Some(variant_id.to_owned());
    line.quantity = Some(nights.to_string());
    line.unit_price = money_string(rate);
}

async fn discard_bill_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    stay_id: &str,
) -> Result<(), AppError> {
    let Some((cart_id, version, ..)) = open_bill_tx(tx, stay_id).await? else {
        return Ok(());
    };
    super::pos_held_carts::discard_open_tx(
        tx,
        HeldCartActor {
            user_id: actor_id,
            sees_all: true,
        },
        &cart_id,
        version,
    )
    .await
}

/// Refuses throwing away a guest's bill from the list of open orders.
pub(super) async fn refuse_guest_bill_tx(
    tx: &mut Transaction<'_, Postgres>,
    held_cart_id: &str,
) -> Result<(), AppError> {
    let room: Option<String> = sqlx::query_scalar(
        "SELECT r.label FROM stay_bills sb JOIN stays s ON s.id = sb.stay_id
           JOIN rooms r ON r.id = s.room_id WHERE sb.held_cart_id = $1",
    )
    .bind(held_cart_id)
    .fetch_optional(&mut **tx)
    .await?;
    match room {
        Some(room) => Err(AppError::conflict(format!(
            "This is the bill of the guest in room {room}. Change the stay on Front desk instead."
        ))),
        None => Ok(()),
    }
}

/// A guest's nights stay on the guest's own bill, which is how they are counted.
pub(super) async fn refuse_moving_nights_tx(
    tx: &mut Transaction<'_, Postgres>,
    held_cart_id: &str,
    items: Vec<&str>,
) -> Result<(), AppError> {
    let nights: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM stay_bills
          WHERE held_cart_id = $1 AND variant_id = ANY($2))",
    )
    .bind(held_cart_id)
    .bind(items)
    .fetch_one(&mut **tx)
    .await?;
    if nights {
        return Err(AppError::conflict(
            "The nights stay on this guest's own bill. Move the other items instead.",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, day).unwrap()
    }

    #[test]
    fn a_check_out_charges_what_staff_chose_and_never_less_than_stayed() {
        let left = |charge, today| departure(charge, day(10), day(14), day(today)).unwrap();
        use ChargedNights::{Booked, Stayed};
        assert_eq!(left(Stayed, 10), day(11), "at least one night");
        assert_eq!(left(Stayed, 12), day(12));
        assert_eq!(left(Booked, 12), day(14));
        assert_eq!(left(Stayed, 16), day(16));
        assert_eq!(left(Booked, 16), day(16), "stayed on");
    }

    #[test]
    fn nights_lead_the_bill_and_leave_the_rest() {
        let mut content = PosHeldCartContent {
            schema_version: 1,
            ..PosHeldCartContent::default()
        };
        set_nights(&mut content, "deluxe", "deluxe", 3, Decimal::new(25000, 2));
        assert_eq!(content.lines.len(), 1);
        let mut extra = content.lines[0].clone();
        extra.client_line_id = "extra".into();
        extra.variant_id = Some("water".into());
        content.lines.push(extra);
        set_nights(&mut content, "deluxe", "suite", 2, Decimal::new(40000, 2));
        assert_eq!(content.lines[0].variant_id.as_deref(), Some("suite"));
        assert_eq!(content.lines[0].quantity.as_deref(), Some("2"));
        assert_eq!(content.lines[0].unit_price, "400.00");
        set_nights(&mut content, "suite", "suite", 0, Decimal::ONE);
        assert_eq!(content.lines.len(), 1);
        assert_eq!(content.lines[0].variant_id.as_deref(), Some("water"));
    }
}
