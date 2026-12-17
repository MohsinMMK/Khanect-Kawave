//! Names that never reach the AI. Before a question is sent, customer and
//! supplier names, email addresses and long numbers become codes such as
//! `[[C1]]`; the answer gets them back on this server. One `Coder` serves one
//! run, so the same value has the same code in every round of it.
//!
//! Texts and saved names are compared by their letters (`Letters`), and what
//! stands between the letters decides whether they are one name. A text is
//! covered in this order: email addresses, names, then the numbers that are
//! left. What is no longer whole after that is hidden rather than sent.

use std::cmp::Reverse;
use std::collections::btree_map::Entry;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Range;

use futures_util::StreamExt;
use sqlx::{PgConnection, Row};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::error::AppError;
use crate::locale::countries;

/// Past this many parties an answer is refused rather than sent with names
/// nobody looked for.
const MAX_PARTIES: usize = 200_000;
/// Names are first told apart by this many letters, so that long texts stay
/// cheap.
const LONG_NAME: usize = 60;
/// A shorter name is hidden in earlier answers, but not in typed text.
const MIN_TYPED_NAME: usize = 3;
/// A shorter name of one word is not looked for behind a joined prefix:
/// "وسام" is not "و" and "سام".
const MIN_JOINED_NAME: usize = 4;
const MIN_NUMBER: usize = 8;
/// The digits of a phone number with the code of its country.
const WITH_COUNTRY: usize = 11;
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
/// share the letters.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Field {
    Display,
    LegalOrContact,
    /// A name it had before, which an earlier answer may still hold.
    Former,
}

/// What is known of one saved name.
struct Saved {
    field: Field,
    kind: Kind,
    /// The name its code gives back. `None` when it is the name of several.
    stands_for: Option<String>,
}

/// The names of one party.
struct Names<'a> {
    kind: Kind,
    display: &'a str,
    legal: Option<&'a str>,
    contact: Option<&'a str>,
}

/// Every stretch of words in what one question sends, so that only names it
/// may hold are kept.
struct Sent(HashSet<String>);

impl Sent {
    fn new(texts: &[&str]) -> Self {
        let mut stretches = HashSet::new();
        for text in texts {
            Letters::of(text).stretches(LONG_NAME, |_, stretch| {
                if !stretches.contains(stretch) {
                    stretches.insert(stretch.to_owned());
                }
            });
        }
        Self(stretches)
    }

    fn may_hold(&self, name: &Letters) -> bool {
        let start = 0..name.at.len().min(LONG_NAME);
        self.0.contains(name.joined(&start))
    }
}

/// No `Debug`: it holds real names.
#[derive(Default)]
pub struct Coder {
    /// By their letters, then by the way each is saved.
    known: HashMap<String, BTreeMap<String, Saved>>,
    /// In letters.
    longest: usize,
    codes: HashMap<String, String>,
    values: HashMap<String, String>,
    counts: [usize; 4],
}

/// A part of a text that gets a code, and what the code gives back.
struct Place {
    range: Range<usize>,
    /// Written with the signs of the saved name.
    exact: bool,
    kind: Kind,
    value: String,
}

/// The places of a text that are covered, by where they start.
#[derive(Default)]
struct Covered(BTreeMap<usize, Place>);

impl Covered {
    fn add(&mut self, range: Range<usize>, kind: Kind, value: String) {
        let place = Place {
            range,
            exact: true,
            kind,
            value,
        };
        self.0.insert(place.range.start, place);
    }

    /// The parts of `range` that nothing covers yet.
    fn left_of(&self, range: &Range<usize>) -> Vec<Range<usize>> {
        let mut left = Vec::new();
        let mut end = range.end;
        for place in self.0.range(..range.end).rev().map(|(_, place)| place) {
            if place.range.end <= range.start {
                break;
            }
            if place.range.end < end {
                left.push(place.range.end..end);
            }
            end = place.range.start;
        }
        if range.start < end {
            left.push(range.start..end);
        }
        left
    }
}

impl Coder {
    /// Reads the shop's parties once and keeps only the names whose letters
    /// are in `typed` or in `answers`, the earlier answers of the chat, so a
    /// shop with many parties costs no memory.
    pub async fn read(
        conn: &mut PgConnection,
        typed: &[&str],
        answers: &[&str],
    ) -> Result<Self, AppError> {
        let mut coder = Self::default();
        let sent = Sent::new(&[typed, answers].concat());
        if sent.0.is_empty() {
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
    async fn read_former(&mut self, conn: &mut PgConnection, sent: &Sent) -> Result<(), AppError> {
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

    fn learn(&mut self, party: &Names<'_>, sent: &Sent) {
        let (kind, display) = (party.kind, party.display);
        self.know(kind, display, display, Field::Display, sent);
        // A look-up lists a party by its usual name, so its legal name
        // becomes the same code.
        if let Some(legal) = party.legal {
            self.know(kind, legal, display, Field::LegalOrContact, sent);
        }
        if let Some(contact) = party.contact {
            self.know(kind, contact, contact, Field::LegalOrContact, sent);
        }
    }

    fn know(&mut self, kind: Kind, name: &str, stands_for: &str, field: Field, sent: &Sent) {
        let letters = Letters::of(name);
        // "-", "24" or a picture is not looked for: it would be found in
        // every list, date and amount.
        if !letters.has_letter() || !sent.may_hold(&letters) {
            return;
        }
        let stands_for = clean(stands_for);
        self.longest = self.longest.max(letters.at.len());
        let saved = Saved {
            field,
            kind,
            stands_for: Some(stands_for),
        };
        let same_letters = self.known.entry(letters.all).or_default();
        match same_letters.entry(clean(name)) {
            Entry::Vacant(free) => {
                free.insert(saved);
            }
            Entry::Occupied(mut known) if field < known.get().field => {
                known.insert(saved);
            }
            Entry::Occupied(mut known) => {
                let known = known.get_mut();
                if known.field == field && known.stands_for != saved.stands_for {
                    known.stands_for = None;
                }
            }
        }
    }

    /// The code of a name from a record. Names that only look the same have
    /// codes of their own.
    pub fn party(&mut self, kind: Kind, name: &str) -> String {
        let name = clean(name);
        self.code(kind, format!("name {name}"), &name)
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
        let names = self.names_in(text, false);
        self.cover(text, names)
    }

    /// An earlier answer. It holds names this server put back, so a name of
    /// one or two letters counts there too.
    pub fn hide_answer(&mut self, text: &str) -> String {
        let names = self.names_in(text, true);
        self.cover(text, names)
    }

    fn cover(&mut self, text: &str, mut names: Vec<Place>) -> String {
        let mut covered = Covered::default();
        for range in emails(text) {
            let value = text[range.clone()].to_owned();
            covered.add(range, Kind::Email, value);
        }
        names.sort_by_key(|place| (!place.exact, place.range.start, Reverse(place.range.end)));
        for place in names {
            let left = covered.left_of(&place.range);
            if left.first() == Some(&place.range) {
                covered.0.insert(place.range.start, place);
            } else {
                // Part of a name is in another place. The rest is no name,
                // but it is not sent either.
                for part in left {
                    let letters = Letters::of(&text[part.clone()]);
                    if letters.has_letter() {
                        let inside = letters.range(0..letters.at.len());
                        let range = part.start + inside.start..part.start + inside.end;
                        let value = clean(&text[range.clone()]);
                        covered.add(range, place.kind, value);
                    }
                }
            }
        }
        for part in covered.left_of(&(0..text.len())) {
            for inside in numbers(&text[part.clone()]) {
                let range = part.start + inside.start..part.start + inside.end;
                let value = text[range.clone()].to_owned();
                covered.add(range, Kind::Number, value);
            }
        }
        let mut hidden = String::with_capacity(text.len());
        let mut from = 0;
        for place in covered.0.into_values() {
            hidden.push_str(&sent_as_typed(&text[from..place.range.start]));
            let value = place.value.as_str();
            hidden.push_str(&match place.kind {
                Kind::Customer | Kind::Supplier => self.party(place.kind, value),
                Kind::Email => {
                    let seen = value.chars().filter(|c| !is_invisible(*c));
                    let key: String = seen.flat_map(char::to_lowercase).collect();
                    self.code(place.kind, format!("email {key}"), value)
                }
                // As it is written: "1001-1010" never comes back as another
                // pair of figures with the same digits.
                Kind::Number => self.code(place.kind, format!("number {value}"), value),
            });
            from = place.range.end;
        }
        hidden.push_str(&sent_as_typed(&text[from..]));
        hidden
    }

    /// Every place that may be a saved name. They may overlap.
    fn names_in(&self, text: &str, answer: bool) -> Vec<Place> {
        let mut places = Vec::new();
        let letters = Letters::of(text);
        letters.stretches(self.longest, |stretch, key| {
            let Some(same_letters) = self
                .known
                .get(key)
                .filter(|_| letters.ends_word(stretch.end))
            else {
                return;
            };
            let fits: Vec<Fit> = same_letters
                .iter()
                .filter_map(|(name, saved)| {
                    let (range, exact) = letters.fit(&stretch, name, answer)?;
                    Some(Fit {
                        range,
                        exact,
                        name,
                        saved,
                    })
                })
                .collect();
            let left_out = if key.starts_with(letters.joined(&stretch)) {
                ""
            } else {
                "ا"
            };
            places.extend(one_place(text, left_out, fits));
        });
        places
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

/// A saved name that a stretch of text may be.
struct Fit<'a> {
    range: Range<usize>,
    exact: bool,
    name: &'a str,
    saved: &'a Saved,
}

/// What a stretch stands for: the name written most like it. When that is the
/// name of several, the text stands for itself, and `lookups` finds them all.
/// `left_out` is the first letter of the name when a prefix took its place.
fn one_place(text: &str, left_out: &str, fits: Vec<Fit>) -> Option<Place> {
    let range = fits
        .iter()
        .map(|fit| fit.range.clone())
        .max_by_key(Range::len)?;
    let exact = fits.iter().any(|fit| fit.exact);
    let field = fits.iter().map(|fit| fit.saved.field).min()?;
    let typed = format!("{left_out}{}", clean(&text[range.clone()]));
    let best = |fit: &Fit| {
        if fit.name == typed {
            0
        } else if written(fit.name) == written(&typed) {
            1
        } else {
            2
        }
    };
    let mut fits: Vec<(i32, Fit)> = fits
        .into_iter()
        .filter(|fit| fit.saved.field == field)
        .map(|fit| (best(&fit), fit))
        .collect();
    let closest = fits.iter().map(|(how, _)| *how).min()?;
    fits.retain(|(how, _)| *how == closest);
    let first = fits[0].1.saved;
    let one = fits
        .iter()
        .all(|(_, fit)| fit.saved.stands_for == first.stands_for);
    Some(Place {
        range,
        exact,
        kind: first.kind,
        value: first.stands_for.clone().filter(|_| one).unwrap_or(typed),
    })
}

/// One letter or digit of a text as it looks, and where it is.
struct Letter {
    c: char,
    /// Where it starts in `Letters::all`.
    in_all: usize,
    /// Its place in the text, with the marks written on it.
    range: Range<usize>,
    /// Something people see stands before it, or nothing at all.
    starts_word: bool,
}

/// A text as it is compared: only its letters and digits, in one form however
/// they are typed. What is between them stays in the text.
struct Letters<'a> {
    text: &'a str,
    all: String,
    at: Vec<Letter>,
}

impl<'a> Letters<'a> {
    fn of(text: &'a str) -> Self {
        let mut all = String::with_capacity(text.len());
        let mut at: Vec<Letter> = Vec::new();
        for (start, typed) in text.char_indices() {
            let range = start..start + typed.len_utf8();
            for c in looks(typed) {
                let unseen = |letter: &Letter| {
                    let between = text.get(letter.range.end..start).unwrap_or_default();
                    between.chars().all(is_invisible)
                };
                let joined = at.last().is_some_and(unseen);
                if c.is_alphanumeric() {
                    at.push(Letter {
                        c,
                        in_all: all.len(),
                        range: range.clone(),
                        starts_word: !joined,
                    });
                    all.push(c);
                } else if joined
                    && is_combining_mark(c)
                    && let Some(last) = at.last_mut()
                {
                    last.range.end = range.end;
                }
            }
        }
        Self { text, all, at }
    }

    fn has_letter(&self) -> bool {
        self.at.iter().any(|letter| letter.c.is_alphabetic())
    }

    /// The place of some letters in the text.
    fn range(&self, stretch: Range<usize>) -> Range<usize> {
        self.at[stretch.start].range.start..self.at[stretch.end - 1].range.end
    }

    /// What stands before a letter that is not the first one.
    fn gap(&self, nth: usize) -> Option<&'a str> {
        let letter = &self.at[nth];
        let gap = self.at[nth - 1].range.end..letter.range.start;
        letter.starts_word.then(|| &self.text[gap])
    }

    fn words(&self) -> usize {
        self.at.iter().filter(|letter| letter.starts_word).count()
    }

    /// Whether the name may be written right behind a prefix.
    fn may_be_joined(&self) -> bool {
        self.at.len() >= MIN_JOINED_NAME || self.words() > 1
    }

    /// The letters of some neighbours, as one text.
    fn joined(&self, stretch: &Range<usize>) -> &str {
        let end = (self.at.get(stretch.end)).map_or(self.all.len(), |letter| letter.in_all);
        &self.all[self.at[stretch.start].in_all..end]
    }

    fn ends_word(&self, end: usize) -> bool {
        self.at.get(end).is_none_or(|next| next.starts_word)
    }

    /// Shows every stretch that starts with a word and ends with one, or is
    /// cut after `longest` letters. An Arabic word starts behind the prefixes
    /// that may be joined to it too.
    fn stretches(&self, longest: usize, mut show: impl FnMut(Range<usize>, &str)) {
        for word in (0..self.at.len()).filter(|nth| self.at[*nth].starts_word) {
            for from in word..=word + 2 {
                let is_behind_prefix =
                    || !self.ends_word(from) && is_prefix(self.joined(&(word..from)));
                if from > word && !is_behind_prefix() {
                    break;
                }
                let last = self.at.len().min(from + longest);
                let ends = |last: usize| {
                    (from + 1..=last).filter(move |end| *end == last || self.ends_word(*end))
                };
                for end in ends(last) {
                    show(from..end, self.joined(&(from..end)));
                }
                // "To the" is written with the "a" of "al" left out.
                if from > word && self.at[from - 1].c == 'ل' && self.at[from].c == 'ل' {
                    for end in ends(last.min(from + longest.saturating_sub(1))) {
                        show(from..end, &format!("ا{}", self.joined(&(from..end))));
                    }
                }
            }
        }
    }

    /// Whether a saved name with the letters of this stretch may be written
    /// with the signs the stretch has, and whether they are the same ones.
    fn signs_fit(&self, stretch: &Range<usize>, saved: &Letters) -> Option<bool> {
        // The "a" that a prefix left out.
        let ahead = saved.at.len() - stretch.len();
        let mut exact = true;
        for nth in 1..stretch.len() {
            let at = stretch.start + nth;
            match (self.gap(at), saved.gap(nth + ahead)) {
                (None, None) => {}
                (None, Some(_)) => exact = false,
                // "W.L.L." of one saved with "WLL".
                (Some(gap), None) if signs(gap) == "." && self.is_between_initials(at) => {
                    exact = false;
                }
                (Some(_), None) => return None,
                (Some(gap), Some(saved)) => {
                    let (gap, saved) = (signs(gap), signs(saved));
                    if !self.goes_on(at, &gap, &saved) {
                        return None;
                    }
                    let same = gap.replace(' ', "") == saved.replace(' ', "");
                    exact &= same || gap.chars().all(|c| c == ' ');
                }
            }
        }
        Some(exact)
    }

    /// Whether single letters stand on both sides of the start of a word.
    fn is_between_initials(&self, nth: usize) -> bool {
        self.at[nth - 1].starts_word && self.ends_word(nth + 1)
    }

    /// Where the saved name is in the text when a stretch with the same
    /// letters is that name, and whether it has the signs of the saved one.
    fn fit(
        &self,
        stretch: &Range<usize>,
        name: &str,
        answer: bool,
    ) -> Option<(Range<usize>, bool)> {
        let saved = Letters::of(name);
        let exact = self.signs_fit(stretch, &saved)?;
        let mut range = self.range(stretch.clone());
        let typed = &self.text[range.clone()];
        let same_case = || cased(typed).eq(cased(name));
        if !self.at[stretch.start].starts_word && !saved.may_be_joined() {
            return None;
        }
        if saved.at.len() < MIN_TYPED_NAME && !(answer && exact && same_case()) {
            return None;
        }
        // "cash" is not the customer "Cash", but "mariam" is Mariam.
        if ORDINARY_WORDS.contains(&saved.all.as_str())
            && typed.chars().any(char::is_lowercase)
            && !same_case()
        {
            return None;
        }
        // "على" is the word "on", though some write the name "علي" so.
        if typed.ends_with('ى') && saved.all == "علي" && !name.contains('ى') {
            return None;
        }
        // With the signs around it: "Mariam." or "Lulu *".
        let core = saved.range(0..saved.at.len());
        let (lead, trail) = (&name[..core.start], &name[core.end..]);
        if self.text[..range.start].ends_with(lead) {
            range.start -= lead.len();
        }
        if self.text[range.end..].starts_with(trail) {
            range.end += trail.len();
        }
        Some((range, exact))
    }

    /// Whether one name may go on over these signs before the letter `nth`.
    /// A list, a line or a sentence ends it, unless the saved name has the
    /// same sign there.
    fn goes_on(&self, nth: usize, gap: &str, saved: &str) -> bool {
        let start = self.at[..nth].iter().rposition(|l| l.starts_word);
        let word = self.joined(&(start.unwrap_or_default()..nth));
        let initial = word.chars().count() <= 2 || SHORT_FORMS.contains(&word);
        gap.char_indices().all(|(at, sign)| {
            saved.contains(sign)
                || match sign {
                    // "A. B. Trading", "Dr. Ali", "Mrs. Sara" and "gulf.parts".
                    '.' => initial || at + 1 == gap.len(),
                    _ => !LIST_SIGNS.contains(sign),
                }
        })
    }
}

/// Titles and short forms that people write with a full stop.
const SHORT_FORMS: &[&str] = &[
    "abd", "bros", "capt", "cont", "contr", "corp", "eng", "engr", "est", "gen", "inc", "intl",
    "ltd", "messrs", "mohd", "mrs", "muhd", "prof", "pvt", "sons", "trad", "trdg",
];

const LIST_SIGNS: &str = "\n,،、;؛:/\\|!?؟。۔·•‣◦∙▪▫■□●○⁃・";

/// A character as it looks: whatever its case, accents, width, script of
/// digits or Arabic letter form.
fn looks(c: char) -> impl Iterator<Item = char> {
    bare(c).flat_map(char::to_lowercase)
}

/// The same, but a capital stays one.
fn bare(c: char) -> impl Iterator<Item = char> {
    let c = match c {
        '\u{2b9}'..='\u{2bf}'
        | '\u{2c8}'
        | '\u{2ca}'
        | '\u{2cb}'
        | '\u{b4}'
        | '`'
        | '\u{2018}'
        | '\u{2019}'
        | '\u{201b}'
        | '\u{2032}'
        | '\u{5f3}' => '\'',
        '\u{2010}'..='\u{2015}' | '\u{2212}' => '-',
        '٫' => '.',
        '٬' => ',',
        '\r' | '\u{b}' | '\u{c}' | '\u{85}' | '\u{2028}' | '\u{2029}' => '\n',
        _ => c,
    };
    c.nfkd().map(|c| match c {
        'ٱ' => 'ا',
        'ى' | 'ی' => 'ي',
        'ک' => 'ك',
        'ة' => 'ه',
        // Any mark: it is on a letter, and no letter itself.
        c if is_mark(c) => '\u{301}',
        c => digit(c).unwrap_or(c),
    })
}

/// The letters of a name with their case.
fn cased(text: &str) -> impl Iterator<Item = char> + '_ {
    text.chars().flat_map(bare).filter(|c| c.is_alphanumeric())
}

/// What people see between two letters, with one kind of space.
fn signs(gap: &str) -> String {
    let seen = gap.chars().filter(|c| !is_invisible(*c)).flat_map(bare);
    seen.filter(|c| !is_combining_mark(*c))
        .map(|c| {
            if c != '\n' && c.is_whitespace() {
                ' '
            } else {
                c
            }
        })
        .collect()
}

/// Arabic vowel marks, which count as letters elsewhere, the line that
/// stretches an Arabic word, and the marks that choose a picture.
const fn is_mark(c: char) -> bool {
    matches!(c, '\u{64b}'..='\u{65f}' | '\u{670}' | '\u{640}' | '\u{fe00}'..='\u{fe0f}')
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

/// A digit of another script as 0 to 9.
fn digit(c: char) -> Option<char> {
    // Arabic, Persian, the scripts of India, Thai, Lao, Burmese and Khmer.
    const ZEROS: [u32; 16] = [
        0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50,
        0xed0, 0x1040, 0x17e0,
    ];
    let c = c as u32;
    let zero = ZEROS
        .into_iter()
        .find(|zero| (*zero..*zero + 10).contains(&c))?;
    char::from_digit(c - zero, 10)
}

/// Arabic joins "and" or "so" to the word after them, then "to" or "by". Not
/// "like": "كريم علي" is a person of his own, not "like" the customer "ريم علي".
fn is_prefix(letters: &str) -> bool {
    matches!(letters, "و" | "ف" | "ل" | "ب" | "ول" | "وب" | "فل" | "فب")
}

/// A letter, or a mark on one.
fn is_word(c: char) -> bool {
    looks(c).any(|c| c.is_alphanumeric() || is_combining_mark(c))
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
    after_name: bool,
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
                    self.put_back(&mut out, &bare, coder);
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
            Reading::Unfinished { bare: Some(bare) } => self.put_back(&mut out, &bare, coder),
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
        if self.after_name && text.starts_with(is_word) && !last_word(&self.before).is_empty() {
            out.text.push(' ');
        }
        out.text.push_str(text);
        self.after_name = false;
        self.remember(text);
    }

    /// Puts a value where its code was. A name gets a space where a letter
    /// would touch it, so that the next question finds it again; only an
    /// Arabic prefix stays joined, where `Letters::fit` looks behind one.
    /// An email address or a number is found anyway and stays as it was typed.
    fn put_back(&mut self, out: &mut Restored, bare: &str, coder: &Coder) {
        let value = coder.values.get(bare).map_or(bare, String::as_str);
        let is_name = bare.starts_with(['C', 'S']);
        let run = last_word(&self.before);
        let touches =
            !run.is_empty() && (value.chars().find(|c| !is_invisible(*c))).is_some_and(is_word);
        let after_prefix =
            || is_prefix(&Letters::of(&run).all) && Letters::of(value).may_be_joined();
        if touches && (self.after_name || (is_name && !after_prefix())) {
            out.text.push(' ');
        }
        let start = out.text.len();
        out.text.push_str(value);
        out.values.push(start..out.text.len());
        self.remember(value);
        self.after_name = is_name;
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
pub fn clean(name: &str) -> String {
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

/// Text that stays. A control character goes, so it cannot break a code up.
fn sent_as_typed(text: &str) -> String {
    let lines = text
        .replace("\r\n", "\n")
        .replace(['\r', '\u{b}', '\u{c}', '\u{85}'], "\n");
    unbracket(&lines.chars().filter(|c| may_stay(*c)).collect::<String>())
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
    let mut plain = String::with_capacity(name.len());
    for letter in Letters::of(name).at {
        if letter.starts_word && !plain.is_empty() {
            plain.push(' ');
        }
        plain.push(letter.c);
    }
    plain
}

/// Whether a whole name may be the saved one, by its letters and by what is
/// between them: the same rule a text is searched with.
pub fn may_be(name: &str, saved: &str) -> bool {
    let (name, saved) = (Letters::of(name), Letters::of(saved));
    name.all == saved.all && name.signs_fit(&(0..name.at.len()), &saved).is_some()
}

/// A name as it is told from another one: folded too, but with its signs, so
/// "A+ Garage" is not "A Garage".
pub fn written(name: &str) -> String {
    let fold = |word: &str| -> String {
        let seen = word.chars().filter(|c| !is_invisible(*c)).flat_map(looks);
        seen.filter(|c| !is_combining_mark(*c)).collect()
    };
    let words: Vec<String> = clean(name).split_whitespace().map(fold).collect();
    words.join(" ").trim().to_owned()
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

/// The whole word around every @, also when a space is typed beside it.
fn emails(text: &str) -> Vec<Range<usize>> {
    const ENDS: &str = ",;:<>()[]{}\"|،؛“”«»";
    let is_at = |c: char| matches!(c, '@' | '\u{ff20}' | '\u{fe6b}');
    let is_space = |c: char| c == ' ' || c == '\t' || c == '\u{a0}' || is_invisible(c);
    let in_word = |c: char| !c.is_whitespace() && !ENDS.contains(c);
    let mut found: Vec<Range<usize>> = Vec::new();
    // Up to here nothing is an address, so a text of only @ stays quick.
    let mut none_until = 0;
    for (at, sign) in text.match_indices(is_at) {
        let from = found.last().map_or(0, |last| last.end);
        // Not before an unseen sign, which can stand before a space.
        let rest = &text[at + sign.len()..];
        let is_inside = rest.starts_with(|c| in_word(c) && !is_invisible(c));
        if at < from || (at < none_until && is_inside) {
            continue;
        }
        let before = &text[from..at];
        let near = before.trim_end_matches(in_word);
        let (mut start, mut apart) = (from + near.len(), false);
        if !text[start..at].contains(char::is_alphanumeric) {
            let over = near.trim_end_matches(is_space);
            apart = over.len() < near.len();
            start = from + over.trim_end_matches(in_word).len();
        }
        let after = text[at..].trim_start_matches(is_at);
        let close = after.trim_start_matches(is_space);
        apart |= close.len() < after.trim_start_matches(is_invisible).len();
        let domain = &close[..close.find(|c| !in_word(c)).unwrap_or(close.len())];
        let end = text.len() - close.len() + domain.len();
        // "5 @ 10.50/kg" is a price, and "Sara @ the shop" is no address.
        let ending = domain.trim_end_matches(|c| !is_word(c)).rsplit_once('.');
        let is_address = if apart {
            ending.is_some_and(|(_, last)| last.starts_with(char::is_alphabetic))
        } else {
            let is_server = domain.matches('.').count() >= 3;
            (domain.contains(char::is_alphabetic) && !is_price(domain))
                || (is_server && text[start..at].contains(char::is_alphabetic))
        };
        if is_address {
            let is_sign = |c: char| !is_at(c) && !is_word(c);
            let word = &text[start..end];
            start += word.len() - word.trim_start_matches(is_sign).len();
            found.push(start..start + text[start..end].trim_end_matches(is_sign).len());
        } else if !apart && !domain.contains(char::is_alphabetic) && domain.matches('.').count() < 3
        {
            none_until = end;
        }
    }
    found
}

/// Digits that stand together, and what is between them and the ones before.
struct Digits {
    range: Range<usize>,
    len: usize,
    value: u32,
    /// The one sign before them, a space when there is none, or `SIGNS`.
    sign: char,
    spaced: bool,
}

/// Several signs, as in "5512 -- 3456".
const SIGNS: char = '\u{fffd}';

/// "5@10.50QAR" and "10kg@12.50/kg", but not "sara@163.com".
fn is_price(domain: &str) -> bool {
    let ending = domain.rsplit_once('.').map(|(_, last)| last);
    domain.starts_with(char::is_numeric)
        && !ending.is_some_and(|last| last.starts_with(char::is_alphabetic))
}

/// Numbers of eight digits or more, however they are spaced: the figures of
/// one line, sentence or list entry with no letter between are read together,
/// and what is clearly a date, a time or an amount is left out of them.
fn numbers(text: &str) -> Vec<Range<usize>> {
    let letters = Letters::of(text);
    let mut found = Vec::new();
    let mut run: Vec<Digits> = Vec::new();
    let mut close = |run: &mut Vec<Digits>| {
        hidden_parts(text, run, &mut found);
        run.clear();
    };
    for (nth, letter) in letters.at.iter().enumerate() {
        let Some(value) = letter.c.to_digit(10) else {
            close(&mut run);
            continue;
        };
        if !letter.starts_word
            && let Some(last) = run.last_mut()
        {
            last.range.end = letter.range.end;
            last.len += 1;
            last.value = last.value.saturating_mul(10).saturating_add(value);
            continue;
        }
        let before = nth.checked_sub(1).map_or(0, |at| letters.at[at].range.end);
        let raw = text.get(before..letter.range.start).unwrap_or_default();
        let gap = signs(raw);
        let spaced = gap.contains(' ');
        // "+974" right after a space starts a number of its own.
        let plus = gap.ends_with('+').then(|| raw.rfind(['+', '\u{ff0b}']));
        if ends_entry(raw, &gap) || (plus.is_some() && spaced) {
            close(&mut run);
        }
        let seen = gap.trim();
        run.push(Digits {
            range: letter.range.clone(),
            len: 1,
            value,
            sign: match (seen.chars().next(), seen.chars().nth(1)) {
                (None, _) => ' ',
                (Some(sign), None) => sign,
                _ => SIGNS,
            },
            spaced,
        });
        if let [first] = run.as_mut_slice() {
            first.sign = ' ';
            if let Some(plus) = plus.flatten() {
                first.range.start = before + plus;
                first.sign = '+';
            }
        }
    }
    close(&mut run);
    found
}

/// A new line, the end of a sentence ("in 2026. 1500 items") or of an entry
/// in a list or a table.
fn ends_entry(raw: &str, gap: &str) -> bool {
    raw.contains('\t')
        || gap.contains(['\n', '|', ';', '\u{61b}', '%', '\u{66a}'])
        || [". ", "! ", "? ", "؟ "]
            .iter()
            .any(|end| gap.starts_with(end))
        || (gap.contains(' ') && gap.contains([',', '\u{60c}', ':', '=']))
}

fn digits_in(run: &[Digits]) -> usize {
    run.iter().map(|digits| digits.len).sum()
}

/// What has to go of digits that stand together.
fn hidden_parts(text: &str, run: &[Digits], found: &mut Vec<Range<usize>>) {
    let mut hide = |part: &[Digits], abroad: bool| {
        let (Some(first), Some(last)) = (part.first(), part.last()) else {
            return;
        };
        let place = first.range.start..last.range.end;
        let digits = digits_in(part);
        let is_readable =
            || is_clear(part) || is_money(part, &text[..place.start], &text[place.end..]);
        if digits >= MIN_NUMBER && (abroad || !is_readable()) {
            found.push(place);
        }
    };
    let plain = plain_figures(run);
    // "+974", but not a rise of "+125,000.00".
    let abroad = run.first().is_some_and(|first| first.sign == '+') && !has_commas(run);
    let ahead = plain
        .first()
        .map_or(0, |figure| digits_in(&run[..figure.start]));
    // "+974 30-12-2025" is a phone number, and "+974 5512 3456 17/12/2026" is
    // one with a date.
    if plain.is_empty() || is_clear(run) || (abroad && ahead > 0 && ahead < WITH_COUNTRY) {
        return hide(run, abroad);
    }
    let mut from = 0;
    for figure in plain {
        hide(&run[from..figure.start], abroad && from == 0);
        from = figure.end;
    }
    hide(&run[from..], false);
}

/// The dates, times and amounts that nobody takes for a phone number, also
/// when other figures stand beside them.
fn plain_figures(run: &[Digits]) -> Vec<Range<usize>> {
    // "8:00-12:00", but not "2026-12-01-55".
    let is_between = |next: &Digits| next.spaced || "-/+=*~\u{d7}".contains(next.sign);
    let is_comma = |next: &Digits| matches!(next.sign, ',' | '\u{60c}');
    // From the end, as each one may lean on the next.
    let mut longest = vec![0; run.len()];
    for at in (0..run.len()).rev() {
        let ends_well = |end: usize| match run.get(end) {
            None => true,
            Some(next) => next.spaced || (is_between(next) && longest[end] > 0),
        };
        // A row pasted from a sheet: "2026-12-17,950.50,12".
        let ends_cell = |part: &[Digits], end: usize| {
            let last = &part[part.len() - 1];
            run.get(end).is_some_and(is_comma)
                && (is_date(part) || is_time(part) || (last.sign == '.' && last.len == 2))
        };
        let last = run.len().min(at + 8);
        let fits = (at + 2..=last).rev().find(|end| {
            let part = &run[at..*end];
            (is_moment(part) || is_time(part) || is_amount(part))
                && (ends_well(*end) || ends_cell(part, *end))
        });
        longest[at] = fits.map_or(0, |end| end - at);
    }
    let mut found: Vec<Range<usize>> = Vec::new();
    let mut at = 0;
    while at < run.len() {
        let taken = found.last().map_or(0, |last| last.end);
        let follows = taken == at;
        let part = at..at + longest[at];
        let joins = is_between(&run[at]) || is_comma(&run[at]);
        // "55 12/10/25" is no date behind a 55.
        let starts_well = (run[at].spaced || (follows && joins) || at == 0)
            && (follows || !is_short_date(&run[part.clone()]));
        if part.is_empty() || !starts_well || splits_number(run, &part, &longest, taken) {
            at += 1;
        } else {
            at = part.end;
            found.push(part);
        }
    }
    found
}

/// Whether a date or an amount takes the end of a number, or its start:
/// "55 123 456,120.50", "1,050 123 4567", "65 86 02 25/12/2026" and
/// "2026 06 11 74 59 08". What stands before `taken` belongs to the figure
/// found last.
fn splits_number(run: &[Digits], part: &Range<usize>, longest: &[usize], taken: usize) -> bool {
    let loose = |nths: &mut dyn Iterator<Item = usize>| {
        nths.take_while(|nth| longest[*nth] == 0)
            .fold((0, 0), |(groups, len), nth| {
                (groups + 1, len + run[nth].len)
            })
    };
    let before = loose(
        &mut (taken..part.start)
            .rev()
            .take_while(|nth| run[nth + 1].sign == ' '),
    );
    let after = loose(&mut (part.end..run.len()).take_while(|nth| run[*nth].sign == ' '));
    let figure = &run[part.clone()];
    if has_commas(figure) {
        let joins = |loose: usize, group: &Digits| {
            (1..MIN_NUMBER).contains(&loose) && loose + group.len >= MIN_NUMBER
        };
        return joins(before.1, &figure[0]) || joins(after.1, &figure[figure.len() - 1]);
    }
    if figure.len() >= 3 && figure[1].sign == ' ' && figure[2].sign == ' ' {
        return before.0 > 1 || after.0 > 1;
    }
    // "Dec 17 2026 14:30".
    let is_day_and_year = before.0 == 2
        && is_small(&run[part.start - 2], 31)
        && is_year(&run[part.start - 1..part.start]);
    // Several groups, as "123456 17/12/2026" is an invoice and its date.
    figure[0].sign == ' '
        && !is_day_and_year
        && before.0 > 1
        && before.1 < MIN_NUMBER
        && before.1 + figure[0].len == MIN_NUMBER
}

/// One date, time or amount with its commas, or a range of two dates or
/// times, when nothing else stands beside it.
fn is_clear(run: &[Digits]) -> bool {
    // The longest is two dates with their times.
    if run.len() > 12 {
        return false;
    }
    let one = |run: &[Digits]| is_date(run) || is_month(run) || is_time(run) || has_commas(run);
    if one(run) || is_moment(run) {
        return true;
    }
    (1..run.len()).any(|at| {
        let (from, to) = run.split_at(at);
        let both = |is: fn(&[Digits]) -> bool| is(from) && is(to);
        let years = both(is_year) && from[0].value < to[0].value;
        both(is_moment)
            || both(is_month)
            || (both(is_time) && "-+ ,".contains(to[0].sign))
            || (years && "-/ ,".contains(to[0].sign))
            // 17/12 - 20/12, 1/12-17/12/2026 and 1-17/12/2026.
            || (to[0].sign == '-' && is_day(from) && is_date(to))
            || (to[0].sign == '-' && both(is_day) && from.len() == 2 && from[1].sign == '/')
    })
}

fn is_year(run: &[Digits]) -> bool {
    matches!(run, [year] if year.len == 4 && (1900..2100).contains(&year.value))
}

const fn is_small(digits: &Digits, most: u32) -> bool {
    digits.len <= 2 && digits.value >= 1 && digits.value <= most
}

fn is_day_month(a: &Digits, b: &Digits) -> bool {
    (is_small(a, 31) && is_small(b, 12)) || (is_small(a, 12) && is_small(b, 31))
}

/// A day of a month, or only a day: the start of a range.
fn is_day(run: &[Digits]) -> bool {
    match run {
        [day] => is_small(day, 31),
        [a, b] => matches!(b.sign, '/' | '.') && !b.spaced && is_day_month(a, b),
        _ => false,
    }
}

fn is_month(run: &[Digits]) -> bool {
    matches!(run, [a, b] if matches!(b.sign, '-' | '/' | '.') && !b.spaced
        && ((is_year(std::slice::from_ref(a)) && is_small(b, 12))
            || (is_small(a, 12) && is_year(std::slice::from_ref(b)))))
}

/// A date with its whole year.
fn is_date(run: &[Digits]) -> bool {
    let [a, b, c] = run else { return false };
    let sign = b.sign;
    // Hijri years too, where only a date is written with such signs.
    let year = |digits: &Digits| {
        is_year(std::slice::from_ref(digits))
            || (sign != ' ' && digits.len == 4 && (1300..1500).contains(&digits.value))
    };
    sign == c.sign
        && matches!(sign, '-' | '/' | '.' | ' ')
        && ((year(a) && is_small(b, 12) && is_small(c, 31)) || (is_day_month(a, b) && year(c)))
}

fn is_time(run: &[Digits]) -> bool {
    let [hour, rest @ ..] = run else {
        return false;
    };
    // 14:30:00.123
    let rest = match rest {
        [_, _, part] if part.sign == '.' && !part.spaced && part.len % 3 == 0 => &rest[..2],
        _ => rest,
    };
    let rest_fits = (rest.iter())
        .all(|part| part.sign == ':' && !part.spaced && part.len == 2 && part.value < 60);
    matches!(rest.len(), 1 | 2) && rest_fits && hour.len <= 2 && hour.value <= 24
}

/// 17/12/26, with or without a time.
fn is_short_date(run: &[Digits]) -> bool {
    is_moment(run) && run.iter().all(|part| part.len <= 2)
}

/// A date, with a short year too, and the time beside it if there is one.
fn is_moment(run: &[Digits]) -> bool {
    let is_any_date = |run: &[Digits]| {
        let is_short = |a, b: &Digits, c: &Digits| {
            is_day_month(a, b) && c.len == 2 && b.sign == '/' && c.sign == '/'
        };
        is_date(run) || matches!(run, [a, b, c] if is_short(a, b, c))
    };
    is_any_date(run)
        || (1..run.len()).any(|at| {
            let (a, b) = run.split_at(at);
            b[0].sign == ' ' && ((is_any_date(a) && is_time(b)) || (is_time(a) && is_any_date(b)))
        })
}

/// An amount with its commas or with two decimals.
fn is_amount(run: &[Digits]) -> bool {
    let is_whole = |part: &Digits| part.len < MIN_NUMBER;
    let cents = |part: &Digits, sign| part.sign == sign && !part.spaced && part.len == 2;
    has_commas(run)
        || match run {
            [whole, decimals] => is_whole(whole) && cents(decimals, '.'),
            // 123.456,78
            [first, thousands @ .., decimals] => {
                first.len <= 3
                    && cents(decimals, ',')
                    && (thousands.iter())
                        .all(|part| part.sign == '.' && !part.spaced && part.len == 3)
            }
            _ => false,
        }
}

/// 1,250.50, and 12,34,567.89 as India writes it.
fn has_commas(run: &[Digits]) -> bool {
    let [first, rest @ ..] = run else {
        return false;
    };
    let commas = rest.iter().take_while(|part| part.sign == ',').count();
    let (thousands, decimals) = rest.split_at(commas);
    commas > 0
        && first.len <= 3
        && first.value > 0
        && thousands.iter().all(|part| !part.spaced)
        && (thousands.iter().all(|part| part.len == 3)
            || (first.len <= 2
                && thousands[commas - 1].len == 3
                && thousands[..commas - 1].iter().all(|part| part.len == 2)))
        && match decimals {
            [] => true,
            [part] => part.sign == '.' && !part.spaced && part.len <= 3,
            _ => false,
        }
}

/// 1234567.50 with a currency right beside it, or a range of two with three
/// decimals.
fn is_money(run: &[Digits], before: &str, after: &str) -> bool {
    let [_, decimals, ..] = run else { return false };
    let is_one = |part: &[Digits]| {
        matches!(part, [whole, end] if whole.len < MIN_NUMBER
            && end.sign == '.' && !end.spaced && end.len == decimals.len)
    };
    let shape = match run.len() {
        2 => is_one(run),
        4 => "-/+".contains(run[2].sign) && is_one(&run[..2]) && is_one(&run[2..]),
        _ => false,
    };
    let is_letter = |c: char| c.is_alphabetic();
    let (before, after) = (before.trim_end(), after.trim_start());
    let word_before = &before[before.trim_end_matches(is_letter).len()..];
    let word_after = &after[..after.len() - after.trim_start_matches(is_letter).len()];
    let symbol = before.ends_with(is_money_sign) || after.starts_with(is_money_sign);
    let short = |signs: [&str; 3]| {
        decimals.len == 3
            && (signs.iter()).any(|sign| before.ends_with(sign) || after.starts_with(sign))
    };
    let is_currency = |word: &str| {
        (decimals.len == 2 && matches!(word, "ريال" | "درهم" | "دينار"))
            || (decimals.len == 3 && matches!(word, "KD" | "BD" | "دينار"))
            || (countries().iter())
                .any(|c| c.currency == word && c.minor_units as usize == decimals.len)
    };
    shape
        && ((symbol && decimals.len == 2)
            || short(["د.ك", "د.ب", "ر.ع"])
            || is_currency(word_before)
            || is_currency(word_after))
}

const fn is_money_sign(c: char) -> bool {
    matches!(
        c,
        '$' | '\u{a3}' | '\u{a5}' | '\u{20a0}'..='\u{20bf}' | '\u{fdfc}'
    )
}

#[cfg(test)]
mod tests {
    use super::Kind::{Customer, Supplier};
    use super::*;

    fn learned(parties: &[Names<'_>], texts: &[&str]) -> Coder {
        let mut coder = Coder::default();
        let sent = Sent::new(texts);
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

    fn customers<'a>(names: &[&'a str]) -> Vec<Names<'a>> {
        names.iter().map(|name| party(Customer, name)).collect()
    }

    fn hidden(parties: &[(Kind, &str)], typed: &str) -> (Coder, String) {
        let parties: Vec<Names> = parties
            .iter()
            .map(|(kind, name)| party(*kind, name))
            .collect();
        let mut coder = learned(&parties, &[typed]);
        let hidden = coder.hide(typed);
        (coder, hidden)
    }

    /// Saved customers, a text and what is sent of it, for both kinds of text.
    type Row<'a> = (&'a [&'a str], &'a str, &'a str);

    fn check(rows: &[Row]) {
        for (names, text, sent) in rows {
            let mut coder = learned(&customers(names), &[text]);
            assert_eq!(coder.hide(text), *sent, "typed: {text:?}");
            let mut coder = learned(&customers(names), &[text]);
            assert_eq!(coder.hide_answer(text), *sent, "answer: {text:?}");
        }
    }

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

    const LONG: &str =
        "النور الجديد للتجارة والمقاولات والخدمات العامة والصيانة والتشغيل ذات المسؤولية المحدودة";

    #[test]
    fn two_names_beside_each_other_never_become_a_third() {
        let trio: &[&str] = &["Ahmed", "Ali", "Ahmed Ali"];
        check(&[
            (
                trio,
                "What do Ahmed, Ali owe?",
                "What do [[C1]], [[C2]] owe?",
            ),
            (trio, "what do ahmed, ali owe", "what do [[C1]], [[C2]] owe"),
            (trio, "Ahmed & Ali, Ahmed Ali", "[[C1]] & [[C2]], [[C3]]"),
            (trio, "Ahmed - Ali", "[[C1]] - [[C2]]"),
            (trio, "Ask Ahmed. Ali owes", "Ask [[C1]]. [[C2]] owes"),
            (trio, "Ahmed: ... / Ali", "[[C1]]: ... / [[C2]]"),
            (trio, "| Ahmed | Ali |", "| [[C1]] | [[C2]] |"),
            (
                trio,
                "They owe:\n- Ahmed\n- Ali",
                "They owe:\n- [[C1]]\n- [[C2]]",
            ),
            (
                &["Ahmed", "Ali Hassan", "Ahmed Ali"],
                "Ahmed, Ali Hassan and others owe",
                "[[C1]], [[C2]] and others owe",
            ),
            (
                &["Mariam", "Noor Trading", "Mariam Noor"],
                "- Mariam\n- Noor Trading",
                "- [[C1]]\n- [[C2]]",
            ),
            (
                &["أحمد", "علي حسن", "أحمد علي"],
                "أحمد، علي حسن",
                "[[C1]]، [[C2]]",
            ),
            // Without the two names the list is still no name.
            (&["Ahmed Ali"], "Ahmed, Ali", "Ahmed, Ali"),
            (&["Ahmed Ali"], "Ahmed\nAli", "Ahmed\nAli"),
            (
                &[LONG, "Sara"],
                &format!("لل{}، Sara", &LONG["ال".len()..]),
                "ل[[C1]]، [[C2]]",
            ),
            // A sign of a list that the saved name has itself.
            (&["Car/Van, Rental"], "Car/Van, Rental", "[[C1]]"),
            (&["Car/Van, Rental"], "car / van rental", "[[C1]]"),
            (&["Name\nOn two lines"], "Name\nOn two lines", "[[C1]]"),
            // The whole name, not the short one in it that is written exactly.
            (&["العلي", "أحمد العلي"], "احمد العلي", "[[C1]]"),
            (&["Noor", "Al-Noor Trading"], "Al Noor Trading", "[[C1]]"),
        ]);
    }

    #[test]
    fn of_two_names_that_overlap_nothing_is_sent() {
        let names = [(Customer, "Al Noor"), (Customer, "Noor Trading Company")];
        let (coder, sent) = hidden(&names, "Call Al Noor Trading Company");
        assert_eq!(sent, "Call [[C1]] [[C2]]");
        assert_eq!(coder.restore("[[C1]]"), "Al Noor");
        assert_eq!(coder.restore("[[C2]]"), "Trading Company");
        let (_, sent) = hidden(&names, "Call Al Noor-Trading - Company");
        assert_eq!(sent, "Call [[C1]]-[[C2]]");
    }

    #[test]
    fn a_name_without_a_letter_is_only_a_code_in_its_row() {
        let answer = "- Sara: 1,250.50, due 2026-12-17\n- Omar: 24.00 (24 sales) \u{1f338}";
        let names = ["-", ".", "24", "***", "\u{1f338}", "17", "1,250.50"];
        check(&[(&names, answer, answer)]);
        let mut coder = learned(&customers(&names), &[answer]);
        assert_eq!(coder.party(Customer, "***"), "[[C1]]");
        assert_eq!(coder.party(Customer, "24"), "[[C2]]");
        assert_eq!(coder.restore("[[C1]][[C2]]"), "***24");
    }

    #[test]
    fn a_name_and_a_number_side_by_side_are_both_hidden() {
        let noor: &[&str] = &["Al Noor Trading 2"];
        check(&[
            (noor, "Al Noor Trading 2 55123456", "[[C1]] [[N1]]"),
            (
                noor,
                "call Al Noor Trading 2 - 5512 3456",
                "call [[C1]] - [[N1]]",
            ),
            (noor, "Al Noor Trading 2 (5512 3456)", "[[C1]] ([[N1]])"),
            (
                noor,
                "55123456 al noor trading 2, +974 5512 3456",
                "[[N1]] [[C1]], [[N2]]",
            ),
            (
                &["7 Days Supermarket"],
                "55123456 7 Days Supermarket",
                "[[N1]] [[C1]]",
            ),
            (
                &["Shop 24"],
                "Shop 24 5512 3456 called",
                "[[C1]] [[N1]] called",
            ),
            (&["Branch 17"], "Branch 17 17/12/2026", "[[C1]] 17/12/2026"),
        ]);
    }

    #[test]
    fn a_name_is_found_however_it_looks() {
        for apostrophe in "'\u{2019}\u{2018}`\u{b4}\u{2bc}\u{2bb}\u{2b9}\u{ff07}\u{2032}".chars() {
            let (name, bill) = (
                format!("Pat O{apostrophe}Neil"),
                format!("Sara{apostrophe}s"),
            );
            let sent = format!("[[C1]]{apostrophe}s");
            check(&[
                (&["Pat O'Neil", "Sara"], &name, "[[C1]]"),
                (&[&name], "pat o'neil", "[[C1]]"),
                (&["Pat O'Neil", "Sara"], &bill, &sent),
            ]);
        }
        check(&[
            // Characters nobody sees.
            (&["Ahmed Ali"], "Ahmed\u{200b}Ali owes", "[[C1]] owes"),
            (
                &["Ahmed Ali"],
                "Ah\u{200c}med\u{200f} \u{202b}Ali",
                "[[C1]]",
            ),
            (&["\u{200f}دكان\u{200e} الخير"], "دكان الخير", "[[C1]]"),
            // Digits of another script, wide letters, capitals.
            (&["Shop 24"], "shop ٢٤ owes", "[[C1]] owes"),
            (&["محل ٢٤"], "كم على محل 24", "كم على [[C1]]"),
            (&["Ahmed Ali"], "Ａｈｍｅｄ Ａｌｉ", "[[C1]]"),
            (&["May"], "MAY owes, may I", "[[C1]] owes, may I"),
            // Accents as part of the letter or after it.
            (
                &["Jos\u{e9} P\u{e9}rez"],
                "jose perez, Jose\u{301} Pe\u{301}rez",
                "[[C1]], [[C1]]",
            ),
            (&["Zoe\u{308} Ange"], "Zo\u{eb} Ange", "[[C1]]"),
            // Arabic letters that are written in several ways.
            (&["مؤمن علی"], "مومن على", "[[C1]]"),
            (&["محمد علي"], "مُحَمَّد عَلِيّ ومحمـــد علي", "[[C1]] و[[C1]]"),
            (&["أحمد العلي"], "كم على احمد العلى؟", "كم على [[C1]]؟"),
            (&["أحمد العلي"], "ﻷحمد العلي كم", "[[C1]] كم"),
            (&["الأحمد"], "ﺍﻷﺣﻤﺪ", "[[C1]]"),
            (&["عبد الله"], "عبد ﷲ", "[[C1]]"),
            // Signs and spaces between and around the words.
            (
                &["Smith Bros. & Sons"],
                "Smith Bros. & Sons owes",
                "[[C1]] owes",
            ),
            (
                &["Smith Bros. & Sons"],
                "smith bros -- &&& -- sons",
                "[[C1]]",
            ),
            (
                &["Smith & Sons"],
                "smith&sons, Smith  Sons",
                "[[C1]], [[C1]]",
            ),
            (
                &["Al-Thani Trading"],
                "al thani trading, Al\u{2013}Thani\u{a0}Trading",
                "[[C1]], [[C1]]",
            ),
            (&["Al-Thani Trading"], "AlThani Trading", "[[C1]]"),
            (
                &["A.B.C. Trading"],
                "A.B.C. Trading, a b c trading, ABC Trading",
                "[[C1]], [[C1]], [[C1]]",
            ),
            (&["J Smith"], "J. Smith", "[[C1]]"),
            (
                &["Ahmed Ali"],
                "ahmed_ali, **Ahmed** *Ali*, Ahmed\tAli",
                "[[C1]], **[[C1]]*, [[C1]]",
            ),
            (
                &["Mariam."],
                "Mariam. owes, mariam owes",
                "[[C1]] owes, [[C1]] owes",
            ),
            (
                &["Lulu \u{1f338}"],
                "Lulu \u{1f338} or lulu",
                "[[C1]] or [[C1]]",
            ),
            // Only whole words.
            (
                &["Ali", "An as"],
                "Alicia, Khalid, Anas Ali",
                "Alicia, Khalid, [[C1]] [[C2]]",
            ),
            (&["Anas"], "as quick an as", "as quick an as"),
        ]);
    }

    #[test]
    fn a_name_of_one_word_is_found_unless_it_is_an_ordinary_word() {
        let names = ["Cash", "ليلى", "Mariam"];
        check(&[
            (
                &names,
                "cash sales to Cash, Cashier and ليلى",
                "cash sales to [[C1]], Cashier and [[C2]]",
            ),
            (
                &names,
                "does mariam owe? MARIAM? Mariama?",
                "does [[C1]] owe? [[C1]]? Mariama?",
            ),
        ]);
    }

    #[test]
    fn a_joined_arabic_prefix_is_told_from_a_letter_of_the_name() {
        let ahmed: &[&str] = &["أحمد العلي"];
        check(&[
            (ahmed, "ولأحمد العلي وبأحمد العلي", "ول[[C1]] وب[[C1]]"),
            (ahmed, "وَلِأحمد العلي", "وَلِ[[C1]]"),
            (&["مريم"], "لمريم وبمريم فمريم", "ل[[C1]] وب[[C1]] ف[[C1]]"),
            (&["سام حسن"], "لسام حسن", "ل[[C1]]"),
            (
                &["النور للتجارة"],
                "للنور للتجارة وللنور للتجارة",
                "ل[[C1]] ول[[C1]]",
            ),
            (&["النور"], "لِلنُّور", "لِ[[C1]]"),
            // The letter belongs to another name or word.
            (&["ريم"], "كم على كريم؟", "كم على كريم؟"),
            (&["ريم", "كريم"], "كريم أو ريم", "[[C1]] أو [[C2]]"),
            (&["سام", "مال", "لال"], "وسام كمال بلال", "وسام كمال بلال"),
            (&["مالك", "كمالك الدين"], "كمالك الدين", "[[C1]]"),
        ]);
    }

    #[test]
    fn numbers_of_eight_digits_are_hidden_however_they_are_written() {
        for number in [
            "55123456",
            "5512 3456",
            "5512-3456",
            "5512.3456",
            "5512/3456",
            "5512    3456",
            "5512 -- 3456",
            "5512_3456",
            "5512:3456",
            "5512\u{b7}3456",
            "5512\u{2022}3456",
            "5512*3456",
            "5512 . 3456",
            "5512\u{2212}3456",
            "55.12.34.56",
            "55 12 34 56",
            "+974 5512 3456",
            "+974 (55) 12-34-56",
            "+974 (0) 5512 3456",
            "+974.5512.3456",
            "00974-55123456",
            "+\u{200e}974 5512 3456",
            "55\u{200e}12 34\u{200e}56",
            "+974\u{200f} 5512 3456",
            "٥٥١٢٣٤٥٦",
            "۵۵۱۲ ۳۴۵۶",
            "+٩٧٤ (٥٥) ١٢.٣٤.٥٦",
            "５５１２３４５６",
            "5\u{fe0f}\u{20e3}5\u{fe0f}\u{20e3}1\u{fe0f}\u{20e3}2\u{fe0f}\u{20e3}3456",
            // The end looks like a date or an amount.
            "55 12-10-25",
            "974 55 12-10-25",
            "+974 55 12-10-25",
            "00974 55 12/10/25",
            "55 12/10/25",
            "55 12.10.25",
            "55-12/10/25",
            "55 123.456",
            "974 55 123.456",
            "+974 55 123.456",
            "55123.456",
            "+974 30/12/2025",
            "3012-2025",
            "30 12 20 25",
            "33 01 02 03",
            // Nearly a date, a time or an amount.
            "2026-13-01",
            "2026-12-01-55",
            "974-2026-12-01",
            "10.11.12.13",
            "10:11:12:13",
            "2034-2012",
            "123456789.50",
            // Plain figures in a row may be a number, so they go too.
            "1500-2000",
            "1200 / 1300",
            "\u{ff0b}974 5512 3456",
            "+973 3012 2025",
            "5512\u{2014}3456",
            "5512=3456",
            "55123456.50",
            "5,512--3,456",
            "5,512.3,456",
        ] {
            let typed = format!("Who is {number}?");
            let (coder, sent) = hidden(&[], &typed);
            assert_eq!(sent, "Who is [[N1]]?", "{number}");
            assert_eq!(coder.restore(&sent), typed);
        }
        let typed = "+974 5512-3456 or 97455123456; on 2026-12-01: 5512 3456 and SN12345678a";
        let sent = "[[N1]] or [[N2]]; on 2026-12-01: [[N3]] and SN[[N4]]a";
        assert_eq!(hidden(&[], typed).1, sent);
        // Beside a date, a time, an amount or another number.
        check(&[
            (&[], "(4455) 1234", "([[N1]]"),
            (&[], "14:30 5512 3456", "14:30 [[N1]]"),
            (&[], "5512 3456 17/12/2026", "[[N1]] 17/12/2026"),
            (&[], "2026-12-17 - 5512 3456", "2026-12-17 - [[N1]]"),
            (&[], "5512 3456 (1,250.50)", "[[N1]] (1,250.50)"),
            (&[], "5512 3456, 5512 3456", "[[N1]], [[N1]]"),
            (&[], "5512 3456 +974 6612 3456", "[[N1]] [[N2]]"),
            (&[], "+974 5512 3456 17/12/2026", "[[N1]] 17/12/2026"),
            (&[], "+974 5512 3456 120.50 QAR", "[[N1]] 120.50 QAR"),
            (&[], "2026-12-15,55123456,120.50", "2026-12-15,[[N1]]"),
            // An amount never takes the end of a number, or its start.
            (&["Sara"], "Sara,55 123 456,120.50", "[[C1]],[[N1]]"),
            (&[], "1,050 123 4567", "[[N1]]"),
            // Nor does a date.
            (&[], "65 86 02 25/12/2026", "[[N1]]"),
            (&[], "5380 79 21 / 12/2026", "[[N1]]"),
            (&[], "17 Dec 2026 06 11 74 59 08", "17 Dec [[N1]]"),
            (&[], "123456 17/12/2026", "123456 17/12/2026"),
            // Also behind another date or time.
            (&[], "17/12/2026 55 123 456,120.50", "17/12/2026 [[N1]]"),
            (&[], "14:30 55 12 34 56,120.50", "14:30 [[N1]]"),
            (&[], "17/12/2026 5512 34 56.50 QAR", "17/12/2026 [[N1]] QAR"),
            (&[], "17/12/2026 65 86 02 25/12/2026", "17/12/2026 [[N1]]"),
        ]);
    }

    #[test]
    fn figures_with_the_same_digits_come_back_as_they_were_typed() {
        for typed in [
            "invoices 1001-1010, then 1001 1010 and 100-11010",
            "Mon 1,200.50 (12 sales)\nTue 12,005.01 (2 sales)",
            "Item 1: 12,500.00\nItem 11: 2,500.00",
            "| 1500 2000 | 15002000 |",
        ] {
            let (coder, sent) = hidden(&[], typed);
            assert_eq!(coder.restore(&sent), typed, "{sent}");
        }
    }

    #[test]
    fn dates_times_and_money_stay_readable() {
        for typed in [
            "15/12/2026 24 16/12/2026 31 17/12/2026 28",
            "2026-12-17 24 1250.50 QAR",
            "2026-12-17 1006 15.50",
            "14:30 1500 17/12/2026",
            "Sales on Dec 17 2026 14:30",
            "sales on Dec 17 2026 10:00-22:00",
            "Dec 5 2026 950.50 QAR",
            "17/12/2026",
            "2026-12-17",
            "17 12 2026",
            "17 / 12 / 2026",
            "17.12.2026",
            "12/17/2026",
            "15/06/1985",
            "15/06/1448",
            "١٧\u{200f}/١٢\u{200f}/٢٠٢٦ ١٤:٣٠",
            "17/12/2026 - 18/12/2026",
            "2026-12-01/2026-12-17",
            "2026-12-01 2026-12-17",
            "2026-12-01..2026-12-17",
            "from 2026-12-01 to 17-12-2026, 2026-12-01",
            "1-17/12/2026",
            "1/12-17/12/2026",
            "01.12-17.12.2026",
            "17/12 - 20/12",
            "01/2026 - 12/2026",
            "2026-01 - 2026-12",
            "2025-2026",
            "2025/2026",
            "2025, 2026",
            "2025 2026",
            "2026-12-17 14:30:00",
            "2026-12-17T14:30:00+03:00",
            "14:30 17/12/2026",
            "17/12/26 10:30",
            "10:30-11:30",
            "10:30:00 - 11:30:00",
            "1,250.50",
            "1,250.00 and 1,234,567.00",
            "55,000,000",
            "QAR 1234567.50",
            "1234567.50 ريال",
            "$1234567.50",
            "KWD 1234567.500",
            "-1500.00",
            "1234567 pieces",
            // Rows pasted from a sheet.
            "2026-12-15,950.50,12",
            "2026-12-15,14:30,1,950.50,3",
            "17/12/2026,14:30",
            "١٧/١٢/٢٠٢٦،٩٥٠٫٥٠،٣",
            // A rise, and prices with three decimals.
            "+125,000.00 QAR",
            "up by +12.5% (1,250.00 QAR)",
            "10.250 - 12.500 KWD",
            "KD 12345.500",
            "12345.500 د.ك",
            // A figure beside another one.
            "- **2026-12-17**: 1,250.50 QAR",
            "2026-12-17 - 950.50 QAR",
            "2026-12-17 \u{2014} 1,250.50 QAR",
            "2026-12-17 \u{2192} 1,250.50 QAR",
            "17/12/2026 1500",
            "17/12/26 1500",
            "17 Dec 2026: 1,250.50 QAR",
            "Dec 17, 2026: 950.50",
            "2026-12-17: 1,250.50 (24 sales)",
            "due 2026-12-17 (3 days late)",
            "| 2026-12-17 | 1,250.50 | 24 |",
            "| 1200 | 1300 |",
            "iPhone 15: 3,499.00 QAR",
            "invoice INV-00123 17/12/2026",
            "14:30, 17/12/2026",
            "17/12/2026 (14:30)",
            "17/12/2026 10:00-22:00",
            "8:00-12:00, 16:00-22:00",
            "2026-12-17 14:30:00.123",
            "2026-12-15, 2026-12-16, 2026-12-17",
            "1,000 - 2,000 QAR",
            "1,500.00-2,000.00",
            "1,250.50 + 950.00 = 2,200.50",
            "120.50 75.25 30.00 15",
            "10, 20, 30, 40",
            "1234567.50",
            "12,34,567.89 INR",
            "123.456,78 EUR",
            // What an answer about sales looks like.
            "2026-12-01: 950.50 QAR (24 sales)\n2026-12-02: 1,250.50 QAR (31 sales)",
            "We sold 120 in 2026. 1500 items are left.",
            "1200\n1300\n1400",
        ] {
            assert_eq!(hidden(&[], typed).1, typed);
        }
    }

    #[test]
    fn an_email_address_goes_whole() {
        for address in [
            "sara@shop.example.com",
            "SARA.K+x@shop.example.com",
            "sara@@shop.com",
            "sara.o'neil@shop.com",
            "sara.o\u{2019}neil@shop.com",
            "sara&ali@shop.com",
            "sara/qa@shop.com",
            "sara\u{ff20}shop.com",
            "sara @shop.com",
            "sara@ shop.com",
            "sara @ shop.com",
            "sara@shop_qa.com",
            "sara\u{200f}@shop.com",
            "sara@shop",
            "سارة@متجر.قطر",
            "97455123456@s.whatsapp.net",
            "sara@shop.com/x?y=1",
        ] {
            let typed = format!("Mail <{address}>, or \"{address}\".");
            let (coder, sent) = hidden(&[(Customer, "Lulu")], &typed);
            assert_eq!(sent, "Mail <[[E1]]>, or \"[[E1]]\".", "{address}");
            assert_eq!(coder.restore(&sent), typed);
        }
        check(&[
            (&[], "a@b.co,c@d.co", "[[E1]],[[E2]]"),
            (&[], "5 @ 10.00 each, 3 @QAR 5", "5 @ 10.00 each, 3 @QAR 5"),
            (
                &[],
                "5 @ 10.50/kg, 3 @ QR25.50",
                "5 @ 10.50/kg, 3 @ QR25.50",
            ),
            (
                &[],
                "3 shirts @ 25.50QAR, 5@10.50",
                "3 shirts @ 25.50QAR, 5@10.50",
            ),
            (&[], "sara@10.0.0.1", "[[E1]]"),
            (&[], "5@10.50QAR, 3@25QAR", "5@10.50QAR, 3@25QAR"),
            (&[], "10kg@12.50/kg", "10kg@12.50/kg"),
            (&[], "5@163.com", "[[E1]]"),
            (&[], "@1@2@ shop.com", "[[E1]]"),
            (&[], "1@2 sara@shop.com", "1@2 [[E1]]"),
            // A name in an address goes with it, and the rest of one does not stay.
            (
                &["Lulu"],
                "info@lulu.example.com from Lulu",
                "[[E1]] from [[C1]]",
            ),
            (
                &["Ahmed Ali Trading"],
                "Ahmed Ali Trading@gulf.com",
                "[[C1]] [[E1]]",
            ),
        ]);
    }

    #[test]
    fn a_shared_name_never_becomes_one_party() {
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
            named("Branch Three", "Huda Nasser", "Nobody Else"),
            named("Branch Four", "النور الجديد", "x"),
            named("Branch Five", "النور الجديد", "x"),
        ];
        for (typed, value) in [
            // The legal name of one party, but the display name of another.
            ("gulf foods", "Gulf Foods"),
            // Only one party has this legal name.
            ("gulf foods holding", "Gulf Foods"),
            ("two branches WLL", "two branches WLL"),
            ("maryam al thani", "Maryam Al-Thani"),
            ("omar said", "Omar Said"),
            // The contact of one party and the legal name of another.
            ("huda nasser", "huda nasser"),
            // The "a" that the prefix left out is part of the name.
            ("للنور الجديد", "النور الجديد"),
        ] {
            for backwards in [false, true] {
                let mut parties: Vec<&Names> = parties.iter().collect();
                if backwards {
                    parties.reverse();
                }
                let mut coder = Coder::default();
                let sent = Sent::new(&[typed]);
                for party in parties {
                    coder.learn(party, &sent);
                }
                let sent = coder.hide(typed);
                assert_eq!(sent.trim_start_matches('ل'), "[[C1]]", "{typed}");
                assert_eq!(coder.whole_code("[[C1]]"), Some(Some(value)), "{typed}");
            }
        }
        assert_eq!(Coder::default().whole_code("[[C9]]"), Some(None));
        assert_eq!(Coder::default().whole_code("[[C1]] Doha"), None);
    }

    /// Each name is compared with the others of its letters only, so a name
    /// that a whole shop shares must not be kept for each party.
    #[test]
    fn a_name_that_many_parties_share_is_kept_once() {
        let shops: Vec<String> = (0..5000).map(|nth| format!("Shop {nth}")).collect();
        let shops = shops.iter().map(|display| Names {
            kind: Customer,
            display,
            legal: Some("Individual"),
            contact: Some("-"),
        });
        let typed = "Who is an individual?";
        let mut coder = learned(&shops.collect::<Vec<_>>(), &[typed]);
        let kept: usize = coder.known.values().map(BTreeMap::len).sum();
        assert_eq!(kept, 1);
        assert_eq!(coder.hide(typed), "Who is an [[C1]]?");
        assert_eq!(coder.whole_code("[[C1]]"), Some(Some("individual")));
    }

    #[test]
    fn names_that_look_the_same_have_codes_of_their_own() {
        for (one, other, both) in [
            ("Mariam", "MARIAM", "mariam"),
            ("Jos\u{e9}", "Jose", "jose"),
            ("هالة حسن", "هاله حسن", "هالة  حسن"),
            ("A+ Garage", "A- Garage", "a garage"),
            ("Ahmed Ali", "Ahmed  Ali", "ahmed ali"),
        ] {
            let parties = [(Customer, one), (Customer, other)];
            let (mut coder, sent) = hidden(&parties, &format!("{one}, {other}, {both}"));
            assert_eq!(sent, "[[C1]], [[C2]], [[C3]]");
            for (code, name) in [("[[C1]]", one), ("[[C2]]", other)] {
                assert_eq!(coder.party(Customer, name), code);
                assert_eq!(coder.restore(code), name);
            }
            // The code of both is the text as it was typed, which `lookups`
            // finds both by.
            assert_eq!(coder.restore("[[C3]]"), both);
        }
        // One of them is written more like it.
        let parties = [(Customer, "Lulu"), (Customer, "Lulu \u{1f338}")];
        let (_, sent) = hidden(&parties, "lulu, Lulu, Lulu \u{1f338}");
        assert_eq!(sent, "[[C1]], [[C1]], [[C2]]");
    }

    /// Right to hide, though a reader may wonder: the contract says so.
    #[test]
    fn ordinary_text_that_is_hidden_too() {
        check(&[
            (
                &["Salt", "Rose"],
                "salt and rose water",
                "[[C1]] and [[C2]] water",
            ),
            (&["Doha"], "sales in doha", "sales in [[C1]]"),
            (&["May"], "sales in May", "sales in [[C1]]"),
            (&["Walk-in"], "walk-in customers", "[[C1]] customers"),
            (&["Cash Sale"], "a cash sale", "a [[C1]]"),
            (&["نقدي"], "بيع نقدي", "بيع [[C1]]"),
            // A joined letter and a saved name of four letters make a word.
            (&["درية"], "بدرية", "ب[[C1]]"),
            (&["سام حسن"], "وسام حسن", "و[[C1]]"),
            (&["Mohd Ali"], "does Mohd. Ali owe", "does [[C1]] owe"),
            (
                &["Gulf Foods WLL"],
                "gulf foods W.L.L. owes",
                "[[C1]]. owes",
            ),
            (&["Abu Ali"], "Ab. u Ali", "Ab. u Ali"),
            (&[], "KW-INV-00000123", "KW-INV-[[N1]]"),
            (&[], "invoices 1001-1010", "invoices [[N1]]"),
            (&[], "5512 3456, 6612 3456", "[[N1]], [[N2]]"),
        ]);
    }

    /// What the contract lists as not covered. A change here belongs there.
    #[test]
    fn this_is_sent_as_typed() {
        let typed_only: &[Row] = &[
            // Part of a name, a nickname, another spelling, words in another order.
            (
                &["Ahmed Ali"],
                "Ahmed, Ahmad Ali, Ali Ahmed",
                "Ahmed, Ahmad Ali, Ali Ahmed",
            ),
            // One or two letters, an everyday word in small letters.
            (&["Jo", "مي"], "Jo and مي", "Jo and مي"),
            (&["Cash"], "cash", "cash"),
            // Three letters behind a joined prefix, or another joined letter.
            (&["علي"], "لعلي", "لعلي"),
            (&["أحمد"], "أأحمد", "أأحمد"),
            // Touched by other letters, as in scripts without spaces.
            (
                &["李明商店", "Sara"],
                "李明商店欠 Sarah",
                "李明商店欠 Sarah",
            ),
            // Over two lines, or with the sign of a list in it.
            (
                &["Ahmed Ali"],
                "Ahmed\nAli, Ahmed/Ali",
                "Ahmed\nAli, Ahmed/Ali",
            ),
            // No letter at all.
            (&["24", "***"], "24 ***", "24 ***"),
            // Seven digits, letters, a line or a sentence between, or exactly
            // the look of a date, years or an amount.
            (&[], "1234567", "1234567"),
            (&[], "5512 x 3456", "5512 x 3456"),
            (&[], "5512\n3456", "5512\n3456"),
            (&[], "5512. 3456", "5512. 3456"),
            (&[], "30 12 2025", "30 12 2025"),
            (&[], "55,123,456", "55,123,456"),
            (&[], "974 30-12-2025", "974 30-12-2025"),
            (&[], "5512.34 56", "5512.34 56"),
            // A list or a table between.
            (&[], "5512, 3456", "5512, 3456"),
            (&[], "5512|3456", "5512|3456"),
            // "On", though some write the name "علي" so.
            (&["علي"], "كم على أحمد", "كم على أحمد"),
            (&["ريمة"], "كريمة", "كريمة"),
            (&["ريم علي"], "كريم علي", "كريم علي"),
            // An address in words, or without its @.
            (
                &[],
                "sara at shop.com, www.shop.com",
                "sara at shop.com, www.shop.com",
            ),
        ];
        for (names, text, sent) in typed_only {
            let mut coder = learned(&customers(names), &[text]);
            assert_eq!(coder.hide(text), *sent);
        }
        // An earlier answer holds short names that this server put back.
        check(&[(&["24"], "24 sales", "24 sales")]);
        let mut coder = learned(&customers(&["Al", "J."]), &["Al owes 5. Also J. al"]);
        assert_eq!(
            coder.hide_answer("Al owes 5. Also J. al"),
            "[[C1]] owes 5. Also [[C2]] al"
        );
        assert_eq!(coder.hide("Al owes 5. Also J. al"), "Al owes 5. Also J. al");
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
        "ﷺ Store", "a-a", "Name\nOver two lines", "Shop 24", "24 Hours, 7 Days", "علي", "للنور",
        "Ahmed, Ali", "Hassan Ali", "Ali Hassan", "Trading Ali",
    ];

    /// The strongest rule: a name this server put back into an answer never
    /// leaves it as plain text with the next question, and no word of it does.
    #[test]
    fn a_name_that_was_put_back_never_leaves_with_the_next_question() {
        #[rustfmt::skip]
        let between = [
            " ", "", ", ", "\n- ", " = ", "**", "\u{200f}", "; ", "\u{200b} ", "! ", "و", "ول",
            "qq", " qq ", "s", "…", "\u{301}", "77", ": ", "\"", " 55123456", "@", "-",
        ];
        // Every place of a name that no letter touches.
        let stands_alone = |text: &str, name: &str| {
            let touches = |c: Option<char>| c.is_some_and(is_word);
            text.match_indices(name).any(|(at, _)| {
                let after = text[at + name.len()..].chars().find(|c| !is_invisible(*c));
                last_word(&text[..at]).is_empty() && !touches(after)
            })
        };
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

                // Names nobody used may be found across two that were.
                let mut coder = learned(&customers(AWKWARD), &[answer]);
                let sent = coder.hide_answer(answer);
                let mut plain = String::new();
                let mut rest = sent.as_str();
                while let Some(at) = rest.find('[') {
                    plain.push_str(&rest[..at]);
                    rest = &rest[at..];
                    let len = match read_code(rest) {
                        Reading::Code { len, .. } => len,
                        _ => 1,
                    };
                    plain.push(if len > 1 { '\0' } else { '[' });
                    rest = &rest[len..];
                }
                plain.push_str(rest);
                let told = format!("seed {seed}, {nth}: {sent:?} from {answer:?}");
                // A name without a letter is an ordinary sign or figure.
                for name in used
                    .iter()
                    .filter(|name| name.contains(char::is_alphabetic))
                {
                    let name = clean(name);
                    assert!(!stands_alone(&plain, &name), "{name:?} in {told}");
                    for word in name.split(|c: char| !c.is_alphabetic()) {
                        let long = word.chars().count() > 2;
                        assert!(!long || !plain.contains(word), "{word:?} in {told}");
                    }
                }
                assert!(!plain.contains("55123456"), "{told}");
            }
        }
    }

    #[test]
    fn a_name_gets_a_space_where_a_letter_touches_it_and_a_number_does_not() {
        for (name, written, answer) in [
            ("Al", "[[C1]]s bill", "Al s bill"),
            ("Al", "x[[C1]]", "x Al"),
            ("Al", "[[C1]][[C1]]", "Al Al"),
            ("Al", "[[C1]]\u{200f}s", "Al\u{200f} s"),
            ("Al", "[[C1]]\u{7}s", "Al s"),
            ("Al", "[[C1]]'s", "Al's"),
            ("علي", "سل[[C1]]", "سل علي"),
            // Behind a prefix only where the next question finds it.
            ("علي", "ل[[C1]]", "ل علي"),
            ("أحمد", "ول[[C1]]", "ولأحمد"),
            ("علي حسن", "ل[[C1]]", "لعلي حسن"),
        ] {
            let mut rows = Coder::default();
            rows.party(Customer, name);
            assert_eq!(rows.restore(written), answer);
            let mut coder = learned(&customers(&[name]), &[answer]);
            let sent = coder.hide_answer(answer);
            assert!(!sent.contains(name), "{sent}");
        }
        // What a person typed comes back as it was.
        for typed in [
            "55123456a",
            "SN12345678",
            "INV-00000123x",
            "لsara@shop.com، ل55123456",
        ] {
            let (coder, sent) = hidden(&[], typed);
            assert_ne!(sent, typed);
            assert_eq!(coder.restore(&sent), typed);
        }
        // But a number does not touch a name.
        let (mut coder, _) = hidden(&[], "55123456");
        coder.hide("55123456");
        coder.party(Customer, "Al");
        assert_eq!(coder.restore("[[C1]][[N1]][[C1]]"), "Al 55123456 Al");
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
        let (mut coder, _) = hidden(&[(Customer, "Ahmed Ali")], "ahmed ali");
        assert_eq!(coder.party(Customer, "Ahmed Ali"), "[[C1]]");
        assert_eq!(coder.hide("ahmed ali"), "[[C1]]");
        assert_eq!(coder.party(Supplier, "Other"), "[[S1]]");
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
