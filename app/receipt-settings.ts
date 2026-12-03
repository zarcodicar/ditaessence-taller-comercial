export type ReceiptSettings = {
  businessName: string;
  phone: string;
  address: string;
  thankYou: string;
  warranty: string;
  cashCalculator: boolean;
  blindCashClose: boolean;
  restrictPriceEdits: boolean;
  maxDiscountPercent: number;
  blockBelowCost: boolean;
  paper: '58mm' | '80mm' | 'A4';
  logo: string;
};

export const DEFAULT_RECEIPT_SETTINGS: ReceiptSettings = {
  businessName: 'DTC Stage',
  phone: '3157801078',
  address: 'Carrera 13 # 72-71',
  thankYou: 'Gracias por su compra',
  warranty: '',
  cashCalculator: false,
  blindCashClose: true,
  restrictPriceEdits: false,
  maxDiscountPercent: 100,
  blockBelowCost: false,
  paper: '80mm',
  logo: '',
};

export function receiptSettings(value: unknown): ReceiptSettings {
  const source = value && typeof value === 'object' ? value as Partial<ReceiptSettings> : {};
  return {
    businessName: String(source.businessName ?? DEFAULT_RECEIPT_SETTINGS.businessName).trim() || DEFAULT_RECEIPT_SETTINGS.businessName,
    phone: String(source.phone ?? DEFAULT_RECEIPT_SETTINGS.phone).trim(),
    address: String(source.address ?? DEFAULT_RECEIPT_SETTINGS.address).trim(),
    thankYou: String(source.thankYou ?? DEFAULT_RECEIPT_SETTINGS.thankYou).trim() || DEFAULT_RECEIPT_SETTINGS.thankYou,
    warranty: String(source.warranty ?? '').trim(),
    cashCalculator: source.cashCalculator === true,
    blindCashClose: source.blindCashClose !== false,
    restrictPriceEdits: source.restrictPriceEdits === true,
    maxDiscountPercent: typeof source.maxDiscountPercent === "number" && Number.isFinite(source.maxDiscountPercent) ? Math.max(0,Math.min(100,Math.floor(source.maxDiscountPercent))) : 100,
    blockBelowCost: source.blockBelowCost === true,
    paper: source.paper === '58mm' || source.paper === 'A4' ? source.paper : '80mm',
    logo: typeof source.logo === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(source.logo) && source.logo.length <= 350000 ? source.logo : '',
  };
}
