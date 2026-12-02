import type { SupabaseClient } from '@supabase/supabase-js';
import { isKataCategory, matchParticipantCategories, type Participant, type TournamentDatabase } from './types';

function refreshCategories(snapshot: TournamentDatabase, athlete: Participant): boolean {
  if (!athlete.isKumite && !athlete.isKata) return false;

  const categories = snapshot.categories || [];
  const mappings = snapshot.participant_categories || [];
  const current = mappings.filter(mapping => mapping.participant_id === athlete.id);
  const categoryById = new Map(categories.map(category => [category.id, category]));
  const protectedIds = new Set(categories.filter(category => category.draw_status === 'Confirmed' || category.status === 'Closed').map(category => category.id));
  for (const bout of snapshot.bouts || []) {
    if (bout.participant_a_id === athlete.id || bout.participant_b_id === athlete.id) protectedIds.add(bout.category_id);
  }
  const retained = current.filter(mapping => mapping.manual_override || protectedIds.has(mapping.category_id));
  const retainedDisciplines = new Set(retained.map(mapping => categoryById.get(mapping.category_id))
    .filter(category => category != null).map(isKataCategory));
  const dob = athlete.dob ? new Date(athlete.dob) : null;
  if (!dob || !Number.isFinite(dob.getTime())) return false;
  const age = new Date().getFullYear() - dob.getFullYear();
  const matches = matchParticipantCategories(athlete, categories, age)
    .filter(category => !protectedIds.has(category.id) && !retainedDisciplines.has(isKataCategory(category)));
  const next = [...retained, ...matches.map(category => current.find(mapping => mapping.category_id === category.id) ?? {
    id: crypto.randomUUID(),
    participant_id: athlete.id,
    category_id: category.id,
    tournament_id: snapshot.tournament.id,
    manual_override: false,
    assigned_at: new Date().toISOString(),
  })];
  if (next.length === current.length && next.every(mapping => current.includes(mapping))) return false;
  snapshot.participant_categories = [...mappings.filter(mapping => mapping.participant_id !== athlete.id), ...next];
  return true;
}

/** Read normalized SCMS intake without pushing a tournament snapshot to cloud. */
export async function refreshScmsIntake(
  snapshot: TournamentDatabase,
  client: SupabaseClient,
  syncedAtById?: Record<string, string>,
): Promise<number> {
  const tournamentId = snapshot.tournament.id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tournamentId)) return 0;
  const { data, error } = await client.from('participants').select('*')
    .eq('tournament_id', tournamentId)
    .or('scms_linked.eq.true,registration_no.like.SCMS-*')
    .is('deleted_at', null);
  if (error) throw new Error(`Unable to refresh SCMS intake: ${error.message}`);

  // Include local tombstones in this set so refresh cannot restore deleted athletes
  // unless SCMS explicitly re-transferred them after the local deletion timestamp.
  const knownIds = new Set((snapshot.participants || []).map(p => p.id));
  let updated = 0;
  const additions: Participant[] = [];
  for (const { scms_linked: scmsLinked, ...row } of data || []) {
    if (row.tournament_id !== tournamentId || row.deleted_at ||
        (scmsLinked !== true && !row.registration_no?.startsWith('SCMS-'))) continue;
    if (knownIds.has(row.id)) {
      const local = snapshot.participants.find(p => p.id === row.id);
      const syncedAtMs = syncedAtById?.[row.id] ? Date.parse(syncedAtById[row.id]) : NaN;
      const deletedAtMs = local?.deleted_at ? Date.parse(local.deleted_at) : NaN;
      const resyncedAfterDelete = Boolean(local?.deleted_at) &&
        Number.isFinite(syncedAtMs) && Number.isFinite(deletedAtMs) && syncedAtMs > deletedAtMs;

      if (local && (!local.deleted_at || resyncedAfterDelete)) {
        let changed = false;
        if (resyncedAfterDelete) {
          local.deleted_at = undefined;
          if (row.status && local.status !== row.status) local.status = row.status;
          changed = true;
        }
        const fields = ['full_name', 'gender', 'dob', 'passport_ic', 'weight', 'height',
          'email', 'phone', 'club_id', 'emergency_contact_name',
          'emergency_contact_phone', 'nationality_code'] as const;
        for (const field of fields) {
          if (Object.hasOwn(row, field) && local[field] !== row[field]) {
            Object.assign(local, { [field]: row[field] });
            changed = true;
          }
        }
        // Ignore legacy empty flags; active transfers always have an explicit selection.
        if ((row.isKumite === true || row.isKata === true) &&
            typeof row.isKumite === 'boolean' && typeof row.isKata === 'boolean' &&
            (local.isKumite !== row.isKumite || local.isKata !== row.isKata)) {
          local.isKumite = row.isKumite;
          local.isKata = row.isKata;
          changed = true;
        }
        if (refreshCategories(snapshot, local) || changed) updated++;
      }
      continue;
    }
    knownIds.add(row.id);
    const athlete = row as Participant;
    refreshCategories(snapshot, athlete);
    additions.push(athlete);
  }
  if (additions.length) snapshot.participants = [...(snapshot.participants || []), ...additions];
  return additions.length + updated;
}
