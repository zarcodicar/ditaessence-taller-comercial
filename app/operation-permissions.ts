export const operationParents = {
  'Abrir caja':'Caja y movimientos',
  'Cerrar caja':'Caja y movimientos',
  'Registrar movimientos de caja':'Caja y movimientos',
  'Crear órdenes de servicio':'Órdenes de servicio',
  'Procesar reparaciones':'Órdenes de servicio',
  'Cambiar estado de órdenes':'Órdenes de servicio',
  'Registrar pagos de reparaciones':'Órdenes de servicio',
  'Definir valores de reparación':'Órdenes de servicio',
  'Registrar repuestos comprados':'Órdenes de servicio',
  'Finalizar reparaciones':'Órdenes de servicio',
  'Entregar equipos':'Órdenes de servicio',
} as const;

export type OperationPermission = keyof typeof operationParents;
const previousAccessVersion = 'permisos-operativos-v2';
export const accessVersion = 'permisos-operativos-v3';
export const operationPermissions = Object.keys(operationParents) as OperationPermission[];

const legacyPermissions: Partial<Record<OperationPermission, readonly OperationPermission[]>> = {
  'Definir valores de reparación':['Crear órdenes de servicio','Procesar reparaciones'],
  'Registrar repuestos comprados':['Procesar reparaciones'],
  'Finalizar reparaciones':['Procesar reparaciones'],
  'Entregar equipos':['Cambiar estado de órdenes'],
};

export function allowsOperation(user: {role?:string;permissions?:string[]} | null | undefined, right:OperationPermission) {
  if(user?.role==='owner') return true;
  const permissions=user?.permissions || [];
  if (!permissions.includes(operationParents[right])) return false;
  if (permissions.includes(accessVersion)) return permissions.includes(right) && !missingPermissionParent(right, permissions);
  if (!permissions.includes(previousAccessVersion)) return true;
  return legacyPermissions[right]?.some(permission => permissions.includes(permission)) ?? permissions.includes(right);
}

export function editablePermissions(permissions:readonly string[]) {
  const result=[...new Set([...permissions.filter(permission=>permission!==previousAccessVersion),...operationPermissions.filter(right=>allowsOperation({permissions:[...permissions]},right)),accessVersion])];
  if (result.includes('Registrar devoluciones') && !result.includes('Devoluciones y ajustes')) result.push('Devoluciones y ajustes');
  return result.filter(right=>!missingPermissionParent(right,result));
}

const existingDependencies: Record<string,readonly string[]> = {
  'Aplicar descuentos en ventas':['Punto de venta'],
  'Recibir mercancía':['Inventario'],
  'Ajustar existencias':['Inventario'],
  'Archivar productos':['Inventario'],
  'Consultar movimientos de inventario':['Inventario'],
  'Importar inventario':['Inventario','Editar costos y precios'],
  'Exportar inventario':['Inventario'],
  'Editar costos y precios':['Inventario'],
  'Editar productos':['Inventario'],
  'Gestionar repuestos de inventario':['Órdenes de servicio'],
  'Anular ventas':['Ventas'],
  'Registrar devoluciones':['Devoluciones y ajustes'],
  'Exportar reportes':['Reportes'],
  'Registrar repuestos comprados':['Procesar reparaciones'],
  'Finalizar reparaciones':['Procesar reparaciones'],
};

export function missingPermissionParent(right:string, permissions:readonly string[]) {
  const operation=operationParents[right as OperationPermission];
  return (operation && !permissions.includes(operation) ? operation : undefined) ?? existingDependencies[right]?.find(parent=>!permissions.includes(parent));
}

export function dependentPermissions(permissions:string[], removed:string) {
  let next=permissions.filter(right=>right!==removed);
  while(next.some(right=>missingPermissionParent(right,next))) next=next.filter(right=>!missingPermissionParent(right,next));
  return next;
}
