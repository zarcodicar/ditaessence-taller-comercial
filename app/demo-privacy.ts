'use client';

import { useEffect } from 'react';
import { TECH_DEMO_CONTACT_NOTICE, TECH_DEMO_EMAIL, demoPhone } from './demo-catalog';

const noticeId = 'tech-demo-contact-notice';

function isContactLink(target: Element) {
  if (target.closest('[data-demo-contact]')) return true;
  const link = target.closest('a[href]');
  if (!link) return false;
  const url = (link as HTMLAnchorElement).href;
  if (!URL.canParse(url, document.baseURI)) return false;
  const address = new URL(url, document.baseURI);
  return ['tel:', 'sms:', 'mailto:', 'whatsapp:'].includes(address.protocol)
    || address.hostname === 'wa.me' || address.hostname === 'whatsapp.com' || address.hostname.endsWith('.whatsapp.com');
}

export function showTechDemoContactNotice() {
  if (typeof document === 'undefined') return false;
  const dialog = document.getElementById(noticeId) as HTMLDialogElement | null;
  if (!dialog) return false;
  if (!dialog.open) dialog.showModal();
  return true;
}

export function isTechDemoDocument() {
  return typeof document !== 'undefined' && document.documentElement.dataset.techDemo === 'true';
}

export function demoDocumentEmail(email: string) {
  return isTechDemoDocument() && email ? TECH_DEMO_EMAIL : email;
}

export function demoDocumentPhone(phone: string) {
  if (!isTechDemoDocument() || !phone) return phone;
  return /^0{7}\d{3}$/.test(phone) ? phone : demoPhone(100);
}

export function useTechDemoPrivacy(active: boolean) {
  useEffect(() => {
    if (!active) return;
    document.documentElement.dataset.techDemo = 'true';
    const meta = document.createElement('meta');
    meta.name = 'format-detection';
    meta.content = 'telephone=no,email=no';
    document.head.append(meta);

    const dialog = document.createElement('dialog');
    dialog.id = noticeId;
    dialog.setAttribute('aria-labelledby', 'tech-demo-contact-title');
    const heading = document.createElement('h2');
    heading.id = 'tech-demo-contact-title';
    heading.textContent = 'Contacto en la demostración';
    const message = document.createElement('p');
    message.textContent = TECH_DEMO_CONTACT_NOTICE;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Entendido';
    close.addEventListener('click', () => dialog.close());
    dialog.append(heading, message, close);
    document.body.append(dialog);

    const blockContact = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !isContactLink(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      showTechDemoContactNotice();
    };
    document.addEventListener('click', blockContact, true);
    document.addEventListener('auxclick', blockContact, true);
    return () => {
      delete document.documentElement.dataset.techDemo;
      meta.remove();
      dialog.remove();
      document.removeEventListener('click', blockContact, true);
      document.removeEventListener('auxclick', blockContact, true);
    };
  }, [active]);
}
