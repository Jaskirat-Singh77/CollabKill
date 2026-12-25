/**
 * Natural speech helper: calls the server-proxied TTS endpoint (using secure
 * HttpOnly session cookies so API keys never touch the browser), falling back
 * to the browser Web Speech Synthesis API when no cloud TTS provider is set.
 */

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

  try {
    const res = await fetch('/api/assistant/tts', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CollabKill',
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
