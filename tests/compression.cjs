const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { deflateSync } = require("node:zlib");
const { PDFDocument, PDFName } = require("pdf-lib");
const {
  createCanvas,
  DOMMatrix,
  ImageData,
  Path2D,
} = require("@napi-rs/canvas");
globalThis.DOMMatrix ??= DOMMatrix;
globalThis.ImageData ??= ImageData;
globalThis.Path2D ??= Path2D;
const { compressPdf } = require("../electron/compression.cjs");

async function check(t, doc, mode, target) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "docutools-"));
  const file = path.join(dir, "sample.pdf");
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const input = Buffer.from(await doc.save());
  await fs.writeFile(file, input);
  const r = await compressPdf(file, { mode, target });
  console.log(
    "SIZE",
    t.name,
    input.length,
    r.bytes.length,
    r.reduction.toFixed(1),
    r.method,
  );
  assert.deepEqual(await fs.readFile(file), input);
  assert.equal(r.bytes.length, r.compressedSize);
  assert.ok(r.compressedSize <= input.length);
  assert.equal(
    (await PDFDocument.load(r.bytes)).getPageCount(),
    doc.getPageCount(),
  );
  assert.equal(r.targetAchieved, r.reduction >= target);
  return r;
}

test("raw vector streams", async (t) => {
  const doc = await PDFDocument.create();
  const p = doc.addPage();
  const cmds = "0 0 20 20 re f\n".repeat(10000);
  p.node.set(
    PDFName.of("Contents"),
    doc.context.register(doc.context.stream(cmds)),
  );
  const r = await check(t, doc, "lossless", 80);
  assert.ok(r.targetAchieved && r.qualityPreserved);
  const saved = await PDFDocument.load(r.bytes);
  assert.equal(
    require("node:zlib")
      .inflateSync(saved.getPage(0).node.Contents().getContents())
      .toString(),
    cmds,
  );
});

function scan() {
  const w = 1000,
    h = 800;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  const data = ctx.createImageData(w, h);
  let seed = 7;
  for (let i = 0; i < w * h; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data.data.set(
      [130 + (seed % 80), 180 + ((seed >>> 8) % 60), 220, 255],
      4 * i,
    );
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

test("PNG predictor with searchable text", async (t) => {
  const doc = await PDFDocument.create();
  const p = doc.addPage([500, 450]);
  const pixels = scan().data();
  const rows = Buffer.alloc(3001 * 800);
  for (let y = 0; y < 800; y++) {
    rows[y * 3001] = 1;
    for (let x = 0; x < 3000; x++) {
      const i = y * 4000 + Math.floor(x / 3) * 4 + (x % 3);
      rows[y * 3001 + x + 1] = pixels[i] - (x < 3 ? 0 : pixels[i - 4]);
    }
  }
  const stream = doc.context.stream(deflateSync(rows), {
    Type: "XObject",
    Subtype: "Image",
    Width: 1000,
    Height: 800,
    ColorSpace: "DeviceRGB",
    BitsPerComponent: 8,
    Filter: "FlateDecode",
    DecodeParms: {
      Predictor: 15,
      Columns: 1000,
      Colors: 3,
      BitsPerComponent: 8,
    },
  });
  const key = p.node.newXObject("Scan", doc.context.register(stream));
  p.node.addContentStream(
    doc.context.register(
      doc.context.flateStream("q 500 0 0 400 0 0 cm " + key + " Do Q\n"),
    ),
  );
  p.drawText("Searchable title", { x: 10, y: 415 });
  const r = await check(t, doc, "recommended", 50);
  assert.ok(r.targetAchieved && !r.rasterized);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(r.bytes),
    useSystemFonts: false,
    standardFontDataUrl:
      path.join(
        path.dirname(require.resolve("pdfjs-dist/package.json")),
        "standard_fonts",
      ) + path.sep,
  }).promise;
  try {
    const page = await pdf.getPage(1);
    assert.equal(
      (await page.getTextContent()).items[0].str,
      "Searchable title",
    );
    const ctx = createCanvas(500, 450).getContext("2d");
    await page.render({
      canvasContext: ctx,
      viewport: page.getViewport({ scale: 1 }),
    }).promise;
    const title = ctx.getImageData(0, 0, 250, 48).data;
    assert.ok(
      title.filter((v) => v < 80).length > 500,
      "title should be visible",
    );
    const [red, green, blue] = ctx.getImageData(250, 250, 1, 1).data;
    assert.ok(red > 105 && red < 220 && green > 150 && blue > 170);
  } finally {
    await pdf.destroy();
  }
});

test("repeated JPEG", async (t) => {
  const doc = await PDFDocument.create();
  const jpeg = await scan().encode("jpeg", 80);
  for (let i = 0; i < 5; i++) doc.addPage().drawImage(await doc.embedJpg(jpeg));
  const r = await check(t, doc, "lossless", 70);
  const saved = await PDFDocument.load(r.bytes);
  for (const p of saved.getPages()) {
    const images = p.node.Resources().lookup(PDFName.of("XObject"));
    const embedded = images.lookup(images.keys()[0]);
    assert.equal(Buffer.compare(embedded.getContents(), jpeg), 0);
  }
  assert.ok(r.targetAchieved && r.qualityPreserved);
});

test("high target JPEG", async (t) => {
  const doc = await PDFDocument.create();
  doc
    .addPage([500, 400])
    .drawImage(await doc.embedJpg(await scan().encode("jpeg", 80)), {
      width: 500,
      height: 400,
    });
  const r = await check(t, doc, "custom", 90);
  assert.ok(r.targetAchieved);
});

test("signed original retained", async (t) => {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.catalog.set(PDFName.of("Example"), doc.context.obj({ Type: "Sig" }));
  const r = await check(t, doc, "extreme", 75);
  assert.equal(r.savedBytes, 0);
  assert.match(r.method, /signature/);
});

test("tiny text PDF reports unreachable target", async (t) => {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Small document");
  const r = await check(t, doc, "custom", 95);
  assert.equal(r.targetAchieved, false);
  assert.equal(r.rasterized, false);
});

for (const mixed of [false, true]) {
  test(
    mixed ? "strong preserves mixed page text" : "custom preserves dense text",
    async (t) => {
      const doc = await PDFDocument.create();
      const page = doc.addPage([300, 350]);
      if (mixed) {
        const jpeg = await scan().encode("jpeg", 80);
        page.drawImage(await doc.embedJpg(jpeg), { width: 100, height: 80 });
      }
      // Dense vector text makes a flattened page smaller than the original.
      let seed = 42;
      for (let row = 0; row < 100; row++) {
        const line = Array.from({ length: 140 }, () => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return String.fromCharCode(65 + ((seed >>> 16) % 26));
        }).join("");
        page.drawText(line, { x: 5, y: 345 - row * 2.5, size: 2 });
      }
      const commands = async (bytes) => {
        const pdf = await PDFDocument.load(bytes);
        const contents = pdf.getPage(0).node.Contents();
        return contents
          .asArray()
          .map((_, i) =>
            require("node:zlib").inflateSync(contents.lookup(i).getContents()),
          );
      };
      const before = await commands(await doc.save());
      const r = await check(t, doc, mixed ? "extreme" : "custom", 95);
      assert.equal(r.hasImages, mixed);
      assert.equal(r.rasterized, false);
      assert.equal(r.targetAchieved, false);
      assert.equal(r.optimizedImages, mixed ? 1 : 0);
      assert.deepEqual(await commands(r.bytes), before);
    },
  );
}

// Full, unsubsetted TrueType program embedded in a CID font.
async function fontDocument(copies = 1) {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const font = await fs.readFile(
    path.join(
      path.dirname(require.resolve("pdfjs-dist/package.json")),
      "standard_fonts",
      "LiberationSans-Regular.ttf",
    ),
  );
  for (let i = 0; i < copies; i++) {
    const file = ctx.register(ctx.flateStream(font, { Length1: font.length }));
    const descriptor = ctx.register(
      ctx.obj({
        Type: "FontDescriptor",
        FontName: "LiberationSans",
        Flags: 32,
        FontBBox: [-544, -303, 1301, 980],
        ItalicAngle: 0,
        Ascent: 905,
        Descent: -212,
        CapHeight: 688,
        StemV: 80,
        FontFile2: file,
      }),
    );
    const cid = ctx.register(
      ctx.obj({
        Type: "Font",
        Subtype: "CIDFontType2",
        BaseFont: "LiberationSans",
        CIDSystemInfo: {
          Registry: require("pdf-lib").PDFString.of("Adobe"),
          Ordering: require("pdf-lib").PDFString.of("Identity"),
          Supplement: 0,
        },
        FontDescriptor: descriptor,
        CIDToGIDMap: "Identity",
        DW: 700,
      }),
    );
    const cmap = ctx.register(
      ctx.flateStream(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def /CMapType 2 def
1 begincodespacerange <0000> <FFFF> endcodespacerange
1 beginbfrange <0024> <003D> <0041> endbfrange
endcmap CMapName currentdict /CMap defineresource pop end end`),
    );
    const type0 = ctx.register(
      ctx.obj({
        Type: "Font",
        Subtype: "Type0",
        BaseFont: "LiberationSans",
        Encoding: "Identity-H",
        DescendantFonts: [cid],
        ToUnicode: cmap,
      }),
    );
    const p = doc.addPage([300, 110]);
    p.node.set(PDFName.of("Resources"), ctx.obj({ Font: { F0: type0 } }));
    const hex = Buffer.from("QUALITY").reduce(
      (s, c) => s + (c - 29).toString(16).padStart(4, "0"),
      "",
    );
    p.node.addContentStream(
      ctx.register(
        ctx.flateStream("BT /F0 30 Tf 25 50 Td <" + hex + "> Tj ET"),
      ),
    );
  }
  return doc;
}

async function renderText(bytes) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: false,
    isEvalSupported: false,
  }).promise;
  try {
    const page = await pdf.getPage(1);
    const canvas = createCanvas(600, 220);
    await page.render({
      canvasContext: canvas.getContext("2d"),
      viewport: page.getViewport({ scale: 2 }),
    }).promise;
    assert.equal(
      (await page.getTextContent()).items.map((t) => t.str).join(""),
      "QUALITY",
    );
    const pixels = canvas.data();
    assert.ok(pixels.filter((b) => b < 100).length > 2000);
    return Buffer.from(pixels);
  } finally {
    await pdf.destroy();
  }
}

test("75% target on text-only full font preserves all rendered pixels", async (t) => {
  const doc = await fontDocument();
  const before = await renderText(await doc.save());
  const result = await check(t, doc, "extreme", 75);
  assert.equal(result.subsetFonts, 1);
  assert.ok(result.targetAchieved && !result.rasterized && !result.hasImages);
  assert.deepEqual(await renderText(result.bytes), before);
});

test("merge duplicated font programs and Unicode maps", async (t) => {
  const doc = await fontDocument(2);
  const result = await check(t, doc, "lossless", 75);
  assert.ok(result.mergedResources >= 2);
  assert.ok(result.targetAchieved);
});

test("discard unreachable streams while preserving attachments", async (t) => {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Keep this page");
  await doc.attach(Buffer.from("attached text"), "note.txt");
  doc.context.register(doc.context.stream(Buffer.alloc(500000, 17)));
  const r = await check(t, doc, "extreme", 75);
  assert.ok(r.targetAchieved && r.removedObjects >= 1);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(r.bytes) })
    .promise;
  try {
    const files = await pdf.getAttachments();
    assert.equal(
      Buffer.from(Object.values(files)[0].content).toString(),
      "attached text",
    );
  } finally {
    await pdf.destroy();
  }
});

test("75% on full font plus JPEG keeps identical text pixels", async (t) => {
  const doc = await fontDocument();
  const jpeg = await scan().encode("jpeg", 94);
  doc
    .addPage([500, 400])
    .drawImage(await doc.embedJpg(jpeg), { width: 500, height: 400 });
  const before = await renderText(await doc.save());
  const r = await check(t, doc, "extreme", 75);
  assert.equal(r.subsetFonts, 1);
  assert.equal(r.optimizedImages, 1);
  assert.ok(r.targetAchieved && !r.rasterized);
  assert.deepEqual(await renderText(r.bytes), before);
});

test("interactive document retains full font for future edits", async (t) => {
  const doc = await fontDocument();
  doc.getForm().createTextField("Name");
  const r = await check(t, doc, "extreme", 75);
  assert.ok(!r.subsetFonts);
  const after = await PDFDocument.load(r.bytes);
  assert.ok(after.getForm().getTextField("Name"));
  const embedded = after.context
    .enumerateIndirectObjects()
    .find(
      ([, o]) =>
        o instanceof require("pdf-lib").PDFDict &&
        o.has(PDFName.of("FontFile2")),
    );
  const program = embedded[1].lookup(PDFName.of("FontFile2"));
  assert.deepEqual(
    require("node:zlib").inflateSync(program.getContents()),
    await fs.readFile(
      path.join(
        path.dirname(require.resolve("pdfjs-dist/package.json")),
        "standard_fonts",
        "LiberationSans-Regular.ttf",
      ),
    ),
  );
});

test("ICC RGB JPEG is recompressed with its original profile", async (t) => {
  const doc = await PDFDocument.create();
  const jpg = await doc.embedJpg(await scan().encode("jpeg", 94));
  doc.addPage().drawImage(jpg, { width: 500, height: 400 });
  await doc.flush();
  const icc = doc.context.register(
    doc.context.stream(Buffer.alloc(128), { N: 3 }),
  );
  doc.context
    .lookup(jpg.ref)
    .dict.set(PDFName.of("ColorSpace"), doc.context.obj(["ICCBased", icc]));
  const r = await check(t, doc, "extreme", 75);
  assert.ok(r.targetAchieved && r.optimizedImages === 1);
  const output = await PDFDocument.load(r.bytes);
  const cs = output.context
    .lookup(jpg.ref)
    .dict.lookup(PDFName.of("ColorSpace"));
  assert.equal(String(cs.lookup(0)), "/ICCBased");
  assert.equal(String(cs.lookup(1).dict.lookup(PDFName.of("N"))), "3");
});

test("compact layout comparison catches a changed character", async () => {
  const { sameText } = require("../electron/compact.cjs");
  const sample = async (text) => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText(text);
    return doc.save();
  };
  const before = await sample("AB");
  assert.equal(await sameText(before, await sample("AC")), false);
  assert.equal(await sameText(before, before), true);
});

test(
  "local 75% target with selectable text and links",
  { skip: !process.env.DOCUTOOLS_TEST_PDF },
  async () => {
    const file = process.env.DOCUTOOLS_TEST_PDF;
    const before = await fs.readFile(file);
    const r = await compressPdf(file, { mode: "extreme", target: 75 });
    assert.ok(r.targetAchieved && r.bytes.length <= before.length / 4);
    assert.ok(!r.rasterized);
    assert.ok(
      await require("../electron/compact.cjs").sameText(before, r.bytes),
    );
    assert.deepEqual(await fs.readFile(file), before);
  },
);
