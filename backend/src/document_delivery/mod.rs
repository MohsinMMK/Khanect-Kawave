//! Immutable document artifacts and durable delivery. No financial posting.
//! Independently implemented from documented render/store/deliver patterns.
pub mod artifact;
#[cfg(unix)]
mod chrome_protocol;
pub mod container_renderer;
pub mod contract;
pub mod provider_transport;
pub mod reminders;
pub mod render;
pub mod render_v2;
pub mod repository;
pub mod sealed_notification;
pub mod service;
pub mod snapshot_adapter;
pub mod transport;

#[cfg(test)]
mod line_discount_tests;
#[cfg(test)]
mod live_tests;
#[cfg(test)]
mod presentation_tests;
#[cfg(test)]
mod service_tests;
#[cfg(test)]
mod tests;
