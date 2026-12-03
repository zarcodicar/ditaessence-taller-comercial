import { strToU8, zipSync } from 'fflate';

export type ExportValue = string | number | {value:number;format:string};

export function reportWorkbook(rows: ExportValue[][]) {
  const escape = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[<>&]/g, character => ({ '<':'&lt;', '>':'&gt;', '&':'&amp;' })[character]!);
  const styles = '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;  const workbook = zipSync({quot; #,##0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="10" applyNumberFormat="1"/><xf fontId="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  const workbook = zipSync({
    'xl/styles.xml':strToU8(styles),
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/report.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Reporte" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/report.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'xl/worksheets/report.xml': strToU8('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="48" customWidth="1"/><col min="2" max="2" width="24" customWidth="1"/><col min="3" max="8" width="22" customWidth="1"/></cols><sheetData>' +
      rows.map((row,index) => '<row r="' + (index + 1) + '">' + row.map((value,column) => {
        const coordinate = String.fromCharCode(65 + column) + (index + 1);
        if (typeof value === 'object') {
          const style = value.format==='money'?1:value.format==='percent'?2:0;
          return '<c r="'+coordinate+'" s="'+style+'"><v>'+(style===2?value.value/100:value.value)+'</v></c>';
        }
        return typeof value === 'number' && Number.isFinite(value) ?
          '<c r="' + coordinate + '"><v>' + value + '</v></c>' :
          '<c r="' + coordinate + '" s="' + (column===0 || index<4 ? 3 : 0) + '" t="inlineStr"><is><t xml:space="preserve">' + escape(String(value)) + '</t></is></c>';
      }).join('') + '</row>').join('') + '</sheetData></worksheet>'),
  });
  return new Blob([Uint8Array.from(workbook)], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export async function printReport(title: string, rows: ExportValue[][], logo?:string) {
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
  style.textContent='@page{margin:14mm}body{font:10pt system-ui,sans-serif;color:#172231;margin:0}header{border-bottom:2px solid #49811f;margin-bottom:12pt;break-after:avoid}header img{max-height:42pt;max-width:140pt}thead{display:table-header-group}th{text-align:left;background:#edf2e9;padding:6px}tr:nth-child(even){background:#f7f9fa}h1{font-size:21pt}table{width:100%;border-collapse:collapse}td{border-bottom:1px solid #d5dfeb;padding:7px;vertical-align:top}td:first-child{font-weight:650}tr{break-inside:avoid}';
  printed.head.appendChild(style);
  const heading=printed.createElement('h1');
  heading.textContent=title;
  const table=printed.createElement('table');
  const header=printed.createElement("header");
  if (logo) { const img=printed.createElement("img"); img.alt=""; img.src=logo; header.appendChild(img); await img.decode().catch(()=>undefined); }
  header.appendChild(heading);
  const headings=table.createTHead().insertRow();
  const metadata=printed.createElement("p");
  metadata.textContent=rows.slice(0,4).filter((_,index)=>index!==2).map(row=>row[1]).join(" · ");
  header.appendChild(metadata);
  for(const caption of ["Indicador u operación","Valor","Detalle"]) { const th=printed.createElement("th"); th.textContent=caption; headings.appendChild(th); }
  for (const row of rows.slice(4)) {
    const line=table.insertRow();
    for (const value of row) line.insertCell().textContent=typeof value==="object"?String(value.value):String(value);
  }
  printed.body.replaceChildren(header,table);
  target.addEventListener('afterprint',()=>frame.remove(),{once:true});
  target.focus();
  target.print();
}
