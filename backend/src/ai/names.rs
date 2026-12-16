//! Names that never reach the AI. Before a question is sent, customer and
//! supplier names, email addresses and long numbers become codes such as
//! `[[C1]]`; the answer gets them back on this server. One `Coder` serves one
//! run, so the same value has the same code in every round of it.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use futures_util::StreamExt;
use sqlx::{PgConnection, Row};

use crate::error::AppError;

/// Past this many parties an answer is refused rather than sent with names
/// nobody looked for.
const MAX_PARTIES: usize = 200_000;
/// Between two words of one name, or two digits of one number.
const MAX_GAP: usize = 3;
const MIN_NUMBER: usize = 8;
const MAX_CODE_DIGITS: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Customer,
    Supplier,
    Email,
    Number,
}

impl Kind {
    const fn letter(self) -> char {
        match self {
            Self::Customer => 'C',
            Self::Supplier => 'S',
            Self::Email => 'E',
            Self::Number => 'N',
        }
    }
}

/// One way a party may be written in typed text, and the name it stands for.
struct Known {
    words: Vec<String>,
    /// As saved, for a name of one word.
    written: String,
    stands_for: String,
    kind: Kind,
}

/// No `Debug`: it holds real names.
#[derive(Default)]
pub struct Coder {
    /// By first word.
    known: HashMap<String, Vec<Known>>,
    codes: HashMap<String, String>,
    values: HashMap<String, String>,
    counts: [usize; 4],
}

impl Coder {
    /// Reads the shop's parties once and keeps only the names whose every word
    /// is in `typed`, so a shop with many parties costs no memory.
    pub async fn read(conn: &mut PgConnection, typed: &[&str]) -> Result<Self, AppError> {
        let mut coder = Self::default();
        let mut present = HashSet::new();
        for text in typed {
            for word in words(text) {
                if let Some(rest) = without_prefix(&text[word.clone()]) {
                    present.insert(fold(rest));
                }
                present.insert(fold(&text[word]));
            }
        }
        if present.is_empty() {
            return Ok(coder);
        }
        let mut rows = sqlx::query(
            "SELECT display_name, legal_name, contact_name, is_customer FROM parties LIMIT $1",
        )
        .bind(i64::try_from(MAX_PARTIES).unwrap_or(i64::MAX) + 1)
        .fetch(conn);
        let mut seen = 0;
        while let Some(row) = rows.next().await {
            let row = row?;
            seen += 1;
            if seen > MAX_PARTIES {
                tracing::error!("A shop has too many customers and suppliers for AI answers");
                return Err(AppError::unavailable());
            }
            let kind = if row.try_get("is_customer")? {
                Kind::Customer
            } else {
                Kind::Supplier
            };
            let display: &str = row.try_get("display_name")?;
            let legal: Option<&str> = row.try_get("legal_name")?;
            let contact: Option<&str> = row.try_get("contact_name")?;
            // A look-up finds a party by its usual name, so its legal name
            // becomes the same code.
            coder.know(kind, display, display, &present);
            coder.know(kind, legal.unwrap_or_default(), display, &present);
            let contact = contact.unwrap_or_default();
            coder.know(kind, contact, contact, &present);
        }
        drop(rows);
        Ok(coder)
    }

    fn know(&mut self, kind: Kind, name: &str, stands_for: &str, present: &HashSet<String>) {
        let words: Vec<String> = words(name).map(|word| fold(&name[word])).collect();
        let Some(first) = words.first() else { return };
        let letters: usize = words.iter().map(|word| word.chars().count()).sum();
        if letters < 3 || !words.iter().all(|word| present.contains(word)) {
            return;
        }
        let same_first = self.known.entry(first.clone()).or_default();
        let written = name.trim().to_owned();
        // Two parties may share a name; one code serves both.
        if same_first
            .iter()
            .any(|known| known.words == words && (words.len() > 1 || known.written == written))
        {
            return;
        }
        same_first.push(Known {
            words,
            written,
            stands_for: stands_for.trim().to_owned(),
            kind,
        });
    }

    /// The code of a name from a record.
    pub fn party(&mut self, kind: Kind, name: &str) -> String {
        let mut key = plain(name);
        if key.is_empty() {
            // No letter or digit at all still is a name of its own.
            name.trim().clone_into(&mut key);
        }
        key.insert_str(0, "name ");
        self.code(kind, key, name.trim())
    }

    fn code(&mut self, kind: Kind, key: String, value: &str) -> String {
        let bare = self.codes.entry(key).or_insert_with(|| {
            self.counts[kind as usize] += 1;
            let bare = format!("{}{}", kind.letter(), self.counts[kind as usize]);
            self.values.insert(bare.clone(), value.to_owned());
            bare
        });
        format!("[[{bare}]]")
    }

    /// Typed text with every full name, email address and long number replaced.
    /// Anything that already looks like a code loses its brackets, so it can
    /// never be given a real name.
    pub fn hide(&mut self, text: &str) -> String {
        let mut found: Vec<(Range<usize>, Kind, String, String)> = Vec::new();
        for range in emails(text) {
            let value = text[range.clone()].to_owned();
            let key = format!("email {}", value.to_lowercase());
            found.push((range, Kind::Email, key, value));
        }
        let mut names = self.names_in(text);
        names.sort_by_key(|(range, ..)| (std::cmp::Reverse(range.len()), range.start));
        for (range, kind, value) in names {
            if found.iter().all(|(taken, ..)| apart(taken, &range)) {
                found.push((range, kind, String::new(), value));
            }
        }
        for range in numbers(text) {
            if found.iter().all(|(taken, ..)| apart(taken, &range)) {
                let value = text[range.clone()].to_owned();
                let digits: String = value.chars().filter_map(digit).collect();
                found.push((range, Kind::Number, format!("number {digits}"), value));
            }
        }
        found.sort_by_key(|(range, ..)| range.start);
        let mut hidden = String::with_capacity(text.len());
        let mut from = 0;
        for (range, kind, key, value) in found {
            hidden.push_str(&unbracket(&text[from..range.start]));
            let code = match kind {
                Kind::Customer | Kind::Supplier => self.party(kind, &value),
                Kind::Email | Kind::Number => self.code(kind, key, &value),
            };
            hidden.push_str(&code);
            from = range.end;
        }
        hidden.push_str(&unbracket(&text[from..]));
        hidden
    }

    fn names_in(&self, text: &str) -> Vec<(Range<usize>, Kind, String)> {
        let mut found = Vec::new();
        if self.known.is_empty() {
            return found;
        }
        let ranges: Vec<Range<usize>> = words(text).collect();
        let folded: Vec<String> = ranges
            .iter()
            .map(|range| fold(&text[range.clone()]))
            .collect();
        for (at, range) in ranges.iter().enumerate() {
            let word = &text[range.clone()];
            let stripped = without_prefix(word);
            for (start, first) in [
                Some((range.start, word)),
                stripped.map(|rest| (range.end - rest.len(), rest)),
            ]
            .into_iter()
            .flatten()
            {
                for known in self.known.get(&fold(first)).into_iter().flatten() {
                    let last = at + known.words.len() - 1;
                    if last >= ranges.len() || folded[at + 1..=last] != known.words[1..] {
                        continue;
                    }
                    let close = ranges[at..=last]
                        .windows(2)
                        .all(|pair| text[pair[0].end..pair[1].start].chars().count() <= MAX_GAP);
                    // One word is a name only as it is saved, so that "cash"
                    // is not the customer "Cash".
                    let exact = known.words.len() > 1
                        || first == known.written
                        || !first.chars().any(|c| c.is_lowercase() || c.is_uppercase());
                    if close && exact {
                        found.push((
                            start..ranges[last].end,
                            known.kind,
                            known.stands_for.clone(),
                        ));
                    }
                }
            }
        }
        found
    }

    /// The text with every code this run gave out turned back.
    pub fn restore(&self, text: &str) -> String {
        let mut restorer = Restorer::default();
        let mut restored = restorer.push(text, self);
        restored.push_str(&restorer.finish(self));
        restored
    }

    fn value<'a>(&'a self, bare: &'a str) -> &'a str {
        self.values.get(bare).map_or(bare, String::as_str)
    }
}

/// Turns codes back in text that arrives in pieces. A piece that ends inside
/// what may be a code is held until the rest is here.
#[derive(Default)]
pub struct Restorer {
    held: String,
}

impl Restorer {
    pub fn push(&mut self, piece: &str, coder: &Coder) -> String {
        let mut text = std::mem::take(&mut self.held);
        text.push_str(piece);
        let mut out = String::with_capacity(text.len());
        let mut rest = text.as_str();
        while let Some(at) = rest.find('[') {
            out.push_str(&rest[..at]);
            rest = &rest[at..];
            match read_code(rest) {
                Reading::Code { bare, len } => {
                    out.push_str(coder.value(&bare));
                    rest = &rest[len..];
                }
                Reading::Text => {
                    out.push('[');
                    rest = &rest[1..];
                }
                Reading::Unfinished { .. } => {
                    rest.clone_into(&mut self.held);
                    return out;
                }
            }
        }
        out.push_str(rest);
        out
    }

    /// What was still held at the end. Half a code is dropped.
    pub fn finish(&mut self, coder: &Coder) -> String {
        let held = std::mem::take(&mut self.held);
        match read_code(&held) {
            Reading::Unfinished { bare: Some(bare) } => coder.value(&bare).to_owned(),
            _ if held == "[" => held,
            _ => String::new(),
        }
    }
}

enum Reading {
    /// `[C1]`, `[[C1]]`, or `[[C1` and `[[C1]` from a careless writer.
    Code {
        bare: String,
        len: usize,
    },
    Text,
    /// May still become a code; `bare` when it would already count as one.
    Unfinished {
        bare: Option<String>,
    },
}

/// Reads a code at the start of `text`, which starts with `[`.
fn read_code(text: &str) -> Reading {
    let open = text.bytes().take_while(|byte| *byte == b'[').count();
    if open > 2 {
        return Reading::Text;
    }
    let rest = &text.as_bytes()[open..];
    let Some(letter) = rest.first() else {
        return Reading::Unfinished { bare: None };
    };
    if !is_code_letter(*letter) {
        return Reading::Text;
    }
    let digits = rest[1..].iter().take_while(|b| b.is_ascii_digit()).count();
    if digits > MAX_CODE_DIGITS {
        return Reading::Text;
    }
    let after = &rest[1 + digits..];
    if digits == 0 {
        return if after.is_empty() {
            Reading::Unfinished { bare: None }
        } else {
            Reading::Text
        };
    }
    let bare = text[open..=open + digits].to_ascii_uppercase();
    let close = after.iter().take(open).take_while(|b| **b == b']').count();
    if close < open && after.len() == close {
        return Reading::Unfinished {
            bare: (open == 2).then_some(bare),
        };
    }
    if close == 0 && open == 1 {
        return Reading::Text;
    }
    Reading::Code {
        bare,
        len: open + 1 + digits + close,
    }
}

const fn is_code_letter(byte: u8) -> bool {
    matches!(byte.to_ascii_uppercase(), b'C' | b'S' | b'E' | b'N')
}

/// Anything a restorer could take for a code, written with round brackets.
pub fn unbracket(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = text.to_owned();
    let mut at = 0;
    while let Some(found) = text[at..].find('[') {
        let open = at + found;
        let run = bytes[open..].iter().take_while(|b| **b == b'[').count();
        at = open + run;
        let is_code = bytes.get(at).is_some_and(|b| is_code_letter(*b))
            && bytes.get(at + 1).is_some_and(u8::is_ascii_digit);
        if !is_code {
            continue;
        }
        let digits = bytes[at + 1..]
            .iter()
            .take_while(|b| b.is_ascii_digit())
            .count();
        let end = at + 1 + digits;
        let close = bytes[end..].iter().take_while(|b| **b == b']').count();
        out.replace_range(open..at, &"(".repeat(run));
        out.replace_range(end..end + close, &")".repeat(close));
        at = end + close;
    }
    out
}

/// A name as it is compared: its words, folded, with one space between.
pub fn plain(name: &str) -> String {
    let words: Vec<String> = words(name).map(|word| fold(&name[word])).collect();
    words.join(" ")
}

fn apart(one: &Range<usize>, other: &Range<usize>) -> bool {
    one.end <= other.start || other.end <= one.start
}

/// Runs of letters and digits, with the marks written on Arabic letters.
fn words(text: &str) -> impl Iterator<Item = Range<usize>> + '_ {
    let mut chars = text.char_indices().peekable();
    std::iter::from_fn(move || {
        let (start, _) = chars.by_ref().find(|(_, c)| is_word(*c))?;
        let mut end = start + text[start..].chars().next().map_or(0, char::len_utf8);
        while let Some((at, c)) = chars.next_if(|(_, c)| is_word(*c)) {
            end = at + c.len_utf8();
        }
        Some(start..end)
    })
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || is_mark(c)
}

/// Accents written as their own character, Arabic vowel marks and the line
/// that stretches an Arabic word.
const fn is_mark(c: char) -> bool {
    matches!(c, '\u{300}'..='\u{36f}' | '\u{64b}'..='\u{65f}' | '\u{670}' | '\u{640}')
}

/// The word as it is compared: no case, no marks, and one form for the Arabic
/// letters that people write in several ways.
fn fold(word: &str) -> String {
    word.chars()
        .filter(|c| !is_mark(*c))
        .flat_map(char::to_lowercase)
        .filter(|c| !is_mark(*c))
        .map(|c| match c {
            'أ' | 'إ' | 'آ' | 'ٱ' => 'ا',
            'ى' => 'ي',
            'ة' => 'ه',
            other => other,
        })
        .collect()
}

/// Arabic joins "and", "to", "by", "so" and "like" to the word after them.
fn without_prefix(word: &str) -> Option<&str> {
    let rest = word.strip_prefix(['و', 'ل', 'ب', 'ف', 'ك'])?;
    (rest.chars().count() >= 3).then_some(rest)
}

fn emails(text: &str) -> Vec<Range<usize>> {
    let before = |c: char| c.is_alphanumeric() || is_mark(c) || "._%+-".contains(c);
    let after = |c: char| c.is_alphanumeric() || is_mark(c) || ".-".contains(c);
    let mut found: Vec<Range<usize>> = Vec::new();
    for (at, _) in text.match_indices('@') {
        let start = text[..at].trim_end_matches(before).len();
        let tail = &text[at + 1..];
        let domain =
            tail[..tail.len() - tail.trim_start_matches(after).len()].trim_end_matches(['.', '-']);
        let start = found.last().map_or(start, |last| start.max(last.end));
        if start < at && domain.contains('.') {
            found.push(start..at + 1 + domain.len());
        }
    }
    found
}

fn digit(c: char) -> Option<char> {
    let value = match c {
        '0'..='9' => return Some(c),
        '\u{660}'..='\u{669}' => c as u32 - 0x660,
        '\u{6f0}'..='\u{6f9}' => c as u32 - 0x6f0,
        _ => return None,
    };
    char::from_digit(value, 10)
}

fn is_dash(c: char) -> bool {
    matches!(c, '-' | '\u{2010}'..='\u{2015}')
}

/// Runs of digits, with the spaces and dashes inside them and a `+` before,
/// that hold at least eight digits.
fn numbers(text: &str) -> Vec<Range<usize>> {
    let dates = dates(text);
    let mut found = Vec::new();
    let mut run: Option<(Range<usize>, usize, usize)> = None;
    let close = |run: &mut Option<(Range<usize>, usize, usize)>, found: &mut Vec<_>| {
        if let Some((range, digits, _)) = run.take()
            && digits >= MIN_NUMBER
        {
            let plus = usize::from(text[..range.start].ends_with('+'));
            found.push(range.start - plus..range.end);
        }
    };
    for (at, c) in text.char_indices() {
        if dates.iter().any(|date| date.contains(&at)) {
            close(&mut run, &mut found);
        } else if digit(c).is_some() {
            let end = at + c.len_utf8();
            match &mut run {
                Some((range, digits, gap)) => {
                    range.end = end;
                    *digits += 1;
                    *gap = 0;
                }
                None => run = Some((at..end, 1, 0)),
            }
        } else if let Some((_, _, gap)) = &mut run {
            *gap += 1;
            if *gap > MAX_GAP || !(is_dash(c) || (c.is_whitespace() && c != '\n')) {
                close(&mut run, &mut found);
            }
        }
    }
    close(&mut run, &mut found);
    found
}

/// Dates such as 2026-12-17 and 17-12-2026 are eight digits too, and the AI
/// has to read them.
fn dates(text: &str) -> Vec<Range<usize>> {
    let bytes = text.as_bytes();
    let part = |range: Range<usize>| -> Option<u32> {
        let part = bytes.get(range)?;
        part.iter()
            .all(u8::is_ascii_digit)
            .then(|| part.iter().fold(0, |n, b| n * 10 + u32::from(b - b'0')))
    };
    let real = |year: u32, month: u32, day: u32| {
        (1990..=2099).contains(&year) && (1..=12).contains(&month) && (1..=31).contains(&day)
    };
    let alone = |at: usize| {
        let joined = |b: Option<&u8>| b.is_some_and(|b| b.is_ascii_digit() || *b == b'+');
        let dash = |b: Option<&u8>| b == Some(&b'-');
        let end = at + 10;
        let before = at.checked_sub(1);
        !before.is_some_and(|b| joined(bytes.get(b)))
            && !joined(bytes.get(end))
            && !(before.is_some_and(|b| dash(bytes.get(b))) && at >= 2 && joined(bytes.get(at - 2)))
            && !(dash(bytes.get(end)) && joined(bytes.get(end + 1)))
    };
    let dash = |at: usize| bytes.get(at) == Some(&b'-');
    let mut found: Vec<Range<usize>> = Vec::new();
    let mut at = 0;
    while at + 10 <= bytes.len() {
        let year_first = dash(at + 4)
            && dash(at + 7)
            && matches!(
                (part(at..at + 4), part(at + 5..at + 7), part(at + 8..at + 10)),
                (Some(y), Some(m), Some(d)) if real(y, m, d)
            );
        let day_first = dash(at + 2)
            && dash(at + 5)
            && matches!(
                (part(at + 6..at + 10), part(at + 3..at + 5), part(at..at + 2)),
                (Some(y), Some(m), Some(d)) if real(y, m, d)
            );
        if (year_first || day_first) && alone(at) {
            found.push(at..at + 10);
            at += 10;
        } else {
            at += 1;
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn coder(parties: &[(Kind, &str)], typed: &str) -> Coder {
        let mut coder = Coder::default();
        let mut present = HashSet::new();
        for word in words(typed) {
            if let Some(rest) = without_prefix(&typed[word.clone()]) {
                present.insert(fold(rest));
            }
            present.insert(fold(&typed[word]));
        }
        for (kind, name) in parties {
            coder.know(*kind, name, name, &present);
        }
        coder
    }

    fn hidden(parties: &[(Kind, &str)], typed: &str) -> (Coder, String) {
        let mut coder = coder(parties, typed);
        let hidden = coder.hide(typed);
        (coder, hidden)
    }

    use Kind::{Customer, Supplier};

    #[test]
    fn full_names_become_codes_and_come_back() {
        let typed = "Does AHMED  ali owe more than Ahmed Ali Trading? Ask Gulf-Parts about Ahmed.";
        let (coder, sent) = hidden(
            &[
                (Customer, "Ahmed Ali"),
                (Customer, "Ahmed Ali Trading"),
                (Supplier, "Gulf Parts"),
            ],
            typed,
        );
        assert_eq!(
            sent,
            "Does [[C1]] owe more than [[C2]]? Ask [[S1]] about Ahmed."
        );
        assert_eq!(
            coder.restore(&sent),
            "Does Ahmed Ali owe more than Ahmed Ali Trading? Ask Gulf Parts about Ahmed."
        );
    }

    #[test]
    fn the_longest_name_wins_wherever_it_starts() {
        let (_, sent) = hidden(
            &[(Customer, "Al Noor"), (Customer, "Noor Trading Company")],
            "Call Al Noor Trading Company",
        );
        assert_eq!(sent, "Call Al [[C1]]");
    }

    #[test]
    fn a_name_of_one_word_needs_its_own_case_and_three_letters() {
        let parties = [(Customer, "Cash"), (Customer, "Jo"), (Customer, "ليلى")];
        let (_, sent) = hidden(&parties, "cash sales to Cash, Jo, Cashier and ليلى");
        assert_eq!(sent, "cash sales to [[C1]], Jo, Cashier and [[C2]]");
    }

    #[test]
    fn arabic_names_are_found_as_people_write_them() {
        let parties = [(Customer, "أحمد العلي"), (Supplier, "شركة النور")];
        let (coder, sent) = hidden(
            &parties,
            "كم على احمد العلى؟ وماذا عن لأحمد العلي وشركة النور",
        );
        assert_eq!(sent, "كم على [[C1]]؟ وماذا عن ل[[C1]] و[[S1]]");
        assert_eq!(coder.restore("[[C1]]، [S1]"), "أحمد العلي، شركة النور");
    }

    #[test]
    fn emails_and_long_numbers_become_codes() {
        let typed = "Mail Sara.K@shop.example.com. or +974 5512-3456, 97455123456, \
                     ٥٥١٢٣٤٥٦; 1234567 stays, sara.k@SHOP.example.com again";
        let (coder, sent) = hidden(&[], typed);
        assert_eq!(
            sent,
            "Mail [[E1]]. or [[N1]], [[N1]], [[N2]]; 1234567 stays, [[E1]] again"
        );
        assert_eq!(
            coder.restore("[N1] [[E1]]"),
            "+974 5512-3456 Sara.K@shop.example.com"
        );
    }

    #[test]
    fn a_date_stays_readable_and_a_number_shaped_like_one_does_not() {
        let typed = "from 2026-12-01 to 17-12-2026, 2026-12-01 2026-12-17";
        assert_eq!(hidden(&[], typed).1, typed);
        for number in [
            "2026-13-01",
            "+2026-12-01",
            "2026-12-01-55",
            "974-2026-12-01",
        ] {
            assert_eq!(hidden(&[], number).1, "[[N1]]", "{number}");
        }
    }

    #[test]
    fn a_typed_code_never_borrows_a_name() {
        let typed = "Who is [[C1]], [c1], [[[C1]]], [[C1 or [Ahmed Ali]?";
        let (coder, sent) = hidden(&[(Customer, "Ahmed Ali")], typed);
        assert_eq!(sent, "Who is ((C1)), (c1), (((C1))), ((C1 or [[[C1]]]?");
        assert_eq!(
            coder.restore(&sent),
            "Who is ((C1)), (c1), (((C1))), ((C1 or [Ahmed Ali]?"
        );
        // Brackets typed around a name cannot turn the letters beside it into one.
        let (coder, sent) = hidden(&[(Customer, "Ahmed Ali")], "[C Ahmed Ali 1]");
        assert_eq!(coder.restore(&sent), "[C Ahmed Ali 1]");
    }

    #[test]
    fn a_name_from_a_record_has_one_code_in_the_whole_run() {
        let mut coder = coder(&[(Customer, "Ahmed Ali")], "ahmed ali");
        assert_eq!(coder.party(Customer, "Ahmed Ali"), "[[C1]]");
        assert_eq!(coder.hide("ahmed ali"), "[[C1]]");
        assert_eq!(coder.party(Supplier, "Other"), "[[S1]]");
        assert_eq!(coder.party(Customer, "***"), "[[C2]]");
        assert_eq!(coder.party(Customer, "---"), "[[C3]]");
        assert_eq!(coder.restore("[[C2]][[C3]]"), "***---");
    }

    #[test]
    fn unknown_and_careless_codes_are_readable() {
        let mut coder = Coder::default();
        coder.party(Customer, "Ahmed Ali");
        for (written, read) in [
            ("[[C1]]'s bill", "Ahmed Ali's bill"),
            ("[[c1]] and [C1]", "Ahmed Ali and Ahmed Ali"),
            ("[[C1] owes", "Ahmed Ali owes"),
            ("[[C1 owes", "Ahmed Ali owes"),
            ("[[C7]] and [S2]", "C7 and S2"),
            ("[Cash] [x] [[]] [C1 x]", "[Cash] [x] [[]] [C1 x]"),
            ("[C12345678]", "[C12345678]"),
            ("ends with [", "ends with ["),
            ("ends with [C", "ends with "),
            ("ends with [[C1", "ends with Ahmed Ali"),
        ] {
            assert_eq!(coder.restore(written), read, "{written}");
        }
    }

    #[test]
    fn pieces_restore_to_the_same_text_wherever_they_are_cut() {
        let mut coder = Coder::default();
        coder.party(Customer, "أحمد العلي");
        coder.party(Supplier, "Gulf [S1] Parts");
        let text = "نعم [[C1]] owes [S1], [[C1], [[C9]], [[[C1]]] [note] [[C1 [x[[S1]]";
        let whole = coder.restore(text);
        assert_eq!(
            whole,
            "نعم أحمد العلي owes Gulf [S1] Parts, أحمد العلي, C9, [أحمد العلي] \
             [note] أحمد العلي [xGulf [S1] Parts"
        );
        let cuts: Vec<usize> = text.char_indices().map(|(at, _)| at).collect();
        let check = |pieces: &[&str]| {
            let mut restorer = Restorer::default();
            let mut joined = String::new();
            for piece in pieces {
                let out = restorer.push(piece, &coder);
                for half in ["[[C", "[C", "[[S", "C1"] {
                    assert!(!out.contains(half), "{out:?} from {pieces:?}");
                }
                joined.push_str(&out);
            }
            joined.push_str(&restorer.finish(&coder));
            assert_eq!(joined, whole, "{pieces:?}");
        };
        for (nth, first) in cuts.iter().enumerate() {
            for second in &cuts[nth..] {
                check(&[&text[..*first], &text[*first..*second], &text[*second..]]);
            }
        }
        let singles: Vec<String> = text.chars().map(String::from).collect();
        check(&singles.iter().map(String::as_str).collect::<Vec<_>>());
    }
}
