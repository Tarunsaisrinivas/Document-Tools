import { useState, useEffect } from "react";
import { View, Text, Image, Platform } from "react-native";
import { launchImageLibraryAsync, ImagePickerAsset } from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { shareAsync } from "expo-sharing";
import { Button, Choices, Field, u } from "./ui";
export function Photo({ crop }: { crop: boolean }) {
  const [pic, image] = useState<ImagePickerAsset>();
  const [w, W] = useState(""),
    [h, H] = useState(""),
    [x, X] = useState("0"),
    [y, Y] = useState("0");
  const [locked, lock] = useState(true),
    [format, choose] = useState("PNG"),
    [busy, wait] = useState(false),
    [msg, message] = useState("");
  useEffect(
    () => () => {
      if (pic?.uri.startsWith("blob:")) URL.revokeObjectURL(pic.uri);
    },
    [pic],
  );
  function reset(p: ImagePickerAsset) {
    W(String(p.width));
    H(String(p.height));
    X("0");
    Y("0");
    message("");
  }
  async function pick() {
    try {
      const result = await launchImageLibraryAsync({ quality: 1 });
      if (result.canceled) return;
      const p = result.assets[0];
      if (!p.width || !p.height) throw Error("Choose a supported image.");
      image(p);
      reset(p);
    } catch (e) {
      message(String(e));
    }
  }
  const size = { width: +w, height: +h };
  const valid =
    pic &&
    [w, h, x, y].every((n) => /^\d+$/.test(n)) &&
    +w > 0 &&
    +h > 0 &&
    (crop
      ? +x + +w <= pic.width && +y + +h <= pic.height
      : +w * +h <= 32000000 && Math.max(+w, +h) <= 16000);
  async function save() {
    if (!pic || !valid) return;
    wait(true);
    message("");
    try {
      const out = await manipulateAsync(
        pic.uri,
        [
          crop
            ? { crop: { ...size, originX: +x, originY: +y } }
            : { resize: size },
        ],
        {
          format: format === "PNG" ? SaveFormat.PNG : SaveFormat.JPEG,
          compress: 0.95,
        },
      );
      if (Platform.OS === "web") {
        const link = document.createElement("a");
        link.href = out.uri;
        link.download = (crop ? "crop." : "resize.") + format.toLowerCase();
        link.click();
        setTimeout(() => URL.revokeObjectURL(out.uri), 60000);
      } else await shareAsync(out.uri);
    } catch (e) {
      message(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <View style={u.panel}>
      <View style={u.row}>
        <Button
          active
          name={pic ? "Change image" : "Choose an image"}
          on={pick}
          disabled={busy}
        />
        {pic && <Button name="Reset" on={() => reset(pic)} />}
      </View>
      {pic ? (
        <>
          <Text style={u.label}>
            Original · {pic.width} × {pic.height} px
          </Text>
          <View
            style={{
              backgroundColor: "#eaf0f6",
              padding: 12,
              borderRadius: 14,
              alignItems: "center",
            }}
          >
            <View
              style={{
                width: "100%",
                maxWidth: (325 * pic.width) / pic.height,
                aspectRatio: pic.width / pic.height,
              }}
            >
              <Image
                source={{ uri: pic.uri }}
                style={{ width: "100%", height: "100%" }}
              />
              {crop && valid && (
                <View
                  style={{
                    position: "absolute",
                    borderWidth: 2,
                    borderColor: "#28ffc1",
                    backgroundColor: "#14b89b33",
                    left: `${(100 * +x) / pic.width}%`,
                    top: `${(100 * +y) / pic.height}%`,
                    width: `${(100 * +w) / pic.width}%`,
                    height: `${(100 * +h) / pic.height}%`,
                  }}
                />
              )}
            </View>
          </View>
          {crop ? (
            <>
              <Text style={u.label}>
                The green frame shows the area to keep.
              </Text>
              <View style={u.row}>
                {[1, 4 / 3, 16 / 9].map((ratio, i) => (
                  <Button
                    key={i}
                    name={["Square", "4:3", "16:9"][i]}
                    on={() => {
                      const a = Math.round(
                          Math.min(pic.width, pic.height * ratio),
                        ),
                        b = Math.min(pic.height, Math.round(a / ratio));
                      W(String(a));
                      H(String(b));
                      X(String(Math.floor((pic.width - a) / 2)));
                      Y(String(Math.floor((pic.height - b) / 2)));
                    }}
                  />
                ))}
              </View>
              <View style={u.row}>
                <Field num name="Left (px)" value={x} set={X} />
                <Field num name="Top (px)" value={y} set={Y} />
              </View>
            </>
          ) : (
            <Button
              name={locked ? "Aspect ratio locked" : "Free proportions"}
              active={locked}
              on={() => {
                if (!locked)
                  H(String(Math.round((+w * pic.height) / pic.width)));
                lock(!locked);
              }}
            />
          )}
          <View style={u.row}>
            <Field
              num
              name="Width (px)"
              value={w}
              set={(n) => {
                W(n);
                if (!crop && locked)
                  H(String(Math.round((+n * pic.height) / pic.width)));
              }}
            />
            <Field
              num
              name="Height (px)"
              value={h}
              set={(n) => {
                H(n);
                if (!crop && locked)
                  W(String(Math.round((+n * pic.width) / pic.height)));
              }}
            />
          </View>
          {!valid && (
            <Text>
              {crop
                ? "Keep the crop inside the original image using whole pixels."
                : "Use positive whole pixels up to 32 MP and 16,000 px per side."}
            </Text>
          )}
          <Choices items={["PNG", "JPEG"]} value={format} set={choose} />
          <Button
            active
            name={busy ? "Processing…" : "Export " + format}
            disabled={!valid || busy}
            on={save}
          />
        </>
      ) : (
        <Text style={u.label}>
          Edit a local photo and export a new copy. Your original stays
          unchanged.
        </Text>
      )}
      {!!msg && <Text>{msg}</Text>}
    </View>
  );
}
