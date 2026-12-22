// Minimal XZ (single LZMA2 filter) decoder for subtitle attachments. Workers cannot compile
// WebAssembly from bytes at runtime, and DecompressionStream has no XZ.
const MAGIC = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00];
const isStream = (input, at) => MAGIC.every((byte, i) => input[at + i] === byte);

export function unxz(input, maxSize) {
  if (input.length < 32 || !isStream(input, 0)) throw Error("invalid_xz");
  // Grown on demand: most subtitles are far below the ceiling.
  const out = { bytes: new Uint8Array(Math.min(maxSize, Math.max(65536, input.length * 8))), size: 0, max: maxSize };
  for (let at = 0; ;) {
    at = stream(input, at, out);
    while (at < input.length && input[at] === 0) at++; // stream padding
    if (at === input.length) return out.bytes.subarray(0, out.size);
    if (!isStream(input, at)) throw Error("invalid_xz");
  }
}

// Makes space for output up to `end`, keeping what is already decoded.
function room(out, end) {
  if (end > out.max) throw Error("too_large");
  if (end > out.bytes.length) {
    const next = new Uint8Array(Math.min(out.max, Math.max(end, out.bytes.length * 2)));
    next.set(out.bytes.subarray(0, out.size));
    out.bytes = next;
  }
  return out.bytes;
}

// Decodes one stream and returns the offset just past its footer.
function stream(input, begin, out) {
  const checkSize = [0, 4, 4, 4, 8, 8, 8, 16, 16, 16, 32, 32, 32, 64, 64, 64][input[begin + 7] & 15];
  let pos = begin + 12;
  while (input[pos]) { // a zero header size marks the index: no more blocks
    const start = pos, headerSize = (input[pos] + 1) * 4, flags = input[pos + 1];
    if (flags & 3) throw Error("unsupported_xz");
    let at = pos + 2;
    for (let field = 0; field < (flags >> 6 & 1) + (flags >> 7); field++) while (input[at++] & 0x80);
    if (input[at] !== 0x21) throw Error("unsupported_xz");
    pos = lzma2(input, start + headerSize, out);
    while ((pos - start) % 4) pos++;
    pos += checkSize;
    if (pos >= input.length) throw Error("invalid_xz");
  }
  if (input[pos] !== 0) throw Error("invalid_xz");
  // Index: a zero byte, a record count, two sizes per record, padding, CRC32. Then a 12-byte footer.
  let at = pos + 1;
  const number = () => {
    let value = 0, scale = 1, byte;
    do {
      if (at >= input.length) throw Error("invalid_xz");
      byte = input[at++]; value += (byte & 0x7f) * scale; scale *= 128;
    } while (byte & 0x80);
    return value;
  };
  for (let records = number() * 2; records > 0; records--) number();
  while ((at - pos) % 4) at++;
  at += 16;
  if (at > input.length || input[at - 2] !== 0x59 || input[at - 1] !== 0x5a) throw Error("invalid_xz"); // "YZ"
  return at;
}

function lzma2(input, pos, out) {
  let buf = out.bytes;
  let size = out.size, dictStart = size;
  let lc = 0, lpMask = 0, pbMask = 0, probs = null, state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0;
  let code = 0, range = 0, at = 0, limit = 0;

  function normalize() {
    if (range < 0x1000000) {
      // A chunk never needs bytes past its stated size; inventing them would expand damaged input.
      if (at >= limit) throw Error("invalid_xz");
      range = (range * 256) >>> 0; code = (code * 256 + input[at++]) >>> 0;
    }
  }
  function bit(table, i) {
    const p = table[i], bound = (range >>> 11) * p;
    let value = 0;
    if (code < bound) { range = bound; table[i] = p + ((2048 - p) >> 5); }
    else { range -= bound; code -= bound; table[i] = p - (p >> 5); value = 1; }
    normalize();
    return value;
  }
  function tree(table, offset, bits) {
    let m = 1;
    for (let i = 0; i < bits; i++) m = (m << 1) | bit(table, offset + m);
    return m - (1 << bits);
  }
  function reverseTree(table, offset, bits) {
    let m = 1, value = 0;
    for (let i = 0; i < bits; i++) { const b = bit(table, offset + m); m = (m << 1) | b; value |= b << i; }
    return value;
  }
  const table = n => new Uint16Array(n).fill(1024);
  const lengthCoder = () => ({ choice: table(2), low: table(128), mid: table(128), high: table(256) });
  function length(coder, posState) {
    if (!bit(coder.choice, 0)) return tree(coder.low, posState * 8, 3);
    if (!bit(coder.choice, 1)) return 8 + tree(coder.mid, posState * 8, 3);
    return 16 + tree(coder.high, 0, 8);
  }
  function reset() {
    state = rep0 = rep1 = rep2 = rep3 = 0;
    probs = { isMatch: table(192), isRep: table(12), isG0: table(12), isG1: table(12), isG2: table(12),
      isLong: table(192), slot: table(256), special: table(115), align: table(16),
      len: lengthCoder(), repLen: lengthCoder(), literal: table(0x300 << 4) };
  }

  for (;;) {
    const control = input[pos++];
    if (control === 0) { out.size = size; return pos; }
    if (control === undefined || (control > 2 && control < 0x80)) throw Error("invalid_xz");
    if (control < 3) { // stored chunk
      if (control === 1) dictStart = size;
      const count = ((input[pos] << 8) | input[pos + 1]) + 1;
      pos += 2;
      if (pos + count > input.length) throw Error("invalid_xz");
      out.size = size;
      buf = room(out, size + count);
      buf.set(input.subarray(pos, pos + count), size);
      size += count; pos += count;
      continue;
    }
    const end = size + (((control & 31) << 16) | (input[pos] << 8) | input[pos + 1]) + 1;
    const packed = ((input[pos + 2] << 8) | input[pos + 3]) + 1;
    pos += 4;
    out.size = size;
    buf = room(out, end);
    const mode = (control - 0x80) >> 5;
    if (mode >= 2) {
      const props = input[pos++];
      lc = props % 9;
      const lp = Math.floor(props / 9) % 5, pb = Math.floor(props / 45);
      if (lc + lp > 4 || pb > 4) throw Error("invalid_xz");
      lpMask = (1 << lp) - 1; pbMask = (1 << pb) - 1;
    }
    if (mode >= 1) reset();
    if (mode === 3) dictStart = size;
    if (!probs || packed < 5 || input[pos] !== 0 || pos + packed > input.length) throw Error("invalid_xz");
    code = ((input[pos + 1] << 24) | (input[pos + 2] << 16) | (input[pos + 3] << 8) | input[pos + 4]) >>> 0;
    range = 0xffffffff;
    at = pos + 5;
    limit = pos + packed;
    while (size < end) {
      const posState = (size - dictStart) & pbMask;
      if (!bit(probs.isMatch, (state << 4) + posState)) {
        const previous = size > dictStart ? buf[size - 1] : 0;
        const base = 0x300 * ((((size - dictStart) & lpMask) << lc) + (previous >> (8 - lc)));
        let symbol = 1;
        if (state >= 7) {
          let match = buf[size - rep0 - 1];
          while (symbol < 0x100) {
            const matchBit = (match >> 7) & 1;
            match <<= 1;
            const b = bit(probs.literal, base + ((1 + matchBit) << 8) + symbol);
            symbol = (symbol << 1) | b;
            if (matchBit !== b) break;
          }
        }
        while (symbol < 0x100) symbol = (symbol << 1) | bit(probs.literal, base + symbol);
        buf[size++] = symbol & 255;
        state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
        continue;
      }
      let count;
      if (!bit(probs.isRep, state)) {
        rep3 = rep2; rep2 = rep1; rep1 = rep0;
        count = length(probs.len, posState);
        state = state < 7 ? 7 : 10;
        const slot = tree(probs.slot, Math.min(count, 3) * 64, 6);
        rep0 = slot;
        if (slot >= 4) {
          const direct = (slot >> 1) - 1;
          rep0 = (2 | (slot & 1)) * Math.pow(2, direct);
          if (slot < 14) rep0 += reverseTree(probs.special, rep0 - slot, direct);
          else {
            let value = 0;
            for (let i = direct - 4; i > 0; i--) {
              range >>>= 1;
              const b = code >= range ? 1 : 0;
              if (b) code -= range;
              normalize();
              value = value * 2 + b;
            }
            rep0 += value * 16 + reverseTree(probs.align, 0, 4);
          }
        }
      } else {
        if (!bit(probs.isG0, state)) {
          if (!bit(probs.isLong, (state << 4) + posState)) {
            if (rep0 >= size - dictStart) throw Error("invalid_xz");
            buf[size] = buf[size - rep0 - 1]; size++;
            state = state < 7 ? 9 : 11;
            continue;
          }
        } else {
          let distance;
          if (!bit(probs.isG1, state)) distance = rep1;
          else {
            if (!bit(probs.isG2, state)) distance = rep2;
            else { distance = rep3; rep3 = rep2; }
            rep2 = rep1;
          }
          rep1 = rep0; rep0 = distance;
        }
        count = length(probs.repLen, posState);
        state = state < 7 ? 8 : 11;
      }
      count += 2;
      if (rep0 >= size - dictStart || size + count > end) throw Error("invalid_xz");
      for (let i = 0; i < count; i++, size++) buf[size] = buf[size - rep0 - 1];
    }
    pos += packed;
  }
}
