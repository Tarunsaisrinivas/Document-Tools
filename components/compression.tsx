import { useState } from "react";

import {
  View,
  Text,
  Pressable,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  useWindowDimensions,
} from "react-native";

type CompressionMode =
  | "less"
  | "recommended"
  | "extreme"
  | "custom"
  | "lossless";

type LoadingState = "idle" | "picking" | "compressing" | "saving";

type SelectedFile = {
  name: string;
  size: number;
};

type Stats = {
  originalSize: number;
  compressedSize: number;
  reduction: number;
  pages: number;
  method: string;
  target: number;
  targetSize?: number;
  targetAchieved?: boolean;
  savedBytes?: number;
  qualityPreserved?: boolean;
  imageQuality?: number;
  imageScale?: number;
  optimizedImages?: number;
  rasterized?: boolean;
  resolution?: number | null;
};

export type CompressionBridge = {
  pick: (tool: string) => Promise<string[]>;

  compressionInfo: () => Promise<SelectedFile>;

  compressionPreview: (options: {
    target: number;
    mode: string;
  }) => Promise<Stats>;

  compressionSave: () => Promise<string>;
};

const compressionOptions: {
  mode: CompressionMode;
  label: string;
  description: string;
  target: number;
}[] = [
  {
    mode: "less",
    label: "High quality",
    description:
      "Conservative compression with minimal intended quality reduction.",
    target: 20,
  },
  {
    mode: "recommended",
    label: "Recommended compression",
    description:
      "Balance visual quality and file size while retaining PDF content.",
    target: 50,
  },
  {
    mode: "extreme",
    label: "Strong compression",
    description: "Prioritize smaller files using aggressive compression.",
    target: 75,
  },
  {
    mode: "custom",
    label: "Custom compression",
    description:
      "Automatically adjust compression to approach your desired file size.",
    target: 50,
  },
  {
    mode: "lossless",
    label: "Lossless optimization",
    description:
      "Optimize PDF structure without intentional image quality reduction.",
    target: 5,
  },
];

function formatSize(bytes: number): string {
  const value = Math.max(0, bytes);

  if (value >= 1073741824) {
    return `${(value / 1073741824).toFixed(2)} GB`;
  }

  if (value >= 1048576) {
    return `${(value / 1048576).toFixed(2)} MB`;
  }

  if (value >= 1024) {
    return `${(value / 1024).toFixed(2)} KB`;
  }

  return `${value} B`;
}

function clampTarget(value: number) {
  return Math.max(5, Math.min(95, Number.isFinite(value) ? value : 50));
}

function StatRow({
  label,
  value,
  color,
}: {
  label: string;
  value: string | number;
  color?: string;
}) {
  return (
    <View style={s.statRow}>
      <Text style={s.muted}>{label}</Text>

      <Text style={[s.statValue, color ? { color } : undefined]}>{value}</Text>
    </View>
  );
}

export function Compression({
  bridge,
  back,
}: {
  bridge?: CompressionBridge;
  back: () => void;
}) {
  const [file, setFile] = useState<SelectedFile | null>(null);

  const [mode, setMode] = useState<CompressionMode>("custom");

  const [target, setTarget] = useState("50");

  const [result, setResult] = useState<Stats | null>(null);

  const [loading, setLoading] = useState<LoadingState>("idle");

  const [message, setMessage] = useState("");

  const [isError, setIsError] = useState(false);

  const { width } = useWindowDimensions();

  const busy = loading !== "idle";

  const isDesktop = width > 850;

  const pct = clampTarget(Number(target));

  const isLossless = mode === "lossless";

  const allowRasterization = mode === "custom" || mode === "extreme";

  const targetSize = file ? Math.floor(file.size * (1 - pct / 100)) : 0;

  const selectedOption = compressionOptions.find(
    (option) => option.mode === mode,
  );

  const savedBytes = result
    ? Math.max(
        0,
        result.savedBytes ?? result.originalSize - result.compressedSize,
      )
    : 0;

  const remainingPercentage = result
    ? Math.max(
        0,
        Math.min(
          100,
          (result.compressedSize / Math.max(1, result.originalSize)) * 100,
        ),
      )
    : 100;

  const targetAchieved = result
    ? (result.targetAchieved ??
      result.compressedSize <=
        Math.floor(result.originalSize * (1 - result.target / 100)))
    : false;

  function clearMessage() {
    setMessage("");
    setIsError(false);
  }

  function handleError(error: unknown) {
    setIsError(true);

    setMessage(error instanceof Error ? error.message : String(error));
  }

  function chooseMode(value: CompressionMode) {
    if (busy) return;

    const selected = compressionOptions.find((option) => option.mode === value);

    setMode(value);

    if (selected && value !== "custom") {
      setTarget(String(selected.target));
    }

    setResult(null);
    clearMessage();
  }

  function updateTarget(value: number) {
    if (busy) return;

    setMode("custom");
    setTarget(String(clampTarget(value)));
    setResult(null);
    clearMessage();
  }

  function handleTargetChange(value: string) {
    if (busy) return;

    setMode("custom");

    setTarget(value.replace(/[^0-9]/g, "").slice(0, 2));

    setResult(null);
    clearMessage();
  }

  async function pick() {
    if (!bridge || busy) return;

    setLoading("picking");
    setFile(null);
    setResult(null);
    clearMessage();

    try {
      const files = await bridge.pick("compress");

      if (!files.length) return;

      const info = await bridge.compressionInfo();

      if (!info.size) {
        throw new Error("The selected PDF is empty.");
      }

      setFile(info);
    } catch (error) {
      handleError(error);
    } finally {
      setLoading("idle");
    }
  }

  async function preview() {
    if (!bridge || !file || busy) return;

    setLoading("compressing");
    setResult(null);
    clearMessage();

    try {
      const response = await bridge.compressionPreview({
        target: pct,
        mode,
      });

      setResult(response);
    } catch (error) {
      handleError(error);
    } finally {
      setLoading("idle");
    }
  }

  async function save() {
    if (!bridge || !result || busy) return;

    setLoading("saving");
    clearMessage();

    try {
      const response = await bridge.compressionSave();

      setMessage(response);
    } catch (error) {
      handleError(error);
    } finally {
      setLoading("idle");
    }
  }

  function getResultMessage() {
    if (!result) return "";

    if (result.reduction <= 0) {
      return "No smaller valid result was found. " + result.method;
    }

    if (isLossless) {
      return "Lossless optimization completed.";
    }

    if (targetAchieved) {
      return "The compressed PDF meets your " + "requested maximum file size.";
    }

    return (
      "The requested target could not be reached. " +
      "The smallest valid result found is available " +
      "to save."
    );
  }

  function getQualityDescription() {
    switch (mode) {
      case "less":
        return (
          "Prioritizes visual quality using " +
          "conservative embedded image compression."
        );

      case "recommended":
        return (
          "Optimizes embedded images without " + "rebuilding entire PDF pages."
        );

      case "extreme":
        return (
          "Uses aggressive image compression and " +
          "page rebuilding when necessary."
        );

      case "custom":
        return (
          "Attempts progressively stronger compression " +
          "until the requested file size is reached " +
          "or available profiles are exhausted."
        );

      case "lossless":
        return (
          "Optimizes internal PDF streams without " +
          "intentionally reducing image quality."
        );

      default:
        return "";
    }
  }

  const resultWarning =
    !!result && (result.reduction <= 0 || (!isLossless && !targetAchieved));

  return (
    <View style={s.container}>
      {/* Back navigation */}

      <Pressable
        disabled={busy}
        onPress={back}
        style={[s.backButton, busy && s.disabled]}
      >
        <Text style={s.link}>← All tools</Text>
      </Pressable>

      {/* Header */}

      <View style={s.header}>
        <Text style={s.title}>Compress PDF</Text>

        <Text style={s.subtitle}>
          Reduce PDF file size using adaptive, target-based compression.
        </Text>

        <View style={s.headerBadge}>
          <Text style={s.headerBadgeText}>✓ Private offline processing</Text>
        </View>
      </View>

      {/* Workspace */}

      <View
        style={[
          s.workspace,
          {
            flexDirection: isDesktop ? "row" : "column",
          },
        ]}
      >
        {/* LEFT PANEL */}

        <View style={[s.panel, s.flexPanel]}>
          <Text style={s.heading}>Your document</Text>

          <Text style={s.muted}>
            Select the PDF document you want to compress.
          </Text>

          {/* File selection */}

          <Pressable
            disabled={busy || !bridge}
            onPress={pick}
            style={({ pressed }) => [
              s.file,
              pressed && s.filePressed,
              (busy || !bridge) && s.disabled,
            ]}
          >
            <View style={s.fileIconContainer}>
              {loading === "picking" ? (
                <ActivityIndicator size="large" color="#2563eb" />
              ) : (
                <Text style={s.fileIcon}>PDF</Text>
              )}
            </View>

            <Text
              style={file ? s.fileName : s.uploadTitle}
              numberOfLines={2}
              ellipsizeMode="middle"
            >
              {file?.name || "Choose a PDF"}
            </Text>

            <Text style={s.muted}>
              {file ? formatSize(file.size) : "Select from your device"}
            </Text>

            {file && <Text style={s.changeFile}>Click to change document</Text>}
          </Pressable>

          {/* Selected file information */}

          {file && (
            <View style={s.details}>
              <StatRow
                label="Original file size"
                value={formatSize(file.size)}
              />

              <View style={s.divider} />

              <StatRow
                label="Compression mode"
                value={selectedOption?.label ?? ""}
              />

              {!isLossless && (
                <>
                  <View style={s.divider} />

                  <StatRow
                    label="Target reduction"
                    value={`${pct}%`}
                    color="#2563eb"
                  />

                  <StatRow
                    label="Desired file size"
                    value={formatSize(targetSize)}
                    color="#2563eb"
                  />

                  <StatRow
                    label="Desired space saved"
                    value={formatSize(file.size - targetSize)}
                  />
                </>
              )}
            </View>
          )}

          {/* Compression loading */}

          {loading === "compressing" && (
            <View style={s.processingBox}>
              <ActivityIndicator size="large" color="#2563eb" />

              <Text style={s.processingTitle}>Compressing your PDF</Text>

              <Text style={s.processingDescription}>
                {allowRasterization
                  ? "Testing compression profiles to approach your requested file size. Pages may be rebuilt if embedded image compression is insufficient."
                  : "Optimizing PDF streams and embedded images."}
              </Text>

              <Text style={s.processingDescription}>
                Large documents may take several minutes.
              </Text>
            </View>
          )}

          {/* Compression result */}

          {result && (
            <View style={s.resultContainer}>
              <View style={s.statRow}>
                <Text style={s.heading}>Compression result</Text>

                <View style={[s.resultBadge, resultWarning && s.warningBadge]}>
                  <Text
                    style={[
                      s.resultBadgeText,
                      resultWarning && s.warningBadgeText,
                    ]}
                  >
                    {result.reduction <= 0
                      ? "Unchanged"
                      : isLossless
                        ? "Completed"
                        : targetAchieved
                          ? "Target achieved"
                          : "Target not reached"}
                  </Text>
                </View>
              </View>

              {/* File size comparison */}

              <View style={s.resultSizes}>
                <View style={s.resultSizeItem}>
                  <Text style={s.muted}>Original size</Text>

                  <Text style={s.originalSize}>
                    {formatSize(result.originalSize)}
                  </Text>
                </View>

                <Text style={s.arrow}>→</Text>

                <View style={s.resultSizeItem}>
                  <Text style={s.muted}>Compressed size</Text>

                  <Text style={s.compressedSize}>
                    {formatSize(result.compressedSize)}
                  </Text>
                </View>
              </View>

              {/* Original file size bar */}

              <View style={s.barSection}>
                <StatRow label="Original file" value="100%" />

                <View style={s.originalBarTrack}>
                  <View style={s.originalBarFill} />
                </View>
              </View>

              {/* Actual compressed size bar */}

              <View style={s.barSection}>
                <StatRow
                  label="Compressed file"
                  value={`${remainingPercentage.toFixed(1)}%`}
                />

                <View style={s.progressTrack}>
                  <View
                    style={[
                      s.progressFill,
                      {
                        width: `${remainingPercentage}%`,
                      },
                    ]}
                  />
                </View>
              </View>

              {/* Target size bar */}

              {!isLossless && (
                <View style={s.barSection}>
                  <StatRow
                    label="Desired file size"
                    value={`${100 - result.target}%`}
                  />

                  <View style={s.targetTrack}>
                    <View
                      style={[
                        s.targetFill,
                        {
                          width: `${100 - result.target}%`,
                        },
                      ]}
                    />
                  </View>
                </View>
              )}

              {/* Actual savings */}

              <View style={s.savingsBox}>
                <Text style={s.savingsLabel}>Actual space saved</Text>

                <Text style={s.savingsValue}>
                  {result.reduction.toFixed(2)}%
                </Text>

                <Text style={s.savingsDescription}>
                  {formatSize(savedBytes)} saved
                </Text>
              </View>

              {/* Target comparison */}

              {!isLossless && (
                <View style={s.targetResultBox}>
                  <StatRow
                    label="Requested reduction"
                    value={`${result.target}%`}
                  />

                  <StatRow
                    label="Desired size"
                    value={formatSize(
                      result.targetSize ??
                        Math.floor(
                          result.originalSize * (1 - result.target / 100),
                        ),
                    )}
                  />

                  <StatRow
                    label="Actual compressed size"
                    value={formatSize(result.compressedSize)}
                  />

                  <StatRow
                    label="Actual reduction"
                    value={`${result.reduction.toFixed(2)}%`}
                    color="#15803d"
                  />

                  <StatRow
                    label="Target status"
                    value={targetAchieved ? "✓ Achieved" : "Not achieved"}
                    color={targetAchieved ? "#15803d" : "#b45309"}
                  />

                  {!targetAchieved && (
                    <StatRow
                      label="Additional reduction needed"
                      value={formatSize(
                        Math.max(
                          0,
                          result.compressedSize -
                            (result.targetSize ??
                              Math.floor(
                                result.originalSize * (1 - result.target / 100),
                              )),
                        ),
                      )}
                      color="#b45309"
                    />
                  )}
                </View>
              )}

              <View style={s.divider} />

              {/* Technical information */}

              <Text style={s.heading}>Compression details</Text>

              <StatRow label="Total pages" value={result.pages} />

              <StatRow
                label="Compression type"
                value={
                  result.reduction <= 0
                    ? "Original retained"
                    : result.rasterized
                      ? "Page-based compression"
                      : result.qualityPreserved
                        ? "Lossless"
                        : "Embedded image compression"
                }
              />

              {!result.rasterized && (
                <StatRow
                  label="Images optimized"
                  value={result.optimizedImages ?? 0}
                />
              )}

              {result.rasterized && (
                <>
                  <StatRow label="Pages rebuilt" value={result.pages} />

                  {result.resolution != null && (
                    <StatRow
                      label="Requested page resolution"
                      value={`${result.resolution} DPI`}
                    />
                  )}
                </>
              )}

              {result.qualityPreserved === false &&
                result.imageQuality !== undefined && (
                  <StatRow
                    label="JPEG quality setting"
                    value={`${result.imageQuality}/100`}
                  />
                )}

              {result.qualityPreserved === false &&
                !result.rasterized &&
                result.imageScale !== undefined && (
                  <StatRow
                    label="Image scaling profile"
                    value={`${Math.round(result.imageScale * 100)}%`}
                  />
                )}

              {result.qualityPreserved === false && (
                <Text style={s.methodText}>
                  Quality and resolution values describe encoder settings, not
                  measured visual quality.
                </Text>
              )}

              {/* Rasterization warning */}

              {result.rasterized && (
                <View style={s.warningNotice}>
                  <Text style={s.warningTitle}>
                    Page-based compression applied
                  </Text>

                  <Text style={s.warningNoticeText}>
                    The PDF pages were rebuilt as compressed images to reduce
                    file size.
                  </Text>

                  <Text style={s.warningNoticeText}>
                    Searchable text, selectable text, links, forms, bookmarks
                    and interactive features may no longer be available.
                  </Text>

                  <Text style={s.warningNoticeText}>
                    Review the compressed PDF before sharing or replacing any
                    existing copy.
                  </Text>
                </View>
              )}

              {/* Result status */}

              <View style={[s.resultNotice, resultWarning && s.warningNotice]}>
                <Text
                  style={[
                    s.resultNoticeText,
                    resultWarning && s.warningNoticeText,
                  ]}
                >
                  {getResultMessage()}
                </Text>
              </View>

              <Text style={s.methodText}>Method: {result.method}</Text>
            </View>
          )}
        </View>

        {/* RIGHT PANEL */}

        <View style={[s.panel, s.flexPanel]}>
          <Text style={s.heading}>Compression settings</Text>

          <Text style={s.muted}>
            Choose your preferred compression level and target file size.
          </Text>

          {/* Compression mode options */}

          {compressionOptions.map((option) => {
            const selected = mode === option.mode;

            return (
              <Pressable
                key={option.mode}
                disabled={busy}
                onPress={() => chooseMode(option.mode)}
                accessibilityRole="radio"
                accessibilityState={{
                  checked: selected,
                  disabled: busy,
                }}
                style={[
                  s.choice,
                  selected && s.choiceSelected,
                  busy && s.disabled,
                ]}
              >
                <View style={[s.radio, selected && s.radioSelected]}>
                  {selected && <View style={s.radioDot} />}
                </View>

                <View style={s.choiceContent}>
                  <View style={s.choiceHeader}>
                    <Text
                      style={[s.choiceTitle, selected && s.choiceTitleSelected]}
                    >
                      {option.label}
                    </Text>

                    {option.mode !== "custom" && option.mode !== "lossless" && (
                      <View style={s.percentBadge}>
                        <Text style={s.percentBadgeText}>
                          {option.target}% target
                        </Text>
                      </View>
                    )}
                  </View>

                  <Text style={s.choiceDescription}>{option.description}</Text>
                </View>
              </Pressable>
            );
          })}

          {/* Custom compression controls */}

          {mode === "custom" && (
            <View style={s.targetContainer}>
              <View style={s.statRow}>
                <Text style={s.heading}>Target reduction</Text>

                <Text style={s.targetPercentage}>{pct}%</Text>
              </View>

              <View style={s.targetControls}>
                <Pressable
                  disabled={busy || pct <= 5}
                  onPress={() => updateTarget(pct - 5)}
                  style={[s.controlButton, (busy || pct <= 5) && s.disabled]}
                >
                  <Text style={s.controlText}>−</Text>
                </Pressable>

                <TextInput
                  editable={!busy}
                  keyboardType="numeric"
                  value={target}
                  onChangeText={handleTargetChange}
                  onBlur={() => setTarget(String(pct))}
                  maxLength={2}
                  selectTextOnFocus
                  style={s.targetInput}
                />

                <Pressable
                  disabled={busy || pct >= 95}
                  onPress={() => updateTarget(pct + 5)}
                  style={[s.controlButton, (busy || pct >= 95) && s.disabled]}
                >
                  <Text style={s.controlText}>+</Text>
                </Pressable>
              </View>

              {/* Percentage presets */}

              <View style={s.presets}>
                {[10, 25, 50, 75, 90].map((value) => (
                  <Pressable
                    key={value}
                    disabled={busy}
                    onPress={() => updateTarget(value)}
                    style={[
                      s.preset,
                      pct === value && s.presetSelected,
                      busy && s.disabled,
                    ]}
                  >
                    <Text
                      style={[
                        s.presetText,
                        pct === value && s.presetTextSelected,
                      ]}
                    >
                      {value}%
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={s.targetRange}>
                <Text style={s.muted}>5%</Text>

                <Text style={s.muted}>95%</Text>
              </View>

              <View style={s.targetTrack}>
                <View
                  style={[
                    s.targetFill,
                    {
                      width: `${((pct - 5) / 90) * 100}%`,
                    },
                  ]}
                />
              </View>

              {/* Desired output size */}

              {file && (
                <View style={s.estimatedSize}>
                  <Text style={s.muted}>Desired maximum file size</Text>

                  <Text style={s.estimatedValue}>{formatSize(targetSize)}</Text>

                  <Text style={s.muted}>Original: {formatSize(file.size)}</Text>

                  <Text style={s.muted}>Requested reduction: {pct}%</Text>
                </View>
              )}

              <Text style={s.muted}>
                The engine attempts to reach this size using progressively
                stronger compression. The exact target is not guaranteed.
              </Text>
            </View>
          )}

          {/* Compression strategy information */}

          <View style={s.qualityInfo}>
            <Text style={s.qualityTitle}>
              {isLossless
                ? "Lossless optimization"
                : allowRasterization
                  ? "Target-based compression"
                  : "Quality-aware compression"}
            </Text>

            <Text style={s.qualityText}>{getQualityDescription()}</Text>

            <View style={s.qualityFeatures}>
              <Text style={s.qualityFeature}>
                ✓ Lossless stream optimization
              </Text>

              {!isLossless && (
                <Text style={s.qualityFeature}>
                  ✓ Embedded image optimization
                </Text>
              )}

              {allowRasterization ? (
                <>
                  <Text style={s.qualityFeature}>
                    ✓ Adaptive page compression fallback
                  </Text>

                  <Text style={s.qualityFeature}>
                    ✓ Progressive resolution adjustment
                  </Text>

                  <Text style={s.qualityFeature}>
                    ✓ Stops when the target is reached
                  </Text>
                </>
              ) : (
                <>
                  <Text style={s.qualityFeature}>
                    ✓ No whole-page rasterization
                  </Text>

                  <Text style={s.qualityFeature}>
                    ✓ Existing text intended to be retained
                  </Text>
                </>
              )}

              <Text style={s.qualityFeature}>✓ Private offline processing</Text>
            </View>
          </View>

          {/* Important fallback warning */}

          {allowRasterization && (
            <View style={s.warningNotice}>
              <Text style={s.warningTitle}>
                Important compression information
              </Text>

              <Text style={s.warningNoticeText}>
                This mode prioritizes your requested file size. If normal
                compression is insufficient, PDF pages may be converted into
                compressed images.
              </Text>

              <Text style={s.warningNoticeText}>
                Text may become less sharp or lose searchability. Links, forms
                and interactive features may also be lost.
              </Text>

              <Text style={s.warningNoticeText}>
                Choose High quality or Recommended compression if retaining
                searchable text and PDF structure is more important.
              </Text>
            </View>
          )}

          {/* About compression */}

          <View style={s.infoBox}>
            <Text style={s.infoTitle}>About PDF compression</Text>

            <Text style={s.infoText}>
              Compression depends on the document's images, fonts, page count
              and existing internal compression.
            </Text>

            <Text style={s.infoText}>
              The engine retains the smallest valid candidate found without
              overwriting your original PDF.
            </Text>

            <Text style={s.infoText}>
              Documents with detected digital signatures may be retained
              unchanged.
            </Text>
          </View>

          {/* Compress button */}

          <Pressable
            disabled={busy || !file || !bridge}
            onPress={preview}
            style={({ pressed }) => [
              s.button,
              (busy || !file || !bridge) && s.disabled,
              pressed && s.buttonPressed,
            ]}
          >
            {loading === "compressing" ? (
              <View style={s.buttonContent}>
                <ActivityIndicator size="small" color="#ffffff" />

                <Text style={s.buttonText}>Compressing PDF...</Text>
              </View>
            ) : (
              <Text style={s.buttonText}>
                {result ? "Compress again" : "Compress PDF"}
              </Text>
            )}
          </Pressable>

          {/* Save button */}

          {result && (
            <Pressable
              disabled={busy}
              onPress={save}
              style={({ pressed }) => [
                s.saveButton,
                busy && s.disabled,
                pressed && s.buttonPressed,
              ]}
            >
              {loading === "saving" ? (
                <View style={s.buttonContent}>
                  <ActivityIndicator size="small" color="#ffffff" />

                  <Text style={s.buttonText}>Saving PDF...</Text>
                </View>
              ) : (
                <Text style={s.buttonText}>
                  {result.reduction > 0
                    ? "↓ Save compressed PDF"
                    : "↓ Save original PDF"}
                </Text>
              )}
            </Pressable>
          )}

          {/* Status message */}

          {!!message && (
            <View
              style={[
                s.messageBox,
                isError
                  ? s.errorMessageBox
                  : message === "Cancelled"
                    ? s.neutralMessageBox
                    : s.successMessageBox,
              ]}
            >
              <Text
                selectable
                style={[
                  s.messageText,
                  isError
                    ? s.errorMessageText
                    : message === "Cancelled"
                      ? s.neutralMessageText
                      : s.successMessageText,
                ]}
              >
                {message}
              </Text>
            </View>
          )}

          {!bridge && (
            <Text style={s.muted}>
              PDF compression is available in the DocuTools desktop application.
            </Text>
          )}
        </View>
      </View>

      {/* Footer */}

      <Text style={s.footer}>
        Private by design · Your files stay on your device
      </Text>
    </View>
  );
}

// ==================================================
// STYLES
// ==================================================

const s = StyleSheet.create({
  container: {
    gap: 20,
  },

  backButton: {
    alignSelf: "flex-start",
    paddingVertical: 4,
  },

  link: {
    color: "#2563eb",
    fontSize: 14,
    fontWeight: "600",
  },

  header: {
    gap: 8,
  },

  title: {
    fontSize: 28,
    fontWeight: "700",
    color: "#17233b",
    letterSpacing: -0.5,
  },

  subtitle: {
    fontSize: 14,
    color: "#526178",
    lineHeight: 22,
  },

  headerBadge: {
    alignSelf: "flex-start",
    backgroundColor: "#eff6ff",
    borderColor: "#bfdbfe",
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },

  headerBadgeText: {
    color: "#1d4ed8",
    fontSize: 12,
    fontWeight: "600",
  },

  workspace: {
    gap: 16,
    alignItems: "stretch",
  },

  flexPanel: {
    flex: 1,
    minWidth: 0,
  },

  panel: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#dce2eb",
    padding: 20,
    gap: 14,
  },

  heading: {
    fontSize: 16,
    fontWeight: "600",
    color: "#17233b",
  },

  muted: {
    fontSize: 13,
    color: "#64748b",
    lineHeight: 20,
  },

  file: {
    borderWidth: 1.5,
    borderColor: "#a8b8ce",
    borderStyle: "dashed",
    paddingVertical: 28,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: "#f8fafc",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    minHeight: 180,
  },

  filePressed: {
    backgroundColor: "#eff6ff",
    borderColor: "#2563eb",
  },

  fileIconContainer: {
    width: 64,
    height: 64,
    borderRadius: 14,
    backgroundColor: "#dbeafe",
    alignItems: "center",
    justifyContent: "center",
  },

  fileIcon: {
    fontSize: 20,
    fontWeight: "700",
    color: "#2563eb",
  },

  uploadTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#17233b",
    textAlign: "center",
  },

  fileName: {
    fontSize: 12,
    fontWeight: "600",
    color: "#334155",
    textAlign: "center",
    lineHeight: 18,
    maxWidth: "95%",
  },

  changeFile: {
    fontSize: 12,
    color: "#2563eb",
    fontWeight: "500",
  },

  details: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    padding: 14,
    gap: 12,
  },

  statRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },

  statValue: {
    fontSize: 13,
    fontWeight: "600",
    color: "#17233b",
    flexShrink: 1,
    textAlign: "right",
  },

  divider: {
    height: 1,
    backgroundColor: "#e2e8f0",
  },

  processingBox: {
    backgroundColor: "#eff6ff",
    borderWidth: 1,
    borderColor: "#bfdbfe",
    borderRadius: 12,
    padding: 24,
    alignItems: "center",
    gap: 12,
  },

  processingTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: "#1d4ed8",
  },

  processingDescription: {
    fontSize: 12,
    color: "#475569",
    textAlign: "center",
    lineHeight: 20,
  },

  resultContainer: {
    borderWidth: 1,
    borderColor: "#bbf7d0",
    borderRadius: 12,
    backgroundColor: "#f0fdf4",
    padding: 16,
    gap: 16,
  },

  resultBadge: {
    backgroundColor: "#dcfce7",
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },

  resultBadgeText: {
    color: "#15803d",
    fontSize: 11,
    fontWeight: "600",
  },

  warningBadge: {
    backgroundColor: "#fef3c7",
  },

  warningBadgeText: {
    color: "#92400e",
  },

  resultSizes: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },

  resultSizeItem: {
    flex: 1,
    gap: 5,
  },

  originalSize: {
    fontSize: 23,
    fontWeight: "700",
    color: "#64748b",
  },

  compressedSize: {
    fontSize: 23,
    fontWeight: "700",
    color: "#15803d",
  },

  arrow: {
    fontSize: 22,
    color: "#94a3b8",
  },

  barSection: {
    gap: 6,
  },

  originalBarTrack: {
    height: 10,
    backgroundColor: "#e2e8f0",
    borderRadius: 10,
    overflow: "hidden",
  },

  originalBarFill: {
    width: "100%",
    height: 10,
    backgroundColor: "#94a3b8",
    borderRadius: 10,
  },

  progressTrack: {
    height: 10,
    backgroundColor: "#dcfce7",
    borderRadius: 10,
    overflow: "hidden",
  },

  progressFill: {
    height: 10,
    backgroundColor: "#16a34a",
    borderRadius: 10,
  },

  savingsBox: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#bbf7d0",
    borderRadius: 10,
    padding: 18,
    alignItems: "center",
    gap: 5,
  },

  savingsLabel: {
    fontSize: 13,
    fontWeight: "500",
    color: "#166534",
  },

  savingsValue: {
    fontSize: 36,
    fontWeight: "700",
    color: "#15803d",
    letterSpacing: -1,
  },

  savingsDescription: {
    fontSize: 13,
    color: "#15803d",
  },

  targetResultBox: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    padding: 12,
    gap: 10,
  },

  resultNotice: {
    backgroundColor: "#ffffff",
    borderRadius: 8,
    padding: 12,
  },

  resultNoticeText: {
    fontSize: 12,
    color: "#166534",
    lineHeight: 19,
  },

  warningNotice: {
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: 10,
    padding: 14,
    gap: 8,
  },

  warningTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#92400e",
  },

  warningNoticeText: {
    fontSize: 12,
    color: "#92400e",
    lineHeight: 19,
  },

  methodText: {
    fontSize: 12,
    color: "#64748b",
    lineHeight: 18,
  },

  choice: {
    flexDirection: "row",
    alignItems: "flex-start",
    borderWidth: 1,
    borderColor: "#dce2eb",
    borderRadius: 10,
    padding: 14,
    gap: 12,
    backgroundColor: "#ffffff",
  },

  choiceSelected: {
    borderColor: "#2563eb",
    backgroundColor: "#eff6ff",
  },

  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: "#94a3b8",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },

  radioSelected: {
    borderColor: "#2563eb",
  },

  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#2563eb",
  },

  choiceContent: {
    flex: 1,
    gap: 6,
  },

  choiceHeader: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },

  choiceTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#17233b",
  },

  choiceTitleSelected: {
    color: "#1d4ed8",
  },

  choiceDescription: {
    fontSize: 12,
    color: "#64748b",
    lineHeight: 18,
  },

  percentBadge: {
    backgroundColor: "#e2e8f0",
    borderRadius: 5,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },

  percentBadgeText: {
    fontSize: 10,
    fontWeight: "600",
    color: "#475569",
  },

  targetContainer: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
    borderRadius: 10,
    padding: 14,
    gap: 12,
  },

  targetPercentage: {
    fontSize: 24,
    fontWeight: "700",
    color: "#2563eb",
  },

  targetControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },

  controlButton: {
    width: 44,
    height: 44,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },

  controlText: {
    fontSize: 24,
    fontWeight: "500",
    color: "#2563eb",
  },

  targetInput: {
    flex: 1,
    height: 44,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 8,
    textAlign: "center",
    fontSize: 16,
    fontWeight: "600",
    color: "#17233b",
  },

  presets: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },

  preset: {
    flexGrow: 1,
    borderWidth: 1,
    borderColor: "#dce2eb",
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignItems: "center",
    backgroundColor: "#ffffff",
  },

  presetSelected: {
    backgroundColor: "#2563eb",
    borderColor: "#2563eb",
  },

  presetText: {
    fontSize: 12,
    color: "#475569",
    fontWeight: "600",
  },

  presetTextSelected: {
    color: "#ffffff",
  },

  targetRange: {
    flexDirection: "row",
    justifyContent: "space-between",
  },

  targetTrack: {
    height: 10,
    borderRadius: 10,
    backgroundColor: "#dbeafe",
    overflow: "hidden",
  },

  targetFill: {
    height: 10,
    backgroundColor: "#2563eb",
    borderRadius: 10,
  },

  estimatedSize: {
    backgroundColor: "#eff6ff",
    borderWidth: 1,
    borderColor: "#bfdbfe",
    borderRadius: 8,
    padding: 12,
    gap: 5,
  },

  estimatedValue: {
    fontSize: 26,
    fontWeight: "700",
    color: "#1d4ed8",
  },

  qualityInfo: {
    borderWidth: 1,
    borderColor: "#bbf7d0",
    backgroundColor: "#f0fdf4",
    borderRadius: 10,
    padding: 14,
    gap: 8,
  },

  qualityTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#15803d",
  },

  qualityText: {
    fontSize: 12,
    color: "#166534",
    lineHeight: 19,
  },

  qualityFeatures: {
    gap: 6,
    marginTop: 4,
  },

  qualityFeature: {
    fontSize: 12,
    fontWeight: "500",
    color: "#166534",
    lineHeight: 18,
  },

  infoBox: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    padding: 12,
    gap: 7,
  },

  infoTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: "#334155",
  },

  infoText: {
    fontSize: 12,
    color: "#64748b",
    lineHeight: 19,
  },

  button: {
    backgroundColor: "#2563eb",
    paddingVertical: 15,
    paddingHorizontal: 16,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
  },

  saveButton: {
    backgroundColor: "#16a34a",
    paddingVertical: 15,
    paddingHorizontal: 16,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
  },

  buttonContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },

  buttonText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "600",
    textAlign: "center",
  },

  buttonPressed: {
    opacity: 0.85,
  },

  disabled: {
    opacity: 0.5,
  },

  messageBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
  },

  messageText: {
    fontSize: 12,
    lineHeight: 19,
  },

  errorMessageBox: {
    backgroundColor: "#fef2f2",
    borderColor: "#fecaca",
  },

  errorMessageText: {
    color: "#b91c1c",
  },

  successMessageBox: {
    backgroundColor: "#f0fdf4",
    borderColor: "#bbf7d0",
  },

  successMessageText: {
    color: "#166534",
  },

  neutralMessageBox: {
    backgroundColor: "#f8fafc",
    borderColor: "#e2e8f0",
  },

  neutralMessageText: {
    color: "#64748b",
  },

  footer: {
    fontSize: 12,
    color: "#94a3b8",
    textAlign: "center",
    paddingVertical: 12,
  },
});
