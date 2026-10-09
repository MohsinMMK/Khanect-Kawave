use serde::Serialize;
use sqlx::{PgPool, Row};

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
    pub business_profile: String,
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
            WHERE status='open' AND CURRENT_DATE BETWEEN starts_on AND ends_on) AS current_open_periods,
          (SELECT COUNT(*) FROM stock_cost_events e
            JOIN documents d ON d.id=e.document_id
            WHERE d.status='posted' AND d.reversed_by_document_id IS NULL) AS stock_events,
          (SELECT COUNT(*) FROM documents WHERE status='posted'
            AND reversed_by_document_id IS NULL
            AND doc_type IN ('supplier_purchase','customer_purchase')) AS purchases,
          (SELECT COUNT(*) FROM documents WHERE status='posted'
            AND reversed_by_document_id IS NULL AND doc_type='sale') AS sales,
          (SELECT COUNT(DISTINCT d.id) FROM documents d
            JOIN allocations a ON a.document_id=d.id
            JOIN subledger_entries target ON target.id=a.target_entry_id
            JOIN documents target_document ON target_document.id=target.document_id
            WHERE d.status='posted' AND d.reversed_by_document_id IS NULL
              AND d.doc_type='customer_receipt' AND target.entry_kind='receivable'
              AND a.amount < ABS(target.amount)
              AND target_document.status='posted'
              AND target_document.reversed_by_document_id IS NULL) AS partial_receipts,
          (SELECT COUNT(*) FROM documents WHERE status='posted'
            AND reversed_by_document_id IS NULL
            AND doc_type IN ('sale_return','purchase_return')) AS returns,
          (SELECT COUNT(*) FROM cash_sessions
            WHERE status='closed' AND variance_amount=0) AS closed_tills,
          (SELECT COUNT(*) FROM audit_events) AS audit_events
         FROM shop_settings s WHERE s.id=1",
    )
    .fetch_one(pool)
    .await?;
    let profile: String = row.try_get("business_profile")?;
    let variants: i64 = row.try_get("variants")?;
    let serialized: i64 = row.try_get("serialized")?;
    let quantity: i64 = row.try_get("quantity")?;
    let catalog_ready = variants > 0
        && if profile == "electronics" {
            serialized > 0
        } else {
            quantity > 0
        };
    let mut steps = Vec::new();
    push_step(
        &mut steps,
        "profile",
        "Profile configuration is recorded",
        true,
        format!(
            "{} profile is stored as shop policy.",
            profile.replace('_', " ")
        ),
        "Inspect profile",
        "/settings?section=capabilities",
    );
    push_step(
        &mut steps,
        "catalog",
        "Create the first sellable item",
        catalog_ready,
        if profile == "electronics" {
            format!("{serialized} active serialized variant(s); electronics needs at least one.")
        } else {
            format!("{quantity} active quantity variant(s); general retail needs at least one.")
        },
        "Open catalog",
        "/catalog",
    );
    push_step(
        &mut steps,
        "team",
        "Add an operating staff account",
        row.try_get::<i64, _>("staff")? > 0,
        "Use cashier for selling and accountant for books access; owner remains protected.".into(),
        "Manage team",
        "/settings?section=team",
    );
    push_step(
        &mut steps,
        "period",
        "Open an accounting period",
        row.try_get::<i64, _>("current_open_periods")? > 0,
        "An open accounting period must include today's date; a historical or future open period does not satisfy this fact.".into(),
        "Open accounting",
        PERIOD_ACTION_HREF,
    );
    steps.push(stock_activity_step(row.try_get::<i64, _>("stock_events")?));
    for (id, label, ready, description, action_label, action_href) in [
        (
            "purchase",
            "Post a pilot purchase",
            row.try_get::<i64, _>("purchases")? > 0,
            "Verify inventory and supplier liability from one posted source.",
            "Open purchases",
            "/purchases",
        ),
        (
            "sale",
            "Post a pilot sale",
            row.try_get::<i64, _>("sales")? > 0,
            "Verify revenue, inventory cost, and the immutable invoice snapshot.",
            "Open sell",
            "/sell",
        ),
        (
            "receipt",
            "Partial customer receipt history is recorded",
            row.try_get::<i64, _>("partial_receipts")? > 0,
            "Observed only when an unreversed receipt allocation was smaller than its unreversed receivable's original amount; this does not prove one linked pilot run.",
            "Open money",
            "/money",
        ),
        (
            "return",
            "Return history is optional",
            row.try_get::<i64, _>("returns")? > 0,
            "A real linked return can be inspected when business history contains one. Do not create an artificial production return for readiness.",
            "Open sales",
            RETURN_ACTION_HREF,
        ),
        (
            "till",
            "Close and reconcile a till",
            row.try_get::<i64, _>("closed_tills")? > 0,
            "Counted cash and variance must reconcile before pilot sign-off.",
            "Open money",
            "/money?task=cash-shift",
        ),
        (
            "audit",
            "Review the linked pilot and audit trail",
            false,
            "A human owner must verify that the chosen purchase, sale, partial receipt, return if applicable, till close, stock, subledger, and journals belong to a coherent run. Audit-row existence never records that review.",
            "Open audit report",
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
                    "{description} {audit_events} audit row(s) are available for inspection."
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
        business_profile: profile,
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
        label: "Stock activity is recorded",
        status: if stock_events > 0 { "observed" } else { "missing" },
        description: "This fact counts stock activity from unreversed posted documents. Opening stock is optional when starting from a real purchase; this does not verify opening balances or their accuracy. Never seed placeholder data.".into(),
        action_label: "Review accounting",
        action_href: "/accounting",
    }
}

#[allow(clippy::too_many_arguments)]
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

#[allow(clippy::too_many_arguments)]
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
        PERIOD_ACTION_HREF, RETURN_ACTION_HREF, push_optional_step, push_step, stock_activity_step,
    };

    #[test]
    fn period_readiness_links_to_new_period_task() {
        let mut steps = Vec::new();
        push_step(
            &mut steps,
            "period",
            "Open an accounting period",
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
        assert_eq!(step.label, "Stock activity is recorded");
        assert!(step.description.contains("real purchase"));
        assert!(step.description.contains("Opening stock is optional"));
        assert!(
            step.description
                .contains("does not verify opening balances or their accuracy")
        );
        assert!(step.description.contains("Never seed placeholder data"));
    }
}
