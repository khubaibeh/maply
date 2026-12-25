const fs = require("fs")
const path = require("path")
const XLSX = require(process.argv[3])
const out = process.argv[2]

const formats = [
  "General", "0", "0.00", "#,##0", "#,##0.00", "0%", "0.00%", "0.00E+00", "# ?/?", "# ??/??",
  "m/d/yy", "d-mmm-yy", "d-mmm", "mmm-yy", "h:mm AM/PM", "h:mm:ss AM/PM", "h:mm", "h:mm:ss", "m/d/yy h:mm",
  "#,##0 ;(#,##0)", "#,##0 ;[Red](#,##0)", "#,##0.00;(#,##0.00)", "#,##0.00;[Red](#,##0.00)",
  "mm:ss", "[h]:mm:ss", "mmss.0", "##0.0E+0", "@",
  '"$"#,##0_);\\("$"#,##0\\)', '"$"#,##0_);[Red]\\("$"#,##0\\)', '"$"#,##0.00_);\\("$"#,##0.00\\)', '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)',
  '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)', '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)',
  '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)', '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)',
  "yyyy-mm-dd", "yyyy-mm-dd hh:mm:ss", "dd/mm/yyyy", "mmmm d, yyyy", "dddd, mmmm dd, yyyy", "ddd mmm d yy", "mmmmm", "yy", "e", "b1", "bbbb",
  "hh:mm:ss.000", "h:mm:ss.0", "h:mm:ss.00", "[mm]:ss", "[ss]", "[ss].00", "[hh]:mm", "s", "ss.0", "h AM/PM", "h:mm A/P", "hh:mm a/p", "[$-409]h:mm:ss AM/PM",
  "[$-409]mmmm d, yyyy", "[$-F800]dddd, mmmm dd, yyyy", "yyyy\\-mm\\-dd", "d.m.yyyy", "dd\"/\"mm", "m/d/yyyy h:mm:ss AM/PM",
  "0.0", "0.000", "0.0000000000", "#", "##", "#.##", "#.00", ".00", "0.#", "#,###", "##,###", "###,###", "#,###.00", "###,##0.00", "###,###.00",
  "#,##0.000", "#,##0.0", "00000", "000-00-0000", "00-000", "(###) ###-####", "\\(###\\) ###\\-####", "#,##0,", "#,##0,,", "0.0,,\"M\"", "0,",
  "0.0%", "0%%", "#%", "0.000E+00", "0.0E-00", "##0.00E+00", "#E+0", "0E+0", "###.0E+0",
  "?/?", "??/??", "???/???", "# ?/2", "# ??/16", "# ?/4", "0 ?/?", "# ?/8", "#/#", "0/0",
  "[Red]0.00", "[Blue]#,##0;[Red]-#,##0", "[>100]\"big\";[<=100]\"small\"", "[>=1000]#,##0,\"K\";0", "[<0]\"neg\";\"pos\"", "[=0]\"zero\";0.00",
  "0;-0;0;@", "0.00;-0.00;\"zero\"", "0;(0)", "0.00;\"minus \"0.00", "\"pos\";\"neg\";\"zero\";\"text\"", "@\" suffix\"", "\"prefix \"@", "0;0;0;\"[\"@\"]\"",
  "\"Total: \"0.00", "0.00\" units\"", "#,##0.00 \"EUR\"", "[$€-2] #,##0.00", "[$$-409]#,##0.00", "[$USD] 0.00", "$#,##0.00", "$ 0.00", "0.00 \\%",
  "#,##0_);(#,##0)", "#,##0.00_);[Red](#,##0.00)", "_-* #,##0.00_-;-* #,##0.00_-;_-* \"-\"??_-;_-@_-", "0_)", "0*-", "**0", "0 \"a\"",
  "general", "GENERAL", "General;General", "0.00;General", "@;@", "0.0#", "#,##0.0#", "0.00##", "0#.0", "#0.00", "00.00", "000.000",
  "d", "dd", "ddd", "mm", "mmm", "yyyy", "h", "hh", "m", "H:MM", "HH:MM:SS", "[H]:MM", "MM/DD/YYYY", "D-MMM-YYYY",
  "\"上午/下午 \"hh\"時\"mm\"分\"ss\"秒 \"", "上午/下午h:mm", "B2yyyy-mm-dd", "ggg e",
  "0.0 ;\\-0.0 ;0.0 ", "#,##0.00\\ \"€\"", "[DBNum1]0", "0.00;[Red]0.00;\"-\"", "#\\ ?/?", "0;-0;;@", ";;;", "0;;", ";0",
  "\"unterminated", "0;0;0;0;0", "[Red", "C", "£0.00", "0.00\\€", "##.##%", "#,##0.00%", "0.0E+0%", "?", "??.??", "#?.?#",
  "0000.00", "#,#,#0", "#,##,##0", "00,000.00", "00,000.0", "##0.0", "#,##0.00 ;[Red]-#,##0.00 "
]

const numbers = [
  0, -0, 1, -1, 0.5, -0.5, 1.5, 2.5, -2.5, 3.14159265358979, -3.14159265358979, 12, 123, 1234, 12345, 123456, 1234567, 12345678.9,
  1234567890123, 0.1, 0.01, 0.001, 0.000123, 1e-7, 1e-10, 0.333333333333333, 2 / 3, 0.999999, 99.995, 1.005, 0.125, 0.0625, 1 / 7,
  1e10, 1e15, 1e21, 2.5e20, 1.23e-5, -1234.5678, -0.0001, 100, 1000, 1000000, 2147483647, 2147483648, -2147483648, 4294967297,
  45000, 45000.5, 45000.75, 45000.999999, 45678.123456, 60, 61, 59, 1, 0.25, 0.75, 0.9999999, 1.000001, 36526, 2958465, 2958466,
  0.000011574, 1.5 / 24, 25.5 / 24, 100.123456789, 1 / 86400, 0.4999999, 43831.5, 44197.041666667, 21915, 3.5, 7.25, 15.875,
  NaN, Infinity, -Infinity
]
const texts = ["", "abc", "12", "-5", "TRUE"]
const bools = [true, false]

const show = (v) => (Object.is(v, -0) ? "-0" : String(v))
const run = (fmt, v, date1904) => {
  try { return XLSX.SSF.format(fmt, v, date1904 ? { date1904: true } : {}) } catch (e) { return null }
}

const cases = []
for (const fmt of formats) {
  for (const v of numbers) cases.push([fmt, "n", show(v), false, run(fmt, v, false)])
  for (const v of texts) cases.push([fmt, "s", v, false, run(fmt, v, false)])
  for (const v of bools) cases.push([fmt, "b", String(v), false, run(fmt, v, false)])
}
for (const fmt of ["m/d/yy", "yyyy-mm-dd hh:mm", "[h]:mm:ss", "dddd", "0.00"]) {
  for (const v of [0, 1, 59, 60, 61, 1462, 45000.5, 2958465]) cases.push([fmt, "n", show(v), true, run(fmt, v, true)])
}
fs.writeFileSync(path.join(out, "ssf.json"), JSON.stringify(cases))

const views = [0, -0, 1, -1, 0.1, 0.5, 1.5, 2.5, -2.5, 1 / 3, 2 / 3, 1e21, 1e-7, 1.23e-7, 123456789012345680000, 1e100, 5e-324, 1.7976931348623157e308,
  0.000001, 0.0000001, 123.456, 1000, 0.001, 0.30000000000000004, 1.005, 99.995, 4.35, 1.45, 8.345, 1234.5678, NaN, Infinity, -Infinity, 10, 100, 1e5, 999.9995]
const numberViews = views.map((v) => {
  const fixed = [0, 1, 2, 3, 5, 10, 12, 20].map((d) => v.toFixed(d))
  const precision = [1, 2, 5, 6, 10, 16, 21].map((d) => v.toPrecision(d))
  const exponential = [0, 1, 2, 5, 10].map((d) => v.toExponential(d))
  return [show(v), fixed, precision, exponential, show(Math.round(v)), v > 0 ? Math.floor(Math.log(v) * Math.LOG10E) : null]
})
const logs = []
for (let e = -30; e <= 30; e++) for (const m of [1, 2, 3, 5, 9.99, 9.999999999]) { const v = m * Math.pow(10, e); logs.push([String(v), String(Math.log(v) * Math.LOG10E)]) }
fs.writeFileSync(path.join(out, "js_numbers.json"), JSON.stringify({ views: numberViews, logs }))
