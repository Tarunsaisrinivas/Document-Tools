const { resolveEngine } = require("./engines/engine-resolver.cjs");
const fs = require("node:fs/promises"),
    path = require("node:path"),
    os = require("node:os");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
const { PDFDocument, degrees, rgb, StandardFonts } = require("pdf-lib");
const Excel = require("exceljs");
const { Document, Packer, Paragraph, Table, TableRow, TableCell } = require(
    "docx",
);
const { BrowserWindow } = require("electron");
const { pathToFileURL } = require("node:url");
const extensions = {
    excelPdf: ["xlsx"],
    excelWord: ["xlsx"],
    wordPdf: ["docx"],
    pdfWord: ["pdf"],
    pdfExcel: ["pdf"],
    pptPdf: ["pptx"],
    csvExcel: ["csv"],
    htmlPdf: ["html", "htm"],
    textPdf: ["txt"],
    merge: ["pdf"],
    split: ["pdf"],
    compress: ["pdf"],
    unlock: ["pdf"],
    protect: ["pdf"],
    rotate: ["pdf"],
    watermark: ["pdf"],
};
const esc = (s) =>
    s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
async function command(bin, args) {
    try {
        await run(bin, args, {
            timeout: 180000,
            windowsHide: true,
            maxBuffer: 1024 * 1024,
        });
    } catch (e) {
        throw Error(
            e.code === "ENOENT"
                ? `Missing local engine: ${bin}`
                : `Conversion engine failed (${bin}). Check input and engine installation.`,
        );
    }
}
async function pdfRows(file) {
    // Initialize PDF.js here independently of the compression engine.
    const { DOMMatrix, ImageData, Path2D } = require("@napi-rs/canvas");
    globalThis.DOMMatrix ??= DOMMatrix;
    globalThis.ImageData ??= ImageData;
    globalThis.Path2D ??= Path2D;
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await pdfjs.getDocument({
        data: new Uint8Array(await fs.readFile(file)),
        useSystemFonts: true,
        isEvalSupported: false,
    }).promise;
    try {
        const pages = [];
        for (let i = 1; i <= doc.numPages; i++) {
            const p = await doc.getPage(i);
            const t = await p.getTextContent();
            const rows = new Map();
            for (const item of t.items) {
                if (!item.str) continue;
                const y = Math.round(item.transform[5] / 3) * 3;
                if (!rows.has(y)) rows.set(y, []);
                rows.get(y).push({ x: item.transform[4], s: item.str });
            }
            pages.push(
                [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, v]) =>
                    v.sort((a, b) => a.x - b.x).map((x) => x.s)
                ),
            );
        }
        if (!pages.some((p) => p.length)) {
            throw Error("No extractable text. Scanned PDFs require OCR.");
        }
        return pages;
    } finally {
        await doc.destroy();
    }
}
async function convert(r, files, out) {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "docutools-"));
    const f = files[0], target = path.join(tmp, "result" + path.extname(out));
    try {
        switch (r.tool) {
            case "excelPdf":
            case "wordPdf":
            case "pptPdf": {
                const { officeHtml, printHtml } = require("./office.cjs");
                await printHtml(await officeHtml(r.tool, f), target, tmp);
                break;
            }
            case "csvExcel": {
                const w = new Excel.Workbook();
                await w.csv.readFile(f);
                await w.xlsx.writeFile(target);
                break;
            }
            case "excelWord": {
                const w = new Excel.Workbook();
                await w.xlsx.readFile(f);
                const children = [];
                for (const s of w.worksheets) {
                    children.push(new Paragraph(s.name));
                    const rows = [];
                    s.eachRow((row) => {
                        rows.push(
                            new TableRow({
                                children: Array.from({
                                    length: Math.max(1, s.columnCount),
                                }, (_, i) =>
                                    new TableCell({
                                        children: [
                                            new Paragraph(
                                                row.getCell(i + 1).text,
                                            ),
                                        ],
                                    })),
                            }),
                        );
                    });
                    if (rows.length) children.push(new Table({ rows }));
                }
                await fs.writeFile(
                    target,
                    await Packer.toBuffer(
                        new Document({ sections: [{ children }] }),
                    ),
                );
                break;
            }
            case "pdfWord":
            case "pdfExcel": {
                const pages = await pdfRows(f);
                if (r.tool === "pdfWord") {
                    await fs.writeFile(
                        target,
                        await Packer.toBuffer(
                            new Document({
                                sections: pages.map((rows) => ({
                                    children: rows.map((row) =>
                                        new Paragraph(row.join(" "))
                                    ),
                                })),
                            }),
                        ),
                    );
                } else {
                    const w = new Excel.Workbook();
                    pages.forEach((rows, i) => {
                        const s = w.addWorksheet("Page " + (i + 1));
                        rows.forEach((row) => s.addRow(row));
                    });
                    await w.xlsx.writeFile(target);
                }
                break;
            }
            case "htmlPdf":
            case "textPdf": {
                const raw = await fs.readFile(f, "utf8");
                const html = r.tool === "textPdf"
                    ? `<pre style="white-space:pre-wrap">${esc(raw)}</pre>`
                    : raw;
                const p = path.join(tmp, "print.html");
                await fs.writeFile(
                    p,
                    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">${html}`,
                );
                const w = new BrowserWindow({
                    show: false,
                    webPreferences: {
                        javascript: false,
                        sandbox: true,
                        contextIsolation: true,
                        nodeIntegration: false,
                        partition: "print-" + path.basename(tmp),
                    },
                });
                try {
                    w.webContents.session.webRequest.onBeforeRequest((d, cb) =>
                        cb({
                            cancel: !d.url.startsWith("data:") &&
                                d.url !== pathToFileURL(p).href,
                        })
                    );
                    w.webContents.setWindowOpenHandler(() => ({
                        action: "deny",
                    }));
                    await w.loadFile(p);
                    await fs.writeFile(
                        target,
                        await w.webContents.printToPDF({
                            printBackground: true,
                            pageSize: "A4",
                        }),
                    );
                } finally {
                    w.destroy();
                }
                break;
            }
            case "compress": {
                const d = await PDFDocument.load(await fs.readFile(f));
                const bytes = await d.save({ useObjectStreams: true });
                const original = await fs.readFile(f);
                await fs.writeFile(
                    target,
                    bytes.length < original.length ? bytes : original,
                );
                break;
            }
            case "unlock":
            case "protect": {
                const pw = String(r.option || "");
                if (!pw || pw.includes("\n") || pw.includes("\r")) {
                    throw Error("Enter a valid password");
                }
                const bin = resolveEngine("qpdf");
                if (r.tool === "unlock") {
                    const pf = path.join(tmp, "password");
                    await fs.writeFile(pf, pw + "\n", { mode: 0o600 });
                    await command(bin, [
                        "--password-file=" + pf,
                        "--decrypt",
                        f,
                        target,
                    ]);
                } else {await command(bin, [
                        "--encrypt",
                        pw,
                        pw,
                        "256",
                        "--",
                        f,
                        target,
                    ]);}
                break;
            }
            default: {
                const doc = r.tool === "merge" || r.tool === "split"
                    ? await PDFDocument.create()
                    : await PDFDocument.load(await fs.readFile(f));
                if (r.tool === "merge") {
                    for (const file of files) {
                        const src = await PDFDocument.load(
                            await fs.readFile(file),
                        );
                        for (
                            const page of await doc.copyPages(
                                src,
                                src.getPageIndices(),
                            )
                        ) doc.addPage(page);
                    }
                } else if (r.tool === "split") {
                    const src = await PDFDocument.load(await fs.readFile(f));
                    const m = /^(\d+)(?:-(\d+))?$/.exec(String(r.option));
                    if (!m) throw Error("Enter a page range, e.g. 1-3");
                    const a = Number(m[1]), b = Number(m[2] || m[1]);
                    if (a < 1 || b < a || b > src.getPageCount()) {
                        throw Error("Invalid page range");
                    }
                    for (
                        const p of await doc.copyPages(
                            src,
                            Array.from({ length: b - a + 1 }, (_, i) =>
                                a + i - 1),
                        )
                    ) doc.addPage(p);
                } else if (r.tool === "rotate") {
                    const angle = Number(r.option);
                    if (![90, 180, 270].includes(angle)) {
                        throw Error("Use 90, 180 or 270");
                    }
                    doc.getPages().forEach((p) =>
                        p.setRotation(
                            degrees((p.getRotation().angle + angle) % 360),
                        )
                    );
                } else if (r.tool === "watermark") {
                    const font = await doc.embedFont(StandardFonts.Helvetica);
                    const text = String(r.option || "");
                    if (!text) throw Error("Enter watermark text");
                    for (const p of doc.getPages()) {
                        p.drawText(text, {
                            x: 30,
                            y: p.getHeight() / 2,
                            size: Math.min(
                                32,
                                (p.getWidth() - 60) /
                                    Math.max(
                                        1,
                                        font.widthOfTextAtSize(text, 1),
                                    ),
                            ),
                            font,
                            color: rgb(.4, .4, .4),
                            opacity: .3,
                            rotate: degrees(25),
                        });
                    }
                } else throw Error("Unknown tool");
                await fs.writeFile(target, await doc.save());
            }
        }
        await fs.copyFile(target, out);
    } finally {
        await fs.rm(tmp, { recursive: true, force: true });
    }
}
module.exports = { convert, extensions };
