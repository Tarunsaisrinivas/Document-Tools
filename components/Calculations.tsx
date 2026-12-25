import { useState } from "react";
import { View, Text, Pressable } from "react-native";
import { u, Button, Choices, Field } from "./ui";
import { groups, evaluate, convert, gst, investment } from "./math";
const money = (n: number) =>
  n.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
function Result({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <View style={u.result}>
      <Text style={u.hint}>{label}</Text>
      <Text selectable style={u.value}>
        {value}
      </Text>
      {detail && (
        <Text selectable style={u.hint}>
          {detail}
        </Text>
      )}
    </View>
  );
}
function Keypad() {
  const [expr, set] = useState("");
  const [done, finish] = useState(false);
  const n = evaluate(expr);
  const answer = Number.isFinite(n) ? String(+n.toPrecision(14)) : "";
  function press(k: string) {
    if (k === "=") {
      if (answer) {
        set(answer);
        finish(true);
      }
      return;
    }
    set(
      k === "AC"
        ? ""
        : k === "⌫"
          ? expr.slice(0, -1)
          : (done && /[0-9.]/.test(k) ? "" : expr) + k,
    );
    finish(false);
  }
  return (
    <>
      <Result
        label={expr || "Expression"}
        value={answer || (!expr ? "0" : "—")}
        detail={
          expr && !answer
            ? "Complete the expression or check for division by zero."
            : ""
        }
      />
      {["AC ⌫ % ÷", "7 8 9 ×", "4 5 6 −", "1 2 3 +", "0 . ="].map((row) => (
        <View key={row} style={u.row}>
          {row.split(" ").map((k) => (
            <Pressable
              accessibilityRole="button"
              key={k}
              onPress={() => press(k)}
              style={({ pressed }) => ({
                flex: k === "=" ? 2 : 1,
                paddingVertical: 17,
                borderRadius: 13,
                backgroundColor: pressed
                  ? "#bfdad9"
                  : k === "="
                    ? "#08786e"
                    : /\d/.test(k)
                      ? "#f1f5fa"
                      : "#d9f4ed",
              })}
            >
              <Text
                style={{
                  textAlign: "center",
                  fontSize: 21,
                  fontWeight: "600",
                  color: k === "=" ? "white" : "#173751",
                }}
              >
                {k}
              </Text>
            </Pressable>
          ))}
        </View>
      ))}
      <Text style={u.label}>% divides the preceding number by 100.</Text>
    </>
  );
}
function Converter({ area }: { area: boolean }) {
  const [g, group] = useState(area ? "Area" : "Length");
  const [a, from] = useState(0),
    [b, to] = useState(1),
    [v, set] = useState("1");
  const units = Object.keys(groups[g]);
  const n = convert(+v, g, units[a], units[b]);
  return (
    <>
      {!area && (
        <Choices
          items={Object.keys(groups)}
          value={g}
          set={(x) => {
            group(x);
            from(0);
            to(1);
          }}
        />
      )}
      <Field name="From" num value={v} set={set} />
      <Choices
        items={units}
        value={units[a]}
        set={(x) => from(units.indexOf(x))}
      />
      <View style={u.row}>
        <Text style={u.title}>To</Text>
        <Button
          name="⇅ Swap"
          on={() => {
            from(b);
            to(a);
          }}
        />
      </View>
      <Choices
        items={units}
        value={units[b]}
        set={(x) => to(units.indexOf(x))}
      />
      <Result
        label={units[b]}
        value={
          v.trim() && Number.isFinite(n)
            ? String(+n.toPrecision(12))
            : "Enter a number"
        }
      />
    </>
  );
}
function Finance({ tax }: { tax: boolean }) {
  const [v, set] = useState("10000"),
    [rate, r] = useState(tax ? "18" : "12"),
    [years, y] = useState("10");
  const modes = tax ? ["Add GST", "Remove GST"] : ["Monthly SIP", "Lump sum"];
  const [mode, choose] = useState(modes[0]);
  const sip = mode === modes[0];
  const t = gst(+v, +rate, !sip),
    i = investment(+v, +rate, +years * 12, sip);
  const valid =
    [v, rate, ...(tax ? [] : [years])].every(
      (x) => x.trim() && +x >= 0 && Number.isFinite(+x),
    ) &&
    (tax
      ? Number.isFinite(t.total)
      : +years > 0 &&
        Number.isInteger(+years * 12) &&
        Number.isFinite(i.total));
  return (
    <>
      <Choices items={modes} value={mode} set={choose} />
      <Field
        name={
          tax
            ? sip
              ? "Amount before GST"
              : "Amount including GST"
            : sip
              ? "Monthly contribution"
              : "Initial investment"
        }
        num
        value={v}
        set={set}
      />
      <Field
        name={tax ? "GST rate (%)" : "Annual return (%)"}
        num
        value={rate}
        set={r}
      />
      {tax ? (
        <Choices items={["0", "5", "12", "18", "28"]} value={rate} set={r} />
      ) : (
        <Field name="Duration in years" num value={years} set={y} />
      )}
      {!valid ? (
        <Text>
          Use non-negative numbers and a positive investment duration in whole
          months.
        </Text>
      ) : tax ? (
        <Result
          label={sip ? "Total including GST" : "Base amount"}
          value={money(sip ? t.total : t.base)}
          detail={
            "GST   " +
            money(t.tax) +
            "   •   " +
            (sip ? "Base   " + money(t.base) : "Total   " + money(t.total))
          }
        />
      ) : (
        <Result
          label="Estimated value"
          value={money(i.total)}
          detail={
            "Invested   " +
            money(i.principal) +
            "   •   Gain   " +
            money(i.gain)
          }
        />
      )}
      {!tax && (
        <Text style={u.label}>
          Monthly compounding. SIP deposits at the start of each month.
          Estimates exclude fees and taxes.
        </Text>
      )}
    </>
  );
}
export function Calculations({ id }: { id: string }) {
  return (
    <View style={u.panel}>
      {id === "calc" ? (
        <Keypad />
      ) : id === "units" || id === "area" ? (
        <Converter area={id === "area"} />
      ) : (
        <Finance tax={id === "gst"} />
      )}
    </View>
  );
}
