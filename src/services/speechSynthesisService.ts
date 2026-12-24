/**
 * Natural speech helper: uses the server-proxied ElevenLabs endpoint when
 * configured, and falls back smoothly to the browser Web Speech Synthesis API
 * so voice playback always works with zero external API keys.
 */
import { getAuthToken } from './api';

let activeAudio: HTMLAudioElement | null = null;

export function stopSpeaking() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function speakText(
  text: string,
  options: { voiceId?: string; rate?: number; onEnd?: () => void } = {}
): Promise<void> {
  stopSpeaking();

  // Try optional server-side ElevenLabs TTS proxy first
  try {
    const token = getAuthToken();
    const res = await fetch('/api/assistant/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ text, voiceId: options.voiceId }),
    });

    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      activeAudio = audio;
      await new Promise<void>((resolve) => {
        audio.onended = () => {
          URL.revokeObjectURL(url);
          activeAudio = null;
          options.onEnd?.();
          resolve();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          activeAudio = null;
          options.onEnd?.();
          resolve();
        };
        audio.play().catch(() => {
          URL.revokeObjectURL(url);
          activeAudio = null;
          options.onEnd?.();
          resolve();
        });
      });
      return;
    }
  } catch {
    // Fall through to browser speech synthesis
  }

  // Browser Web Speech Synthesis fallback (works completely offline/locally)
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    await new Promise<void>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = options.rate ?? 1;
      utterance.onend = () => {
        options.onEnd?.();
        resolve();
      };
      utterance.onerror = () => {
        options.onEnd?.();
        resolve();
      };
      window.speechSynthesis.speak(utterance);
    });
  } else {
    options.onEnd?.();
  }
}
