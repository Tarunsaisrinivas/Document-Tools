import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
export const u = StyleSheet.create({
  panel: {
    backgroundColor: "white",
    padding: 20,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#dfe6ef",
    gap: 15,
  },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  title: { fontSize: 19, fontWeight: "700", color: "#162840" },
  label: { fontSize: 14, fontWeight: "600", color: "#465976" },
  input: {
    color: "#142943",
    fontSize: 16,
    padding: 12,
    borderWidth: 1,
    borderRadius: 10,
    borderColor: "#cfdbe8",
    backgroundColor: "#fafcff",
  },
  result: {
    backgroundColor: "#123452",
    padding: 22,
    borderRadius: 16,
    gap: 10,
  },
  value: { color: "white", fontSize: 29, fontWeight: "700" },
  hint: { color: "#bdece7", fontSize: 15 },
});
export function Button({
  name,
  on,
  active = false,
  disabled = false,
}: {
  name: string;
  on: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={on}
      style={({ pressed }) => ({
        backgroundColor: active ? "#08786e" : "#edf3fa",
        paddingHorizontal: 14,
        paddingVertical: 13,
        borderRadius: 11,
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ color: active ? "white" : "#224567", fontWeight: "700" }}>
        {name}
      </Text>
    </Pressable>
  );
}
export function Choices({
  items,
  value,
  set,
}: {
  items: string[];
  value: string;
  set: (v: string) => void;
}) {
  return (
    <View style={u.row}>
      {items.map((x) => (
        <Button key={x} name={x} active={value === x} on={() => set(x)} />
      ))}
    </View>
  );
}
export function Field({
  name,
  value,
  set,
  num = false,
  multi = false,
}: {
  name: string;
  value: string;
  set: (v: string) => void;
  num?: boolean;
  multi?: boolean;
}) {
  return (
    <View style={{ gap: 6, minWidth: 115, flexGrow: 1 }}>
      <Text style={u.label}>{name}</Text>
      <TextInput
        accessibilityLabel={name}
        style={[u.input, multi && { minHeight: 90, textAlignVertical: "top" }]}
        keyboardType={num ? "numbers-and-punctuation" : "default"}
        multiline={multi}
        value={value}
        onChangeText={set}
      />
    </View>
  );
}
