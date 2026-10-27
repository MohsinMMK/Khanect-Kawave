//! One answer from every source that found a code. Each field comes from
//! the first source, in the set order, that has it; a different value from
//! a later source is kept as an alternative staff can pick instead.
//! Specification rows are pooled by name, so one source's battery and
//! another's display both reach Add item; photos are pooled with their
//! source.

use serde::Serialize;

use super::facts::{MAX_SPECIFICATIONS, ProductFacts, Specification};

/// At most this many alternatives in one answer, and per field.
const MAX_ALTERNATIVES: usize = 20;
const ALTERNATIVES_PER_FIELD: usize = 3;
/// Photos offered in one answer.
const MAX_PHOTOS: usize = 6;

/// An Add item field an answer can fill.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Field {
    Brand,
    Name,
    Kind,
    Category,
    Color,
    Storage,
    Memory,
    Specification,
}

/// The source that filled a field; `name` names the specification row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Filled {
    pub field: Field,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub source: &'static str,
}

/// A later source's different value for a field already filled.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Alternative {
    pub field: Field,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub value: String,
    pub source: &'static str,
}

/// A product photo staff can keep as the item's first photo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Photo {
    pub url: String,
    pub source: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct SourceName {
    pub id: &'static str,
    pub name: &'static str,
}

/// What the sources found for one code, merged.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LookupAnswer {
    /// The source that named the product, for "Filled from …".
    pub source: &'static str,
    pub source_name: &'static str,
    pub facts: ProductFacts,
    /// Every source that found the code, in the set order.
    pub sources: Vec<SourceName>,
    pub filled: Vec<Filled>,
    pub alternatives: Vec<Alternative>,
    /// Photos in the set order of their sources, best first.
    pub photos: Vec<Photo>,
}

/// Merges answers given in the set order; none when nothing was found.
pub(super) fn merge(found: Vec<(SourceName, ProductFacts)>) -> Option<LookupAnswer> {
    let first = found.first()?.0;
    let mut merged = Merged::default();
    for (source, facts) in &found {
        let source = source.id;
        merged.text(Field::Brand, source, facts.brand.as_deref(), |f| {
            &mut f.brand
        });
        merged.text(Field::Name, source, facts.name.as_deref(), |f| &mut f.name);
        if merged.facts.title.is_none() && facts.title.is_some() {
            merged.facts.title.clone_from(&facts.title);
            merged.title_source = Some(source);
        }
        if merged.facts.kind.is_none() && facts.kind.is_some() {
            merged.facts.kind = facts.kind;
            merged.filled.push(Filled {
                field: Field::Kind,
                name: None,
                source,
            });
        }
        merged.text(Field::Category, source, facts.category.as_deref(), |f| {
            &mut f.category
        });
        merged.text(Field::Color, source, facts.color.as_deref(), |f| {
            &mut f.color
        });
        merged.text(Field::Storage, source, facts.storage.as_deref(), |f| {
            &mut f.storage
        });
        merged.text(Field::Memory, source, facts.memory.as_deref(), |f| {
            &mut f.memory
        });
        for specification in &facts.specifications {
            merged.specification(source, specification);
        }
        for url in &facts.photos {
            if merged.photos.len() < MAX_PHOTOS
                && !merged.photos.iter().any(|photo| photo.url == *url)
            {
                merged.photos.push(Photo {
                    url: url.clone(),
                    source,
                });
            }
        }
    }
    let filled_by = |field: Field| {
        merged
            .filled
            .iter()
            .find(|filled| filled.field == field)
            .map(|filled| filled.source)
    };
    let primary = filled_by(Field::Name)
        .or(merged.title_source)
        .or_else(|| filled_by(Field::Brand))
        .unwrap_or(first.id);
    let sources: Vec<SourceName> = found.iter().map(|(source, _)| *source).collect();
    let source_name = sources
        .iter()
        .find(|source| source.id == primary)
        .map_or(first.name, |source| source.name);
    Some(LookupAnswer {
        source: primary,
        source_name,
        facts: merged.facts,
        sources,
        filled: merged.filled,
        alternatives: merged.alternatives,
        photos: merged.photos,
    })
}

#[derive(Default)]
struct Merged {
    facts: ProductFacts,
    title_source: Option<&'static str>,
    filled: Vec<Filled>,
    alternatives: Vec<Alternative>,
    photos: Vec<Photo>,
}

impl Merged {
    /// Fills an empty field, or offers a different value as an alternative.
    fn text(
        &mut self,
        field: Field,
        source: &'static str,
        value: Option<&str>,
        slot: fn(&mut ProductFacts) -> &mut Option<String>,
    ) {
        let Some(value) = value else { return };
        let current = slot(&mut self.facts);
        let differs = match current {
            None => {
                *current = Some(value.to_owned());
                self.filled.push(Filled {
                    field,
                    name: None,
                    source,
                });
                false
            }
            Some(kept) => !same(kept, value),
        };
        if differs {
            self.offer(field, None, value, source);
        }
    }

    fn specification(&mut self, source: &'static str, specification: &Specification) {
        let kept = self
            .facts
            .specifications
            .iter()
            .find(|kept| kept.name.eq_ignore_ascii_case(&specification.name));
        match kept {
            Some(kept) if !same(&kept.value, &specification.value) => {
                let name = kept.name.clone();
                self.offer(
                    Field::Specification,
                    Some(name),
                    &specification.value,
                    source,
                );
            }
            Some(_) => {}
            None if self.facts.specifications.len() < MAX_SPECIFICATIONS => {
                self.facts.specifications.push(specification.clone());
                self.filled.push(Filled {
                    field: Field::Specification,
                    name: Some(specification.name.clone()),
                    source,
                });
            }
            None => {}
        }
    }

    fn offer(&mut self, field: Field, name: Option<String>, value: &str, source: &'static str) {
        let same_row = |alternative: &&Alternative| {
            alternative.field == field
                && match (&alternative.name, &name) {
                    (Some(left), Some(right)) => left.eq_ignore_ascii_case(right),
                    (left, right) => left == right,
                }
        };
        let offered = self.alternatives.iter().filter(same_row).count();
        if self.alternatives.len() >= MAX_ALTERNATIVES
            || offered >= ALTERNATIVES_PER_FIELD
            || self
                .alternatives
                .iter()
                .filter(same_row)
                .any(|alternative| same(&alternative.value, value))
        {
            return;
        }
        self.alternatives.push(Alternative {
            field,
            name,
            value: value.to_owned(),
            source,
        });
    }
}

/// The same value apart from case, spaces and punctuation: "256GB" and
/// "256 GB", "SM-S928B" and "sm s928b".
fn same(left: &str, right: &str) -> bool {
    let plain = |text: &str| -> String {
        text.chars()
            .filter(|character| character.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect()
    };
    plain(left) == plain(right)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::product_lookup::facts::ItemKind;

    const ICECAT: SourceName = SourceName {
        id: "icecat",
        name: "Open Icecat",
    };
    const UPCITEMDB: SourceName = SourceName {
        id: "upcitemdb",
        name: "UPCitemdb",
    };

    fn row(name: &str, value: &str) -> Specification {
        Specification {
            name: name.to_owned(),
            value: value.to_owned(),
        }
    }

    #[test]
    fn fills_each_field_from_the_first_source_that_has_it() {
        let icecat = ProductFacts {
            brand: Some("Samsung".to_owned()),
            name: Some("Galaxy S24 Ultra".to_owned()),
            kind: Some(ItemKind::Device),
            storage: Some("256 GB".to_owned()),
            specifications: vec![row("Display", "6.8\" Dynamic AMOLED 2X")],
            ..ProductFacts::default()
        };
        let upcitemdb = ProductFacts {
            brand: Some("SAMSUNG".to_owned()),
            name: Some("Galaxy S24 Ultra 5G".to_owned()),
            title: Some("Samsung Galaxy S24 Ultra 5G 256GB Titanium Black".to_owned()),
            color: Some("Titanium Black".to_owned()),
            storage: Some("256GB".to_owned()),
            memory: Some("12 GB".to_owned()),
            specifications: vec![row("display", "6.8 inch"), row("Battery", "5000 mAh")],
            ..ProductFacts::default()
        };
        let answer = merge(vec![(ICECAT, icecat), (UPCITEMDB, upcitemdb)]).unwrap();
        assert_eq!(
            (answer.source, answer.source_name),
            ("icecat", "Open Icecat")
        );
        assert_eq!(answer.sources, [ICECAT, UPCITEMDB]);
        let facts = &answer.facts;
        assert_eq!(facts.brand.as_deref(), Some("Samsung"));
        assert_eq!(facts.name.as_deref(), Some("Galaxy S24 Ultra"));
        assert_eq!(facts.color.as_deref(), Some("Titanium Black"));
        assert_eq!(facts.memory.as_deref(), Some("12 GB"));
        assert_eq!(
            facts.specifications,
            [
                row("Display", "6.8\" Dynamic AMOLED 2X"),
                row("Battery", "5000 mAh")
            ]
        );
        let source_of = |field: Field, name: Option<&str>| {
            answer
                .filled
                .iter()
                .find(|filled| filled.field == field && filled.name.as_deref() == name)
                .map(|filled| filled.source)
        };
        assert_eq!(source_of(Field::Name, None), Some("icecat"));
        assert_eq!(source_of(Field::Color, None), Some("upcitemdb"));
        assert_eq!(
            source_of(Field::Specification, Some("Battery")),
            Some("upcitemdb")
        );
        // "SAMSUNG" and "256GB" agree; the longer name and the other
        // display text are offered instead.
        assert_eq!(
            answer.alternatives,
            [
                Alternative {
                    field: Field::Name,
                    name: None,
                    value: "Galaxy S24 Ultra 5G".to_owned(),
                    source: "upcitemdb",
                },
                Alternative {
                    field: Field::Specification,
                    name: Some("Display".to_owned()),
                    value: "6.8 inch".to_owned(),
                    source: "upcitemdb",
                },
            ]
        );
    }

    #[test]
    fn pools_photos_with_their_source() {
        let shared = "https://images.icecat.biz/img/gallery/1.jpg".to_owned();
        let first = ProductFacts {
            name: Some("Galaxy S24".to_owned()),
            photos: vec![shared.clone()],
            ..ProductFacts::default()
        };
        let second = ProductFacts {
            photos: vec![
                shared.clone(),
                "https://images.icecat.biz/img/gallery/2.jpg".to_owned(),
            ],
            ..ProductFacts::default()
        };
        let answer = merge(vec![(ICECAT, first), (UPCITEMDB, second)]).unwrap();
        assert_eq!(
            answer.photos,
            [
                Photo {
                    url: shared,
                    source: "icecat"
                },
                Photo {
                    url: "https://images.icecat.biz/img/gallery/2.jpg".to_owned(),
                    source: "upcitemdb"
                },
            ]
        );
        assert!(answer.facts.photos.is_empty());
    }

    #[test]
    fn names_the_source_that_named_the_product() {
        let brand_only = ProductFacts {
            brand: Some("Apple".to_owned()),
            ..ProductFacts::default()
        };
        let titled = ProductFacts {
            title: Some("Apple iPhone 15 128GB".to_owned()),
            ..ProductFacts::default()
        };
        let answer = merge(vec![(ICECAT, brand_only), (UPCITEMDB, titled)]).unwrap();
        assert_eq!(
            (answer.source, answer.source_name),
            ("upcitemdb", "UPCitemdb")
        );
        assert!(merge(Vec::new()).is_none());
    }

    #[test]
    fn keeps_a_few_distinct_alternatives_per_field() {
        let found = ["Black", "black", "Blue", "Green", "Red", "Gold"]
            .into_iter()
            .map(|color| {
                (
                    UPCITEMDB,
                    ProductFacts {
                        color: Some(color.to_owned()),
                        ..ProductFacts::default()
                    },
                )
            })
            .collect();
        let answer = merge(found).unwrap();
        let offered: Vec<_> = answer
            .alternatives
            .iter()
            .map(|alternative| alternative.value.as_str())
            .collect();
        assert_eq!(offered, ["Blue", "Green", "Red"]);
    }
}
