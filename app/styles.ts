
import { StyleSheet } from "react-native";

export const styles = StyleSheet.create({
  root: {
    backgroundColor: "#f5f7fb",
    flex: 1,
  },

  content: {
    padding: 32,
    maxWidth: 1400,
    width: "100%",
    alignSelf: "center",
    gap: 20,
  },

  brand: {
    fontSize: 30,
    fontWeight: "800",
    color: "#17233b",
  },

  sub: {
    color: "#526178",
    fontSize: 14,
    width: "80%",
  },

  heading: {
    fontSize: 25,
    fontWeight: "700",
    color: "#17233b",
  },

  input: {
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: "#dce2eb",
    padding: 14,
    borderRadius: 9,
  },

  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },

  card: {
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: "#dce2eb",
    borderRadius: 12,
    padding: 18,
    minHeight: 100,
    gap: 10,
  },

  cardLarge: {
    width: "24%",
  },

  cardMedium: {
    width: "48%",
  },

  cardSmall: {
    width: "100%",
  },

  cardIcon: {
    fontSize: 24,
  },

  iconGreen: {
    color: "#16804a",
  },

  iconBlue: {
    color: "#2563eb",
  },

  iconRed: {
    color: "#dc2626",
  },

  iconOrange: {
    color: "#d97706",
  },

  label: {
    fontSize: 16,
    fontWeight: "600",
    color: "#17233b",
  },

  drop: {
    borderWidth: 2,
    borderStyle: "dashed",
    borderColor: "#a8b8ce",
    padding: 40,
    alignItems: "center",
    gap: 12,
    borderRadius: 12,
  },

  button: {
    backgroundColor: "#2563eb",
    padding: 16,
    borderRadius: 9,
    alignItems: "center",
  },

  buttonText: {
    color: "white",
    fontWeight: "600",
  },

  disabled: {
    opacity: 0.5,
  },

  link: {
    color: "#2563eb",
  },

  footer: {
    color: "#64748b",
    marginTop: 24,
  },

  fileList: {
    width: "100%",
    alignItems: "center",
    gap: 6,
  },

  fileName: {
    fontSize: 12,
    fontWeight: "500",
    color: "#526178",
    textAlign: "center",
    lineHeight: 18,
    maxWidth: "90%",
  },

  fileCount: {
    fontSize: 11,
    color: "#16a34a",
    fontWeight: "500",
    marginTop: 4,
  },

  uploadPlaceholder: {
    fontSize: 13,
    color: "#64748b",
    textAlign: "center",
  },
});

export const iconStyles = [
  styles.iconGreen,
  styles.iconBlue,
  styles.iconRed,
  styles.iconOrange,
];
