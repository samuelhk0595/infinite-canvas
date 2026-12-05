import { useEffect, useState } from 'react';
export type ErrorReporter = (message: string, replaces?: string) => void;
export function useRetrySignal(): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const retry = () => setRevision(v => v + 1);
    window.addEventListener('online', retry); window.addEventListener('atlas-retry-resources', retry);
    return () => { window.removeEventListener('online', retry); window.removeEventListener('atlas-retry-resources', retry); };
  }, []);
  return revision;
}
