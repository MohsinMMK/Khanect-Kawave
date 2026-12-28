//! How Kawave's own keys, secrets and tokens look and how they are checked.
//!
//! `kwv_key_` + 32 random letters and digits + 6 more that check the rest,
//! so a typing mistake is refused without asking the database and a scanner
//! can recognise a leaked one. Only the SHA-256 is ever kept.
use rand::TryRng;
use rand::rngs::SysRng;

use crate::auth::session::hash_token;

const ALPHABET: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const RANDOM_LETTERS: usize = 32;
const CHECK_LETTERS: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Key,
    ClientSecret,
    AccessToken,
    RefreshToken,
    Code,
    IncomingAddress,
}

impl Kind {
    const ALL: [Self; 6] = [
        Self::Key,
        Self::ClientSecret,
        Self::AccessToken,
        Self::RefreshToken,
        Self::Code,
        Self::IncomingAddress,
    ];

    const fn prefix(self) -> &'static str {
        match self {
            Self::Key => "kwv_key_",
            Self::ClientSecret => "kwv_secret_",
            Self::AccessToken => "kwv_at_",
            Self::RefreshToken => "kwv_rt_",
            Self::Code => "kwv_ac_",
            Self::IncomingAddress => "kwv_in_",
        }
    }
}

/// A secret at the one moment it can be shown. Prints nothing.
pub(crate) struct Fresh {
    text: String,
}

impl std::fmt::Debug for Fresh {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("[secret]")
    }
}

impl Fresh {
    pub(crate) fn new(kind: Kind) -> Self {
        let mut text = String::from(kind.prefix());
        text.push_str(&random_letters(RANDOM_LETTERS));
        let check = check_letters(&text);
        text.push_str(&check);
        Self { text }
    }

    pub(crate) fn expose(&self) -> &str {
        &self.text
    }

    pub(crate) fn hash(&self) -> String {
        hash_token(&self.text)
    }

    pub(crate) fn last4(&self) -> &str {
        &self.text[self.text.len() - 4..]
    }
}

/// An app's public name: not secret, never checked.
pub(crate) fn new_app_id() -> String {
    format!("kwv_app_{}", random_letters(24))
}

/// Which kind of ours a presented text is, `None` for anything mistyped.
pub(crate) fn kind_of(presented: &str) -> Option<Kind> {
    let kind = Kind::ALL
        .into_iter()
        .find(|kind| presented.starts_with(kind.prefix()))?;
    let letters = presented.as_bytes().get(kind.prefix().len()..)?;
    if letters.len() != RANDOM_LETTERS + CHECK_LETTERS
        || !letters.iter().all(u8::is_ascii_alphanumeric)
    {
        return None;
    }
    let (body, check) = presented.split_at(presented.len() - CHECK_LETTERS);
    (check_letters(body) == check).then_some(kind)
}

fn random_letters(count: usize) -> String {
    let mut text = String::with_capacity(count);
    let mut bytes = [0u8; 64];
    while text.len() < count {
        SysRng.try_fill_bytes(&mut bytes).expect("os rng");
        // 248 is the largest multiple of 62 in a byte, so no letter is likelier.
        for byte in bytes.iter().filter(|byte| **byte < 248) {
            if text.len() == count {
                break;
            }
            text.push(char::from(ALPHABET[usize::from(byte % 62)]));
        }
    }
    text
}

/// CRC32 in 6 letters. It finds mistakes; it proves nothing.
fn check_letters(body: &str) -> String {
    let mut rest = crc32fast::hash(body.as_bytes()) as usize;
    let mut letters = [b'0'; CHECK_LETTERS];
    for letter in letters.iter_mut().rev() {
        *letter = ALPHABET[rest % 62];
        rest /= 62;
    }
    letters.iter().map(|letter| char::from(*letter)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fresh_secret_is_recognised_and_one_wrong_letter_is_not() {
        for kind in Kind::ALL {
            let fresh = Fresh::new(kind);
            let text = fresh.expose();
            assert_eq!(kind_of(text), Some(kind));
            // Some senders split on anything but these.
            assert!(text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'));
            assert_eq!(fresh.last4(), &text[text.len() - 4..]);
            assert_eq!(fresh.hash().len(), 64);
            assert!(!format!("{fresh:?}").contains(fresh.last4()));
            let place = kind.prefix().len() + 3;
            let mut wrong = text.as_bytes().to_vec();
            wrong[place] = if wrong[place] == b'a' { b'b' } else { b'a' };
            assert_eq!(kind_of(std::str::from_utf8(&wrong).unwrap()), None);
        }
        assert_ne!(
            Fresh::new(Kind::Key).expose(),
            Fresh::new(Kind::Key).expose()
        );
    }

    #[test]
    fn anything_else_is_not_ours() {
        for text in [
            "",
            "kwv_key_",
            "kwv_key_short",
            "Bearer x",
            "kwv_key_é",
            "km1.abc",
        ] {
            assert_eq!(kind_of(text), None, "{text}");
        }
        let id = new_app_id();
        assert!(id.starts_with("kwv_app_") && id.len() == 32);
        assert_eq!(kind_of(&id), None, "an app's ID is not a key");
    }
}
