'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

type Action = { title: string; description: string; label: string; notice?: boolean };

export function useActionConfirmation() {
  const [action, setAction] = useState<Action | null>(null);
  const pending = useRef<((confirmed: boolean) => void) | null>(null);

  function finish(value: boolean) {
    const resolve = pending.current;
    pending.current = null;
    setAction(null);
    resolve?.(value);
  }

  useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);

  function ask(next: Action) {
    if (pending.current) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      pending.current = resolve;
      setAction(next);
    });
  }

  const confirmation = <AlertDialog open={Boolean(action)} onOpenChange={open => { if (!open) finish(false); }}>
    <AlertDialogContent className="tech-action-confirm">
      <AlertDialogHeader>
        <AlertDialogTitle>{action?.title}</AlertDialogTitle>
        <AlertDialogDescription>{action?.description}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        {!action?.notice && <Button type="button" variant="outline" onClick={() => finish(false)}>Cancelar</Button>}
        <Button type="button" className="tech-action-confirm-primary" onClick={() => finish(true)}>{action?.label}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;

  return { ask, confirmation };
}
