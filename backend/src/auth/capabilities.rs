//! Stable capability names preserve existing role privileges. Document-kind
//! checks and redaction remain mandatory after the coarse capability gate.
//!
//! Per-person adjustments (owner decision 12 Oct 2026, migration 0083): the
//! role sets each capability's default; an owner may turn listed permissions
//! off for an accountant or cashier, and turn `price_override` / `backdate`
//! on for a cashier. Owners/admins always keep their role defaults and ignore
//! stored adjustments. Adjustments never widen what a role can see: cost,
//! profit and document-kind redaction stay role-based.
use crate::auth::extract::Role;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Capability {
    SalesDocumentRead,
    SalesDocumentWrite,
    SalesDocumentIssue,
    CustomerPaymentRecord,
    SupplierPaymentRecord,
    CorrectionIssue,
    DocumentExport,
    FinancialExport,
    DeliveryRequest,
    MemberManage,
    BusinessConfigure,
    CreditOverride,
    PriceOverride,
    Backdate,
    SaleReturn,
    DocumentReverse,
    PurchaseRecord,
    CatalogWrite,
    StockManage,
    PartyWrite,
    /// Add, change and remove a register's fields and save shared views
    /// (owner decision 15 Nov 2026).
    SchemaManage,
}

/// One stored per-person adjustment, already parsed. Rows with unknown keys
/// are dropped when loaded; rows that are not adjustable for the person's
/// current role are ignored when evaluated.
pub type PermissionOverride = (Capability, bool);

impl Capability {
    pub const ALL: [Self; 21] = [
        Self::SalesDocumentRead,
        Self::SalesDocumentWrite,
        Self::SalesDocumentIssue,
        Self::CustomerPaymentRecord,
        Self::SupplierPaymentRecord,
        Self::CorrectionIssue,
        Self::DocumentExport,
        Self::FinancialExport,
        Self::DeliveryRequest,
        Self::MemberManage,
        Self::BusinessConfigure,
        Self::CreditOverride,
        Self::PriceOverride,
        Self::Backdate,
        Self::SaleReturn,
        Self::DocumentReverse,
        Self::PurchaseRecord,
        Self::CatalogWrite,
        Self::StockManage,
        Self::PartyWrite,
        Self::SchemaManage,
    ];

    /// Per-person permissions in the order the owner sees them. Every other
    /// capability is fixed by role.
    pub const PERSONAL: [Self; 13] = [
        Self::PriceOverride,
        Self::Backdate,
        Self::SaleReturn,
        Self::CustomerPaymentRecord,
        Self::DeliveryRequest,
        Self::CorrectionIssue,
        Self::DocumentReverse,
        Self::PurchaseRecord,
        Self::SupplierPaymentRecord,
        Self::CatalogWrite,
        Self::StockManage,
        Self::PartyWrite,
        Self::SchemaManage,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::SalesDocumentRead => "sales_document_read",
            Self::SalesDocumentWrite => "sales_document_write",
            Self::SalesDocumentIssue => "sales_document_issue",
            Self::CustomerPaymentRecord => "customer_payment_record",
            Self::SupplierPaymentRecord => "supplier_payment_record",
            Self::CorrectionIssue => "correction_issue",
            Self::DocumentExport => "document_export",
            Self::FinancialExport => "financial_export",
            Self::DeliveryRequest => "delivery_request",
            Self::MemberManage => "member_manage",
            Self::BusinessConfigure => "business_configure",
            Self::CreditOverride => "credit_override",
            Self::PriceOverride => "price_override",
            Self::Backdate => "backdate",
            Self::SaleReturn => "sale_return",
            Self::DocumentReverse => "document_reverse",
            Self::PurchaseRecord => "purchase_record",
            Self::CatalogWrite => "catalog_write",
            Self::StockManage => "stock_manage",
            Self::PartyWrite => "party_write",
            Self::SchemaManage => "schema_manage",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|capability| capability.as_str() == value)
    }

    /// Role default, before any per-person adjustment.
    pub fn allowed(self, role: Role) -> bool {
        match self {
            Self::SalesDocumentRead
            | Self::SalesDocumentWrite
            | Self::SalesDocumentIssue
            | Self::CustomerPaymentRecord
            | Self::DocumentExport
            | Self::DeliveryRequest
            | Self::SaleReturn
            | Self::PartyWrite => true,
            Self::SupplierPaymentRecord
            | Self::CorrectionIssue
            | Self::FinancialExport
            | Self::PriceOverride
            | Self::Backdate
            | Self::DocumentReverse
            | Self::PurchaseRecord
            | Self::CatalogWrite
            | Self::StockManage
            | Self::SchemaManage => role != Role::Cashier,
            Self::MemberManage | Self::BusinessConfigure | Self::CreditOverride => {
                role == Role::Owner
            }
        }
    }

    /// Whether an owner may change this permission for a person with `role`:
    /// never for owners/admins or role-fixed capabilities; a default-on
    /// permission may be turned off; a cashier may additionally be granted
    /// price changes and earlier-date posting.
    pub fn adjustable(self, role: Role) -> bool {
        if role == Role::Owner || !Self::PERSONAL.contains(&self) {
            return false;
        }
        self.allowed(role)
            || (role == Role::Cashier && matches!(self, Self::PriceOverride | Self::Backdate))
    }

    /// Effective permission: the role default, replaced by a stored
    /// adjustment only where that adjustment is allowed for the role.
    pub fn effective(self, role: Role, overrides: &[PermissionOverride]) -> bool {
        if self.adjustable(role)
            && let Some((_, allowed)) = overrides.iter().find(|(key, _)| *key == self)
        {
            return *allowed;
        }
        self.allowed(role)
    }

    pub fn effective_for(role: Role, overrides: &[PermissionOverride]) -> Vec<Self> {
        Self::ALL
            .into_iter()
            .filter(|capability| capability.effective(role, overrides))
            .collect()
    }
}

/// Parse stored `(permission, allowed)` rows, dropping unknown keys.
pub fn parse_overrides(keys: Vec<String>, allowed: Vec<bool>) -> Vec<PermissionOverride> {
    keys.iter()
        .zip(allowed)
        .filter_map(|(key, allowed)| Capability::parse(key).map(|capability| (capability, allowed)))
        .collect()
}

/// One row of the owner's per-person permission list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PermissionView {
    pub key: Capability,
    pub allowed: bool,
    pub default: bool,
    pub adjustable: bool,
}

pub fn permission_views(role: Role, overrides: &[PermissionOverride]) -> Vec<PermissionView> {
    Capability::PERSONAL
        .into_iter()
        .map(|key| PermissionView {
            key,
            allowed: key.effective(role, overrides),
            default: key.allowed(role),
            adjustable: key.adjustable(role),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cashier_customer_receipts_do_not_grant_supplier_or_member_privileges() {
        assert!(Capability::CustomerPaymentRecord.allowed(Role::Cashier));
        assert!(!Capability::SupplierPaymentRecord.allowed(Role::Cashier));
        assert!(!Capability::MemberManage.allowed(Role::Cashier));
        assert!(!Capability::CreditOverride.allowed(Role::Accountant));
        assert!(Capability::SupplierPaymentRecord.allowed(Role::Accountant));
    }

    #[test]
    fn role_defaults_match_the_owner_permission_table() {
        // (key, owner, accountant, cashier)
        let table = [
            (Capability::PriceOverride, true, true, false),
            (Capability::Backdate, true, true, false),
            (Capability::SaleReturn, true, true, true),
            (Capability::CustomerPaymentRecord, true, true, true),
            (Capability::DeliveryRequest, true, true, true),
            (Capability::CorrectionIssue, true, true, false),
            (Capability::DocumentReverse, true, true, false),
            (Capability::PurchaseRecord, true, true, false),
            (Capability::SupplierPaymentRecord, true, true, false),
            (Capability::CatalogWrite, true, true, false),
            (Capability::StockManage, true, true, false),
            (Capability::PartyWrite, true, true, true),
            (Capability::SchemaManage, true, true, false),
        ];
        assert_eq!(table.len(), Capability::PERSONAL.len());
        for (key, owner, accountant, cashier) in table {
            assert_eq!(key.allowed(Role::Owner), owner, "{key:?}");
            assert_eq!(key.allowed(Role::Accountant), accountant, "{key:?}");
            assert_eq!(key.allowed(Role::Cashier), cashier, "{key:?}");
        }
    }

    #[test]
    fn adjustability_follows_role_and_cashier_grant_list() {
        for key in Capability::ALL {
            assert!(!key.adjustable(Role::Owner), "{key:?}");
        }
        for key in [
            Capability::MemberManage,
            Capability::BusinessConfigure,
            Capability::CreditOverride,
            Capability::SalesDocumentRead,
            Capability::SalesDocumentWrite,
            Capability::SalesDocumentIssue,
            Capability::DocumentExport,
            Capability::FinancialExport,
        ] {
            assert!(!key.adjustable(Role::Accountant), "{key:?}");
            assert!(!key.adjustable(Role::Cashier), "{key:?}");
        }
        for key in Capability::PERSONAL {
            assert!(key.adjustable(Role::Accountant), "{key:?}");
        }
        let cashier: Vec<_> = Capability::PERSONAL
            .into_iter()
            .filter(|key| key.adjustable(Role::Cashier))
            .collect();
        assert_eq!(
            cashier,
            vec![
                Capability::PriceOverride,
                Capability::Backdate,
                Capability::SaleReturn,
                Capability::CustomerPaymentRecord,
                Capability::DeliveryRequest,
                Capability::PartyWrite,
            ]
        );
    }

    #[test]
    fn overrides_adjust_only_where_allowed_and_owners_ignore_them() {
        let all_off: Vec<_> = Capability::ALL
            .into_iter()
            .map(|key| (key, false))
            .collect();
        assert_eq!(
            Capability::effective_for(Role::Owner, &all_off),
            Capability::ALL.to_vec()
        );
        let accountant = Capability::effective_for(Role::Accountant, &all_off);
        for key in Capability::PERSONAL {
            assert!(!accountant.contains(&key), "{key:?}");
        }
        // Role-fixed capabilities survive even a stored "off" row.
        assert!(accountant.contains(&Capability::FinancialExport));
        assert!(accountant.contains(&Capability::SalesDocumentIssue));

        let all_on: Vec<_> = Capability::ALL.into_iter().map(|key| (key, true)).collect();
        let cashier = Capability::effective_for(Role::Cashier, &all_on);
        assert!(cashier.contains(&Capability::PriceOverride));
        assert!(cashier.contains(&Capability::Backdate));
        // Never granted to a cashier, whatever is stored.
        for key in [
            Capability::CorrectionIssue,
            Capability::DocumentReverse,
            Capability::PurchaseRecord,
            Capability::SupplierPaymentRecord,
            Capability::CatalogWrite,
            Capability::StockManage,
            Capability::SchemaManage,
            Capability::FinancialExport,
            Capability::MemberManage,
            Capability::CreditOverride,
        ] {
            assert!(!cashier.contains(&key), "{key:?}");
        }
        let cashier_defaults = Capability::effective_for(Role::Cashier, &[]);
        assert!(cashier_defaults.contains(&Capability::SaleReturn));
        assert!(!cashier_defaults.contains(&Capability::PriceOverride));
    }

    #[test]
    fn keys_round_trip_and_unknown_rows_are_dropped() {
        for key in Capability::ALL {
            assert_eq!(Capability::parse(key.as_str()), Some(key));
            assert_eq!(
                serde_json::to_value(key).unwrap(),
                serde_json::json!(key.as_str())
            );
        }
        let parsed = parse_overrides(
            vec!["backdate".into(), "teleport".into(), "sale_return".into()],
            vec![true, true, false],
        );
        assert_eq!(
            parsed,
            vec![
                (Capability::Backdate, true),
                (Capability::SaleReturn, false)
            ]
        );
    }

    #[test]
    fn permission_views_report_effective_default_and_adjustable() {
        let views = permission_views(Role::Cashier, &[(Capability::PriceOverride, true)]);
        assert_eq!(views.len(), 13);
        assert_eq!(
            views[0],
            PermissionView {
                key: Capability::PriceOverride,
                allowed: true,
                default: false,
                adjustable: true,
            }
        );
        let correction = views
            .iter()
            .find(|view| view.key == Capability::CorrectionIssue)
            .unwrap();
        assert!(!correction.allowed && !correction.default && !correction.adjustable);
        assert!(
            permission_views(Role::Owner, &[])
                .iter()
                .all(|view| view.allowed && view.default && !view.adjustable)
        );
    }
}
