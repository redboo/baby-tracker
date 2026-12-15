import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-settings-tab',
  imports: [FormsModule, MatButtonModule, MatIconModule],
  templateUrl: './settings-tab.html',
  styleUrl: './settings-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsTab {
  readonly draftNames = input.required<string[]>();
  readonly partnerEmail = input.required<string>();
  readonly isLoading = input.required<boolean>();
  readonly needsOnboarding = input.required<boolean>();

  readonly nameChange = output<{ index: number; value: string }>();
  readonly addChild = output<void>();
  readonly removeChild = output<number>();
  readonly saveBabies = output<void>();
  readonly partnerEmailChange = output<string>();
  readonly invitePartner = output<void>();
  readonly backToDashboard = output<void>();
  readonly logout = output<void>();
}
