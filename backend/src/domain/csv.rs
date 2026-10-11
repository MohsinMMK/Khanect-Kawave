//! One CSV cell writer shared by every backend export (reports, operational
//! reports, stock movements) so the spreadsheet-formula rule cannot drift.

/// True when a spreadsheet would read the cell as a formula or command: a
/// leading tab or carriage return, or `= + - @` after any leading spaces.
fn is_formula_like(value: &str) -> bool {
    value.starts_with(['\t', '\r']) || value.trim_start().starts_with(['=', '+', '-', '@'])
}

/// Neutralize formula-like text with a leading apostrophe, then quote the
/// cell when it contains a comma, quote or line break.
pub fn csv_text(value: &str) -> String {
    let safe = if is_formula_like(value) {
        format!("'{value}")
    } else {
        value.to_string()
    };
    if safe.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", safe.replace('"', "\"\""))
    } else {
        safe
    }
}

#[cfg(test)]
mod tests {
    use super::csv_text;

    #[test]
    fn neutralizes_every_formula_lead_after_trimming() {
        for lead in ["=", "+", "-", "@"] {
            assert_eq!(csv_text(&format!("{lead}A1")), format!("'{lead}A1"));
            assert_eq!(csv_text(&format!("  {lead}A1")), format!("'  {lead}A1"));
        }
        assert_eq!(csv_text("\t=1"), "'\t=1");
        assert_eq!(csv_text("\tplain"), "'\tplain");
        assert_eq!(csv_text("\rcmd"), "\"'\rcmd\"");
        assert_eq!(csv_text(" \t=1+1"), "' \t=1+1");
    }

    #[test]
    fn leaves_plain_text_and_quotes_special_characters() {
        assert_eq!(csv_text("Acme"), "Acme");
        assert_eq!(csv_text("a-b"), "a-b");
        assert_eq!(csv_text("Acme, Inc"), "\"Acme, Inc\"");
        assert_eq!(csv_text("say \"hi\""), "\"say \"\"hi\"\"\"");
        assert_eq!(csv_text("=1,2"), "\"'=1,2\"");
        assert_eq!(csv_text(""), "");
    }
}
