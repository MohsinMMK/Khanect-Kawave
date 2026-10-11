use std::sync::OnceLock;

use argon2::Argon2;
use argon2::password_hash::{PasswordHasher, PasswordVerifier};

use crate::error::AppError;

pub fn hash_password(password: &str) -> Result<String, AppError> {
    Argon2::default()
        .hash_password(password.as_bytes())
        .map(|hash| hash.to_string())
        .map_err(|_| {
            tracing::error!("password hash failed");
            AppError::internal()
        })
}

pub fn verify_password(password: &str, password_hash: &str) -> bool {
    Argon2::default()
        .verify_password(password.as_bytes(), password_hash)
        .is_ok()
}

fn dummy_hash() -> &'static str {
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| {
        hash_password("khanect-dummy-not-a-user-password").expect("dummy argon2 hash")
    })
}

/// Verify against a real hash, or a dummy hash when the user is missing, to even timing.
pub fn verify_password_or_dummy(password: &str, password_hash: Option<&str>) -> bool {
    match password_hash {
        Some(hash) => verify_password(password, hash),
        None => {
            let _ = verify_password(password, dummy_hash());
            false
        }
    }
}

pub fn validate_new_password(password: &str) -> Result<(), AppError> {
    if password.len() < 12 || password.len() > 200 {
        return Err(AppError::validation(
            "The password must be 12 to 200 characters long.",
        ));
    }
    if password.chars().any(|ch| ch.is_control()) {
        return Err(AppError::validation(
            "The password contains characters that are not allowed.",
        ));
    }
    Ok(())
}

pub fn validate_username(username: &str) -> Result<(), AppError> {
    if username.len() < 3 || username.len() > 32 {
        return Err(AppError::validation(
            "The username must be 3 to 32 characters long.",
        ));
    }
    if !username
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
    {
        return Err(AppError::validation(
            "Use only letters, numbers and underscores in the username.",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_and_verify_roundtrip() {
        let hash = hash_password("correct-horse-battery").unwrap();
        assert!(verify_password("correct-horse-battery", &hash));
        assert!(!verify_password("wrong-password-ok", &hash));
        assert!(!hash.to_lowercase().contains("correct-horse-battery"));
    }

    #[test]
    fn missing_user_still_hashes() {
        assert!(!verify_password_or_dummy("whatever-password", None));
    }
}
