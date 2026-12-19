import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { BabyCard } from './components/baby-card/baby-card';
import { ConfirmDialog, ConfirmDialogData } from './components/confirm-dialog/confirm-dialog';
import { HistoryTab } from './components/history-tab/history-tab';
import { QuickLogSheet } from './components/quick-log-sheet/quick-log-sheet';
import { SettingsTab } from './components/settings-tab/settings-tab';
import {
  BabyConfig,
  BabyDashboardItem,
  DEFAULT_BABY_COLOR,
  DEFAULT_INITIAL_VOLUME_ML,
  DraftBaby,
  FeedingRecord,
} from './models/feeding.model';
import { FeedingPredictor } from './services/feeding-predictor';
import { SupabaseStore } from './services/supabase';
import { formatDuration, MS_PER_DAY, MS_PER_HOUR } from './utils/time.utils';

export type ThemeMode = 'dark' | 'night' | 'light';
export type AppTab = 'dashboard' | 'history' | 'settings';

export interface ToastState {
  message: string;
  onUndo?: () => Promise<void> | void;
}

const THEME_KEY = 'baby_tracker_theme';
const ROLE_KEY = 'baby_tracker_role';
const TICK_MS = 30_000;
const TOAST_MS = 5_000;

const THEME_META: Record<ThemeMode, string> = {
  dark: '#0B0D12',
  night: '#000000',
  light: '#F2F3F7',
};

const TAB_TITLES: Record<AppTab, string> = {
  dashboard: 'Малыши',
  history: 'История',
  settings: 'Настройки',
};

@Component({
  selector: 'app-root',
  imports: [MatIconModule, BabyCard, ConfirmDialog, QuickLogSheet, HistoryTab, SettingsTab],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit, OnDestroy {
  readonly sheets = inject(SupabaseStore);
  private readonly predictor = inject(FeedingPredictor);

  private timerId?: ReturnType<typeof setInterval>;
  private toastTimer?: ReturnType<typeof setTimeout>;

  private readonly onVisibility = (): void => {
    if (!document.hidden && this.sheets.isAuthenticated()) {
      this.now.set(Date.now());
      this.syncFamilyData();
    }
  };

  readonly now = signal(Date.now());
  readonly themeMode = signal<ThemeMode>((localStorage.getItem(THEME_KEY) as ThemeMode) || 'dark');
  readonly myRole = signal(localStorage.getItem(ROLE_KEY) || 'Папа');
  readonly activeTab = signal<AppTab>('dashboard');

  readonly draftBabies = signal<DraftBaby[]>([]);
  readonly selectedBaby = signal<BabyConfig | null>(null);
  readonly confirmDialog = signal<ConfirmDialogData | null>(null);
  readonly customFeedingDate = signal<Date | null>(null);
  readonly selectedVolume = signal(DEFAULT_INITIAL_VOLUME_ML);
  readonly selectedFeeder = signal('Вы');
  readonly historyFilterBabyId = signal('all');
  readonly toast = signal<ToastState | null>(null);

  readonly pageTitle = computed(() =>
    !this.sheets.isAuthenticated() || this.sheets.needsOnboarding()
      ? TAB_TITLES.dashboard
      : TAB_TITLES[this.activeTab()],
  );

  readonly feedingDate = computed(() => this.customFeedingDate() ?? new Date(this.now()));

  readonly feedingTimeFormatted = computed(() =>
    this.feedingDate().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
  );

  readonly smartVolumePresets = computed<number[]>(() => {
    const baby = this.selectedBaby();
    if (!baby) return [30, 60, 90, 120, 150];

    return this.predictor.predict(
      baby,
      this.recordsForBaby(baby),
      this.feedingDate().getTime(),
      this.sheets.feedingIntervalHours(),
    ).presets;
  });

  readonly availableFeeders = computed<string[]>(() => {
    const members = this.sheets.members();
    if (members.length > 0) {
      return [...new Set(members.map((m) => (m.isCurrentUser ? 'Вы' : m.role)))];
    }
    const mine = this.myRole();
    const other = mine === 'Папа' ? 'Мама' : mine === 'Мама' ? 'Папа' : 'Родитель';
    return ['Вы', other, 'Бабушка'];
  });

  readonly dashboardItems = computed<BabyDashboardItem[]>(() => {
    const currentNow = this.now();
    const cutoff24h = currentNow - MS_PER_DAY;
    const intervalHours = this.sheets.feedingIntervalHours();
    const readyMs = intervalHours * MS_PER_HOUR;

    return this.sheets.babies().map((baby) => {
      const babyRecords = this.recordsForBaby(baby);
      const lastRecord = babyRecords[0] ?? null;

      let elapsedText = 'Нет записей';
      let remainingText = '';
      let authorRole = '';
      let isReadyToFeed = true;

      if (lastRecord) {
        const diffMs = Math.max(0, currentNow - new Date(lastRecord.timestamp).getTime());
        isReadyToFeed = diffMs >= readyMs;
        elapsedText = formatDuration(diffMs);
        if (!isReadyToFeed) {
          remainingText = `Ещё ${formatDuration(Math.max(0, readyMs - diffMs))}`;
        }
        authorRole = this.formatAuthorRole(lastRecord.createdByEmail);
      }

      const total24hMl = babyRecords
        .filter((r) => new Date(r.timestamp).getTime() >= cutoff24h)
        .reduce((sum, r) => sum + r.volumeMl, 0);

      const { recommendedMl } = this.predictor.predict(
        baby,
        babyRecords,
        currentNow,
        intervalHours,
      );

      return {
        baby,
        lastRecord,
        elapsedText,
        remainingText,
        authorRole,
        isReadyToFeed,
        total24hMl,
        quickVolumeMl: recommendedMl,
      };
    });
  });

  readonly records24h = computed(() => {
    const cutoff24h = this.now() - MS_PER_DAY;
    const filterId = this.historyFilterBabyId();
    return this.sheets
      .records()
      .filter(
        (r) =>
          new Date(r.timestamp).getTime() >= cutoff24h &&
          (filterId === 'all' || r.babyId === filterId),
      );
  });

  ngOnInit(): void {
    this.applyTheme(this.themeMode());
    this.timerId = setInterval(() => this.now.set(Date.now()), TICK_MS);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  ngOnDestroy(): void {
    clearInterval(this.timerId);
    clearTimeout(this.toastTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  cycleTheme(): void {
    const order: ThemeMode[] = ['dark', 'night', 'light'];
    const next = order[(order.indexOf(this.themeMode()) + 1) % order.length];
    this.themeMode.set(next);
    localStorage.setItem(THEME_KEY, next);
    this.applyTheme(next);
  }

  openSettings(): void {
    this.draftBabies.set(
      this.sheets.babies().map((b) => ({
        id: b.id,
        name: b.name,
        accentColor: b.accentColor,
        bgTint: b.bgTint,
        birthDate: b.birthDate ?? null,
        weightGrams: b.weightGrams ?? null,
      })),
    );
    this.sheets.loadMembers();
    this.activeTab.set('settings');
  }

  async onSaveBabiesList(list: DraftBaby[]): Promise<void> {
    this.draftBabies.set(list);
    await this.sheets.saveBabies(list);
    this.showToast('Малыши сохранены');
  }

  async onIntervalChange(hours: number): Promise<void> {
    try {
      await this.sheets.saveFeedingInterval(hours);
      this.showToast(`Интервал кормления: ${hours} ч`);
    } catch {
      this.showToast('Не удалось сохранить интервал');
    }
  }

  async onSaveMember(event: { email: string; role: string; isNew: boolean }): Promise<void> {
    try {
      await this.sheets.saveMemberRole(event.email, event.role);
      const myEmail = (this.sheets.currentUser()?.email || '').toLowerCase().trim();
      if (event.email === myEmail) {
        this.myRole.set(event.role);
        localStorage.setItem(ROLE_KEY, event.role);
      }
      this.showToast(
        event.isNew ? `Приглашение отправлено: ${event.email}` : `Сохранено: ${event.role}`,
      );
    } catch {
      this.showToast('Не удалось сохранить участника. Проверьте Gmail');
    }
  }

  async runConfirmDialog(): Promise<void> {
    const current = this.confirmDialog();
    this.confirmDialog.set(null);
    await current?.onConfirm();
  }

  askDeleteBaby(event: { baby: DraftBaby; index: number; onDeleted: () => void }): void {
    this.confirmDialog.set({
      title: 'Удалить малыша?',
      message: `Карточка <strong>${event.baby.name}</strong> скроется с экрана, но история кормлений останется в базе.`,
      confirmText: 'Удалить',
      onConfirm: async () => {
        const prevList = [...this.draftBabies()];
        const nextList = prevList.filter((_, i) => i !== event.index);
        event.onDeleted();
        await this.onSaveBabiesList(nextList);
        this.showToast(`Удалён: ${event.baby.name}`, async () => {
          await this.onSaveBabiesList(prevList);
          this.showToast(`Восстановлен: ${event.baby.name}`);
        });
      },
    });
  }

  askRemoveMember(event: { email: string; role: string; onDeleted: () => void }): void {
    this.confirmDialog.set({
      title: 'Убрать из семьи?',
      message: `<strong>${event.role}</strong> (${event.email}) потеряет доступ к общей базе кормлений.`,
      confirmText: 'Убрать',
      onConfirm: async () => {
        try {
          await this.sheets.removeMember(event.email);
          event.onDeleted();
          this.showToast('Участник убран из доступа');
        } catch {
          this.showToast('Не удалось убрать участника');
        }
      },
    });
  }

  askRemoveRecord(record: FeedingRecord): void {
    this.confirmDialog.set({
      title: 'Удалить запись?',
      message: `<strong>${record.babyName}</strong> — ${record.volumeMl} мл в ${record.timeDisplay}`,
      confirmText: 'Удалить',
      onConfirm: async () => {
        await this.sheets.deleteRecord(record.id);
        this.showToast(`Удалено: ${record.babyName} (${record.volumeMl} мл)`, async () => {
          const baby = this.sheets
            .babies()
            .find((b) => b.id === record.babyId || b.name === record.babyName) || {
            id: record.babyId,
            name: record.babyName,
            accentColor: DEFAULT_BABY_COLOR.accentColor,
            bgTint: DEFAULT_BABY_COLOR.bgTint,
          };
          await this.sheets.addFeeding(baby, new Date(record.timestamp), record.volumeMl);
          this.showToast(`Восстановлено: ${record.babyName}`);
        });
      },
    });
  }

  openQuickLog(baby: BabyConfig): void {
    this.selectedBaby.set(baby);
    this.customFeedingDate.set(null);
    this.selectedFeeder.set('Вы');
    const item = this.dashboardItems().find((i) => i.baby.id === baby.id);
    this.selectedVolume.set(item?.quickVolumeMl ?? DEFAULT_INITIAL_VOLUME_ML);
  }

  async quickLogBaby(item: BabyDashboardItem): Promise<void> {
    const vol = item.quickVolumeMl;
    if (vol <= 0 || this.sheets.isLoading()) return;

    navigator?.vibrate?.(15);
    await this.sheets.addFeeding(item.baby, new Date(this.now()), vol);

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
    const [hours, minutes] = hhmm.split(':').map(Number);
    if (Number.isNaN(hours) || Number.isNaN(minutes)) return;

    const d = new Date(this.now());
    d.setHours(hours, minutes, 0, 0);
    if (d.getTime() - this.now() > MS_PER_HOUR) d.setDate(d.getDate() - 1);
    this.customFeedingDate.set(d);

    const baby = this.selectedBaby();
    if (baby) {
      const { recommendedMl } = this.predictor.predict(
        baby,
        this.recordsForBaby(baby),
        d.getTime(),
        this.sheets.feedingIntervalHours(),
      );
      this.selectedVolume.set(recommendedMl);
    }
  }

  async submitFeeding(): Promise<void> {
    const baby = this.selectedBaby();
    const vol = Number(this.selectedVolume()) || 0;
    if (!baby || vol <= 0) return;

    await this.sheets.addFeeding(baby, this.feedingDate(), vol);
    this.closeQuickLog();
    this.showToast(`${baby.name}: записано ${vol} мл`);
  }

  async updateRecordVolume(record: FeedingRecord, volumeMl: number): Promise<void> {
    const prev = record.volumeMl;
    await this.sheets.updateRecordVolume(record.id, volumeMl);
    this.showToast(`Изменено: ${prev} → ${volumeMl} мл`, async () => {
      await this.sheets.updateRecordVolume(record.id, prev);
      this.showToast(`Возвращено: ${prev} мл`);
    });
  }

  showToast(message: string, onUndo?: () => Promise<void> | void): void {
    clearTimeout(this.toastTimer);
    this.toast.set({ message, onUndo });
    this.toastTimer = setTimeout(() => this.dismissToast(), TOAST_MS);
  }

  dismissToast(): void {
    clearTimeout(this.toastTimer);
    this.toast.set(null);
  }

  async triggerToastUndo(): Promise<void> {
    const current = this.toast();
    this.dismissToast();
    await current?.onUndo?.();
  }

  private applyTheme(mode: ThemeMode): void {
    document.documentElement.dataset['theme'] = mode;
    document.getElementById('theme-color-meta')?.setAttribute('content', THEME_META[mode]);
  }

  private syncFamilyData(): void {
    this.sheets.loadFamilySettings();
    this.sheets.loadRecords();
    this.sheets.loadBabies();
    this.sheets.loadMembers();
  }

  private formatAuthorRole(createdByEmail?: string | null): string {
    if (!createdByEmail) return '';
    const clean = createdByEmail.toLowerCase().trim();
    const myEmail = (this.sheets.currentUser()?.email || '').toLowerCase().trim();
    if (clean === myEmail) return 'Вы';

    const member = this.sheets.members().find((m) => m.email === clean);
    if (member) return member.role;

    const mine = this.myRole();
    return mine === 'Папа' ? 'Мама' : mine === 'Мама' ? 'Папа' : 'Близкий';
  }

  private recordsForBaby(baby: BabyConfig): FeedingRecord[] {
    return this.sheets
      .records()
      .filter((r) => r.babyId === baby.id || r.babyName === baby.name)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }
}
