//! Moving items between open orders (migration 0129). One action covers
//! moving, splitting and merging: the chosen items leave one order and join
//! another or a new one. An order left with nothing is closed. Nothing is
//! posted, and what the kitchen already has follows the items.
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

use super::item_options::options_key;
use super::kitchen::{self, SentLine};
use super::ledger::require_idempotency_key;
use super::pos_held_carts::{
    AUDIT_ENTITY, HeldCartActor, PosHeldCartContent, PosHeldCartLine, PosHeldCartView,
    content_payload_hash, held_cart_changed, load_view_tx, lock_open_held_cart_tx, map_write_error,
    stop_sent_tx, table_service_on_tx, validate_content,
};
use super::working_state::{MAX_ID_CHARS, audit_tx, optional_id, optional_quantity};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MoveLine {
    pub client_line_id: String,
    /// How many of them; the whole line when left out.
    #[serde(default)]
    pub quantity: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MoveTarget {
    Order {
        held_cart_id: String,
        expected_version: i32,
    },
    New {
        idempotency_key: String,
        /// The first order's own table when left out.
        #[serde(default)]
        table_label: Option<String>,
    },
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MoveItems {
    pub expected_version: i32,
    pub lines: Vec<MoveLine>,
    pub to: MoveTarget,
}

#[derive(Debug, Serialize)]
pub struct MovedItems {
    /// `discarded` when every item left it.
    pub from: PosHeldCartView,
    pub to: PosHeldCartView,
}

/// One line as it moves.
struct Moving {
    from_line_id: String,
    line: PosHeldCartLine,
    quantity: Option<Decimal>,
    /// How much of it the kitchen already has, in its own words.
    sent: Option<(Decimal, SentLine)>,
}

fn is_amount(value: Option<&str>) -> bool {
    value
        .and_then(|value| value.parse::<Decimal>().ok())
        .is_some_and(|value| !value.is_zero())
}

/// Splits `lines` into what stays and what moves. Of a line that splits, what
/// the kitchen does not have yet moves first, so neither order is told to
/// make or stop anything.
fn split_lines(
    lines: Vec<PosHeldCartLine>,
    chosen: &[MoveLine],
    sent: &[SentLine],
) -> Result<(Vec<PosHeldCartLine>, Vec<Moving>), AppError> {
    if chosen.is_empty() {
        return Err(AppError::validation("Choose the items to move."));
    }
    let mut picked = std::collections::HashMap::new();
    for choice in chosen {
        if picked
            .insert(choice.client_line_id.as_str(), choice)
            .is_some()
        {
            return Err(AppError::validation("Choose each item once."));
        }
    }
    let mut staying = Vec::new();
    let mut moving = Vec::new();
    for line in lines {
        let Some(choice) = picked.remove(line.client_line_id.as_str()) else {
            staying.push(line);
            continue;
        };
        let has = if line.kind == "accessory" {
            optional_quantity(line.quantity.as_deref())?
        } else {
            Some(Decimal::ONE)
        };
        let moved = match optional_quantity(choice.quantity.as_deref())? {
            None => has,
            Some(wanted) => {
                if wanted <= Decimal::ZERO || has.is_none_or(|has| wanted > has) {
                    return Err(AppError::validation("Choose a quantity this order has."));
                }
                Some(wanted)
            }
        };
        let rest = match (has, moved) {
            (Some(has), Some(moved)) => has - moved,
            _ => Decimal::ZERO,
        };
        if rest > Decimal::ZERO && is_amount(line.discount_amount.as_deref()) {
            return Err(AppError::validation(
                "An item with a money discount moves whole. Take the discount off first to move some of it.",
            ));
        }
        let key = options_key(line.options.as_deref().unwrap_or_default());
        let sent = sent
            .iter()
            .find(|sent| {
                sent.client_line_id.as_deref() == Some(line.client_line_id.as_str())
                    && sent.variant_id == line.variant_id
                    && sent.options_key == key
            })
            .and_then(|sent| {
                let quantity = (sent.quantity - rest)
                    .max(Decimal::ZERO)
                    .min(moved.unwrap_or_default());
                (quantity > Decimal::ZERO).then(|| (quantity, sent.clone()))
            });
        let from_line_id = line.client_line_id.clone();
        let mut gone = line.clone();
        if rest > Decimal::ZERO {
            gone.quantity = moved.map(|moved| moved.normalize().to_string());
            staying.push(PosHeldCartLine {
                quantity: Some(rest.normalize().to_string()),
                ..line
            });
        }
        moving.push(Moving {
            from_line_id,
            line: gone,
            quantity: moved,
            sent,
        });
    }
    if !picked.is_empty() {
        return Err(held_cart_changed());
    }
    Ok((staying, moving))
}

/// Adds the moving lines to `content`, giving a line whose id is taken a new one.
fn join_lines(content: &mut PosHeldCartContent, moving: &mut [Moving]) {
    for entry in moving {
        if content
            .lines
            .iter()
            .any(|line| line.client_line_id == entry.line.client_line_id)
        {
            entry.line.client_line_id = new_id();
        }
        content.lines.push(entry.line.clone());
    }
}

/// What a whole order carries besides its items, which a merge would lose.
fn check_merge(from: &PosHeldCartContent, to: &PosHeldCartContent) -> Result<(), AppError> {
    if is_amount(from.discount_amount.as_deref()) || is_amount(from.tip.as_deref()) {
        return Err(AppError::validation(
            "This order has a discount or a tip. Take it off before moving every item.",
        ));
    }
    if from.channel_id != to.channel_id {
        return Err(AppError::validation(
            "These orders come from different delivery channels.",
        ));
    }
    Ok(())
}

async fn content_tx(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<(PosHeldCartContent, Option<i32>), AppError> {
    let row = sqlx::query("SELECT content, order_number FROM pos_held_carts WHERE id = $1")
        .bind(id)
        .fetch_one(&mut **tx)
        .await?;
    let content =
        serde_json::from_value(row.try_get("content")?).map_err(|_| AppError::internal())?;
    Ok((content, row.try_get("order_number")?))
}

/// Saves an order's items as its next version, with a number when it needs one.
pub(super) async fn save_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: HeldCartActor<'_>,
    id: &str,
    version: i32,
    content: &PosHeldCartContent,
    number: Option<(i32, chrono::NaiveDate)>,
) -> Result<(), AppError> {
    let facts = validate_content(content)?;
    let saved = sqlx::query(
        "UPDATE pos_held_carts
         SET content = $3, party_id = $4, line_count = $5, estimated_gross = $6,
             updated_by_user_id = $7,
             order_number = COALESCE(order_number, $8),
             order_business_date = COALESCE(order_business_date, $9),
             kitchen_sent_at = CASE WHEN $8::integer IS NULL THEN kitchen_sent_at
                                    ELSE COALESCE(kitchen_sent_at, clock_timestamp()) END,
             version = version + 1,
             updated_at = GREATEST(clock_timestamp(), updated_at)
         WHERE id = $1 AND status = 'open' AND version = $2",
    )
    .bind(id)
    .bind(version)
    .bind(serde_json::to_value(content).map_err(|_| AppError::internal())?)
    .bind(&content.party_id)
    .bind(facts.line_count)
    .bind(facts.estimated_gross)
    .bind(actor.user_id)
    .bind(number.map(|(number, _)| number))
    .bind(number.map(|(_, date)| date))
    .execute(&mut **tx)
    .await
    .map_err(map_write_error)?;
    if saved.rows_affected() != 1 {
        return Err(held_cart_changed());
    }
    Ok(())
}

async fn next_number_tx(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<(i32, chrono::NaiveDate), AppError> {
    let today = kitchen::shop_today_tx(tx).await?;
    Ok((kitchen::next_order_number_tx(tx, today).await?, today))
}

/// The new order a retried split already made, or `None` the first time.
async fn made_before_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: HeldCartActor<'_>,
    key: &str,
    from: &str,
) -> Result<Option<String>, AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("pos-held-cart:{}:{key}", actor.user_id))
        .execute(&mut **tx)
        .await?;
    let made: Option<(String, bool)> = sqlx::query_as(
        "SELECT h.id, EXISTS (SELECT 1 FROM held_order_moved_items m
                              WHERE m.to_held_cart_id = h.id AND m.from_held_cart_id = $3)
         FROM pos_held_carts h WHERE h.created_by_user_id = $1 AND h.idempotency_key = $2",
    )
    .bind(actor.user_id)
    .bind(key)
    .bind(from)
    .fetch_optional(&mut **tx)
    .await?;
    match made {
        Some((_, false)) => Err(AppError::idempotency_mismatch()),
        Some((id, true)) => Ok(Some(id)),
        None => Ok(None),
    }
}

/// Moves items from order `from_id` to another order, or to a new one that
/// takes its own number once the kitchen has any of them.
pub async fn move_held_items(
    pool: &PgPool,
    actor: HeldCartActor<'_>,
    from_id: &str,
    request: MoveItems,
) -> Result<MovedItems, AppError> {
    optional_id(Some(from_id), "held_sale_id", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    if !table_service_on_tx(&mut tx).await? {
        return Err(AppError::validation(
            "Turn on Tables and kitchen tickets in Settings to move items between orders.",
        ));
    }
    let to_id = match &request.to {
        MoveTarget::Order {
            held_cart_id,
            expected_version,
        } => {
            if held_cart_id == from_id {
                return Err(AppError::validation("Choose another order."));
            }
            // Always in the same order, so two people swapping items never
            // wait for each other.
            let mut orders = [
                (from_id, request.expected_version),
                (held_cart_id.as_str(), *expected_version),
            ];
            orders.sort_unstable();
            for (id, version) in orders {
                lock_open_held_cart_tx(&mut tx, actor, id, version).await?;
            }
            held_cart_id.clone()
        }
        MoveTarget::New {
            idempotency_key, ..
        } => {
            require_idempotency_key(idempotency_key)?;
            optional_id(Some(idempotency_key), "idempotency_key", 80)?;
            if let Some(made) = made_before_tx(&mut tx, actor, idempotency_key, from_id).await? {
                let moved = MovedItems {
                    from: load_view_tx(&mut tx, actor, from_id).await?,
                    to: load_view_tx(&mut tx, actor, &made).await?,
                };
                tx.commit().await?;
                return Ok(moved);
            }
            lock_open_held_cart_tx(&mut tx, actor, from_id, request.expected_version).await?;
            new_id()
        }
    };
    let (mut from, _) = content_tx(&mut tx, from_id).await?;
    let sent = kitchen::sent_lines_tx(&mut tx, from_id).await?;
    let (staying, mut moving) =
        split_lines(std::mem::take(&mut from.lines), &request.lines, &sent)?;
    let moved_items = moving
        .iter()
        .filter_map(|entry| entry.line.variant_id.as_deref());
    super::hotel_stays::refuse_moving_nights_tx(&mut tx, from_id, moved_items.collect()).await?;
    let kitchen_has_some = moving.iter().any(|entry| entry.sent.is_some());
    let from_version = request.expected_version + 1;

    match &request.to {
        MoveTarget::Order {
            expected_version, ..
        } => {
            let (mut to, number) = content_tx(&mut tx, &to_id).await?;
            if staying.is_empty() {
                check_merge(&from, &to)?;
                to.party_id = to.party_id.or_else(|| from.party_id.clone());
            }
            join_lines(&mut to, &mut moving);
            let number = if kitchen_has_some && number.is_none() {
                Some(next_number_tx(&mut tx).await?)
            } else {
                None
            };
            save_tx(&mut tx, actor, &to_id, *expected_version, &to, number).await?;
        }
        MoveTarget::New {
            idempotency_key,
            table_label,
        } => {
            if staying.is_empty() {
                return Err(AppError::validation(
                    "Leave at least one item, or change this order's table instead.",
                ));
            }
            let dine_in = matches!(from.order_type.as_deref(), None | Some("dine_in"));
            let mut to = PosHeldCartContent {
                schema_version: 1,
                party_id: from.party_id.clone(),
                warranty_policy_id: from.warranty_policy_id.clone(),
                order_type: from.order_type.clone(),
                table_label: table_label
                    .as_deref()
                    .map(str::trim)
                    .filter(|label| !label.is_empty())
                    .map(str::to_owned)
                    .or_else(|| from.table_label.clone())
                    .filter(|_| dine_in),
                channel_id: from.channel_id.clone(),
                service_charge_off: from.service_charge_off,
                ..PosHeldCartContent::default()
            };
            join_lines(&mut to, &mut moving);
            let facts = validate_content(&to)?;
            let number = if kitchen_has_some {
                Some(next_number_tx(&mut tx).await?)
            } else {
                None
            };
            sqlx::query(
                "INSERT INTO pos_held_carts
                    (id,status,version,party_id,content,line_count,estimated_gross,
                     created_by_user_id,updated_by_user_id,idempotency_key,payload_hash,
                     order_type,table_label,order_number,order_business_date,kitchen_sent_at)
                 VALUES ($1,'open',1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,
                         CASE WHEN $11::integer IS NOT NULL THEN clock_timestamp() END)",
            )
            .bind(&to_id)
            .bind(&to.party_id)
            .bind(serde_json::to_value(&to).map_err(|_| AppError::internal())?)
            .bind(facts.line_count)
            .bind(facts.estimated_gross)
            .bind(actor.user_id)
            .bind(idempotency_key)
            .bind(content_payload_hash(&to)?)
            .bind(&facts.order_type)
            .bind(&facts.table_label)
            .bind(number.map(|(number, _)| number))
            .bind(number.map(|(_, date)| date))
            .execute(&mut *tx)
            .await
            .map_err(map_write_error)?;
        }
    }
    record_tx(&mut tx, actor, from_id, from_version, &to_id, &moving).await?;
    let emptied = staying.is_empty();
    if emptied {
        close_emptied_tx(&mut tx, actor, from_id, request.expected_version).await?;
    } else {
        from.lines = staying;
        save_tx(
            &mut tx,
            actor,
            from_id,
            request.expected_version,
            &from,
            None,
        )
        .await?;
    }
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor.user_id,
        "pos_held_cart.move_items",
        from_id,
        json!({"version": from_version, "to": to_id, "lines": moving.len(), "emptied": emptied}),
    )
    .await?;
    let moved = MovedItems {
        from: load_view_tx(&mut tx, actor, from_id).await?,
        to: load_view_tx(&mut tx, actor, &to_id).await?,
    };
    tx.commit().await?;
    Ok(moved)
}

async fn record_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: HeldCartActor<'_>,
    from_id: &str,
    from_version: i32,
    to_id: &str,
    moving: &[Moving],
) -> Result<(), AppError> {
    let move_id = new_id();
    for (position, entry) in moving.iter().enumerate() {
        let sent = entry.sent.as_ref();
        sqlx::query(
            "INSERT INTO held_order_moved_items
                (move_id, position, from_held_cart_id, from_version, to_held_cart_id,
                 from_client_line_id, to_client_line_id, variant_id, quantity, sent_quantity,
                 label, local_label, options, options_key, note, moved_by_user_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)",
        )
        .bind(&move_id)
        .bind(i32::try_from(position).map_err(|_| AppError::internal())?)
        .bind(from_id)
        .bind(from_version)
        .bind(to_id)
        .bind(&entry.from_line_id)
        .bind(&entry.line.client_line_id)
        .bind(&entry.line.variant_id)
        .bind(entry.quantity.filter(|quantity| *quantity > Decimal::ZERO))
        .bind(sent.map_or(Decimal::ZERO, |(quantity, _)| *quantity))
        .bind(sent.map_or("", |(_, line)| line.label.as_str()))
        .bind(sent.and_then(|(_, line)| line.local_label.as_deref()))
        .bind(sent.map_or("", |(_, line)| line.options.as_str()))
        .bind(sent.map_or("", |(_, line)| line.options_key.as_str()))
        .bind(sent.map_or("", |(_, line)| line.note.as_str()))
        .bind(actor.user_id)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Closes an order whose every item moved. It keeps the items it last held,
/// and the kitchen stops only what was taken off it before the move.
async fn close_emptied_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: HeldCartActor<'_>,
    id: &str,
    version: i32,
) -> Result<(), AppError> {
    super::hotel_stays::refuse_guest_bill_tx(tx, id).await?;
    let closed = sqlx::query(
        "UPDATE pos_held_carts
         SET status = 'discarded', version = version + 1, updated_by_user_id = $2,
             updated_at = GREATEST(clock_timestamp(), updated_at),
             discarded_by_user_id = $2, discarded_at = clock_timestamp()
         WHERE id = $1 AND status = 'open' AND version = $3",
    )
    .bind(id)
    .bind(actor.user_id)
    .bind(version)
    .execute(&mut **tx)
    .await?;
    if closed.rows_affected() != 1 {
        return Err(held_cart_changed());
    }
    stop_sent_tx(tx, actor, id, version + 1).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(id: &str, quantity: &str) -> PosHeldCartLine {
        serde_json::from_value(json!({
            "client_line_id": id, "kind": "accessory", "variant_id": "burger",
            "quantity": quantity, "unit_price": "10.00"
        }))
        .unwrap()
    }

    fn sent(id: &str, quantity: i64) -> SentLine {
        SentLine {
            client_line_id: Some(id.into()),
            variant_id: Some("burger".into()),
            options_key: String::new(),
            label: "Burger".into(),
            local_label: None,
            options: String::new(),
            quantity: Decimal::from(quantity),
            note: String::new(),
        }
    }

    fn take(id: &str, quantity: Option<&str>) -> MoveLine {
        MoveLine {
            client_line_id: id.into(),
            quantity: quantity.map(str::to_owned),
        }
    }

    /// (held, sent, moved) -> how much of what moved the kitchen has.
    fn sent_that_moves(held: &str, has: i64, moved: &str) -> Decimal {
        let (_, moving) = split_lines(
            vec![line("l", held)],
            &[take("l", Some(moved))],
            &[sent("l", has)],
        )
        .unwrap();
        moving[0].sent.as_ref().map_or(Decimal::ZERO, |sent| sent.0)
    }

    #[test]
    fn what_the_kitchen_lacks_moves_first() {
        assert_eq!(sent_that_moves("5", 3, "2"), Decimal::ZERO);
        assert_eq!(sent_that_moves("5", 3, "4"), Decimal::from(2));
        assert_eq!(sent_that_moves("5", 5, "5"), Decimal::from(5));
        assert_eq!(sent_that_moves("5", 0, "5"), Decimal::ZERO);
        // Two of five were taken off but not sent yet: they stay to be stopped.
        assert_eq!(sent_that_moves("3", 5, "3"), Decimal::from(3));
    }

    #[test]
    fn lines_split_and_stay_whole() {
        let (staying, moving) = split_lines(
            vec![line("a", "3"), line("b", "1")],
            &[take("a", Some("2")), take("b", None)],
            &[],
        )
        .unwrap();
        assert_eq!(staying.len(), 1);
        assert_eq!(staying[0].quantity.as_deref(), Some("1"));
        assert_eq!(moving[0].line.quantity.as_deref(), Some("2"));
        assert_eq!(moving[1].line.quantity.as_deref(), Some("1"));
        for refused in [Some("0"), Some("4"), Some("-1")] {
            assert!(split_lines(vec![line("a", "3")], &[take("a", refused)], &[]).is_err());
        }
        assert!(split_lines(vec![line("a", "3")], &[], &[]).is_err());
        assert!(split_lines(vec![line("a", "3")], &[take("z", None)], &[]).is_err());
        let discounted = PosHeldCartLine {
            discount_amount: Some("5.00".into()),
            ..line("a", "3")
        };
        assert!(split_lines(vec![discounted.clone()], &[take("a", Some("1"))], &[]).is_err());
        assert!(split_lines(vec![discounted], &[take("a", Some("3"))], &[]).is_ok());
    }

    #[test]
    fn a_taken_line_id_gets_a_new_one() {
        let mut content = PosHeldCartContent {
            schema_version: 1,
            lines: vec![line("a", "1")],
            ..PosHeldCartContent::default()
        };
        let (_, mut moving) = split_lines(vec![line("a", "2")], &[take("a", None)], &[]).unwrap();
        join_lines(&mut content, &mut moving);
        assert_ne!(content.lines[1].client_line_id, "a");
        assert_eq!(
            moving[0].line.client_line_id,
            content.lines[1].client_line_id
        );
        assert_eq!(moving[0].from_line_id, "a");
    }
}
