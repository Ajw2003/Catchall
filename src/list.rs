//! Checklists are ordinary text: a line that starts with "[ ] " or "[x] " is an item.

use crate::sort::{self, Kind};

/// An item's state and words, or None for an ordinary line.
pub fn item(line: &str) -> Option<(bool, &str)> {
    line.strip_prefix("[ ]").map(|t| (false, t)).or_else(|| line.strip_prefix("[x]").map(|t| (true, t))).map(|(on, t)| (on, t.trim()))
}

/// The line without its checkbox.
pub fn words(line: &str) -> &str {
    item(line).map_or(line, |(_, t)| t)
}

pub fn plain(text: &str) -> String {
    text.lines().map(words).collect::<Vec<_>>().join("\n")
}

/// (ticked, all) items.
pub fn progress(text: &str) -> (usize, usize) {
    text.lines().filter_map(item).fold((0, 0), |(on, all), (ticked, _)| (on + usize::from(ticked), all + 1))
}

/// New shopping lists and multi-step to-dos become checklists by themselves.
pub fn auto(text: &str) -> Option<String> {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let short = lines.iter().all(|l| l.split_whitespace().count() <= 12);
    let kind = sort::kind_of(text);
    let listed = lines.len() >= 2 || (kind == Kind::Shop && text.contains(',') && sort::foods(text) >= 2);
    (progress(text).1 == 0 && short && listed && matches!(kind, Kind::Shop | Kind::Todo)).then(|| make(text))
}

pub fn make(text: &str) -> String {
    let kind = sort::kind_of(text);
    let mut lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let mut title = None;
    if kind == Kind::Shop && lines.len() == 1 {
        // "groceries: milk, eggs and bread" on one line.
        let mut rest = lines[0];
        if let Some((head, tail)) = rest.split_once(':') {
            (title, rest) = (Some(head), tail);
        }
        lines = rest.split(',').map(str::trim).filter(|l| !l.is_empty()).collect();
    } else if let Some(first) = lines.first() {
        let heading = match kind {
            Kind::Shop => first.ends_with(':') || sort::says_shopping(first),
            // "call mum / email Bob / pay rent" is all steps. Otherwise the first line names the task.
            Kind::Todo => !lines.iter().all(|l| sort::starts_with_task(l)) || lines.len() == 1,
            _ => true,
        };
        if heading {
            title = Some(lines.remove(0));
        }
    }
    let title = title.unwrap_or(if kind == Kind::Shop { "Shopping list" } else { "Todo list" });
    if lines.is_empty() {
        lines.push(""); // somewhere to write the first item
    }
    let bare = |l: &str| ["- ", "* ", "\u{2022} "].iter().find_map(|b| l.strip_prefix(b)).unwrap_or(l).trim().to_string();
    lines.iter().fold(title.to_string(), |out, l| if item(l).is_some() { out + "\n" + l } else { out + "\n[ ] " + &bare(l) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_make_themselves() {
        for (text, list) in [
            ("milk\neggs\nbread", Some("Shopping list\n[ ] milk\n[ ] eggs\n[ ] bread")),
            ("milk, eggs, bread", Some("Shopping list\n[ ] milk\n[ ] eggs\n[ ] bread")),
            ("Groceries: milk, eggs", Some("Groceries\n[ ] milk\n[ ] eggs")),
            ("Groceries\n- milk\n- kimchi", Some("Groceries\n[ ] milk\n[ ] kimchi")),
            ("Submit audition tape\nlearn lines\nfilm it", Some("Submit audition tape\n[ ] learn lines\n[ ] film it")),
            ("call mum\nemail Bob", Some("Todo list\n[ ] call mum\n[ ] email Bob")),
            ("buy a mic stand, the black one", None),
            ("enemies get stuck\nin the doors", None),
            ("Groceries\n[x] milk", None),
        ] {
            assert_eq!(auto(text).as_deref(), list, "{text}");
        }
    }

    #[test]
    fn by_hand_and_back() {
        let list = make("Boss idea\n\nmodel\nanimate");
        assert_eq!(list, "Boss idea\n[ ] model\n[ ] animate");
        assert_eq!(plain(&list), "Boss idea\nmodel\nanimate");
        assert_eq!(make("Boss idea"), "Boss idea\n[ ] ");
        assert_eq!(progress("a\n[x] b\n[ ] c\n[x] d"), (2, 3));
    }
}
