use crate::list;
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
    /// Only in this device's own copy: see `Store::synced`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    synced: BTreeMap<String, u64>,
}

fn open(file: &str) -> Result<File, String> {
    let file: File = serde_json::from_str(file).map_err(|e| e.to_string())?;
    if file.app != "catchall" || file.v != 1 {
        return Err("not a file this version of Catchall can read".into());
    }
    Ok(file)
}

/// The newest copy ranks highest. On an exact tie any fixed rule works, as long as both devices agree.
fn rank(n: &Note) -> (u64, bool, bool, &str, Option<Kind>) {
    (n.rev, n.del, n.done, &n.text, n.kind)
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
    /// The version of each note last seen in the gist. A note that differs from it on both
    /// sides was edited on two devices at once.
    synced: BTreeMap<String, u64>,
}

impl Store {
    pub fn put(&mut self, p: Patch) {
        let new = !self.notes.contains_key(&p.id);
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
            let picked = p.kind.as_deref().and_then(Kind::from_name);
            n.text = if new { list::auto(&text, picked).unwrap_or(text) } else { text };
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

    /// Every way of taking in notes: a file that can't be read changes nothing.
    pub fn load(&mut self, file: &str) -> Result<(), String> {
        let file = open(file)?;
        for n in file.notes {
            self.take(n);
        }
        for (id, rev) in file.synced {
            let known = self.synced.entry(id).or_default();
            *known = rev.max(*known);
        }
        Ok(())
    }

    /// Returns (our notes changed, the gist is missing something).
    pub fn pull(&mut self, file: &str) -> Result<(bool, bool), String> {
        let theirs: BTreeMap<String, Note> = open(file)?.notes.into_iter().map(|n| (n.id.clone(), n)).collect();
        let mut changed = false;
        for (id, n) in &theirs {
            if let Some(ours) = self.notes.get(id) {
                let known = self.synced.get(id).copied();
                let both_edited = known != Some(ours.rev) && known != Some(n.rev) && ours.text != n.text;
                let older = if rank(n) > rank(ours) { ours } else { n };
                if both_edited && !older.del {
                    // Keep the older writing too. Both devices give this copy the same id, so it appears once.
                    let copy = Note {
                        id: format!("{id}-{}", older.rev),
                        text: format!("Other version: {}", older.text),
                        done: false,
                        ..older.clone()
                    };
                    changed |= self.take(copy);
                }
            }
            changed |= self.take(n.clone());
            self.synced.insert(id.clone(), n.rev);
        }
        Ok((changed, self.notes != theirs))
    }

    pub fn pushed(&mut self, file: &str) -> Result<(), String> {
        self.synced = open(file)?.notes.into_iter().map(|n| (n.id, n.rev)).collect();
        Ok(())
    }

    /// Keeps the newer copy. True if that was the one coming in.
    fn take(&mut self, n: Note) -> bool {
        let newer = self.notes.get(&n.id).is_none_or(|ours| rank(&n) > rank(ours));
        if newer {
            self.notes.insert(n.id.clone(), n);
        }
        newer
    }

    pub fn file(&self, sync: bool) -> String {
        let synced = if sync { BTreeMap::new() } else { self.synced.clone() };
        let file = File { app: "catchall".into(), v: 1, notes: self.notes.values().cloned().collect(), synced };
        serde_json::to_string(&file).unwrap_or_default()
    }

    pub fn read(&self, id: &str) -> Value {
        self.notes.get(id).filter(|n| !n.del).map_or(Value::Null, |n| {
            let kind = n.kind.unwrap_or_else(|| sort::kind_of(&n.text));
            json!({"id": n.id, "text": n.text, "kind": kind.name(), "picked": n.kind.is_some()})
        })
    }

    /// A title and a short preview of each note to show, newest first, and how many of each kind are open.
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

        let searching = !q.trim().is_empty();
        let hay: Vec<String> = rows.iter().filter(|_| searching).map(|(n, k, _)| format!("{} {}", sort::clean(&n.text), k.also())).collect();
        let hits = |close: bool| -> Vec<usize> { (0..rows.len()).filter(|&i| !searching || sort::matches(&hay[i], q, close)).collect() };
        let mut found = hits(false);
        let close = found.is_empty() && searching;
        if close {
            found = hits(true);
        }
        let notes: Vec<Value> = found
            .iter()
            .map(|&i| {
                let (n, k, topic) = &rows[i];
                let (title, preview) = sort::summary(&n.text, q);
                let (ticked, items) = list::progress(&n.text);
                json!({"id": n.id, "title": title, "preview": preview, "at": n.at, "done": n.done,
                       "kind": k.name(), "topic": topic, "ticked": ticked, "items": items})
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
        phone.pull(&pc.file(true)).unwrap();
        pc.pushed(&pc.file(true)).unwrap();
        put(&mut phone, "a", 9, "from phone");
        put(&mut phone, "b", 9, "only on phone");
        assert_eq!(pc.pull(&phone.file(true)), Ok((true, false)));
        assert_eq!(phone.pull(&pc.file(true)), Ok((false, false)));
        assert_eq!(pc.notes, phone.notes);
        assert_eq!(pc.notes["a"].text, "from phone");
    }

    #[test]
    fn writing_on_two_devices_at_once_keeps_both_versions() {
        let (mut pc, mut phone) = (Store::default(), Store::default());
        put(&mut pc, "a", 1, "first");
        phone.pull(&pc.file(true)).unwrap();
        pc.pushed(&pc.file(true)).unwrap();
        put(&mut pc, "a", 5, "a page from the pc");
        put(&mut phone, "a", 9, "a page from the phone");
        // What each device remembers survives closing the app.
        let mut reopened = Store::default();
        reopened.load(&pc.file(false)).unwrap();
        reopened.pull(&phone.file(true)).unwrap();
        phone.pull(&reopened.file(true)).unwrap();
        reopened.pull(&phone.file(true)).unwrap();
        assert_eq!(reopened.notes, phone.notes);
        let texts: Vec<&str> = phone.notes.values().map(|n| n.text.as_str()).collect();
        assert_eq!(texts, ["a page from the phone", "Other version: a page from the pc"]);
    }

    #[test]
    fn a_deleted_note_stays_deleted_even_if_this_clock_is_behind() {
        let (mut pc, mut phone) = (Store::default(), Store::default());
        put(&mut pc, "a", 1000, "secret");
        phone.pull(&pc.file(true)).unwrap();
        pc.pushed(&pc.file(true)).unwrap();
        phone.put(Patch { id: "a".into(), now: 10, del: Some(true), ..Default::default() });
        phone.pull(&pc.file(true)).unwrap();
        pc.pull(&phone.file(true)).unwrap();
        assert!(ids(&phone.view("", "all")).is_empty() && ids(&pc.view("", "all")).is_empty());
        assert!(!pc.file(false).contains("secret"));
    }

    #[test]
    fn a_damaged_or_foreign_file_changes_nothing() {
        let mut s = Store::default();
        put(&mut s, "a", 1, "keep me");
        let before = s.file(false);
        for bad in ["", "undefined", "{}", r#"{"app":"catchall","v":2,"notes":[]}"#] {
            assert!(s.load(bad).is_err() && s.pull(bad).is_err() && s.pushed(bad).is_err());
        }
        assert_eq!(s.file(false), before);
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
