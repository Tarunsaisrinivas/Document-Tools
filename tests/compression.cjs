const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { deflateSync } = require("node:zlib");
const { PDFDocument, PDFName } = require("pdf-lib");
const { createCanvas } = require("@napi-rs/canvas");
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
