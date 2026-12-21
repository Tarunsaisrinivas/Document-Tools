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
const tools = [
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
];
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
  const filteredTools = tools.filter((item) =>
    item[1].toLowerCase().includes(query.toLowerCase()),
  );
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
    <ScrollView style={s.root} contentContainerStyle={s.content}>
      <Text style={s.brand}>DocuTools</Text>
      <Text style={s.sub}>OFFLINE DOCUMENT WORKSPACE</Text>
      {!bridge && (
        <Text style={s.sub}>Open in Electron to enable local conversions.</Text>
      )}
      {!tool ? (
        <>
          <Text style={s.heading}>All document tools</Text>
          <TextInput
            style={s.input}
            placeholder="Search tools"
            value={query}
            onChangeText={setQuery}
          />
          <View style={s.grid}>
            {filteredTools.map(([id, name], index) => (
              <Pressable
                key={id}
                style={[s.card, cardSize]}
                onPress={() => selectTool(id)}
              >
                <Text
                  style={[s.cardIcon, iconStyles[index % iconStyles.length]]}
                >
                  ▤
                </Text>
                <Text style={s.label}>{name}</Text>
              </Pressable>
            ))}
          </View>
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
