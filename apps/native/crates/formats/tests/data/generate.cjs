const fs = require("fs")
const path = require("path")
const XLSX = require(process.argv[3])
const out = process.argv[2]
fs.mkdirSync(out, { recursive: true })

const filledFrom = (row, from) => { let n = 0; for (let i = from; i < row.length; i++) if (row[i] !== "") n++; return n }
const squareRows = (rows) => {
  let width = 0
  for (const row of rows) { let last = row.length; while (last > 0 && row[last - 1] === "") last--; if (last > width) width = last }
  let end = rows.length
  while (end > 0 && filledFrom(rows[end - 1], 0) === 0) end--
  rows.length = end
  for (const row of rows) { if (row.length > width) row.length = width; while (row.length < width) row.push("") }
  return rows
}
const cellText = (cell) => {
  if (cell === undefined || cell === null || cell.t === "z") return ""
  if (typeof cell.w === "string") return cell.w
  return cell.v === undefined || cell.v === null ? "" : String(cell.v)
}
const sheetRows = (data, limits) => {
  const rows = []; let cut = 0
  for (let r = 0; r < data.length; r++) {
    const source = data[r]
    if (source === undefined || source === null) { if (r < limits.rows) rows.push([]); continue }
    const row = []
    for (let c = 0; c < source.length; c++) {
      const text = cellText(source[c])
      if (r >= limits.rows || c >= limits.columns) { if (text !== "") cut++; continue }
      row[c] = text
    }
    if (r < limits.rows) { for (let c = 0; c < row.length; c++) row[c] ??= ""; rows.push(row) }
  }
  return { rows: squareRows(rows), cut }
}
const readWorkbook = (bytes, limits) => {
  const book = XLSX.read(bytes, { type: "array", dense: true, cellText: true, cellHTML: false, cellFormula: false, cellStyles: false, bookVBA: false })
  const sheets = []
  for (const name of book.SheetNames) {
    const { rows, cut } = sheetRows(book.Sheets[name]?.["!data"] ?? [], limits)
    if (rows.length > 0 || cut > 0) sheets.push({ name, rows, cut })
  }
  return sheets
}

const big = { rows: 1000001, columns: 50 }
const small = { rows: 3, columns: 2 }

const mixed = () => {
  const ws = XLSX.utils.aoa_to_sheet([
    ["key", "count", "ratio", "flag"],
    ["a", 1, 0.5, true],
    ["b", -42, 1 / 3, false],
    ["c", 1234567890123, 0.000123456789, { t: "e", v: 0x07 }],
    [],
    ["d", 2147483648, -0.1, { t: "e", v: 0x2a }],
    ["e", 1e-10, 123456.789, "x"],
    ["merged", null, null, "tail"]
  ])
  ws["!merges"] = [{ s: { r: 7, c: 0 }, e: { r: 7, c: 2 } }]
  return ws
}
const offset = () => XLSX.utils.aoa_to_sheet([["n1", "n2"], [3.14159, 2.5e20], ["", "z"]], { origin: "C3" })
const dates = () => {
  const ws = XLSX.utils.aoa_to_sheet([["when"]])
  for (const [r, v] of [[1, 45000], [2, 60], [3, 61], [4, 1], [5, 45000.99999999]]) ws[XLSX.utils.encode_cell({ r, c: 0 })] = { t: "n", v, z: "m/d/yy" }
  ws["!ref"] = "A1:A6"
  return ws
}
const FORMATS = ["General", "0", "0.00", "#,##0", "#,##0.00", "0%", "0.00%", "0.00E+00", "# ?/?", "# ??/??", "m/d/yy", "d-mmm-yy", "d-mmm", "mmm-yy",
  "h:mm AM/PM", "h:mm:ss AM/PM", "h:mm", "h:mm:ss", "m/d/yy h:mm", "#,##0 ;(#,##0)", "#,##0.00;[Red](#,##0.00)", "mm:ss", "[h]:mm:ss", "mmss.0", "##0.0E+0", "@",
  "\"$\"#,##0.00_);[Red]\\(\"$\"#,##0.00\\)", "_(* #,##0_);_(* \\(#,##0\\);_(* \"-\"_);_(@_)", "yyyy-mm-dd", "dddd, mmmm d, yyyy", "[Red]0.00;[Blue]-0.00;\"zero\"",
  "0.000", "00000", "???.??", "#,##0,, \"M\"", "0.0%", "[>=100]\"big\";\"small\"", "@\" units\"", "d.m", "[$-409]mmmm d, yyyy", "yyyy-mm-dd hh:mm:ss.000",
  "[mm]:ss", "0.00\" kg\"", "# ?/8", "0;-0;;@", "\"pre\"@", "[h]:mm", "AM/PM h", "e", "b2yyyy-mm-dd"]
const VALUES = [0.5, -1234.567, 45000.75, 0, 1e10, -0.001, 123, 2.5e-7, 1 / 3, 61, 1462.5]
const formats = () => {
  const ws = {}
  FORMATS.forEach((z, r) => {
    ws[XLSX.utils.encode_cell({ r, c: 0 })] = { t: "s", v: z }
    VALUES.forEach((v, i) => { ws[XLSX.utils.encode_cell({ r, c: i + 1 })] = { t: "n", v, z } })
    ws[XLSX.utils.encode_cell({ r, c: VALUES.length + 1 })] = { t: "s", v: "abc", z }
    ws[XLSX.utils.encode_cell({ r, c: VALUES.length + 2 })] = { t: "b", v: r % 2 === 0, z }
  })
  ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: FORMATS.length - 1, c: VALUES.length + 2 } })
  return ws
}
const books = {
  key: () => ({ One: XLSX.utils.aoa_to_sheet([["key"], ["a"]]) }),
  mixed: () => ({ Mixed: mixed(), Blank: XLSX.utils.aoa_to_sheet([]), Offset: offset() }),
  dates: () => ({ Dates: dates() }),
  blank: () => ({ Blank: XLSX.utils.aoa_to_sheet([]) }),
  formats: () => ({ Formats: formats(), Text: XLSX.utils.aoa_to_sheet([["a&b <c>", "é 中文 😀"], ["line\nbreak", " pad "]]) }),
  formats1904: () => ({ Late: formats() })
}
const settings = { formats1904: { date1904: true } }
const types = { xlsx: "xlsx", xls: "biff8", ods: "ods" }
const expected = {}
const keep = (file, bytes) => {
  fs.writeFileSync(path.join(out, file), bytes)
  expected[file] = { big: readWorkbook(bytes, big), small: readWorkbook(bytes, small) }
}
for (const [bookName, make] of Object.entries(books)) {
  for (const [ext, bookType] of Object.entries(types)) {
    const book = XLSX.utils.book_new()
    if (settings[bookName]) book.Workbook = { WBProps: settings[bookName] }
    for (const [name, sheet] of Object.entries(make())) XLSX.utils.book_append_sheet(book, sheet, name)
    const written = new Uint8Array(XLSX.write(book, { type: "array", bookType, bookSST: bookName === "formats" }))
    keep(`${bookName}.${ext}`, written)
  }
}

const zipOf = (parts) => {
  const zip = XLSX.CFB.utils.cfb_new()
  for (const [name, text] of Object.entries(parts)) XLSX.CFB.utils.cfb_add(zip, name, Buffer.from(text, "utf8"))
  return new Uint8Array(XLSX.CFB.write(zip, { type: "array", fileType: "zip" }))
}
const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const ct = (sheets) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
  '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
  '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
  sheets.map((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") + "</Types>"
const rels = (sheets) => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  sheets.map((n) => `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`).join("") +
  "</Relationships>"
const sst = '<sst ' + ns + ' count="9" uniqueCount="9">' +
  "<si><t>plain</t></si>" +
  '<si><r><rPr><b/></rPr><t>bo</t></r><r><t xml:space="preserve"> ld</t></r><rPh sb="0" eb="1"><t>ph</t></rPh></si>' +
  "<si><t>a&amp;b&#x41;&#66;_x0043_&AMP;</t></si>" +
  "<si><t>héllo 中文 😀</t></si>" +
  "<si><t>line1\r\nline2</t></si>" +
  "<si><phoneticPr fontId=\"1\"/></si>" +
  "<si><t><![CDATA[<raw & text>]]></t></si>" +
  "<si>  <t>spaced</t>  </si>" +
  "<si><x:t>prefixed</x:t></si></sst>"
const styles = '<styleSheet ' + ns + '><!-- <numFmt numFmtId="170" formatCode="hidden"/> -->' +
  '<numFmts count="5"><numFmt numFmtId="164" formatCode="0.000"/><numFmt numFmtId="500" formatCode="#,##0.0"/>' +
  '<numFmt numFmtId="165" formatCode="d.m"/><numFmt numFmtId="166" formatCode="&quot;x&quot;0.0"/><numFmt numFmtId="167" formatCode="[Blue]0;[Red]-0"/></numFmts>' +
  '<cellXfs count="14"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="500"/><xf numFmtId="165"/><xf numFmtId="166"/>' +
  '<xf numFmtId="14"/><xf numFmtId="9"/><xf numFmtId="5"/><xf numFmtId="41"/><xf fontId="1"/><xf numFmtId="27"/><xf numFmtId="49"/>' +
  '<xf numFmtId="167" applyNumberFormat="1"><alignment wrapText="1"/></xf><xf numFmtId="600"/></cellXfs></styleSheet>'
const workbook = (sheets, pr) => '<?xml version="1.0" encoding="UTF-8"?>\n<workbook ' + ns + '>' + pr + "<sheets>" +
  sheets.map(([name, n]) => `<sheet name="${name}" sheetId="${n}" r:id="rId${n}"/>`).join("") + "</sheets></workbook>"
const row = (r, cells) => `<row r="${r}">${cells}</row>`
const samples = [1234.5678, -0.25, 45000.5, 0]
const sheet1 = `<worksheet ${ns}><dimension ref="A1:N30"/><sheetData>` +
  samples.map((v, i) => row(i + 1, Array.from({ length: 14 }, (_, s) => `<c r="${XLSX.utils.encode_cell({ r: i, c: s })}" s="${s}"><v>${v}</v></c>`).join(""))).join("") +
  row(6, Array.from({ length: 10 }, (_, k) => `<c r="${XLSX.utils.encode_col(k)}6" t="s"><v>${k}</v></c>`).join("")) +
  row(7, '<c r="A7" t="str"><v>a&amp;amp;b</v></c><c r="B7" t="inlineStr"><is><r><t>in</t></r><r><t>line</t></r></is></c><c r="C7" t="b"><v>1</v></c>' +
    '<c r="D7" t="b"><v>0</v></c><c r="E7" t="e"><v>#DIV/0!</v></c><c r="F7" t="d" s="5"><v>2023-03-15T12:00:00</v></c><c r="G7" t="d"><v>1900-02-28</v></c>' +
    '<c r="H7" t="inlineStr"><is><t>inline</t></is></c><c r="I7" t="n"><v>1.5e3abc</v></c><c r="J7" s="1" t="b"><v>true</v></c><c r="K7" t="z"><v>odd</v></c>') +
  '<row><c t="s"><v>0</v></c><c><v>2</v></c><c s="99"><v>3.5</v></c><c s="01"><v>4.5</v></c><c r="F8"/><c r="G8"><f>1+1</f></c></row>' +
  '<row r="12" spans="1:3"><c r="A12" s="6"><v>0.125</v></c><c r="B12" s="7"><v>-12</v></c><c r="C12" s="8"><v>-12</v></c><c r="D12" s="10"><v>45000</v></c><c r="E12" s="11"><v>7</v></c><c r="F12" s="12"><v>-3</v></c></row>' +
  '<row r="14"><c r="A14"><v>1</v></c><c r="A14"><v>2</v></c><c r="C14" t="str"><v></v></c><c r="D14"><v>&lt;5&gt;</v></c></row>' +
  "</sheetData><mergeCells count=\"0\"/></worksheet>"
const sheet2 = '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData><x:row r="2"><x:c r="B2" s="1"><x:v>2.5</x:v></x:c>' +
  '<x:c r="C2" t="s"><x:v>3</x:v></x:c></x:row></x:sheetData></x:worksheet>'
const sheet3 = `<worksheet ${ns}><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1" t="s"><v>99</v></c></row></sheetData></worksheet>`
const crafted = zipOf({
  "[Content_Types].xml": ct([1, 2, 3]),
  "_rels/.rels": "",
  "xl/workbook.xml": workbook([["Data &amp; more", 1], ["Prefixed", 2], ["Lost", 3]], ""),
  "xl/_rels/workbook.xml.rels": rels([1, 2, 3]),
  "xl/sharedStrings.xml": sst,
  "xl/styles.xml": styles,
  "xl/worksheets/sheet1.xml": sheet1,
  "xl/worksheets/sheet2.xml": sheet2,
  "xl/worksheets/sheet3.xml": sheet3
})
keep("crafted.xlsx", crafted)
const late = zipOf({
  "[Content_Types].xml": ct([1]),
  "xl/workbook.xml": workbook([["Late", 1], ["Plain", 2]], '<workbookPr date1904="true"/>'),
  "xl/sharedStrings.xml": sst,
  "xl/styles.xml": styles,
  "xl/worksheets/sheet1.xml": sheet1,
  "xl/worksheets/sheet2.xml": sheet2
})
keep("crafted1904.xlsx", late)

const odsNs = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0" ' +
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"'
const manifest = '<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">' +
  '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet" manifest:path="/" manifest:type="application/vnd.oasis.opendocument.spreadsheet"/>' +
  '<manifest:file-entry manifest:path="content.xml" manifest:type="text/xml"/></manifest:manifest>'
const cell = (attrs, inner) => inner == null ? `<table:table-cell ${attrs}/>` : `<table:table-cell ${attrs}>${inner}</table:table-cell>`
const odsRow = (cells, attrs) => `<table:table-row${attrs ? " " + attrs : ""}>${cells.join("")}</table:table-row>`
const str = (text) => cell('office:value-type="string"', `<text:p>${text}</text:p>`)
const odsContent = (nullDate) => '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE office:document-content>\n' +
  `<office:document-content ${odsNs} office:version="1.2">` +
  '<!-- <table:table table:name="Hidden"><table:table-row>' + str("no") + "</table:table-row></table:table> -->" +
  "<office:settings><config:config-item-set><config:config-item>junk</config:config-item></config:config-item-set></office:settings>" +
  "<office:body><office:spreadsheet>" +
  `<table:calculation-settings><table:null-date table:date-value="${nullDate}"/></table:calculation-settings>` +
  '<table:table table:name="Cells &amp; more">' +
  odsRow([
    str('  a   b  <text:s text:c="3"/>c<text:s/>d<text:tab/>e<text:line-break/>f &amp;lt; &#x41;'),
    cell('office:value-type="float" office:value="1234.5"', "<text:p>1,234.50</text:p>"),
    cell('office:value-type="float" office:value="0.5"', ""),
    cell('office:value-type="percentage" office:value="0.25"', "<text:p>25%</text:p>"),
    cell('office:value-type="currency" office:currency="USD" office:value="-3.5"', ""),
    cell('office:value-type="boolean" office:boolean-value="true"', "<text:p>TRUE</text:p>"),
    cell('office:value-type="boolean" office:boolean-value="1"', ""),
    cell('office:value-type="boolean" office:boolean-value=" 2 "', ""),
    cell('office:value-type="boolean" office:boolean-value="yes"', ""),
    cell('office:value-type="date" office:date-value="2023-03-15"', ""),
    cell('office:value-type="date" office:date-value="2023-03-15T12:30:00"', ""),
    cell('office:value-type="date" office:date-value="1900-01-01"', "<text:p>shown date</text:p>"),
    cell('office:value-type="time" office:time-value="PT12H30M15S"', ""),
    cell('office:value-type="time" office:time-value="PT36H"', "<text:p>36:00</text:p>"),
    cell('office:value-type="float" office:value="abc"', "")
  ]) +
  odsRow([cell('office:value-type="string" table:number-columns-repeated="2"', "<text:p>rep</text:p>"), str("end")], 'table:number-rows-repeated="3"') +
  odsRow([
    '<table:covered-table-cell table:number-columns-repeated="2"/>',
    str("after covered"),
    cell('office:value-type="string"', ""),
    cell('office:value-type="string" office:string-value="self &amp;amp; closed"'),
    cell('office:value-type="float" office:value="9"'),
    cell('office:value-type="string" office:string-value="from attr"', "<text:p>ignored</text:p>"),
    cell('office:value-type="string"', "<text:p>one</text:p><text:p>two</text:p>"),
    cell('office:value-type="string"', "<text:p>x</text:p><text:p/>"),
    cell('office:value-type="string"', '<office:annotation office:display="true"><dc:creator>me</dc:creator><text:p>note</text:p></office:annotation><text:p>shown</text:p>'),
    cell('office:value-type="float" office:value="0" calcext:value-type="error"', "<text:p>#DIV/0!</text:p>"),
    cell('office:value-type="float" office:value="0" calcext:value-type="error"', "<text:p>#BAD</text:p>"),
    cell('office:value-type="string" calcext:value-type="error"', "<text:p>#N/A</text:p>"),
    cell("", "<text:p>no type</text:p>"),
    cell('office:value-type="string"', '<text:p>a<text:span text:style-name="T1">b</text:span>c</text:p>'),
    cell('office:value-type="string" table:number-columns-repeated="0"', "<text:p>zero</text:p>"),
    str("héllo 中文 😀"),
    cell('office:value-type="string"', '<draw:frame><draw:text-box><text:p>framed</text:p></draw:text-box></draw:frame>'),
    cell('office:value-type="string"', '<text:p>kept</text:p><draw:frame><draw:text-box><text:p>framed</text:p></draw:text-box></draw:frame><text:p>last</text:p>')
  ]) +
  odsRow([cell("", null)], 'table:number-rows-repeated="5"') +
  odsRow([cell('table:number-columns-repeated="3"', null), str("late")]) +
  "</table:table>" +
  '<table:table table:name="Second">' + odsRow([cell('office:value-type="float" office:value="7"', "<text:p>7</text:p>")]) + "</table:table>" +
  '<table:table table:name="Empty"/>' +
  "</office:spreadsheet></office:body></office:document-content>"
const ods = (nullDate) => zipOf({
  mimetype: "application/vnd.oasis.opendocument.spreadsheet",
  "META-INF/manifest.xml": manifest,
  "styles.xml": `<office:document-styles ${odsNs}><office:styles/></office:document-styles>`,
  "content.xml": odsContent(nullDate)
})
keep("crafted.ods", ods("1899-12-30"))
keep("crafted1904.ods", ods("1904-01-01"))
fs.writeFileSync(path.join(out, "workbooks.json"), JSON.stringify(expected, null, 1))

const numbers = [0.5, 1 / 3, -1 / 3, 2 / 3, 0.1, 0.2, 0.3, 1.5, -1.5, 2.5, 100.25, 1000, 0.001, 0.0001, 0.00001, 1e-5, 1.23e-5, 0.000123456789, 1e-7, 1e-10,
  1.5e-10, 123456.789, 1234567.891, 12345678.9123, 123456789.123, 1234567890.5, 12345678901.5, 99999999999.5, 2147483648, -2147483649, 4294967296, 1e10, 1e11, 1e12,
  1234567890123, 1e15, 1e16, 1.2345678901234567e19, 2.5e20, 1e21, 1.5e21, 1.2345678901234567e25, 1e100, 1e-100, 5e-324, 1.7976931348623157e308,
  0.125, 0.0625, 3.14159265358979, 2.718281828459045, 9.999999999, 9.9999999999, 0.99999999999, 0.999999999999, 0.30000000000000004, 1.005, 1.0000000000005,
  -0.1, -0.001, -123.456, -1e-7, -12345678901.5, 0.000005, 0.00000123, 1.25e-7, 45000.5, 45000.99999999, 7.0e-4, 1e9, 999999999.9, 9999999999.9]
fs.writeFileSync(path.join(out, "numbers.json"), JSON.stringify(numbers.map((v) => [String(v), XLSX.SSF.format("General", v)]), null, 1))
