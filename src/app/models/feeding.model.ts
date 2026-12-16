export interface DraftBaby {
  id?: string;
  name: string;
  accentColor: string;
  bgTint: string;
}

export interface BabyConfig extends DraftBaby {
  id: string;
}

export interface FeedingRecord {
  id: string;
  timestamp: string;
  dateDisplay: string;
  timeDisplay: string;
  babyId: string;
  babyName: string;
  volumeMl: number;
  createdByEmail?: string | null;
  feederRole?: string | null;
}

export interface FamilyMember {
  email: string;
  role: string;
  isCurrentUser: boolean;
  hasRecords?: boolean;
}

export const BABY_PALETTE: ReadonlyArray<{ accentColor: string; bgTint: string }> = [
  { accentColor: '#FF5A6E', bgTint: 'rgba(255, 90, 110, 0.22)' }, // Кораллово-красный
  { accentColor: '#3B82F6', bgTint: 'rgba(59, 130, 246, 0.22)' }, // Ярко-синий
  { accentColor: '#10B981', bgTint: 'rgba(16, 185, 129, 0.22)' }, // Изумрудный
  { accentColor: '#F59E0B', bgTint: 'rgba(245, 158, 11, 0.22)' }, // Янтарный
  { accentColor: '#A855F7', bgTint: 'rgba(168, 85, 247, 0.22)' }, // Фиолетовый
];

export const FEEDING_READY_MS = 3 * 60 * 60 * 1000;
