//! Works out what a note is from its words. Plain rules, no AI, nothing leaves the device.

use crate::list;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Bug,
    Idea,
    Shop,
    Todo,
    Note,
}
use Kind::*;

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Bug => "bug",
            Idea => "idea",
            Shop => "shop",
            Todo => "todo",
            Note => "note",
        }
    }
    pub fn from_name(name: &str) -> Option<Kind> {
        [Bug, Idea, Shop, Todo, Note].into_iter().find(|k| k.name() == name)
    }
    /// Words that find this kind of note even when it doesn't contain them.
    pub fn also(self) -> &'static str {
        match self {
            Bug => "bug bugs",
            Idea => "idea ideas",
            Shop => "shopping groceries grocery food store",
            Todo => "todo to do task",
            Note => "note",
        }
    }
}

const BUG: &str = "bug broken breaks broke fix crash crashed crashing error glitch glitchy stuck \
    freeze frozen freezing lag laggy stutter flicker flickering clipping softlock exception null \
    fails failing failed wrong missing doesn't doesnt won't wont can't cant isn't isnt";
const IDEA: &str = "idea concept what if maybe imagine could game app feature mechanic prototype \
    mod story character";
const TODO: &str = "todo call email text message book pay finish remind remember send ask schedule \
    appointment clean wash return renew cancel submit need must should deadline due tomorrow";
const BUY: &str = "buy grocery groceries shopping";
const FOOD: &str = "milk egg bread butter cheese yogurt yoghurt cream chicken beef pork bacon ham \
    turkey fish salmon tuna shrimp sausage tofu rice pasta noodle flour sugar salt pepper spice oil \
    vinegar cereal oat oatmeal granola bean lentil soup sauce ketchup mustard mayo salsa apple \
    banana orange lemon lime grape berry berries strawberry strawberries blueberry blueberries \
    avocado tomato potato onion garlic carrot celery lettuce spinach broccoli cucumber mushroom corn \
    pea ginger coffee tea juice soda pop water beer wine chips cracker cookie chocolate candy snack \
    ice pizza tortilla wrap bagel bun honey jam jelly peanut nut almond soap shampoo conditioner \
    toothpaste deodorant detergent sponge napkin tissue towel toilet paper foil battery batteries \
    lightbulb diaper litter kibble";

/// Notes with more words than this are sorted by their title.
const LONG: usize = 40;
/// How many letters of a title or preview the list gets. The page trims it further to fit.
const SHORT: usize = 240;

/// The first line with anything on it.
fn title(text: &str) -> &str {
    text.lines().map(|l| list::words(l).trim()).find(|l| !l.is_empty()).unwrap_or("")
}

/// The title and a preview: the lines after it or, in a search, the line that matched.
pub fn summary(text: &str, q: &str) -> (String, String) {
    let q = clean(q);
    let find = |line: &str| {
        let line = clean(line);
        q.split_whitespace().find_map(|w| line.find(w).map(|at| line[..at].chars().count()))
    };
    let mut lines = text.lines().map(|l| list::words(l).trim()).filter(|l| !l.is_empty());
    let title = lines.next().unwrap_or("");
    let hit = [title].into_iter().chain(lines.clone()).find_map(|l| find(l).map(|at| (l, at)));
    let preview = match hit {
        Some((line, at)) if line != title || at > SHORT / 2 => {
            let from = at.saturating_sub(30);
            let dots = if from > 0 { "\u{2026}" } else { "" };
            dots.chars().chain(line.chars().skip(from)).take(SHORT).collect()
        }
        _ => {
            let mut out = String::new();
            // A checklist previews what is still to do.
            let left = |l: &&str| !l.is_empty() && *l != title;
            let open: Vec<&str> = text.lines().filter_map(list::item).filter(|(on, _)| !on).map(|(_, l)| l).filter(left).collect();
            let lines: Box<dyn Iterator<Item = &str>> = if open.is_empty() { Box::new(lines) } else { Box::new(open.into_iter()) };
            for l in lines {
                if !out.is_empty() {
                    out.push_str(" \u{b7} ");
                }
                out.extend(l.chars().take(SHORT));
                if out.chars().count() >= SHORT {
                    break;
                }
            }
            out
        }
    };
    (title.chars().take(SHORT).collect(), preview)
}

/// Lowercase, with phone-keyboard apostrophes made plain.
pub fn clean(text: &str) -> String {
    text.to_lowercase().replace('\u{2019}', "'")
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !c.is_alphanumeric() && c != '\'').filter(|w| !w.is_empty())
}

fn listed(list: &str, word: &str) -> bool {
    let has = |w: &str| list.split_whitespace().any(|l| l == w);
    has(word) || word.strip_suffix('s').is_some_and(has) || word.strip_suffix("es").is_some_and(has)
}

/// How many food and household words are in the text.
pub fn foods(text: &str) -> usize {
    words(&clean(text)).filter(|w| listed(FOOD, w)).count()
}

/// A heading like "Groceries" or "Shopping for Sunday", not an item like "buy milk".
pub fn says_shopping(line: &str) -> bool {
    let line = clean(line);
    words(&line).any(|w| listed(BUY, w)) && words(&line).next() != Some("buy")
}

pub fn starts_with_task(line: &str) -> bool {
    words(&clean(line)).next().is_some_and(|w| listed(TODO, w))
}

pub fn kind_of(text: &str) -> Kind {
    let text = &list::plain(text);
    // In a long document almost any word turns up somewhere, so only its title counts.
    let long = words(text).nth(LONG).is_some();
    let text = clean(if long { title(text) } else { text });
    let words: Vec<&str> = words(&text).collect();
    let food = words.iter().filter(|w| listed(FOOD, w)).count();
    if (food >= 2 && food * 3 >= words.len()) || (food == 1 && words.len() <= 2) {
        return Shop;
    }
    // The first telling word wins: "call about the broken heater" is a to-do, not a bug.
    words
        .iter()
        .find_map(|w| {
            // "what" and "if" only mean an idea together.
            if *w == "what" || *w == "if" {
                return text.contains("what if").then_some(Idea);
            }
            [(BUY, Shop), (BUG, Bug), (IDEA, Idea), (TODO, Todo)].into_iter().find(|(l, _)| listed(l, w)).map(|(_, k)| k)
        })
        .unwrap_or(Note)
}

/// Project names, spotted by their capitals (PlunderSpell, DropMotion), by lowercase spelling.
pub fn topics<'a>(texts: impl Iterator<Item = &'a str>) -> HashMap<String, String> {
    let mut found = HashMap::new();
    for text in texts {
        for w in words(text).take(LONG) {
            let camel = w.chars().zip(w.chars().skip(1)).any(|(a, b)| a.is_lowercase() && b.is_uppercase());
            if camel && w.chars().next().is_some_and(char::is_uppercase) {
                found.entry(w.to_lowercase()).or_insert_with(|| w.to_string());
            }
        }
    }
    found
}

pub fn topic_of<'t>(text: &str, topics: &'t HashMap<String, String>) -> Option<&'t String> {
    words(text).take(LONG).find_map(|w| topics.get(&w.to_lowercase()))
}

/// Every word of the search must be in the note, in any order. `close` forgives typos.
pub fn matches(hay: &str, q: &str, close: bool) -> bool {
    clean(q).split_whitespace().all(|q| {
        hay.contains(q) || {
            let len = q.chars().count();
            let allowed = if len >= 7 { 2 } else { 1 };
            close && len >= 4 && words(hay).any(|w| typos(q, w) <= allowed)
        }
    })
}

/// How many letters to add, drop or change to turn `a` into `b`.
fn typos(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let cost = (diagonal + usize::from(ca != *cb)).min(row[j] + 1).min(row[j + 1] + 1);
            diagonal = row[j + 1];
            row[j + 1] = cost;
        }
    }
    row[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_real_notes() {
        for (text, kind) in [
            ("PlunderSpell enemies get stuck in the doors", Bug),
            ("jump doesn’t work on ice levels", Bug),
            ("fix the menu font", Bug),
            ("What if spells could combine", Idea),
            ("app that finds quiet cafes", Idea),
            ("Idea: a boss that is broken on purpose", Idea),
            ("milk\neggs\nbread", Shop),
            ("need milk and eggs", Shop),
            ("buy a new mic stand", Shop),
            ("call the landlord about the broken heater", Todo),
            ("audition tape due tomorrow", Todo),
            ("Sam's wifi is on the fridge", Note),
            ("the door code is what it was", Note),
        ] {
            assert_eq!(kind_of(text), kind, "{text}");
        }
        let long = format!("Boss concept\n{}", "the crash was broken, buy milk. ".repeat(50));
        assert_eq!(kind_of(&long), Idea, "a long document goes by its title");
    }

    #[test]
    fn titles_and_previews() {
        let doc = format!("\n  Chapter one \n\nIt was late.\n{}The Dragon woke.", "Rain fell. ".repeat(100));
        let (title, preview) = summary(&doc, "");
        assert_eq!(title, "Chapter one");
        assert!(preview.starts_with("It was late. \u{b7} Rain") && preview.chars().count() < 600);
        assert!(summary(&doc, "dragon").1.contains("The Dragon woke."), "a search shows where it matched");
        assert_eq!(summary("Food\n[x] milk\n[ ] eggs", ""), ("Food".into(), "eggs".into()), "what is left to get");
        assert_eq!(summary("one line", "line"), ("one line".into(), "".into()));
    }
}
