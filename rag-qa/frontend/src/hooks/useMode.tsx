import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Mode } from '@/constants';

interface ModeContextValue {
  mode: Mode;
  setMode: (mode: Mode) => void;
}

const ModeContext = createContext<ModeContextValue | null>(null);

/**
 * Which workspace panel is showing (Chat, Facts, Timeline, Compare, Study).
 *
 * Context rather than local state in `WorkspacePage` because the sidebar
 * writes to it too: opening a chat from the Chats tab has to bring the Chat
 * panel forward. Before this existed, that click loaded the conversation but
 * left whichever panel was open on screen, so the chat appeared not to open
 * at all.
 */
export function ModeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>('chat');
  const value = useMemo(() => ({ mode, setMode }), [mode]);
  return <ModeContext.Provider value={value}>{children}</ModeContext.Provider>;
}

export function useMode(): ModeContextValue {
  const context = useContext(ModeContext);
  if (!context) throw new Error('useMode must be used inside <ModeProvider>');
  return context;
}
