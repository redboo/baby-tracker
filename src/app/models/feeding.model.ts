export const DEFAULT_FEEDING_INTERVAL_HOURS = 3;
export const FEEDING_INTERVAL_OPTIONS = [2, 2.5, 3, 3.5, 4] as const;

export const DEFAULT_INITIAL_VOLUME_ML = 120;
export const DEFAULT_TOPUP_VOLUME_ML = 60;
export const VOLUME_STEP_SMALL_ML = 15;
export const VOLUME_STEP_LARGE_ML = 30;

export interface BabyPaletteItem {
  readonly accentColor: string;
  readonly bgTint: string;
}

export const BABY_PALETTE: readonly BabyPaletteItem[] = [
  { accentColor: '#FF5A6E', bgTint: 'rgba(255, 90, 110, 0.22)' }, // Кораллово-красный
  { accentColor: '#3B82F6', bgTint: 'rgba(59, 130, 246, 0.22)' }, // Ярко-синий
  { accentColor: '#10B981', bgTint: 'rgba(16, 185, 129, 0.22)' }, // Изумрудный
  { accentColor: '#F59E0B', bgTint: 'rgba(245, 158, 11, 0.22)' }, // Янтарный
  { accentColor: '#A855F7', bgTint: 'rgba(168, 85, 247, 0.22)' }, // Фиолетовый
] as const;

export const DEFAULT_BABY_COLOR: BabyPaletteItem = BABY_PALETTE[1];

export interface DraftBaby {
  id?: string;
  name: string;
  accentColor: string;
  bgTint: string;
  birthDate?: string | null;
  weightGrams?: number | null;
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

export interface BabyDashboardItem {
  baby: BabyConfig;
  lastRecord: FeedingRecord | null;
  elapsedText: string;
  remainingText: string;
  authorRole: string;
  isReadyToFeed: boolean;
  total24hMl: number;
  quickVolumeMl: number;
}
