const { prune, subsetFonts } = require("./pdf-resources.cjs");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const { inflateSync, deflateSync } = require("node:zlib");

const {
    PDFDocument,
    PDFRawStream,
    PDFName,
    PDFNumber,
    PDFRef,
    PDFDict,
    PDFArray,
} = require("pdf-lib");

const {
    createCanvas,
    loadImage,
} = require("@napi-rs/canvas");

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
    { quality: 42, scale: 0.33 },
    { quality: 35, scale: 0.25 },
];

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

    return value instanceof PDFNumber ? value.asNumber() : 0;
}

function hasValue(dict, key) {
    return dict.has(name(key));
}

function getFilter(dict) {
    const filter = getValue(dict, "Filter");

    if (filter instanceof PDFName) {
        return filter.toString();
    }

    if (filter instanceof PDFArray && filter.size() === 1) {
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

// Merge only identical images, embedded fonts and Unicode maps.
// Rewrite references in nested resource dictionaries before dropping copies.
function mergeResources(context, dictionaries) {
    const resources = new Set();
    for (const dict of dictionaries) {
        for (const k of [
            "FontFile",
            "FontFile2",
            "FontFile3",
            "ToUnicode",
        ]) {
            const ref = dict.get(name(k));
            if (ref instanceof PDFRef) resources.add(ref);
        }
    }
    const unique = new Map();
    const copies = new Map();
    const objects = context.enumerateIndirectObjects();
    for (const [ref, stream] of objects) {
        if (
            !(stream instanceof PDFRawStream) ||
            (!resources.has(ref) &&
                getString(stream.dict, "Subtype") !==
                    "/Image") ||
            hasValue(stream.dict, "StructParent") ||
            hasValue(stream.dict, "F")
        )
            continue;

        const bytes = stream.getContents();
        const key =
            stream.dict.toString() +
            createHash("sha256").update(bytes).digest("hex");
        const first = unique.get(key);
        if (
            first &&
            Buffer.compare(first.bytes, bytes) === 0
        ) {
            copies.set(ref, first.ref);
        } else {
            unique.set(key, { ref, bytes });
        }
    }
    if (!copies.size) return 0;
    const visited = new Set();
    function rewrite(obj) {
        if (obj instanceof PDFRawStream) obj = obj.dict;
        if (
            !(
                obj instanceof PDFDict ||
                obj instanceof PDFArray
            ) ||
            visited.has(obj)
        )
            return;
        visited.add(obj);
        function replace(key, value) {
            if (value instanceof PDFRef) {
                if (copies.has(value))
                    obj.set(key, copies.get(value));
            } else rewrite(value);
        }
        if (obj instanceof PDFDict) {
            for (const [key, value] of obj.entries())
                replace(key, value);
        } else {
            for (let i = 0; i < obj.size(); i++)
                replace(i, obj.get(i));
        }
    }
    for (const [, obj] of objects) rewrite(obj);
    for (const ref of copies.keys()) context.delete(ref);
    return copies.size;
}

function optimizeStreams(doc) {
    const context = doc.context;

    let optimized = 0;

    for (const [
        ref,
        stream,
    ] of context.enumerateIndirectObjects()) {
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
                (hasValue(dict, "Filter") &&
                    filter !== "/FlateDecode") ||
                (!filter && hasValue(dict, "DecodeParms")) ||
                type === "/XRef" ||
                type === "/ObjStm" ||
                hasValue(dict, "F") ||
                hasValue(dict, "FFilter")
            ) {
                continue;
            }

            const original = stream.getContents();

            if (
                !filter &&
                (original.length < 64 ||
                    original.length > 64 * 1024 * 1024)
            )
                continue;
            const decoded = !filter
                ? original
                : inflateSync(original, {
                      maxOutputLength: 64 * 1024 * 1024,
                  });

            const compressed = deflateSync(decoded, {
                level: 9,
            });

            if (
                compressed.length + (filter ? 0 : 22) >=
                original.length
            ) {
                continue;
            }

            const updated = dict.clone(context);
            if (!filter)
                updated.set(
                    name("Filter"),
                    name("FlateDecode"),
                );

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

// Reverse the row filters used by PNG predictors (PDF predictors 10-15).
// Decode in place, retaining one filter byte per row until reconstruction.
function decodePixels(
    original,
    dict,
    width,
    height,
    channels,
) {
    let params = getValue(dict, "DecodeParms");
    if (params instanceof PDFArray && params.size() === 1)
        params = params.lookup(0);
    if (params && !(params instanceof PDFDict)) return null;
    const predictor = params
        ? getNumber(params, "Predictor") || 1
        : 1;
    const stride = width * channels;
    if (predictor === 1)
        return inflateSync(original, {
            maxOutputLength: stride * height,
        });
    if (
        (getNumber(params, "Columns") || 1) !== width ||
        (getNumber(params, "Colors") || 1) !== channels ||
        (getNumber(params, "BitsPerComponent") || 8) !== 8 ||
        (predictor !== 2 &&
            (predictor < 10 || predictor > 15))
    )
        return null;

    const rowSize = stride + (predictor === 2 ? 0 : 1);
    const data = inflateSync(original, {
        maxOutputLength: rowSize * height,
    });
    if (data.length !== rowSize * height) return null;
    for (let y = 0; y < height; y++) {
        const start = y * rowSize;
        const filter = predictor === 2 ? 1 : data[start];
        if (filter > 4) return null;
        const offset = start + rowSize - stride;
        for (let x = 0; x < stride; x++) {
            const i = offset + x;
            const a = x >= channels ? data[i - channels] : 0;
            const b = y ? data[i - rowSize] : 0;
            const c =
                y && x >= channels
                    ? data[i - rowSize - channels]
                    : 0;
            if (filter === 1) data[i] += a;
            if (filter === 2) data[i] += b;
            if (filter === 3) data[i] += (a + b) >> 1;
            if (filter === 4) {
                const p = a + b - c;
                const pa = Math.abs(p - a),
                    pb = Math.abs(p - b),
                    pc = Math.abs(p - c);
                data[i] +=
                    pa <= pb && pa <= pc
                        ? a
                        : pb <= pc
                          ? b
                          : c;
            }
        }
    }
    if (rowSize !== stride) {
        for (let y = 0; y < height; y++) {
            const offset = y * rowSize + 1;
            data.copyWithin(
                y * stride,
                offset,
                offset + stride,
            );
        }
    }
    return data.subarray(0, stride * height);
}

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

    if (unsupportedKeys.some((key) => hasValue(dict, key))) {
        return null;
    }

    const filter = getFilter(dict);

    const cs = getValue(dict, "ColorSpace");
    const iccRGB =
        cs instanceof PDFArray &&
        String(cs.lookup(0)) === "/ICCBased" &&
        cs.lookup(1) instanceof PDFRawStream &&
        getNumber(cs.lookup(1).dict, "N") === 3;
    const colorSpace = iccRGB ? "/DeviceRGB" : String(cs);

    const width = getNumber(dict, "Width");
    const height = getNumber(dict, "Height");

    const bits = getNumber(dict, "BitsPerComponent");

    if (
        !Number.isInteger(width) ||
        width <= 0 ||
        !Number.isInteger(height) ||
        height <= 0 ||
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

    const original = Buffer.from(stream.getContents());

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

    // Flate-compressed RGB and grayscale pixels.
    if (
        filter === "/FlateDecode" ||
        !hasValue(dict, "Filter")
    ) {
        const channels = colorSpace === "/DeviceGray" ? 1 : 3;

        const expectedLength = width * height * channels;

        const decoded = filter
            ? decodePixels(
                  original,
                  dict,
                  width,
                  height,
                  channels,
              )
            : original;
        if (!decoded || decoded.length !== expectedLength) {
            return null;
        }

        const canvas = createCanvas(width, height);

        const ctx = canvas.getContext("2d");

        const imageData = ctx.createImageData(width, height);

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

    // Soft masks are grayscale image streams, never RGB photo candidates.
    const masks = new Set();
    for (const [
        ,
        stream,
    ] of context.enumerateIndirectObjects()) {
        if (stream instanceof PDFRawStream) {
            for (const key of ["Mask", "SMask"]) {
                const mask = stream.dict.get(name(key));
                if (mask instanceof PDFRef) masks.add(mask);
            }
        }
    }
    let optimizedImages = 0;
    let savedBytes = 0;

    for (const [
        ref,
        stream,
    ] of context.enumerateIndirectObjects()) {
        if (!(stream instanceof PDFRawStream)) {
            continue;
        }

        const dict = stream.dict;

        if (!(dict instanceof PDFDict)) {
            continue;
        }

        try {
            if (masks.has(ref)) continue;
            const image = await decodeImage(stream);

            if (!image) {
                continue;
            }

            const originalSize = stream.getContents().length;

            const scale =
                Math.max(image.width, image.height) < 600
                    ? profile.quality >= 60
                        ? 1
                        : Math.min(
                              1,
                              Math.max(
                                  profile.scale,
                                  240 /
                                      Math.max(
                                          image.width,
                                          image.height,
                                      ),
                              ),
                          )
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

            ctx.drawImage(image, 0, 0, width, height);

            const compressed = await canvas.encode(
                "jpeg",
                profile.quality,
            );

            if (compressed.length >= originalSize) {
                continue;
            }

            const updated = dict.clone(context);

            updated.set(name("Width"), PDFNumber.of(width));

            updated.set(name("Height"), PDFNumber.of(height));

            updated.set(
                name("Length"),
                PDFNumber.of(compressed.length),
            );

            updated.set(name("Filter"), name("DCTDecode"));

            if (
                !(
                    getValue(dict, "ColorSpace") instanceof
                    PDFArray
                )
            )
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

            savedBytes += originalSize - compressed.length;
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
            Number.isFinite(requested) ? requested : 50,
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

    let stats = {};
    let hasImages = source.context
        .enumerateIndirectObjects()
        .some(
            ([, stream]) =>
                stream instanceof PDFRawStream &&
                getString(stream.dict, "Subtype") ===
                    "/Image",
        );

    console.log("[Compression Engine] Mode:", mode);

    console.log(
        "[Compression Engine] Target:",
        formatSize(targetSize),
    );

    // Validate candidates before accepting them.

    async function consider(
        candidate,
        metadata,
        preferQuality = false,
    ) {
        if (!candidate?.length) {
            return false;
        }

        if (
            candidate.length >= best.length &&
            !(preferQuality && candidate.length <= targetSize)
        ) {
            return false;
        }

        const validation = await loadPdf(candidate);

        if (validation.getPageCount() !== pages) {
            return false;
        }

        best = candidate;

        method = metadata.method;

        qualityPreserved = metadata.qualityPreserved ?? false;

        imageQuality = metadata.imageQuality ?? 100;

        imageScale = metadata.imageScale ?? 1;

        optimizedImages = metadata.optimizedImages ?? 0;

        console.log(
            "[Compression Engine] New best:",
            formatSize(best.length),
        );

        return true;
    }

    function getResult() {
        const compressedSize = best.length;

        const savedBytes = originalSize - compressedSize;

        return {
            bytes: best,
            originalSize,
            compressedSize,
            savedBytes,

            reduction: (savedBytes / originalSize) * 100,

            pages,
            method,
            target,
            targetSize,

            targetAchieved: compressedSize <= targetSize,

            qualityPreserved,
            imageQuality,
            imageScale,
            optimizedImages,
            ...stats,
            hasImages,
            rasterized: false,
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
        const { removed, dictionaries } = prune(
            source.context,
        );
        const count = optimizeStreams(source);
        const merged = mergeResources(
            source.context,
            dictionaries,
        );
        let fonts = 0;
        try {
            fonts = await subsetFonts(source, dictionaries);
        } catch (error) {
            console.warn(
                "Keeping original fonts:",
                error.message,
            );
        }
        hasImages = source.context
            .enumerateIndirectObjects()
            .some(
                ([, stream]) =>
                    stream instanceof PDFRawStream &&
                    getString(stream.dict, "Subtype") ===
                        "/Image",
            );

        const candidate = Buffer.from(
            await source.save(SAVE_OPTIONS),
        );

        const accepted = await consider(candidate, {
            method: fonts
                ? "PDF optimization with font subsetting"
                : "Lossless PDF optimization",
            qualityPreserved: true,
        });

        if (accepted)
            stats = {
                removedObjects: removed,
                mergedResources: merged,
                subsetFonts: fonts,
            };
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
        !hasImages ||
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
        profiles = IMAGE_PROFILES.slice(0, 5);
    }

    // Reuse the lossless pass, never a previous lossy candidate.
    const losslessBytes = best;

    for (const profile of profiles) {
        try {
            console.log(
                "[Compression Engine] Image profile:",
                profile,
            );

            const doc = await loadPdf(losslessBytes);

            const result = await optimizeImages(doc, profile);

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
                optimizedImages: result.optimizedImages,
            });

            if (best.length <= targetSize) {
                // Spend any remaining budget on a higher-resolution image.
                // Always start with the lossless source, never recompress JPEG output.
                const previous =
                    profiles[profiles.indexOf(profile) - 1];
                if (
                    previous &&
                    best.length < targetSize * 0.9
                ) {
                    const higher = {
                        quality: Math.round(
                            (previous.quality +
                                profile.quality) /
                                2,
                        ),
                        scale:
                            (previous.scale + profile.scale) /
                            2,
                    };
                    const retry =
                        await loadPdf(losslessBytes);
                    const retryResult = await optimizeImages(
                        retry,
                        higher,
                    );
                    if (retryResult.optimizedImages) {
                        const bytes = Buffer.from(
                            await retry.save(SAVE_OPTIONS),
                        );
                        if (
                            bytes.length <= targetSize &&
                            bytes.length > best.length
                        ) {
                            await consider(
                                bytes,
                                {
                                    method: "Adaptive embedded image compression",
                                    imageQuality:
                                        higher.quality,
                                    imageScale: higher.scale,
                                    optimizedImages:
                                        retryResult.optimizedImages,
                                },
                                true,
                            );
                        }
                    }
                }
                return getResult();
            }
        } catch (error) {
            if (best.length <= targetSize) return getResult();
            console.warn(
                "[Compression Engine] Image profile failed:",
                error.message,
            );
        }
    }

    // ==============================================
    // Only strong/custom modes may simplify decorative transparency.
    if (mode === "extreme" || mode === "custom") {
        try {
            const {
                compact,
                sameText,
            } = require("./compact.cjs");
            const graphics = await loadPdf(losslessBytes);
            if (await compact(graphics)) {
                const base = Buffer.from(
                    await graphics.save(SAVE_OPTIONS),
                );
                let choice = {
                    bytes: base,
                    optimizedImages: 0,
                };
                for (const p of profiles) {
                    if (choice.bytes.length <= targetSize)
                        break;
                    const attempt = await loadPdf(base);
                    const { optimizedImages } =
                        await optimizeImages(attempt, p);
                    if (!optimizedImages) continue;
                    const bytes = Buffer.from(
                        await attempt.save(SAVE_OPTIONS),
                    );
                    if (bytes.length < choice.bytes.length) {
                        choice = {
                            bytes,
                            optimizedImages,
                            imageScale: p.scale,
                            imageQuality: p.quality,
                        };
                    }
                }
                if (
                    choice.bytes.length < best.length &&
                    (await sameText(original, choice.bytes))
                ) {
                    await consider(choice.bytes, {
                        ...choice,
                        method: "Compact graphics with original PDF text",
                        qualityPreserved: false,
                    });
                    stats.compactGraphics = true;
                }
            }
        } catch (error) {
            console.warn(
                "Keeping standard compression result:",
                error.message,
            );
        }
    }
    // A size target must never turn selectable text into pixels.
    return getResult();
}

module.exports = {
    compressPdf,
};
