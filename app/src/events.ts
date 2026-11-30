// Minimal pub/sub so a push notification can tell the Library screen to re-sync.
type Fn = () => void;
const listeners = new Set<Fn>();
export const librarySignal = {
  emit: () => listeners.forEach((f) => f()),
  subscribe: (f: Fn) => {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
};
