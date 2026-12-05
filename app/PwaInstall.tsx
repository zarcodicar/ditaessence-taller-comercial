'use client';

import { useEffect, useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { useActionConfirmation } from './use-action-confirmation';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export function PwaInstallButton({ full = false }: { full?: boolean }) {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const { ask, confirmation } = useActionConfirmation();

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setInstalled(standalone);
    const warmShell = () => {
      const assets = performance.getEntriesByType('resource').map(entry=>entry.name).filter(name=>new URL(name).pathname.startsWith('/_next/static/'));
      navigator.serviceWorker.controller?.postMessage({type:'CACHE_SHELL_ASSETS',assets});
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready).then(warmShell).catch(()=>undefined);
      navigator.serviceWorker.addEventListener('controllerchange',warmShell);
    }
    const ready = (event: Event) => { event.preventDefault(); setPrompt(event as InstallPromptEvent); };
    const done = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener('beforeinstallprompt', ready);
    window.addEventListener('appinstalled', done);
    return () => { if ('serviceWorker' in navigator) navigator.serviceWorker.removeEventListener('controllerchange',warmShell); window.removeEventListener('beforeinstallprompt', ready); window.removeEventListener('appinstalled', done); };
  }, []);

  if (installed) return null;
  const install = async () => {
    if (prompt) { await prompt.prompt(); await prompt.userChoice; setPrompt(null); return; }
    const apple = /iphone|ipad|ipod/i.test(navigator.userAgent);
    await ask({ title: 'Instalar DitaPOS Tech', description: apple ? 'En iPhone, toca Compartir y elige Agregar a pantalla de inicio.' : 'Abre el menú del navegador y elige Instalar aplicación o Agregar a pantalla de inicio.', label: 'Entendido', notice: true });
  };

  return <><button type="button" className={`pwa-install ${full ? 'is-full' : ''}`} onClick={() => void install()} aria-label="Instalar DitaPOS Tech como aplicación">{full ? <Smartphone /> : <Download />}<span>Instalar app</span></button>{confirmation}</>;
}
