//! Display adapter only; shared canonical facts and hash stay S2-owned.
use super::contract::*;
use crate::domain::ledger::document_snapshot::{
    DocumentIdentity, IdentityProvenance, RenderAmounts, RenderDocument, RenderService,
    render_document_sha256,
};

pub fn from_render_document(
    business_id: &str,
    document: &RenderDocument,
) -> DeliveryResult<RenderSnapshot> {
    if !supported_document_type(&document.document_type)
        || document.contract_version != 1
        || !crate::locale::is_currency_code(&document.currency)
        || document.tax_applied
    {
        return Err(DeliveryError::Validation("unsupported document contract"));
    }
    let legacy = matches!(
        document.identity_provenance,
        IdentityProvenance::LegacyUnknown
    );
    let issuer = &document.issuer;
    let business_identity = recorded_identity_facts(issuer);
    let customer_identity = document
        .customer
        .as_ref()
        .map(recorded_identity_facts)
        .unwrap_or_default();
    let customer_name = match &document.customer {
        Some(identity) => Some(
            identity
                .name
                .clone()
                .unwrap_or_else(|| "Historical party identity unavailable".into()),
        ),
        None if legacy || document.party_id.is_some() => {
            Some("Historical party identity unavailable".into())
        }
        None => None,
    };
    let mut references = Vec::new();
    if let Some(reference) = &document.references.originating_document_id {
        references.push(DisplayFact {
            label: "Originating document".into(),
            value: reference.clone(),
        });
    }
    if let Some(reference) = &document.references.linked_document_id {
        references.push(DisplayFact {
            label: "Linked document".into(),
            value: reference.clone(),
        });
    }
    let mut terms = Vec::new();
    if let Some(days) = document.terms.payment_terms_days {
        terms.push(DisplayFact {
            label: "Payment terms (days)".into(),
            value: days.to_string(),
        });
    }
    if let Some(due) = &document.terms.due_on {
        terms.push(DisplayFact {
            label: "Due date".into(),
            value: due.clone(),
        });
    }
    terms.push(DisplayFact {
        label: "Terms provenance".into(),
        value: document.terms.provenance.clone(),
    });
    if let Some(offer) = &document.accepted_offer {
        if offer.business_id != business_id {
            return Err(DeliveryError::Forbidden);
        }
        if let Some(value) = &offer.offered_terms {
            terms.push(DisplayFact {
                label: "Accepted offer terms".into(),
                value: value.clone(),
            });
        }
        if let Some(value) = &offer.customer_reference {
            references.push(DisplayFact {
                label: "Accepted customer reference".into(),
                value: value.clone(),
            });
        }
        if let Some(days) = offer.payment_terms_days {
            terms.push(DisplayFact {
                label: "Accepted payment terms (days)".into(),
                value: days.to_string(),
            });
        }
        references.push(DisplayFact {
            label: "Accepted quotation".into(),
            value: offer.quote_id.clone(),
        });
    }
    // Frozen customer-visible presentation (0077); internal memo never appears.
    if let Some(presentation) = &document.presentation {
        if let Some(value) = &presentation.customer_reference {
            references.push(DisplayFact {
                label: "Customer reference".into(),
                value: value.clone(),
            });
        }
        if let Some(value) = &presentation.customer_notes {
            references.push(DisplayFact {
                label: "Notes".into(),
                value: value.clone(),
            });
        }
    }
    let lines = document
        .lines
        .iter()
        .filter(|line| line.line_kind != "account")
        .map(|line| {
            let identity = &line.identity;
            let mut facts = Vec::new();
            for value in [
                &identity.brand,
                &identity.variant_name,
                &identity.sku,
                &identity.pack_name,
                &identity.pack_symbol,
            ]
            .into_iter()
            .flatten()
            {
                facts.push(value.clone());
            }
            facts.extend(identity.imeis.iter().map(|value| format!("IMEI {value}")));
            if let Some(serial) = &identity.serial {
                facts.push(format!("Serial {serial}"));
            }
            for option in line.options.iter().flatten() {
                // A free choice reads without a price, whatever the shop's
                // money scale ("0.00" or "0.000").
                let free = option
                    .price
                    .parse::<rust_decimal::Decimal>()
                    .is_ok_and(|price| price.is_zero());
                facts.push(if free {
                    format!("{}: {}", option.group, option.name)
                } else {
                    format!("{}: {} +{}", option.group, option.name, option.price)
                });
            }
            if line.net_amount.is_none() {
                facts.push(
                    "Recorded gross amount; historical net line entitlement unavailable".into(),
                );
            }
            RenderLine {
                description: identity
                    .product_name
                    .clone()
                    .or_else(|| identity.service_name.clone())
                    .unwrap_or_else(|| "Historical item identity unavailable".into()),
                identity: facts,
                quantity: identity
                    .transaction_quantity
                    .clone()
                    .unwrap_or_else(|| line.quantity.clone()),
                unit_price: identity
                    .transaction_unit_price
                    .clone()
                    .unwrap_or_else(|| line.unit_price.clone()),
                amount: line
                    .net_amount
                    .clone()
                    .unwrap_or_else(|| line.gross_amount.clone()),
                discount: line.line_discount_amount.as_ref().map(|amount| {
                    match &line.line_discount_percent {
                        Some(percent) => format!("{amount} ({percent}%)"),
                        None => amount.clone(),
                    }
                }),
            }
        })
        .collect();
    let supplier = matches!(
        document.document_type.as_str(),
        "supplier_purchase"
            | "purchase_return"
            | "supplier_payment"
            | "supplier_advance"
            | "supplier_advance_refund"
    );
    let snapshot = RenderSnapshot {
        business_id: business_id.into(),
        document_id: document.document_id.clone(),
        snapshot_version: document.snapshot_version,
        snapshot_checksum: render_document_sha256(document)
            .map_err(|_| DeliveryError::Integrity)?,
        identity_provenance: if legacy {
            "legacy_unknown"
        } else {
            "recorded_at_issue"
        }
        .into(),
        document_number: document.document_number.clone(),
        document_label: match document.document_type.as_str() {
            "sale" => "Invoice",
            "supplier_purchase" => "Supplier bill",
            "customer_purchase" => "Purchase from customer",
            "sale_return" => "Sales return",
            "sale_credit_note" => "Credit note",
            "purchase_return" => "Supplier return",
            "customer_receipt" => "Customer receipt",
            "supplier_payment" => "Supplier payment",
            "customer_deposit" => "Customer deposit",
            "customer_deposit_refund" => "Deposit refund",
            "supplier_advance" => "Supplier advance",
            "supplier_advance_refund" => "Advance refund",
            _ => "Business document",
        }
        .into(),
        counterparty_label: if supplier { "Supplier" } else { "Customer" }.into(),
        document_state: if legacy {
            "Historical record; identity provenance unknown"
        } else {
            "Recorded at issue"
        }
        .into(),
        transaction_date: document.transaction_date.clone(),
        transaction_date_source: document.transaction_date_source.clone(),
        issued_on: document
            .issued_at
            .clone()
            .unwrap_or_else(|| "Historical issue date unavailable".into()),
        currency: document.currency.clone(),
        business_name: issuer
            .name
            .clone()
            .unwrap_or_else(|| "Historical issuer identity unavailable".into()),
        business_identity,
        customer_name,
        customer_identity,
        references,
        terms,
        lines,
        totals: amount_facts(&document.amounts, &document.currency),
        payment_at_posting: vec![DisplayFact {
            label: format!("Original on-account {} (at posting)", document.currency),
            value: document.original_on_account.clone(),
        }],
        customer_note: None,
        // Frozen at sale issue only; other document types never capture it.
        issuer_presentation: document.issuer_presentation.clone(),
        service: document
            .service
            .as_ref()
            .map(service_facts)
            .unwrap_or_default(),
        title: None,
        appearance: None,
        prepared_by: None,
        headline: None,
        meta: Vec::new(),
    };
    let snapshot = with_invoice_look(snapshot, document);
    snapshot.validate()?;
    Ok(snapshot)
}

/// Version 2 facts (0136) for a sale that froze a look: its title, the
/// number/issued/due rows and the lead amount line. Other documents and
/// sales without a look are returned unchanged.
fn with_invoice_look(mut snapshot: RenderSnapshot, document: &RenderDocument) -> RenderSnapshot {
    let Some(appearance) = document.appearance.clone() else {
        return snapshot;
    };
    let due = document.terms.due_on.as_deref().map(display_day);
    snapshot.meta.push(DisplayFact {
        label: "Invoice no.".into(),
        value: snapshot.document_number.clone(),
    });
    if let Some(day) = &document.transaction_date {
        snapshot.meta.push(DisplayFact {
            label: "Issued".into(),
            value: display_day(day),
        });
    }
    if let Some(due) = &due {
        snapshot.meta.push(DisplayFact {
            label: "Due".into(),
            value: match document.terms.payment_terms_days {
                Some(days) if days > 0 => format!("{days} days · {due}"),
                _ => due.clone(),
            },
        });
    }
    snapshot.headline = Some(DisplayFact {
        label: due.map(|due| format!("due {due}")).unwrap_or_default(),
        value: document.amounts.total.clone(),
    });
    snapshot.title = document.title.clone();
    snapshot.appearance = Some(appearance);
    snapshot
}

/// Subtotal, discount, tax, then the service charge and tip when the sale
/// has them (0122), then the total.
fn amount_facts(amounts: &RenderAmounts, currency: &str) -> Vec<DisplayFact> {
    let mut facts = vec![
        DisplayFact {
            label: format!("Subtotal {currency}"),
            value: amounts.subtotal.clone(),
        },
        DisplayFact {
            label: format!("Discount {currency}"),
            value: amounts.discount.clone(),
        },
        DisplayFact {
            label: format!("Tax {currency}"),
            value: amounts.tax.clone(),
        },
    ];
    if let Some(service_charge) = &amounts.service_charge {
        let label = match &amounts.service_charge_percent {
            Some(percent) => format!("Service charge {percent}% {currency}"),
            None => format!("Service charge {currency}"),
        };
        facts.push(DisplayFact {
            label,
            value: service_charge.clone(),
        });
    }
    if let Some(tip) = &amounts.tip {
        facts.push(DisplayFact {
            label: format!("Tip {currency}"),
            value: tip.clone(),
        });
    }
    facts.push(DisplayFact {
        label: format!("Total {currency}"),
        value: amounts.total.clone(),
    });
    facts
}

/// "Order 12", "Dine in", "Table 4", "2 guests" as labelled facts (0120).
pub fn service_facts(service: &RenderService) -> Vec<DisplayFact> {
    let mut facts = vec![
        DisplayFact {
            label: "Order".into(),
            value: service.order_number.to_string(),
        },
        DisplayFact {
            label: "Served".into(),
            value: match service.order_type.as_str() {
                "dine_in" => "Dine in",
                "takeaway" => "Takeaway",
                "delivery" => "Delivery",
                other => other,
            }
            .into(),
        },
    ];
    if let Some(table) = &service.table_label {
        facts.push(DisplayFact {
            label: "Table".into(),
            value: table.clone(),
        });
    }
    if let Some(guests) = service.guests {
        facts.push(DisplayFact {
            label: "Guests".into(),
            value: guests.to_string(),
        });
    }
    facts
}

pub struct LedgerSnapshotSource;
impl super::service::SnapshotSource for LedgerSnapshotSource {
    fn load<'a>(
        &'a self,
        pool: &'a sqlx::PgPool,
        access: &'a super::repository::DeliveryAccess,
        document_id: &'a str,
        expected_version: i32,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = DeliveryResult<RenderSnapshot>> + Send + 'a>,
    > {
        Box::pin(async move {
            access.validate()?;
            let mut tx = pool.begin().await?;
            let document = crate::domain::ledger::document_snapshot::load_render_document(
                &mut tx,
                document_id,
            )
            .await
            .map_err(|error| {
                if error.code == "not_found" {
                    DeliveryError::NotFound
                } else {
                    DeliveryError::Storage
                }
            })?;
            if document.snapshot_version != expected_version {
                return Err(DeliveryError::VersionConflict);
            }
            let snapshot = from_render_document(&access.business_id, &document)?;
            tx.commit().await?;
            Ok(snapshot)
        })
    }
}

/// S2 party-profile contract cfabde3: immutable DTO fields only.
/// Owning quote adapters may reuse this after their authorization/hash checks.
/// No party repository, live profile, normalization or invented legacy identity.
pub fn recorded_identity_facts(identity: &DocumentIdentity) -> Vec<String> {
    let mut facts = Vec::new();
    if let Some(legal_name) = &identity.legal_name {
        facts.push(format!("Legal name: {legal_name}"));
    }
    if let Some(address) = &identity.address {
        facts.push(address.clone());
    }
    if let Some(contact_name) = &identity.contact_name {
        facts.push(format!("Contact name: {contact_name}"));
    }
    facts.extend(
        [
            identity.phone.as_deref().map(crate::phone::display),
            identity.email.clone(),
        ]
        .into_iter()
        .flatten(),
    );
    facts
}

/// Accounting/inventory/warranty entries are not commercial invoices.
pub fn supported_document_type(kind: &str) -> bool {
    matches!(
        kind,
        "sale"
            | "sale_credit_note"
            | "sale_return"
            | "supplier_purchase"
            | "customer_purchase"
            | "purchase_return"
            | "customer_receipt"
            | "customer_deposit"
            | "customer_deposit_refund"
            | "supplier_payment"
            | "supplier_advance"
            | "supplier_advance_refund"
    )
}
