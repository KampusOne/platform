import { zipSync, strToU8 } from "fflate";

export type Question = { label: string; type: "text" | "date" | "choice"; options: string[] };
export type Receipt = {
  receipt_no: number;
  answers: string[];
  payer: string;
  price: number;
  paid_at: string;
};
export function receiptTable(fields: Question[], payments: Receipt[]) {
  return [
    ["No.", "Student", ...fields.map((q) => q.label), "Amount (NGN)", "Paid (UTC)"],
    ...payments.map((p) => [
      String(p.receipt_no),
      p.payer || "",
      ...p.answers,
      String(p.price),
      new Date(p.paid_at).toISOString(),
    ]),
  ];
}
export function csv(table: string[][]) {
  return (
    "\ufeff" +
    table
      .map((row) =>
        row
          .map((s) => {
            const text = /^[\s\u0000-\u001f]*[=+\-@]/.test(s) ? "'" + s : s;
            return '"' + text.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n")
  );
}
function escapeXml(text: string) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
// Inline text cells preserve leading zeroes in matric numbers, dates and phone numbers.
export function excel(table: string[][]) {
  const schema = "http://schemas.openxmlformats.org/",
    main = schema + "spreadsheetml/2006/main",
    rel = schema + "officeDocument/2006/relationships";
  const link = (kind: string, to: string) =>
    strToU8(
      '<Relationships xmlns="' +
        schema +
        'package/2006/relationships"><Relationship Id="rId1" Type="' +
        rel +
        "/" +
        kind +
        '" Target="' +
        to +
        '"/></Relationships>',
    );
  const rows = table
    .map(
      (r, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        r
          .map((text, j) =>
            i > 0 && (j === 0 || j === r.length - 2) && /^\d+$/.test(text)
              ? '<c t="n"><v>' + text + "</v></c>"
              : '<c t="inlineStr"><is><t xml:space="preserve">' + escapeXml(text) + "</t></is></c>",
          )
          .join("") +
        "</row>",
    )
    .join("");
  return zipSync(
    {
      "[Content_Types].xml": strToU8(
        '<Types xmlns="' +
          schema +
          'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
      "_rels/.rels": link("officeDocument", "xl/workbook.xml"),
      "xl/workbook.xml": strToU8(
        '<workbook xmlns="' +
          main +
          '" xmlns:r="' +
          rel +
          '"><sheets><sheet name="Paid" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": link("worksheet", "worksheets/sheet1.xml"),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet xmlns="' +
          main +
          '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="8" customWidth="1"/><col min="2" max="24" width="28" customWidth="1"/></cols><sheetData>' +
          rows +
          "</sheetData></worksheet>",
      ),
    },
    { level: 3 },
  );
}
