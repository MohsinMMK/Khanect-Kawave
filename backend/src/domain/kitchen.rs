//! Kitchen tickets (migration 0121, café step P3). A held order sent to the
//! kitchen, and a table-service sale when it posts, get one ticket per
//! station with what the kitchen does not have yet: new lines, raised
//! quantities, changed notes, and stops for lines removed or reduced. Tickets
//! are working state: no ledger, stock or receipt reads them.
use std::collections::{HashMap, HashSet};

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

use super::item_options::options_key;
use super::working_state::{MAX_ID_CHARS, audit_tx, optional_id, timestamp};

pub const STATIONS: [&str; 3] = ["kitchen", "bar", "counter"];
const NOTE_MAX_CHARS: usize = 500;
const LABEL_MAX_CHARS: usize = 300;
const LOCAL_LABEL_MAX_CHARS: usize = 200;
const OPTIONS_MAX_CHARS: usize = 1000;

/// One kitchen item the order holds now.
#[derive(Debug, Clone, PartialEq)]
pub struct KitchenItem {
    /// The held cart's line id; `None` for a posting sale's lines.
    pub client_line_id: Option<String>,
    pub variant_id: String,
    pub option_ids: Vec<String>,
    pub quantity: Decimal,
    pub note: String,
}

/// What the kitchen already has for one line, from earlier tickets.
#[derive(Debug, Clone, PartialEq)]
pub struct SentLine {
    pub client_line_id: Option<String>,
    pub variant_id: Option<String>,
    pub options_key: String,
    pub label: String,
    pub local_label: Option<String>,
    pub options: String,
    pub quantity: Decimal,
    pub note: String,
}

/// One entry to put on a ticket. Label and options text are filled in from
/// the catalog for items, or carried from the earlier ticket for stops.
#[derive(Debug, Clone, PartialEq)]
pub struct KitchenChange {
    pub client_line_id: Option<String>,
    pub variant_id: Option<String>,
    pub option_ids: Vec<String>,
    pub options_key: String,
    /// Positive: make this many (more). Negative: stop. Zero: note changed.
    pub quantity: Decimal,
    pub note: String,
    pub added: bool,
    pub note_changed: bool,
    /// For a stop: the words the kitchen was given.
    pub sent: Option<(String, Option<String>, String)>,
}

type LineKey = (Option<String>, Option<String>, String);

fn item_key(item: &KitchenItem) -> LineKey {
    (
        item.client_line_id.clone(),
        Some(item.variant_id.clone()),
        options_key(&item.option_ids),
    )
}

fn sent_key(line: &SentLine) -> LineKey {
    (
        line.client_line_id.clone(),
        line.variant_id.clone(),
        line.options_key.clone(),
    )
}

/// What a held order's send must tell the kitchen. Lines are matched by the
/// held cart's line id, item and options, so changing an item's options stops
/// the old one and makes the new one. A changed note on a line the kitchen
/// has gets its own entry for the whole line.
pub fn held_changes(sent: &[SentLine], current: &[KitchenItem]) -> Vec<KitchenChange> {
    let mut before: Vec<Option<&SentLine>> = sent
        .iter()
        .map(|line| (line.quantity > Decimal::ZERO).then_some(line))
        .collect();
    let mut changes = Vec::new();
    for item in current.iter().filter(|item| item.quantity > Decimal::ZERO) {
        let key = item_key(item);
        let previous = before
            .iter_mut()
            .find(|slot| slot.is_some_and(|line| sent_key(line) == key))
            .and_then(Option::take);
        let previous_quantity = previous.map_or(Decimal::ZERO, |line| line.quantity);
        let quantity = item.quantity - previous_quantity;
        let note_changed = previous.is_some_and(|line| line.note != item.note);
        if !quantity.is_zero() {
            changes.push(KitchenChange {
                client_line_id: item.client_line_id.clone(),
                variant_id: Some(item.variant_id.clone()),
                option_ids: item.option_ids.clone(),
                options_key: key.2.clone(),
                quantity,
                note: match previous {
                    Some(line) if note_changed && quantity < Decimal::ZERO => line.note.clone(),
                    Some(_) if note_changed => String::new(),
                    _ => item.note.clone(),
                },
                added: previous.is_none(),
                note_changed: false,
                sent: None,
            });
        }
        if note_changed {
            changes.push(KitchenChange {
                client_line_id: item.client_line_id.clone(),
                variant_id: Some(item.variant_id.clone()),
                option_ids: item.option_ids.clone(),
                options_key: key.2.clone(),
                quantity: Decimal::ZERO,
                note: item.note.clone(),
                added: false,
                note_changed: true,
                sent: None,
            });
        }
    }
    for line in before.into_iter().flatten() {
        changes.push(stop(line, line.quantity));
    }
    changes
}

fn stop(line: &SentLine, quantity: Decimal) -> KitchenChange {
    KitchenChange {
        client_line_id: line.client_line_id.clone(),
        variant_id: line.variant_id.clone(),
        option_ids: Vec::new(),
        options_key: line.options_key.clone(),
        quantity: -quantity,
        note: line.note.clone(),
        added: false,
        note_changed: false,
        sent: Some((
            line.label.clone(),
            line.local_label.clone(),
            line.options.clone(),
        )),
    }
}

/// An item the order now holds: variant, options key, option ids, quantity
/// and its distinct notes.
type WantedLine = (String, String, Vec<String>, Decimal, Vec<String>);

/// What a posting sale must still tell the kitchen: its items less what the
/// held order already sent, counted by item and options (sale lines have no
/// held line ids).
pub fn posting_changes(sent: &[SentLine], current: &[KitchenItem]) -> Vec<KitchenChange> {
    let mut had: Vec<(String, String, Decimal, &SentLine)> = Vec::new();
    for line in sent {
        let Some(variant_id) = line.variant_id.clone() else {
            continue;
        };
        match had
            .iter_mut()
            .find(|entry| entry.0 == variant_id && entry.1 == line.options_key)
        {
            Some(entry) => {
                entry.2 += line.quantity;
                entry.3 = line;
            }
            None => had.push((variant_id, line.options_key.clone(), line.quantity, line)),
        }
    }
    let mut wanted: Vec<WantedLine> = Vec::new();
    for item in current.iter().filter(|item| item.quantity > Decimal::ZERO) {
        let key = options_key(&item.option_ids);
        let note = item.note.trim();
        match wanted
            .iter_mut()
            .find(|entry| entry.0 == item.variant_id && entry.1 == key)
        {
            Some(entry) => {
                entry.3 += item.quantity;
                if !note.is_empty() && !entry.4.iter().any(|known| known == note) {
                    entry.4.push(note.to_string());
                }
            }
            None => wanted.push((
                item.variant_id.clone(),
                key,
                item.option_ids.clone(),
                item.quantity,
                if note.is_empty() {
                    Vec::new()
                } else {
                    vec![note.to_string()]
                },
            )),
        }
    }
    let mut changes = Vec::new();
    for (variant_id, key, option_ids, quantity, notes) in wanted {
        let position = had
            .iter()
            .position(|entry| entry.0 == variant_id && entry.1 == key);
        let previous = position.map(|index| had.remove(index));
        let previous_quantity = previous
            .as_ref()
            .map_or(Decimal::ZERO, |entry| entry.2.max(Decimal::ZERO));
        let delta = quantity - previous_quantity;
        if delta > Decimal::ZERO {
            changes.push(KitchenChange {
                client_line_id: None,
                variant_id: Some(variant_id),
                option_ids,
                options_key: key,
                quantity: delta,
                // A ticket line note holds at most 500 characters.
                note: notes.join("; ").chars().take(500).collect(),
                added: previous_quantity.is_zero(),
                note_changed: false,
                sent: None,
            });
        } else if delta < Decimal::ZERO
            && let Some((_, _, _, line)) = previous
        {
            changes.push(stop(line, -delta));
        }
    }
    for (_, _, quantity, line) in had {
        if quantity > Decimal::ZERO {
            changes.push(stop(line, quantity));
        }
    }
    changes
}

/// Everything the kitchen was told for this held order, per line: its own
/// tickets, and sent items that moved to it or away from it (0129).
pub async fn sent_lines_tx(
    tx: &mut Transaction<'_, Postgres>,
    held_cart_id: &str,
) -> Result<Vec<SentLine>, AppError> {
    let rows = sqlx::query(
        "SELECT client_line_id, variant_id, options_key, label, local_label,
                options, quantity, note
         FROM (
            SELECT l.client_line_id, l.variant_id, l.options_key, l.label, l.local_label,
                   l.options, l.quantity, l.note, t.created_at AS at, t.id AS source, l.position
            FROM kitchen_ticket_lines l
            JOIN kitchen_tickets t ON t.id = l.ticket_id
            WHERE t.held_cart_id = $1
            UNION ALL
            SELECT CASE WHEN m.to_held_cart_id = $1 THEN m.to_client_line_id
                        ELSE m.from_client_line_id END,
                   m.variant_id, m.options_key, m.label, m.local_label, m.options,
                   CASE WHEN m.to_held_cart_id = $1 THEN m.sent_quantity
                        ELSE -m.sent_quantity END,
                   m.note, m.moved_at, m.move_id, m.position
            FROM held_order_moved_items m
            WHERE (m.to_held_cart_id = $1 OR m.from_held_cart_id = $1) AND m.sent_quantity > 0
         ) told
         ORDER BY at, source, position",
    )
    .bind(held_cart_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut lines: Vec<SentLine> = Vec::new();
    for row in rows {
        let line = SentLine {
            client_line_id: row.try_get("client_line_id")?,
            variant_id: row.try_get("variant_id")?,
            options_key: row.try_get("options_key")?,
            label: row.try_get("label")?,
            local_label: row.try_get("local_label")?,
            options: row.try_get("options")?,
            quantity: row.try_get("quantity")?,
            note: row.try_get("note")?,
        };
        let key = sent_key(&line);
        match lines.iter_mut().find(|known| sent_key(known) == key) {
            Some(known) => {
                known.quantity += line.quantity;
                known.note = line.note;
                known.label = line.label;
                known.local_label = line.local_label;
                known.options = line.options;
            }
            None => lines.push(line),
        }
    }
    Ok(lines)
}

/// The frozen heading of a ticket.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TicketHeading {
    pub order_number: Option<i32>,
    pub order_type: Option<String>,
    pub table_label: Option<String>,
    pub guests: Option<i32>,
    pub customer_name: Option<String>,
}

/// Where a ticket comes from: a held order's saved version, or a sale.
#[derive(Debug, Clone, Copy)]
pub enum TicketSource<'a> {
    Held {
        held_cart_id: &'a str,
        version: i32,
    },
    Sale {
        document_id: &'a str,
        held_cart_id: Option<&'a str>,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct KitchenTicketLineView {
    /// Its place on the ticket, which names it to tick.
    pub position: i32,
    /// A cook ticked it as made.
    pub ticked: bool,
    pub label: String,
    pub local_label: Option<String>,
    pub options: String,
    pub quantity: String,
    pub note: String,
    pub added: bool,
    pub note_changed: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct KitchenTicketView {
    pub id: String,
    pub station: String,
    pub status: String,
    pub held_cart_id: Option<String>,
    pub document_id: Option<String>,
    pub order_number: Option<i32>,
    pub order_type: Option<String>,
    pub table_label: Option<String>,
    pub guests: Option<i32>,
    pub customer_name: Option<String>,
    /// The order and table it is at now, when they changed since.
    pub moved_order_number: Option<i32>,
    pub moved_table: Option<String>,
    /// The order is still open; false once it is paid, closed or served.
    pub order_open: bool,
    pub created_by_name: String,
    pub created_at: String,
    pub ready_at: Option<String>,
    pub done_at: Option<String>,
    pub lines: Vec<KitchenTicketLineView>,
}

struct ItemFacts {
    label: String,
    local_label: Option<String>,
    station: String,
}

fn catalog_title(product: &str, variant: &str) -> String {
    let product = product.trim();
    let variant = variant.trim();
    if product.is_empty() {
        return variant.to_string();
    }
    let lower_variant = variant.to_lowercase();
    let lower_product = product.to_lowercase();
    if variant.is_empty() || lower_variant == lower_product {
        product.to_string()
    } else if lower_variant.contains(&lower_product) {
        variant.to_string()
    } else {
        format!("{product} · {variant}")
    }
}

fn clip(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect()
}

/// The station that makes an item; an item with no station goes to the kitchen.
fn station_of(station: &str) -> &'static str {
    match station {
        "bar" => "bar",
        "counter" => "counter",
        _ => "kitchen",
    }
}

async fn item_facts_tx(
    tx: &mut Transaction<'_, Postgres>,
    variant_ids: &[String],
) -> Result<HashMap<String, ItemFacts>, AppError> {
    let rows = sqlx::query(
        "SELECT v.id, v.name AS variant_name, p.name AS product_name, p.local_name, p.station
         FROM variants v JOIN products p ON p.id = v.product_id
         WHERE v.id = ANY($1)",
    )
    .bind(variant_ids)
    .fetch_all(&mut **tx)
    .await?;
    let mut facts = HashMap::new();
    for row in rows {
        let product: String = row.try_get("product_name")?;
        let variant: String = row.try_get("variant_name")?;
        let station: String = row.try_get("station")?;
        let local_label: Option<String> = row.try_get("local_name")?;
        facts.insert(
            row.try_get::<String, _>("id")?,
            ItemFacts {
                label: clip(&catalog_title(&product, &variant), LABEL_MAX_CHARS),
                local_label: local_label
                    .map(|name| clip(name.trim(), LOCAL_LABEL_MAX_CHARS))
                    .filter(|name| !name.is_empty()),
                station: station_of(&station).to_string(),
            },
        );
    }
    Ok(facts)
}

/// Choice names in the menu's order, joined with commas.
async fn option_names_tx(
    tx: &mut Transaction<'_, Postgres>,
    choice_ids: &[String],
) -> Result<HashMap<String, (i32, i32, String)>, AppError> {
    let rows = sqlx::query(
        "SELECT c.id, c.name, c.sort_order AS choice_order, g.sort_order AS group_order
         FROM option_choices c JOIN option_groups g ON g.id = c.group_id
         WHERE c.id = ANY($1)",
    )
    .bind(choice_ids)
    .fetch_all(&mut **tx)
    .await?;
    let mut names = HashMap::new();
    for row in rows {
        names.insert(
            row.try_get::<String, _>("id")?,
            (
                row.try_get::<i32, _>("group_order")?,
                row.try_get::<i32, _>("choice_order")?,
                row.try_get::<String, _>("name")?,
            ),
        );
    }
    Ok(names)
}

/// Writes one ticket per station for `changes` and returns them in station
/// order. Nothing is written when there are no changes. Unknown items still
/// print, under a plain label, so a send never fails because of the menu.
pub async fn write_tickets_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    source: TicketSource<'_>,
    heading: &TicketHeading,
    changes: &[KitchenChange],
) -> Result<Vec<KitchenTicketView>, AppError> {
    if changes.is_empty() {
        return Ok(Vec::new());
    }
    let variant_ids: Vec<String> = changes
        .iter()
        .filter_map(|change| change.variant_id.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let facts = item_facts_tx(tx, &variant_ids).await?;
    let choice_ids: Vec<String> = changes
        .iter()
        .flat_map(|change| change.option_ids.iter().cloned())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let choices = option_names_tx(tx, &choice_ids).await?;
    let mut by_station: Vec<(
        &'static str,
        Vec<KitchenTicketLineView>,
        Vec<&KitchenChange>,
    )> = STATIONS
        .iter()
        .map(|station| (*station, Vec::new(), Vec::new()))
        .collect();
    for change in changes {
        let item = change
            .variant_id
            .as_ref()
            .and_then(|variant_id| facts.get(variant_id));
        let (label, local_label, options) = match &change.sent {
            Some((label, local_label, options)) => {
                (label.clone(), local_label.clone(), options.clone())
            }
            None => {
                let mut picked: Vec<&(i32, i32, String)> = change
                    .option_ids
                    .iter()
                    .filter_map(|id| choices.get(id))
                    .collect();
                picked.sort();
                let options = picked
                    .iter()
                    .map(|(_, _, name)| name.as_str())
                    .collect::<Vec<_>>()
                    .join(", ");
                (
                    item.map_or_else(|| "Item".to_string(), |item| item.label.clone()),
                    item.and_then(|item| item.local_label.clone()),
                    clip(&options, OPTIONS_MAX_CHARS),
                )
            }
        };
        let station = station_of(item.map_or("kitchen", |item| item.station.as_str()));
        let slot = by_station
            .iter_mut()
            .find(|slot| slot.0 == station)
            .ok_or_else(AppError::internal)?;
        let position = i32::try_from(slot.1.len()).map_err(|_| AppError::internal())?;
        slot.1.push(KitchenTicketLineView {
            position,
            ticked: false,
            label,
            local_label,
            options,
            quantity: change.quantity.normalize().to_string(),
            note: clip(&change.note, NOTE_MAX_CHARS),
            added: change.added,
            note_changed: change.note_changed,
        });
        slot.2.push(change);
    }
    let (held_cart_id, held_cart_version, document_id) = match source {
        TicketSource::Held {
            held_cart_id,
            version,
        } => (Some(held_cart_id), Some(version), None),
        TicketSource::Sale {
            document_id,
            held_cart_id,
        } => (held_cart_id, None, Some(document_id)),
    };
    let mut ids = Vec::new();
    for (station, lines, sources) in by_station {
        if lines.is_empty() {
            continue;
        }
        let id = new_id();
        sqlx::query(
            "INSERT INTO kitchen_tickets
                (id, held_cart_id, held_cart_version, document_id, station, order_number,
                 order_type, table_label, guests, customer_name, created_by_user_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        )
        .bind(&id)
        .bind(held_cart_id)
        .bind(held_cart_version)
        .bind(document_id)
        .bind(station)
        .bind(heading.order_number)
        .bind(&heading.order_type)
        .bind(&heading.table_label)
        .bind(heading.guests)
        .bind(
            heading
                .customer_name
                .as_deref()
                .map(|name| clip(name.trim(), 200))
                .filter(|name| !name.is_empty()),
        )
        .bind(actor_id)
        .execute(&mut **tx)
        .await?;
        for (position, (line, change)) in lines.iter().zip(sources).enumerate() {
            sqlx::query(
                "INSERT INTO kitchen_ticket_lines
                    (ticket_id, position, client_line_id, variant_id, label, local_label,
                     options, options_key, quantity, note, added, note_changed)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
            )
            .bind(&id)
            .bind(i32::try_from(position).map_err(|_| AppError::internal())?)
            .bind(&change.client_line_id)
            .bind(&change.variant_id)
            .bind(&line.label)
            .bind(&line.local_label)
            .bind(&line.options)
            .bind(clip(&change.options_key, 4000))
            .bind(change.quantity)
            .bind(&line.note)
            .bind(line.added)
            .bind(line.note_changed)
            .execute(&mut **tx)
            .await?;
        }
        ids.push(id);
    }
    load_tickets(tx, &ids).await
}

macro_rules! ticket_select {
    ($tail:literal) => {
        concat!(
            "SELECT t.*, ",
            crate::staff_name_sql!("u."),
            " AS created_by_name, now_at.moved_order_number, now_at.moved_table,
             COALESCE(now_at.order_open, FALSE) AS order_open
             FROM kitchen_tickets t JOIN users u ON u.id = t.created_by_user_id
             -- Where an open order is now, when that is not what the ticket
             -- says: its table changed, or its items all joined another order.
             LEFT JOIN LATERAL (
                SELECT NULLIF(o.order_number, t.order_number) AS moved_order_number,
                       NULLIF(o.table_label, t.table_label) AS moved_table,
                       o.status = 'open' AS order_open
                FROM pos_held_carts h
                LEFT JOIN LATERAL (
                    SELECT m.to_held_cart_id FROM held_order_moved_items m
                    WHERE h.status = 'discarded' AND m.from_held_cart_id = h.id
                      AND m.from_version = h.version
                    LIMIT 1
                ) joined ON TRUE
                JOIN pos_held_carts o ON o.id = COALESCE(joined.to_held_cart_id, h.id)
                WHERE h.id = t.held_cart_id AND t.status <> 'done'
             ) now_at ON TRUE ",
            $tail
        )
    };
}

/// Tickets by id, oldest first.
pub async fn tickets_by_id_tx(
    tx: &mut Transaction<'_, Postgres>,
    ids: &[String],
) -> Result<Vec<KitchenTicketView>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    load_tickets(tx, ids).await
}

async fn load_tickets(
    conn: &mut sqlx::PgConnection,
    ids: &[String],
) -> Result<Vec<KitchenTicketView>, AppError> {
    let rows = sqlx::query(ticket_select!(
        "WHERE t.id = ANY($1) ORDER BY t.created_at, t.id"
    ))
    .bind(ids)
    .fetch_all(&mut *conn)
    .await?;
    tickets_from_rows(conn, rows).await
}

async fn tickets_from_rows(
    conn: &mut sqlx::PgConnection,
    rows: Vec<sqlx::postgres::PgRow>,
) -> Result<Vec<KitchenTicketView>, AppError> {
    let ids: Vec<String> = rows
        .iter()
        .map(|row| row.try_get("id"))
        .collect::<Result<_, _>>()?;
    let line_rows = sqlx::query(
        "SELECT l.ticket_id, l.position, l.label, l.local_label, l.options, l.quantity, l.note,
                l.added, l.note_changed, k.ticket_id IS NOT NULL AS ticked
         FROM kitchen_ticket_lines l
         LEFT JOIN kitchen_line_ticks k
           ON k.ticket_id = l.ticket_id AND k.position = l.position
         WHERE l.ticket_id = ANY($1) ORDER BY l.ticket_id, l.position",
    )
    .bind(&ids)
    .fetch_all(conn)
    .await?;
    let mut lines: HashMap<String, Vec<KitchenTicketLineView>> = HashMap::new();
    for row in line_rows {
        lines
            .entry(row.try_get("ticket_id")?)
            .or_default()
            .push(KitchenTicketLineView {
                position: row.try_get("position")?,
                ticked: row.try_get("ticked")?,
                label: row.try_get("label")?,
                local_label: row.try_get("local_label")?,
                options: row.try_get("options")?,
                quantity: row
                    .try_get::<Decimal, _>("quantity")?
                    .normalize()
                    .to_string(),
                note: row.try_get("note")?,
                added: row.try_get("added")?,
                note_changed: row.try_get("note_changed")?,
            });
    }
    rows.iter()
        .map(|row| {
            let id: String = row.try_get("id")?;
            Ok(KitchenTicketView {
                lines: lines.remove(&id).unwrap_or_default(),
                id,
                station: row.try_get("station")?,
                status: row.try_get("status")?,
                held_cart_id: row.try_get("held_cart_id")?,
                document_id: row.try_get("document_id")?,
                order_number: row.try_get("order_number")?,
                order_type: row.try_get("order_type")?,
                table_label: row.try_get("table_label")?,
                guests: row.try_get("guests")?,
                customer_name: row.try_get("customer_name")?,
                moved_order_number: row.try_get("moved_order_number")?,
                moved_table: row.try_get("moved_table")?,
                order_open: row.try_get("order_open")?,
                created_by_name: row.try_get("created_by_name")?,
                created_at: timestamp(row.try_get("created_at")?),
                ready_at: row
                    .try_get::<Option<DateTime<Utc>>, _>("ready_at")?
                    .map(timestamp),
                done_at: row
                    .try_get::<Option<DateTime<Utc>>, _>("done_at")?
                    .map(timestamp),
            })
        })
        .collect()
}

#[derive(Debug, Serialize)]
pub struct KitchenBoard {
    /// New and ready tickets, oldest first.
    pub open: Vec<KitchenTicketView>,
    /// The most recently served tickets, newest first, for stepping back.
    pub done: Vec<KitchenTicketView>,
}

/// The kitchen screen: open tickets, and the last served ones, for one
/// station or all.
pub async fn kitchen_board(pool: &PgPool, station: Option<&str>) -> Result<KitchenBoard, AppError> {
    if let Some(station) = station
        && !STATIONS.contains(&station)
    {
        return Err(AppError::validation("Choose kitchen, bar or counter."));
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let open = sqlx::query(ticket_select!(
        "WHERE t.status <> 'done' AND ($1::text IS NULL OR t.station = $1)
         ORDER BY t.created_at, t.id LIMIT 200"
    ))
    .bind(station)
    .fetch_all(&mut *tx)
    .await?;
    let open = tickets_from_rows(&mut tx, open).await?;
    let done = sqlx::query(ticket_select!(
        "WHERE t.status = 'done' AND ($1::text IS NULL OR t.station = $1)
         ORDER BY t.done_at DESC, t.id DESC LIMIT 30"
    ))
    .bind(station)
    .fetch_all(&mut *tx)
    .await?;
    let done = tickets_from_rows(&mut tx, done).await?;
    tx.commit().await?;
    Ok(KitchenBoard { open, done })
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KitchenTicketMove {
    /// `ready`, `done`, or `back` (one step back).
    pub to: String,
    /// The status the screen showed, so two screens never step twice.
    pub from: String,
}

/// Moves a ticket new -> ready -> done, new straight to done (the screen
/// offers that only for a ticket of stops), or one step back.
pub async fn move_kitchen_ticket(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: KitchenTicketMove,
) -> Result<KitchenTicketView, AppError> {
    optional_id(Some(id), "ticket_id", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    let row = sqlx::query("SELECT status, ready_at FROM kitchen_tickets WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Ticket not found."))?;
    let status: String = row.try_get("status")?;
    let was_ready: Option<DateTime<Utc>> = row.try_get("ready_at")?;
    if status != request.from {
        return Err(AppError::conflict(
            "Someone else already moved this ticket.",
        ));
    }
    let statement = match (status.as_str(), request.to.as_str()) {
        ("new", "ready") => {
            "UPDATE kitchen_tickets SET status='ready', ready_at=clock_timestamp(), ready_by_user_id=$2 WHERE id=$1"
        }
        ("new" | "ready", "done") => {
            "UPDATE kitchen_tickets SET status='done', done_at=clock_timestamp(), done_by_user_id=$2 WHERE id=$1"
        }
        ("ready", "back") => {
            "UPDATE kitchen_tickets SET status='new', ready_at=NULL, ready_by_user_id=NULL WHERE id=$1 AND $2::text IS NOT NULL"
        }
        ("done", "back") if was_ready.is_some() => {
            "UPDATE kitchen_tickets SET status='ready', done_at=NULL, done_by_user_id=NULL WHERE id=$1 AND $2::text IS NOT NULL"
        }
        ("done", "back") => {
            "UPDATE kitchen_tickets SET status='new', done_at=NULL, done_by_user_id=NULL WHERE id=$1 AND $2::text IS NOT NULL"
        }
        _ => {
            return Err(AppError::validation("This ticket cannot move there."));
        }
    };
    sqlx::query(statement)
        .bind(id)
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
    audit_tx(
        &mut tx,
        "kitchen_ticket",
        actor_id,
        "kitchen_ticket.move",
        id,
        json!({"from": status, "to": request.to}),
    )
    .await?;
    let mut view = load_tickets(&mut tx, &[id.to_string()]).await?;
    tx.commit().await?;
    view.pop().ok_or_else(AppError::internal)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KitchenLineTick {
    pub position: i32,
    pub ticked: bool,
}

/// Ticks one line of a ticket being made, or takes its tick off. The screen
/// says which it wants, so two taps at once agree.
pub async fn tick_kitchen_line(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: KitchenLineTick,
) -> Result<KitchenTicketView, AppError> {
    optional_id(Some(id), "ticket_id", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    let status: String =
        sqlx::query_scalar("SELECT status FROM kitchen_tickets WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Ticket not found."))?;
    if status != "new" {
        return Err(AppError::conflict("This ticket is already made."));
    }
    let to_make: Option<bool> = sqlx::query_scalar(
        "SELECT quantity > 0 FROM kitchen_ticket_lines WHERE ticket_id = $1 AND position = $2",
    )
    .bind(id)
    .bind(request.position)
    .fetch_optional(&mut *tx)
    .await?;
    if !to_make.ok_or_else(|| AppError::not_found("This item is not on the ticket."))? {
        return Err(AppError::validation("Only an item to make can be ticked."));
    }
    let statement = if request.ticked {
        "INSERT INTO kitchen_line_ticks (ticket_id, position, ticked_by_user_id)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"
    } else {
        "DELETE FROM kitchen_line_ticks WHERE ticket_id = $1 AND position = $2 AND $3::text IS NOT NULL"
    };
    sqlx::query(statement)
        .bind(id)
        .bind(request.position)
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
    let mut view = load_tickets(&mut tx, &[id.to_string()]).await?;
    tx.commit().await?;
    view.pop().ok_or_else(AppError::internal)
}

/// The held order a sale completes: its id, the order number it took and,
/// once numbered, the order facts it was sent to the kitchen with.
/// A held order's date, number, order type, table and guests as stored.
type HeldOrderRow = (
    Option<NaiveDate>,
    Option<i32>,
    Option<String>,
    Option<String>,
    Option<i32>,
);

#[derive(Debug, Clone)]
pub struct HeldOrder {
    pub held_cart_id: String,
    pub number: Option<(NaiveDate, i32)>,
    pub service: Option<super::sale_service::SaleService>,
}

/// Reads the locked held order's number and facts for the sale that
/// completes it.
pub async fn held_order_tx(
    tx: &mut Transaction<'_, Postgres>,
    held_cart_id: &str,
) -> Result<HeldOrder, AppError> {
    let (date, number, order_type, table_label, guests): HeldOrderRow = sqlx::query_as(
        "SELECT order_business_date, order_number, order_type, table_label, guests
         FROM pos_held_carts WHERE id = $1",
    )
    .bind(held_cart_id)
    .fetch_one(&mut **tx)
    .await?;
    let number = date.zip(number);
    // A numbered order without a type was sent as dine in, Sell's default.
    let order_type = order_type.unwrap_or_else(|| "dine_in".to_string());
    let dine_in = order_type == "dine_in";
    let service = number.map(|_| super::sale_service::SaleService {
        table_label: table_label.filter(|_| dine_in),
        guests: guests.filter(|_| dine_in),
        order_type,
        channel_id: None,
    });
    Ok(HeldOrder {
        held_cart_id: held_cart_id.to_string(),
        number,
        service,
    })
}

/// Kitchen notes on a sale's lines: only on a table-service sale's items,
/// within the held-line limit and never a card number.
pub fn check_sale_line_notes(
    lines: &[super::sale::SaleLineInput],
    table_service: bool,
) -> Result<(), AppError> {
    for note in lines.iter().filter_map(|line| {
        line.note
            .as_deref()
            .map(|note| (line.kind.as_str(), note.trim()))
    }) {
        let (kind, text) = note;
        if text.is_empty() {
            continue;
        }
        if !table_service || kind != "accessory" {
            return Err(AppError::validation(
                "Kitchen notes go only on items of a table-service order.",
            ));
        }
        if text.chars().count() > super::pos_held_carts::MAX_LINE_NOTE_CHARS {
            return Err(AppError::validation(format!(
                "A kitchen note can be at most {} characters.",
                super::pos_held_carts::MAX_LINE_NOTE_CHARS
            )));
        }
        super::pos_held_carts::reject_card_number(Some(text))?;
    }
    Ok(())
}

/// The kitchen items of a sale request: accessory lines with an item and a
/// quantity.
pub fn sale_kitchen_items(lines: &[super::sale::SaleLineInput]) -> Vec<KitchenItem> {
    lines
        .iter()
        .filter(|line| line.kind == "accessory")
        .filter_map(|line| {
            Some(KitchenItem {
                client_line_id: None,
                variant_id: line.variant_id.clone()?,
                option_ids: line.options.clone().unwrap_or_default(),
                quantity: line
                    .quantity
                    .as_deref()
                    .and_then(|value| value.parse::<Decimal>().ok())
                    .filter(|quantity| *quantity > Decimal::ZERO)?,
                note: line.note.as_deref().unwrap_or_default().trim().to_string(),
            })
        })
        .collect()
}

/// The items without hotel nights (0135), which nobody prepares.
pub async fn without_rooms_tx(
    tx: &mut Transaction<'_, Postgres>,
    items: Vec<KitchenItem>,
) -> Result<Vec<KitchenItem>, AppError> {
    let rooms: Vec<String> = sqlx::query_scalar("SELECT DISTINCT variant_id FROM rooms")
        .fetch_all(&mut **tx)
        .await?;
    Ok(items
        .into_iter()
        .filter(|item| !rooms.contains(&item.variant_id))
        .collect())
}

/// Tickets for a table-service sale as it posts: what its held order did
/// not send (or the whole order for a direct sale), and stops for what the
/// sale left out.
#[allow(clippy::too_many_arguments)]
pub async fn sale_tickets_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    document_id: &str,
    held_cart_id: Option<&str>,
    order_number: i32,
    service: &super::sale_service::SaleService,
    party_id: Option<&str>,
    items: &[KitchenItem],
) -> Result<Vec<KitchenTicketView>, AppError> {
    let sent = match held_cart_id {
        Some(id) => sent_lines_tx(tx, id).await?,
        None => Vec::new(),
    };
    let changes = posting_changes(&sent, &without_rooms_tx(tx, items.to_vec()).await?);
    if changes.is_empty() {
        return Ok(Vec::new());
    }
    let customer_name: Option<String> = match party_id {
        Some(id) => {
            sqlx::query_scalar("SELECT display_name FROM parties WHERE id = $1")
                .bind(id)
                .fetch_optional(&mut **tx)
                .await?
        }
        None => None,
    };
    write_tickets_tx(
        tx,
        actor_id,
        TicketSource::Sale {
            document_id,
            held_cart_id,
        },
        &TicketHeading {
            order_number: Some(order_number),
            order_type: Some(service.order_type.clone()),
            table_label: service.table_label.clone(),
            guests: service.guests,
            customer_name,
        },
        &changes,
    )
    .await
}

/// The tickets a sale made when it posted, to print.
pub async fn sale_tickets(
    pool: &PgPool,
    document_id: &str,
) -> Result<Vec<KitchenTicketView>, AppError> {
    optional_id(Some(document_id), "document_id", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM kitchen_tickets WHERE document_id = $1 ORDER BY created_at, id",
    )
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?;
    let tickets = tickets_by_id_tx(&mut tx, &ids).await?;
    tx.commit().await?;
    Ok(tickets)
}

/// The business date now, for a held order's first order number.
pub async fn shop_today_tx(tx: &mut Transaction<'_, Postgres>) -> Result<NaiveDate, AppError> {
    Ok(
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&mut **tx)
            .await?,
    )
}

/// The next order number of `business_date` (0120's counter).
pub async fn next_order_number_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_date: NaiveDate,
) -> Result<i32, AppError> {
    Ok(sqlx::query_scalar(
        "INSERT INTO service_order_counters (business_date, last_number) VALUES ($1, 1)
         ON CONFLICT (business_date)
         DO UPDATE SET last_number = service_order_counters.last_number + 1
         RETURNING last_number",
    )
    .bind(business_date)
    .fetch_one(&mut **tx)
    .await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(line: &str, variant: &str, quantity: i64, note: &str) -> KitchenItem {
        KitchenItem {
            client_line_id: Some(line.into()),
            variant_id: variant.into(),
            option_ids: Vec::new(),
            quantity: Decimal::from(quantity),
            note: note.into(),
        }
    }

    fn sent(line: Option<&str>, variant: &str, quantity: i64, note: &str) -> SentLine {
        SentLine {
            client_line_id: line.map(str::to_string),
            variant_id: Some(variant.into()),
            options_key: String::new(),
            label: format!("{variant} label"),
            local_label: None,
            options: String::new(),
            quantity: Decimal::from(quantity),
            note: note.into(),
        }
    }

    fn summary(changes: &[KitchenChange]) -> Vec<(String, i64, String, bool, bool)> {
        changes
            .iter()
            .map(|change| {
                (
                    change.variant_id.clone().unwrap_or_default(),
                    i64::try_from(change.quantity.trunc().mantissa()).unwrap(),
                    change.note.clone(),
                    change.added,
                    change.note_changed,
                )
            })
            .collect()
    }

    #[test]
    fn a_first_send_makes_everything() {
        let changes = held_changes(
            &[],
            &[item("a", "tea", 2, "hot"), item("b", "toast", 1, "")],
        );
        assert_eq!(
            summary(&changes),
            vec![
                ("tea".into(), 2, "hot".into(), true, false),
                ("toast".into(), 1, "".into(), true, false),
            ]
        );
    }

    #[test]
    fn a_later_send_tells_only_what_changed() {
        let before = [
            sent(Some("a"), "tea", 2, "hot"),
            sent(Some("b"), "toast", 1, ""),
            sent(Some("c"), "cake", 1, ""),
        ];
        let changes = held_changes(
            &before,
            &[
                item("a", "tea", 3, "hot"),
                item("b", "toast", 1, "no butter"),
                item("d", "juice", 1, ""),
            ],
        );
        assert_eq!(
            summary(&changes),
            vec![
                ("tea".into(), 1, "hot".into(), false, false),
                ("toast".into(), 0, "no butter".into(), false, true),
                ("juice".into(), 1, "".into(), true, false),
                ("cake".into(), -1, "".into(), false, false),
            ]
        );
        assert_eq!(changes[3].sent.as_ref().unwrap().0, "cake label");
        assert!(held_changes(&before[..1], &[item("a", "tea", 2, "hot")]).is_empty());
    }

    #[test]
    fn a_reduced_line_with_a_new_note_stops_under_the_old_note() {
        let changes = held_changes(
            &[sent(Some("a"), "tea", 3, "hot")],
            &[item("a", "tea", 1, "iced")],
        );
        assert_eq!(
            summary(&changes),
            vec![
                ("tea".into(), -2, "hot".into(), false, false),
                ("tea".into(), 0, "iced".into(), false, true),
            ]
        );
    }

    #[test]
    fn changed_options_stop_the_old_item_and_make_the_new_one() {
        let mut oat = item("a", "latte", 1, "");
        oat.option_ids = vec!["oat".into()];
        let changes = held_changes(&[sent(Some("a"), "latte", 1, "")], &[oat]);
        assert_eq!(changes.len(), 2);
        assert_eq!(changes[0].quantity, Decimal::ONE);
        assert_eq!(changes[0].options_key, "oat");
        assert_eq!(changes[1].quantity, Decimal::NEGATIVE_ONE);
    }

    #[test]
    fn posting_sends_only_what_the_held_order_did_not() {
        let before = [
            sent(Some("a"), "tea", 2, ""),
            sent(Some("b"), "cake", 1, ""),
        ];
        let mut posted = vec![item("x", "tea", 1, ""), item("y", "tea", 2, "")];
        for line in &mut posted {
            line.client_line_id = None;
        }
        let changes = posting_changes(&before, &posted);
        assert_eq!(
            summary(&changes),
            vec![
                ("tea".into(), 1, "".into(), false, false),
                ("cake".into(), -1, "".into(), false, false),
            ]
        );
        assert!(posting_changes(&[], &[]).is_empty());
        assert!(posting_changes(&[], &posted[..1])[0].added);
    }

    #[test]
    fn posting_keeps_the_kitchen_notes_of_what_it_sends() {
        let mut posted = vec![
            item("x", "tea", 1, "no sugar"),
            item("y", "tea", 1, " no sugar "),
            item("z", "tea", 1, "hot"),
            item("w", "cake", 1, ""),
        ];
        for line in &mut posted {
            line.client_line_id = None;
        }
        let changes = posting_changes(&[], &posted);
        assert_eq!(
            summary(&changes),
            vec![
                ("tea".into(), 3, "no sugar; hot".into(), true, false),
                ("cake".into(), 1, "".into(), true, false),
            ]
        );
    }

    #[test]
    fn catalog_titles_match_sell() {
        assert_eq!(catalog_title("Americano", "Large"), "Americano · Large");
        assert_eq!(catalog_title("Tea", "tea"), "Tea");
        assert_eq!(catalog_title("Tea", "Green tea"), "Green tea");
        assert_eq!(catalog_title("", "Cake"), "Cake");
        assert_eq!(station_of("none"), "kitchen");
        assert_eq!(station_of("bar"), "bar");
    }
}
