import { useState } from "react";
import { View, Text, useWindowDimensions } from "react-native";
import { Field, Button, Choices, u } from "./ui";
import { Paper } from "./Paper";
const designs = [
  { name: "Studio", color: "#106960", layout: "Banner", font: "Sans" },
  { name: "Classic", color: "#82394c", layout: "Centered", font: "Serif" },
  { name: "Linear", color: "#284995", layout: "Sidebar", font: "Sans" },
];
const blank = { item: "", qty: "1", price: "0" };
const escapeText = (v: string) =>
  v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>");
const numeric = (s: string) =>
  /^(?:\d+\.?\d*|\.\d+)$/.test(s) && Number.isFinite(+s);
export function Designer({ invoice }: { invoice: boolean }) {
  const wide = useWindowDimensions().width >= 900;
  const [design, change] = useState(designs[0]);
  const [data, update] = useState({
    business: "",
    contact: "",
    client: "",
    number: "INV-001",
    date: new Date().toLocaleDateString(),
    body: "",
    footer: "",
    currency: "INR",
    rate: "0",
    subject: "",
  });
  const [lines, set] = useState([blank]);
  function field(k: keyof typeof data, name: string, multi = false) {
    return (
      <Field
        name={name}
        value={data[k]}
        multi={multi}
        num={k === "rate"}
        set={(v) => update({ ...data, [k]: v })}
      />
    );
  }
  const { color, layout, font } = design;
  const hex = /^#[0-9a-f]{6}$/i.test(color);
  const banner = layout === "Banner",
    side = layout === "Sidebar";
  const amounts = lines.map((l) => Math.round(+l.qty * +l.price * 100));
  const subtotal = amounts.reduce((a, b) => a + b, 0),
    tax = Math.round((subtotal * +data.rate) / 100);
  const valid =
    !!data.business.trim() &&
    hex &&
    (!invoice ||
      !!(
        data.client.trim() &&
        data.number.trim() &&
        data.date.trim() &&
        data.currency.trim() &&
        numeric(data.rate) &&
        Number.isSafeInteger(subtotal + tax) &&
        lines.every(
          (l) =>
            l.item.trim() &&
            numeric(l.qty) &&
            +l.qty > 0 &&
            numeric(l.price) &&
            /^\d*(\.\d{0,2})?$/.test(l.price),
        )
      ));
  const e = escapeText;
  const amount = (n: number) =>
    Number.isFinite(n) ? (n / 100).toFixed(2) : "—";
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>
 @page{size:A4;margin:12mm}
 *{box-sizing:border-box;overflow-wrap:anywhere;print-color-adjust:exact;-webkit-print-color-adjust:exact}
 body{--accent:${hex ? color : "#234"};margin:0;color:#243449;font:14px/1.55 ${font === "Serif" ? "Georgia,serif" : "Arial,sans-serif"};${side ? "border-left:12px solid var(--accent)" : ""}}
 header{padding:6%;text-align:${layout === "Centered" ? "center" : "left"};border-bottom:2px solid var(--accent);background:${banner ? "var(--accent)" : "white"};color:${banner ? "white" : "var(--accent)"}}
 h1{margin:0;font-size:2em;line-height:1.2}
 h2,b,footer{color:var(--accent)}
 main{padding:4% 6%;min-height:32em}
 article{min-height:24em;line-height:1.8}
 table{width:100%;border-collapse:collapse;table-layout:fixed;margin:20px 0}
 td,th{text-align:right;padding:9px 3px;border-bottom:1px solid #dae1e8}
 tr,footer,section{break-inside:avoid}
 th{background:var(--accent);color:white}
 td:first-child,th:first-child{text-align:left;width:40%}
 section{text-align:right}
 footer{border-top:2px solid var(--accent);padding:3% 6%;text-align:center}
 @media print{main{min-height:175mm}body{font-size:11pt}}
 @media screen and (max-width:400px){body{font-size:12px}}
 </style></head><body><header><h1>${e(data.business) || "Your business"}</h1>${e(data.contact)}</header>
 <main>${
   invoice
     ? `<h2>INVOICE &nbsp; ${e(data.number)}</h2>${e(data.date)}<p><b>Bill to</b><br>${e(data.client)}</p>
 <table><thead><tr><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>
 ${lines.map((l, i) => `<tr><td>${e(l.item)}</td><td>${e(l.qty)}</td><td>${amount(Math.round(+l.price * 100))}</td><td>${amount(amounts[i])}</td></tr>`).join("")}
 </tbody></table><section>Subtotal &nbsp; ${amount(subtotal)}<br>GST (${e(data.rate)}%) &nbsp; ${amount(tax)}<h2>Total &nbsp; ${e(data.currency)} ${amount(subtotal + tax)}</h2></section><p>${e(data.body)}</p>`
     : `<section>${e(data.date)}</section><p>${e(data.client)}</p><h2>${e(data.subject)}</h2><article>${e(data.body)}</article>`
 }</main>
 <footer>${e(data.footer)}</footer></body></html>`;
  return (
    <View
      style={{
        flexDirection: wide ? "row" : "column",
        gap: 18,
        alignItems: "stretch",
      }}
    >
      <View style={[u.panel, wide && { width: "45%" }]}>
        <Text style={u.title}>Template</Text>
        <Choices
          items={[...designs.map((d) => d.name), "Custom"]}
          value={design.name}
          set={(v) =>
            change(designs.find((d) => d.name === v) || { ...design, name: v })
          }
        />
        <Choices
          items={["Banner", "Centered", "Sidebar"]}
          value={layout}
          set={(layout) => change({ ...design, name: "Custom", layout })}
        />
        <Choices
          items={["Sans", "Serif"]}
          value={font}
          set={(font) => change({ ...design, name: "Custom", font })}
        />
        <View style={u.row}>
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: hex ? color : "#ddd",
            }}
          />
          <Field
            name="Accent (#RRGGBB)"
            value={color}
            set={(color) => change({ ...design, name: "Custom", color })}
          />
        </View>
        {!hex && <Text>Enter a six-digit hex color starting with #.</Text>}
        <Text style={u.title}>Business details</Text>
        {field("business", "Business name")}
        {field("contact", "Address and contact details", true)}
        <View style={u.row}>
          {invoice && field("number", "Invoice number")}
          {field("date", invoice ? "Date" : "Date (optional)")}
        </View>
        {field("client", invoice ? "Bill to" : "Recipient (optional)", true)}
        {invoice ? (
          <>
            <Text style={u.title}>Line items</Text>
            {lines.map((l, i) => {
              function edit(k: keyof typeof l, v: string) {
                set(lines.map((a, j) => (i === j ? { ...a, [k]: v } : a)));
              }
              return (
                <View
                  key={i}
                  style={{
                    gap: 10,
                    borderTopWidth: 1,
                    borderColor: "#dae1e8",
                    paddingTop: 12,
                  }}
                >
                  <Field
                    name={"Description " + (i + 1)}
                    value={l.item}
                    set={(v) => edit("item", v)}
                  />
                  <View style={u.row}>
                    <Field
                      num
                      name="Quantity"
                      value={l.qty}
                      set={(v) => edit("qty", v)}
                    />
                    <Field
                      num
                      name="Unit price (0.00)"
                      value={l.price}
                      set={(v) => edit("price", v)}
                    />
                  </View>
                  {lines.length > 1 && (
                    <Button
                      name="Remove item"
                      on={() => set(lines.filter((_, j) => i !== j))}
                    />
                  )}
                </View>
              );
            })}
            <Button name="+ Add item" on={() => set([...lines, blank])} />
            <View style={u.row}>
              {field("currency", "Currency")}
              {field("rate", "GST (%)")}
            </View>
          </>
        ) : (
          field("subject", "Subject (optional)")
        )}
        {field(
          "body",
          invoice
            ? "Notes and payment terms"
            : "Letter (leave empty for blank stationery)",
          true,
        )}
        {field("footer", "Footer")}
      </View>
      <View style={wide ? { flex: 1 } : undefined}>
        <Paper html={html} valid={valid} />
      </View>
    </View>
  );
}
