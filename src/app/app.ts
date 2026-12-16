import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { BabyCard } from './components/baby-card/baby-card';
import { HistoryTab } from './components/history-tab/history-tab';
import { QuickLogSheet } from './components/quick-log-sheet/quick-log-sheet';
import { SettingsTab } from './components/settings-tab/settings-tab';
import {
  BABY_PALETTE,
  BabyConfig,
  DraftBaby,
  FEEDING_READY_MS,
  FeedingRecord,
} from './models/feeding.model';
import { SupabaseService } from './services/supabase.service';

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

export type ThemeMode = 'dark' | 'night' | 'light';

export interface ToastState {
  message: string;
  onUndo?: () => Promise<void> | void;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_MAIN_FEEDING_ML = 60;
const INITIAL_VOLUME_ML = 60;

@Component({
  selector: 'app-root',
  imports: [MatButtonModule, MatIconModule, BabyCard, QuickLogSheet, HistoryTab, SettingsTab],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit, OnDestroy {
  readonly sheets = inject(SupabaseService);

  private timerId: ReturnType<typeof setInterval> | undefined;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly onVisibilityChange = (): void => {
    if (!document.hidden && this.sheets.isAuthenticated()) {
      this.now.set(Date.now());
      this.sheets.loadRecords();
      this.sheets.loadBabies();
      this.sheets.loadMembers();
    }
  };

  readonly now = signal<number>(Date.now());
  readonly themeMode = signal<ThemeMode>(
    (localStorage.getItem('baby_tracker_theme') as ThemeMode) || 'dark',
  );
  readonly myRole = signal<string>(localStorage.getItem('baby_tracker_role') || 'Папа');
  readonly activeTab = signal<'dashboard' | 'history' | 'settings'>('dashboard');

  readonly draftBabies = signal<DraftBaby[]>(
    BABY_PALETTE.slice(0, 3).map((p) => ({
      name: '',
      accentColor: p.accentColor,
      bgTint: p.bgTint,
    })),
  );

  readonly selectedBaby = signal<BabyConfig | null>(null);
  readonly recordToDelete = signal<FeedingRecord | null>(null);
  readonly customFeedingDate = signal<Date | null>(null);
  readonly selectedVolume = signal<number>(INITIAL_VOLUME_ML);
  readonly selectedFeeder = signal<string>('Вы');
  readonly historyFilterBabyId = signal<string>('all');
  readonly toast = signal<ToastState | null>(null);

  readonly pageTitle = computed(() => {
    if (!this.sheets.isAuthenticated() || this.sheets.needsOnboarding()) {
      return 'Малыши';
    }
    const titles: Record<'dashboard' | 'history' | 'settings', string> = {
      dashboard: 'Малыши',
      history: 'История',
      settings: 'Настройки',
    };
    return titles[this.activeTab()];
  });

  readonly feedingDate = computed(() => this.customFeedingDate() ?? new Date(this.now()));

  readonly feedingTimeFormatted = computed(() =>
    this.feedingDate().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
  );

  readonly smartVolumePresets = computed<number[]>(() => {
    const allRecords = this.sheets.records();
    const baby = this.selectedBaby();
    const cutoff7d = this.now() - WEEK_MS;

    const babyRecords = baby
      ? allRecords.filter((r) => r.babyId === baby.id || r.babyName === baby.name)
      : allRecords;

    const recentBabyRecords = babyRecords.filter(
      (r) => new Date(r.timestamp).getTime() >= cutoff7d,
    );

    const sourceRecords =
      recentBabyRecords.length > 0
        ? recentBabyRecords
        : babyRecords.length > 0
          ? babyRecords
          : allRecords;

    const counts = new Map<number, number>();
    for (const r of sourceRecords) {
      if (r.volumeMl > 0) {
        counts.set(r.volumeMl, (counts.get(r.volumeMl) || 0) + 1);
      }
    }

    const sorted = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || b[0] - a[0])
      .map(([vol]) => vol)
      .slice(0, 5);

    if (sorted.length < 5) {
      const globalCounts = new Map<number, number>();
      for (const r of allRecords) {
        if (r.volumeMl > 0 && !sorted.includes(r.volumeMl)) {
          globalCounts.set(r.volumeMl, (globalCounts.get(r.volumeMl) || 0) + 1);
        }
      }
      const extraFromDb = [...globalCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0] - b[0])
        .map(([vol]) => vol);

      for (const vol of extraFromDb) {
        if (sorted.length >= 5) break;
        sorted.push(vol);
      }
    }

    if (sorted.length === 0) {
      return [INITIAL_VOLUME_ML];
    }

    return sorted.sort((a, b) => a - b);
  });

  readonly availableFeeders = computed<string[]>(() => {
    const members = this.sheets.members();
    if (members.length > 0) {
      const roles = members.map((m) => (m.isCurrentUser ? 'Вы' : m.role));
      return [...new Set(roles)];
    }
    const mine = this.myRole();
    const other = mine === 'Папа' ? 'Мама' : mine === 'Мама' ? 'Папа' : 'Родитель';
    return ['Вы', other, 'Бабушка'];
  });

  readonly dashboardItems = computed<BabyDashboardItem[]>(() => {
    const currentNow = this.now();
    const allRecords = this.sheets.records();
    const cutoff24h = currentNow - 24 * 60 * 60 * 1000;
    const cutoff7d = currentNow - WEEK_MS;

    return this.sheets.babies().map((baby) => {
      const babyRecords = allRecords.filter(
        (r) => r.babyId === baby.id || r.babyName === baby.name,
      );
      const lastRecord = babyRecords[0] || null;

      let elapsedText = 'Нет записей';
      let remainingText = '';
      let authorRole = '';
      let isReadyToFeed = true;

      if (lastRecord) {
        const diffMs = Math.max(0, currentNow - new Date(lastRecord.timestamp).getTime());
        isReadyToFeed = diffMs >= FEEDING_READY_MS;
        elapsedText = this.formatDuration(diffMs);

        if (!isReadyToFeed) {
          const remMs = Math.max(0, FEEDING_READY_MS - diffMs);
          remainingText = `Ещё ${this.formatDuration(remMs)}`;
        }

        authorRole = this.formatAuthorRole(lastRecord.createdByEmail);
      }

      const total24hMl = babyRecords
        .filter((r) => new Date(r.timestamp).getTime() >= cutoff24h)
        .reduce((sum, r) => sum + r.volumeMl, 0);

      const quickVolumeMl = this.resolveQuickVolume(babyRecords, allRecords, cutoff7d);

      return {
        baby,
        lastRecord,
        elapsedText,
        remainingText,
        authorRole,
        isReadyToFeed,
        total24hMl,
        quickVolumeMl,
      };
    });
  });

  readonly records24h = computed(() => {
    const cutoff24h = this.now() - 24 * 60 * 60 * 1000;
    const filterId = this.historyFilterBabyId();

    return this.sheets.records().filter((r) => {
      const isRecent = new Date(r.timestamp).getTime() >= cutoff24h;
      const matchesBaby = filterId === 'all' || r.babyId === filterId;
      return isRecent && matchesBaby;
    });
  });

  private resolveQuickVolume(
    babyRecords: FeedingRecord[],
    allRecords: FeedingRecord[],
    cutoff7d: number,
  ): number {
    const last = babyRecords[0];
    if (last && last.volumeMl >= MIN_MAIN_FEEDING_ML) {
      return last.volumeMl;
    }

    const recentMain = babyRecords.filter(
      (r) => new Date(r.timestamp).getTime() >= cutoff7d && r.volumeMl >= MIN_MAIN_FEEDING_ML,
    );
    const pool =
      recentMain.length > 0 ? recentMain : babyRecords.length > 0 ? babyRecords : allRecords;

    const counts = new Map<number, number>();
    for (const r of pool) {
      if (r.volumeMl > 0) {
        counts.set(r.volumeMl, (counts.get(r.volumeMl) || 0) + 1);
      }
    }

    const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    if (top) return top[0];
    if (last?.volumeMl) return last.volumeMl;
    return INITIAL_VOLUME_ML;
  }

  ngOnInit(): void {
    this.applyTheme(this.themeMode());
    this.timerId = setInterval(() => this.now.set(Date.now()), 30_000);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  ngOnDestroy(): void {
    if (this.timerId) clearInterval(this.timerId);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }

  cycleTheme(): void {
    const order: ThemeMode[] = ['dark', 'night', 'light'];
    const next = order[(order.indexOf(this.themeMode()) + 1) % order.length];
    this.themeMode.set(next);
    localStorage.setItem('baby_tracker_theme', next);
    this.applyTheme(next);
  }

  private applyTheme(mode: ThemeMode): void {
    document.documentElement.dataset['theme'] = mode;
    const metaColors: Record<ThemeMode, string> = {
      dark: '#0B0D12',
      night: '#000000',
      light: '#F2F3F7',
    };
    document.getElementById('theme-color-meta')?.setAttribute('content', metaColors[mode]);
  }

  setMyRole(role: string): void {
    this.myRole.set(role);
    localStorage.setItem('baby_tracker_role', role);
  }

  formatAuthorRole(createdByEmail?: string | null): string {
    if (!createdByEmail) return '';
    const clean = createdByEmail.toLowerCase().trim();
    const currentEmail = (this.sheets.currentUser()?.email || '').toLowerCase().trim();
    if (clean === currentEmail) {
      return 'Вы';
    }
    const member = this.sheets.members().find((m) => m.email === clean);
    if (member) {
      return member.role;
    }
    const mine = this.myRole();
    if (mine === 'Папа') return 'Мама';
    if (mine === 'Мама') return 'Папа';
    return 'Близкий';
  }

  private formatDuration(diffMs: number): string {
    const totalMinutes = Math.floor(diffMs / 60_000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${minutes}м`;
    return `${hours}ч ${minutes}м`;
  }

  updateDraftName(index: number, value: string): void {
    this.draftBabies.update((list) => {
      const copy = [...list];
      copy[index] = { ...copy[index], name: value };
      return copy;
    });
  }

  addDraftChildField(): void {
    const current = this.draftBabies();
    if (current.length >= 5) return;

    const usedColors = new Set(current.map((b) => b.accentColor));
    const freePalette =
      BABY_PALETTE.find((p) => !usedColors.has(p.accentColor)) ||
      BABY_PALETTE[current.length % BABY_PALETTE.length];

    this.draftBabies.update((list) => [
      ...list,
      { name: '', accentColor: freePalette.accentColor, bgTint: freePalette.bgTint },
    ]);
  }

  removeDraftChildField(index: number): void {
    if (this.draftBabies().length > 1) {
      this.draftBabies.update((list) => list.filter((_, i) => i !== index));
    }
  }

  openSettings(): void {
    const current = this.sheets.babies();
    if (current.length > 0) {
      this.draftBabies.set(
        current.map((b) => ({
          id: b.id,
          name: b.name,
          accentColor: b.accentColor,
          bgTint: b.bgTint,
        })),
      );
    } else {
      this.draftBabies.set(
        BABY_PALETTE.slice(0, 3).map((p) => ({
          name: '',
          accentColor: p.accentColor,
          bgTint: p.bgTint,
        })),
      );
    }
    this.sheets.loadMembers();
    this.activeTab.set('settings');
  }

  async saveBabiesSetup(): Promise<void> {
    await this.sheets.saveBabies(this.draftBabies());
    this.activeTab.set('dashboard');
    this.showToast('Малыши сохранены');
  }

  async onSaveMember(event: { email: string; role: string; isNew: boolean }): Promise<void> {
    try {
      await this.sheets.saveMemberRole(event.email, event.role);
      const myEmail = (this.sheets.currentUser()?.email || '').toLowerCase().trim();
      if (event.email === myEmail) {
        this.setMyRole(event.role);
      }
      this.showToast(
        event.isNew ? `Приглашение отправлено: ${event.email}` : `Сохранено: ${event.role}`,
      );
    } catch {
      this.showToast('Не удалось сохранить участника. Проверьте Gmail');
    }
  }

  async onRemoveMember(email: string): Promise<void> {
    try {
      await this.sheets.removeMember(email);
      this.showToast('Участник убран из доступа');
    } catch {
      this.showToast('Не удалось убрать участника');
    }
  }

  openQuickLog(baby: BabyConfig): void {
    this.selectedBaby.set(baby);
    this.customFeedingDate.set(null);
    this.selectedFeeder.set('Вы');
    const item = this.dashboardItems().find((i) => i.baby.id === baby.id);
    this.selectedVolume.set(item?.quickVolumeMl ?? INITIAL_VOLUME_ML);
  }

  async quickLogBaby(item: BabyDashboardItem): Promise<void> {
    const vol = item.quickVolumeMl;
    if (vol <= 0 || this.sheets.isLoading()) return;

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(15);
    }

    const fedAt = new Date(this.now());
    await this.sheets.addFeeding(item.baby, fedAt, vol);

    const created = this.sheets
      .records()
      .find((r) => r.babyId === item.baby.id && r.volumeMl === vol);

    this.showToast(
      `${item.baby.name}: +${vol} мл`,
      created
        ? async () => {
            await this.sheets.deleteRecord(created.id);
            this.showToast(`Отменено: ${item.baby.name}`);
          }
        : undefined,
    );
  }

  closeQuickLog(): void {
    this.selectedBaby.set(null);
    this.customFeedingDate.set(null);
  }

  setCustomTime(hhmm: string): void {
    const [hStr, mStr] = hhmm.split(':');
    const hours = Number(hStr);
    const minutes = Number(mStr);
    if (Number.isNaN(hours) || Number.isNaN(minutes)) return;

    const d = new Date(this.now());
    d.setHours(hours, minutes, 0, 0);
    if (d.getTime() - this.now() > 60 * 60_000) {
      d.setDate(d.getDate() - 1);
    }
    this.customFeedingDate.set(d);
  }

  async submitFeeding(): Promise<void> {
    const baby = this.selectedBaby();
    if (!baby) return;
    const vol = Number(this.selectedVolume()) || 0;
    if (vol <= 0) return;

    await this.sheets.addFeeding(baby, this.feedingDate(), vol);
    this.closeQuickLog();
    this.showToast(`${baby.name}: записано ${vol} мл`);
  }

  askRemoveRecord(record: FeedingRecord): void {
    this.recordToDelete.set(record);
  }

  cancelRemoveRecord(): void {
    this.recordToDelete.set(null);
  }

  async confirmRemoveRecord(): Promise<void> {
    const record = this.recordToDelete();
    if (!record) return;

    this.recordToDelete.set(null);
    await this.sheets.deleteRecord(record.id);
    this.showToast(`Удалено: ${record.babyName} (${record.volumeMl} мл)`, async () => {
      const baby = this.sheets
        .babies()
        .find((b) => b.id === record.babyId || b.name === record.babyName) || {
        id: record.babyId,
        name: record.babyName,
        accentColor: '#5b9bff',
        bgTint: 'rgba(91, 155, 255, 0.12)',
      };
      await this.sheets.addFeeding(baby, new Date(record.timestamp), record.volumeMl);
      this.showToast(`Восстановлено: ${record.babyName}`);
    });
  }

  async updateRecordVolume(record: FeedingRecord, volumeMl: number): Promise<void> {
    const prevVolume = record.volumeMl;
    await this.sheets.updateRecordVolume(record.id, volumeMl);
    this.showToast(`Изменено: ${prevVolume} → ${volumeMl} мл`, async () => {
      await this.sheets.updateRecordVolume(record.id, prevVolume);
      this.showToast(`Возвращено: ${prevVolume} мл`);
    });
  }

  showToast(message: string, onUndo?: () => Promise<void> | void): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toast.set({ message, onUndo });
    this.toastTimer = setTimeout(() => this.dismissToast(), 5000);
  }

  dismissToast(): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toast.set(null);
  }

  async triggerToastUndo(): Promise<void> {
    const current = this.toast();
    this.dismissToast();
    if (current?.onUndo) {
      await current.onUndo();
    }
  }

  cycleDraftColor(index: number): void {
    this.draftBabies.update((list) => {
      const target = list[index];
      if (!target) return list;

      const norm = (c: string) => (c || '').trim().toLowerCase();
      const usedByOthers = new Set(
        list.filter((_, i) => i !== index).map((b) => norm(b.accentColor)),
      );
      const currentIdx = Math.max(
        0,
        BABY_PALETTE.findIndex((p) => norm(p.accentColor) === norm(target.accentColor)),
      );

      for (let step = 1; step <= BABY_PALETTE.length; step++) {
        const candidate = BABY_PALETTE[(currentIdx + step) % BABY_PALETTE.length];
        if (!usedByOthers.has(norm(candidate.accentColor))) {
          const copy = [...list];
          copy[index] = {
            ...target,
            accentColor: candidate.accentColor,
            bgTint: candidate.bgTint,
          };
          return copy;
        }
      }
      return list;
    });
  }
}
