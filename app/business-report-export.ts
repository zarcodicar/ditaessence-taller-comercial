import { strToU8, zipSync } from 'fflate';

type ExportValue = string | number;

export function reportWorkbook(rows: ExportValue[][]) {
  const escape = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[<>&]/g, character => ({ '<':'&lt;', '>':'&gt;', '&':'&amp;' })[character]!);
  const workbook = zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/report.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Reporte" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/report.xml"/></Relationships>'),
    'xl/worksheets/report.xml': strToU8('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="48" customWidth="1"/><col min="2" max="2" width="24" customWidth="1"/><col min="3" max="4" width="46" customWidth="1"/></cols><sheetData>' +
      rows.map((row,index) => '<row r="' + (index + 1) + '">' + row.map((value,column) => {
        const coordinate = String.fromCharCode(65 + column) + (index + 1);
        return typeof value === 'number' && Number.isFinite(value) ?
          '<c r="' + coordinate + '"><v>' + value + '</v></c>' :
          '<c r="' + coordinate + '" t="inlineStr"><is><t xml:space="preserve">' + escape(String(value)) + '</t></is></c>';
      }).join('') + '</row>').join('') + '</sheetData></worksheet>'),
  });
  return new Blob([Uint8Array.from(workbook)], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function printReport(title: string, rows: ExportValue[][]) {
  const frame=document.createElement('iframe');
  frame.title='Vista de impresión del reporte';
  frame.style.cssText='position:fixed;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const printed = frame.contentDocument;
  const target = frame.contentWindow;
  if (!printed || !target) {
    frame.remove();
    throw new Error('No fue posible abrir la vista de impresión.');
  }
  printed.title=title;
  const style=printed.createElement('style');
  style.textContent='body{font:11pt system-ui,sans-serif;color:#172231;margin:22mm}h1{font-size:21pt}table{width:100%;border-collapse:collapse}td{border-bottom:1px solid #d5dfeb;padding:7px;vertical-align:top}td:first-child{font-weight:650}tr{break-inside:avoid}';
  printed.head.appendChild(style);
  const heading=printed.createElement('h1');
  heading.textContent=title;
  const table=printed.createElement('table');
  for (const row of rows) {
    const line=table.insertRow();
    for (const value of row) line.insertCell().textContent=String(value);
  }
  printed.body.replaceChildren(heading,table);
  target.addEventListener('afterprint',()=>frame.remove(),{once:true});
  target.focus();
  target.print();
}
