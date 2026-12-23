import { BABY_PALETTE, BabyConfig, FamilyMember, FeedingRecord } from '../models/feeding.model';

export const MAX_BABIES = 5;
export const RECORDS_LIMIT = 50;
export const FEEDINGS_WINDOW_DAYS = 3;
export const BABIES_COUNT_KEY = 'baby_tracker_babies_count';

export interface StoredMember {
  email: string;
  role: string;
}

export function mapBabyDoc(id: string, row: Record<string, unknown>, idx: number): BabyConfig {
  const fb = BABY_PALETTE[idx % BABY_PALETTE.length];
  return {
    id,
    name: String(row['name'] || ''),
    accentColor: String(row['accentColor'] || fb.accentColor),
    bgTint: String(row['bgTint'] || fb.bgTint),
    birthDate: (row['birthDate'] as string | null) ?? null,
    weightGrams: (row['weightGrams'] as number | null) ?? null,
  };
}

export function mapRecordDoc(id: string, row: Record<string, unknown>): FeedingRecord {
  const fedAt = String(row['fedAt'] || new Date().toISOString());
  const d = new Date(fedAt);
  return {
    id,
    timestamp: fedAt,
    dateDisplay: d.toLocaleDateString('ru-RU'),
    timeDisplay: d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
    babyId: String(row['babyId'] || ''),
    babyName: String(row['babyName'] || ''),
    volumeMl: Number(row['volumeMl'] || 0),
    createdByEmail: (row['createdByEmail'] as string | null) ?? null,
  };
}

export function buildMembersList(
  rawMembers: StoredMember[],
  currentEmail: string,
  records: FeedingRecord[],
): FamilyMember[] {
  const activeEmails = new Set(
    records.map((r) => (r.createdByEmail || '').toLowerCase().trim()).filter(Boolean),
  );

  const list: FamilyMember[] = rawMembers.map((row) => {
    const email = (row.email || '').toLowerCase().trim();
    const isMe = email === currentEmail;
    return {
      email,
      role: row.role && row.role !== 'parent' ? row.role : isMe ? 'Папа' : 'Мама',
      isCurrentUser: isMe,
      hasRecords: isMe || activeEmails.has(email),
    };
  });

  if (currentEmail && !list.some((m) => m.isCurrentUser)) {
    list.unshift({
      email: currentEmail,
      role: localStorage.getItem('baby_tracker_role') || 'Папа',
      isCurrentUser: true,
      hasRecords: true,
    });
  }

  return list;
}
