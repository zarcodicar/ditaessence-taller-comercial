'use client';

import { PanelLeftClose, PanelLeftOpen, Settings, Store, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { PwaInstallButton } from './PwaInstall';

const navigationGroups = [
  { title:'Operaciones', modules:['Punto de venta','Caja y movimientos','Ventas','Inventario','Devoluciones y ajustes'] },
  { title:'Servicio técnico', modules:['Órdenes de servicio','Pago de técnicos'] },
  { title:'Administración', modules:['Reportes','Notificaciones'] },
];

type SidebarProps = {
  items: {label:string;icon:ReactNode}[];
  current: string;
  businessName: string;
  owner: boolean;
  onSelect: (label:string)=>void;
} & (
  { mobile?:false; collapsed:boolean; onToggle:()=>void }
  | { mobile:true; onClose:()=>void; onLogout:()=>void }
);

export function TechSidebar(props: SidebarProps) {
  const {items,current,businessName,owner,onSelect} = props;
  const collapsed = !props.mobile && props.collapsed;
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(()=>{if(props.mobile) closeButton.current?.focus();},[props.mobile]);
  const renderItem = (label:string, icon:ReactNode) => <button key={label} type="button" className="tech-nav-item" aria-current={current===label?'page':undefined} aria-label={label} title={collapsed?label:undefined} onClick={()=>onSelect(label)}>{icon}<span>{label}</span></button>;
  const toggleLabel = collapsed?'Expandir barra lateral':'Contraer barra lateral';

  return <aside id={props.mobile?'tech-mobile-navigation':'tech-desktop-navigation'}
    className={`tech-sidebar ${props.mobile?'mobile-nav is-open tech-sidebar-mobile':collapsed?'tech-sidebar-collapsed':'tech-sidebar-desktop'}`}
    onKeyDown={event=>{if(props.mobile && event.key==='Escape') props.onClose();}}>
    <div className="tech-sidebar-brand">
      <img src="/ditapos-logo-oficial.png" alt="" width={42} height={42} />
      <strong aria-label="DitaPOS Tech">DitaPOS <em>Tech</em></strong>
      {props.mobile ?
        <button ref={closeButton} type="button" className="tech-sidebar-toggle" aria-label="Cerrar menú" onClick={props.onClose}><X/></button> :
        <button type="button" className="tech-sidebar-toggle" aria-label={toggleLabel} aria-expanded={!collapsed} aria-controls="tech-desktop-modules" title={toggleLabel} onClick={props.onToggle}>{collapsed?<PanelLeftOpen/>:<PanelLeftClose/>}</button>}
    </div>
    <div className="tech-sidebar-business" title={businessName}>
      <Store aria-hidden="true"/>
      <div><span>Mi negocio</span><b>{businessName}</b></div>
    </div>
    <nav className="tech-sidebar-modules" id={props.mobile?undefined:'tech-desktop-modules'} aria-label="Módulos">
      {navigationGroups.map(({title,modules})=>{
        const visible = modules.flatMap(label=>items.filter(item=>item.label===label));
        return visible.length>0 && <div className="tech-nav-group" role="group" aria-label={title} key={title}>
          <p>{title}</p>
          {visible.map(item=>renderItem(item.label,item.icon))}
        </div>;
      })}
    </nav>
    {owner && <div className="tech-sidebar-settings">{renderItem('Configuración',<Settings/>)}</div>}
    {props.mobile && <div className="mobile-nav-footer"><PwaInstallButton full/><button type="button" onClick={props.onLogout}>Cerrar sesión</button></div>}
  </aside>;
}
