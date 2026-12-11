//! Shop feature switches checked where records are created.
//!
//! Settings, Features turns features on and off. A switch that is off stops
//! new records of that kind; records already made stay readable and keep
//! working (a device already sold can still be returned or claimed).

use sqlx::{PgConnection, Postgres, Transaction};

use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Capability {
    DeviceIdentity,
    TradeIns,
    Rooms,
}

impl Capability {
    /// Fixed SQL per switch, so no column name is ever built from input.
    fn read_sql(self, lock: bool) -> &'static str {
        match (self, lock) {
            (Self::DeviceIdentity, false) => {
                "SELECT capability_device_identity FROM shop_settings WHERE id = 1"
            }
            (Self::DeviceIdentity, true) => {
                "SELECT capability_device_identity FROM shop_settings WHERE id = 1 FOR SHARE"
            }
            (Self::TradeIns, false) => {
                "SELECT capability_trade_ins FROM shop_settings WHERE id = 1"
            }
            (Self::TradeIns, true) => {
                "SELECT capability_trade_ins FROM shop_settings WHERE id = 1 FOR SHARE"
            }
            (Self::Rooms, false) => "SELECT capability_rooms FROM shop_settings WHERE id = 1",
            (Self::Rooms, true) => {
                "SELECT capability_rooms FROM shop_settings WHERE id = 1 FOR SHARE"
            }
        }
    }

    /// The column default, used when a database has no settings row yet.
    fn when_unset(self) -> bool {
        match self {
            Self::DeviceIdentity | Self::TradeIns => true,
            Self::Rooms => false,
        }
    }

    /// Plain words for a refused write.
    pub fn off_message(self) -> &'static str {
        match self {
            Self::DeviceIdentity => {
                "IMEI and serial number tracking is turned off. An owner can turn it on in Settings, Features."
            }
            Self::TradeIns => {
                "Trade-ins are turned off. An owner can turn them on in Settings, Features."
            }
            Self::Rooms => "Rooms are turned off. An owner can turn them on in Settings, Features.",
        }
    }
}

/// Reads one switch without a lock, for previews and checks outside a posting.
pub async fn is_enabled(
    connection: &mut PgConnection,
    capability: Capability,
) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar::<_, bool>(capability.read_sql(false))
        .fetch_optional(&mut *connection)
        .await?
        .unwrap_or(capability.when_unset()))
}

/// Reads one switch with a share lock on the settings row, for a write that
/// reports an off switch as a row issue rather than refusing outright. The
/// caller must be inside a transaction for the lock to last.
pub async fn is_enabled_locked(
    connection: &mut PgConnection,
    capability: Capability,
) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar::<_, bool>(capability.read_sql(true))
        .fetch_optional(&mut *connection)
        .await?
        .unwrap_or(capability.when_unset()))
}

/// Refuses the write when the switch is off. Takes a share lock on the
/// settings row, so a Features save that turns the switch off waits for this
/// transaction, and this one waits for a save already in progress.
pub async fn require(
    tx: &mut Transaction<'_, Postgres>,
    capability: Capability,
) -> Result<(), AppError> {
    let enabled = sqlx::query_scalar::<_, bool>(capability.read_sql(true))
        .fetch_optional(&mut **tx)
        .await?
        .unwrap_or(capability.when_unset());
    if enabled {
        Ok(())
    } else {
        Err(AppError::conflict(capability.off_message()))
    }
}
