'use client';

import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Video } from 'lucide-react';
import {
  createDiskReviewBuffer,
  DiskDirectoryHandleLike,
  isDiskDirectoryPickerSupported,
  pickWritableDirectory,
  verifyDirectoryWritable,
} from '@/lib/video-review/diskReplay';
import { useKumiteVideoReviewAccess } from '@/lib/video-review/access';
import { formatReviewClock, getClipMarkers, motionFraction, ReviewMarker, shouldMarkMotion } from '@/lib/video-review/pilot';

const button = 'rounded-md border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/10 disabled:opacity-40';
type Props = {
  boutLabel?: string;
  akaName?: string;
  aoName?: string;
  timeLeft?: number;
  timerActive?: boolean;
  finished?: boolean;
};
type CameraAngle = { id: number; label: string };
type CameraProps = Pick<Props, 'timeLeft' | 'timerActive' | 'boutLabel'> & {
  enabled: boolean;
  markerVersion: number;
  visible: boolean;
  panelOpen: boolean;
  angle: CameraAngle;
  directoryHandle: DiskDirectoryHandleLike | null;
  pickerSupported: boolean;
  claimDevice: (angleId: number, deviceId: string) => boolean;
  releaseDevice: (angleId: number) => void;
};

export default function KumiteVideoReview({ boutLabel, akaName, aoName, finished, ...clock }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const selectedDevices = useRef(new Map<number, string>());
  const { canConfigure } = useKumiteVideoReviewAccess();
  const pickerSupported = isDiskDirectoryPickerSupported();
  const [directoryHandle, setDirectoryHandle] = useState<DiskDirectoryHandleLike | null>(null);
  const [folderError, setFolderError] = useState('');
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [markerVersion, setMarkerVersion] = useState(0);
  const [angleId, setAngleId] = useState(0);
  const [cameraSession, setCameraSession] = useState(0);
  const [angles, setAngles] = useState<CameraAngle[]>([
    { id: 0, label: 'Overview' }, { id: 1, label: 'AKA' }, { id: 2, label: 'AO' },
  ]);

  async function handleChooseFolder() {
    setFolderError('');
    try {
      const handle = await pickWritableDirectory();
      setDirectoryHandle(handle);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setFolderError(err instanceof Error ? err.message : 'Could not select a writable save folder.');
    }
  }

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
        <div className="my-3 rounded-lg border border-white/15 bg-white/5 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              <span className="text-gray-400">Save Folder: </span>
              {directoryHandle ? (
                <span className="font-semibold text-emerald-300">{directoryHandle.name} (Writable)</span>
              ) : (
                <span className="font-semibold text-amber-300">Not selected — choose a folder before starting camera</span>
              )}
            </div>
            {canConfigure && pickerSupported && (
              <button type="button" className={button} onClick={() => { void handleChooseFolder(); }}>
                {directoryHandle ? 'Change Save Folder' : 'Choose Save Folder'}
              </button>
            )}
          </div>
          {!pickerSupported && (
            <p className="text-xs text-amber-300">
              Local disk recording requires desktop Chrome or Edge over HTTPS or localhost. Camera recording is disabled in this browser.
            </p>
          )}
          {pickerSupported && !directoryHandle && !canConfigure && (
            <p className="text-xs text-amber-300">
              An Admin or Superadmin must select a save folder on this PC or external drive before camera recording can start.
            </p>
          )}
          {folderError && <p role="alert" className="text-xs text-amber-300">{folderError}</p>}
          <p className="text-xs text-gray-300">
            Footage streams directly to the selected local folder in short chunks (never uploaded or kept in RAM). Cameras keep recording when you close the panel; use Stop camera on each angle to release it.
          </p>
        </div>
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
            enabled={enabled && !finished} markerVersion={markerVersion}
            directoryHandle={directoryHandle} pickerSupported={pickerSupported}
            claimDevice={claimDevice} releaseDevice={releaseDevice} />
        ))}
        <p className="mt-3 text-xs text-gray-300">AI Vote marks visible motion for replay. The operator chooses the camera angle and reviews the footage.</p>
      </dialog>
    </div>
  );
}

const ReviewCamera = memo(function ReviewCamera({
  timeLeft = 0, timerActive = false, boutLabel, enabled, markerVersion, visible, panelOpen, angle,
  directoryHandle, pickerSupported, claimDevice, releaseDevice,
}: CameraProps) {
  const live = useRef<HTMLVideoElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const buffer = useRef<ReturnType<typeof createDiskReviewBuffer> | null>(null);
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
  const [clip, setClip] = useState<{ url: string; filename: string; markerVersion: number; markers: ReturnType<typeof getClipMarkers> } | null>(null);
  const [error, setError] = useState('');

  const dispose = useCallback(() => {
    generation.current++;
    void buffer.current?.close();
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
    if (!visible || !panelOpen) {
      player.current?.pause();
      live.current?.pause();
    } else if (!clip && live.current?.srcObject) {
      void live.current.play().catch(() => {});
    }
  }, [visible, panelOpen, clip]);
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
    if (!pickerSupported || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Local disk recording requires desktop Chrome or Edge over HTTPS or localhost with camera recording support.');
      return;
    }
    if (!directoryHandle) {
      setError('Select a writable Save Folder before starting camera recording.');
      return;
    }
    const writable = await verifyDirectoryWritable(directoryHandle, false);
    if (!writable) {
      setError('Save folder write permission is no longer valid. Choose Save Folder again before starting.');
      return;
    }
    const current = generation.current;
    setStarting(true);
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, ...(preferredDevice && { deviceId: { exact: preferredDevice } }) },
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
      const interrupted = (message = 'The camera stopped. Reconnect it and start the camera again. Match scoring is unaffected.') => {
        if (current !== generation.current) return;
        stopCamera();
        setError(message);
      };
      track.addEventListener('ended', () => interrupted(), { once: true });
      live.current.srcObject = media;
      await live.current.play();
      if (current !== generation.current) return;
      buffer.current = createDiskReviewBuffer({
        stream: media,
        directoryHandle,
        cameraLabel: angle.label,
        boutLabel,
        onError: interrupted,
      });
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
    if (!enabled || !camera || !panelOpen || clip) return;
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
    }, 150);
    return () => window.clearInterval(interval);
  }, [enabled, camera, markerVersion, panelOpen, clip]);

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
      clipUrl.current = URL.createObjectURL(result.file);
      setClip({
        url: clipUrl.current,
        filename: result.filename,
        markerVersion,
        markers: getClipMarkers(markers.current, result.startedAt, result.endedAt),
      });
    } catch {
      if (generation.current === current) setError('Could not capture a replay. Stop and restart the camera, then retry.');
    } finally {
      if (generation.current === current) setCapturing(false);
    }
  }

  function step(direction: number) {
    const video = player.current;
    if (!video || video.readyState < 2 || !video.seekable.length) return;
    video.pause();
    const limit = video.seekable.end(video.seekable.length - 1);
    if (!Number.isFinite(limit) || limit <= 0) return;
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
          : <button type="button" className={button} onClick={startCamera} disabled={starting || !directoryHandle || !pickerSupported}>{starting ? 'Connecting…' : 'Start camera'}</button>}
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
          <p className="text-xs text-emerald-300">Saved replay: {clip.filename}</p>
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
});
