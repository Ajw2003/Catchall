//! All of Catchall's thinking: storing, merging, sorting and finding notes.
//! The web page calls one function, `call`, with JSON in and JSON out.

mod list;
mod notes;
mod sort;

use notes::{Patch, Store};
use serde::Deserialize;
use sort::Kind;
use serde_json::{json, Value};
use std::cell::RefCell;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Op {
    /// Adds notes saved by this device, maybe from another tab.
    Load { file: String },
    /// Adds notes from the gist.
    Pull { file: String },
    /// The gist now holds exactly this file.
    Pushed { file: String },
    Put(Patch),
    View { q: String, kind: String },
    Read { id: String },
    /// Turns text into a checklist, or back into plain text.
    List { text: String, on: bool, kind: String },
    /// `sync` is the gist's version, without this device's sync notes.
    File { sync: bool },
    Qr { text: String },
}

thread_local! {
    static STORE: RefCell<Store> = RefCell::default();
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn run(input: &[u8]) -> Result<Value, String> {
    let op: Op = serde_json::from_slice(input).map_err(|e| e.to_string())?;
    STORE.with_borrow_mut(|s| match op {
        Op::Load { file } => s.load(&file).map(|()| Value::Null),
        Op::Pull { file } => s.pull(&file).map(|(changed, behind)| json!({"changed": changed, "behind": behind})),
        Op::Pushed { file } => s.pushed(&file).map(|()| Value::Null),
        Op::List { text, on, kind } => Ok(Value::String(if on { list::make(&text, Kind::from_name(&kind)) } else { list::plain(&text) })),
        Op::Read { id } => Ok(s.read(&id)),
        Op::Put(patch) => {
            s.put(patch);
            Ok(Value::Null)
        }
        Op::View { q, kind } => Ok(s.view(&q, &kind)),
        Op::File { sync } => Ok(Value::String(s.file(sync))),
        Op::Qr { text } => qr(&text),
    })
}

/// A QR code as an SVG path, one square per dark module.
fn qr(text: &str) -> Result<Value, String> {
    let code = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium).map_err(|e| e.to_string())?;
    let n = code.size();
    let path: String = (0..n)
        .flat_map(|y| (0..n).map(move |x| (x, y)))
        .filter(|&(x, y)| code.get_module(x, y))
        .map(|(x, y)| format!("M{x} {y}h1v1h-1z"))
        .collect();
    Ok(json!({"size": n, "path": path}))
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

/// # Safety
/// `ptr` must come from `alloc(len)` and be used once: this call frees it.
/// The answer is `address << 32 | length` and stays valid until the next call.
#[no_mangle]
pub unsafe extern "C" fn call(ptr: *mut u8, len: usize) -> u64 {
    let input = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len));
    let answer = match run(&input) {
        Ok(ok) => json!({ "ok": ok }),
        Err(err) => json!({ "err": err }),
    };
    OUT.with_borrow_mut(|out| {
        *out = answer.to_string().into_bytes();
        ((out.as_ptr() as u64) << 32) | out.len() as u64
    })
}
