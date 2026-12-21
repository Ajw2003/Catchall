use crate::sort::{self, Kind};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Note {
    id: String,
    text: String,
    /// When it was written, in ms.
    at: u64,
    /// When it last changed, in ms. The newest copy of a note wins a merge.
    rev: u64,
    /// Only set when the person picked it; otherwise worked out from the text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kind: Option<Kind>,
    #[serde(default)]
    done: bool,
    /// Deleted notes stay as empty markers, so another device can't bring them back.
    #[serde(default)]
    del: bool,
}

#[derive(Serialize, Deserialize)]
struct File {
    app: String,
    v: u32,
    notes: Vec<Note>,
}

#[derive(Deserialize, Default)]
pub struct Patch {
    pub id: String,
    pub now: u64,
    pub text: Option<String>,
    /// A kind's name, or "auto" to go back to automatic sorting.
    pub kind: Option<String>,
    pub done: Option<bool>,
    pub del: Option<bool>,
}

#[derive(Default)]
pub struct Store {
    notes: BTreeMap<String, Note>,
}

impl Store {
    pub fn put(&mut self, p: Patch) {
        let n = self.notes.entry(p.id.clone()).or_insert(Note {
            id: p.id,
            text: String::new(),
            at: p.now,
            rev: 0,
            kind: None,
            done: false,
            del: false,
        });
        // Always moves forward, even if this device's clock is behind the other one's.
        n.rev = p.now.max(n.rev + 1);
        if let Some(text) = p.text {
            n.text = text;
        }
        if let Some(kind) = p.kind {
            n.kind = Kind::from_name(&kind);
        }
        if let Some(done) = p.done {
            n.done = done;
        }
        if let Some(del) = p.del {
            n.del = del;
            if del {
                n.text.clear();
            }
        }
    }

    /// Adds another copy's notes. Returns (our notes changed, the other copy is missing something).
    /// A file that can't be read changes nothing.
    pub fn merge(&mut self, file: &str) -> Result<(bool, bool), String> {
        let file: File = serde_json::from_str(file).map_err(|e| e.to_string())?;
        if file.app != "catchall" || file.v != 1 {
            return Err("not a file this version of Catchall can read".into());
        }
        let theirs: BTreeMap<String, Note> = file.notes.into_iter().map(|n| (n.id.clone(), n)).collect();
        let mut changed = false;
        for (id, n) in &theirs {
            // On an exact tie any fixed rule works, as long as both devices pick the same copy.
            let rank = |n: &Note| (n.rev, n.del, n.done, n.text.clone(), n.kind);
            if self.notes.get(id).is_none_or(|ours| rank(n) > rank(ours)) {
                self.notes.insert(id.clone(), n.clone());
                changed = true;
            }
        }
        Ok((changed, self.notes != theirs))
    }

    pub fn file(&self) -> String {
        let file = File { app: "catchall".into(), v: 1, notes: self.notes.values().cloned().collect() };
        serde_json::to_string(&file).unwrap_or_default()
    }

    /// The notes to show, newest first, and how many of each kind are open.
    pub fn view(&self, q: &str, kind: &str) -> Value {
        let mut live: Vec<&Note> = self.notes.values().filter(|n| !n.del).collect();
        live.sort_by(|a, b| (b.at, &b.id).cmp(&(a.at, &a.id)));
        let topics = sort::topics(live.iter().map(|n| n.text.as_str()));

        let mut counts: HashMap<&str, usize> = HashMap::new();
        let mut rows = vec![];
        for n in live {
            let k = n.kind.unwrap_or_else(|| sort::kind_of(&n.text));
            *counts.entry(if n.done { "done" } else { k.name() }).or_default() += 1;
            let shown = match kind {
                "done" => n.done,
                // A search also looks through finished notes, so nothing is ever lost.
                "all" => !n.done || !q.trim().is_empty(),
                _ => k.name() == kind && (!n.done || !q.trim().is_empty()),
            };
            if shown {
                rows.push((n, k, sort::topic_of(&n.text, &topics)));
            }
        }

        let hay: Vec<String> = rows.iter().map(|(n, k, _)| format!("{} {}", sort::clean(&n.text), k.also())).collect();
        let hits = |close: bool| -> Vec<usize> { (0..rows.len()).filter(|&i| sort::matches(&hay[i], q, close)).collect() };
        let mut found = hits(false);
        let close = found.is_empty() && !q.trim().is_empty();
        if close {
            found = hits(true);
        }
        let notes: Vec<Value> = found
            .iter()
            .map(|&i| {
                let (n, k, topic) = &rows[i];
                json!({"id": n.id, "text": n.text, "at": n.at, "done": n.done, "kind": k.name(),
                       "picked": n.kind.is_some(), "topic": topic})
            })
            .collect();
        json!({"notes": notes, "counts": counts, "close": close && !found.is_empty()})
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(s: &mut Store, id: &str, now: u64, text: &str) {
        s.put(Patch { id: id.into(), now, text: Some(text.into()), ..Default::default() });
    }
    fn ids(v: &Value) -> Vec<&str> {
        v["notes"].as_array().unwrap().iter().map(|n| n["id"].as_str().unwrap()).collect()
    }

    #[test]
    fn two_devices_end_up_the_same_and_the_newest_edit_wins() {
        let (mut pc, mut phone) = (Store::default(), Store::default());
        put(&mut pc, "a", 1, "first");
        phone.merge(&pc.file()).unwrap();
        put(&mut pc, "a", 5, "from pc");
        put(&mut phone, "a", 9, "from phone");
        put(&mut phone, "b", 9, "only on phone");
        assert_eq!(pc.merge(&phone.file()), Ok((true, false)));
        assert_eq!(phone.merge(&pc.file()), Ok((false, false)));
        assert_eq!(pc.notes, phone.notes);
        assert_eq!(pc.notes["a"].text, "from phone");
    }

    #[test]
    fn a_deleted_note_stays_deleted_even_if_this_clock_is_behind() {
        let (mut pc, mut phone) = (Store::default(), Store::default());
        put(&mut pc, "a", 1000, "secret");
        phone.merge(&pc.file()).unwrap();
        phone.put(Patch { id: "a".into(), now: 10, del: Some(true), ..Default::default() });
        phone.merge(&pc.file()).unwrap();
        pc.merge(&phone.file()).unwrap();
        assert!(ids(&phone.view("", "all")).is_empty() && ids(&pc.view("", "all")).is_empty());
        assert!(!pc.file().contains("secret"));
    }

    #[test]
    fn a_damaged_or_foreign_file_changes_nothing() {
        let mut s = Store::default();
        put(&mut s, "a", 1, "keep me");
        let before = s.file();
        for bad in ["", "undefined", "{}", r#"{"app":"catchall","v":2,"notes":[]}"#] {
            assert!(s.merge(bad).is_err());
        }
        assert_eq!(s.file(), before);
    }

    #[test]
    fn finding() {
        let mut s = Store::default();
        put(&mut s, "bug", 1, "PlunderSpell: enemies get stuck in doors");
        put(&mut s, "food", 2, "milk\neggs\nbread");
        put(&mut s, "low", 3, "plunderspell music should feel darker");
        s.put(Patch { id: "bug".into(), now: 4, done: Some(true), ..Default::default() });
        assert_eq!(ids(&s.view("", "all")), ["low", "food"]);
        assert_eq!(ids(&s.view("groceries", "all")), ["food"]);
        assert_eq!(ids(&s.view("doors enem", "all")), ["bug"], "finished notes can still be found");
        assert_eq!(ids(&s.view("enimies", "all")), ["bug"], "typos still find it");
        assert_eq!(s.view("", "all")["notes"][0]["topic"], "PlunderSpell");
        assert!(ids(&s.view("zebra", "all")).is_empty());
    }
}
