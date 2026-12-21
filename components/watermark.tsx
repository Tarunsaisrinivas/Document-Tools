import { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  Image,
  ActivityIndicator,
  useWindowDimensions,
} from "react-native";
import { styles as s } from "./watermark.styles";

type Settings = {
  text: string;
  size: number;
  angle: number;
  opacity: number;
  x: number;
  y: number;
  color: string;
  font: string;
  style: string;
  scope: string;
  range: string;
  page: number;
};
type Preview = { uri: string; width: number; height: number; count: number };
export type WatermarkBridge = {
  pick: (tool: string) => Promise<string[]>;
  watermarkPreview: (request: {
    blank: boolean;
    page: number;
    settings: Settings;
  }) => Promise<Preview>;
  watermarkSave: (settings: Settings) => Promise<string>;
};
const defaults: Settings = {
  text: "CONFIDENTIAL",
  size: 48,
  angle: -45,
  opacity: 35,
  x: 0.5,
  y: 0.5,
  color: "#64748b",
  font: "Helvetica",
  style: "regular",
  scope: "all",
  range: "",
  page: 1,
};
const positions = [
  "Top left",
  "Top center",
  "Top right",
  "Middle left",
  "Center",
  "Middle right",
  "Bottom left",
  "Bottom center",
  "Bottom right",
];
function Choice({
  label,
  active,
  onPress,
  disabled = false,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={[s.choice, active && s.active, disabled && s.disabled]}
    >
      <Text style={[s.choiceText, active && s.activeText]}>{label}</Text>
    </Pressable>
  );
}
function NumberField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (n: number) => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <View style={s.row}>
        <Choice
          label="−"
          disabled={disabled || value <= min}
          onPress={() => onChange(clamp(value - step))}
        />
        <TextInput
          style={[s.input, s.number]}
          editable={!disabled}
          value={draft}
          keyboardType="numeric"
          selectTextOnFocus
          onChangeText={(v) => {
            setDraft(v);
            if (
              v.trim() &&
              Number.isFinite(Number(v)) &&
              Number(v) >= min &&
              Number(v) <= max
            )
              onChange(Number(v));
          }}
          onBlur={() => {
            const n = draft.trim() ? Number(draft) : value;
            const next = Number.isFinite(n) ? clamp(n) : value;
            onChange(next);
            setDraft(String(next));
          }}
        />
        <Choice
          label="+"
          disabled={disabled || value >= max}
          onPress={() => onChange(clamp(value + step))}
        />
      </View>
    </View>
  );
}
export function Watermark({
  bridge,
  back,
}: {
  bridge?: WatermarkBridge;
  back: () => void;
}) {
  const [config, setConfig] = useState(defaults);
  const [file, setFile] = useState("");
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(1);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewKey, setPreviewKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [operation, setOperation] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const queue = useRef<Promise<void>>(Promise.resolve());
  const { width } = useWindowDimensions();
  const [stageWidth, setStageWidth] = useState(0);
  const requestKey = JSON.stringify([file, page, config]);
  const current = previewKey === requestKey;
  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setConfig((c) => ({ ...c, [key]: value }));
    setMessage("");
  };
  useEffect(() => {
    if (!bridge || operation) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      queue.current = queue.current
        .catch(() => { })
        .then(async () => {
          if (cancelled) return;
          try {
            const result = await bridge.watermarkPreview({
              blank: !file,
              page,
              settings: { ...config, page },
            });
            if (!cancelled) {
              setPreview(result);
              setCount(result.count);
              setPreviewKey(requestKey);
            }
          } catch (e) {
            if (!cancelled) setError(String(e));
          } finally {
            if (!cancelled) setLoading(false);
          }
        });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bridge, file, page, config, requestKey, operation]);
  async function pick() {
    if (!bridge || operation) return;
    setOperation(true);
    setMessage("");
    setError("");
    try {
      await queue.current;
      const files = await bridge.pick("watermark");
      setFile(files[0] || "");
      setPage(1);
      setCount(1);
      setPreview(null);
      setPreviewKey("");
      setConfig((c) => ({ ...c, scope: "all", range: "" }));
    } catch (e) {
      setFile("");
      setPage(1);
      setCount(1);
      setPreview(null);
      setError(String(e));
    } finally {
      setOperation(false);
    }
  }
  async function save() {
    if (
      !bridge ||
      !file ||
      !current ||
      operation ||
      loading ||
      error ||
      !config.text.trim()
    )
      return;
    setOperation(true);
    setMessage("");
    try {
      await queue.current;
      setMessage(await bridge.watermarkSave({ ...config, page }));
    } catch (e) {
      setMessage(String(e));
    } finally {
      setOperation(false);
    }
  }
  const ratio = preview ? preview.width / preview.height : 595.28 / 841.89;
  const paperWidth = Math.max(
    1,
    Math.min(
      stageWidth ? stageWidth - 24 : width > 850 ? width * 0.32 : width - 100,
      460,
      580 * ratio
    )
  );
  const blankScale = paperWidth / 595.28;
  const showBlankFallback = !file && (!preview || !current);
  return (
    <View style={s.container}>
      <Pressable disabled={operation || loading} onPress={back}>
        <Text style={s.link}>← All tools</Text>
      </Pressable>
      <Text style={s.title}>Watermark PDF</Text>
      <Text style={s.muted}>
        Customize your watermark and preview the actual PDF before saving.
      </Text>
      <View
        style={[s.workspace, { flexDirection: width > 850 ? "row" : "column" }]}
      >
        <View style={s.panel}>
          <Pressable
            disabled={!bridge || operation}
            onPress={pick}
            style={s.upload}
          >
            <Text
              numberOfLines={2}
              ellipsizeMode="middle"
              style={file ? s.fileName : s.label}
            >
              {file || "Choose PDF file"}
            </Text>
            <Text style={s.muted}>
              {file ? "Click to change document" : "Select from your device"}
            </Text>
          </Pressable>
          <Text style={s.label}>Watermark text</Text>
          <TextInput
            style={s.input}
            editable={!operation}
            value={config.text}
            maxLength={200}
            onChangeText={(v) => update("text", v)}
          />
          <NumberField
            label="Font size (pt)"
            value={config.size}
            min={8}
            max={150}
            step={2}
            onChange={(v) => update("size", v)}
            disabled={operation}
          />
          <Text style={s.label}>Position</Text>
          <View style={s.positions}>
            {positions.map((p, i) => {
              const x = (i % 3) / 2,
                y = Math.floor(i / 3) / 2;
              return (
                <View key={p} style={s.position}>
                  <Choice
                    label={p}
                    active={config.x === x && config.y === y}
                    disabled={operation}
                    onPress={() => setConfig((c) => ({ ...c, x, y }))}
                  />
                </View>
              );
            })}
          </View>
          <NumberField
            label="Horizontal position (%)"
            value={Math.round(config.x * 100)}
            min={0}
            max={100}
            step={5}
            onChange={(v) => update("x", v / 100)}
            disabled={operation}
          />
          <NumberField
            label="Vertical position (%)"
            value={Math.round(config.y * 100)}
            min={0}
            max={100}
            step={5}
            onChange={(v) => update("y", v / 100)}
            disabled={operation}
          />
          <NumberField
            label="Rotation (°)"
            value={config.angle}
            min={-180}
            max={180}
            step={5}
            onChange={(v) => update("angle", v)}
            disabled={operation}
          />
          <NumberField
            label="Opacity (%)"
            value={config.opacity}
            min={5}
            max={100}
            step={5}
            onChange={(v) => update("opacity", v)}
            disabled={operation}
          />
          <Text style={s.label}>Font family</Text>
          <View style={s.row}>
            {["Helvetica", "Times", "Courier"].map((v) => (
              <Choice
                key={v}
                label={v}
                active={config.font === v}
                disabled={operation}
                onPress={() => update("font", v)}
              />
            ))}
          </View>
          <Text style={s.label}>Font style</Text>
          <View style={s.row}>
            {["regular", "bold", "italic"].map((v) => (
              <Choice
                key={v}
                label={v}
                active={config.style === v}
                disabled={operation}
                onPress={() => update("style", v)}
              />
            ))}
          </View>
          <Text style={s.label}>Text color</Text>
          <View style={s.row}>
            {["#64748b", "#000000", "#2563eb", "#dc2626", "#16a34a"].map(
              (v) => (
                <Pressable
                  key={v}
                  accessibilityLabel={v}
                  disabled={operation}
                  onPress={() => update("color", v)}
                  style={[
                    s.swatch,
                    { backgroundColor: v },
                    config.color === v && s.swatchActive,
                  ]}
                >
                  <Text style={s.white}>{config.color === v ? "✓" : ""}</Text>
                </Pressable>
              )
            )}
          </View>
          {/* <Text style={s.label}>Apply to pages</Text><View style={s.row}>{['all', 'current', 'range'].map(v => <Choice key={v} label={v} active={config.scope === v} disabled={operation || !file} onPress={() => update('scope', v)} />)}</View> */}
          {/* {config.scope === "range" && (
            <TextInput
              style={s.input}
              editable={!operation}
              placeholder="1-3, 5"
              value={config.range}
              onChangeText={(v) => update("range", v)}
            />
          )} */}
          <Choice
            label="Reset settings"
            disabled={operation}
            onPress={() => setConfig({ ...defaults })}
          />
          <Pressable
            disabled={
              !bridge ||
              !file ||
              !current ||
              loading ||
              operation ||
              !!error ||
              !config.text.trim()
            }
            onPress={save}
            style={[
              s.button,
              (!bridge ||
                !file ||
                !current ||
                loading ||
                operation ||
                !!error ||
                !config.text.trim()) &&
              s.disabled,
            ]}
          >
            <Text style={s.white}>
              {operation ? "Working…" : "Apply watermark & save PDF"}
            </Text>
          </Pressable>
          {!!message && (
            <Text selectable style={s.muted}>
              {message}
            </Text>
          )}
        </View>
        <View style={s.panel}>
          <Text style={s.label}>Live document preview</Text>
          <Text numberOfLines={2} ellipsizeMode="middle" style={s.previewName}>
            {file || "Blank A4 paper"}
          </Text>
          <Text style={s.muted}>
            {loading
              ? "Updating…"
              : current
                ? "Preview ready"
                : "Preview unavailable"}
          </Text>
          <View
            style={s.stage}
            onLayout={(e) => setStageWidth(e.nativeEvent.layout.width)}
          >
            <View
              style={[
                s.paper,
                { width: paperWidth, height: paperWidth / ratio },
              ]}
            >
              {preview && !showBlankFallback && (
                <Image
                  key={previewKey}
                  source={{ uri: preview.uri }}
                  resizeMode="contain"
                  style={s.image}
                  onError={() =>
                    setError("Unable to display the rendered PDF preview.")
                  }
                />
              )}
              {showBlankFallback && (
                <View
                  pointerEvents="none"
                  style={[
                    s.blankWatermark,
                    {
                      left: 0,
                      top: 0,
                      width: paperWidth,
                      height: paperWidth / ratio,
                      justifyContent:
                        config.y === 0
                          ? "flex-start"
                          : config.y === 1
                            ? "flex-end"
                            : "center",
                      alignItems:
                        config.x === 0
                          ? "flex-start"
                          : config.x === 1
                            ? "flex-end"
                            : "center",
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: config.size * blankScale,
                      color: config.color,
                      opacity: config.opacity / 100,
                      fontFamily:
                        config.font === "Times"
                          ? "serif"
                          : config.font === "Courier"
                            ? "monospace"
                            : "sans-serif",
                      fontWeight: config.style === "bold" ? "700" : "400",
                      fontStyle:
                        config.style === "italic" ? "italic" : "normal",
                      transform: [
                        {
                          translateX:
                            config.x > 0 && config.x < 1
                              ? (config.x - 0.5) * paperWidth
                              : 0,
                        },
                        {
                          translateY:
                            config.y > 0 && config.y < 1
                              ? ((config.y - 0.5) * paperWidth) / ratio
                              : 0,
                        },
                        { rotate: `${config.angle}deg` },
                      ],
                    }}
                  >
                    {config.text}
                  </Text>
                </View>
              )}
              {file && !preview && !loading && (
                <View style={s.overlay}>
                  <Text style={s.muted}>PDF preview unavailable</Text>
                </View>
              )}
              {loading && !showBlankFallback && (
                <View style={s.overlay}>
                  <ActivityIndicator color="#2563eb" />
                </View>
              )}
            </View>
          </View>
          <View style={s.navigation}>
            <Choice
              label="‹ Previous"
              disabled={operation || page <= 1}
              onPress={() => setPage((p) => p - 1)}
            />
            <Text style={s.label}>
              Page {page} / {count}
            </Text>
            <Choice
              label="Next ›"
              disabled={operation || page >= count}
              onPress={() => setPage((p) => p + 1)}
            />
          </View>
          {!!error && (
            <Text selectable style={s.error}>
              {error}
            </Text>
          )}
          {!bridge && (
            <Text style={s.muted}>
              Open in Electron to generate the preview.
            </Text>
          )}
          <Text style={s.muted}>
            Preview is rendered from a temporary PDF. Original document stays
            unchanged. Large text may extend beyond the page.
          </Text>
        </View>
      </View>
    </View>
  );
}
