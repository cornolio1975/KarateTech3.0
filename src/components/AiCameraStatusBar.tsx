'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Camera, Video, VideoOff } from 'lucide-react';
import { useKumiteVideoReviewAccess } from '@/lib/video-review/access';

const ANGLE_TAGS = [
  { id: 0, short: 'OVW', title: 'Overview Camera' },
  { id: 1, short: 'AKA', title: 'AKA Camera' },
  { id: 2, short: 'AO', title: 'AO Camera' },
];

export default function AiCameraStatusBar() {
  const { enabled, canReview } = useKumiteVideoReviewAccess();
  const [cameraCount, setCameraCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    const scanCameras = async () => {
      try {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
          if (active) setCameraCount(0);
          return;
        }
        const list = await navigator.mediaDevices.enumerateDevices();
        const cams = list.filter(d => d.kind === 'videoinput');
        if (active) setCameraCount(prev => (prev === cams.length ? prev : cams.length));
      } catch {
        if (active) setCameraCount(0);
      }
    };

    void scanCameras();
    const iv = window.setInterval(() => void scanCameras(), 2500);
    navigator.mediaDevices?.addEventListener?.('devicechange', scanCameras);

    return () => {
      active = false;
      window.clearInterval(iv);
      navigator.mediaDevices?.removeEventListener?.('devicechange', scanCameras);
    };
  }, []);

  const href = canReview ? '/scoring/video-review' : '/settings';

  return (
    <Link
      href={href}
      className={`inline-flex items-center gap-2 rounded-lg border px-2 py-0.5 text-[10px] transition cursor-pointer ${
        enabled && cameraCount > 0
          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
          : enabled
            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
            : cameraCount > 0
              ? 'bg-sky-500/10 border-sky-500/30 text-sky-300 hover:bg-sky-500/20'
              : 'bg-white/5 border-white/10 text-white/60 hover:bg-white/10'
      }`}
      title={
        canReview
          ? 'Open Kumite Video Review & AI Camera Setup'
          : 'Enable Kumite Video Review & AI Vote in System Settings'
      }
    >
      {cameraCount > 0 ? (
        <Video className="w-3 h-3 shrink-0" />
      ) : (
        <VideoOff className="w-3 h-3 shrink-0 opacity-70" />
      )}
      <Camera className="w-3 h-3 shrink-0" />
      <span className="font-black uppercase tracking-wider">
        AI CAM {enabled ? 'ON' : 'OFF'}
      </span>
      <span className="inline-flex items-center gap-1 font-bold">
        {ANGLE_TAGS.map((tag, idx) => {
          const online = idx < cameraCount;
          return (
            <span
              key={tag.id}
              title={tag.title}
              className={`px-1 rounded text-[9px] font-black ${
                online
                  ? 'bg-emerald-500/25 text-emerald-200'
                  : enabled
                    ? 'bg-red-500/25 text-red-300'
                    : 'bg-black/30 text-white/40'
              }`}
            >
              {tag.short}
            </span>
          );
        })}
      </span>
      <span className="font-mono text-[10px] opacity-80">
        {cameraCount} {cameraCount === 1 ? 'Cam' : 'Cams'}
      </span>
    </Link>
  );
}
