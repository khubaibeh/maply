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

const tightOds = (bytes) => {
  const zip = XLSX.CFB.read(bytes, { type: "array" })
  const entry = XLSX.CFB.find(zip, "content.xml")
  entry.content = Buffer.from(Buffer.from(entry.content).toString("utf8").replace(/>\s+</g, "><"), "utf8")
  entry.size = entry.content.length
  return new Uint8Array(XLSX.CFB.write(zip, { type: "array", fileType: "zip" }))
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
const books = {
  key: () => ({ One: XLSX.utils.aoa_to_sheet([["key"], ["a"]]) }),
  mixed: () => ({ Mixed: mixed(), Blank: XLSX.utils.aoa_to_sheet([]), Offset: offset() }),
  dates: () => ({ Dates: dates() }),
  blank: () => ({ Blank: XLSX.utils.aoa_to_sheet([]) })
}
const types = { xlsx: "xlsx", xls: "biff8", ods: "ods" }
const expected = {}
for (const [bookName, make] of Object.entries(books)) {
  for (const [ext, bookType] of Object.entries(types)) {
    const book = XLSX.utils.book_new()
    for (const [name, sheet] of Object.entries(make())) XLSX.utils.book_append_sheet(book, sheet, name)
    const written = new Uint8Array(XLSX.write(book, { type: "array", bookType }))
    const bytes = ext === "ods" ? tightOds(written) : written
    const file = `${bookName}.${ext}`
    fs.writeFileSync(path.join(out, file), bytes)
    expected[file] = { big: readWorkbook(bytes, big), small: readWorkbook(bytes, small) }
  }
}
fs.writeFileSync(path.join(out, "workbooks.json"), JSON.stringify(expected, null, 1))

const numbers = [0.5, 1 / 3, -1 / 3, 2 / 3, 0.1, 0.2, 0.3, 1.5, -1.5, 2.5, 100.25, 1000, 0.001, 0.0001, 0.00001, 1e-5, 1.23e-5, 0.000123456789, 1e-7, 1e-10,
  1.5e-10, 123456.789, 1234567.891, 12345678.9123, 123456789.123, 1234567890.5, 12345678901.5, 99999999999.5, 2147483648, -2147483649, 4294967296, 1e10, 1e11, 1e12,
  1234567890123, 1e15, 1e16, 1.2345678901234567e19, 2.5e20, 1e21, 1.5e21, 1.2345678901234567e25, 1e100, 1e-100, 5e-324, 1.7976931348623157e308,
  0.125, 0.0625, 3.14159265358979, 2.718281828459045, 9.999999999, 9.9999999999, 0.99999999999, 0.999999999999, 0.30000000000000004, 1.005, 1.0000000000005,
  -0.1, -0.001, -123.456, -1e-7, -12345678901.5, 0.000005, 0.00000123, 1.25e-7, 45000.5, 45000.99999999, 7.0e-4, 1e9, 999999999.9, 9999999999.9]
fs.writeFileSync(path.join(out, "numbers.json"), JSON.stringify(numbers.map((v) => [String(v), XLSX.SSF.format("General", v)]), null, 1))
