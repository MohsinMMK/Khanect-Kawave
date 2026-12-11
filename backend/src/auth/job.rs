//! Staff jobs (business-type program, wave 1.3). A job is a person's work on
//! top of their role: the role stays the membership authority and decides
//! what they may see; the job sets which permissions they start with and
//! where they land. `users.job` is NULL for a role's own job, so people from
//! before jobs keep exactly what they had.
use crate::auth::capabilities::Capability;
use crate::auth::extract::Role;
use crate::error::AppError;
use serde::Serialize;

/// A stored job with its membership role, as the `job` column: the stored one,
/// else the role's own. Arguments are the two column names.
#[macro_export]
macro_rules! job_sql {
    ($job:literal, $role:literal) => {
        concat!(
            "COALESCE(",
            $job,
            ",CASE ",
            $role,
            " WHEN 'admin' THEN 'owner' ELSE ",
            $role,
            " END) AS job"
        )
    };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Job {
    Owner,
    Manager,
    Accountant,
    Cashier,
    Waiter,
    Kitchen,
    Housekeeping,
}

impl Job {
    pub const ALL: [Self; 7] = [
        Self::Owner,
        Self::Manager,
        Self::Accountant,
        Self::Cashier,
        Self::Waiter,
        Self::Kitchen,
        Self::Housekeeping,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Manager => "manager",
            Self::Accountant => "accountant",
            Self::Cashier => "cashier",
            Self::Waiter => "waiter",
            Self::Kitchen => "kitchen",
            Self::Housekeeping => "housekeeping",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|job| job.as_str() == value)
    }

    /// The role this job is done under.
    pub fn role(self) -> Role {
        match self {
            Self::Owner => Role::Owner,
            Self::Manager | Self::Accountant => Role::Accountant,
            Self::Cashier | Self::Waiter | Self::Kitchen | Self::Housekeeping => Role::Cashier,
        }
    }

    /// The one permission a person who works on a single screen has.
    pub fn only(self) -> Option<Capability> {
        match self {
            Self::Kitchen => Some(Capability::KitchenUpdate),
            Self::Housekeeping => Some(Capability::RoomsUpdate),
            _ => None,
        }
    }

    /// A role's own job: what a person without a stored job does.
    pub fn of_role(role: Role) -> Self {
        match role {
            Role::Owner => Self::Owner,
            Role::Accountant => Self::Accountant,
            Role::Cashier => Self::Cashier,
        }
    }

    /// The job in force for a stored `users.role` and `users.job`.
    pub fn stored(role: Role, job: Option<&str>) -> Self {
        job.and_then(Self::parse)
            .filter(|job| job.role() == role)
            .unwrap_or(Self::of_role(role))
    }

    /// A requested job, which must be one of the role's own.
    pub fn requested(role: Role, job: Option<&str>) -> Result<Option<Self>, AppError> {
        match job {
            None => Ok(None),
            Some(job) => Self::parse(job)
                .filter(|job| job.role() == role)
                .map(Some)
                .ok_or_else(|| AppError::validation("Choose a job that goes with the role.")),
        }
    }

    /// The stored form: NULL for a role's own job.
    pub fn to_stored(self) -> Option<&'static str> {
        (self != Self::of_role(self.role())).then(|| self.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_job_only_counts_under_its_own_role() {
        for job in Job::ALL {
            assert_eq!(Job::parse(job.as_str()), Some(job));
            assert_eq!(Job::stored(job.role(), job.to_stored()), job);
            assert_eq!(
                Job::requested(job.role(), Some(job.as_str())).unwrap(),
                Some(job)
            );
        }
        // A stored job from another role never widens or narrows this one.
        assert_eq!(Job::stored(Role::Cashier, Some("manager")), Job::Cashier);
        assert_eq!(Job::stored(Role::Owner, Some("kitchen")), Job::Owner);
        assert_eq!(Job::stored(Role::Cashier, None), Job::Cashier);
        assert!(Job::requested(Role::Cashier, Some("manager")).is_err());
        assert!(Job::requested(Role::Accountant, Some("chef")).is_err());
        assert_eq!(Job::requested(Role::Cashier, None).unwrap(), None);
    }
}
