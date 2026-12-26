import { useEffect } from 'react';
import { toast } from 'sonner';
import { listen } from '@/core/ipc';
import { useUi } from '@/features/ui/store';

function showHttpKept(host: string): void {
  toast.info(`${host} still connects over http`, {
    description: 'This works as before, but nothing sent to it is encrypted. You can turn it off in Settings → Authentication.',
    duration: 12000,
    action: {
      label: 'Open settings',
      onClick: () => useUi.getState().openDialog('settings', { section: 'accounts' }),
    },
  });
}

export function HttpKeptNotice() {
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen('account-http-kept', (payload) => showHttpKept(payload as string)).then((stop) => {
      if (cancelled) stop();
      else unlisten = stop;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
  return null;
}
