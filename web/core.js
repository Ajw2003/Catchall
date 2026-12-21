// The bridge to the Rust core: JSON in, JSON out.
const { instance } = await WebAssembly.instantiateStreaming(fetch('catchall.wasm'));
const { memory, alloc, call } = instance.exports;

export function core(op, args = {}) {
  const input = new TextEncoder().encode(JSON.stringify({ op, ...args }));
  const ptr = alloc(input.length);
  new Uint8Array(memory.buffer, ptr, input.length).set(input);
  const out = BigInt.asUintN(64, call(ptr, input.length));
  const bytes = new Uint8Array(memory.buffer, Number(out >> 32n), Number(out & 0xffffffffn));
  const answer = JSON.parse(new TextDecoder().decode(bytes));
  if ('err' in answer) throw new Error(answer.err);
  return answer.ok;
}
