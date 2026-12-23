import { writeFileSync } from "node:fs";
import { PRICING } from "./pricing.ts";
import { pickerRow, sellCases, sellRow } from "./sell-cases.ts";

const rows = sellCases().map((c) => JSON.stringify(sellRow(c)));
writeFileSync(new URL("./sell-snapshot.json", import.meta.url), `{"picker":${JSON.stringify(Object.keys(PRICING).map(pickerRow))},\n"cases":[\n${rows.join(",\n")}\n]}\n`);
console.log(rows.length, "cases");
