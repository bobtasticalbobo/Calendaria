//! Spelling suggestions for a selected word, from Hunspell dictionaries
//! bundled into the app: Estonian (et_EE, converted to UTF-8) and English
//! (en_US), both from LibreOffice. The web view's own spellcheck is off, so
//! nothing is underlined; the app asks here only when a word is selected.
//!
//! Hunspell's Estonian suggestions are noisy (it builds compounds freely, so
//! "kaendr" passes), so lists of common words put likely corrections first.

use std::collections::HashMap;
use std::sync::LazyLock;

use serde::Serialize;
use spellbook::Dictionary;

struct Dictionaries {
    et: Dictionary,
    en: Dictionary,
    /// Common words, lower case, with their rank (0 = most common).
    common: HashMap<String, usize>,
    /// The same words as characters, for looking up close ones.
    words: Vec<(Vec<char>, usize)>,
}

static DICTIONARIES: LazyLock<Dictionaries> = LazyLock::new(|| {
    let et = Dictionary::new(
        include_str!("../dictionaries/et.aff"),
        include_str!("../dictionaries/et.dic"),
    )
    .expect("the Estonian dictionary parses");
    let en = Dictionary::new(
        include_str!("../dictionaries/en_US.aff"),
        include_str!("../dictionaries/en_US.dic"),
    )
    .expect("the English dictionary parses");
    let mut common = HashMap::new();
    // Interleave the two lists by rank, so the 10th Estonian and the 10th
    // English word count as equally common.
    for list in [
        include_str!("../dictionaries/et_words.txt"),
        include_str!("../dictionaries/en_words.txt"),
    ] {
        for (rank, word) in list.lines().enumerate() {
            let rank = rank * 2;
            common
                .entry(word.to_lowercase())
                .and_modify(|r: &mut usize| *r = (*r).min(rank))
                .or_insert(rank);
        }
    }
    let words = common
        .iter()
        .map(|(w, r)| (w.chars().collect(), *r))
        .collect();
    Dictionaries {
        et,
        en,
        common,
        words,
    }
});

/// How many suggestions to offer at most.
const MAX_SUGGESTIONS: usize = 6;

#[derive(Debug, Serialize, PartialEq)]
pub struct Spelling {
    /// True when either language knows the word.
    pub correct: bool,
    /// Likely corrections, best first.
    pub suggestions: Vec<String>,
}

/// Parses the dictionaries in the background at startup, so the first
/// selection doesn't wait for them (the Estonian one takes a moment).
pub fn preload() {
    std::thread::spawn(|| LazyLock::force(&DICTIONARIES));
}

pub fn check(word: &str) -> Spelling {
    let word = word.trim();
    let d = &*DICTIONARIES;
    if word.is_empty() || d.et.check(word) || d.en.check(word) {
        return Spelling {
            correct: true,
            suggestions: vec![],
        };
    }
    let mut found = Vec::new();
    d.et.suggest(word, &mut found);
    d.en.suggest(word, &mut found);
    found.extend(close_common_words(d, word));
    Spelling {
        correct: false,
        suggestions: rank(d, word, found),
    }
}

/// Common words at most two letters away (one for short words).
fn close_common_words(d: &Dictionaries, word: &str) -> Vec<String> {
    let lower: Vec<char> = word.to_lowercase().chars().collect();
    let max = if lower.len() <= 3 { 1 } else { 2 };
    d.words
        .iter()
        .filter(|(w, _)| w.len().abs_diff(lower.len()) <= max)
        .filter(|(w, _)| distance(&lower, w) <= max)
        .map(|(w, _)| match_case(word, &w.iter().collect::<String>()))
        .collect()
}

/// "Tere" for a selected "Teer", "TERE" for "TEER".
fn match_case(original: &str, word: &str) -> String {
    let letters: Vec<char> = original.chars().filter(|c| c.is_alphabetic()).collect();
    if letters.len() > 1 && letters.iter().all(|c| c.is_uppercase()) {
        return word.to_uppercase();
    }
    let mut chars = word.chars();
    match (original.chars().next(), chars.next()) {
        (Some(o), Some(first)) if o.is_uppercase() => first.to_uppercase().chain(chars).collect(),
        _ => word.to_string(),
    }
}

/// Fewest changed letters first. A word that isn't in the common lists counts
/// one letter further away, and among equals the more common word wins.
fn rank(d: &Dictionaries, word: &str, found: Vec<String>) -> Vec<String> {
    let lower: Vec<char> = word.to_lowercase().chars().collect();
    let mut seen = std::collections::HashSet::new();
    let mut all: Vec<((usize, usize, usize), String)> = Vec::new();
    for (i, s) in found.into_iter().enumerate() {
        // Hunspell also offers split words ("he lo") and stems ("home-").
        let broken = s.contains(' ') || s.starts_with('-') || s.ends_with('-');
        if broken || s == word || !seen.insert(s.clone()) {
            continue;
        }
        let low = s.to_lowercase();
        let dist = distance(&lower, &low.chars().collect::<Vec<_>>());
        let key = match d.common.get(&low) {
            Some(r) => (dist, 0, *r),
            None => (dist + 1, 1, i),
        };
        all.push((key, s));
    }
    all.sort_by_key(|(k, _)| *k);
    all.into_iter()
        .take(MAX_SUGGESTIONS)
        .map(|(_, s)| s)
        .collect()
}

/// Edit distance where swapping two neighbouring letters counts as one step.
fn distance(a: &[char], b: &[char]) -> usize {
    let w = b.len() + 1;
    let mut d = vec![0usize; (a.len() + 1) * w];
    for i in 0..=a.len() {
        for j in 0..=b.len() {
            d[i * w + j] = if i == 0 {
                j
            } else if j == 0 {
                i
            } else {
                let cost = usize::from(a[i - 1] != b[j - 1]);
                let mut v = (d[(i - 1) * w + j] + 1)
                    .min(d[i * w + j - 1] + 1)
                    .min(d[(i - 1) * w + j - 1] + cost);
                if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                    v = v.min(d[(i - 2) * w + j - 2] + 1);
                }
                v
            };
        }
    }
    d[a.len() * w + b.len()]
}

/// Checks one word and suggests corrections when neither language knows it.
#[tauri::command]
pub async fn spell_check(word: String) -> Spelling {
    tauri::async_runtime::spawn_blocking(move || check(&word))
        .await
        .unwrap_or(Spelling {
            correct: true,
            suggestions: vec![],
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_estonian_and_english() {
        for word in [
            "tere",
            "raamatukogudes",
            "jõulupuu",
            "Tallinnas",
            "calendar",
            "Estonian",
        ] {
            assert!(check(word).correct, "{word}");
        }
    }

    #[test]
    fn suggests_close_words_first() {
        let s = check("raamatukgu");
        assert!(!s.correct);
        assert!(
            s.suggestions.iter().any(|w| w == "raamatukogu"),
            "{:?}",
            s.suggestions
        );
        let s = check("jõlupuu");
        assert!(
            s.suggestions.iter().any(|w| w == "jõulupuu"),
            "{:?}",
            s.suggestions
        );
        let s = check("recieve");
        assert_eq!(s.suggestions.first().map(String::as_str), Some("receive"));
        let s = check("kalendr");
        assert_eq!(s.suggestions.first().map(String::as_str), Some("kalender"));
        let s = check("Teer");
        assert!(
            s.suggestions.iter().any(|w| w == "Tere"),
            "{:?}",
            s.suggestions
        );
        assert!(s.suggestions.len() <= MAX_SUGGESTIONS);
    }

    #[test]
    fn counts_swaps_as_one_step() {
        let d = |a: &str, b: &str| {
            distance(
                &a.chars().collect::<Vec<_>>(),
                &b.chars().collect::<Vec<_>>(),
            )
        };
        assert_eq!(d("recieve", "receive"), 1);
        assert_eq!(d("helo", "hello"), 1);
        assert_eq!(d("", "abc"), 3);
    }
}
