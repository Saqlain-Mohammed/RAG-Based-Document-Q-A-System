import { useCallback, useEffect, useRef, useState } from 'react';
import { STORAGE_KEYS } from '@/constants';
import { useLocalStorage } from './useLocalStorage';

/**
 * Browser speech synthesis for Study mode (F17).
 *
 * Runs entirely in the browser, so no audio ever reaches a server and the
 * feature remains available under Privacy Mode.
 */
export function useSpeech() {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [enabled, setEnabled] = useLocalStorage<boolean>(STORAGE_KEYS.speech, false);
  const [speaking, setSpeaking] = useState(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const stop = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [supported]);

  // Speech continues after unmount unless explicitly cancelled, so leaving the
  // Study view must silence it.
  useEffect(() => stop, [stop]);

  const speak = useCallback(
    (text: string) => {
      if (!supported || !enabled || !text) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const localVoice = window.speechSynthesis.getVoices().find(voice => voice.localService);
      if (!localVoice) {
        setSpeaking(false);
        return;
      }
      utterance.voice = localVoice;
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      utteranceRef.current = utterance;
      setSpeaking(true);
      window.speechSynthesis.speak(utterance);
    },
    [supported, enabled],
  );

  const toggle = useCallback(() => {
    setEnabled((current) => {
      if (current) stop();
      return !current;
    });
  }, [setEnabled, stop]);

  return { supported, enabled, speaking, speak, stop, toggle };
}
