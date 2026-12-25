import { useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  useWindowDimensions,
} from "react-native";
import { Watermark, type WatermarkBridge } from "../components/watermark";
import { Compression, type CompressionBridge } from "../components/compression";
import { styles as s, iconStyles } from "./styles";
import { Calculations } from "../components/Calculations";
import { Photo } from "../components/Photo";
import { Designer } from "../components/Designer";
import { Choices, Button, u } from "../components/ui";
const sections: Record<string, string[][]> = {
  Calculations: [
    ["calc", "Calculator", "+"],
    ["units", "Unit converter", "⇄"],
    ["area", "Area converter", "ft²"],
    ["gst", "GST calculator", "%"],
    ["invest", "Investment calculator", "↗"],
  ],
  Images: [
    ["resize", "Image resizer", "⤢"],
    ["crop", "Image cropper", "▣"],
  ],
  Design: [
    ["invoice", "Invoice generator", "≡"],
    ["letter", "Letterhead designer", "Aa"],
  ],
  Documents: [
    ["excelPdf", "Excel to PDF"],
    ["excelWord", "Excel to Word"],
    ["wordPdf", "Word to PDF"],
    ["pdfWord", "PDF to Word"],
    ["pdfExcel", "PDF to Excel"],
    ["pptPdf", "PPT to PDF"],
    ["csvExcel", "CSV to Excel"],
    ["htmlPdf", "HTML to PDF"],
    ["textPdf", "Text to PDF"],
    ["merge", "Merge PDF"],
    ["split", "Split PDF"],
    ["compress", "Compress PDF"],
    ["unlock", "Unlock PDF"],
    ["protect", "Protect PDF"],
    ["rotate", "Rotate PDF"],
    ["watermark", "Watermark PDF"],
  ],
};
const tools = Object.values(sections).flat();
const options: Record<string, string> = {
  split: "Page range (1-3)",
  rotate: "Angle (90, 180, 270)",
  watermark: "Watermark text (Latin characters)",
  unlock: "Current password",
  protect: "New password",
};
const toolDescriptions: Record<string, string> = {
  wordPdf: "DOCX only; basic formatting",
  excelPdf: "XLSX only; table rendering",
  pptPdf: "PPTX only; slide text, not original layout",
  compress: "Adaptive PDF compression with adjustable quality and size",
  protect: "Requires bundled QPDF",
  unlock: "Requires bundled QPDF",
};
type Bridge = CompressionBridge &
  WatermarkBridge & {
    run: (r: { tool: string; option: string }) => Promise<string>;
  };
export default function Home() {
  const [tool, setTool] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [option, setOption] = useState("");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const { width } = useWindowDimensions();
  const bridge = (globalThis as typeof globalThis & { desktop?: Bridge })
    .desktop;
  const cardSize =
    width > 900 ? s.cardLarge : width > 550 ? s.cardMedium : s.cardSmall;
  const [category, choose] = useState("All");
  const matches = Object.entries(sections)
    .map(([name, list]) => ({
      name,
      list: list.filter(
        ([id, label]) =>
          (query.trim() || category === "All" || category === name) &&
          (label + " " + name + " " + id)
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
      ),
    }))
    .filter((x) => x.list.length);
  const selectedTool = tools.find((item) => item[0] === tool);
  const isPasswordTool = tool === "unlock" || tool === "protect";
  const locked = busy || picking;
  const isConvertDisabled = !bridge || locked || !files.length;
  function selectTool(id: string) {
    setTool(id);
    setFiles([]);
    setOption("");
    setMessage("");
  }
  async function pick() {
    if (!bridge || locked) return;
    setPicking(true);
    setFiles([]);
    setMessage("");
    try {
      setFiles(await bridge.pick(tool));
    } catch (error) {
      setMessage(String(error));
    } finally {
      setPicking(false);
    }
  }
  async function convert() {
    if (!bridge || isConvertDisabled) return;
    setBusy(true);
    setMessage("");
    try {
      setMessage(await bridge.run({ tool, option }));
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
      if (isPasswordTool) setOption("");
    }
  }
  if (selectedTool && !sections.Documents.includes(selectedTool))
    return (
      <ScrollView
        key={tool}
        keyboardShouldPersistTaps="handled"
        style={s.root}
        contentContainerStyle={[
          s.content,
          {
            padding: width < 600 ? 14 : 32,
            maxWidth: sections.Design.includes(selectedTool) ? 1220 : 760,
          },
        ]}
      >
        <View style={u.row}>
          <Button name="← All tools" on={() => selectTool("")} />
          <Text style={s.heading}>{selectedTool[1]}</Text>
        </View>
        {sections.Images.includes(selectedTool) ? (
          <Photo crop={tool === "crop"} />
        ) : sections.Design.includes(selectedTool) ? (
          <Designer invoice={tool === "invoice"} />
        ) : (
          <Calculations id={tool} />
        )}
      </ScrollView>
    );
  if (tool === "compress") {
    return (
      <ScrollView style={s.root} contentContainerStyle={s.content}>
        <Compression bridge={bridge} back={() => selectTool("")} />
      </ScrollView>
    );
  }

  if (tool === "watermark") {
    return (
      <ScrollView style={s.root} contentContainerStyle={s.content}>
        <Watermark bridge={bridge} back={() => selectTool("")} />
      </ScrollView>
    );
  }
  return (
    <ScrollView
      style={s.root}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[s.content, width < 600 && { padding: 14 }]}
    >
      <Text style={s.brand}>DocuTools</Text>
      <Text style={s.sub}>OFFLINE DOCUMENT WORKSPACE</Text>
      {!bridge && (
        <Text style={s.sub}>Open in Electron to enable local conversions.</Text>
      )}
      {!tool ? (
        <>
          <Choices
            items={["All", ...Object.keys(sections)]}
            value={category}
            set={(v) => {
              choose(v);
              setQuery("");
            }}
          />
          <TextInput
            style={s.input}
            placeholder="Search all tools"
            value={query}
            onChangeText={setQuery}
          />
          {!matches.length && <Text style={s.sub}>No matching tools</Text>}
          {matches.map(({ name, list }) => (
            <View key={name} style={{ gap: 12 }}>
              <Text style={u.title}>{name}</Text>
              <View style={s.grid}>
                {list.map(([id, name, icon], index) => (
                  <Pressable
                    key={id}
                    style={({ pressed }) => [
                      s.card,
                      width < 550 ? { width: "48%", padding: 12 } : cardSize,
                      pressed && { backgroundColor: "#dff3ef" },
                    ]}
                    onPress={() => selectTool(id)}
                  >
                    <Text
                      style={[
                        s.cardIcon,
                        iconStyles[index % iconStyles.length],
                      ]}
                    >
                      {icon || "▤"}
                    </Text>
                    <Text style={s.label}>{name}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ))}
        </>
      ) : (
        <>
          <Pressable disabled={locked} onPress={() => selectTool("")}>
            <Text style={s.link}>← All tools</Text>
          </Pressable>
          <Text style={s.heading}>{selectedTool?.[1]}</Text>
          {toolDescriptions[tool] && (
            <Text style={s.sub}>{toolDescriptions[tool]}</Text>
          )}
          <Pressable disabled={!bridge || locked} style={s.drop} onPress={pick}>
            <Text style={s.label}>
              {picking
                ? "Selecting…"
                : `Choose ${tool === "merge" ? "PDF files" : "a file"}`}
            </Text>
            {files.length > 0 ? (
              <View style={s.fileList}>
                {files.map((file, index) => (
                  <Text
                    key={`${file}-${index}`}
                    style={s.fileName}
                    numberOfLines={2}
                    ellipsizeMode="middle"
                  >
                    {file.split(/[\\/]/).pop()}
                  </Text>
                ))}
                <Text style={s.fileCount}>
                  {files.length} {files.length === 1 ? "file" : "files"}{" "}
                  selected
                </Text>
              </View>
            ) : (
              <Text style={s.uploadPlaceholder}>Select from your device</Text>
            )}
          </Pressable>
          {options[tool] && (
            <TextInput
              style={s.input}
              placeholder={options[tool]}
              value={option}
              onChangeText={setOption}
              secureTextEntry={isPasswordTool}
              editable={!locked}
            />
          )}
          <Pressable
            disabled={isConvertDisabled}
            style={[s.button, isConvertDisabled && s.disabled]}
            onPress={convert}
          >
            <Text style={s.buttonText}>
              {busy ? "Processing…" : "Convert and save"}
            </Text>
          </Pressable>
          <Text selectable style={s.sub}>
            {message}
          </Text>
        </>
      )}
      <Text style={s.footer}>
        Private by design · Files stay on your device
      </Text>
    </ScrollView>
  );
}
