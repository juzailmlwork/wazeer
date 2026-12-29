import { useState, useEffect } from 'react';

// useState that survives a page reload.
//
// Phones reload a page they have put to sleep, and a reload used to throw away anything
// typed but not yet saved (a half-built purchase, an expense being written). The value is
// kept in sessionStorage, which belongs to the browser tab and outlives a reload of it,
// but not the tab being closed, so nothing lingers on a shared machine for days.
//
// `key` should include the username so two people signing in on one tab never see each
// other's drafts. Call clear() (or set the initial value back) once the record is saved.
//
// forgetOnLeave: drop the saved value when the component unmounts, i.e. when someone goes
// to another tab. A reload does not unmount anything, so the value still survives that.
// Used for the dates, which by design reset when leaving the tab.
export default function useDraft(key, initial, { forgetOnLeave = false } = {}) {
  const storageKey = `draft:${key}`;
  const [value, setValue] = useState(() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw !== null) return JSON.parse(raw);
    } catch {
      // Unreadable or private mode: start fresh.
    }
    return typeof initial === 'function' ? initial() : initial;
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // Storage full or blocked. The form still works; it just won't survive a reload.
    }
  }, [storageKey, value]);

  useEffect(() => {
    if (!forgetOnLeave) return undefined;
    return () => {
      try { sessionStorage.removeItem(storageKey); } catch { /* nothing to undo */ }
    };
  }, [storageKey, forgetOnLeave]);

  return [value, setValue];
}
