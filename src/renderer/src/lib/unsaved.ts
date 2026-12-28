import { useEffect, useId } from 'react';
import { api } from './api';

const names = new Map<string, string>();

/** Tells the main process what is not saved yet, so that quitting asks first. */
export function markUnsaved(id: string, name: string | null): void {
  if ((names.get(id) ?? null) === name) return;
  if (name === null) names.delete(id);
  else names.set(id, name);
  void api('app:unsaved', { names: [...names.values()].slice(0, 50) }).catch(() => {});
}

/** Marks something as unsaved for as long as it is on the screen. */
export function useUnsaved(name: string, dirty: boolean): void {
  const id = useId();
  useEffect(() => {
    markUnsaved(id, dirty ? name : null);
    return () => markUnsaved(id, null);
  }, [id, name, dirty]);
}
