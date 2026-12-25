import { useState, useRef } from "react";
import { Platform, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { printToFileAsync } from "expo-print";
import { shareAsync } from "expo-sharing";
import { Button, u } from "./ui";
export function Paper({ html, valid }: { html: string; valid: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [busy, set] = useState(false),
    [msg, message] = useState("");
  async function save() {
    set(true);
    message("");
    try {
      if (Platform.OS === "web") {
        frame.current?.contentWindow?.print();
      } else {
        const { uri } = await printToFileAsync({
          html,
          width: 595,
          height: 842,
        });
        await shareAsync(uri, { mimeType: "application/pdf" });
      }
    } catch (e) {
      message(String(e));
    } finally {
      set(false);
    }
  }
  return (
    <View style={[u.panel, { padding: 12 }]}>
      <View style={[u.row, { justifyContent: "space-between" }]}>
        <Text style={u.title}>Live preview</Text>
        <Button
          active
          name={Platform.OS === "web" ? "Print / Save PDF" : "Export PDF"}
          on={save}
          disabled={!valid || busy}
        />
      </View>
      {!valid && (
        <Text>
          Complete the business name and check all invoice fields before export.
        </Text>
      )}
      {!!msg && <Text>{msg}</Text>}
      {Platform.OS === "web" ? (
        <iframe
          ref={frame}
          title="Document preview"
          style={{ width: "100%", height: 680, border: "1px solid #dde4ec" }}
          srcDoc={html}
        />
      ) : (
        <WebView
          style={{ height: 600 }}
          javaScriptEnabled={false}
          originWhitelist={["*"]}
          source={{ html }}
        />
      )}
    </View>
  );
}
