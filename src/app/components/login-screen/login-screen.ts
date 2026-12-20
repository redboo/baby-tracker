import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { AppIcon } from '../icon/icon';

@Component({
  selector: 'app-login-screen',
  imports: [AppIcon],
  templateUrl: './login-screen.html',
  styleUrl: './login-screen.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginScreen {
  readonly login = output<void>();
}
