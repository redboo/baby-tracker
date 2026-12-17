import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy,
  Component,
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
import { DraftBaby, FamilyMember } from '../../models/feeding.model';

export const ROLES = [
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
];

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
  readonly isLoading = input.required<boolean>();
  readonly needsOnboarding = input<boolean>(false);

  readonly appVersion = pkg.version;
  readonly appUrl = ['https:/', 'redboo.github.io', 'baby-tracker', ''].join('/');
  readonly githubUrl = ['https:/', 'github.com', 'redboo', 'baby-tracker'].join('/');
  readonly authorUrl = ['https:/', 'vk.ru', 'redboodha'].join('/');
  readonly roles = ROLES;

  readonly sheetOpen = signal<boolean>(false);
  readonly qrSheetOpen = signal<boolean>(false);
  readonly installSheetOpen = signal<boolean>(false);
  readonly installOs = signal<'ios' | 'android'>(
    /android/i.test(navigator.userAgent) ? 'android' : 'ios',
  );
  readonly qrSvg = signal<SafeHtml>('');
  readonly isNewMember = signal<boolean>(false);
  readonly isOwnerMember = signal<boolean>(false);
  readonly sheetEmail = signal<string>('');
  readonly sheetRole = signal<string>('');
  readonly customRole = signal<string>('');

  readonly nameChange = output<{ index: number; value: string }>();
  readonly reorderBabies = output<DraftBaby[]>();
  readonly addChild = output<void>();
  readonly removeChild = output<number>();
  readonly saveBabies = output<void>();
  readonly saveMember = output<{ email: string; role: string; isNew: boolean }>();
  readonly removeMember = output<string>();
  readonly logout = output<void>();
  readonly notify = output<string>();

  readonly colorChange = output<number>();

  async ngOnInit(): Promise<void> {
    try {
      const svgString = await QRCode.toString(this.appUrl, {
        type: 'svg',
        margin: 1,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      });
      this.qrSvg.set(this.sanitizer.bypassSecurityTrustHtml(svgString));
    } catch {
      // Игнорируем ошибку генерации SVG
    }
  }

  inputVal(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  onDropBaby(event: CdkDragDrop<DraftBaby[]>): void {
    const list = [...this.draftBabies()];
    moveItemInArray(list, event.previousIndex, event.currentIndex);
    this.reorderBabies.emit(list);
  }

  async shareApp(): Promise<void> {
    const shareData: ShareData = {
      title: 'Малыши — трекер кормлений',
      text: 'Удобный семейный трекер кормлений с ночным режимом и общей базой для мамы и папы 🍼',
      url: this.appUrl,
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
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
    this.qrSheetOpen.set(true);
  }

  closeQrSheet(): void {
    this.qrSheetOpen.set(false);
  }

  openInstallSheet(): void {
    this.installSheetOpen.set(true);
  }

  closeInstallSheet(): void {
    this.installSheetOpen.set(false);
  }

  openEditMember(member: FamilyMember): void {
    this.isNewMember.set(false);
    this.isOwnerMember.set(member.isCurrentUser);
    this.sheetEmail.set(member.email);
    if (this.roles.includes(member.role)) {
      this.sheetRole.set(member.role);
      this.customRole.set('');
    } else {
      this.sheetRole.set('');
      this.customRole.set(member.role);
    }
    this.sheetOpen.set(true);
  }

  openAddMember(): void {
    this.isNewMember.set(true);
    this.isOwnerMember.set(false);
    this.sheetEmail.set('');
    this.sheetRole.set('');
    this.customRole.set('');
    this.sheetOpen.set(true);
  }

  closeSheet(): void {
    this.sheetOpen.set(false);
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
    this.removeMember.emit(email);
    this.closeSheet();
  }

  initialOf(text: string): string {
    return (text.trim()[0] || '?').toUpperCase();
  }
}
