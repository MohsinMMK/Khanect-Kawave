use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgConnection, PgPool, Row};

use super::ledger::{hash_payload, require_idempotency_key};
use crate::{error::AppError, ids::new_id};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PartyImportRow {
    pub row_number: usize,
    pub display_name: String,
    pub is_customer: bool,
    pub is_supplier: bool,
    #[serde(default)]
    pub notes: String,
}

#[derive(Deserialize)]
pub struct PreviewRequest {
    pub rows: Vec<PartyImportRow>,
}
#[derive(Deserialize)]
pub struct CommitRequest {
    pub rows: Vec<PartyImportRow>,
    pub preview_token: String,
    pub idempotency_key: String,
}
#[derive(Debug, Serialize)]
pub struct ImportIssue {
    pub row_number: usize,
    pub message: String,
}
#[derive(Debug, Serialize)]
pub struct ImportPreview {
    pub preview_token: String,
    pub row_count: usize,
    pub issues: Vec<ImportIssue>,
}
#[derive(Debug, Deserialize, Serialize)]
pub struct ImportResult {
    pub parties_created: usize,
    pub replayed: bool,
}

fn validate_rows(
    rows: &[PartyImportRow],
    existing: Vec<String>,
) -> Result<Vec<ImportIssue>, AppError> {
    if rows.is_empty() || rows.len() > 500 {
        return Err(AppError::validation(
            "Choose between 1 and 500 customers or suppliers.",
        ));
    }
    let existing: HashSet<String> = existing
        .into_iter()
        .map(|name| name.trim().to_lowercase())
        .collect();
    let mut names = HashSet::new();
    let mut issues = Vec::new();
    for row in rows {
        let name = row.display_name.trim();
        let message = if name.is_empty() || name.len() > 200 {
            Some("The name must be 1 to 200 characters")
        } else if !row.is_customer && !row.is_supplier {
            Some("Choose customer, supplier or both")
        } else if row.notes.len() > 2000 {
            Some("The notes are too long")
        } else if !names.insert(name.to_lowercase()) {
            Some("This name appears more than once in the file")
        } else if existing.contains(&name.to_lowercase()) {
            Some("A customer or supplier with this name already exists. Edit that one instead")
        } else {
            None
        };
        if let Some(message) = message {
            issues.push(ImportIssue {
                row_number: row.row_number,
                message: message.to_owned(),
            });
        }
    }
    Ok(issues)
}

async fn validate(
    connection: &mut PgConnection,
    rows: &[PartyImportRow],
) -> Result<ImportPreview, AppError> {
    let names: Vec<String> = rows
        .iter()
        .map(|row| row.display_name.trim().to_lowercase())
        .collect();
    let existing = sqlx::query_scalar::<_, String>(
        "SELECT display_name FROM parties WHERE lower(trim(display_name)) = ANY($1)",
    )
    .bind(names)
    .fetch_all(connection)
    .await?;
    Ok(ImportPreview {
        preview_token: hash_payload(&json!(rows)),
        row_count: rows.len(),
        issues: validate_rows(rows, existing)?,
    })
}

pub async fn preview(pool: &PgPool, request: PreviewRequest) -> Result<ImportPreview, AppError> {
    validate(&mut *pool.acquire().await?, &request.rows).await
}

pub async fn commit(
    pool: &PgPool,
    actor_id: &str,
    request: CommitRequest,
) -> Result<ImportResult, AppError> {
    let key = request.idempotency_key.trim();
    require_idempotency_key(key)?;
    let payload_hash = hash_payload(&json!(request.rows));
    if payload_hash != request.preview_token {
        return Err(AppError::conflict(
            "The file changed. Preview the import again.",
        ));
    }
    let mut transaction = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))")
        .bind(actor_id)
        .bind(key)
        .execute(&mut *transaction)
        .await?;
    if let Some(row) = sqlx::query("SELECT payload_hash, result FROM party_import_commits WHERE actor_user_id=$1 AND idempotency_key=$2")
        .bind(actor_id).bind(key).fetch_optional(&mut *transaction).await? {
        if row.get::<String, _>("payload_hash") != payload_hash { return Err(AppError::idempotency_mismatch()); }
        let mut result: ImportResult = serde_json::from_value(row.get("result")).map_err(|_| AppError::internal())?;
        result.replayed = true;
        transaction.commit().await?;
        return Ok(result);
    }
    // Serialize against normal party creation and edits while checking names and inserting.
    sqlx::query("LOCK TABLE parties IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *transaction)
        .await?;
    let preview = validate(&mut transaction, &request.rows).await?;
    if let Some(issue) = preview.issues.first() {
        return Err(AppError::validation(format!(
            "Row {}: {}. Nothing was imported.",
            issue.row_number, issue.message
        )));
    }
    for row in &request.rows {
        let id = new_id();
        sqlx::query("INSERT INTO parties (id,display_name,is_customer,is_supplier,notes,created_by_user_id,source_context) VALUES ($1,$2,$3,$4,$5,$6,'import')")
            .bind(&id).bind(row.display_name.trim()).bind(row.is_customer).bind(row.is_supplier).bind(&row.notes).bind(actor_id).execute(&mut *transaction).await?;
        sqlx::query("INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload) VALUES ($1,$2,'party.import','party',$3,$4)")
            .bind(new_id()).bind(actor_id).bind(id).bind(json!({"import_key":key,"row_number":row.row_number})).execute(&mut *transaction).await?;
    }
    let result = ImportResult {
        parties_created: request.rows.len(),
        replayed: false,
    };
    sqlx::query("INSERT INTO party_import_commits (actor_user_id,idempotency_key,payload_hash,result) VALUES ($1,$2,$3,$4)")
        .bind(actor_id).bind(key).bind(payload_hash).bind(json!(result)).execute(&mut *transaction).await?;
    transaction.commit().await?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn row(name: &str) -> PartyImportRow {
        PartyImportRow {
            row_number: 2,
            display_name: name.into(),
            is_customer: true,
            is_supplier: false,
            notes: String::new(),
        }
    }
    #[test]
    fn rejects_invalid_duplicate_and_existing_names() {
        assert_eq!(
            validate_rows(
                &[row("Ali"), row(" ali "), row("Existing"), row("")],
                vec!["Existing".into()]
            )
            .unwrap()
            .len(),
            3
        );
    }
    #[test]
    fn requires_role_and_bounded_batch() {
        let mut party = row("Ali");
        party.is_customer = false;
        assert_eq!(validate_rows(&[party], vec![]).unwrap().len(), 1);
        assert!(validate_rows(&[], vec![]).is_err());
        assert!(validate_rows(&vec![row("Ali"); 501], vec![]).is_err());
    }
}
