import type { Metadata, Viewport } from 'next';
import './globals.css';
import './brand.css';

export const metadata: Metadata = {
  title: 'DitaPOS Tech',
  description: 'Punto de venta, inventario, caja y órdenes de servicio para negocios de tecnología.',
  manifest: '/manifest.webmanifest',
  applicationName: 'DitaPOS Tech',
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'DitaPOS Tech' },
  icons: { icon: '/ditapos-logo-oficial.png', apple: '/ditapos-logo-oficial.png' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0B3262' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="es"><body>{children}</body></html>;
}
