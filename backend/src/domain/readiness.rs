use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::domain::business_type::BusinessType;
use crate::error::AppError;

const PERIOD_ACTION_HREF: &str = "/accounting?task=new-period";
const RETURN_ACTION_HREF: &str = "/invoices";

#[derive(Debug, Serialize)]
pub struct ReadinessStep {
    pub id: &'static str,
    pub label: &'static str,
    pub status: &'static str,
    pub description: String,
    pub action_label: &'static str,
    pub action_href: &'static str,
}

#[derive(Debug, Serialize)]
pub struct LocalReadiness {
    pub business_profile: BusinessType,
    pub overall_status: &'static str,
    pub observed_required_steps: usize,
    pub required_steps: usize,
    pub manual_review_steps: usize,
    pub total_steps: usize,
    pub steps: Vec<ReadinessStep>,
    pub deferred_scope: Vec<&'static str>,
}

pub async fn local_readiness(pool: &PgPool) -> Result<LocalReadiness, AppError> {
    let row = sqlx::query(
        "SELECT s.business_profile,
          (SELECT COUNT(*) FROM variants v JOIN products p ON p.id=v.product_id
            WHERE v.is_active AND p.is_active) AS variants,
          (SELECT COUNT(*) FROM variants v JOIN products p ON p.id=v.product_id
            WHERE v.is_active AND p.is_active AND v.tracking_mode='serialized') AS serialized,
          (SELECT COUNT(*) FROM variants v JOIN products p ON p.id=v.product_id
            WHERE v.is_active AND p.is_active AND v.tracking_mode='quantity') AS quantity,
          (SELECT COUNT(*) FROM users WHERE is_active AND role<>'owner') AS staff,
          (SELECT COUNT(*) FROM accounting_periods
            WHERE status='open'
              AND (clock_timestamp() AT TIME ZONE business_time_zone())::date BETWEEN starts_on AND ends_on) AS current_open_periods,
          (SELECT COUNT(*) FROM stock_cost_events e
            JOIN documents d ON d.id=e.document_id
            WHERE d.status='posted' AND d.doc_type<>'reversal'
              AND NOT EXISTS (SELECT 1 FROM documents r WHERE r.originating_document_id=d.id
              AND r.doc_type='reversal' AND r.status='posted')) AS stock_events,
          (SELECT COUNT(*) FROM documents d WHERE d.status='posted'
            AND d.doc_type IN ('supplier_purchase','customer_purchase')
            AND NOT EXISTS (SELECT 1 FROM documents r WHERE r.originating_document_id=d.id
              AND r.doc_type='reversal' AND r.status='posted')) AS purchases,
          (SELECT COUNT(*) FROM documents d WHERE d.status='posted' AND d.doc_type='sale'
            AND NOT EXISTS (SELECT 1 FROM documents r WHERE r.originating_document_id=d.id
              AND r.doc_type='reversal' AND r.status='posted')) AS sales,
          (SELECT COUNT(DISTINCT d.id) FROM documents d
            JOIN allocations a ON a.document_id=d.id
            JOIN subledger_entries target ON target.id=a.target_entry_id
            JOIN documents target_document ON target_document.id=target.document_id
            WHERE d.status='posted' AND d.doc_type='customer_receipt'
              AND NOT EXISTS (SELECT 1 FROM documents r WHERE r.originating_document_id=d.id
              AND r.doc_type='reversal' AND r.status='posted') AND target.entry_kind='receivable'
              AND a.amount < ABS(target.amount)
              AND target_document.status='posted'
              AND NOT EXISTS (SELECT 1 FROM documents tr WHERE tr.originating_document_id=target_document.id
              AND tr.doc_type='reversal' AND tr.status='posted')) AS partial_receipts,
          (SELECT COUNT(*) FROM documents d WHERE d.status='posted'
            AND d.doc_type IN ('sale_return','purchase_return')
            AND NOT EXISTS (SELECT 1 FROM documents r WHERE r.originating_document_id=d.id
              AND r.doc_type='reversal' AND r.status='posted')) AS returns,
          (SELECT COUNT(*) FROM cash_sessions
            WHERE status='closed' AND variance_amount=0) AS closed_tills,
          (SELECT COUNT(*) FROM audit_events) AS audit_events
         FROM shop_settings s WHERE s.id=1",
    )
    .fetch_one(pool)
    .await?;
    let business_type = BusinessType::parse(&row.try_get::<String, _>("business_profile")?)
        .ok_or_else(AppError::internal)?;
    let variants: i64 = row.try_get("variants")?;
    let serialized: i64 = row.try_get("serialized")?;
    let quantity: i64 = row.try_get("quantity")?;
    let catalog_ready = variants > 0
        && if business_type.starts_with_devices() {
            serialized > 0
        } else {
            quantity > 0
        };
    let mut steps = Vec::new();
    push_step(
        &mut steps,
        "profile",
        "Choose what your shop sells",
        true,
        business_type.checklist_line().into(),
        "Open Features",
        "/settings?section=capabilities",
    );
    push_step(
        &mut steps,
        "catalog",
        "Add your first item",
        catalog_ready,
        catalog_description(business_type, serialized, quantity),
        "Open catalog",
        "/catalog",
    );
    push_step(
        &mut steps,
        "team",
        "Add a staff member",
        row.try_get::<i64, _>("staff")? > 0,
        "Give cashiers access to selling and your accountant access to the books. Your owner account stays separate.".into(),
        "Open Team",
        "/settings?section=team",
    );
    push_step(
        &mut steps,
        "period",
        "Open the books for today",
        row.try_get::<i64, _>("current_open_periods")? > 0,
        "Sales and purchases need the books open for today.".into(),
        "Open accounting",
        PERIOD_ACTION_HREF,
    );
    steps.push(stock_activity_step(row.try_get::<i64, _>("stock_events")?));
    for (id, label, ready, description, action_label, action_href) in [
        (
            "purchase",
            "Record your first purchase",
            row.try_get::<i64, _>("purchases")? > 0,
            "Record stock you bought, so your stock and what you owe suppliers are right.",
            "Open purchases",
            "/purchases",
        ),
        (
            "sale",
            "Complete your first sale",
            row.try_get::<i64, _>("sales")? > 0,
            "Make a real sale to check prices, stock and the saved invoice.",
            "Open New sale",
            "/sell",
        ),
        (
            "receipt",
            "Take a part payment",
            row.try_get::<i64, _>("partial_receipts")? > 0,
            "Done once a customer has paid part of what they still owe on an invoice.",
            "Open Cash & payments",
            "/money",
        ),
        (
            "return",
            "Returns (optional)",
            row.try_get::<i64, _>("returns")? > 0,
            "When a customer really returns something, you can check it here. Don't make a return just for this list.",
            "Open invoices",
            RETURN_ACTION_HREF,
        ),
        (
            "till",
            "Close a till with no difference",
            row.try_get::<i64, _>("closed_tills")? > 0,
            "Count the cash when you close a till. Done when the count matches what should be in the till.",
            "Open Cash & payments",
            "/money?task=cash-shift",
        ),
        (
            "audit",
            "Check your first records together",
            false,
            "Look through your first purchase, sale, part payment, any return, till close and stock to make sure they match. Only you can confirm this, so it is never marked done.",
            "Open activity log",
            "/reports?kind=audit",
        ),
    ] {
        if id == "return" {
            push_optional_step(
                &mut steps,
                id,
                label,
                ready,
                description.into(),
                action_label,
                action_href,
            );
        } else if id == "audit" {
            let audit_events = row.try_get::<i64, _>("audit_events")?;
            steps.push(ReadinessStep {
                id,
                label,
                status: "review_required",
                description: format!(
                    "{description} {} to look through.",
                    count_phrase(audit_events, "activity entry", "activity entries")
                ),
                action_label,
                action_href,
            });
        } else {
            push_step(
                &mut steps,
                id,
                label,
                ready,
                description.into(),
                action_label,
                action_href,
            );
        }
    }
    let observed_required_steps = steps
        .iter()
        .filter(|step| step.status == "observed")
        .count();
    let required_steps = steps
        .iter()
        .filter(|step| matches!(step.status, "observed" | "missing"))
        .count();
    let manual_review_steps = steps
        .iter()
        .filter(|step| step.status == "review_required")
        .count();
    let overall_status = if observed_required_steps < required_steps {
        "setup_required"
    } else {
        "recorded_facts_require_review"
    };
    Ok(LocalReadiness {
        business_profile: business_type,
        overall_status,
        observed_required_steps,
        required_steps,
        manual_review_steps,
        total_steps: steps.len(),
        steps,
        deferred_scope: vec![
            "unit conversion and quantity precision policy",
            "credit limits and promotion stacking policy",
            "multi-location transfers, stocktakes, and expiry",
            "sales reservations and release policy",
            "production deployment, legal/tax certification, and hardware calibration",
        ],
    })
}

fn stock_activity_step(stock_events: i64) -> ReadinessStep {
    ReadinessStep {
        id: "opening_stock",
        label: "Add your starting stock",
        status: if stock_events > 0 { "observed" } else { "missing" },
        description: "Done once any stock is recorded, for example by a real purchase, so starting stock is optional when you begin with a purchase. This does not check that your starting numbers are right. Use real stock only, never test items.".into(),
        action_label: "Review accounting",
        action_href: "/accounting",
    }
}

fn catalog_description(business_type: BusinessType, devices: i64, accessories: i64) -> String {
    if business_type.starts_with_devices() {
        format!(
            "{} in the catalog. Add at least one device sold by IMEI or serial number.",
            count_phrase(devices, "device item", "device items")
        )
    } else {
        format!(
            "{} in the catalog. Add at least one item counted by quantity.",
            count_phrase(accessories, "item", "items")
        )
    }
}

/// "No items", "1 item", "5 items": never "item(s)".
fn count_phrase(count: i64, one: &str, many: &str) -> String {
    match count {
        0 => format!("No {many}"),
        1 => format!("1 {one}"),
        _ => format!("{count} {many}"),
    }
}

fn push_step(
    steps: &mut Vec<ReadinessStep>,
    id: &'static str,
    label: &'static str,
    ready: bool,
    description: String,
    action_label: &'static str,
    action_href: &'static str,
) {
    steps.push(ReadinessStep {
        id,
        label,
        status: if ready { "observed" } else { "missing" },
        description,
        action_label,
        action_href,
    });
}

fn push_optional_step(
    steps: &mut Vec<ReadinessStep>,
    id: &'static str,
    label: &'static str,
    observed: bool,
    description: String,
    action_label: &'static str,
    action_href: &'static str,
) {
    steps.push(ReadinessStep {
        id,
        label,
        status: if observed {
            "optional_observed"
        } else {
            "optional_not_recorded"
        },
        description,
        action_label,
        action_href,
    });
}

#[cfg(test)]
mod tests {
    use super::{
        BusinessType, PERIOD_ACTION_HREF, RETURN_ACTION_HREF, catalog_description, count_phrase,
        push_optional_step, push_step, stock_activity_step,
    };

    #[test]
    fn period_readiness_links_to_new_period_task() {
        let mut steps = Vec::new();
        push_step(
            &mut steps,
            "period",
            "Open the books for today",
            false,
            String::new(),
            "Open accounting",
            PERIOD_ACTION_HREF,
        );
        assert_eq!(steps[0].action_href, "/accounting?task=new-period");
        assert_eq!(steps[0].status, "missing");
    }

    #[test]
    fn return_readiness_links_to_invoices() {
        let mut steps = Vec::new();
        push_optional_step(
            &mut steps,
            "return",
            "Return history is optional",
            true,
            String::new(),
            "Open sales",
            RETURN_ACTION_HREF,
        );
        assert_eq!(steps[0].action_href, "/invoices");
        assert_eq!(steps[0].status, "optional_observed");
    }

    #[test]
    fn stock_activity_requires_a_recorded_event() {
        let step = stock_activity_step(0);
        assert_eq!(step.id, "opening_stock");
        assert_eq!(step.status, "missing");
        assert_eq!(step.action_label, "Review accounting");
        assert_eq!(step.action_href, "/accounting");
    }

    #[test]
    fn recorded_stock_activity_does_not_certify_opening_balances() {
        let step = stock_activity_step(1);
        assert_eq!(step.id, "opening_stock");
        assert_eq!(step.status, "observed");
        assert_eq!(step.label, "Add your starting stock");
        assert!(step.description.contains("real purchase"));
        assert!(step.description.contains("starting stock is optional"));
        assert!(
            step.description
                .contains("does not check that your starting numbers are right")
        );
        assert!(step.description.contains("never test items"));
    }

    #[test]
    fn checklist_counts_read_as_plain_words() {
        assert_eq!(count_phrase(0, "item", "items"), "No items");
        assert_eq!(count_phrase(1, "item", "items"), "1 item");
        assert_eq!(count_phrase(5, "item", "items"), "5 items");
        assert_eq!(
            catalog_description(BusinessType::Electronics, 5, 0),
            "5 device items in the catalog. Add at least one device sold by IMEI or serial number."
        );
        assert_eq!(
            catalog_description(BusinessType::GeneralRetail, 0, 0),
            "No items in the catalog. Add at least one item counted by quantity."
        );
        assert!(
            BusinessType::Electronics
                .checklist_line()
                .starts_with("Set to phones")
        );
        assert!(
            BusinessType::GeneralRetail
                .checklist_line()
                .starts_with("Set to general retail")
        );
        assert!(
            BusinessType::Restaurant
                .checklist_line()
                .starts_with("Set to restaurant.")
        );
        assert!(
            BusinessType::Cafe
                .checklist_line()
                .starts_with("Set to café.")
        );
        assert!(
            BusinessType::Clothing
                .checklist_line()
                .starts_with("Set to clothing.")
        );
        assert!(
            BusinessType::Hotel
                .checklist_line()
                .starts_with("Set to hotel.")
        );
    }
}
