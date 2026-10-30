//! A shop's own data as one ZIP of CSV files (CON-9, `docs/specs/platform.md`,
//! Approved Console contract: an owner downloads their records before a shop
//! closes, or at any time).
//!
//! Every table in the shop's schema is read in one read-only snapshot through
//! the shop's schema-pinned pool, so the files agree with each other. Tables
//! that only hold sign-in state are left out, and so are columns that hold a
//! password hash, a token or a secret. Pictures and PDFs (`bytea` columns) are
//! left out too; README.txt says what is missing. The file is built when
//! asked and never stored.

use chrono::{DateTime, Datelike, Timelike, Utc};
use sqlx::PgPool;
use std::io::Write;

use crate::domain::csv::csv_text;
use crate::error::AppError;

/// Tables that hold only sign-in or retry state, never shop records.
const SKIPPED_TABLES: &[&str] = &[
    "_sqlx_migrations",
    "idempotency_keys",
    "login_throttle",
    "sessions",
    "user_two_factor",
];

/// Columns that hold a password hash, a token or a secret.
const SKIPPED_COLUMNS: &[&str] = &[
    "csrf_token",
    "password_hash",
    "recovery_hashes",
    "sealed_notification",
    "secret",
    "token_hash",
];

/// Column types written as they are; every other type is text and goes
/// through `csv_text`, so a spreadsheet never runs it as a formula.
const PLAIN_TYPES: &[&str] = &[
    "bigint",
    "boolean",
    "date",
    "double precision",
    "integer",
    "numeric",
    "real",
    "smallint",
    "time without time zone",
    "timestamp with time zone",
    "timestamp without time zone",
    "uuid",
];

/// Rows read per query while copying one table.
const PAGE_ROWS: i64 = 5_000;

/// The most CSV text one export holds before compression. A ZIP without
/// ZIP64 also stops at 4 GiB, far above this.
pub const MAX_EXPORT_BYTES: usize = 256 * 1024 * 1024;

pub struct ShopExport {
    pub bytes: Vec<u8>,
    pub tables: i32,
    pub rows: i64,
}

struct Column {
    name: String,
    plain: bool,
}

fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn plain_cell(value: &str) -> String {
    if value.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

fn too_large() -> AppError {
    AppError::new(
        axum::http::StatusCode::UNPROCESSABLE_ENTITY,
        "export_too_large",
        "This shop has too much data to download at once. Contact Khanect support.",
    )
}

/// Read every table of the shop on `pool` and pack it as `shop_name`'s ZIP.
pub async fn build(
    pool: &PgPool,
    shop_name: &str,
    now: DateTime<Utc>,
) -> Result<ShopExport, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let listed: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT c.table_name::text, c.column_name::text, c.data_type::text
         FROM information_schema.columns c
         JOIN information_schema.tables t
           ON t.table_schema = c.table_schema AND t.table_name = c.table_name
         WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE'
         ORDER BY c.table_name, c.ordinal_position",
    )
    .fetch_all(&mut *tx)
    .await?;

    let mut tables: Vec<(String, Vec<Column>)> = Vec::new();
    for (table, column, data_type) in listed {
        if SKIPPED_TABLES.contains(&table.as_str())
            || SKIPPED_COLUMNS.contains(&column.as_str())
            || data_type == "bytea"
        {
            continue;
        }
        let entry = Column {
            plain: PLAIN_TYPES.contains(&data_type.as_str()),
            name: column,
        };
        match tables.last_mut() {
            Some((name, columns)) if *name == table => columns.push(entry),
            _ => tables.push((table, vec![entry])),
        }
    }

    // Read every table inside the snapshot, then pack the ZIP after the
    // transaction ends, so compressing never keeps it open.
    let mut files: Vec<(String, Vec<u8>)> = Vec::with_capacity(tables.len());
    let mut total_bytes = 0_usize;
    let mut total_rows = 0_i64;
    for (table, columns) in &tables {
        let mut csv = columns
            .iter()
            .map(|column| csv_text(&column.name))
            .collect::<Vec<_>>()
            .join(",");
        csv.push_str("\r\n");
        let cells = columns
            .iter()
            .map(|column| format!("{}::text", quote_ident(&column.name)))
            .collect::<Vec<_>>()
            .join(", ");
        // Keyset pages on the row's place in the table: stable inside the
        // snapshot, and needs no primary key. Table and column names come
        // from the catalog and are quoted; nothing comes from the request.
        let query = format!(
            "SELECT ctid::text, ARRAY[{cells}]::text[] FROM {} WHERE ctid > $1::tid
             ORDER BY ctid LIMIT {PAGE_ROWS}",
            quote_ident(table)
        );
        let mut after = "(0,0)".to_string();
        loop {
            let page: Vec<(String, Vec<Option<String>>)> =
                sqlx::query_as(sqlx::AssertSqlSafe(query.as_str()))
                    .bind(&after)
                    .fetch_all(&mut *tx)
                    .await?;
            for (_, values) in &page {
                let line = values
                    .iter()
                    .zip(columns)
                    .map(|(value, column)| match value {
                        None => String::new(),
                        Some(value) if column.plain => plain_cell(value),
                        Some(value) => csv_text(value),
                    })
                    .collect::<Vec<_>>()
                    .join(",");
                csv.push_str(&line);
                csv.push_str("\r\n");
            }
            total_rows += page.len() as i64;
            if total_bytes + csv.len() > MAX_EXPORT_BYTES {
                return Err(too_large());
            }
            match page.last() {
                Some((ctid, _)) if page.len() as i64 == PAGE_ROWS => after = ctid.clone(),
                _ => break,
            }
        }
        total_bytes += csv.len();
        // A byte-order mark so spreadsheets read Arabic as UTF-8.
        let mut file = Vec::with_capacity(csv.len() + 3);
        file.extend_from_slice(b"\xEF\xBB\xBF");
        file.extend_from_slice(csv.as_bytes());
        files.push((format!("{table}.csv"), file));
    }
    tx.commit().await?;

    let mut zip = ZipWriter::new(now);
    for (name, file) in files {
        zip.add(&name, &file)?;
    }
    zip.add(
        "README.txt",
        readme(shop_name, now, tables.len()).as_bytes(),
    )?;
    Ok(ShopExport {
        bytes: zip.finish()?,
        tables: tables.len() as i32,
        rows: total_rows,
    })
}

fn readme(shop_name: &str, now: DateTime<Utc>, tables: usize) -> String {
    format!(
        "Khanect Kawave data export\r\n\
         Shop: {shop_name}\r\n\
         Made: {} (UTC)\r\n\
         Files: {tables} CSV files, one for each kind of record.\r\n\
         \r\n\
         Each file is UTF-8 with a header row. Amounts are in the shop's main\r\n\
         currency as stored. Text that a spreadsheet would read as a formula\r\n\
         starts with an apostrophe.\r\n\
         \r\n\
         Not included: passwords, sign-in codes, links' secret tokens, sign-in\r\n\
         sessions, pictures, logos and PDF files. Download a document's PDF\r\n\
         from the document itself.\r\n",
        now.format("%Y-%m-%d %H:%M")
    )
}

/// A ZIP archive written in memory: deflated entries, UTF-8 names, no ZIP64.
struct ZipWriter {
    out: Vec<u8>,
    central: Vec<u8>,
    entries: u16,
    time: u16,
    date: u16,
}

impl ZipWriter {
    fn new(now: DateTime<Utc>) -> Self {
        let year = now.year().clamp(1980, 2107) as u16;
        Self {
            out: Vec::new(),
            central: Vec::new(),
            entries: 0,
            time: ((now.hour() as u16) << 11)
                | ((now.minute() as u16) << 5)
                | (now.second() as u16 / 2),
            date: ((year - 1980) << 9) | ((now.month() as u16) << 5) | now.day() as u16,
        }
    }

    fn add(&mut self, name: &str, data: &[u8]) -> Result<(), AppError> {
        let mut encoder =
            flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(data).map_err(|_| AppError::internal())?;
        let compressed = encoder.finish().map_err(|_| AppError::internal())?;
        let crc = crc32fast::hash(data);
        let fits = |value: usize| u32::try_from(value).map_err(|_| too_large());
        let (size, compressed_size, offset) = (
            fits(data.len())?,
            fits(compressed.len())?,
            fits(self.out.len())?,
        );
        let name_len = u16::try_from(name.len()).map_err(|_| AppError::internal())?;
        self.entries = self.entries.checked_add(1).ok_or_else(too_large)?;

        let header = |buffer: &mut Vec<u8>, central: bool| {
            buffer.extend_from_slice(if central {
                b"PK\x01\x02"
            } else {
                b"PK\x03\x04"
            });
            if central {
                buffer.extend_from_slice(&20u16.to_le_bytes()); // made by
            }
            buffer.extend_from_slice(&20u16.to_le_bytes()); // needed to extract
            buffer.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 names
            buffer.extend_from_slice(&8u16.to_le_bytes()); // deflate
            buffer.extend_from_slice(&self.time.to_le_bytes());
            buffer.extend_from_slice(&self.date.to_le_bytes());
            buffer.extend_from_slice(&crc.to_le_bytes());
            buffer.extend_from_slice(&compressed_size.to_le_bytes());
            buffer.extend_from_slice(&size.to_le_bytes());
            buffer.extend_from_slice(&name_len.to_le_bytes());
            buffer.extend_from_slice(&0u16.to_le_bytes()); // extra field
            if central {
                buffer.extend_from_slice(&0u16.to_le_bytes()); // comment
                buffer.extend_from_slice(&0u16.to_le_bytes()); // disk
                buffer.extend_from_slice(&0u16.to_le_bytes()); // internal attributes
                buffer.extend_from_slice(&0u32.to_le_bytes()); // external attributes
                buffer.extend_from_slice(&offset.to_le_bytes());
            }
            buffer.extend_from_slice(name.as_bytes());
        };
        header(&mut self.out, false);
        self.out.extend_from_slice(&compressed);
        header(&mut self.central, true);
        Ok(())
    }

    fn finish(mut self) -> Result<Vec<u8>, AppError> {
        let fits = |value: usize| u32::try_from(value).map_err(|_| too_large());
        let (central_size, central_offset) = (fits(self.central.len())?, fits(self.out.len())?);
        self.out.extend_from_slice(&self.central);
        self.out.extend_from_slice(b"PK\x05\x06");
        self.out.extend_from_slice(&0u16.to_le_bytes()); // this disk
        self.out.extend_from_slice(&0u16.to_le_bytes()); // central directory disk
        self.out.extend_from_slice(&self.entries.to_le_bytes());
        self.out.extend_from_slice(&self.entries.to_le_bytes());
        self.out.extend_from_slice(&central_size.to_le_bytes());
        self.out.extend_from_slice(&central_offset.to_le_bytes());
        self.out.extend_from_slice(&0u16.to_le_bytes()); // comment
        Ok(self.out)
    }
}

/// Every entry of a ZIP this module wrote, inflated and checked against its
/// CRC, in order. For tests.
#[cfg(test)]
pub(crate) fn unzip_for_tests(bytes: &[u8]) -> Vec<(String, Vec<u8>)> {
    let u16_at = |at: usize| u16::from_le_bytes([bytes[at], bytes[at + 1]]);
    let u32_at = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let end = bytes.len() - 22;
    assert_eq!(&bytes[end..end + 4], b"PK\x05\x06");
    let mut at = u32_at(end + 16) as usize;
    let mut entries = Vec::new();
    for _ in 0..u16_at(end + 10) {
        assert_eq!(&bytes[at..at + 4], b"PK\x01\x02");
        let crc = u32_at(at + 16);
        let compressed = u32_at(at + 20) as usize;
        let name_len = u16_at(at + 28) as usize;
        let offset = u32_at(at + 42) as usize;
        let name = String::from_utf8(bytes[at + 46..at + 46 + name_len].to_vec()).unwrap();
        assert_eq!(&bytes[offset..offset + 4], b"PK\x03\x04");
        let data_at = offset + 30 + name_len;
        let mut inflated = Vec::new();
        flate2::write::DeflateDecoder::new(&mut inflated)
            .write_all(&bytes[data_at..data_at + compressed])
            .unwrap();
        assert_eq!(crc32fast::hash(&inflated), crc);
        entries.push((name, inflated));
        at += 46 + name_len;
    }
    entries
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn writes_a_zip_whose_entries_inflate_back() {
        let now = Utc.with_ymd_and_hms(2026, 10, 24, 13, 45, 30).unwrap();
        let mut zip = ZipWriter::new(now);
        zip.add("parties.csv", "name\r\nسارة\r\n".as_bytes())
            .unwrap();
        zip.add("README.txt", b"hello").unwrap();
        let bytes = zip.finish().unwrap();

        let entries = unzip_for_tests(&bytes);
        assert_eq!(entries[0].0, "parties.csv");
        assert_eq!(entries[0].1, "name\r\nسارة\r\n".as_bytes());
        assert_eq!(entries[1], ("README.txt".to_string(), b"hello".to_vec()));
        // 13:45:30 and 24 Oct 2026 in DOS form.
        let u16_at = |at: usize| u16::from_le_bytes([bytes[at], bytes[at + 1]]);
        assert_eq!(u16_at(10), (13 << 11) | (45 << 5) | 15);
        assert_eq!(u16_at(12), (46 << 9) | (10 << 5) | 24);
    }

    #[test]
    fn plain_cells_are_never_prefixed_and_text_cells_are() {
        assert_eq!(plain_cell("-12.50"), "-12.50");
        assert_eq!(
            plain_cell("2026-10-24 10:00:00+00"),
            "2026-10-24 10:00:00+00"
        );
        assert_eq!(csv_text("=SUM(A1)"), "'=SUM(A1)");
        assert_eq!(quote_ident("a\"b"), "\"a\"\"b\"");
    }
}
