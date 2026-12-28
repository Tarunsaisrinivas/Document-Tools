const {
  PDFName,
  PDFArray,
  PDFDict,
  PDFRef,
  PDFRawStream,
  PDFNumber,
} = require("pdf-lib");
const { inflateSync, deflateSync } = require("node:zlib");
const fs = require("node:fs");
const key = PDFName.of;
const lookup = (dict, k) => dict.lookup(key(k));

// Follow all trailer roots, including metadata, links, forms and attachments.
// Don't infer whether a reachable resource is used from a page's visible text.
function prune(context) {
  const pending = Object.values(context.trailerInfo);
  const live = new Set(),
    visited = new Set(),
    dictionaries = [];
  while (pending.length) {
    let obj = pending.pop();
    if (obj instanceof PDFRef) {
      if (live.has(obj)) continue;
      live.add(obj);
      pending.push(context.lookup(obj));
      continue;
    }
    if (obj instanceof PDFRawStream) obj = obj.dict;
    if (!obj || visited.has(obj)) continue;
    visited.add(obj);
    if (obj instanceof PDFDict) {
      dictionaries.push(obj);
      for (const [, value] of obj.entries()) pending.push(value);
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) pending.push(obj.get(i));
    }
  }
  let removed = 0;
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!live.has(ref)) {
      context.delete(ref);
      removed++;
    }
  }
  return { removed, dictionaries };
}

function decoded(stream) {
  if (!(stream instanceof PDFRawStream)) throw Error("Unsupported stream");
  const dict = stream.dict;
  if (dict.has(key("DecodeParms")) || dict.has(key("F")))
    throw Error("Unsupported encoding");
  const bytes = stream.getContents();
  if (!dict.has(key("Filter"))) return Buffer.from(bytes);
  if (String(lookup(dict, "Filter")) !== "/FlateDecode")
    throw Error("Unsupported filter");
  return inflateSync(bytes, { maxOutputLength: 32 * 1024 * 1024 });
}

// Identity-H/V maps each two-byte character directly to a glyph index.
// Take the union across all strings, even in other fonts. Reject ambiguous
// syntax rather than risk deleting a referenced glyph.
function glyphsForPages(doc) {
  const glyphs = new Set([0]);
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    if (!contents) continue;
    const streams =
      contents instanceof PDFArray
        ? contents.asArray().map((item) => doc.context.lookup(item))
        : [contents];
    for (const stream of streams) {
      const text = decoded(stream).toString("latin1");
      if (/[()]|\bBI\b/.test(text)) return null;
      const tokens = text.replace(/%[^\r\n]*/g, "").replace(/<</g, " ");
      const rest = tokens.replace(/<([0-9a-fA-F\s]*)>/g, (_, hex) => {
        const digits = hex.replace(/\s/g, "");
        if (digits.length % 4) throw Error("Ambiguous glyph encoding");
        for (let i = 0; i < digits.length; i += 4)
          glyphs.add(parseInt(digits.slice(i, i + 4), 16));
        return " ";
      });
      if (/[<>]/.test(rest.replace(/>>/g, " "))) return null;
    }
  }
  return glyphs.size > 1 ? glyphs : null;
}

let modulePromise;
async function subset(bytes, glyphs, unhinted = false) {
  if (bytes.readUInt32BE(0) !== 0x10000) return null;
  // Respect TrueType embedding restrictions and avoid variable fonts.
  for (let i = 0; i < bytes.readUInt16BE(4); i++) {
    const pos = 12 + 16 * i;
    const tag = bytes.toString("ascii", pos, pos + 4);
    if (tag === "fvar") return null;
    if (
      tag === "OS/2" &&
      bytes.readUInt16BE(bytes.readUInt32BE(pos + 8) + 8) & 0x302
    )
      return null;
  }
  modulePromise ??= WebAssembly.compile(
    fs.readFileSync(require.resolve("harfbuzzjs/hb-subset.wasm")),
  );
  // Each instance owns its own linear memory, released with the instance.
  const hb = new WebAssembly.Instance(await modulePromise).exports;
  const ptr = hb.malloc(bytes.length);
  if (!ptr) return null;
  new Uint8Array(hb.memory.buffer, ptr, bytes.length).set(bytes);
  const blob = hb.hb_blob_create(ptr, bytes.length, 1, 0, 0);
  const face = hb.hb_face_create(blob, 0);
  const input = hb.hb_subset_input_create_or_fail();
  if (!input || face === hb.hb_face_get_empty()) return null;
  const set = hb.hb_subset_input_glyph_set(input);
  for (const gid of glyphs) hb.hb_set_add(set, gid);
  // RETAIN_GIDS | NOTDEF_OUTLINE. Keep hinting and composite dependencies.
  hb.hb_subset_input_set_flags(
    input,
    hb.hb_subset_input_get_flags(input) | 0x42 | (unhinted ? 1 : 0),
  );
  const output = hb.hb_subset_or_fail(face, input);
  if (!output) return null;
  const result = hb.hb_face_reference_blob(output);
  const length = hb.hb_blob_get_length(result);
  const start = hb.hb_blob_get_data(result, 0);
  return length && start
    ? Buffer.from(new Uint8Array(hb.memory.buffer, start, length))
    : null;
}

async function subsetFonts(doc, dicts) {
  const programs = new Set();
  const eligible = new Set();
  for (const d of dicts) {
    const subtype = String(lookup(d, "Subtype"));
    const annots = lookup(d, "Annots");
    if (annots && (!(annots instanceof PDFArray) || annots.size())) return 0;
    if (
      ["/Form", "/Type3", "/TrueType"].includes(subtype) ||
      ["AcroForm", "PatternType", "CharProcs"].some((k) => d.has(key(k)))
    )
      return 0;
    if (
      subtype === "/Type0" &&
      !["/Identity-H", "/Identity-V"].includes(String(lookup(d, "Encoding")))
    )
      return 0;
    if (subtype === "/CIDFontType2") {
      if (
        d.has(key("CIDToGIDMap")) &&
        String(lookup(d, "CIDToGIDMap")) !== "/Identity"
      )
        return 0;
      const descriptor = lookup(d, "FontDescriptor");
      if (descriptor instanceof PDFDict) eligible.add(descriptor);
    }
    if (d.has(key("FontFile2"))) programs.add(d);
  }
  if (!programs.size || [...programs].some((d) => !eligible.has(d))) return 0;
  const glyphs = glyphsForPages(doc);
  if (!glyphs) return 0;
  let count = 0;
  const done = new Set();
  for (const d of programs) {
    const ref = d.get(key("FontFile2"));
    if (!(ref instanceof PDFRef) || done.has(ref)) continue;
    done.add(ref);
    const stream = doc.context.lookup(ref);
    try {
      const bytes = decoded(stream);
      const smaller = await subset(bytes, glyphs);
      if (!smaller || smaller.length >= bytes.length) continue;
      const zipped = deflateSync(smaller, { level: 9 });
      if (zipped.length >= stream.getContents().length) continue;
      const dict = stream.dict.clone(doc.context);
      dict.set(key("Filter"), key("FlateDecode"));
      dict.set(key("Length1"), PDFNumber.of(smaller.length));
      dict.set(key("Length"), PDFNumber.of(zipped.length));
      doc.context.assign(ref, PDFRawStream.of(dict, zipped));
      count++;
    } catch {
      /* Leave unsupported font programs unchanged. */
    }
  }
  return count;
}
module.exports = { prune, subsetFonts, subset, decoded };
