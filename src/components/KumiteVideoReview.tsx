'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Video } from 'lucide-react';
import { createReviewBuffer } from '@/lib/video-review/replay';
import { formatReviewClock, getClipMarkers, motionFraction, ReviewMarker, shouldMarkMotion } from '@/lib/video-review/pilot';

const button = 'rounded-md border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/10 disabled:opacity-40';
type Props = { boutLabel?: string; timeLeft?: number; timerActive?: boolean; finished?: boolean };

export default function KumiteVideoReview({ boutLabel, timeLeft = 0, timerActive = false, finished = false }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const live = useRef<HTMLVideoElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const buffer = useRef<ReturnType<typeof createReviewBuffer> | null>(null);
  const clipUrl = useRef('');
  const generation = useRef(0);
  const motionEnabled = useRef(false);
  const clock = useRef({ timeLeft, timerActive });
  const markers = useRef<ReviewMarker[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [camera, setCamera] = useState<MediaTrackSettings | null>(null);
  const [starting, setStarting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [clip, setClip] = useState<{ url: string; markers: ReturnType<typeof getClipMarkers> } | null>(null);
  const [error, setError] = useState('');

  const dispose = useCallback(() => {
    generation.current++;
    buffer.current?.close();
    buffer.current = null;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (live.current) live.current.srcObject = null;
    if (clipUrl.current) URL.revokeObjectURL(clipUrl.current);
    clipUrl.current = '';
    markers.current = [];
  }, []);

  useEffect(() => dispose, [dispose]);
  useEffect(() => { clock.current = { timeLeft, timerActive }; }, [timeLeft, timerActive]);

  function stopCamera() {
    dispose();
    setCamera(null);
    setStarting(false);
    setCapturing(false);
    setClip(null);
  }

  async function startCamera() {
    stopCamera();
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Camera replay needs HTTPS or localhost and a browser with camera recording support.');
      return;
    }
    const current = generation.current;
    setStarting(true);
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 }, ...(deviceId && { deviceId: { exact: deviceId } }) },
      });
      if (current !== generation.current) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      stream.current = media;
      const track = media.getVideoTracks()[0];
      if (!track || !live.current) throw new Error('No camera video track');
      const interrupted = () => {
        if (current !== generation.current) return;
        stopCamera();
        setError('The camera stopped. Reconnect it and start the camera again. Match scoring is unaffected.');
      };
      track.addEventListener('ended', interrupted, { once: true });
      live.current.srcObject = media;
      await live.current.play();
      if (current !== generation.current) return;
      buffer.current = createReviewBuffer(media, interrupted);
      setCamera(track.getSettings());
      setDeviceId(track.getSettings().deviceId ?? deviceId);
      void navigator.mediaDevices.enumerateDevices().then(list => {
        if (current === generation.current) setDevices(list.filter(device => device.kind === 'videoinput'));
      }).catch(() => {});
    } catch (err) {
      if (current !== generation.current) return;
      stopCamera();
      setError(err instanceof DOMException && err.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow camera access in your browser and retry.'
        : 'Could not start the selected camera. Check the connection, close other camera apps, or select the default camera.');
    } finally {
      if (current === generation.current) setStarting(false);
    }
  }

  useEffect(() => {
    if (!enabled || !camera || finished) return;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 72;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    let previous: Uint8ClampedArray | undefined;
    let baseline = 0;
    let lastMarkAt = -Infinity;
    let samples = 0;
    const interval = window.setInterval(() => {
      if (!motionEnabled.current || !clock.current.timerActive || !live.current?.videoWidth) {
        previous = undefined;
        samples = 0;
        baseline = 0;
        return;
      }
      context.drawImage(live.current, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const now = performance.now();
      if (previous) {
        const fraction = motionFraction(previous, pixels);
        if (samples > 5 && shouldMarkMotion(fraction, baseline, now - lastMarkAt)) {
          lastMarkAt = now;
          markers.current = [...markers.current.filter(marker => now - marker.at < 20_000), {
            at: now, clock: clock.current.timeLeft,
          }].slice(-24);
        }
        baseline = samples ? baseline * 0.94 + fraction * 0.06 : fraction;
        samples++;
      }
      previous = pixels;
    }, 85);
    return () => window.clearInterval(interval);
  }, [enabled, camera, finished]);

  async function capture() {
    if (!buffer.current || capturing) return;
    const current = generation.current;
    setCapturing(true);
    setError('');
    try {
      const result = await buffer.current.capture();
      if (generation.current !== current) return;
      if (!result) {
        setError('Replay is warming up. Wait a moment, then try again.');
        return;
      }
      if (clipUrl.current) URL.revokeObjectURL(clipUrl.current);
      clipUrl.current = URL.createObjectURL(result.blob);
      setClip({ url: clipUrl.current, markers: getClipMarkers(markers.current, result.startedAt, result.endedAt) });
    } catch {
      if (generation.current === current) setError('Could not capture a replay. Stop and restart the camera, then retry.');
    } finally {
      if (generation.current === current) setCapturing(false);
    }
  }

  function step(direction: number) {
    const video = player.current;
    if (!video || !video.seekable.length) return;
    video.pause();
    const limit = video.seekable.end(video.seekable.length - 1);
    video.currentTime = Math.max(0, Math.min(limit, video.currentTime + direction / (camera?.frameRate || 30)));
  }

  const isOn = enabled && !finished;

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={button} onClick={() => dialog.current?.showModal()}>
          <Video aria-hidden className="mr-1 inline size-3" /> {boutLabel ? 'Video Review' : 'Camera Setup'}
        </button>
        {camera && <span role="status" className="text-[10px] font-bold text-emerald-300">Camera on</span>}
        {boutLabel && <button type="button" className={button} aria-pressed={isOn} aria-label="AI Vote"
          disabled={finished} title="Advisory only. Pilot motion markers are never judge votes."
          onClick={() => {
            motionEnabled.current = !isOn;
            if (isOn) {
              markers.current = [];
              setClip(current => current ? { ...current, markers: [] } : null);
            }
            setEnabled(!isOn);
          }}>AI Vote: {isOn ? 'On' : 'Off'}</button>}
      </div>
      <dialog ref={dialog} aria-labelledby={titleId} onClose={() => player.current?.pause()} onKeyDown={event => event.stopPropagation()}
        className="m-auto w-[min(54rem,calc(100%-1.5rem))] rounded-xl border border-white/15 bg-[#10121b] p-4 text-white backdrop:bg-black/75">
        <div className="flex flex-wrap justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-lg font-bold">{boutLabel ? 'Kumite Video Review' : 'Video Review Camera Setup'}</h2>
            {boutLabel && <p className="text-sm text-gray-300">{boutLabel} · AI Vote {isOn ? 'On' : 'Off'} · Advisory only</p>}
          </div>
          <button type="button" className={button} onClick={() => { player.current?.pause(); dialog.current?.close(); }}>Close</button>
        </div>
        <p className="my-3 text-sm text-gray-300">
          Video stays on this PC in a short memory buffer. No audio is captured. Closing this panel keeps the camera on; use Stop camera to release it.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs">Camera{' '}
            <select value={deviceId} onChange={event => setDeviceId(event.target.value)} disabled={starting || !!camera}
              className="rounded border border-white/20 bg-gray-900 p-1.5">
              <option value="">System default</option>
              {devices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Camera ${index + 1}`}</option>)}
            </select>
          </label>
          {camera
            ? <button type="button" className={button} onClick={stopCamera}>Stop camera</button>
            : <button type="button" className={button} onClick={startCamera} disabled={starting}>{starting ? 'Connecting…' : 'Start camera'}</button>}
          <button type="button" className={button} disabled={!camera || capturing} onClick={capture}>
            {capturing ? 'Preparing replay…' : 'Replay recent action'}
          </button>
          {camera && <span className="text-xs text-emerald-300">{camera.width ?? '?'} × {camera.height ?? '?'} · {Math.round(camera.frameRate ?? 0) || '?'} fps</span>}
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-amber-300">{error}</p>}
        <video ref={live} muted autoPlay playsInline aria-label="Local camera preview"
          className={camera && !clip ? 'mt-3 max-h-[42vh] w-full rounded bg-black object-contain' : 'hidden'} />
        {clip && (
          <div className="mt-3 space-y-2">
            <video key={clip.url} ref={player} src={clip.url} controls playsInline muted aria-label="Bout replay"
              className="max-h-[42vh] w-full rounded bg-black" />
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" className={button} onClick={() => step(-1)}>Previous frame</button>
              <button type="button" className={button} onClick={() => step(1)}>Next frame</button>
              <button type="button" className={button} onClick={() => { if (player.current) player.current.playbackRate = 0.5; }}>½ speed</button>
              <button type="button" className={button} onClick={() => { if (player.current) player.current.playbackRate = 1; }}>Normal speed</button>
              <button type="button" className={button} onClick={() => {
                URL.revokeObjectURL(clip.url);
                clipUrl.current = '';
                setClip(null);
              }}>Back to live camera</button>
            </div>
            {isOn && clip.markers.length > 0 && <ul aria-label="Experimental motion markers" className="flex flex-wrap gap-1.5">
              {clip.markers.map(({ seek, clock }, i) => <li key={i}><button type="button" className={button}
                onClick={() => { if (player.current) player.current.currentTime = Math.max(0, seek - 0.35); }}>
                Motion · {formatReviewClock(clock)} on clock
              </button></li>)}
            </ul>}
          </div>
        )}
        <p className="mt-3 text-xs text-gray-300">Pilot: AI Vote flags motion for replay only. It does not identify athlete, technique, or WKF points.</p>
      </dialog>
    </>
  );
}
