//! The look a sale invoice or quote is drawn with (lane BE-A, 12 Dec 2026).
//! Chosen on a draft, frozen with the document when it is posted or sent,
//! and drawn by template version 2. Field order is fixed: it is part of the
//! render document and the quote's canonical hash.
use serde::{Deserialize, Serialize};

use crate::error::AppError;

/// The accents the design panel offers. Lowercase, so the frozen value is
/// one exact string.
pub const ACCENTS: [&str; 5] = ["#171717", "#005f7a", "#2a6fdb", "#1f8a5b", "#b03060"];
pub const MAX_TITLE_CHARS: usize = 200;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DocumentAppearance {
    /// `classic`, `split` or `ledger`.
    pub layout: String,
    /// One of [`ACCENTS`].
    pub accent: String,
    /// `roomy` or `tight`.
    pub spacing: String,
    pub show_logo: bool,
    pub show_line_details: bool,
    pub show_discount: bool,
    pub show_terms: bool,
}

impl DocumentAppearance {
    /// The accent is accepted in any letter case and stored lowercase.
    pub fn normalized(mut self) -> Result<Self, AppError> {
        self.accent = self.accent.to_ascii_lowercase();
        if !matches!(self.layout.as_str(), "classic" | "split" | "ledger") {
            return Err(AppError::validation("Choose classic, split or ledger."));
        }
        if !ACCENTS.contains(&self.accent.as_str()) {
            return Err(AppError::validation("Choose one of the offered colours."));
        }
        if !matches!(self.spacing.as_str(), "roomy" | "tight") {
            return Err(AppError::validation("Choose roomy or tight spacing."));
        }
        Ok(self)
    }

    pub fn validate(&self) -> Result<(), AppError> {
        self.clone().normalized().and_then(|normal| {
            if normal == *self {
                Ok(())
            } else {
                Err(AppError::validation("Choose one of the offered colours."))
            }
        })
    }
}

/// Trims a title; blank is none. Longer than 200 characters is refused.
pub fn normalized_title(title: Option<&str>) -> Result<Option<String>, AppError> {
    let title = title.map(str::trim).filter(|value| !value.is_empty());
    if title.is_some_and(|value| value.chars().count() > MAX_TITLE_CHARS) {
        return Err(AppError::validation("Keep the title to 200 characters."));
    }
    Ok(title.map(str::to_owned))
}

pub fn normalized_appearance(
    appearance: Option<DocumentAppearance>,
) -> Result<Option<DocumentAppearance>, AppError> {
    appearance.map(DocumentAppearance::normalized).transpose()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn look() -> DocumentAppearance {
        DocumentAppearance {
            layout: "split".into(),
            accent: "#005F7A".into(),
            spacing: "roomy".into(),
            show_logo: true,
            show_line_details: true,
            show_discount: false,
            show_terms: true,
        }
    }

    #[test]
    fn appearance_accepts_only_the_offered_values() {
        let normal = look().normalized().unwrap();
        assert_eq!(normal.accent, "#005f7a");
        normal.validate().unwrap();
        assert!(look().validate().is_err(), "stored accents are lowercase");
        for bad in [
            DocumentAppearance {
                layout: "fancy".into(),
                ..look()
            },
            DocumentAppearance {
                accent: "#123456".into(),
                ..look()
            },
            DocumentAppearance {
                spacing: "loose".into(),
                ..look()
            },
        ] {
            assert!(bad.normalized().is_err());
        }
        assert!(
            serde_json::from_value::<DocumentAppearance>(serde_json::json!({
                "layout": "classic", "accent": "#171717", "spacing": "tight",
                "show_logo": true, "show_line_details": true, "show_discount": true,
                "show_terms": true, "font": "mono"
            }))
            .is_err()
        );
    }

    #[test]
    fn titles_are_trimmed_and_bounded() {
        assert_eq!(normalized_title(Some("  ")).unwrap(), None);
        assert_eq!(
            normalized_title(Some(" Event tablets "))
                .unwrap()
                .as_deref(),
            Some("Event tablets")
        );
        assert!(normalized_title(Some(&"x".repeat(201))).is_err());
    }
}
