import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-login-screen',
  imports: [MatIconModule],
  templateUrl: './login-screen.html',
  styleUrl: './login-screen.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginScreen {
  readonly login = output<void>();
}
