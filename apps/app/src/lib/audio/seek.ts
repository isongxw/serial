type AudioSeekListener = (seconds: number) => void;

const listeners = new Set<AudioSeekListener>();

/** Subscribe to seek requests coming from transcript timestamps. */
export function subscribeAudioSeek(listener: AudioSeekListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function requestAudioSeek(seconds: number): void {
  for (const listener of listeners) {
    listener(seconds);
  }
}
