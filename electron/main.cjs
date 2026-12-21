const {
    app,
    BrowserWindow,
    ipcMain,
    dialog,
    protocol,
    net,
} = require("electron");

const path = require("node:path");
const fs = require("node:fs/promises");
const { pathToFileURL } = require("node:url");

const { convert, extensions } = require("./convert.cjs");
const { compressPdf } = require("./compression.cjs");
const watermark = require("./watermark.cjs");

// Register custom application protocol.

protocol.registerSchemesAsPrivileged([
    {
        scheme: "docutools",
        privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
        },
    },
]);

// Application state.

let win;

let selected = [];

let selectedTool = "";

let busy = false;

let preview = null;

// Supported compression modes.

const COMPRESSION_MODES = [
    "less",
    "recommended",
    "extreme",
    "custom",
    "lossless",
];

// Validate compression settings.

function getCompressionOptions(options = {}) {
    const requested = Number(options?.target);

    const target = Math.max(
        5,
        Math.min(
            95,
            Number.isFinite(requested) ? requested : 50,
        ),
    );

    const mode = COMPRESSION_MODES.includes(options?.mode)
        ? options.mode
        : "recommended";

    return {
        target,
        mode,
    };
}

// Create application window.

app.whenReady().then(() => {
    const root = path.resolve(__dirname, "../dist");

    protocol.handle("docutools", (req) => {
        try {
            const u = new URL(req.url);

            const p = path.resolve(
                root,
                "." +
                    decodeURIComponent(
                        u.pathname === "/" ? "/index.html" : u.pathname,
                    ),
            );

            if (
                u.hostname !== "app" ||
                !p.startsWith(root + path.sep)
            ) {
                return new Response("Forbidden", {
                    status: 403,
                });
            }

            return net.fetch(pathToFileURL(p).href);
        } catch {
            return new Response("Bad request", {
                status: 400,
            });
        }
    });

    win = new BrowserWindow({
        width: 1200,
        height: 850,

        webPreferences: {
            preload: path.join(
                __dirname,
                "preload.cjs",
            ),

            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
        },
    });

    win.webContents.setWindowOpenHandler(() => ({
        action: "deny",
    }));

    win.webContents.on("will-navigate", (e) => {
        e.preventDefault();
    });

    win.loadURL("docutools://app/");
});

// Validate IPC requests.

function trusted(e) {
    if (
        !win ||
        win.isDestroyed() ||
        e.sender !== win.webContents ||
        e.senderFrame?.url !== "docutools://app/"
    ) {
        throw new Error("Untrusted request");
    }
}

// Validate supported tools.

function known(tool) {
    return (
        typeof tool === "string" &&
        Object.hasOwn(extensions, tool)
    );
}

// Prevent simultaneous document operations.

async function exclusive(fn) {
    if (busy) {
        throw new Error(
            "Another operation is in progress",
        );
    }

    busy = true;

    try {
        return await fn();
    } finally {
        busy = false;
    }
}

// Validate selected input files.

function inputsFor(tool) {
    if (
        !known(tool) ||
        selectedTool !== tool ||
        !selected.length
    ) {
        throw new Error("Select files first");
    }

    const invalidFile = selected.some((p) => {
        const ext = path
            .extname(p)
            .slice(1)
            .toLowerCase();

        return !extensions[tool].includes(ext);
    });

    if (invalidFile) {
        throw new Error("Wrong file type");
    }

    return [...selected];
}

// Normalize file paths.

function normalized(p) {
    const value = path.resolve(p);

    return ["win32", "darwin"].includes(process.platform)
        ? value.toLowerCase()
        : value;
}

// Prevent overwriting original input files.

async function checkOutput(inputs, out) {
    const dest = await fs
        .realpath(out)
        .catch(() => out);

    const destStat = await fs
        .stat(out)
        .catch(() => null);

    for (const input of inputs) {
        const real = await fs.realpath(input);

        const stat = await fs.stat(input);

        const samePath = normalized(input) === normalized(out);

        const sameRealPath = normalized(real) === normalized(dest);

        const sameFile = destStat &&
            stat.ino &&
            stat.ino === destStat.ino &&
            stat.dev === destStat.dev;

        if (
            samePath ||
            sameRealPath ||
            sameFile
        ) {
            throw new Error(
                "Choose a different output file",
            );
        }
    }
}

// Format file sizes for terminal logs.

function formatSize(bytes) {
    if (bytes >= 1073741824) {
        return (
            (bytes / 1073741824).toFixed(2) +
            " GB"
        );
    }

    if (bytes >= 1048576) {
        return (
            (bytes / 1048576).toFixed(2) +
            " MB"
        );
    }

    if (bytes >= 1024) {
        return (
            (bytes / 1024).toFixed(2) +
            " KB"
        );
    }

    return bytes + " B";
}

// ==================================================
// FILE SELECTION
// ==================================================

ipcMain.handle("pick", async (e, tool) => {
    trusted(e);

    if (!known(tool)) {
        throw new Error("Unknown tool");
    }

    return exclusive(async () => {
        selected = [];
        selectedTool = "";
        preview = null;

        const result = await dialog.showOpenDialog(
            win,
            {
                properties: [
                    "openFile",

                    ...(tool === "merge" ? ["multiSelections"] : []),
                ],

                filters: [
                    {
                        name: "Documents",
                        extensions: extensions[tool],
                    },
                ],
            },
        );

        if (!result.canceled) {
            selected = result.filePaths;
            selectedTool = tool;
        }

        return selected.map((p) => path.basename(p));
    });
});

// ==================================================
// DOCUMENT CONVERSION
// ==================================================

ipcMain.handle("convert", async (e, request) => {
    trusted(e);

    return exclusive(async () => {
        if (
            !request ||
            !known(request.tool) ||
            typeof request.option !== "string"
        ) {
            throw new Error("Invalid request");
        }

        const inputs = inputsFor(request.tool);

        // Determine output extension.

        const ext = {
            excelWord: "docx",
            pdfWord: "docx",
            pdfExcel: "xlsx",
            csvExcel: "xlsx",
        }[request.tool] || "pdf";

        // Determine output format.

        const format = {
            pdf: "pdf",
            docx: "word",
            xlsx: "excel",
        }[ext];

        // Determine output filename suffix.

        const suffix = {
            merge: "merged",
            split: "split",
            compress: "compressed",
            unlock: "unlocked",
            protect: "protected",
            rotate: "rotated",
            watermark: "watermarked",
        }[request.tool] ||
            `converted_to_${format}`;

        const originalName = path.parse(
            inputs[0],
        ).name;

        const outputName = `${originalName}_${suffix}.${ext}`;

        // Open save dialog.

        const out = await dialog.showSaveDialog(
            win,
            {
                title: "Save processed document",

                defaultPath: path.join(
                    path.dirname(inputs[0]),
                    outputName,
                ),

                filters: [
                    {
                        name: format.toUpperCase(),
                        extensions: [ext],
                    },
                ],
            },
        );

        if (out.canceled || !out.filePath) {
            return "Cancelled";
        }

        await checkOutput(
            inputs,
            out.filePath,
        );

        // Handle direct PDF compression.

        if (request.tool === "compress") {
            const options = getCompressionOptions({
                target: request.target,
                mode: request.mode,
            });

            const result = await compressPdf(
                inputs[0],
                options,
            );

            await fs.writeFile(
                out.filePath,
                result.bytes,
            );
        } else {
            // All other document conversion tools.

            await convert(
                request,
                inputs,
                out.filePath,
            );
        }

        return "Saved: " + out.filePath;
    });
});

// ==================================================
// PDF COMPRESSION INFORMATION
// ==================================================

ipcMain.handle(
    "compression-info",
    async (e) => {
        trusted(e);

        return exclusive(async () => {
            const [input] = inputsFor("compress");

            const stat = await fs.stat(input);

            if (!stat.size) {
                throw new Error(
                    "The selected PDF is empty",
                );
            }

            return {
                name: path.basename(input),
                size: stat.size,
            };
        });
    },
);

// ==================================================
// PDF COMPRESSION PREVIEW
// ==================================================

ipcMain.handle(
    "compression-preview",
    async (e, options) => {
        trusted(e);

        return exclusive(async () => {
            const [input] = inputsFor("compress");

            // Clear the previous compression result.

            preview = null;

            // IMPORTANT:
            // Use the mode selected in the frontend.
            // Never force lossless compression.

            const {
                target,
                mode,
            } = getCompressionOptions(options);

            const stat = await fs.stat(input);

            const targetSize = Math.floor(
                stat.size * (1 - target / 100),
            );

            console.log(
                "\n========================================",
            );

            console.log(
                "[Compression] Starting PDF compression",
            );

            console.log(
                "[Compression] Mode:",
                mode,
            );

            console.log(
                "[Compression] Target reduction:",
                `${target}%`,
            );

            console.log(
                "[Compression] Original size:",
                formatSize(stat.size),
            );

            console.log(
                "[Compression] Desired size:",
                formatSize(targetSize),
            );

            const startedAt = Date.now();

            try {
                // Execute the actual compression engine
                // using the selected mode and target.

                const result = await compressPdf(
                    input,
                    {
                        target,
                        mode,
                    },
                );

                if (
                    !result ||
                    !result.bytes ||
                    !result.bytes.length
                ) {
                    throw new Error(
                        "Compression did not produce a valid result",
                    );
                }

                // Cache the generated PDF.
                // Saving will use these exact bytes.

                preview = {
                    ...result,
                    input,
                };

                const duration = (
                    (Date.now() - startedAt) /
                    1000
                ).toFixed(2);

                console.log(
                    "[Compression] Completed",
                );

                console.log(
                    "[Compression] Method:",
                    result.method,
                );

                console.log(
                    "[Compression] Original size:",
                    formatSize(result.originalSize),
                );

                console.log(
                    "[Compression] Compressed size:",
                    formatSize(result.compressedSize),
                );

                console.log(
                    "[Compression] Actual reduction:",
                    `${result.reduction.toFixed(2)}%`,
                );

                console.log(
                    "[Compression] Images optimized:",
                    result.optimizedImages ?? 0,
                );

                console.log(
                    "[Compression] JPEG quality setting:",
                    result.imageQuality ?? "N/A",
                );

                console.log(
                    "[Compression] Image scale:",
                    result.imageScale ?? "N/A",
                );

                console.log(
                    "[Compression] Target achieved:",
                    result.targetAchieved ? "Yes" : "No",
                );

                console.log(
                    "[Compression] Processing time:",
                    `${duration} seconds`,
                );

                console.log(
                    "========================================\n",
                );

                // Return only compression statistics.
                // Do not transfer PDF bytes to the frontend.

                const {
                    bytes,
                    input: ignored,
                    ...stats
                } = preview;

                return stats;
            } catch (error) {
                preview = null;

                console.error(
                    "[Compression] Failed:",
                    error,
                );

                throw new Error(
                    error instanceof Error ? error.message : String(error),
                );
            }
        });
    },
);

// ==================================================
// SAVE COMPRESSED PDF
// ==================================================

ipcMain.handle(
    "compression-save",
    async (e) => {
        trusted(e);

        return exclusive(async () => {
            const [input] = inputsFor("compress");

            // Ensure compression was performed first.

            if (
                !preview ||
                preview.input !== input ||
                !preview.bytes
            ) {
                throw new Error(
                    "Generate a preview first",
                );
            }

            const savedBytes = preview.savedBytes ??
                (
                    preview.originalSize -
                    preview.compressedSize
                );

            const suffix = savedBytes > 0 ? "compressed" : "original";

            const originalName = path.parse(input).name;

            const outputName = `${originalName}_${suffix}.pdf`;

            const out = await dialog.showSaveDialog(
                win,
                {
                    title: "Save PDF",

                    defaultPath: path.join(
                        path.dirname(input),
                        outputName,
                    ),

                    filters: [
                        {
                            name: "PDF",
                            extensions: ["pdf"],
                        },
                    ],
                },
            );

            if (out.canceled || !out.filePath) {
                return "Cancelled";
            }

            // Prevent overwriting the source document.

            await checkOutput(
                [input],
                out.filePath,
            );

            // Save the exact PDF generated during preview.
            // Do not compress the document again.

            await fs.writeFile(
                out.filePath,
                preview.bytes,
            );

            console.log(
                "[Compression] Saved successfully",
            );

            console.log(
                "[Compression] Saved file size:",
                formatSize(preview.bytes.length),
            );

            return "Saved: " + out.filePath;
        });
    },
);

// ==================================================
// APPLICATION LIFECYCLE
// ==================================================

app.on("window-all-closed", () => {
    app.quit();
});

// Dedicated watermark editor IPC.
ipcMain.handle("watermark-preview", async (e, request) => {
    trusted(e);
    return exclusive(async () => {
        const input = request.blank === true ? null : inputsFor("watermark")[0];
        return watermark.render(input, request.settings, request.page);
    });
});
ipcMain.handle("watermark-save", async (e, settings) => {
    trusted(e);
    return exclusive(async () => {
        const [input] = inputsFor("watermark");
        const { bytes } = await watermark.build(input, settings);
        const out = await dialog.showSaveDialog(win, {
            title: "Save watermarked PDF",
            defaultPath: path.join(path.dirname(input), path.parse(input).name + "_watermarked.pdf"),
            filters: [{ name: "PDF", extensions: ["pdf"] }],
        });
        if (out.canceled || !out.filePath) return "Cancelled";
        await checkOutput([input], out.filePath);
        await fs.writeFile(out.filePath, bytes);
        return "Saved: " + out.filePath;
    });
});
