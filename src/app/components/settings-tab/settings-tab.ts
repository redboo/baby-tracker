import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  OnInit,
  output,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import QRCode from 'qrcode';
import pkg from '../../../../package.json';
import {
  BABY_PALETTE,
  DEFAULT_FEEDING_INTERVAL_HOURS,
  DraftBaby,
  FamilyMember,
} from '../../models/feeding.model';
import { MS_PER_DAY } from '../../utils/time.utils';

export const FAMILY_ROLES = [
  'Мама',
  'Папа',
  'Бабушка',
  'Дедушка',
  'Брат',
  'Сестра',
  'Сват',
  'Сватья',
  'Тётя',
  'Дядя',
  'Няня',
] as const;

type SettingsSheet = 'baby' | 'member' | 'qr' | 'install' | null;

const MIN_INTERVAL_HOURS = 1.5;
const MAX_INTERVAL_HOURS = 6;
const MAX_BABIES_COUNT = 5;
const MIN_WEIGHT_GRAMS = 500;
const MAX_WEIGHT_GRAMS = 30000;

@Component({
  selector: 'app-settings-tab',
  imports: [MatIconModule, DragDropModule],
  templateUrl: './settings-tab.html',
  styleUrl: './settings-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsTab implements OnInit {
  private readonly sanitizer = inject(DomSanitizer);

  readonly draftBabies = input.required<DraftBaby[]>();
  readonly members = input<FamilyMember[]>([]);
  readonly feedingIntervalHours = input<number>(DEFAULT_FEEDING_INTERVAL_HOURS);
  readonly isLoading = input.required<boolean>();
  readonly needsOnboarding = input<boolean>(false);

  readonly appVersion = pkg.version;
  readonly appUrl = ['https:/', 'redboo.github.io', 'baby-tracker', ''].join('/');
  readonly githubUrl = ['https:/', 'github.com', 'redboo', 'baby-tracker'].join('/');
  readonly authorUrl = ['https:/', 'vk.ru', 'redboodha'].join('/');
  readonly roles = FAMILY_ROLES;
  readonly palette = BABY_PALETTE;
  readonly maxBabies = MAX_BABIES_COUNT;

  readonly activeSheet = signal<SettingsSheet>(null);
  readonly babySheetOpen = computed(() => this.activeSheet() === 'baby');
  readonly sheetOpen = computed(() => this.activeSheet() === 'member');
  readonly qrSheetOpen = computed(() => this.activeSheet() === 'qr');
  readonly installSheetOpen = computed(() => this.activeSheet() === 'install');

  readonly editingBabyIndex = signal<number | null>(null);
  readonly babyName = signal<string>('');
  readonly babyColor = signal<string>(BABY_PALETTE[0].accentColor);
  readonly babyBgTint = signal<string>(BABY_PALETTE[0].bgTint);
  readonly babyBirthDate = signal<string>('');
  readonly babyWeightGrams = signal<string>('');

  readonly isNewMember = signal<boolean>(false);
  readonly isOwnerMember = signal<boolean>(false);
  readonly sheetEmail = signal<string>('');
  readonly sheetRole = signal<string>('');
  readonly customRole = signal<string>('');

  readonly installOs = signal<'ios' | 'android'>(
    /android/i.test(navigator.userAgent) ? 'android' : 'ios',
  );
  readonly qrSvg = signal<SafeHtml>('');

  readonly saveBabiesList = output<DraftBaby[]>();
  readonly requestDeleteBaby = output<{ baby: DraftBaby; index: number; onDeleted: () => void }>();
  readonly intervalChange = output<number>();
  readonly saveMember = output<{ email: string; role: string; isNew: boolean }>();
  readonly requestDeleteMember = output<{ email: string; role: string; onDeleted: () => void }>();
  readonly logout = output<void>();
  readonly notify = output<string>();

  async ngOnInit(): Promise<void> {
    try {
      const svgString = await QRCode.toString(this.appUrl, {
        type: 'svg',
        margin: 1,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      this.qrSvg.set(this.sanitizer.bypassSecurityTrustHtml(svgString));
    } catch {
      // Игнорируем ошибку генерации QR
    }
  }

  inputVal(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  onDropBaby(event: CdkDragDrop<DraftBaby[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    const list = [...this.draftBabies()];
    moveItemInArray(list, event.previousIndex, event.currentIndex);
    this.saveBabiesList.emit(list);
  }

  adjustInterval(delta: number): void {
    const next = Math.round((this.feedingIntervalHours() + delta) * 10) / 10;
    if (next < MIN_INTERVAL_HOURS || next > MAX_INTERVAL_HOURS) return;
    this.intervalChange.emit(next);
  }

  formatInterval(hours: number): string {
    return `${String(hours).replace('.', ',')} ч`;
  }

  formatBabySubtitle(baby: DraftBaby): string {
    const parts: string[] = [];

    if (baby.birthDate) {
      const ageText = this.formatAge(baby.birthDate);
      if (ageText) parts.push(ageText);
    }

    if (baby.weightGrams && baby.weightGrams > 0) {
      parts.push(`${baby.weightGrams.toLocaleString('ru-RU')} г`);
    }

    return parts.join(' · ');
  }

  private formatAge(birthDateIso: string): string {
    const birthMs = new Date(birthDateIso).getTime();
    if (Number.isNaN(birthMs) || birthMs > Date.now()) return '';

    const totalDays = Math.floor((Date.now() - birthMs) / MS_PER_DAY);
    if (totalDays < 30) {
      return `${Math.max(1, totalDays)} дн.`;
    }

    const months = Math.floor(totalDays / 30.4375);
    if (months < 12) {
      return this.pluralize(months, 'месяц', 'месяца', 'месяцев');
    }

    const years = Math.floor(months / 12);
    const remMonths = months % 12;
    const yearsStr = this.pluralize(years, 'год', 'года', 'лет');
    return remMonths > 0
      ? `${yearsStr} ${this.pluralize(remMonths, 'мес.', 'мес.', 'мес.')}`
      : yearsStr;
  }

  private pluralize(n: number, one: string, few: string, many: string): string {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${n} ${few}`;
    return `${n} ${many}`;
  }

  openEditBaby(index: number): void {
    const baby = this.draftBabies()[index];
    if (!baby) return;

    this.editingBabyIndex.set(index);
    this.babyName.set(baby.name);
    this.babyColor.set(baby.accentColor);
    this.babyBgTint.set(baby.bgTint);
    this.babyBirthDate.set(baby.birthDate || '');
    this.babyWeightGrams.set(baby.weightGrams ? String(baby.weightGrams) : '');
    this.activeSheet.set('baby');
  }

  openAddBaby(): void {
    const current = this.draftBabies();
    if (current.length >= MAX_BABIES_COUNT) return;

    const usedColors = new Set(current.map((b) => b.accentColor));
    const palette =
      BABY_PALETTE.find((p) => !usedColors.has(p.accentColor)) ||
      BABY_PALETTE[current.length % BABY_PALETTE.length];

    this.editingBabyIndex.set(null);
    this.babyName.set('');
    this.babyColor.set(palette.accentColor);
    this.babyBgTint.set(palette.bgTint);
    this.babyBirthDate.set('');
    this.babyWeightGrams.set('');
    this.activeSheet.set('baby');
  }

  selectBabyPalette(accentColor: string, bgTint: string): void {
    this.babyColor.set(accentColor);
    this.babyBgTint.set(bgTint);
  }

  submitBaby(): void {
    const name = this.babyName().trim();
    if (!name) return;

    const parsedGrams = Number(this.babyWeightGrams().trim());
    const weightGrams =
      !Number.isNaN(parsedGrams) &&
      parsedGrams >= MIN_WEIGHT_GRAMS &&
      parsedGrams <= MAX_WEIGHT_GRAMS
        ? Math.round(parsedGrams)
        : null;

    const idx = this.editingBabyIndex();
    const list = [...this.draftBabies()];

    if (idx !== null && list[idx]) {
      list[idx] = {
        ...list[idx],
        name,
        accentColor: this.babyColor(),
        bgTint: this.babyBgTint(),
        birthDate: this.babyBirthDate().trim() || null,
        weightGrams,
      };
    } else {
      list.push({
        name,
        accentColor: this.babyColor(),
        bgTint: this.babyBgTint(),
        birthDate: this.babyBirthDate().trim() || null,
        weightGrams,
      });
    }

    this.saveBabiesList.emit(list);
    this.closeSheet();
  }

  deleteEditingBaby(): void {
    const idx = this.editingBabyIndex();
    const list = this.draftBabies();
    const baby = idx !== null ? list[idx] : null;
    if (idx === null || !baby || list.length <= 1) return;

    this.requestDeleteBaby.emit({
      baby,
      index: idx,
      onDeleted: () => this.closeSheet(),
    });
  }

  async shareApp(): Promise<void> {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Малыши — трекер кормлений',
          text: 'Удобный семейный трекер кормлений с ночным режимом и общей базой для мамы и папы 🍼',
          url: this.appUrl,
        });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return;
      }
    }
    await this.copyAppLink();
  }

  async copyAppLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.appUrl);
      this.notify.emit('Ссылка скопирована');
    } catch {
      this.notify.emit('Не удалось скопировать ссылку');
    }
  }

  openQrSheet(): void {
    this.activeSheet.set('qr');
  }

  openInstallSheet(): void {
    this.activeSheet.set('install');
  }

  openEditMember(member: FamilyMember): void {
    this.isNewMember.set(false);
    this.isOwnerMember.set(member.isCurrentUser);
    this.sheetEmail.set(member.email);

    const isPreset = (this.roles as readonly string[]).includes(member.role);
    this.sheetRole.set(isPreset ? member.role : '');
    this.customRole.set(isPreset ? '' : member.role);
    this.activeSheet.set('member');
  }

  openAddMember(): void {
    this.isNewMember.set(true);
    this.isOwnerMember.set(false);
    this.sheetEmail.set('');
    this.sheetRole.set('');
    this.customRole.set('');
    this.activeSheet.set('member');
  }

  closeSheet(): void {
    this.activeSheet.set(null);
  }

  selectRole(role: string): void {
    this.sheetRole.set(role);
    this.customRole.set('');
  }

  onCustomRoleInput(value: string): void {
    this.customRole.set(value);
    this.sheetRole.set('');
  }

  submitMember(): void {
    const email = this.sheetEmail().trim().toLowerCase();
    const role = (this.customRole().trim() || this.sheetRole()).trim();
    if (!email || !role) return;

    this.saveMember.emit({ email, role, isNew: this.isNewMember() });
    this.closeSheet();
  }

  deleteMember(): void {
    const email = this.sheetEmail().trim().toLowerCase();
    if (!email || this.isOwnerMember()) return;

    const role = (this.customRole().trim() || this.sheetRole() || email).trim();
    this.requestDeleteMember.emit({
      email,
      role,
      onDeleted: () => this.closeSheet(),
    });
  }

  initialOf(text: string): string {
    return (text.trim()[0] || '?').toUpperCase();
  }
}
