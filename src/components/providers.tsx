"use client";
import { ThemeProvider } from "next-themes";
import { MotionConfig, useReducedMotion } from "motion/react";
import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { Toaster } from "sonner";
const MotionPreference = createContext({ disabled:false, reduced:false, setDisabled:(value:boolean) => { void value; } });
function subscribe(listener:()=>void) { window.addEventListener("storage",listener); window.addEventListener("opc-motion-change",listener); return ()=>{ window.removeEventListener("storage",listener); window.removeEventListener("opc-motion-change",listener); }; }
function snapshot() { try { return localStorage.getItem("opc-reduce-motion")==="off"; } catch { return false; } }
function serverSnapshot() { return false; }
export function useMotionPreference() { return useContext(MotionPreference); }
export function Providers({ children }: { children: React.ReactNode }) {
  const disabled=useSyncExternalStore(subscribe,snapshot,serverSnapshot), system=useReducedMotion();
  useEffect(()=>{document.documentElement.dataset.motion=disabled?"off":"system";},[disabled]);
  function setDisabled(value:boolean) { try { localStorage.setItem("opc-reduce-motion",value?"off":"system"); } catch { return; } window.dispatchEvent(new Event("opc-motion-change")); }
  return <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange><MotionPreference.Provider value={{disabled,reduced:disabled||!!system,setDisabled}}><MotionConfig reducedMotion={disabled?"always":"user"} transition={{duration:.2,ease:[.22,1,.36,1]}}>{children}<Toaster richColors position="bottom-right" closeButton /></MotionConfig></MotionPreference.Provider></ThemeProvider>;
}

