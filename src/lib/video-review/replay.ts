// Overlap two short recordings. A completed recording is playable on its own;
// individual MediaRecorder timeslices are not guaranteed to be.
const ROTATION_MS = 8_000;
const MAX_CLIP_MS = ROTATION_MS * 2 + 1_000;
const MAX_RECORDING_BYTES = 8 * 1024 * 1024;
const BLOB_FINALIZE_TIMEOUT_MS = 3_000;
const FORMATS = ['video/webm;codecs=vp8', 'video/mp4', 'video/webm'];

type Recording = { recorder: MediaRecorder; startedAt: number; blob: Promise<Blob> };

export function createReviewBuffer(stream: MediaStream, onError: () => void) {
  let active: Recording[] = [];
  let closed = false;
  const mimeType = FORMATS.find((format) => MediaRecorder.isTypeSupported(format));

  function start() {
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_800_000 });
    const chunks: Blob[] = [];
    const blob = new Promise<Blob>((resolve) => {
      let bytes = 0;
      let settled = false;
      const finish = (out: Blob) => {
        if (settled) return;
        settled = true;
        chunks.length = 0;
        resolve(out);
      };
      recorder.ondataavailable = ({ data }) => {
        if (settled) return;
        bytes += data.size;
        if (bytes > MAX_RECORDING_BYTES) {
          finish(new Blob());
          if (!closed) onError();
        } else if (data.size) {
          chunks.push(data);
        }
      };
      recorder.onstop = () => finish(new Blob(chunks, { type: recorder.mimeType || mimeType || 'video/webm' }));
      recorder.onerror = () => {
        finish(new Blob());
        if (!closed) onError();
      };
    });
    recorder.start(1000);
    active.push({ recorder, startedAt: performance.now(), blob });
  }

  function stop(recording: Recording) {
    if (recording.recorder.state !== 'inactive') recording.recorder.stop();
  }

  start();
  const rotation = window.setInterval(() => {
    try {
      if (active.length === 2) stop(active.shift()!);
      start();
    } catch {
      onError();
    }
  }, ROTATION_MS);

  return {
    async capture() {
      // Rotate first so the live camera and next replay continue while this clip finalizes.
      const previous = active[0];
      if (closed || !previous || performance.now() - previous.startedAt < 600) return null;
      const endedAt = performance.now();
      if (endedAt - previous.startedAt > MAX_CLIP_MS) {
        stop(active.shift()!);
        if (!active.length) start();
        return null;
      }
      start();
      active.shift();
      stop(previous);
      const blob = await Promise.race([
        previous.blob,
        new Promise<Blob>((resolve) => setTimeout(() => resolve(new Blob()), BLOB_FINALIZE_TIMEOUT_MS)),
      ]);
      return blob.size ? { blob, startedAt: previous.startedAt, endedAt } : null;
    },
    close() {
      closed = true;
      window.clearInterval(rotation);
      active.forEach(stop);
      active = [];
    },
  };
}
