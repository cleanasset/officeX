const xlsx = require('xlsx');

function dumpFile(path) {
  console.log("==================================================================");
  console.log("FILE:", path);
  console.log("==================================================================");
  const wb = xlsx.readFile(path);
  const sheet = wb.Sheets['Defects'];
  const data = xlsx.utils.sheet_to_json(sheet);
  data.forEach((r, idx) => {
    const id = r['OfficeX Rent Roll – Defect List (live portal test, 19 Nov 2026)'];
    const sev = r['__EMPTY'];
    const def = r['__EMPTY_1'];
    const area = r['__EMPTY_2'];
    const expected = r['__EMPTY_3'];
    const actual = r['__EMPTY_4'];
    const status = r['__EMPTY_6'];
    const fixDate = r['__EMPTY_7'];
    const comments = r['__EMPTY_8'];
    console.log(`[${id}] (${sev}) - ${def}`);
    console.log(`   Area: ${area} | Status: ${status} | Fix Date: ${fixDate}`);
    console.log(`   Comments: ${comments}\n`);
  });
}

dumpFile('client response/OfficeX Rent Roll Defect List (19 Nov 2026).xlsx');
dumpFile('client response/OfficeX Rent Roll Defect List 2(19 Nov 2026).xlsx');
