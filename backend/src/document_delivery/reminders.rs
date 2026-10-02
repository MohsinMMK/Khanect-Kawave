//! Disabled-by-default eligibility only. No recurring external sender.
use chrono::{DateTime, Utc};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReminderEligibility {
    pub enabled: bool,
    pub audience_authorized: bool,
    pub cadence_authorized: bool,
    pub is_customer_ar: bool,
    pub posted: bool,
    pub due_at: Option<DateTime<Utc>>,
    /// S4 derived residual; no balances computed in this module.
    pub has_positive_residual: bool,
    pub disputed: bool,
    pub reversed_or_cancelled: bool,
    pub recipient_suppressed: bool,
    pub current_occurrence_exists: bool,
    pub next_allowed_at: Option<DateTime<Utc>>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReminderDecision {
    Eligible,
    Disabled,
    Unapproved,
    Inapplicable,
    Paid,
    Disputed,
    Cancelled,
    Suppressed,
    Duplicate,
    NotDue,
    Cooldown,
}
impl ReminderEligibility {
    /// Caller MUST supply fresh payment/dispute facts again immediately
    /// before dispatch; an enqueue-time decision is never a send grant.
    pub fn evaluate(&self, now: DateTime<Utc>) -> ReminderDecision {
        if !self.enabled {
            return ReminderDecision::Disabled;
        }
        if !self.audience_authorized || !self.cadence_authorized {
            return ReminderDecision::Unapproved;
        }
        if !self.is_customer_ar || !self.posted {
            return ReminderDecision::Inapplicable;
        }
        if !self.has_positive_residual {
            return ReminderDecision::Paid;
        }
        if self.disputed {
            return ReminderDecision::Disputed;
        }
        if self.reversed_or_cancelled {
            return ReminderDecision::Cancelled;
        }
        if self.recipient_suppressed {
            return ReminderDecision::Suppressed;
        }
        if self.current_occurrence_exists {
            return ReminderDecision::Duplicate;
        }
        if self.due_at.is_none_or(|due| due > now) {
            return ReminderDecision::NotDue;
        }
        if self.next_allowed_at.is_some_and(|next| next > now) {
            return ReminderDecision::Cooldown;
        }
        ReminderDecision::Eligible
    }
}
