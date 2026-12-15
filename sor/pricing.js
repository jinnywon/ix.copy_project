export const frequencies = new Map([
  ["Weekly", 52], ["Fortnightly", 26], ["Monthly", 12], ["Every two months", 6],
  ["Quarterly", 4], ["18 visits", 18], ["21 visits", 21], ["Twice yearly", 2],
  ["Annually", 1], ["One-off", 1], ["Custom", null]
]);

const currency = new Intl.NumberFormat("en-AU", {style: "currency", currency: "AUD"});
export const money = cents => currency.format(cents / 100);

export function visitPrice(text) {
  const value = text.trim();
  if (!/^(?:\d{1,8}(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const [dollars, fraction = ""] = value.split(".");
  return Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
}

export function calculate(rows) {
  const lines = rows.map(row => {
    const price = visitPrice(row.price);
    const visits = frequencies.get(row.frequency) ?? Number(row.visits);
    if (price === null || !Number.isInteger(visits) || visits < 1 || visits > 999) return null;
    const yearly = price * visits;
    const monthly = Math.round(yearly / 12);
    const inc = yearly + Math.round(yearly / 10);
    const name = row.service.trim();
    const prefix = name ? name + " — " : "";
    const unit = row.frequency === "Weekly" ? "week" : "service";
    const frequency = row.frequency === "Custom" ? visits + (visits === 1 ? " visit" : " visits") + " per year" : row.frequency;
    const text = row.frequency === "One-off"
      ? "One-off service at " + money(price) + " + GST (" + money(inc) + " incl. GST)"
      : frequency + " · " + money(price) + " + GST per " + unit + " / " + money(yearly) +
        " + GST per annum (" + money(inc) + " incl. GST per annum)";
    return {yearly, monthly, inc, text: prefix + text};
  });
  if (!lines.length || lines.some(line => !line)) return {lines};
  const yearly = lines.reduce((sum, line) => sum + line.yearly, 0);
  const monthly = Math.round(yearly / 12);
  const tax = Math.round(yearly / 10);
  const inc = yearly + tax;
  const total = "Total · " + money(yearly) + " + GST = " + money(inc) + " incl. GST";
  const text = lines.map(line => line.text).join("\n") + (lines.length > 1 ? "\n\n" + total : "");
  return {lines, yearly, monthly, tax, inc, text};
}
