import { toast } from 'sonner';
import { useSettingsStore } from '@pulse/core-logic';

interface NotificationOptions {
  title: string;
  message: string;
  type: 'success' | 'error' | 'warning' | 'info';
  category?: 'lowStock' | 'highValueSale' | 'failedSync' | 'general';
}

export const sendNotification = (options: NotificationOptions) => {
  const { title, message, type, category = 'general' } = options;

  const settings = useSettingsStore.getState().notifications;
  // A switched off alert stays silent everywhere, not only on the desktop
  if (category !== 'general' && !settings[category]) return;

  // 1. In-App Toast
  switch (type) {
    case 'success':
      toast.success(title, { description: message });
      break;
    case 'error':
      toast.error(title, { description: message });
      break;
    case 'warning':
      toast.warning(title, { description: message });
      break;
    case 'info':
      toast.info(title, { description: message });
      break;
  }

  // 2. Sound
  if (settings.soundEnabled && (type === 'error' || type === 'warning')) beep();

  // 3. Desktop Notification
  if (window.electronAPI?.showNotification) {
    window.electronAPI.showNotification({ title, body: message });
  }
};

/** Two short tones, made on the spot so that no sound file has to ship */
function beep() {
  try {
    const audio = new AudioContext();
    [0, 0.18].forEach((at) => {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.frequency.value = 660;
      volume.gain.setValueAtTime(0.08, audio.currentTime + at);
      volume.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + at + 0.14);
      tone.connect(volume).connect(audio.destination);
      tone.start(audio.currentTime + at);
      tone.stop(audio.currentTime + at + 0.15);
    });
    setTimeout(() => void audio.close(), 600);
  } catch (error) {
    console.error('Could not play the alert sound:', error);
  }
}
