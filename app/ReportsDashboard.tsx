'use client';

import { useEffect, useRef, useState } from 'react';
import { BarChart3, Boxes, CircleDollarSign, ReceiptText, Users, Wrench } from 'lucide-react';
import { DateRangePicker } from './DateRangePicker';
import { serviceDayOffset } from './service-time';
import type { readBusinessReport } from '@/db/business-report';
import './business-report.css';

type Report = Awaited<ReturnType<typeof readBusinessReport>>;
type Metric = { label: string; value: number | null; type?: 'money' | 'number' | 'percent' | 'hours'; note?: string };
const money = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const number = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 });
const dateLabel = (day: string) => day.split('-').reverse().join('/');
const combine = (...values: (number | null)[]) => values.every(value => value !== null) ? values.reduce<number>((total, value) => total + (value ?? 0), 0) : null;
const subtract = (left: number | null, right: number | null) => combine(left, right === null ? null : -right);
const format = (value: number | null, type = 'money') => value === null ? 'Sin datos suficientes' :
  type === 'money' ? money.format(value) : number.format(value) + (type === 'percent' ? ' %' : type === 'hours' ? ' h' : '');

const tabs = [
  { key:'overview', label:'Resumen general', icon:BarChart3 },
  { key:'sales', label:'Ventas de mercancía', icon:ReceiptText },
  { key:'workshop', label:'Reparaciones', icon:Wrench },
  { key:'stock', label:'Inventario', icon:Boxes },
  { key:'technicians', label:'Técnicos y comisiones', icon:Users },
] as const;
type Tab = typeof tabs[number]['key'];

export function ReportsDashboard() {
  const [from,setFrom] = useState(() => serviceDayOffset(-14));
  const [to,setTo] = useState(() => serviceDayOffset(0));
  const [tab,setTab] = useState<Tab>('overview');
  const [attempt,setAttempt] = useState(0);
  const [report,setReport] = useState<Report | null>(null);
  const [error,setError] = useState('');
  useEffect(() => {
    const cancel = new AbortController();
    setError('');
    setReport(null);
    if (!from || !to || from > to) {
      setError('Selecciona una fecha inicial y una fecha final válidas.');
      return;
    }
    const search = new URLSearchParams({ resource:'business-report', from, to });
    async function load() {
      try {
        const response = await fetch('/api/auth?' + search, { cache:'no-store', signal:cancel.signal });
        const result = await response.json() as Report | { error: string };
        if (!response.ok || 'error' in result) throw new Error('error' in result ? result.error : 'No se pudo cargar el reporte.');
        if (!cancel.signal.aborted) setReport(result);
      } catch (failure) {
        if (!cancel.signal.aborted) setError(failure instanceof Error ? failure.message : 'No se pudo cargar el reporte.');
      }
    }
    void load();
    return () => cancel.abort();
  }, [from,to,attempt]);

  return <section className="business-reports">
    <header className="business-reports-heading">
      <div><p>Análisis del negocio</p><h2>Reportes</h2></div>
      <DateRangePicker referenceDay={serviceDayOffset(0)} numericDates from={from} to={to} onFromChange={setFrom} onToChange={setTo}/>
    </header>
    {error ? <div className="business-report-state" role="alert"><strong>{error}</strong><button onClick={() => setAttempt(value => value + 1)}>Reintentar</button></div>
      : !report ? <p className="business-report-state" role="status">Cargando reporte…</p>
      : <ReportContent report={report} tab={tab === 'technicians' && !report.access.technicians ? 'overview' : tab} onTab={setTab}/>}
  </section>;
}

function MetricCards({ metrics }: { metrics: Metric[] }) {
  return <div className="business-report-metrics">{metrics.map(metric => <article key={metric.label} data-primary={/^(Ingresos cobrados|Utilidad del período|Ingresos netos de ventas|Capital invertido)$/.test(metric.label)} data-tone={metric.value !== null && metric.value < 0 ? "loss" : /pendiente|por cobrar|agotado|reponer/i.test(metric.label) ? "warning" : /utilidad|ganancia/i.test(metric.label) ? "gain" : "info"}>
    <span>{metric.label}</span>
    <strong data-format={metric.type || "money"} data-number={metric.value ?? undefined} data-negative={metric.value !== null && metric.value < 0}>{format(metric.value, metric.type)}</strong>
    {metric.note && <small>{metric.note}</small>}
  </article>)}</div>;
}

type Row = { label: string; value: string; amount?: number | null };
function RowList({ title, rows, donut = false }: { title:string; rows:Row[]; donut?:boolean }) {
  const colors = ["#a3e635","#60a5fa","#fbbf24","#c084fc","#2dd4bf","#fb7185"];
  const total = rows.reduce((sum,row)=>sum+Math.max(0,row.amount ?? 0),0);
  const max = Math.max(1,...rows.map(row=>Math.abs(row.amount ?? 0)));
  let offset = 0;
  const sectors = rows.map((row,index)=>{ const start=offset; offset+=Math.max(0,row.amount ?? 0)/total*100; return colors[index%colors.length]+" "+start+"% "+offset+"%"; });
  return <section className="business-report-panel"><h3>{title}</h3>
    {donut && total > 0 && rows.every(row=>row.amount != null && row.amount >= 0) && <div className="report-donut" aria-hidden style={{background:"conic-gradient("+sectors.join(",")+")"}}/>}
    {rows.length ? <dl>{rows.map((row,index) => <div key={index}><dt>{donut && <i className="report-key" style={{background:colors[index%colors.length]}}/>}{row.label}{!donut && row.amount != null && <span aria-hidden className="report-rank" style={{width:Math.abs(row.amount)/max*100+"%",background:row.amount<0?"#fb7185":undefined}}/>}</dt><dd>{row.value}</dd></div>)}</dl>
      : <p className="business-report-state">Sin registros para este período.</p>}
  </section>;
}

function Comparison({ title, current, previous }: { title:string; current:Metric[]; previous:Metric[] }) {
  const [focus,setFocus] = useState<string | null>(null);
  const max = Math.max(1,...[...current,...previous].map(metric => Math.abs(metric.value ?? 0)));
  return <section className="business-report-panel business-report-chart"><h3>{title}</h3>
    <p className="business-report-legend"><span>Período seleccionado</span><span>Período anterior</span></p>
    {current.map((metric,index) => {
      const prior = previous[index]?.value ?? null;
      return <div key={metric.label}>
        <button aria-expanded={focus === metric.label} onClick={() => setFocus(focus === metric.label ? null : metric.label)}>{metric.label}</button>
        <div className="business-report-bars" aria-hidden="true">
          {[metric.value,prior].map((value,bar) => <span key={bar} data-negative={value !== null && value < 0} style={{width: Math.abs(value ?? 0) / max * 100 + '%'}}/>)}
        </div>
        <p>{format(metric.value)} · {format(prior)}</p>
        {focus === metric.label && <small>
          {metric.value === null || prior === null ? 'Datos insuficientes para calcular la variación.' : 'Variación ' + money.format(metric.value - prior) + (prior > 0 ? ' (' + number.format((metric.value - prior) / prior * 100) + ' %)' : '')}
        </small>}
      </div>;
    })}
  </section>;
}

function Evolution({ series, workshop, costs }: {series:Report['series'];workshop?:boolean;costs:boolean}) {
  const [selection,setSelection]=useState<string>();
  const latest = series.reduce((last,item,index)=>(workshop ? item.workshopActivity : item.businessActivity) ? index : last,-1);
  const selected = selection === undefined ? latest : series.findIndex(item=>item.period.from===selection);
  const entry=series[selected] || series[latest];
  const values=(item:Report['series'][number])=>workshop ? [item.collectedRepairs,item.repairs,item.repairProfit] :
    [combine(item.sales,item.repairs),item.cost,combine(item.salesProfit,item.repairProfit)];
  const labels=workshop ? ['Cobrado','Reconocido','Utilidad registrada'] : ['Ingresos reconocidos','Costos registrados','Utilidad registrada'];
  const count=costs ? 3 : workshop ? 2 : 1;
  const peak=Math.max(1,...series.flatMap(item=>values(item).slice(0,count).map(value=>Math.abs(value ?? 0))));
  const step=10 ** Math.floor(Math.log10(peak));
  const max=Math.ceil(peak/step)*step;
  const negative = series.some(item=>values(item).slice(0,count).some(value=>(value ?? 0)<0));
  const positive = series.some(item=>values(item).slice(0,count).some(value=>(value ?? 0)>0));
  const zero = negative ? positive ? 50 : 100 : 0;
  const ticks = [...(positive ? [max] : []),0,...(negative ? [-max] : [])];
  return <section className="business-report-panel business-report-timeline">
    <h3>{workshop ? 'Evolución del taller' : 'Evolución del negocio'}</h3>
    {!entry ? <p className="business-report-state">Sin movimientos en este período.</p> : <>
    <p className="report-series-key">{labels.slice(0,count).map((label,index)=><span key={label}><i className="report-key" style={{background:["#a9e622","#82aaca","#debd78"][index]}}/>{label}</span>)}</p>
    <div className="report-plot">
    <div className="report-axis">{ticks.map(tick=><span key={tick} style={{bottom:zero+tick/max*(positive&&negative?50:100)+"%"}}>{format(tick)}</span>)}</div>
    <div className="business-report-timeline-bars">
      {series.map((item,index)=><button type="button" key={item.period.from} aria-pressed={selected===index} onClick={()=>setSelection(item.period.from)}
        title={values(item).slice(0,count).map((value,i)=>labels[i]+" "+format(value)).join(" · ")} aria-label={dateLabel(item.period.from)+' al '+dateLabel(item.period.to)}>
        <span className="business-report-timeline-columns" style={{"--zero":zero+"%"} as React.CSSProperties}>{values(item).slice(0,count).map((value,position)=>
          <span key={labels[position]} data-negative={value !== null && value < 0} style={{height:Math.abs(value ?? 0)/max*(negative&&positive?50:100)+'%',bottom:(value ?? 0)<0?undefined:zero+"%",top:(value ?? 0)<0?100-zero+"%":undefined,left:position*30+"%"}}/>)}</span>
        <small>{dateLabel(item.period.from).slice(0,5)}</small>
      </button>)}
    </div>
    </div>
    <p>{dateLabel(entry.period.from)} al {dateLabel(entry.period.to)}</p>
    <dl>{values(entry).slice(0,count).map((value,index)=><div key={labels[index]}><dt>{labels[index]}</dt><dd>{format(value)}</dd></div>)}</dl>
    </>}
  </section>;
}

function ReportContent({ report, tab, onTab }: { report:Report; tab:Tab; onTab:(tab:Tab)=>void }) {
  const { current, previous, periods, access, inventory, technicians } = report;
  const body = useRef<HTMLDivElement>(null);
  const [exporting,setExporting] = useState(false);
  const [exportError,setExportError] = useState('');
  async function exportReport(kind:'pdf'|'xlsx') {
    const section = tabs.find(item => item.key === tab)?.label || 'Reporte';
    const main = body.current;
    if (!main) return;
    const date = new Date(report.generatedAt).toLocaleString('es-CO',{timeZone:'America/Bogota'});
    const rows: import("./business-report-export").ExportValue[][] = [
      ['Negocio',report.business],['Fecha de generación',date],['Sección',section],
      ['Período consultado',dateLabel(periods.current.from)+' al '+dateLabel(periods.current.to)],
    ];
    for (const element of main.querySelectorAll<HTMLElement>('h3,.business-report-period,.business-report-metrics article,.business-report-panel dl > div,.business-report-chart > div,[data-export-row]')) {
      if (element.matches('[data-export-row]')) {
        rows.push(Array.from(element.children,cell=>kind==='xlsx' && cell.hasAttribute('data-number') ? {value:Number(cell.getAttribute('data-number')),format:cell.getAttribute('data-format') || 'number'} : cell.textContent || ''));
        continue;
      }
      const indicator=element.querySelector('strong[data-number]');
      const fields=[...element.querySelectorAll('dt,dd')];
      if (indicator && kind === 'xlsx') {
        rows.push([element.querySelector('span')?.textContent || '',{value:Number(indicator.getAttribute('data-number')),format:indicator.getAttribute('data-format') || 'number'},indicator.textContent || '',element.querySelector('small')?.textContent || '']);
      } else if (fields.length) {
        rows.push(fields.map(field=>field.textContent || ''));
      } else {
        for (const text of element.innerText.split('\n').filter(Boolean)) rows.push([text]);
      }
    }
    if (tab==='overview' || tab==='workshop') {
      const repair=tab==='workshop';
      const showProfit=access.costs && access.financial && access.technicians;
      rows.push(['Evolución por intervalo']);
      rows.push(['Período',repair?'Cobrado':'Ingresos reconocidos',...(repair?['Reconocido']:showProfit?['Costos registrados']:[]),...(showProfit?['Utilidad registrada']:[])]);
      for(const item of report.series) {
        const values=repair ? [item.collectedRepairs,item.repairs,...(showProfit?[item.repairProfit]:[])] :
          [combine(item.sales,item.repairs),...(showProfit?[item.cost,combine(item.salesProfit,item.repairProfit)]:[])];
        rows.push([dateLabel(item.period.from)+' al '+dateLabel(item.period.to),...values.map(value=>kind==='xlsx'&&value!==null?{value,format:'money'}:format(value))]);
      }
    }
    setExporting(true);
    setExportError('');
    try {
      const permission=await fetch('/api/auth?resource=business-report-export',{cache:'no-store'});
      const result=await permission.json() as { businessId?:number; error?:string };
      if (!permission.ok || result.businessId !== report.businessId) throw new Error(result.error || 'El negocio de la sesión cambió.');
      const { reportWorkbook, printReport } = await import('./business-report-export');
      if (kind === 'pdf') await printReport(section,rows,report.logo);
      else {
        const url=URL.createObjectURL(reportWorkbook(rows));
        const link=document.createElement('a');
        link.href=url;
        link.download='DTC-Reportes-'+tab+'-'+periods.current.from+'-'+periods.current.to+'.xlsx';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      }
    } catch (failure) {
      setExportError(failure instanceof Error ? failure.message : 'Error al exportar el reporte.');
    } finally {
      setExporting(false);
    }
  }
  const { merchandise: sales, workshop } = current;
  const summarize = ({ merchandise, workshop }: Report['current']): Metric[] => {
    const costs = combine(merchandise.cost, workshop.parts, workshop.commissionExpense);
    const recognized = combine(merchandise.net, workshop.credited);
    return [
      { label:'Ingresos cobrados', value:combine(merchandise.net, workshop.collected), note:'Pagos recibidos menos reintegros y anulaciones del período' },
      { label:'Ingresos netos reconocidos', value:recognized, note:'Ventas y reparaciones entregadas, con los ajustes del período' },
      ...access.costs && access.financial && access.technicians ? [
        { label:'Costos registrados', value:costs, note:'Mercancía, repuestos y comisiones registradas' },
        { label:'Utilidad del período', value:subtract(recognized,costs), note:'Utilidad según los costos registrados, antes de otros gastos' },
      ] : [],
    ];
  };
  const overview = summarize(current);
  const hasCosts = access.costs && access.financial;
  return <>
    <p className="business-report-period">{report.business} · {dateLabel(periods.current.from)} al {dateLabel(periods.current.to)}</p>
    <nav aria-label="Secciones de reportes" className="business-report-tabs">
      {tabs.filter(item => item.key !== 'technicians' || access.technicians).map(({key,label,icon:Icon}) =>
        <button type="button" key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => onTab(key)}><Icon aria-hidden/>{label}</button>)}
    </nav>
    {access.export && <div className="business-report-export">
      <button disabled={exporting} onClick={()=>void exportReport('pdf')}>Imprimir o guardar PDF</button>
      <button disabled={exporting} onClick={()=>void exportReport('xlsx')}>Descargar Excel</button>
      {exportError && <p role="alert">{exportError}</p>}
    </div>}
    <div ref={body} className="business-report-body">
    {tab === 'overview' && <>
      <MetricCards metrics={[...overview,...(access.financial ? [{label:"Saldo por cobrar",value:workshop.outstanding,note:"Saldo actual de las órdenes con valor registrado"}] : []),...(report.projection ? [{label:"Ganancia proyectada del taller",value:report.projection.value,note:report.projection.eligible+" de "+report.projection.total+" órdenes abiertas. Usa cotizaciones, costos registrados y comisión vigente."}] : [])]}/>
      <div className="business-report-grid">
        <Evolution series={report.series} costs={hasCosts && access.technicians}/>
        <Comparison title="Comparación con el período anterior" current={overview} previous={summarize(previous)}/>
        <RowList donut title="Composición de ingresos cobrados" rows={[
          {label:'Ventas de mercancía',value:format(sales.net),amount:sales.net},{label:'Pagos netos de reparaciones',value:format(workshop.collected),amount:workshop.collected},
        ]}/>
      </div>
      <p className="business-report-period">Período anterior equivalente del {dateLabel(periods.previous.from)} al {dateLabel(periods.previous.to)}.</p>
    </>}
    {tab === 'sales' && <>
      <MetricCards metrics={[
        {label:'Ventas brutas',value:sales.gross},{label:'Ingresos netos de ventas',value:sales.net},
        {label:'Descuentos registrados',value:sales.discounts},{label:'Devoluciones',value:sales.refunded},
        {label:'Anulaciones',value:sales.voided},{label:'Compensaciones',value:sales.compensated},
        {label:'Ventas registradas',value:sales.sales,type:'number'},{label:'Unidades vendidas',value:sales.units,type:'number'},
        {label:'Ticket promedio original',value:sales.ticket},...(hasCosts ? [
          {label:'Costo de mercancía vendida',value:sales.cost},{label:'Utilidad bruta',value:sales.profit},
          {label:'Margen bruto',value:sales.profit !== null && sales.net && sales.net > 0 ? sales.profit / sales.net * 100 : null,type:'percent' as const},
        ] : []),
      ]}/>
      <div className="business-report-grid">
        <RowList donut title="Cobros originales por medio de pago" rows={Object.entries(sales.byMethod).map(([label,value])=>({label,value:format(value),amount:value}))}/>
        <RowList title="Productos más vendidos" rows={[...sales.products].sort((a,b)=>b.units-a.units).slice(0,10).map(item=>({label:item.name,value:number.format(item.units)+' uds',amount:item.units}))}/>
        {hasCosts && <RowList title="Mayor utilidad en ventas originales" rows={sales.products.filter(item=>item.profit !== null).sort((a,b)=>(b.profit ?? 0)-(a.profit ?? 0)).slice(0,10).map(item=>({label:item.name,value:format(item.profit),amount:item.profit}))}/>}
      </div>
    </>}
    {tab === 'workshop' && <>
      <MetricCards metrics={[
        {label:'Órdenes recibidas',value:workshop.received,type:'number'},{label:'Órdenes finalizadas',value:workshop.completed,type:'number'},
        {label:'Órdenes entregadas',value:workshop.delivered,type:'number'},{label:'Órdenes pendientes actuales',value:workshop.active,type:'number'},
        {label:'Ingresos cobrados',value:workshop.collected},{label:'Ingresos netos reconocidos',value:workshop.credited},
        {label:'Devoluciones netas de reparaciones',value:workshop.refundablePaid},
        {label:'Tiempo promedio de reparación',value:workshop.averageHours,type:'hours',note:workshop.repairTimeSamples+' órdenes con fechas registradas'},
        ...(access.financial ? [{label:'Saldo por cobrar actual',value:workshop.outstanding}] : []),
        ...(hasCosts ? [{label:'Costo registrado de repuestos',value:workshop.parts}] : []),
        ...(access.technicians ? [{label:'Comisiones generadas',value:workshop.generatedCommission},{label:'Utilidad según costos registrados',value:workshop.profit}] : []),
      ]}/>
      <Evolution series={report.series} costs={hasCosts && access.technicians} workshop/>
      <RowList donut title="Estado actual de las órdenes recibidas en el período" rows={Object.entries(workshop.stateCounts).map(([label,value])=>({label,value:number.format(value),amount:value}))}/>
    </>}
    {tab === 'stock' && <>
      <p className="business-report-period">Existencias actuales. La rotación utiliza las ventas del período seleccionado.</p>
      <MetricCards metrics={[
        ...(hasCosts ? [{label:'Capital invertido',value:inventory.capital},{label:'Utilidad potencial de mercancía',value:inventory.margin}] : []),
        ...(access.financial ? [{label:'Valor potencial de venta',value:inventory.potential}] : []),
        {label:'Unidades identificadas fuera de venta',value:inventory.unavailableSerialized,type:'number',note:'Devoluciones serializadas retenidas fuera del stock disponible'},
        {label:'Unidades de uso exclusivo como repuesto',value:inventory.repairOnly,type:'number'},
        {label:'Productos agotados',value:inventory.depleted.length,type:'number'},
        {label:'Productos por reponer',value:inventory.low.length,type:'number'},
      ]}/>
      <div className="business-report-grid">
        {hasCosts && <RowList title="Capital actual por categoría" rows={inventory.categories.map(item=>({label:item.name,value:format(item.value),amount:item.value}))}/>}
        <RowList title="Productos agotados" rows={inventory.depleted.map(item=>({label:item.name,value:'Agotado'}))}/>
        <RowList title="Existencias bajas" rows={inventory.low.map(item=>({label:item.name,value:number.format(item.stock ?? 0)+' uds'}))}/>
        <RowList title="Productos con menos unidades vendidas" rows={[...sales.products].sort((a,b)=>a.units-b.units).slice(0,10).map(item=>({label:item.name,value:number.format(item.units)+' uds'}))}/>
        <RowList title="Existencias sin ventas en el período" rows={inventory.idle.map(item=>({label:item.name,value:number.format(item.stock ?? 0)+' uds'}))}/>
      </div>
    </>}
    {tab === 'technicians' && access.technicians && <TechnicianReport technicians={technicians}/>}
    </div>
  </>;
}

const technicianColumns = [
  ['delivered','Entregadas','number'],['revenue','Ingresos','money'],['generated','Generadas','money'],
  ['adjusted','Ajustes','money'],['paid','Pagadas','money'],['recovered','Recuperadas','money'],['pending','Pendientes','money'],
] as const;
function TechnicianReport({technicians}:{technicians:Report['technicians']}) {
  const [query,setQuery] = useState('');
  const [sort,setSort] = useState<typeof technicianColumns[number][0]>('generated');
  const [ascending,setAscending] = useState(false);
  const [selected,setSelected] = useState<string | number | null>(null);
  const rows = technicians.filter(tech=>tech.name.toLocaleLowerCase('es').includes(query.trim().toLocaleLowerCase('es')))
    .sort((a,b)=>(ascending?1:-1)*((a[sort] ?? -Infinity)-(b[sort] ?? -Infinity) || a.name.localeCompare(b.name,'es')));
  const detail = rows.find(tech=>tech.id===selected);
  return <>
    <MetricCards metrics={technicianColumns.filter(([key])=>key!=='revenue').map(([key,label,type])=>({
      label,value:combine(...technicians.map(tech=>tech[key])),type,
      note:key==='pending'?'Saldo actual':'Total del período',
    }))}/>
    <section className="business-report-panel">
      <h3>Comparativo por técnico</h3>
      <label className="report-search">Buscar técnico <input value={query} onChange={event=>setQuery(event.target.value)} type="search"/></label>
      {rows.length===0 ? <p>Sin técnicos para esta búsqueda.</p> : <div className="report-table-scroll"><table className="report-table">
        <thead><tr data-export-row><th>Técnico</th>{technicianColumns.map(([key,label])=><th key={key} aria-sort={sort===key?(ascending?'ascending':'descending'):'none'}><button onClick={()=>{setAscending(sort===key?!ascending:false);setSort(key);}}>{label}</button></th>)}</tr></thead>
        <tbody>{rows.map(tech=><tr key={tech.id} data-export-row><th scope="row"><button aria-pressed={selected===tech.id} onClick={()=>setSelected(selected===tech.id?null:tech.id)}>{tech.name}</button></th>{technicianColumns.map(([key,,type])=><td key={key} data-number={tech[key] ?? undefined} data-format={type}>{format(tech[key],type)}</td>)}</tr>)}</tbody>
      </table></div>}
    </section>
    {detail && <>
      <RowList title={detail.name} rows={[{label:'Tiempo promedio',value:format(detail.hours,'hours')},{label:'Utilidad según costos registrados',value:format(detail.profit)},{label:'Devoluciones netas',value:format(detail.refund)}]}/>
      <section className="business-report-panel"><h3>Operaciones de {detail.name}</h3><div className="report-table-scroll"><table className="report-table">
        <thead><tr data-export-row><th>Fecha</th><th>Operación</th><th>Referencia</th><th>Importe</th></tr></thead>
        <tbody>{detail.operations.map((operation,index)=><tr key={index} data-export-row><td>{dateLabel(operation.day)}</td><td>{operation.label}</td><td>{operation.reference}</td><td data-number={operation.value ?? undefined} data-format="money">{format(operation.value)}</td></tr>)}</tbody>
      </table></div>{!detail.operations.length && <p>Sin operaciones en el período.</p>}</section>
    </>}
  </>;
}
