'use client';

import React from 'react';

export interface KarateAvatarProps {
  gender?: string | null;
  side?: 'aka' | 'ao' | 'neutral';
  photoUrl?: string | null;
  name?: string | null;
  className?: string;
}

export default function KarateAvatar({
  gender,
  side = 'neutral',
  photoUrl,
  name,
  className = 'w-full h-full',
}: KarateAvatarProps) {
  if (photoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photoUrl}
        alt={name || 'Athlete'}
        className={`${className} object-cover`}
      />
    );
  }

  const isFemale = (gender || '').toLowerCase().startsWith('f');
  const beltMain =
    side === 'aka' ? '#dc2626' : side === 'ao' ? '#2563eb' : '#1e293b';
  const beltHighlight =
    side === 'aka' ? '#ef4444' : side === 'ao' ? '#3b82f6' : '#334155';
  const bgGradient =
    side === 'aka'
      ? 'from-red-950/80 via-[#190b0f] to-[#0d0d14]'
      : side === 'ao'
        ? 'from-blue-950/80 via-[#0b1220] to-[#0d0d14]'
        : 'from-slate-800/80 via-slate-900 to-[#0d0d14]';

  return (
    <div
      className={`${className} bg-gradient-to-b ${bgGradient} flex items-end justify-center overflow-hidden`}
      aria-label={`${isFemale ? 'Female' : 'Male'} karate athlete${side !== 'neutral' ? ` (${side.toUpperCase()})` : ''}`}
    >
      <svg viewBox="0 0 120 130" className="w-full h-full" fill="none">
        {/* Female ponytail behind head */}
        {isFemale && (
          <path
            d="M78 28 C92 26, 97 44, 90 60 C86 52, 82 44, 76 40 Z"
            fill="#1f2937"
          />
        )}

        {/* Head & Neck */}
        <rect x="52" y="50" width="16" height="14" rx="5" fill="#e5b899" />
        <circle cx="60" cy="36" r="17" fill="#f1c7a8" />

        {/* Hair */}
        {isFemale ? (
          <path
            d="M42 36 C42 20, 78 20, 78 36 C78 28, 70 25, 60 25 C50 25, 42 28, 42 36 Z"
            fill="#1f2937"
          />
        ) : (
          <path
            d="M43 33 C43 18, 77 18, 77 33 C73 24, 47 24, 43 33 Z"
            fill="#1f2937"
          />
        )}

        {/* White Karate Gi (Uniform) */}
        {isFemale ? (
          <path
            d="M28 128 L33 76 C35 66, 44 61, 52 60 L60 76 L68 60 C76 61, 85 66, 87 76 L92 128 Z"
            fill="#f8fafc"
            stroke="#cbd5e1"
            strokeWidth="1.5"
          />
        ) : (
          <path
            d="M22 128 L28 74 C30 63, 42 59, 52 59 L60 77 L68 59 C78 59, 90 63, 92 74 L98 128 Z"
            fill="#f8fafc"
            stroke="#cbd5e1"
            strokeWidth="1.5"
          />
        )}

        {/* Gi Lapel V-Neck */}
        <path
          d="M50 60 L60 88 L70 60"
          stroke="#94a3b8"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M56 76 L63 94" stroke="#cbd5e1" strokeWidth="1.5" />

        {/* Karate Belt (Red for AKA, Blue for AO, Dark for Neutral) */}
        <rect x="33" y="94" width="54" height="8" rx="3" fill={beltMain} />
        <rect x="33" y="94" width="54" height="3" rx="1.5" fill={beltHighlight} />
        {/* Belt Knot & Hanging Ends */}
        <path d="M55 101 L47 122 L53 124 L60 103 Z" fill={beltMain} />
        <path d="M65 101 L73 122 L67 124 L60 103 Z" fill={beltHighlight} />
        <rect x="55" y="93" width="10" height="10" rx="3" fill={beltHighlight} stroke={beltMain} strokeWidth="1.5" />
      </svg>
    </div>
  );
}
