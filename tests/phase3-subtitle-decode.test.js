import test from "node:test";
import assert from "node:assert/strict";
import { assToVtt } from "../video-lab-subtitle-ass.js";
import { unxz } from "../video-lab-xz.js";

const ASS = "[Events]\nformat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
  + "Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello, you\n"
  + "dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Again\n";

test("a BOM does not hide the ASS sections", () => {
  assert.equal(assToVtt("\ufeff" + ASS).dialogue, 2);
});

test("an arrow in ASS dialogue cannot end its WebVTT cue", () => {
  const { vtt } = assToVtt(ASS.replace("Hello, you", "left --> right"));
  assert.equal(vtt.match(/-->/g).length, 2);
  assert.match(vtt, /left → right/);
});

const streamBytes = base64 => Uint8Array.from(Buffer.from(base64, "base64"));
test("XZ rejects data read past a chunk, decodes every stream and grows its buffer", () => {
  // An LZMA chunk that claims 2 MiB from five bytes: the decoder used to invent the rest as zeros.
  const crafted = Uint8Array.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0, 0, 0, 0, 0, 0, 0,
    2, 0, 0x21, 1, 0x16, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0, 4, 0x5d, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.throws(() => unxz(crafted, 4 * 1024 * 1024), /invalid_xz/);
  const two = streamBytes("/Td6WFoAAATm1rRGAgAhARYAAAB0L+WjAQAFSGVsbG8gAAAA4ryTPgnXsL4AAR4GwS+kHR+2830BAAAAAARZWgAAAAD9N3pYWgAAAWki3jYCACEBFgAAAHQv5aMBAARXb3JsZAAAAABHPrb7AAEZBbzo7MuQQpkNAQAAAAABWVo=");
  assert.equal(new TextDecoder().decode(unxz(two, 4096)), "Hello World");
  const big = streamBytes("/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj5SB/AJJdACIaSCbuAuQZGifRedJyQBF/U3ufwp+xfHOWTW6XNVicH3m7cxfMfPIsRunz7g9CKm84BEghl0VmiHExG1vDpklbQPKp+ro3HA85T3VRuH5t6tirR74AvLp9crPJ/k0v4aP8lIfL5VONMBUyHY3nRvCH/5igzvPNwBh0DGKEfVpRYpJ0SVzEbbKS56DIy+/cngAAAAAAF/ffLfbFXccAAa4BgMEUAOoQuY6xxGf7AgAAAAAEWVo=");
  const out = unxz(big, 4 * 1024 * 1024);
  assert.equal(new TextDecoder().decode(out), "Dialogue line that repeats. ".repeat(12000));
  assert.ok(out.buffer.byteLength < 1024 * 1024, "a small file does not hold the 4 MiB ceiling");
  assert.throws(() => unxz(big, 1000), /too_large/);
  // Cut anywhere, or followed by anything but padding, it is damaged: no partial subtitle.
  for (let length = 0; length < big.length; length++)
    assert.throws(() => unxz(big.subarray(0, length), 4 * 1024 * 1024), /invalid_xz/, "cut at " + length);
  const tail = extra => Uint8Array.from([...big, ...extra]);
  assert.throws(() => unxz(tail([1, 2, 3, 4]), 4 * 1024 * 1024), /invalid_xz/);
  assert.equal(unxz(tail([0, 0, 0, 0]), 4 * 1024 * 1024).length, out.length);
});
