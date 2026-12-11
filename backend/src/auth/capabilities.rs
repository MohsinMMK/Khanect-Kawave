//! Stable capability names preserve existing role privileges. Document-kind
//! checks and redaction remain mandatory after the coarse capability gate.
//!
//! Per-person adjustments (owner decision 12 Oct 2026, migration 0083): the
//! role sets each capability's default; an owner may turn listed permissions
//! off for an accountant or cashier, and turn `price_override` / `backdate`
//! on for a cashier. Owners/admins always keep their role defaults and ignore
//! stored adjustments. Adjustments never widen what a role can see: cost,
//! profit and document-kind redaction stay role-based.
//!
//! Jobs (wave 1.3) sit on top of the role and set the defaults: a Waiter
//! takes orders but not money, and Kitchen only moves tickets. Adjustments
//! stay personal differences from the job's defaults.
use crate::auth::extract::Role;
use crate::auth::job::Job;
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
    /// Move kitchen tickets between their lanes.
    KitchenUpdate,
    /// Mark rooms clean, dirty or out of use.
    RoomsUpdate,
    /// Add, change and switch off agents and their chat settings (owner
    /// default; manager and accountant adjustable, 12 Dec 2026).
    AgentsManage,
}

/// One stored per-person adjustment, already parsed. Rows with unknown keys
/// are dropped when loaded; rows that are not adjustable for the person's
/// current role are ignored when evaluated.
pub type PermissionOverride = (Capability, bool);

impl Capability {
    pub const ALL: [Self; 24] = [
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
        Self::KitchenUpdate,
        Self::RoomsUpdate,
        Self::AgentsManage,
    ];

    /// Per-person permissions in the order the owner sees them. Every other
    /// capability is fixed by role.
    pub const PERSONAL: [Self; 17] = [
        Self::SalesDocumentIssue,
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
        Self::KitchenUpdate,
        Self::RoomsUpdate,
        Self::AgentsManage,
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
            Self::KitchenUpdate => "kitchen_update",
            Self::RoomsUpdate => "rooms_update",
            Self::AgentsManage => "agents_manage",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|capability| capability.as_str() == value)
    }

    /// What a role allows, before the job and any per-person adjustment.
    fn role_allows(self, role: Role) -> bool {
        match self {
            Self::SalesDocumentRead
            | Self::SalesDocumentWrite
            | Self::SalesDocumentIssue
            | Self::CustomerPaymentRecord
            | Self::DocumentExport
            | Self::DeliveryRequest
            | Self::SaleReturn
            | Self::PartyWrite
            | Self::KitchenUpdate
            | Self::RoomsUpdate => true,
            Self::SupplierPaymentRecord
            | Self::CorrectionIssue
            | Self::FinancialExport
            | Self::PriceOverride
            | Self::Backdate
            | Self::DocumentReverse
            | Self::PurchaseRecord
            | Self::CatalogWrite
            | Self::StockManage
            | Self::SchemaManage
            | Self::AgentsManage => role != Role::Cashier,
            Self::MemberManage | Self::BusinessConfigure | Self::CreditOverride => {
                role == Role::Owner
            }
        }
    }

    /// The job's default, before any per-person adjustment. A job only ever
    /// takes permissions away from its role.
    pub fn allowed(self, job: Job) -> bool {
        self.role_allows(job.role())
            && match job {
                // Agents are the owner's until the owner hands them on.
                _ if self == Self::AgentsManage => job == Job::Owner,
                Job::Owner | Job::Manager | Job::Accountant | Job::Cashier => true,
                // Orders and the kitchen, but no money.
                Job::Waiter => !matches!(
                    self,
                    Self::SalesDocumentIssue
                        | Self::CustomerPaymentRecord
                        | Self::SaleReturn
                        | Self::DeliveryRequest
                ),
                Job::Kitchen | Job::Housekeeping => job.only() == Some(self),
            }
    }

    /// Whether an owner may change this permission for a person doing `job`:
    /// never for owners/admins or role-fixed capabilities; whatever the role
    /// allows may be turned off, or back on; a cashier or waiter may
    /// additionally be granted price changes and earlier-date posting.
    /// Kitchen and Housekeeping stay as they are: more than that is another job.
    pub fn adjustable(self, job: Job) -> bool {
        if !Self::PERSONAL.contains(&self) {
            return false;
        }
        match job {
            Job::Owner => false,
            Job::Kitchen | Job::Housekeeping => self.allowed(job),
            Job::Manager | Job::Accountant => self.role_allows(job.role()),
            Job::Cashier | Job::Waiter => {
                self.role_allows(job.role()) || matches!(self, Self::PriceOverride | Self::Backdate)
            }
        }
    }

    /// Effective permission: the job's default, replaced by a stored
    /// adjustment only where that adjustment is allowed for the job.
    pub fn effective(self, job: Job, overrides: &[PermissionOverride]) -> bool {
        if self.adjustable(job)
            && let Some((_, allowed)) = overrides.iter().find(|(key, _)| *key == self)
        {
            return *allowed;
        }
        self.allowed(job)
    }

    pub fn effective_for(job: Job, overrides: &[PermissionOverride]) -> Vec<Self> {
        Self::ALL
            .into_iter()
            .filter(|capability| capability.effective(job, overrides))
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

pub fn permission_views(job: Job, overrides: &[PermissionOverride]) -> Vec<PermissionView> {
    permission_views_with(job, &[], overrides)
}

/// Views where `grants` are the shop's own job defaults (migration 0137)
/// and `overrides` the person's whole set, personal rows before grants.
pub fn permission_views_with(
    job: Job,
    grants: &[PermissionOverride],
    overrides: &[PermissionOverride],
) -> Vec<PermissionView> {
    Capability::PERSONAL
        .into_iter()
        .map(|key| PermissionView {
            key,
            allowed: key.effective(job, overrides),
            default: key.effective(job, grants),
            adjustable: key.adjustable(job),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cashier_customer_receipts_do_not_grant_supplier_or_member_privileges() {
        assert!(Capability::CustomerPaymentRecord.allowed(Job::Cashier));
        assert!(!Capability::SupplierPaymentRecord.allowed(Job::Cashier));
        assert!(!Capability::MemberManage.allowed(Job::Cashier));
        assert!(!Capability::CreditOverride.allowed(Job::Accountant));
        assert!(Capability::SupplierPaymentRecord.allowed(Job::Accountant));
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
            (Capability::SalesDocumentIssue, true, true, true),
            (Capability::KitchenUpdate, true, true, true),
            (Capability::RoomsUpdate, true, true, true),
            (Capability::AgentsManage, true, false, false),
        ];
        assert_eq!(table.len(), Capability::PERSONAL.len());
        for (key, owner, accountant, cashier) in table {
            assert_eq!(key.allowed(Job::Owner), owner, "{key:?}");
            assert_eq!(key.allowed(Job::Accountant), accountant, "{key:?}");
            assert_eq!(key.allowed(Job::Cashier), cashier, "{key:?}");
        }
    }

    #[test]
    fn adjustability_follows_role_and_cashier_grant_list() {
        for key in Capability::ALL {
            assert!(!key.adjustable(Job::Owner), "{key:?}");
        }
        for key in [
            Capability::MemberManage,
            Capability::BusinessConfigure,
            Capability::CreditOverride,
            Capability::SalesDocumentRead,
            Capability::SalesDocumentWrite,
            Capability::DocumentExport,
            Capability::FinancialExport,
        ] {
            assert!(!key.adjustable(Job::Accountant), "{key:?}");
            assert!(!key.adjustable(Job::Cashier), "{key:?}");
        }
        for key in Capability::PERSONAL {
            assert!(key.adjustable(Job::Accountant), "{key:?}");
        }
        let cashier: Vec<_> = Capability::PERSONAL
            .into_iter()
            .filter(|key| key.adjustable(Job::Cashier))
            .collect();
        assert_eq!(
            cashier,
            vec![
                Capability::SalesDocumentIssue,
                Capability::PriceOverride,
                Capability::Backdate,
                Capability::SaleReturn,
                Capability::CustomerPaymentRecord,
                Capability::DeliveryRequest,
                Capability::PartyWrite,
                Capability::KitchenUpdate,
                Capability::RoomsUpdate,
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
            Capability::effective_for(Job::Owner, &all_off),
            Capability::ALL.to_vec()
        );
        let accountant = Capability::effective_for(Job::Accountant, &all_off);
        for key in Capability::PERSONAL {
            assert!(!accountant.contains(&key), "{key:?}");
        }
        // Role-fixed capabilities survive even a stored "off" row.
        assert!(accountant.contains(&Capability::FinancialExport));
        assert!(accountant.contains(&Capability::SalesDocumentWrite));

        let all_on: Vec<_> = Capability::ALL.into_iter().map(|key| (key, true)).collect();
        let cashier = Capability::effective_for(Job::Cashier, &all_on);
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
        let cashier_defaults = Capability::effective_for(Job::Cashier, &[]);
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
        let views = permission_views(Job::Cashier, &[(Capability::PriceOverride, true)]);
        assert_eq!(views.len(), 17);
        assert_eq!(
            views[1],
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
            permission_views(Job::Owner, &[])
                .iter()
                .all(|view| view.allowed && view.default && !view.adjustable)
        );
    }

    #[test]
    fn a_waiter_takes_orders_but_no_money_unless_the_owner_says_so() {
        let waiter = Capability::effective_for(Job::Waiter, &[]);
        assert!(waiter.contains(&Capability::SalesDocumentWrite));
        for key in [
            Capability::SalesDocumentIssue,
            Capability::CustomerPaymentRecord,
            Capability::SaleReturn,
            Capability::DeliveryRequest,
        ] {
            assert!(!waiter.contains(&key), "{key:?}");
            assert!(key.adjustable(Job::Waiter), "{key:?}");
        }
        assert!(
            Capability::SalesDocumentIssue
                .effective(Job::Waiter, &[(Capability::SalesDocumentIssue, true)])
        );
    }

    #[test]
    fn kitchen_and_housekeeping_do_one_thing_whatever_is_stored() {
        let all_on: Vec<_> = Capability::ALL.into_iter().map(|key| (key, true)).collect();
        for stored in [&[] as &[PermissionOverride], &all_on] {
            for job in [Job::Kitchen, Job::Housekeeping] {
                assert_eq!(
                    Capability::effective_for(job, stored),
                    vec![job.only().unwrap()]
                );
            }
        }
    }

    #[test]
    fn manager_matches_accountant_and_no_job_adds_to_its_role() {
        for key in Capability::ALL {
            assert_eq!(key.allowed(Job::Manager), key.allowed(Job::Accountant));
            for job in Job::ALL {
                assert!(!key.allowed(job) || key.role_allows(job.role()), "{key:?}");
            }
        }
    }
}
