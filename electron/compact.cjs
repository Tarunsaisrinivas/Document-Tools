const { PDFName, PDFNumber, PDFRawStream, PDFDict } = require("pdf-lib");
const { prune, decoded, subset } = require("./pdf-resources.cjs");
const { deflateSync } = require("node:zlib");
const key = PDFName.of;
const get = (d, k) => d?.lookup(key(k));
function replace(ctx, ref, stream, bytes, font = false) {
  const dict = stream.dict.clone(ctx);
  const data = deflateSync(bytes, { level: 9 });
  dict.set(key("Filter"), key("FlateDecode"));
  dict.set(key("Length"), PDFNumber.of(data.length));
  if (font) dict.set(key("Length1"), PDFNumber.of(bytes.length));
  ctx.assign(ref, PDFRawStream.of(dict, data));
}
// Replace uniform masked tiles with a constant-alpha vector fill.
// No sampling: inspect every component and mask value before folding a tile.
function solidTile(stream) {
  const resources = get(stream.dict, "Resources");
  const body = decoded(stream).toString("latin1");
  const images = get(resources, "XObject");
  if (images instanceof PDFDict && images.keys().length && /^q\n/.test(body)) {
    if (
      !/^(q\n[-\d. ]+ cm\n0 0 0 RG 0 0 0 rg\n\/G\d+ gs\n\/X\d+ Do\nQ\n)+$/.test(
        body,
      )
    )
      return null;
    let color = null;
    for (const [, obj] of images.entries()) {
      const image = resources.context.lookup(obj);
      const mask = get(image.dict, "SMask");
      if (
        !mask ||
        String(get(image.dict, "ColorSpace")) !== "/DeviceRGB" ||
        get(image.dict, "Decode") ||
        get(mask.dict, "Decode")
      )
        return null;
      const pixels = decoded(image),
        alpha = decoded(mask);
      if (
        !pixels.every((x) => x === 255) ||
        !alpha.every((x) => x === alpha[0])
      )
        return null;
      if (color !== null && color !== alpha[0]) return null;
      color = alpha[0];
    }
    return color / 255;
  }
  const match = body.match(
    /^\/G(\d+) gs\n\/Pattern CS\/Pattern cs\/(P\d+) SCN\/\2 scn\n[-\d. ]+ re\nf\*\n$/,
  );
  if (!match) return null;
  const shading = get(get(get(resources, "Pattern"), match[2]), "Shading");
  const fn = get(shading, "Function");
  if (!fn) return null;
  const code = decoded(fn).toString("latin1");
  // Only the constant premultiplied white function emitted by Skia.
  const value = code.match(
    /^\{pop\ndup 0 le \{pop (\.\d+) \1 \1 \1 0\} if\ndup dup 0 gt exch 1 le and \{\n0 sub pop \1 \1 \1 \1 \n0\} if\n0 gt \{\1 \1 \1 \1\} if\ndup abs /,
  );
  return value ? Number(value[1]) : null;
}
// Handle the rectangular backdrop + translucent white overlay emitted
// for code panels. Keep the page's existing clip, text and transforms.
function panel(form) {
  const body = decoded(form).toString("latin1");
  const match = body.match(
    /^q\n([-\d. ]+ cm)\n([.\d ]+) RG \2 rg\n\/(G\d+) gs\n([-\d. ]+ re)\nf\n\/Pattern CS\/Pattern cs\/(P\d+) SCN\/\5 scn\n\4\nf\nQ\n/,
  );
  if (!match || get(form.dict, "Matrix") || !get(form.dict, "Group"))
    return null;
  const resources = get(form.dict, "Resources");
  const pattern = get(get(resources, "Pattern"), match[5]);
  if (!pattern?.contents) return null;
  const alpha = solidTile(pattern);
  if (!alpha) return null;
  // The only remaining operations must draw a geometric edge, never text or pictures.
  const edge = body.slice(match[0].length);
  if (
    edge
      .trim()
      .split("\n")
      .some(
        (l) =>
          !/^([-.\d ]+ (m|c|l|re)|h|q|Q|W\*? n|f\*?|\/G\d+ gs|[01] [01] [01] RG [01] [01] [01] rg|\/X\d+ Do)$/.test(
            l,
          ),
      )
  )
    return null;
  for (const [, id] of edge.matchAll(/\/(X\d+) Do/g)) {
    const child = get(get(resources, "XObject"), id);
    if (
      String(get(child.dict, "Subtype")) !== "/Form" ||
      /BT|Do|BI|sh|scn/.test(decoded(child).toString("latin1"))
    )
      return null;
  }
  const color = match[2]
    .split(" ")
    .map((v) => (Number(v) * (1 - alpha) + alpha).toFixed(4))
    .join(" ");
  return "q\n" + match[1] + "\n" + color + " rg\n" + match[4] + "\nf\nQ";
}
async function compact(doc) {
  const ctx = doc.context;
  const { dictionaries } = prune(ctx);
  if (
    get(doc.catalog, "AcroForm") ||
    !dictionaries.some((d) => d.has(key("PatternType")))
  )
    return false;
  let changes = 0;
  for (const page of doc.getPages()) {
    const ref = page.node.get(key("Contents"));
    const stream = ctx.lookup(ref);
    const res = page.node.Resources().clone(ctx);
    page.node.set(key("Resources"), res);
    for (const k of ["XObject", "Pattern", "ExtGState"]) {
      const d = get(res, k);
      if (d instanceof PDFDict) res.set(key(k), d.clone(ctx));
    }
    const x = get(res, "XObject");
    let text = decoded(stream).toString("latin1");
    if (/[()]|\bBI\b/.test(text)) return false;
    if (x instanceof PDFDict) {
      for (const [id, r] of x.entries()) {
        const o = ctx.lookup(r);
        if (String(get(o.dict, "Subtype")) !== "/Form") continue;
        const bg = panel(o);
        if (!bg || !text.includes("\n" + id + " Do\n")) continue;
        changes++;
        text = text.replaceAll("\n" + id + " Do\n", "\n" + bg + "\n");
        if (!text.includes(String(id))) x.delete(id);
      }
    }
    const patterns = get(res, "Pattern");
    if (patterns)
      for (const [id, r] of patterns.entries()) {
        const tile = ctx.lookup(r);
        if (!tile.contents) continue;
        const alpha = solidTile(tile);
        if (!alpha) continue;
        const select = "/Pattern CS/Pattern cs" + id + " SCN" + id + " scn";
        const fill = select + "\n";
        if (!text.includes(fill)) continue;
        const states = get(res, "ExtGState");
        if (!states) continue;
        const label = "Tile" + Math.round(alpha * 100000);
        if (
          states.has(key(label)) &&
          Number(get(get(states, label), "ca")) !== alpha
        )
          continue;
        states.set(key(label), ctx.obj({ Type: "ExtGState", ca: alpha }));
        const parts = text.split(fill);
        const updated = parts.map((part, i) =>
          i
            ? part.replace(
                /^((?:\/G\d+ gs\n|EMC\n|\/\w+ <<\/MCID \d+ >>BDC\n)*)([-.\d ]+ re\nf\*?\n)/,
                (_, ops, rect) =>
                  ops + "q\n/" + label + " gs 1 g\n" + rect + "Q\n",
              )
            : part,
        );
        if (updated.some((part, i) => i && part === parts[i])) continue;
        text = updated.join("");
        if (!text.includes(String(id))) patterns.delete(id);
        changes++;
      }
    // Round only long rounded-rectangle clips in high-resolution device space.
    if (changes && /^0?\.2\d+ 0 0 -0?\.2\d+ /.test(text)) {
      text = text.replace(/^(?:[-\d. ]+ [clm]\n){8,}h\nW\*? n$/gm, (path) =>
        path.replace(/-?\d*\.\d+/g, (v) => String(Math.round(+v))),
      );
    }
    replace(ctx, ref, stream, Buffer.from(text, "latin1"));
  }
  if (!changes) return false;
  // Drop device-specific hints only in compact copies. Keep every glyph ID and outline.
  for (const d of dictionaries) {
    if (!d.has(key("FontFile2"))) continue;
    const ref = d.get(key("FontFile2")),
      stream = ctx.lookup(ref);
    if (!(stream instanceof PDFRawStream)) continue;
    const bytes = decoded(stream);
    for (let i = 0; i < bytes.readUInt16BE(4); i++) {
      const pos = 12 + 16 * i;
      if (bytes.toString("ascii", pos, pos + 4) !== "maxp") continue;
      const count = bytes.readUInt16BE(bytes.readUInt32BE(pos + 8) + 4);
      const out = await subset(
        bytes,
        Array.from({ length: count }, (_, i) => i),
        true,
      );
      if (out && out.length < bytes.length)
        replace(ctx, ref, stream, out, true);
    }
  }
  prune(ctx);
  return true;
}
// Fail closed if any page's strings, geometry or link destinations changed.
async function sameText(original, candidate) {
  const canvas = require("@napi-rs/canvas");
  for (const k of ["DOMMatrix", "ImageData", "Path2D"])
    globalThis[k] ??= canvas[k];
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  async function fingerprint(bytes) {
    const task = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      useSystemFonts: false,
      isEvalSupported: false,
      verbosity: 0,
    });
    try {
      const pdf = await task.promise;
      const result = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const p = await pdf.getPage(i);
        const text = await p.getTextContent();
        const links = await p.getAnnotations();
        result.push([
          p.view,
          p.rotate,
          text.items.map((t) => [t.str, t.transform, t.width, t.height]),
          links.map((a) => [a.subtype, a.url, a.dest, a.rect]),
        ]);
        p.cleanup();
      }
      return JSON.stringify(result);
    } finally {
      await task.destroy();
    }
  }
  return (await fingerprint(original)) === (await fingerprint(candidate));
}
module.exports = { compact, sameText };
