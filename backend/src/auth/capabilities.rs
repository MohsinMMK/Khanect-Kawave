//! Stable capability names preserve existing role privileges. Document-kind
//! checks and redaction remain mandatory after the coarse capability gate.
use crate::auth::extract::Role;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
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
}

impl Capability {
    pub const ALL: [Self; 12] = [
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
    ];

    pub fn allowed(self, role: Role) -> bool {
        match self {
            Self::SalesDocumentRead
            | Self::SalesDocumentWrite
            | Self::SalesDocumentIssue
            | Self::CustomerPaymentRecord
            | Self::DocumentExport
            | Self::DeliveryRequest => true,
            Self::SupplierPaymentRecord | Self::CorrectionIssue | Self::FinancialExport => {
                role != Role::Cashier
            }
            Self::MemberManage | Self::BusinessConfigure | Self::CreditOverride => {
                role == Role::Owner
            }
        }
    }
    pub fn for_role(role: Role) -> Vec<Self> {
        Self::ALL
            .into_iter()
            .filter(|capability| capability.allowed(role))
            .collect()
    }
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
}
