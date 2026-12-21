const fs = require("node:fs/promises");
const { inflateSync, deflateSync } = require("node:zlib");

const {
    PDFDocument,
    PDFRawStream,
    PDFName,
    PDFNumber,
    PDFDict,
    PDFArray,
} = require("pdf-lib");

const {
    createCanvas,
    loadImage,
    DOMMatrix,
    ImageData,
    Path2D,
} = require("@napi-rs/canvas");

// Required by PDF.js in the Electron main process.

globalThis.DOMMatrix ??= DOMMatrix;
globalThis.ImageData ??= ImageData;
globalThis.Path2D ??= Path2D;

const name = (value) => PDFName.of(value);

const SAVE_OPTIONS = {
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
    objectsPerTick: 100,
};

const IMAGE_PROFILES = [
    { quality: 92, scale: 1 },
    { quality: 85, scale: 0.9 },
    { quality: 78, scale: 0.8 },
    { quality: 70, scale: 0.65 },
    { quality: 60, scale: 0.5 },
    { quality: 50, scale: 0.4 },
];

const PAGE_PROFILES = [
    { dpi: 180, quality: 90 },
    { dpi: 150, quality: 85 },
    { dpi: 144, quality: 80 },
    { dpi: 120, quality: 75 },
    { dpi: 110, quality: 70 },
    { dpi: 96, quality: 65 },
    { dpi: 85, quality: 60 },
    { dpi: 72, quality: 55 },
    { dpi: 60, quality: 45 },
    { dpi: 48, quality: 35 },
];

let pdfjsPromise;

// ==================================================
// LOAD PDF.JS
// ==================================================

async function getPdfJs() {
    if (!pdfjsPromise) {
        pdfjsPromise = import(
            "pdfjs-dist/legacy/build/pdf.mjs"
        );
    }

    return pdfjsPromise;
}

// ==================================================
// LOAD PDF
// ==================================================

async function loadPdf(bytes) {
    return PDFDocument.load(bytes, {
        updateMetadata: false,
        throwOnInvalidObject: true,
    });
}

// ==================================================
// FORMAT SIZE
// ==================================================

function formatSize(bytes) {
    if (bytes >= 1048576) {
        return `${(bytes / 1048576).toFixed(2)} MB`;
    }

    if (bytes >= 1024) {
        return `${(bytes / 1024).toFixed(2)} KB`;
    }

    return `${bytes} B`;
}

// ==================================================
// PDF DICTIONARY HELPERS
// ==================================================

function getValue(dict, key) {
    return dict.lookup(name(key));
}

function getString(dict, key) {
    return getValue(dict, key)?.toString();
}

function getNumber(dict, key) {
    const value = getValue(dict, key);

    return value instanceof PDFNumber
        ? value.asNumber()
        : 0;
}

function hasValue(dict, key) {
    return dict.has(name(key));
}

function getFilter(dict) {
    const filter = getValue(dict, "Filter");

    if (filter instanceof PDFName) {
        return filter.toString();
    }

    if (
        filter instanceof PDFArray &&
        filter.size() === 1
    ) {
        return filter.lookup(0)?.toString();
    }

    return null;
}

// ==================================================
// DETECT DIGITAL SIGNATURES
// ==================================================

function hasSignature(doc) {
    const visited = new Set();

    function inspect(object) {
        if (!object || visited.has(object)) {
            return false;
        }

        visited.add(object);

        if (object instanceof PDFRawStream) {
            return inspect(object.dict);
        }

        if (object instanceof PDFDict) {
            if (
                getString(object, "FT") === "/Sig" ||
                getString(object, "Type") === "/Sig" ||
                hasValue(object, "ByteRange")
            ) {
                return true;
            }

            return object
                .entries()
                .some(([, value]) => inspect(value));
        }

        if (object instanceof PDFArray) {
            for (let i = 0; i < object.size(); i++) {
                if (inspect(object.get(i))) {
                    return true;
                }
            }
        }

        return false;
    }

    return doc.context
        .enumerateIndirectObjects()
        .some(([, object]) => inspect(object));
}

// ==================================================
// LOSSLESS STREAM OPTIMIZATION
// ==================================================

function optimizeStreams(doc) {
    const context = doc.context;

    let optimized = 0;

    for (const [ref, stream] of context.enumerateIndirectObjects()) {
        if (!(stream instanceof PDFRawStream)) {
            continue;
        }

        const dict = stream.dict;

        if (!(dict instanceof PDFDict)) {
            continue;
        }

        try {
            const filter = getFilter(dict);
            const type = getString(dict, "Type");

            if (
                filter !== "/FlateDecode" ||
                type === "/XRef" ||
                type === "/ObjStm" ||
                hasValue(dict, "F") ||
                hasValue(dict, "FFilter")
            ) {
                continue;
            }

            const original = stream.getContents();

            const decoded = inflateSync(original, {
                maxOutputLength: 64 * 1024 * 1024,
            });

            const compressed = deflateSync(decoded, {
                level: 9,
            });

            if (compressed.length >= original.length) {
                continue;
            }

            const updated = dict.clone(context);

            updated.set(
                name("Length"),
                PDFNumber.of(compressed.length),
            );

            context.assign(
                ref,
                PDFRawStream.of(updated, compressed),
            );

            optimized++;
        } catch {
            // Unsupported streams remain unchanged.
        }
    }

    return optimized;
}

// ==================================================
// DECODE SUPPORTED EMBEDDED IMAGES
// ==================================================

async function decodeImage(stream) {
    const dict = stream.dict;

    if (!(dict instanceof PDFDict)) {
        return null;
    }

    if (getString(dict, "Subtype") !== "/Image") {
        return null;
    }

    const unsupportedKeys = [
        "SMask",
        "Mask",
        "Decode",
        "ImageMask",
        "SMaskInData",
        "Alternates",
        "F",
        "FFilter",
    ];

    if (
        unsupportedKeys.some((key) =>
            hasValue(dict, key),
        )
    ) {
        return null;
    }

    const filter = getFilter(dict);

    const colorSpace = getString(
        dict,
        "ColorSpace",
    );

    const width = getNumber(dict, "Width");
    const height = getNumber(dict, "Height");

    const bits = getNumber(
        dict,
        "BitsPerComponent",
    );

    if (
        !width ||
        !height ||
        width * height > 24000000 ||
        bits !== 8
    ) {
        return null;
    }

    if (
        colorSpace !== "/DeviceRGB" &&
        colorSpace !== "/DeviceGray"
    ) {
        return null;
    }

    const original = Buffer.from(
        stream.getContents(),
    );

    if (original.length < 8 * 1024) {
        return null;
    }

    // Ordinary JPEG images.

    if (filter === "/DCTDecode") {
        if (hasValue(dict, "DecodeParms")) {
            return null;
        }

        const image = await loadImage(original);

        if (
            image.width !== width ||
            image.height !== height
        ) {
            return null;
        }

        return image;
    }

    // Ordinary Flate images without special predictors.

    if (filter === "/FlateDecode") {
        if (hasValue(dict, "DecodeParms")) {
            return null;
        }

        const channels =
            colorSpace === "/DeviceGray" ? 1 : 3;

        const expectedLength =
            width * height * channels;

        const decoded = inflateSync(original, {
            maxOutputLength: expectedLength,
        });

        if (decoded.length !== expectedLength) {
            return null;
        }

        const canvas = createCanvas(width, height);

        const ctx = canvas.getContext("2d");

        const imageData = ctx.createImageData(
            width,
            height,
        );

        for (let i = 0; i < width * height; i++) {
            const sourceIndex = i * channels;
            const targetIndex = i * 4;

            if (channels === 1) {
                const gray = decoded[sourceIndex];

                imageData.data[targetIndex] = gray;
                imageData.data[targetIndex + 1] = gray;
                imageData.data[targetIndex + 2] = gray;
            } else {
                imageData.data[targetIndex] =
                    decoded[sourceIndex];

                imageData.data[targetIndex + 1] =
                    decoded[sourceIndex + 1];

                imageData.data[targetIndex + 2] =
                    decoded[sourceIndex + 2];
            }

            imageData.data[targetIndex + 3] = 255;
        }

        ctx.putImageData(imageData, 0, 0);

        return canvas;
    }

    return null;
}

// ==================================================
// ADAPTIVE EMBEDDED IMAGE COMPRESSION
// ==================================================

async function optimizeImages(doc, profile) {
    const context = doc.context;

    let optimizedImages = 0;
    let savedBytes = 0;

    for (const [ref, stream] of context.enumerateIndirectObjects()) {
        if (!(stream instanceof PDFRawStream)) {
            continue;
        }

        const dict = stream.dict;

        if (!(dict instanceof PDFDict)) {
            continue;
        }

        try {
            const image = await decodeImage(stream);

            if (!image) {
                continue;
            }

            const originalSize =
                stream.getContents().length;

            const scale =
                Math.max(image.width, image.height) < 600
                    ? 1
                    : profile.scale;

            const width = Math.max(
                1,
                Math.round(image.width * scale),
            );

            const height = Math.max(
                1,
                Math.round(image.height * scale),
            );

            const canvas = createCanvas(width, height);

            const ctx = canvas.getContext("2d");

            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, width, height);

            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";

            ctx.drawImage(
                image,
                0,
                0,
                width,
                height,
            );

            const compressed = await canvas.encode(
                "jpeg",
                profile.quality,
            );

            if (compressed.length >= originalSize) {
                continue;
            }

            const updated = dict.clone(context);

            updated.set(
                name("Width"),
                PDFNumber.of(width),
            );

            updated.set(
                name("Height"),
                PDFNumber.of(height),
            );

            updated.set(
                name("Length"),
                PDFNumber.of(compressed.length),
            );

            updated.set(
                name("Filter"),
                name("DCTDecode"),
            );

            updated.set(
                name("ColorSpace"),
                name("DeviceRGB"),
            );

            updated.set(
                name("BitsPerComponent"),
                PDFNumber.of(8),
            );

            updated.delete(name("DecodeParms"));

            context.assign(
                ref,
                PDFRawStream.of(updated, compressed),
            );

            optimizedImages++;

            savedBytes +=
                originalSize - compressed.length;
        } catch {
            // Preserve unsupported images.
        }
    }

    return {
        optimizedImages,
        savedBytes,
    };
}

// ==================================================
// PDF.JS CANVAS FACTORY
// ==================================================

class NodeCanvasFactory {
    create(width, height) {
        const canvas = createCanvas(
            Math.ceil(width),
            Math.ceil(height),
        );

        return {
            canvas,
            context: canvas.getContext("2d"),
        };
    }

    reset(target, width, height) {
        target.canvas.width = Math.ceil(width);
        target.canvas.height = Math.ceil(height);
    }

    destroy(target) {
        target.canvas.width = 0;
        target.canvas.height = 0;

        target.canvas = null;
        target.context = null;
    }
}

// ==================================================
// RENDER PDF PAGES
// ==================================================

async function renderPages(pdf, profile) {
    const output = await PDFDocument.create();

    for (
        let pageNumber = 1;
        pageNumber <= pdf.numPages;
        pageNumber++
    ) {
        const page = await pdf.getPage(pageNumber);

        try {
            const originalViewport = page.getViewport({
                scale: 1,
            });

            const requestedScale = profile.dpi / 72;

            // Limit memory usage for very large pages.

            const maxScale = Math.sqrt(
                24000000 /
                    (
                        originalViewport.width *
                        originalViewport.height
                    ),
            );

            const scale = Math.min(
                requestedScale,
                maxScale,
            );

            const viewport = page.getViewport({
                scale,
            });

            const width = Math.max(
                1,
                Math.ceil(viewport.width),
            );

            const height = Math.max(
                1,
                Math.ceil(viewport.height),
            );

            const canvas = createCanvas(width, height);

            const context = canvas.getContext("2d");

            context.fillStyle = "#ffffff";

            context.fillRect(
                0,
                0,
                width,
                height,
            );

            await page.render({
                canvasContext: context,
                viewport,
                background: "#ffffff",
            }).promise;

            const jpeg = await canvas.encode(
                "jpeg",
                profile.quality,
            );

            const embeddedImage =
                await output.embedJpg(jpeg);

            const newPage = output.addPage([
                originalViewport.width,
                originalViewport.height,
            ]);

            newPage.drawImage(embeddedImage, {
                x: 0,
                y: 0,
                width: originalViewport.width,
                height: originalViewport.height,
            });

            console.log(
                `[Compression] Rendered page ${pageNumber}/${pdf.numPages}`,
            );

            canvas.width = 0;
            canvas.height = 0;
        } finally {
            page.cleanup();
        }
    }

    return Buffer.from(
        await output.save(SAVE_OPTIONS),
    );
}

// ==================================================
// MAIN COMPRESSION ENGINE
// ==================================================

async function compressPdf(file, options = {}) {
    const original = await fs.readFile(file);

    if (!original.length) {
        throw new Error("The selected PDF is empty.");
    }

    const requested = Number(options.target);

    const target = Math.max(
        5,
        Math.min(
            95,
            Number.isFinite(requested)
                ? requested
                : 50,
        ),
    );

    const allowedModes = [
        "less",
        "recommended",
        "extreme",
        "custom",
        "lossless",
    ];

    const mode = allowedModes.includes(options.mode)
        ? options.mode
        : "recommended";

    const originalSize = original.length;

    const targetSize = Math.floor(
        originalSize * (1 - target / 100),
    );

    const source = await loadPdf(original);

    const pages = source.getPageCount();

    let best = original;

    let method = "Original retained";

    let qualityPreserved = true;

    let imageQuality = 100;

    let imageScale = 1;

    let optimizedImages = 0;

    let rasterized = false;

    let resolution = null;

    console.log(
        "[Compression Engine] Mode:",
        mode,
    );

    console.log(
        "[Compression Engine] Target:",
        formatSize(targetSize),
    );

    // Validate candidates before accepting them.

    async function consider(candidate, metadata) {
        if (!candidate?.length) {
            return false;
        }

        if (candidate.length >= best.length) {
            return false;
        }

        const validation = await loadPdf(candidate);

        if (validation.getPageCount() !== pages) {
            return false;
        }

        best = candidate;

        method = metadata.method;

        qualityPreserved =
            metadata.qualityPreserved ?? false;

        imageQuality =
            metadata.imageQuality ?? 100;

        imageScale =
            metadata.imageScale ?? 1;

        optimizedImages =
            metadata.optimizedImages ?? 0;

        rasterized =
            metadata.rasterized ?? false;

        resolution =
            metadata.resolution ?? null;

        console.log(
            "[Compression Engine] New best:",
            formatSize(best.length),
        );

        return true;
    }

    function getResult() {
        const compressedSize = best.length;

        const savedBytes =
            originalSize - compressedSize;

        return {
            bytes: best,
            originalSize,
            compressedSize,
            savedBytes,

            reduction:
                (savedBytes / originalSize) * 100,

            pages,
            method,
            target,
            targetSize,

            targetAchieved:
                compressedSize <= targetSize,

            qualityPreserved,
            imageQuality,
            imageScale,
            optimizedImages,
            rasterized,
            resolution,
        };
    }

    // Do not intentionally invalidate detected signatures.

    if (hasSignature(source)) {
        method =
            "Original retained — digital signature detected";

        return getResult();
    }

    // ==============================================
    // STAGE 1: LOSSLESS OPTIMIZATION
    // ==============================================

    try {
        const count = optimizeStreams(source);

        const candidate = Buffer.from(
            await source.save(SAVE_OPTIONS),
        );

        await consider(candidate, {
            method: "Lossless PDF optimization",
            qualityPreserved: true,
        });

        console.log(
            "[Compression Engine] Streams optimized:",
            count,
        );
    } catch (error) {
        console.warn(
            "[Compression Engine] Lossless stage failed:",
            error.message,
        );
    }

    if (
        mode === "lossless" ||
        best.length <= targetSize
    ) {
        return getResult();
    }

    // ==============================================
    // STAGE 2: EMBEDDED IMAGE COMPRESSION
    // ==============================================

    let profiles = IMAGE_PROFILES;

    if (mode === "less") {
        profiles = IMAGE_PROFILES.slice(0, 2);
    }

    if (mode === "recommended") {
        profiles = IMAGE_PROFILES.slice(0, 4);
    }

    for (const profile of profiles) {
        try {
            console.log(
                "[Compression Engine] Image profile:",
                profile,
            );

            const doc = await loadPdf(original);

            optimizeStreams(doc);

            const result = await optimizeImages(
                doc,
                profile,
            );

            console.log(
                "[Compression Engine] Images optimized:",
                result.optimizedImages,
            );

            if (!result.optimizedImages) {
                continue;
            }

            const candidate = Buffer.from(
                await doc.save(SAVE_OPTIONS),
            );

            await consider(candidate, {
                method: "Adaptive embedded image compression",
                qualityPreserved: false,
                imageQuality: profile.quality,
                imageScale: profile.scale,
                optimizedImages:
                    result.optimizedImages,
            });

            if (best.length <= targetSize) {
                return getResult();
            }
        } catch (error) {
            console.warn(
                "[Compression Engine] Image profile failed:",
                error.message,
            );
        }
    }

    // ==============================================
    // STAGE 3: TARGET-BASED PAGE COMPRESSION
    // ==============================================

    // Only Strong and Custom modes are permitted
    // to rebuild pages as images.

    const allowRasterization =
        mode === "custom" ||
        mode === "extreme";

    if (!allowRasterization) {
        return getResult();
    }

    console.log(
        "[Compression Engine] Starting target-size fallback",
    );

    let loadingTask;

    try {
        const pdfjs = await getPdfJs();

        loadingTask = pdfjs.getDocument({
            data: new Uint8Array(original),

            useSystemFonts: true,
            isEvalSupported: false,

            CanvasFactory: NodeCanvasFactory,
        });

        const pdf = await loadingTask.promise;

        for (const profile of PAGE_PROFILES) {
            try {
                console.log(
                    "[Compression Engine] Trying:",
                    `${profile.dpi} DPI`,
                    `JPEG quality ${profile.quality}`,
                );

                const candidate = await renderPages(
                    pdf,
                    profile,
                );

                console.log(
                    "[Compression Engine] Candidate size:",
                    formatSize(candidate.length),
                );

                await consider(candidate, {
                    method:
                        `Target-based page compression (${profile.dpi} DPI)`,

                    qualityPreserved: false,

                    imageQuality: profile.quality,

                    imageScale: profile.dpi / 72,

                    optimizedImages: 0,

                    rasterized: true,

                    resolution: profile.dpi,
                });

                // Stop at the first successful target.
                // This avoids unnecessarily reducing quality.

                if (best.length <= targetSize) {
                    break;
                }
            } catch (error) {
                console.warn(
                    "[Compression Engine] Page profile failed:",
                    error.message,
                );
            }
        }
    } catch (error) {
        console.error(
            "[Compression Engine] Fallback failed:",
            error.message,
        );
    } finally {
        if (loadingTask) {
            await loadingTask.destroy().catch(() => {});
        }
    }

    return getResult();
}

module.exports = {
    compressPdf,
};