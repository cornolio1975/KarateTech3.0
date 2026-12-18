'use client';

import React, { useState, useEffect } from 'react';
import { Film, Play, Edit3, Trash2, Plus, MonitorPlay } from 'lucide-react';
import type { KumiteScoreAvatar } from '@/lib/kumiteScoreAvatar';
import PageHeader from '@/components/PageHeader';
import { PageTabBar } from '@/components/ActionMenu';
import { KUMITE_SCORE_ANIMATIONS, ScoreAnimationCard } from '@/components/RefereeScoreAnimation';

const DEFAULT_MAPPINGS = KUMITE_SCORE_ANIMATIONS.flatMap(animation =>
  (['AKA', 'AO'] as const).map(side => ({
    animation,
    side,
    animationKey: `${animation.key}_${side.toLowerCase()}`,
  })),
);

export default function AnimationsPage() {
  const [mounted, setMounted] = useState(false);
  const [avatar, setAvatar] = useState<KumiteScoreAvatar>('male');
  const [activeTab, setActiveTab] = useState('library');
  const [preview, setPreview] = useState<{ mapping: typeof DEFAULT_MAPPINGS[number]; avatar: KumiteScoreAvatar; startedAt: number } | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!preview) return;
    const timeout = window.setTimeout(() => setPreview(null), preview.mapping.animation.durationMs);
    return () => window.clearTimeout(timeout);
  }, [preview]);

  if (!mounted) return null;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <PageHeader
        title="Animation Management"
        breadcrumbs={[
          { label: 'System', href: '/admin' },
          { label: 'Animations' }
        ]}
        icon={<Film className="h-6 w-6" />}
      />

      <PageTabBar
        tabs={[
          { id: 'library', label: 'Asset Library', icon: <Film className="h-4 w-4" /> },
          { id: 'triggers', label: 'Event Triggers', icon: <MonitorPlay className="h-4 w-4" /> },
        ]}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      <div className="p-6 max-w-5xl mx-auto">
        <div className="flex justify-between items-center mb-6">
          <div>
            <h2 className="text-xl font-bold">Animation Triggers</h2>
            <p className="text-muted-foreground text-sm">Preview the popup shown on the Referee Screen when a Kumite score is awarded.</p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            Preview avatars
            <select
              value={avatar}
              onChange={event => setAvatar(event.target.value === 'female' ? 'female' : 'male')}
              className="rounded-lg border border-border bg-card px-3 py-2 text-foreground"
            >
              <option value="male">Male</option>
              <option value="female">Female</option>
            </select>
          </label>
          <button className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg font-bold hover:bg-primary/90 transition-colors">
            <Plus className="h-4 w-4" />
            Add Mapping
          </button>
        </div>

        <div className="bg-card border border-border rounded-xl overflow-x-auto shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-secondary/50 border-b border-border">
              <tr>
                <th className="p-4 font-semibold text-muted-foreground">Event Type</th>
                <th className="p-4 font-semibold text-muted-foreground">Side</th>
                <th className="p-4 font-semibold text-muted-foreground">Animation Key</th>
                <th className="p-4 font-semibold text-muted-foreground">Asset</th>
                <th className="p-4 font-semibold text-muted-foreground">Duration</th>
                <th className="p-4 font-semibold text-muted-foreground text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {DEFAULT_MAPPINGS.map((mapping) => (
                <tr key={mapping.animationKey} className="hover:bg-secondary/30 transition-colors">
                  <td className="p-4 font-bold">{mapping.animation.label.toUpperCase()}</td>
                  <td className="p-4">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-black ${mapping.side === 'AKA' ? 'bg-red-500/20 text-red-500' : 'bg-blue-500/20 text-blue-500'}`}>
                      {mapping.side}
                    </span>
                  </td>
                  <td className="p-4 font-mono text-xs">{mapping.animationKey}</td>
                  <td className="p-4 font-mono text-xs text-muted-foreground truncate max-w-[200px]">
                    Two-fighter video
                  </td>
                  <td className="p-4 text-muted-foreground">{mapping.animation.durationMs}ms</td>
                  <td className="p-4">
                    <div className="flex justify-end gap-2">
                      <button onClick={() => setPreview({ mapping, avatar, startedAt: performance.now() })} className="p-2 hover:bg-secondary rounded text-muted-foreground hover:text-foreground transition-colors" title="Preview animation" aria-label={`Preview ${mapping.side} ${mapping.animation.label}`}>
                        <Play className="h-4 w-4" />
                      </button>
                      <button className="p-2 hover:bg-secondary rounded text-muted-foreground hover:text-foreground transition-colors" title="Edit">
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button className="p-2 hover:bg-red-500/10 rounded text-muted-foreground hover:text-red-500 transition-colors" title="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {preview && (
        <div className="pointer-events-none fixed inset-0 z-[100]">
          <ScoreAnimationCard key={preview.startedAt} side={preview.mapping.side} animation={preview.mapping.animation} avatar={preview.avatar} />
        </div>
      )}
    </div>
  );
}
