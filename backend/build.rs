//! `sqlx::migrate!` embeds both migration folders at compile time, but Cargo only
//! tracks files it already knows. Watching the folders makes a cached build pick
//! up a newly added migration instead of shipping a binary without it.
fn main() {
    println!("cargo:rerun-if-changed=migrations");
    println!("cargo:rerun-if-changed=control_migrations");
}
