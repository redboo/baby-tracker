import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from '@angular/core';
import { BabyCard } from './components/baby-card/baby-card';
import { ConfirmDialog } from './components/confirm-dialog/confirm-dialog';
import { HistoryTab } from './components/history-tab/history-tab';
import { AppIcon } from './components/icon/icon';
import { LoginScreen } from './components/login-screen/login-screen';
import { QuickLogSheet } from './components/quick-log-sheet/quick-log-sheet';
import { SettingsTab } from './components/settings-tab/settings-tab';
import { ToastBanner } from './components/toast-banner/toast-banner';
import {
  BabyConfig,
  BabyDashboardItem,
  DEFAULT_INITIAL_VOLUME_ML,
  DraftBaby,
  FeedingRecord,
} from './models/feeding.model';
import { FeedingActionsService } from './services/feeding-actions';
import { FeedingPredictor } from './services/feeding-predictor';
import { FirestoreStore } from './services/firestore';
import { ThemeService } from './services/theme';
import { ToastStore } from './services/toast';
import { formatDuration, MS_PER_DAY, MS_PER_HOUR } from './utils/time.utils';

export type AppTab = 'dashboard' | 'history' | 'settings';

const TICK_MS = 30_000;

const TAB_TITLES: Record<AppTab, string> = {
  dashboard: 'Малыши',
  history: 'История',
  settings: 'Настройки',
};

@Component({
  selector: 'app-root',
  imports: [
    AppIcon,
    BabyCard,
    ConfirmDialog,
    QuickLogSheet,
    HistoryTab,
    SettingsTab,
    ToastBanner,
    LoginScreen,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit, OnDestroy {
  readonly sheets = inject(FirestoreStore);
  readonly actions = inject(FeedingActionsService);
  readonly toast = inject(ToastStore);
  readonly theme = inject(ThemeService);
  private readonly predictor = inject(FeedingPredictor);

  private timerId?: ReturnType<typeof setInterval>;

  private readonly onVisibility = (): void => {
    if (!document.hidden && this.sheets.isAuthenticated()) {
      this.now.set(Date.now());
      void this.sheets.syncAll();
      void this.sheets.ensureRealtime();
    }
  };

  readonly now = signal(Date.now());
  readonly activeTab = signal<AppTab>('dashboard');
  readonly draftBabies = signal<DraftBaby[]>([]);
  readonly historyFilterBabyId = signal('all');
  readonly quickLogTarget = signal<{
    baby: BabyConfig;
    records: FeedingRecord[];
    initialVolume: number;
  } | null>(null);

  readonly pageTitle = computed(() =>
    !this.sheets.isAuthenticated() || this.sheets.needsOnboarding()
      ? TAB_TITLES.dashboard
      : TAB_TITLES[this.activeTab()],
  );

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
        authorRole = this.actions.formatAuthorRole(lastRecord.createdByEmail);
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
    this.timerId = setInterval(() => this.now.set(Date.now()), TICK_MS);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  ngOnDestroy(): void {
    clearInterval(this.timerId);
    document.removeEventListener('visibilitychange', this.onVisibility);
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
    this.activeTab.set('settings');
  }

  async onSaveBabiesList(list: DraftBaby[]): Promise<void> {
    this.draftBabies.set(list);
    await this.actions.saveBabies(list);
  }

  askDeleteBaby(event: { baby: DraftBaby; index: number; onDeleted: () => void }): void {
    this.actions.askDeleteBaby({
      ...event,
      currentList: this.draftBabies(),
      onUpdated: (next) => this.draftBabies.set(next),
    });
  }

  openQuickLog(baby: BabyConfig): void {
    const item = this.dashboardItems().find((i) => i.baby.id === baby.id);
    this.quickLogTarget.set({
      baby,
      records: this.recordsForBaby(baby),
      initialVolume: item?.quickVolumeMl ?? DEFAULT_INITIAL_VOLUME_ML,
    });
  }

  async onQuickLogSubmit(event: { baby: BabyConfig; date: Date; volumeMl: number }): Promise<void> {
    this.quickLogTarget.set(null);
    await this.actions.logFeeding(event.baby, event.date, event.volumeMl);
  }

  async quickLogBaby(item: BabyDashboardItem): Promise<void> {
    const vol = item.quickVolumeMl;
    if (vol <= 0 || this.sheets.isLoading()) return;

    navigator?.vibrate?.(15);
    await this.actions.logFeeding(item.baby, new Date(this.now()), vol);
  }

  private recordsForBaby(baby: BabyConfig): FeedingRecord[] {
    return this.sheets
      .records()
      .filter((r) => r.babyId === baby.id || r.babyName === baby.name)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }
}
