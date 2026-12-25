"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { changeFolderExpansion, FOLDER_EXPANSION_KEY, readFolderExpansions } from "@/lib/folder-expansion";

// Also works for this visit when browser storage is unavailable.
let fallback: string | null = null;
let memoryOnly = false;
const CHANGE_EVENT = "opc:video-folder-expansion-change";
function readStorage() {
  if (memoryOnly) return fallback;
  try { fallback = localStorage.getItem(FOLDER_EXPANSION_KEY); } catch { memoryOnly = true; }
  return fallback;
}
function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === FOLDER_EXPANSION_KEY || event.key === null) listener();
  };
  const onVisible = () => { if (document.visibilityState === "visible") listener(); };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", listener);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", listener);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
function notify() { window.dispatchEvent(new Event(CHANGE_EVENT)); }
function serverSnapshot() { return 0; }

export function useFolderExpansion(folder: string) {
  const snapshot = useCallback(() => readFolderExpansions(readStorage(), Date.now())[folder] ?? 0, [folder]);
  const expiresAt = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setTimeout(notify, Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAt]);
  const setExpanded = useCallback((expanded: boolean) => {
    fallback = changeFolderExpansion(readStorage(), folder, expanded, Date.now());
    if (!memoryOnly) {
      try { localStorage.setItem(FOLDER_EXPANSION_KEY, fallback); } catch { memoryOnly = true; }
    }
    notify();
  }, [folder]);
  return { expanded: expiresAt > 0, setExpanded };
}
