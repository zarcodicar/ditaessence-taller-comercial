export const TECH_DEMO_CODE = 'demo-dtc-stage';
export const TECH_DEMO_EMAIL = 'demostracion-tech@example.test';
export const TECH_DEMO_STAMP = 'DEMOSTRACIÓN · SIN VALIDEZ';
export const TECH_DEMO_CONTACT_NOTICE = 'Esta es una demostración. En tu negocio real podrás contactar directamente con tus clientes';

const firstProducts = [
  { id:101, image:'t3-1', name:'Cable USB-C reforzado 1 m', sku:'CAB-USBC-01', barcode:'7709001001011', price:18000, cost:8500, stock:24, min:5, category:'Cables' },
  { id:102, image:'t2-7', name:'Cargador USB-C reforzado 25 W', sku:'CAR-25W-01', barcode:'7709001001028', price:49000, cost:28000, stock:12, min:3, category:'Cargadores' },
  { id:103, image:'t3-4', name:'Vidrio templado para Galaxy A54', sku:'VID-A54-01', barcode:'7709001001035', price:15000, cost:4200, stock:18, min:4, category:'Protección' },
  { id:104, image:'t2-5', name:'Audífonos inalámbricos de diadema', sku:'AUD-BT-01', barcode:'7709001001042', price:78000, cost:44000, stock:8, min:3, category:'Audio' },
  { id:105, image:'t3-6', name:'Funda antigolpes para iPhone 13', sku:'FUN-IP13-01', barcode:'7709001001059', price:32000, cost:14500, stock:15, min:4, category:'Fundas' },
  { id:106, image:'t2-3', name:'Mouse inalámbrico compacto', sku:'MOU-WL-01', barcode:'7709001001066', price:39000, cost:21000, stock:10, min:3, category:'Periféricos' },
  { id:107, image:'t1-1', name:'Celular básico Dual SIM 64 GB', sku:'DTCDEMOPHONE', barcode:'DTCDEMOPHONE', price:450000, cost:310000, stock:1, min:1, category:'Celulares', serialized:'imei' },
  { id:108, image:'t4-5', name:'Placa de carga USB-C de repuesto', sku:'DTCDEMOPART', barcode:'DTCDEMOPART', price:12000, cost:4500, stock:0, min:2, category:'Repuestos', usage:'repair' },
];

const additional: Array<[image:string,name:string,category:string,stock:number,cost:number,price:number,usage?:'both'|'repair']> = [
  ['t1-2','Celular gama media 128 GB','Celulares',8,594000,829000],
  ['t1-3','Celular gama alta 256 GB','Celulares',4,1820000,2399000],
  ['t1-4','Tablet compacta 8 pulgadas 64 GB','Tablets',6,340000,499000],
  ['t1-5','Tablet 10 pulgadas 128 GB','Tablets',6,515000,749000],
  ['t1-6','Portátil estudiantil 14 pulgadas','Computadores',5,1050000,1449000],
  ['t1-7','Portátil de alto rendimiento 15,6 pulgadas','Computadores',3,2340000,3199000],
  ['t1-8','Monitor IPS Full HD 24 pulgadas','Monitores',7,282000,429000],
  ['t1-9','Monitor QHD 27 pulgadas','Monitores',5,530000,799000],
  ['t2-1','Teclado de oficina USB','Periféricos',17,27200,49000],
  ['t2-2','Teclado mecánico retroiluminado','Periféricos',8,87000,159000],
  ['t2-4','Mouse gamer óptico','Periféricos',14,39000,79000],
  ['t2-6','Audífonos TWS con estuche','Audio',14,57000,109000],
  ['t2-8','Cargador dual USB de 30 W','Cargadores',16,31800,62000],
  ['t2-9','Base de carga inalámbrica de 15 W','Cargadores',12,34000,69900],
  ['t3-2','Cable USB-C a USB-C de 60 W','Cables',28,11300,24900],
  ['t3-3','Cable HDMI 2.0 de 2 m','Cables',19,11500,25900],
  ['t3-5','Funda transparente universal 6,5 pulgadas','Fundas',22,6200,15900],
  ['t3-7','Batería externa de 10.000 mAh','Energía',13,46800,89000],
  ['t3-8','Batería externa de 20.000 mAh','Energía',9,74000,139000],
  ['t3-9','Hub USB-C de 5 puertos','Periféricos',11,52300,99000],
  ['t4-1','Pantalla de reemplazo para Galaxy A54','Repuestos',6,85000,149000,'repair'],
  ['t4-2','Módulo OLED de reemplazo 6,5 pulgadas','Repuestos',4,149000,239000,'repair'],
  ['t4-3','Batería de reemplazo para celular','Repuestos',10,51000,89000,'repair'],
  ['t4-4','Batería interna para portátil 45 Wh','Repuestos',5,87000,159000,'repair'],
  ['t4-6','Puerto de carga con flex Lightning','Repuestos',13,8500,21000,'repair'],
  ['t4-7','Cable flex de interconexión','Repuestos',16,3100,9900,'repair'],
  ['t4-8','Memoria RAM DDR4 8 GB','Almacenamiento',14,53000,99000,'both'],
  ['t4-9','Unidad SSD SATA de 480 GB','Almacenamiento',11,87000,139000,'both'],
  ['t5-1','Unidad SSD NVMe de 1 TB','Almacenamiento',7,146000,239000,'both'],
  ['t5-2','Control inalámbrico para videojuegos','Consolas',8,79000,139000],
  ['t5-3','Base doble de carga para controles','Consolas',9,32000,69900],
  ['t5-4','Módulo de joystick para control','Repuestos',20,5200,14900,'repair'],
  ['t5-5','Kit de destornilladores de precisión','Herramientas',9,31500,59900],
  ['t5-6','Kit de palancas para abrir celulares','Herramientas',15,9800,22900],
  ['t5-7','Multímetro digital para el taller','Herramientas',6,39000,74900],
  ['t5-8','Estación de aire caliente para soldadura','Herramientas',3,170000,289000],
  ['t5-9','Pasta térmica en jeringa 4 g','Herramientas',21,8900,18900,'both'],
];

export type DemoProduct = {
  id:number; name:string; sku:string; barcode:string; price:number; cost:number; stock:number;
  min:number; category:string; image:string; serialized?:string; usage?:string;
};

export const techDemoProducts: DemoProduct[] = [
  ...firstProducts,
  ...additional.map(([image,name,category,stock,cost,price,usage],index)=>{
    const id=109+index;
    return { id,image,name,category,stock,cost,price,usage,min:3,sku:'TECH-DEMO-'+id,barcode:String(7709711000000+id) };
  }),
].map(product=>({...product,image:'/demo-products/catalog/'+product.image+'.jpg'}));

export const techDemoCategories = [...new Set(techDemoProducts.map(product=>product.category))].sort((a,b)=>a.localeCompare(b,'es'));

export function demoPhone(index: number) {
  return String(index).padStart(10, '0');
}
