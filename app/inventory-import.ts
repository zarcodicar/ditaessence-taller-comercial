export const importColumns = ['accion', 'codigo', 'nombre', 'categoria', 'costo', 'precio', 'minimo'] as const;
export type ImportRow = { action: 'crear' | 'actualizar'; code: string; name: string; category: string; cost: number; price: number; min: number };

export function prepareInventoryImport(rows: unknown[][]) {
  const header = rows[0]?.map(cell => String(cell ?? '').replace(/^\uFEFF/, '').trim().toLowerCase());
  if (!header || header.length !== importColumns.length || importColumns.some((column, index) => column !== header[index])) throw new Error('Usa la plantilla. Conserva el orden de sus columnas.');
  const values = rows.slice(1).filter(row => row.some(cell => cell != null && String(cell).trim()));
  if (!values.length || values.length > 500) throw new Error('Incluye entre 1 y 500 productos por archivo.');
  const parsed = values.map((row, index) => {
    const item = {
      action: String(row[0] ?? '').trim().toLowerCase() as ImportRow['action'],
      code: String(row[1] ?? '').trim(),
      name: String(row[2] ?? '').trim(),
      category: String(row[3] ?? '').trim(),
      cost: String(row[4] ?? '').trim() ? Number(row[4]) : NaN,
      price: String(row[5] ?? '').trim() ? Number(row[5]) : NaN,
      min: String(row[6] ?? '').trim() ? Number(row[6]) : 0,
    };
    if (row.length > importColumns.length || !['crear','actualizar'].includes(item.action) || typeof row[1] !== 'string' || !item.code || item.code.length > 80 || !item.name || item.name.length > 160 || item.category.length > 80 || [item.cost,item.price,item.min].some(value => !Number.isSafeInteger(value) || value < 0 || value > 1000000000)) throw new Error('Fila ' + (index + 2) + ': verifica el código como texto, el nombre y los importes enteros.');
    return item;
  });
  if (new Set(parsed.map(item => item.code.toUpperCase())).size !== parsed.length) throw new Error('El archivo contiene códigos duplicados.');
  return parsed;
}
