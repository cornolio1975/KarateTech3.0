'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Video } from 'lucide-react';
import { createReviewBuffer } from '@/lib/video-review/replay';
import { formatReviewClock, getClipMarkers, motionFraction, ReviewMarker, shouldMarkMotion } from '@/lib/video-review/pilot';
import { buildVideoStorageFilename, SaveVideoResult } from '@/lib/video-review/storage';
import { useAiVideoStorage } from '@/lib/video-review/useAiVideoStorage';

export const AI_VOTE_AGREEMENT_EVENT = 'kt-ai-vote-judge-agreement';
export const AI_VOTE_AGREEMENT_CHANNEL = 'kt-ai-vote-evidence';

export function dispatchTwoJudgeAiVoteAgreement(detail?: {
  boutLabel?: string;
  side?: 'AKA' | 'AO';
  points?: number;
}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(AI_VOTE_AGREEMENT_EVENT, { detail }));
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(AI_VOTE_AGREEMENT_CHANNEL);
      ch.postMessage({ type: 'two-judge-agreement', detail });
      ch.close();
    } catch {
      // BroadcastChannel optional.
    }
  }
}

const button = 'rounded-md border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/10 disabled:opacity-40';
type Props = {
  boutLabel?: string;
  akaName?: string;
  aoName?: string;
  timeLeft?: number;
  timerActive?: boolean;
  finished?: boolean;
  evidenceTrigger?: number;
};
type CameraAngle = { id: number; label: string };
type SaveClipFn = (opts: {
  blob: Blob;
  cameraLabel: string;
  kind: 'evidence' | 'replay';
  boutLabel?: string;
  timestamp?: Date;
}) => Promise<SaveVideoResult>;
type CameraProps = Pick<Props, 'timeLeft' | 'timerActive' | 'boutLabel'> & {
  enabled: boolean;
  markerVersion: number;
  visible: boolean;
  panelOpen: boolean;
  angle: CameraAngle;
  autoEvidenceSeq: number;
  saveClip: SaveClipFn;
  claimDevice: (angleId: number, deviceId: string) => boolean;
  releaseDevice: (angleId: number) => void;
};

export default function KumiteVideoReview({ boutLabel, akaName, aoName, finished, evidenceTrigger = 0, ...clock }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const selectedDevices = useRef(new Map<number, string>());
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [markerVersion, setMarkerVersion] = useState(0);
  const [angleId, setAngleId] = useState(0);
  const [cameraSession, setCameraSession] = useState(0);
  const [autoEvidenceSeq, setAutoEvidenceSeq] = useState(0);
  const [angles, setAngles] = useState<CameraAngle[]>([
    { id: 0, label: 'Overview' }, { id: 1, label: 'AKA' }, { id: 2, label: 'AO' },
  ]);
  const storage = useAiVideoStorage();

  useEffect(() => {
    if (evidenceTrigger > 0 && enabled && !finished) {
      setAutoEvidenceSeq(seq => seq + 1);
    }
  }, [evidenceTrigger, enabled, finished]);

  useEffect(() => {
    if (!enabled || finished) return;
    const trigger = () => setAutoEvidenceSeq(seq => seq + 1);
    window.addEventListener(AI_VOTE_AGREEMENT_EVENT, trigger);
    let ch: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        ch = new BroadcastChannel(AI_VOTE_AGREEMENT_CHANNEL);
        ch.onmessage = (event) => {
          if (event.data?.type === 'two-judge-agreement') trigger();
        };
      } catch {
        ch = null;
      }
    }
    return () => {
      window.removeEventListener(AI_VOTE_AGREEMENT_EVENT, trigger);
      ch?.close();
    };
  }, [enabled, finished]);

  const claimDevice = useCallback((id: number, deviceId: string) => {
    for (const [otherId, otherDevice] of selectedDevices.current) {
      if (id !== otherId && deviceId === otherDevice) return false;
    }
    selectedDevices.current.set(id, deviceId);
    return true;
  }, []);
  const releaseDevice = useCallback((id: number) => { selectedDevices.current.delete(id); }, []);
  const selectedAngle = angles.find(angle => angle.id === angleId);
  const athlete = angleId === 1 ? akaName : angleId === 2 ? aoName : undefined;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" className={button} onClick={() => { dialog.current?.showModal(); setOpen(true); }}>
        <Video aria-hidden className="mr-1 inline size-3" /> {boutLabel ? 'Video Review' : 'Camera Setup'}
      </button>
      {boutLabel && (
        <button type="button" className={button} aria-pressed={enabled && !finished} aria-label="AI Vote"
          disabled={finished} onClick={() => {
            if (enabled) setMarkerVersion(version => version + 1);
            setEnabled(!enabled);
          }}>
          AI Vote {enabled && !finished ? 'On' : 'Off'}
        </button>
      )}
      <dialog ref={dialog} aria-labelledby={titleId} onClose={() => setOpen(false)}
        onKeyDown={event => event.stopPropagation()}
        className="m-auto w-[min(54rem,calc(100%-1.5rem))] rounded-xl border border-white/15 bg-[#10121b] p-4 text-white backdrop:bg-black/75">
        <div className="flex flex-wrap justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-lg font-bold">{boutLabel ? 'Kumite Video Review' : 'Video Review Camera Setup'}</h2>
            {boutLabel && <p className="text-sm text-gray-300">{boutLabel} · Advisory review</p>}
          </div>
          <button type="button" className={button} onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <div className="my-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs">
          <div>
            <span className="text-gray-400">Local AI Video Storage: </span>
            {storage.permission === 'granted' && storage.folderName ? (
              <span className="font-semibold text-emerald-300">{storage.folderName} (Ready)</span>
            ) : storage.folderName && storage.permission === 'prompt' ? (
              <span className="font-semibold text-amber-300">{storage.folderName} (Reconnect needed)</span>
            ) : (
              <span className="text-gray-300">Memory only (choose folder in Settings → AI Video Storage, or use Download)</span>
            )}
          </div>
          {storage.folderName && storage.permission === 'prompt' && (
            <button type="button" className={button} onClick={() => { void storage.reconnectFolder(); }}>
              Reconnect folder
            </button>
          )}
        </div>
        <p className="mb-3 text-xs text-gray-300">
          Cameras keep recording when you close the panel. Use Stop camera on each angle to release it.
        </p>
        <div className="mb-3 flex flex-wrap items-center gap-2" aria-label="Camera angles">
          {angles.map(angle => (
            <button key={angle.id} type="button" aria-pressed={angle.id === angleId} onClick={() => setAngleId(angle.id)}
              className={`${button} ${angle.id === 1 ? 'text-red-300' : angle.id === 2 ? 'text-blue-300' : ''} aria-pressed:border-white/70`}>
              {angle.label}
            </button>
          ))}
          {angles.length < 8 && <button type="button" className={button} onClick={() => {
            const angle = { id: angles.length, label: `Angle ${angles.length + 1}` };
            setAngles([...angles, angle]);
            setAngleId(angle.id);
          }}>Add camera angle</button>}
        </div>
        <button type="button" className={`${button} mb-3`} onClick={() => setCameraSession(session => session + 1)}>
          Stop all cameras
        </button>
        {athlete && <p className="mb-2 text-sm text-gray-300">{selectedAngle?.label} · {athlete}</p>}
        {angles.map(angle => (
          <ReviewCamera key={`${cameraSession}:${angle.id}`} {...clock} boutLabel={boutLabel} angle={angle} visible={angle.id === angleId} panelOpen={open}
            enabled={enabled && !finished} markerVersion={markerVersion} autoEvidenceSeq={autoEvidenceSeq} saveClip={storage.saveClip}
            claimDevice={claimDevice} releaseDevice={releaseDevice} />
        ))}
        <p className="mt-3 text-xs text-gray-300">AI Vote marks visible motion for replay. The operator chooses the camera angle and reviews the footage.</p>
      </dialog>
    </div>
  );
}

function ReviewCamera({
  timeLeft = 0, timerActive = false, boutLabel, enabled, markerVersion, visible, panelOpen, angle,
  autoEvidenceSeq, saveClip, claimDevice, releaseDevice,
}: CameraProps) {
  const live = useRef<HTMLVideoElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const buffer = useRef<ReturnType<typeof createReviewBuffer> | null>(null);
  const clipUrl = useRef('');
  const generation = useRef(0);
  const clock = useRef({ timeLeft, timerActive });
  const markers = useRef<ReviewMarker[]>([]);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const preferenceKey = `kt_kumite_camera_angle_${angle.id}`;
  let preferredDevice = deviceId ?? '';
  if (deviceId === null && visible && panelOpen) {
    try {
      preferredDevice = localStorage.getItem(preferenceKey) ?? '';
    } catch {
      // Camera selection still works for this session if storage is unavailable.
    }
  }
  const [camera, setCamera] = useState<MediaTrackSettings | null>(null);
  const [starting, setStarting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [clip, setClip] = useState<{ url: string; downloadName: string; markerVersion: number; markers: ReturnType<typeof getClipMarkers> } | null>(null);
  const [saveStatus, setSaveStatus] = useState<{ state: 'idle' | 'saving' | 'saved' | 'fallback'; text: string }>({ state: 'idle', text: '' });
  const [error, setError] = useState('');
  const lastEvidenceSeq = useRef(0);

  const dispose = useCallback(() => {
    generation.current++;
    buffer.current?.close();
    buffer.current = null;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    releaseDevice(angle.id);
    if (live.current) live.current.srcObject = null;
    if (clipUrl.current) URL.revokeObjectURL(clipUrl.current);
    clipUrl.current = '';
    markers.current = [];
  }, [angle.id, releaseDevice]);

  useEffect(() => dispose, [dispose]);
  useEffect(() => { clock.current = { timeLeft, timerActive }; }, [timeLeft, timerActive]);

  useEffect(() => {
    if (!visible || !panelOpen) player.current?.pause();
  }, [visible, panelOpen]);
  useEffect(() => {
    markers.current = [];
  }, [markerVersion]);
  useEffect(() => {
    if (!visible || !panelOpen || !navigator.mediaDevices?.enumerateDevices) return;
    let active = true;
    const media = navigator.mediaDevices;
    function refresh() {
      void media.enumerateDevices().then(list => {
        if (active) setDevices(list.filter(device => device.kind === 'videoinput' && device.deviceId));
      }).catch(() => {});
    }
    refresh();
    media.addEventListener('devicechange', refresh);
    return () => {
      active = false;
      media.removeEventListener('devicechange', refresh);
    };
  }, [visible, panelOpen]);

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
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 }, ...(preferredDevice && { deviceId: { exact: preferredDevice } }) },
      });
      if (current !== generation.current) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      stream.current = media;
      const track = media.getVideoTracks()[0];
      if (!track || !live.current) throw new Error('No camera video track');
      const settings = track.getSettings();
      const activeDeviceId = settings.deviceId || preferredDevice;
      if (activeDeviceId && !claimDevice(angle.id, activeDeviceId)) {
        stopCamera();
        setError('This camera is already recording on another angle. Select a different camera.');
        return;
      }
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
      setCamera(settings);
      setDeviceId(activeDeviceId);
      try {
        localStorage.setItem(preferenceKey, activeDeviceId);
      } catch {
        // Capture does not depend on saving the camera preference.
      }
      void navigator.mediaDevices.enumerateDevices().then(list => {
        if (current === generation.current) setDevices(list.filter(device => device.kind === 'videoinput' && device.deviceId));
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
    if (!enabled || !camera) return;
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
      if (!clock.current.timerActive || !live.current?.videoWidth) {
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
  }, [enabled, camera, markerVersion]);

  const captureAndStore = useCallback(async (kind: 'replay' | 'evidence') => {
    if (!buffer.current) return;
    const current = generation.current;
    if (kind === 'replay') {
      if (capturing) return;
      setCapturing(true);
      setError('');
    }
    try {
      const result = await buffer.current.capture();
      if (generation.current !== current) return;
      if (!result) {
        if (kind === 'replay') setError('Replay is warming up. Wait a moment, then try again.');
        return;
      }
      const downloadName = buildVideoStorageFilename({
        cameraLabel: angle.label,
        mimeType: result.blob.type,
        kind,
        boutLabel,
      });
      if (clipUrl.current) URL.revokeObjectURL(clipUrl.current);
      clipUrl.current = URL.createObjectURL(result.blob);
      setClip({
        url: clipUrl.current,
        downloadName,
        markerVersion,
        markers: getClipMarkers(markers.current, result.startedAt, result.endedAt),
      });

      setSaveStatus({ state: 'saving', text: `Saving ${kind} (${angle.label})…` });
      void saveClip({
        blob: result.blob,
        cameraLabel: angle.label,
        kind,
        boutLabel,
      }).then((res) => {
        if (generation.current !== current) return;
        if (res.ok) {
          setSaveStatus({ state: 'saved', text: `Saved to ${res.folderName}: ${res.filename}` });
        } else {
          setSaveStatus({ state: 'fallback', text: res.message });
        }
      }).catch(() => {
        if (generation.current !== current) return;
        setSaveStatus({
          state: 'fallback',
          text: 'Could not write to local folder. Replay stays in memory — use Download.',
        });
      });
    } catch {
      if (generation.current === current && kind === 'replay') {
        setError('Could not capture a replay. Stop and restart the camera, then retry.');
      }
    } finally {
      if (generation.current === current && kind === 'replay') {
        setCapturing(false);
      }
    }
  }, [angle.label, boutLabel, capturing, markerVersion, saveClip]);

  useEffect(() => {
    if (autoEvidenceSeq > lastEvidenceSeq.current && enabled && camera && buffer.current) {
      lastEvidenceSeq.current = autoEvidenceSeq;
      void captureAndStore('evidence');
    } else {
      lastEvidenceSeq.current = autoEvidenceSeq;
    }
  }, [autoEvidenceSeq, enabled, camera, captureAndStore]);

  async function capture() {
    await captureAndStore('replay');
  }

  function step(direction: number) {
    const video = player.current;
    if (!video || !video.seekable.length) return;
    video.pause();
    const limit = video.seekable.end(video.seekable.length - 1);
    video.currentTime = Math.max(0, Math.min(limit, video.currentTime + direction / (camera?.frameRate || 30)));
  }

  return (
    <section hidden={!visible} aria-label={`${angle.label} camera`}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs">Camera{' '}
          <select value={preferredDevice} onChange={event => setDeviceId(event.target.value)} disabled={starting || !!camera}
            className="rounded border border-white/20 bg-gray-900 p-1.5">
            <option value="">System default</option>
            {preferredDevice && !devices.some(device => device.deviceId === preferredDevice) && (
              <option value={preferredDevice}>Previously selected camera</option>
            )}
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
            <a href={clip.url} download={clip.downloadName} className={button}>Download</a>
            <button type="button" className={button} onClick={() => {
              URL.revokeObjectURL(clip.url);
              clipUrl.current = '';
              setClip(null);
            }}>Back to live camera</button>
          </div>
          {saveStatus.state !== 'idle' && (
            <p role="status" className={`text-xs ${
              saveStatus.state === 'saved' ? 'text-emerald-300' : saveStatus.state === 'saving' ? 'text-sky-300' : 'text-amber-300'
            }`}>
              {saveStatus.text}
            </p>
          )}
          {enabled && clip.markerVersion === markerVersion && clip.markers.length > 0 && <ul aria-label="Experimental motion markers" className="flex flex-wrap gap-1.5">
            {clip.markers.map(({ seek, clock }, i) => <li key={i}><button type="button" className={button}
              onClick={() => { if (player.current) player.current.currentTime = Math.max(0, seek - 0.35); }}>
              Motion · {formatReviewClock(clock)} on clock
            </button></li>)}
          </ul>}
        </div>
      )}
    </section>
  );
}
