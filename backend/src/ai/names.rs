//! Names that never reach the AI. Before a question is sent, customer and
//! supplier names, email addresses and long numbers become codes such as
//! `[[C1]]`; the answer gets them back on this server. One `Coder` serves one
//! run, so the same value has the same code in every round of it.
//!
//! Two rules, because two people write. What a person typed is read gently:
//! a very short name may be an ordinary word. An earlier answer holds names
//! this server put back, so there every saved name counts, exactly as it is
//! saved, whatever its length or signs.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Range;

use futures_util::StreamExt;
use sqlx::{PgConnection, Row};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::error::AppError;

/// Past this many parties an answer is refused rather than sent with names
/// nobody looked for.
const MAX_PARTIES: usize = 200_000;
/// Between two digits of one number, and between two words of one name that
/// are on different lines.
const MAX_GAP: usize = 3;
/// A shorter name is hidden in earlier answers, but not in typed text.
const MIN_TYPED_NAME: usize = 3;
/// What is left of a typed Arabic word without its prefix.
const MIN_JOINED: usize = 3;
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

/// Which of a party's names this is. The first wins when several parties
/// share the words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Field {
    Display,
    Legal,
    Contact,
    /// A name it had before, which an earlier answer may still hold.
    Former,
}

/// One way a party may be written, and the name its code stands for.
#[derive(Clone)]
struct Known {
    words: Vec<String>,
    /// As saved.
    name: String,
    stands_for: String,
    field: Field,
    kind: Kind,
}

/// The names of one party.
struct Names<'a> {
    kind: Kind,
    display: &'a str,
    legal: Option<&'a str>,
    contact: Option<&'a str>,
}

/// What one question sends, so that only names it may hold are kept.
struct Sent<'a> {
    words: HashSet<String>,
    answers: &'a [&'a str],
}

impl<'a> Sent<'a> {
    fn new(typed: &[&str], answers: &'a [&'a str]) -> Self {
        let of = |texts: &[&str], shortest: usize| {
            let words = texts
                .iter()
                .flat_map(|text| words(text).flat_map(move |word| forms(&text[word], shortest)));
            words.map(|(_, word)| word).collect::<HashSet<_>>()
        };
        let mut words = of(typed, MIN_JOINED);
        // A name that was put back after a prefix may be one letter long.
        words.extend(of(answers, 1));
        Self { words, answers }
    }
}

/// No `Debug`: it holds real names.
#[derive(Default)]
pub struct Coder {
    /// Names long enough to look for in typed text, by first word.
    known: HashMap<String, Vec<Known>>,
    /// Every name that an earlier answer holds.
    answered: Vec<Known>,
    codes: HashMap<String, String>,
    values: HashMap<String, String>,
    counts: [usize; 4],
}

impl Coder {
    /// Reads the shop's parties once and keeps only the names whose every word
    /// is in `typed` or in `answers`, the earlier answers of the chat, so a
    /// shop with many parties costs no memory.
    pub async fn read(
        conn: &mut PgConnection,
        typed: &[&str],
        answers: &[&str],
    ) -> Result<Self, AppError> {
        let mut coder = Self::default();
        let sent = Sent::new(typed, answers);
        if sent.words.is_empty() && answers.is_empty() {
            return Ok(coder);
        }
        let mut rows = sqlx::query(
            "SELECT display_name, legal_name, contact_name, is_customer FROM parties
             ORDER BY id LIMIT $1",
        )
        .bind(row_limit())
        .fetch(&mut *conn);
        let mut seen = 0;
        while let Some(row) = rows.next().await {
            let row = row?;
            count_row(&mut seen)?;
            let names = Names {
                kind: kind_of(row.try_get("is_customer")?),
                display: row.try_get("display_name")?,
                legal: row.try_get("legal_name")?,
                contact: row.try_get("contact_name")?,
            };
            coder.learn(&names, &sent);
        }
        drop(rows);
        if !answers.is_empty() {
            coder.read_former(conn, &sent).await?;
        }
        Ok(coder)
    }

    /// An answer keeps the name a party had when it was written.
    async fn read_former(
        &mut self,
        conn: &mut PgConnection,
        sent: &Sent<'_>,
    ) -> Result<(), AppError> {
        let mut rows = sqlx::query(
            "SELECT p.display_name, p.is_customer, f.name
             FROM audit_events e
             JOIN parties p ON p.id = e.entity_id
             CROSS JOIN LATERAL (VALUES ('display_name'), ('legal_name'), ('contact_name')) k(field)
             CROSS JOIN LATERAL (SELECT e.payload->'before'->>k.field AS name) f
             WHERE e.entity_type = 'party' AND e.action = 'party.update' AND f.name IS NOT NULL
               AND f.name IS DISTINCT FROM e.payload->'after'->>k.field
             ORDER BY e.id, k.field LIMIT $1",
        )
        .bind(row_limit())
        .fetch(conn);
        let mut seen = 0;
        while let Some(row) = rows.next().await {
            let row = row?;
            count_row(&mut seen)?;
            let kind = kind_of(row.try_get("is_customer")?);
            let display = row.try_get("display_name")?;
            self.know(kind, row.try_get("name")?, display, Field::Former, sent);
        }
        Ok(())
    }

    fn learn(&mut self, party: &Names<'_>, sent: &Sent<'_>) {
        let (kind, display) = (party.kind, party.display);
        self.know(kind, display, display, Field::Display, sent);
        // A look-up lists a party by its usual name, so its legal name
        // becomes the same code.
        if let Some(legal) = party.legal {
            self.know(kind, legal, display, Field::Legal, sent);
        }
        if let Some(contact) = party.contact {
            self.know(kind, contact, contact, Field::Contact, sent);
        }
    }

    fn know(&mut self, kind: Kind, name: &str, stands_for: &str, field: Field, sent: &Sent<'_>) {
        let name = clean(name);
        let words: Vec<String> = folded_words(&name);
        if name.is_empty() || !words.iter().all(|word| sent.words.contains(word)) {
            return;
        }
        let known = Known {
            words,
            stands_for: clean(stands_for),
            field,
            kind,
            name,
        };
        let same = |other: &Known| {
            other.name == known.name && other.field == field && other.stands_for == known.stands_for
        };
        if sent.answers.iter().any(|text| text.contains(&known.name))
            && !self.answered.iter().any(same)
        {
            self.answered.push(known.clone());
        }
        let letters: usize = known.words.iter().map(|word| word.chars().count()).sum();
        if letters >= MIN_TYPED_NAME {
            let same_first = self.known.entry(known.words[0].clone()).or_default();
            if !same_first.iter().any(same) {
                same_first.push(known);
            }
        }
    }

    /// The code of a name from a record.
    pub fn party(&mut self, kind: Kind, name: &str) -> String {
        let name = clean(name);
        let mut key = written(&name);
        if key.is_empty() {
            key.clone_from(&name);
        }
        key.insert_str(0, "name ");
        self.code(kind, key, &name)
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
        let names = self.names_in(text);
        self.cover(text, names)
    }

    /// An earlier answer, with every saved name in it replaced as well.
    pub fn hide_answer(&mut self, text: &str) -> String {
        let mut names = self.names_in(text);
        let mut exact: BTreeMap<(usize, usize), Vec<&Known>> = BTreeMap::new();
        for known in &self.answered {
            for range in places(text, &known.name) {
                exact
                    .entry((range.start, range.end))
                    .or_default()
                    .push(known);
            }
        }
        names.extend(
            exact
                .into_iter()
                .map(|((start, end), same)| found(start..end, &same, text)),
        );
        self.cover(text, names)
    }

    fn cover(&mut self, text: &str, names: Vec<(Range<usize>, Kind, String)>) -> String {
        let mut all = names;
        for range in emails(text) {
            let value = text[range.clone()].to_owned();
            all.push((range, Kind::Email, value));
        }
        for range in numbers(text) {
            let value = text[range.clone()].to_owned();
            all.push((range, Kind::Number, value));
        }
        // The longest first, so nothing is left of what a shorter one is in.
        all.sort_by_key(|(range, ..)| (std::cmp::Reverse(range.len()), range.start));
        let mut taken: BTreeMap<usize, (usize, Kind, String)> = BTreeMap::new();
        for (range, kind, value) in all {
            let before = taken.range(..range.end).next_back();
            if before.is_none_or(|(_, (end, ..))| *end <= range.start) {
                taken.insert(range.start, (range.end, kind, value));
            }
        }
        let mut hidden = String::with_capacity(text.len());
        let mut from = 0;
        for (start, (end, kind, value)) in taken {
            hidden.push_str(&unbracket(&text[from..start]));
            let code = match kind {
                Kind::Customer | Kind::Supplier => self.party(kind, &value),
                Kind::Email => {
                    let plain = value.chars().filter(|c| !is_invisible(*c));
                    let key = plain.flat_map(char::to_lowercase).collect::<String>();
                    self.code(kind, format!("email {key}"), &value)
                }
                Kind::Number => {
                    let digits: String = value.chars().filter_map(digit).collect();
                    self.code(kind, format!("number {digits}"), &value)
                }
            };
            hidden.push_str(&code);
            from = end;
        }
        hidden.push_str(&unbracket(&text[from..]));
        hidden
    }

    fn names_in(&self, text: &str) -> Vec<(Range<usize>, Kind, String)> {
        let mut names = Vec::new();
        if self.known.is_empty() {
            return names;
        }
        let ranges: Vec<Range<usize>> = words(text).collect();
        let folded: Vec<String> = ranges
            .iter()
            .map(|range| fold(&text[range.clone()]))
            .collect();
        for (at, range) in ranges.iter().enumerate() {
            for (offset, first) in forms(&text[range.clone()], MIN_JOINED) {
                let start = range.start + offset;
                let mut by_end: BTreeMap<usize, Vec<&Known>> = BTreeMap::new();
                for known in self.known.get(&first).into_iter().flatten() {
                    let last = at + known.words.len() - 1;
                    if last >= ranges.len() || folded[at + 1..=last] != known.words[1..] {
                        continue;
                    }
                    let one_name = ranges[at..=last]
                        .windows(2)
                        .all(|pair| joins(&text[pair[0].end..pair[1].start]));
                    if one_name
                        && (known.words.len() > 1 || is_name(&text[start..range.end], known))
                    {
                        by_end.entry(ranges[last].end).or_default().push(known);
                    }
                }
                for (end, same) in by_end {
                    names.push(found(start..end, &same, text));
                    // With the signs it is saved with: "Mariam." or "Lulu *".
                    for known in same {
                        if let Some(whole) = whole_name(text, start..end, &known.name) {
                            names.push(found(whole, &[known], text));
                        }
                    }
                }
            }
        }
        names
    }

    /// The text with every code this run gave out turned back.
    pub fn restore(&self, text: &str) -> String {
        let mut restorer = Restorer::default();
        let mut restored = restorer.push(text, self).text;
        restored.push_str(&restorer.finish(self).text);
        restored
    }

    /// The name behind a text that is one code and nothing else. `None` when
    /// it is not a code; an unknown code has no name.
    pub fn whole_code(&self, text: &str) -> Option<Option<&str>> {
        let text = text.trim();
        if !text.starts_with('[') {
            return None;
        }
        let bare = match read_code(text) {
            Reading::Code { bare, len } if len == text.len() => bare,
            Reading::Unfinished { bare: Some(bare) } => bare,
            _ => return None,
        };
        Some(self.values.get(&bare).map(String::as_str))
    }

    fn value<'a>(&'a self, bare: &'a str) -> &'a str {
        self.values.get(bare).map_or(bare, String::as_str)
    }
}

fn row_limit() -> i64 {
    i64::try_from(MAX_PARTIES).map_or(i64::MAX, |most| most + 1)
}

fn count_row(seen: &mut usize) -> Result<(), AppError> {
    *seen += 1;
    if *seen > MAX_PARTIES {
        tracing::error!("A shop has too many customers and suppliers for AI answers");
        return Err(AppError::unavailable());
    }
    Ok(())
}

const fn kind_of(is_customer: bool) -> Kind {
    if is_customer {
        Kind::Customer
    } else {
        Kind::Supplier
    }
}

/// What a place in the text stands for, when `same` are the saved names it
/// may be. A name of several parties stands for itself, so that it never
/// becomes one of them.
fn found(range: Range<usize>, same: &[&Known], text: &str) -> (Range<usize>, Kind, String) {
    let field = same.iter().map(|known| known.field).min();
    let first: Vec<&Known> = same
        .iter()
        .copied()
        .filter(|known| Some(known.field) == field)
        .collect();
    let one = |among: &[&Known]| {
        let key = among.first().map(|known| written(&known.stands_for))?;
        among
            .iter()
            .all(|known| written(&known.stands_for) == key)
            .then(|| among[0].stands_for.clone())
    };
    let typed = &text[range.clone()];
    let value = one(&first).unwrap_or_else(|| {
        let key = written(typed);
        let exact: Vec<&Known> = first
            .iter()
            .copied()
            .filter(|known| written(&known.name) == key)
            .collect();
        one(&exact).unwrap_or_else(|| clean(typed))
    });
    let kind = first.first().map_or(Kind::Customer, |known| known.kind);
    (range, kind, value)
}

/// The place of the whole saved name around its words, when all of it is there.
fn whole_name(text: &str, words_at: Range<usize>, name: &str) -> Option<Range<usize>> {
    let lead = words(name).next()?.start;
    let start = words_at.start.checked_sub(lead)?;
    let end = start + name.len();
    (end > words_at.end || lead > 0)
        .then(|| text.get(start..end))
        .flatten()
        .filter(|there| *there == name)?;
    Some(start..end)
}

/// Every place of a saved name that is not part of a longer word.
fn places(text: &str, name: &str) -> Vec<Range<usize>> {
    let mut places = Vec::new();
    let mut from = 0;
    while let Some(at) = text[from..].find(name) {
        let start = from + at;
        let end = start + name.len();
        if stands_alone(&text[..start], name, &text[end..]) {
            places.push(start..end);
        }
        from = start + name.chars().next().map_or(1, char::len_utf8);
    }
    places
}

/// `Restorer` keeps a letter from touching a name it puts back, so in an
/// answer a name always stands alone.
fn stands_alone(before: &str, name: &str, after: &str) -> bool {
    let touches = |c: Option<char>| c.is_some_and(is_word);
    let ends_open = !touches(name.chars().rev().find(|c| !is_invisible(*c)))
        || !touches(after.chars().find(|c| !is_invisible(*c)));
    let starts_open = !touches(name.chars().find(|c| !is_invisible(*c))) || {
        let run = last_word(before);
        run.is_empty() || is_prefix(&run)
    };
    ends_open && starts_open
}

/// The letters right before a place, as far as a joined prefix could go.
fn last_word(text: &str) -> String {
    let run: Vec<char> = text
        .chars()
        .rev()
        .filter(|c| !is_invisible(*c))
        .take_while(|c| is_word(*c))
        .take(8)
        .collect();
    run.into_iter().rev().collect()
}

/// Turns codes back in text that arrives in pieces. A piece that ends inside
/// what may be a code is held until the rest is here.
#[derive(Default)]
pub struct Restorer {
    held: String,
    /// The end of what was written, to see what a name would touch.
    before: String,
    after_value: bool,
}

/// Text with its codes turned back, and where the values are in it.
#[derive(Default)]
pub struct Restored {
    pub text: String,
    pub values: Vec<Range<usize>>,
}

impl Restorer {
    pub fn push(&mut self, piece: &str, coder: &Coder) -> Restored {
        let mut text = std::mem::take(&mut self.held);
        text.extend(piece.chars().filter(|c| may_stay(*c)));
        let mut out = Restored::default();
        let mut rest = text.as_str();
        while let Some(at) = rest.find('[') {
            self.write(&mut out, &rest[..at]);
            rest = &rest[at..];
            match read_code(rest) {
                Reading::Code { bare, len } => {
                    self.put_back(&mut out, coder.value(&bare));
                    rest = &rest[len..];
                }
                Reading::Text => {
                    self.write(&mut out, "[");
                    rest = &rest[1..];
                }
                Reading::Unfinished { .. } => {
                    rest.clone_into(&mut self.held);
                    return out;
                }
            }
        }
        self.write(&mut out, rest);
        out
    }

    /// What was still held at the end. Half a code is dropped.
    pub fn finish(&mut self, coder: &Coder) -> Restored {
        let held = std::mem::take(&mut self.held);
        let mut out = Restored::default();
        match read_code(&held) {
            Reading::Unfinished { bare: Some(bare) } => {
                self.put_back(&mut out, coder.value(&bare));
            }
            _ if held == "[" => self.write(&mut out, &held),
            _ => {}
        }
        *self = Self::default();
        out
    }

    fn write(&mut self, out: &mut Restored, text: &str) {
        let Some(at) = text.find(|c| !is_invisible(c)) else {
            out.text.push_str(text);
            return;
        };
        out.text.push_str(&text[..at]);
        let text = &text[at..];
        if self.after_value && text.starts_with(is_word) && !last_word(&self.before).is_empty() {
            out.text.push(' ');
        }
        out.text.push_str(text);
        self.after_value = false;
        self.remember(text);
    }

    /// Puts a name where its code was, with a space where a letter would touch
    /// it, so that the next question finds it again. Only an Arabic prefix
    /// stays joined.
    fn put_back(&mut self, out: &mut Restored, value: &str) {
        let first = value.chars().find(|c| !is_invisible(*c));
        let run = last_word(&self.before);
        if first.is_some_and(is_word) && !run.is_empty() && (self.after_value || !is_prefix(&run)) {
            out.text.push(' ');
        }
        let start = out.text.len();
        out.text.push_str(value);
        out.values.push(start..out.text.len());
        self.remember(value);
        self.after_value = true;
    }

    fn remember(&mut self, text: &str) {
        self.before.push_str(text);
        let keep = self
            .before
            .char_indices()
            .filter(|(_, c)| !is_invisible(*c))
            .nth_back(9);
        if let Some((from, _)) = keep {
            self.before.drain(..from);
        }
    }
}

/// What an answer may hold: no control characters but new lines and tabs.
fn may_stay(c: char) -> bool {
    !c.is_control() || matches!(c, '\n' | '\t')
}

/// A name as an answer shows it.
fn clean(name: &str) -> String {
    let name: String = name.chars().filter(|c| may_stay(*c)).collect();
    name.trim().to_owned()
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
    folded_words(name).join(" ")
}

/// A name as it is told from another one: folded too, but with its signs, so
/// "A+ Garage" is not "A Garage".
pub fn written(name: &str) -> String {
    let parts: Vec<String> = clean(name).split_whitespace().map(fold).collect();
    parts.join(" ").trim().to_owned()
}

fn folded_words(text: &str) -> Vec<String> {
    words(text).map(|word| fold(&text[word])).collect()
}

/// Runs of letters and digits, with the marks written on them.
fn words(text: &str) -> impl Iterator<Item = Range<usize>> + '_ {
    let mut chars = text.char_indices().peekable();
    std::iter::from_fn(move || {
        let (start, first) = chars.by_ref().find(|(_, c)| c.is_alphanumeric())?;
        let mut end = start + first.len_utf8();
        while let Some((at, c)) = chars.next_if(|(_, c)| is_word(*c) || is_invisible(*c)) {
            end = at + c.len_utf8();
        }
        Some(start..end)
    })
    // A line that only stretches Arabic letters is no word of its own.
    .filter(|word| !fold(&text[word.clone()]).is_empty())
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || is_combining_mark(c)
}

/// Accents written as their own character, Arabic vowel marks and the line
/// that stretches an Arabic word.
const fn is_mark(c: char) -> bool {
    matches!(
        c,
        '\u{300}'..='\u{36f}' | '\u{64b}'..='\u{65f}' | '\u{670}' | '\u{640}'
            | '\u{fe00}'..='\u{fe0f}'
    )
}

/// Characters nobody sees: direction marks, joiners and spaces of no width.
/// Arabic keyboards and copied text are full of them.
const fn is_invisible(c: char) -> bool {
    matches!(
        c,
        '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}' | '\u{feff}'
    )
}

/// The word in one form, whether an accent is part of its letter or typed
/// after it, and without accents: "José" is "Jose".
fn bare(word: &str) -> impl Iterator<Item = char> + '_ {
    word.nfkd()
        .filter(|c| !is_mark(*c) && !is_invisible(*c))
        .map(|c| match c {
            'ٱ' => 'ا',
            'ى' | 'ی' => 'ي',
            'ک' => 'ك',
            'ة' => 'ه',
            other => other,
        })
}

/// The word as it is compared: no case, no marks, and one form for the Arabic
/// letters that people write in several ways.
fn fold(word: &str) -> String {
    bare(word)
        .flat_map(char::to_lowercase)
        .filter(|c| !is_mark(*c))
        .collect()
}

/// Arabic joins "and" or "so" to the word after them, then "to", "by" or
/// "like".
fn is_prefix(word: &str) -> bool {
    let mut letters = word.chars().filter(|c| !is_mark(*c) && !is_invisible(*c));
    matches!(
        (letters.next(), letters.next(), letters.next()),
        (Some('و' | 'ف' | 'ل' | 'ب' | 'ك'), None, None)
            | (Some('و' | 'ف'), Some('ل' | 'ب' | 'ك'), None)
    )
}

/// The word as it is, and without the prefixes that may be joined to it while
/// at least `shortest` letters are left: where each form starts and how it is
/// compared.
fn forms(word: &str, shortest: usize) -> Vec<(usize, String)> {
    let mut forms = vec![(0, fold(word))];
    for (at, c) in word.char_indices() {
        let start = at + c.len_utf8();
        let (prefix, rest) = (&word[..start], fold(&word[start..]));
        if !is_prefix(prefix) || rest.chars().count() < shortest {
            break;
        }
        // The marks on a prefix belong to it.
        if word[start..].starts_with(|c| is_mark(c) || is_invisible(c)) {
            continue;
        }
        // "To the" is written with the "a" of "al" left out.
        let left_out =
            (fold(prefix).ends_with('ل') && rest.starts_with('ل')).then(|| format!("ا{rest}"));
        forms.push((start, rest));
        forms.extend(left_out.map(|whole| (start, whole)));
    }
    forms
}

/// What may stand between two words of one name: any signs and spaces on one
/// line, and very little over two lines.
fn joins(gap: &str) -> bool {
    !gap.contains('\n') || gap.chars().count() <= MAX_GAP
}

/// Whether one typed word is the saved name of one word. "cash" is not the
/// customer "Cash", but "mariam" is Mariam.
fn is_name(typed: &str, known: &Known) -> bool {
    let word = words(&known.name)
        .next()
        .map_or("", |word| &known.name[word]);
    bare(typed).eq(bare(word))
        || !typed.chars().any(|c| c.is_lowercase() || c.is_uppercase())
        || !ORDINARY_WORDS.contains(&known.words[0].as_str())
}

/// Words people use about a shop every day, and the small words of any
/// sentence. As a name they need the letter case they are saved with.
#[rustfmt::skip]
const ORDINARY_WORDS: &[&str] = &[
    "about", "account", "accounts", "active", "add", "after", "again", "agent", "all", "also",
    "amount", "and", "another", "answer", "any", "april", "are", "ask", "august", "average",
    "back", "balance", "bank", "bar", "before", "best", "big", "bill", "bills", "both", "branch",
    "business", "but", "buy", "cafe", "call", "can", "car", "card", "case", "cash", "cashier",
    "change", "charge", "check", "cheque", "close", "closed", "coffee", "come", "company",
    "cost", "costs", "could", "count", "credit", "currency", "customer", "customers", "daily",
    "date", "day", "days", "debt", "december", "default", "delivery", "detail", "details", "did",
    "discount", "does", "done", "down", "due", "each", "email", "empty", "evening", "every",
    "expense", "expenses", "february", "few", "figure", "figures", "first", "food", "for",
    "friday", "from", "general", "get", "give", "gold", "good", "goods", "group", "guest", "had",
    "has", "have", "hello", "help", "her", "high", "him", "his", "home", "hour", "hours", "house",
    "how", "income", "into", "invoice", "invoices", "item", "items", "its", "january", "july",
    "june", "just", "know", "largest", "last", "late", "later", "less", "like", "list", "local",
    "look", "low", "made", "make", "manager", "many", "march", "market", "may", "menu", "mobile",
    "monday", "money", "month", "monthly", "months", "more", "morning", "most", "much", "name",
    "names", "need", "new", "next", "night", "none", "not", "note", "notes", "november", "now",
    "number", "numbers", "october", "off", "offer", "office", "old", "one", "online", "only",
    "open", "order", "orders", "other", "our", "out", "over", "overdue", "owe", "owed", "owes",
    "paid", "part", "parts", "past", "pay", "payment", "payments", "person", "phone", "phones",
    "piece", "pieces", "please", "price", "prices", "product", "products", "profit", "purchase",
    "purchases", "quantity", "quote", "quotes", "receipt", "received", "refund", "rent", "repair",
    "repairs", "report", "restaurant", "return", "returns", "salary", "sale", "sales", "same",
    "saturday", "say", "screen", "second", "see", "sell", "send", "september", "service",
    "services", "she", "shop", "show", "since", "small", "sold", "some", "staff", "star", "stock",
    "stop", "store", "sunday", "supplier", "suppliers", "supply", "table", "tables", "take",
    "tax", "team", "tell", "test", "than", "thank", "thanks", "that", "the", "their", "them",
    "then", "there", "these", "they", "thing", "things", "this", "those", "thursday", "time",
    "today", "tomorrow", "too", "top", "total", "totals", "trade", "transfer", "tuesday", "two",
    "unit", "units", "unknown", "until", "unpaid", "use", "used", "value", "vat", "very", "visa",
    "visitor", "walk", "want", "warehouse", "was", "water", "wednesday", "week", "weekly",
    "weeks", "well", "were", "what", "when", "where", "which", "who", "whole", "why", "will",
    "with", "work", "would", "year", "years", "yes", "yesterday", "yet", "you", "your",
];

fn emails(text: &str) -> Vec<Range<usize>> {
    let letter = |c: char| is_word(c) || is_invisible(c);
    let before = |c: char| letter(c) || "._%+-".contains(c);
    let after = |c: char| letter(c) || ".-".contains(c);
    let mut found: Vec<Range<usize>> = Vec::new();
    for (at, _) in text.match_indices('@') {
        let start = text[..at].trim_end_matches(before).len();
        let tail = &text[at + 1..];
        let domain = tail[..tail.len() - tail.trim_start_matches(after).len()]
            .trim_end_matches(|c: char| matches!(c, '.' | '-') || is_invisible(c));
        let start = found.last().map_or(start, |last| start.max(last.end));
        if start < at && domain.contains('.') {
            found.push(start..at + 1 + domain.len());
        }
    }
    found
}

/// A digit of any script that people here type numbers in, as 0 to 9.
fn digit(c: char) -> Option<char> {
    if c.is_ascii_digit() {
        return Some(c);
    }
    // Arabic, Persian and Urdu, Hindi, Bengali, and full width.
    let zero = [0x660, 0x6f0, 0x966, 0x9e6, 0xff10]
        .into_iter()
        .find(|zero| (*zero..*zero + 10).contains(&(c as u32)))?;
    char::from_digit(c as u32 - zero, 10)
}

const fn is_dash(c: char) -> bool {
    matches!(c, '-' | '\u{2010}'..='\u{2015}' | '\u{2212}')
}

/// A character people see, and where it is.
struct Glyph {
    at: usize,
    end: usize,
    c: char,
    digit: Option<char>,
}

/// Runs of at least eight digits, with what people write inside a phone
/// number: spaces, dashes, dots, slashes and brackets, and a `+` before.
/// Dates, times and money stay readable.
fn numbers(text: &str) -> Vec<Range<usize>> {
    let glyphs: Vec<Glyph> = text
        .char_indices()
        .filter(|(_, c)| !is_invisible(*c))
        .map(|(at, c)| Glyph {
            at,
            end: at + c.len_utf8(),
            c,
            digit: digit(c),
        })
        .collect();
    let is_digit = |at: usize| glyphs.get(at).is_some_and(|glyph| glyph.digit.is_some());
    let mut readable = Readable::find(&glyphs).into_iter().peekable();
    let mut found = Vec::new();
    let mut run: Option<Run> = None;
    let mut at = 0;
    while let Some(glyph) = glyphs.get(at) {
        if let Some(piece) = readable.next_if(|piece| piece.start == at) {
            // "+974 55 123.456" is a phone number to its end.
            let in_phone = !piece.sure
                && run
                    .as_ref()
                    .is_some_and(|run| run.abroad() && run.digits.len() < MIN_NUMBER);
            if !in_phone {
                found.extend(run.take().and_then(Run::number));
                at = piece.end;
                continue;
            }
        }
        if let Some(digit) = glyph.digit {
            let run = run.get_or_insert_with(|| {
                let plus = at.checked_sub(1).filter(|before| glyphs[*before].c == '+');
                Run {
                    range: glyphs[plus.unwrap_or(at)].at..glyph.end,
                    plus: plus.is_some(),
                    digits: String::new(),
                    gap: 0,
                }
            });
            run.range.end = glyph.end;
            run.digits.push(digit);
            run.gap = 0;
        } else if let Some(open) = &mut run {
            open.gap += 1;
            let before = at.checked_sub(1).and_then(|at| glyphs.get(at));
            let goes_on = open.gap <= MAX_GAP
                && match glyph.c {
                    '\n' => false,
                    '(' => open.digits.len() < MIN_NUMBER,
                    ')' => true,
                    // A full stop or a slash with a space is not inside a number.
                    '.' | '/' => {
                        before.is_some_and(|glyph| glyph.digit.is_some() || glyph.c == ')')
                            && (is_digit(at + 1)
                                || (glyphs.get(at + 1)).is_some_and(|g| g.c == '('))
                    }
                    c => is_dash(c) || c.is_whitespace(),
                };
            if !goes_on {
                found.extend(run.take().and_then(Run::number));
            }
        }
        at += 1;
    }
    found.extend(run.and_then(Run::number));
    found
}

/// A number being read.
struct Run {
    range: Range<usize>,
    plus: bool,
    digits: String,
    gap: usize,
}

impl Run {
    /// Starts as a phone number with its country does.
    fn abroad(&self) -> bool {
        self.plus || self.digits.starts_with("00")
    }

    fn number(self) -> Option<Range<usize>> {
        (self.digits.len() >= MIN_NUMBER).then_some(self.range)
    }
}

/// A date, a time or an amount, by place in the glyphs.
struct Readable {
    start: usize,
    end: usize,
    /// Nothing else looks like this: a date with its whole year, or a time.
    sure: bool,
    /// What stands between its parts, or `AMOUNT`.
    sign: char,
}

const AMOUNT: char = '0';

impl Readable {
    fn find(glyphs: &[Glyph]) -> Vec<Self> {
        let is_digit = |at: usize| glyphs.get(at).is_some_and(|glyph| glyph.digit.is_some());
        let mut found = Vec::new();
        let mut at = 0;
        while at < glyphs.len() {
            let starts = is_digit(at) && !at.checked_sub(1).is_some_and(is_digit);
            match starts.then(|| Self::range_at(glyphs, at)).flatten() {
                Some(pieces) => {
                    at = pieces.last().map_or(at, |piece| piece.end);
                    found.extend(pieces);
                }
                None => at += 1,
            }
        }
        found
    }

    /// One of them, or several with a dash between, as in 1/12-17/12/2026.
    /// `None` when it goes on as another number.
    fn range_at(glyphs: &[Glyph], at: usize) -> Option<Vec<Self>> {
        let is_digit = |at: usize| glyphs.get(at).is_some_and(|glyph| glyph.digit.is_some());
        let joins = |c: char| is_dash(c) || matches!(c, '.' | '/');
        let mut piece = Self::at(glyphs, at)?;
        if !Self::may_start(glyphs, at, &piece) {
            return None;
        }
        let mut pieces = Vec::new();
        loop {
            let end = piece.end;
            let after = glyphs.get(end).map(|glyph| glyph.c);
            let goes_on = after.is_some_and(joins) && is_digit(end + 1);
            let amount = piece.is_amount();
            pieces.push(piece);
            if after == Some('+') {
                return None;
            }
            if !goes_on {
                return Some(pieces);
            }
            piece = Self::at(glyphs, end + 1)?;
            let together = after.is_some_and(is_dash) || (amount && piece.is_amount());
            if !together {
                return None;
            }
        }
    }

    /// Whether it may start here, or is the end of a longer number.
    fn may_start(glyphs: &[Glyph], at: usize, piece: &Self) -> bool {
        let Some(before) = at.checked_sub(1) else {
            return true;
        };
        let c = glyphs[before].c;
        if c == '+' {
            return !piece.is_date();
        }
        let digits = glyphs[..before]
            .iter()
            .rev()
            .take_while(|glyph| glyph.digit.is_some())
            .count();
        if digits == 0 || !(is_dash(c) || matches!(c, '.' | '/')) {
            return true;
        }
        // The first day of 1-17/12/2026.
        let first = before - digits;
        let alone = !first.checked_sub(1).is_some_and(|at| {
            let c = glyphs[at].c;
            c == '+' || is_dash(c) || matches!(c, '.' | '/')
        });
        is_dash(c) && digits <= 2 && alone && piece.is_date() && !is_dash(piece.sign)
    }

    const fn is_amount(&self) -> bool {
        self.sign == AMOUNT
    }

    const fn is_date(&self) -> bool {
        !matches!(self.sign, ':' | AMOUNT)
    }

    fn at(glyphs: &[Glyph], start: usize) -> Option<Self> {
        let number = |from: usize| -> Option<(usize, usize, u32)> {
            let digits = glyphs.get(from..)?.iter().map_while(|glyph| glyph.digit);
            let (mut count, mut value) = (0, 0_u32);
            for digit in digits {
                count += 1;
                value = value.saturating_mul(10).saturating_add(digit.to_digit(10)?);
            }
            (count > 0).then_some((from + count, count, value))
        };
        let sign = |at: usize| {
            let c = glyphs.get(at)?.c;
            let c = if is_dash(c) { '-' } else { c };
            matches!(c, '-' | '.' | '/' | ':').then_some(c)
        };
        let year = |len: usize, value: u32| len == 4 && (1990..=2099).contains(&value);
        let small = |len: usize, value: u32, most: u32| len <= 2 && (1..=most).contains(&value);
        let day_month = |(a_len, a): (usize, u32), (b_len, b): (usize, u32)| {
            (small(a_len, a, 31) && small(b_len, b, 12))
                || (small(a_len, a, 12) && small(b_len, b, 31))
        };

        let (a_end, a_len, a) = number(start)?;
        let first = sign(a_end)?;
        let (b_end, b_len, b) = number(a_end + 1)?;
        let third = (sign(b_end) == Some(first))
            .then(|| number(b_end + 1))
            .flatten();
        let piece = |end: usize, sure: bool, sign: char| {
            Some(Self {
                start,
                end,
                sure,
                sign,
            })
        };
        if first == ':' {
            let time = a_len <= 2 && a <= 24 && b_len == 2 && b < 60;
            let end = third.map_or(b_end, |(end, ..)| end);
            return time.then(|| piece(end, true, ':')).flatten();
        }
        if let Some((c_end, c_len, c)) = third {
            let whole = (year(a_len, a) && small(b_len, b, 12) && small(c_len, c, 31))
                || (year(c_len, c) && day_month((a_len, a), (b_len, b)));
            let short = c_len == 2 && day_month((a_len, a), (b_len, b));
            return (whole || short)
                .then(|| piece(c_end, whole, first))
                .flatten();
        }
        let month =
            (year(a_len, a) && small(b_len, b, 12)) || (small(a_len, a, 12) && year(b_len, b));
        let day = first == '/' && day_month((a_len, a), (b_len, b));
        if month || day {
            return piece(b_end, false, first);
        }
        // Money: 1234.50, or 1234.500 where a currency has three decimals.
        (first == '.' && a_len < MIN_NUMBER && b_len <= 3)
            .then(|| piece(b_end, false, AMOUNT))
            .flatten()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn learned(parties: &[Names<'_>], typed: &[&str], answers: &[&str]) -> Coder {
        let mut coder = Coder::default();
        let sent = Sent::new(typed, answers);
        for party in parties {
            coder.learn(party, &sent);
        }
        coder
    }

    fn party(kind: Kind, display: &str) -> Names<'_> {
        Names {
            kind,
            display,
            legal: None,
            contact: None,
        }
    }

    fn coder(parties: &[(Kind, &str)], typed: &str) -> Coder {
        let parties: Vec<Names> = parties
            .iter()
            .map(|(kind, name)| party(*kind, name))
            .collect();
        learned(&parties, &[typed], &[])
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
    fn a_name_of_one_word_is_found_unless_it_is_an_ordinary_word() {
        let parties = [
            (Customer, "Cash"),
            (Customer, "Jo"),
            (Customer, "ليلى"),
            (Customer, "Mariam"),
        ];
        let (_, sent) = hidden(&parties, "cash sales to Cash, Jo, Cashier and ليلى");
        assert_eq!(sent, "cash sales to [[C1]], Jo, Cashier and [[C2]]");
        let (coder, sent) = hidden(&parties, "how much does mariam owe? MARIAM? Mariama?");
        assert_eq!(sent, "how much does [[C1]] owe? [[C1]]? Mariama?");
        assert_eq!(coder.restore("[[C1]]"), "Mariam");
    }

    #[test]
    fn signs_between_and_around_words_do_not_show_a_name() {
        let parties = [
            (Customer, "Smith Bros. & Sons"),
            (Supplier, "Al Meera Co. - Doha"),
            (Customer, "Mariam."),
            (Customer, "Lulu \u{1f338}"),
            (Customer, "Ahmed Ali"),
        ];
        for (typed, sent) in [
            ("Smith Bros. & Sons owes", "[[C1]] owes"),
            ("smith bros and sons", "smith bros and sons"),
            ("smith bros -- &&& -- sons", "[[C1]]"),
            ("Al Meera Co. - Doha", "[[S1]]"),
            ("Mariam. owes, mariam owes", "[[C1]] owes, [[C1]] owes"),
            ("Lulu \u{1f338} or lulu", "[[C1]] or [[C1]]"),
            ("Ahmed      Ali", "[[C1]]"),
            ("Ahmed\u{200f} \u{202b}Ali", "[[C1]]"),
            ("Ah\u{200c}med Ali", "[[C1]]"),
            ("Ahmed\n\n\n\nAli", "Ahmed\n\n\n\nAli"),
        ] {
            assert_eq!(hidden(&parties, typed).1, sent, "{typed}");
        }
    }

    #[test]
    fn accents_and_letter_forms_do_not_show_a_name() {
        let parties = [
            (Customer, "Jos\u{e9} P\u{e9}rez"),
            (Customer, "Zoe\u{308} Ange"),
            (Customer, "مؤمن علی"),
        ];
        for typed in [
            "Jose\u{301} Pe\u{301}rez",
            "jose perez",
            "Zo\u{eb} Ange",
            "مومن على",
        ] {
            assert_eq!(hidden(&parties, typed).1, "[[C1]]", "{typed}");
        }
    }

    #[test]
    fn arabic_prefixes_may_be_joined_two_together() {
        let parties = [(Customer, "أحمد العلي"), (Supplier, "النور للتجارة")];
        for (typed, sent) in [
            ("ولأحمد العلي", "ول[[C1]]"),
            ("وبأحمد العلي", "وب[[C1]]"),
            ("فلأحمد العلي", "فل[[C1]]"),
            ("وَلِأحمد العلي", "وَلِ[[C1]]"),
            ("للنور للتجارة", "ل[[S1]]"),
            ("وللنور للتجارة", "ول[[S1]]"),
            ("كأحمد العلي", "ك[[C1]]"),
        ] {
            assert_eq!(hidden(&parties, typed).1, sent, "{typed}");
        }
    }

    #[test]
    fn a_display_name_wins_and_a_shared_name_never_becomes_one_party() {
        let named = |display, legal, contact| Names {
            kind: Customer,
            display,
            legal: Some(legal),
            contact: Some(contact),
        };
        let parties = [
            named("Gulf Foods Doha", "Gulf Foods", "Maryam Al-Thani"),
            named("Gulf Foods", "Gulf Foods Holding", "Omar Said"),
            named("Branch One", "Two Branches WLL", "Omar Said"),
            named("Branch Two", "Two Branches WLL", "Huda Nasser"),
        ];
        for (typed, value) in [
            // The legal name of one party, but the display name of another.
            ("gulf foods", "Gulf Foods"),
            // Only one party has this legal name.
            ("gulf foods holding", "Gulf Foods"),
            ("Two Branches WLL", "Two Branches WLL"),
            ("Maryam Al-Thani", "Maryam Al-Thani"),
            ("Omar Said", "Omar Said"),
        ] {
            for backwards in [false, true] {
                let mut parties: Vec<&Names> = parties.iter().collect();
                if backwards {
                    parties.reverse();
                }
                let mut coder = Coder::default();
                let sent = Sent::new(&[typed], &[]);
                for party in parties {
                    coder.learn(party, &sent);
                }
                assert_eq!(coder.hide(typed), "[[C1]]", "{typed}");
                assert_eq!(coder.whole_code("[[C1]]"), Some(Some(value)), "{typed}");
            }
        }
        // Names that differ only in their signs stay apart.
        let parties = [(Customer, "Lulu"), (Customer, "Lulu \u{1f338}")];
        let (mut coder, sent) = hidden(&parties, "lulu, Lulu, Lulu \u{1f338}");
        assert_eq!(sent, "[[C1]], [[C1]], [[C2]]");
        assert_eq!(coder.party(Customer, "Lulu \u{1f338}"), "[[C2]]");
        let (coder, _) = hidden(
            &[(Customer, "A+ Garage"), (Customer, "A- Garage")],
            "what does a garage owe",
        );
        assert_eq!(coder.whole_code("[[C1]]"), Some(Some("a garage")));
        assert_eq!(coder.whole_code("[[C9]]"), Some(None));
        assert_eq!(coder.whole_code("[[C1]] Doha"), None);
    }

    /// Saved names of every awkward kind. Some are inside others, some look
    /// like codes, figures or patterns.
    #[rustfmt::skip]
    const AWKWARD: &[&str] = &[
        "Al", "Jo", "X", "ن", "لي", "李明", "1", "24", "500", "C1", "[[C1]]", "[C1", "]]", "[",
        "***", "-", ".*", "a.b", "(?i)x", "$1", "\\d+", "Mariam.", "Mariam", "MARIAM",
        "Lulu \u{1f338}", "Lulu", "\u{1f338}", "\u{1f469}\u{200d}\u{1f527}", "\u{2764}\u{fe0f}",
        "Smith Bros. & Sons", "Al Meera Co. - Doha", "\"The\" 'Shop'", "O'Neil", "Jos\u{e9}",
        "Jose\u{301}", "أحمد", "أحمد العلي", "العلي", "ولي", "محمد (Gulf) Trading", "Gulf",
        "Gulf Trading محمد", "\u{200f}دكان\u{200e} Shop", "5512 3456", "5512.3456", "2026-12-01",
        "shop@example.com", "ali ali@example.com", "ab  cd", "tab\there", "bell\u{7}s",
        "ends\u{301}", "\u{301}starts", "a a", "aa", "Z z. Z z", "Z z", "١٢٣", "ʻAli", "Ali", "A",
        "ﷺ Store", "a-a", "Name\nOver two lines",
    ];

    /// The strongest rule: a name this server put back into an answer never
    /// leaves it as plain text with the next question.
    #[test]
    fn a_name_that_was_put_back_never_leaves_with_the_next_question() {
        #[rustfmt::skip]
        let between = [
            " ", "", ", ", "\n- ", " = ", "**", "\u{200f}", "; ", "\u{200b} ", "! ", "و", "ول",
            "qq", " qq ", "s", "…", "\u{301}", "77", ": ", "\"",
        ];
        for seed in crate::test_random::seeds(&[1, 2, 3]) {
            let mut dice = crate::test_random::Dice::new(seed);
            for nth in 0..1500 {
                let mut rows = Coder::default();
                let mut written = String::new();
                let mut used = Vec::new();
                for _ in 0..dice.between(1, 6) {
                    let name = *dice.pick(AWKWARD);
                    let kind = *dice.pick(&[Customer, Supplier]);
                    written.push_str(dice.pick(&between));
                    written.push_str(&rows.party(kind, name));
                    used.push(name);
                }
                written.push_str(dice.pick(&between));
                // As it comes from the AI: in pieces.
                let mut restorer = Restorer::default();
                let mut answer = String::new();
                for c in written.chars() {
                    answer.push_str(&restorer.push(&c.to_string(), &rows).text);
                }
                answer.push_str(&restorer.finish(&rows).text);
                let answer = answer.trim();

                let parties: Vec<Names> = used.iter().map(|name| party(Customer, name)).collect();
                let mut coder = learned(&parties, &[], &[answer]);
                let sent = coder.hide_answer(answer);
                let mut plain = String::new();
                let mut rest = sent.as_str();
                while let Some(at) = rest.find("[[") {
                    plain.push_str(&rest[..at]);
                    plain.push('\0');
                    rest = &rest[at..];
                    rest = &rest[rest.find("]]").unwrap() + 2..];
                }
                plain.push_str(rest);
                for name in used {
                    let name = clean(name);
                    // Any place at all, but for a letter or two of a word and
                    // a code that only looks like one.
                    let long = name.chars().filter(|c| c.is_alphanumeric()).count() > 2;
                    let left = if long || !name.contains(char::is_alphanumeric) {
                        plain.contains(&name)
                    } else {
                        !places(&plain, &name).is_empty()
                    };
                    assert!(
                        !left,
                        "seed {seed}, {nth}: {name:?} in {sent:?} from {answer:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn a_name_touched_by_letters_gets_a_space_and_is_found_again() {
        for (written, answer) in [
            ("[[C1]]s bill", "Al s bill"),
            ("x[[C1]]", "x Al"),
            ("[[C1]][[C1]]", "Al Al"),
            ("[[C1]]\u{200f}s", "Al\u{200f} s"),
            ("[[C1]]\u{7}s", "Al s"),
            ("ل[[C1]]", "لAl"),
            ("سل[[C1]]", "سل Al"),
            ("[[C1]]'s", "Al's"),
        ] {
            let mut rows = Coder::default();
            rows.party(Customer, "Al");
            assert_eq!(rows.restore(written), answer);
            let mut coder = learned(&[party(Customer, "Al")], &[], &[answer]);
            let sent = coder.hide_answer(answer);
            assert!(!sent.contains("Al"), "{sent}");
        }
        let mut coder = learned(&[party(Customer, "و")], &[], &["عميل: و, 5"]);
        assert_eq!(coder.hide_answer("عميل: و, 5"), "عميل: [[C1]], 5");
        // Typed, a name this short may be a word.
        let mut coder = learned(&[party(Customer, "Al")], &["Al Wakra"], &["Al owes 5"]);
        assert_eq!(coder.hide("Al Wakra"), "Al Wakra");
        assert_eq!(coder.hide_answer("Al owes 5. Also"), "[[C1]] owes 5. Also");
    }

    #[test]
    fn phone_numbers_are_found_however_they_are_written() {
        for number in [
            "5512.3456",
            "55.12.34.56",
            "5512/3456",
            "(4455) 1234",
            "+974 (55) 12-34-56",
            "+974.5512.3456",
            "+974 55 123.456",
            "+974 55 12-10-25",
            "00974 55 12/10/25",
            "55\u{200e}12 34\u{200e}56",
            "+974\u{200f} 5512 3456",
            "+\u{200e}974 5512 3456",
            "٥٥١٢٣٤٥٦",
            "۵۵۱۲۳۴۵۶",
            "+٩٧٤ (٥٥) ١٢.٣٤.٥٦",
            "5512\u{2212}3456",
            "10.11.12.13",
            "123456789.50",
        ] {
            let typed = format!("Who is {number}?");
            let (coder, sent) = hidden(&[], &typed);
            assert!(sent.ends_with("[[N1]]?"), "{number}: {sent}");
            let digits = sent.chars().filter(|c| digit(*c).is_some()).count();
            assert_eq!(digits, 1, "{number}: {sent}");
            assert_eq!(coder.restore(&sent), typed);
        }
        assert_eq!(
            hidden(&[], "at 14:30 55123456 (2 times) or 1500.00").1,
            "at 14:30 [[N1]] (2 times) or 1500.00"
        );
    }

    #[test]
    fn dates_times_and_money_stay_readable() {
        for typed in [
            "150.50 75.25 30.00",
            "1,250.00 and 1,234,567.00",
            "1234567.50",
            "-1234567.50",
            "1234567.500 1234567.250",
            "1500.00-2000.00",
            "1500.00 - 2000.00",
            "1500.00/2000.00",
            "17/12/2026 - 18/12/2026",
            "17/12/2026-18/12/2026",
            "1-17/12/2026",
            "1/12-17/12/2026",
            "17/12 - 20/12",
            "17.12.2026 10.30",
            "12/17/2026 1500",
            "1/2/2026 14:30",
            "17/12/26 10:30",
            "2026-12-17 14:30:00",
            "2026-12-17T14:30:00",
            "2026/12/17 2026.12.17",
            "01/2026 - 12/2026",
            "2026-01 - 2026-12",
            "١٧\u{200f}/١٢\u{200f}/٢٠٢٦ ١٤:٣٠",
            "۲۰۲۶-۱۲-۱۷ ۱۲۳۴",
            "١٢٣٤٥٦٧٫٥٠",
            "We sold 120 in 2026. 1500 items are left.",
            "10:30-11:30 1500",
        ] {
            assert_eq!(hidden(&[], typed).1, typed);
        }
    }

    #[test]
    fn an_email_is_hidden_with_marks_in_it() {
        let typed = "sara\u{200f}@shop.example.com\u{200f}, SARA@shop.example.com";
        assert_eq!(hidden(&[], typed).1, "[[E1]]\u{200f}, [[E1]]");
        // A name inside an address goes with it.
        let (_, sent) = hidden(&[(Customer, "Lulu")], "info@lulu.example.com from Lulu");
        assert_eq!(sent, "[[E1]] from [[C1]]");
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
             [note] أحمد العلي [x Gulf [S1] Parts"
        );
        let cuts: Vec<usize> = text.char_indices().map(|(at, _)| at).collect();
        let check = |pieces: &[&str]| {
            let mut restorer = Restorer::default();
            let mut joined = String::new();
            for piece in pieces {
                let out = restorer.push(piece, &coder).text;
                for half in ["[[C", "[C", "[[S", "C1"] {
                    assert!(!out.contains(half), "{out:?} from {pieces:?}");
                }
                joined.push_str(&out);
            }
            joined.push_str(&restorer.finish(&coder).text);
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
