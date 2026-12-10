'use client';

import Link from 'next/link';
import { Video } from 'lucide-react';
import { useTournament } from '@/context/TournamentContext';
import PageHeader from '@/components/PageHeader';
import KumiteVideoReview from '@/components/KumiteVideoReview';
import { useKumiteVideoReviewAccess } from '@/lib/video-review/access';

export default function VideoReviewPage() {
  const { isAuthInitialized, tatamiId } = useTournament();
  const { enabled, canReview } = useKumiteVideoReviewAccess();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <PageHeader
        title="Video Review Console"
        breadcrumbs={[{ label: 'Kumite', href: '/dashboard/scoreboard' }, { label: 'Video Review' }]}
        contextBadges={tatamiId ? [{ label: 'Tatami', value: String(tatamiId), color: 'purple' }] : []}
        icon={<Video className="h-6 w-6" />}
      />
      <section className="mx-auto mt-6 max-w-3xl rounded-xl border border-border bg-card p-6">
        <h2 className="mb-2 text-lg font-bold">AI Vote</h2>
        {!isAuthInitialized ? <p>Checking operator access…</p> : canReview ? <>
          <p className="mb-4 text-sm text-muted-foreground">
            Test the camera here, then open a bout in Scoreboard Control for live review. AI Vote starts off for every bout and never changes the official score.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <KumiteVideoReview />
            <Link className="text-sm font-semibold text-primary underline" href="/dashboard/scoreboard">Open Kumite bouts</Link>
          </div>
        </> : <p>{enabled ? 'Sign in as an authorized operator to set up the camera.' : 'Kumite Video Review is disabled on this browser.'}</p>}
      </section>
    </div>
  );
}
