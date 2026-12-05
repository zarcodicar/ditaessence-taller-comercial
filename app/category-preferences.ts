const icons = ["box","tag","shirt","wrench","smartphone","shopping-basket","leaf","dog","book-open"];
const colors = ["slate","blue","lime","violet","amber","rose"];
export const key = (value: unknown) => String(value || "").normalize("NFC").trim().toLocaleLowerCase("es");
const normalizeName = (value: unknown) => String(value || "").normalize("NFC").trim().replace(/\s+/g," ");

export function categoryDirectory(saved: any, names: string[]) {
  const entries = new Map<string,CategoryEntry>();
  for (const entry of saved?.categories || []) entries.set(key(entry.name),entry);
  for (const name of [...new Set(names)].sort((a,b)=>String(a).localeCompare(String(b),"es"))) {
    const id = key(name);
    if (!id || id==="sin categoría" || entries.has(id)) continue;
    entries.set(id,{name:normalizeName(name),icon:"",color:"",order:entries.size+1,quick:entries.size<4,archived:false});
  }
  return { showQuick:saved?.showQuick!==false,categories:[...entries.values()].sort((a,b)=>a.order-b.order||a.name.localeCompare(b.name,"es")) };
}

export function mutateCategory(directory: CategoryDirectory, action: any) {
  const {categories}=directory;
  const find = (name: unknown) => categories.find(entry=>key(entry.name)===key(name));
  const current=find(action.category);
  const changes: {catalog:CategoryDirectory;rename:[string,string]|null}={catalog:directory,rename:null};
  if(action.operation==="settings"){
    directory.showQuick=action.showQuick===true;
    return changes;
  }
  if(action.operation==="create"||action.operation==="edit"){
    const name=normalizeName(action.name), hasCurrent=action.operation==="edit";
    if(!name || name.length>80 || key(name)==="sin categoría")throw Error("Escribe un nombre de categoría válido.");
    if(hasCurrent && !current)throw Error("No encontramos la categoría.");
    const duplicate=find(name);
    if(duplicate && (!hasCurrent || duplicate!==current))throw Error("Ya existe una categoría con ese nombre.");
    const order=Number(action.order ?? current?.order ?? categories.length+1);
    if(!Number.isSafeInteger(order)||order<1||order>99999)throw Error("Indica un orden entre 1 y 99.999.");
    const icon=String(action.icon || ""), color=String(action.color || "");
    if((icon&&!icons.includes(icon))||(color&&!colors.includes(color)))throw Error("Selecciona un icono y color permitidos.");
    const updated={name,icon,color,order,quick:action.quick===true,archived:current?.archived===true};
    if(hasCurrent && current){
      if(current.name!==name)changes.rename=[current.name,name];
      categories[categories.indexOf(current)]=updated;
    } else categories.push(updated);
    return changes;
  }
  if(!current)throw Error("No encontramos la categoría.");
  if(action.operation==="archive"||action.operation==="activate"){
    current.archived=action.operation==="archive";
    return changes;
  }
  if(action.operation==="reassign"){
    const target=find(action.target);
    if(!target||target.archived||target===current)throw Error("Selecciona una categoría de destino activa y diferente.");
    changes.rename=[current.name,target.name];
    return changes;
  }
  throw Error("Acción de categorías inválida.");
}

export type CategoryEntry={name:string;icon:string;color:string;order:number;quick:boolean;archived:boolean};
export type CategoryDirectory={showQuick:boolean;categories:CategoryEntry[]};
