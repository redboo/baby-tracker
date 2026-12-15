import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { BABY_PALETTE, BabyConfig, FeedingRecord } from '../models/feeding.model';

declare const google: any;

const SPREADSHEET_TITLE = 'BabyTracker_Family_DB';
const FEEDINGS_SHEET = 'Feedings';
const SETTINGS_SHEET = 'Settings';

const G_API = 'https://www.googleapis.com';
const SCOPES = [
  [G_API, 'auth', 'drive.readonly'].join('/'),
  [G_API, 'auth', 'spreadsheets'].join('/'),
  'email',
].join(' ');

const DRIVE_FILES_API = [G_API, 'drive', 'v3', 'files'].join('/');
const SHEETS_API = ['https://sheets.googleapis.com', 'v4', 'spreadsheets'].join('/');
const USERINFO_API = [G_API, 'oauth2', 'v3', 'userinfo'].join('/');

@Injectable({ providedIn: 'root' })
export class GoogleSheetsService {
  private readonly http = inject(HttpClient);
  private tokenClient: any;
  private refreshPromise: Promise<boolean> | null = null;

  readonly accessToken = signal<string | null>(localStorage.getItem('bt_token'));
  readonly userEmail = signal<string>(localStorage.getItem('bt_email') || '');
  readonly spreadsheetId = signal<string | null>(localStorage.getItem('bt_sheet_id'));

  readonly babies = signal<BabyConfig[]>(this.loadCachedBabies());
  readonly records = signal<FeedingRecord[]>([]);
  readonly isLoading = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly isAuthenticated = computed(() => !!this.accessToken());
  readonly needsOnboarding = computed(
    () => this.isAuthenticated() && !this.isLoading() && this.babies().length === 0,
  );

  constructor() {
    this.initGoogleClient();
    if (this.accessToken()) {
      this.bootstrapDatabase();
    }
  }

  private loadCachedBabies(): BabyConfig[] {
    try {
      const raw = localStorage.getItem('bt_babies');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  private initGoogleClient(): void {
    const checkInterval = setInterval(() => {
      if (typeof google !== 'undefined' && google.accounts?.oauth2) {
        clearInterval(checkInterval);
        this.tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: environment.googleClientId,
          scope: SCOPES,
          callback: async (response: any) => {
            if (response.error) {
              this.error.set('Нужно обновить вход в Google');
              return;
            }
            this.error.set(null);
            this.accessToken.set(response.access_token);
            localStorage.setItem('bt_token', response.access_token);
            if (!this.userEmail()) {
              await this.fetchUserEmail();
            }
            await this.bootstrapDatabase();
          },
        });
      }
    }, 100);
  }

  silentRefreshToken(): Promise<boolean> {
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = new Promise<boolean>((resolve) => {
      if (!this.tokenClient) {
        this.refreshPromise = null;
        resolve(false);
        return;
      }

      const originalCallback = this.tokenClient.callback;
      const timeout = setTimeout(() => {
        this.tokenClient.callback = originalCallback;
        this.refreshPromise = null;
        resolve(false);
      }, 6000);

      this.tokenClient.callback = (response: any) => {
        clearTimeout(timeout);
        this.tokenClient.callback = originalCallback;
        this.refreshPromise = null;

        if (response?.access_token) {
          this.error.set(null);
          this.accessToken.set(response.access_token);
          localStorage.setItem('bt_token', response.access_token);
          resolve(true);
        } else {
          resolve(false);
        }
      };

      this.tokenClient.requestAccessToken({
        prompt: '',
        login_hint: this.userEmail() || undefined,
      });
    });

    return this.refreshPromise;
  }

  login(): void {
    this.error.set(null);
    if (this.tokenClient) {
      this.tokenClient.requestAccessToken({ prompt: 'consent' });
    } else {
      this.error.set('Скрипт Google ещё загружается, попробуйте через секунду');
    }
  }

  logout(): void {
    this.accessToken.set(null);
    this.spreadsheetId.set(null);
    this.babies.set([]);
    this.records.set([]);
    localStorage.removeItem('bt_token');
    localStorage.removeItem('bt_sheet_id');
    localStorage.removeItem('bt_email');
    localStorage.removeItem('bt_babies');
  }

  private get headers(): HttpHeaders {
    return new HttpHeaders({
      Authorization: 'Bearer ' + this.accessToken(),
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
    });
  }

  private async fetchUserEmail(): Promise<void> {
    try {
      const info: any = await firstValueFrom(
        this.http.get(USERINFO_API, { headers: this.headers }),
      );
      if (info?.email) {
        this.userEmail.set(info.email);
        localStorage.setItem('bt_email', info.email);
      }
    } catch {
      // Игнорируем, если email не вернулся
    }
  }

  async bootstrapDatabase(): Promise<void> {
    this.isLoading.set(true);
    this.error.set(null);
    try {
      let sheetId = this.spreadsheetId();

      if (!sheetId) {
        const query = encodeURIComponent(
          `name='${SPREADSHEET_TITLE}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`,
        );
        const searchRes: any = await firstValueFrom(
          this.http.get(`${DRIVE_FILES_API}?q=${query}&fields=files(id,name)`, {
            headers: this.headers,
          }),
        );

        if (searchRes.files?.length > 0) {
          sheetId = searchRes.files[0].id;
        } else {
          sheetId = await this.createSpreadsheet();
        }
        this.spreadsheetId.set(sheetId);
        localStorage.setItem('bt_sheet_id', sheetId!);
      }

      await Promise.all([this.loadBabies(), this.loadRecords()]);
    } catch (err: any) {
      if (err?.status === 401) {
        const refreshed = await this.silentRefreshToken();
        if (refreshed) {
          await Promise.all([this.loadBabies(), this.loadRecords()]);
          return;
        }
        this.error.set('Сессия Google истекла — нажмите кнопку входа');
      } else {
        this.error.set('Не удалось подключиться к Google Таблице');
      }
    } finally {
      this.isLoading.set(false);
    }
  }

  private async createSpreadsheet(): Promise<string> {
    const body = {
      properties: { title: SPREADSHEET_TITLE },
      sheets: [
        { properties: { title: FEEDINGS_SHEET } },
        { properties: { title: SETTINGS_SHEET } },
      ],
    };
    const created: any = await firstValueFrom(
      this.http.post(SHEETS_API, body, { headers: this.headers }),
    );
    const id = created.spreadsheetId;

    const feedingsHeader = [
      ['TimestampISO', 'Дата', 'Время', 'ID', 'Ребенок', 'Объем (мл)', 'Родитель'],
    ];
    const settingsHeader = [['ID', 'Имя', 'AccentColor', 'BgTint']];

    await Promise.all([
      firstValueFrom(
        this.http.put(
          `${SHEETS_API}/${id}/values/${FEEDINGS_SHEET}!A1:G1?valueInputOption=USER_ENTERED`,
          { values: feedingsHeader },
          { headers: this.headers },
        ),
      ),
      firstValueFrom(
        this.http.put(
          `${SHEETS_API}/${id}/values/${SETTINGS_SHEET}!A1:D1?valueInputOption=USER_ENTERED`,
          { values: settingsHeader },
          { headers: this.headers },
        ),
      ),
    ]);

    return id;
  }

  async loadBabies(): Promise<void> {
    const id = this.spreadsheetId();
    if (!id) return;

    try {
      const res: any = await firstValueFrom(
        this.http.get(`${SHEETS_API}/${id}/values/${SETTINGS_SHEET}!A2:D`, {
          headers: this.headers,
        }),
      );
      const rows: string[][] = res.values || [];
      const loaded: BabyConfig[] = rows
        .filter((r) => !!r[0] && !!r[1])
        .map((r, idx) => {
          const palette = BABY_PALETTE[idx % BABY_PALETTE.length];
          return {
            id: r[0],
            name: r[1],
            accentColor: r[2] || palette.accentColor,
            bgTint: r[3] || palette.bgTint,
          };
        });

      this.babies.set(loaded);
      localStorage.setItem('bt_babies', JSON.stringify(loaded));
    } catch {
      // Если лист Settings пуст или ещё не заполнен
    }
  }

  async saveBabies(names: string[]): Promise<void> {
    const id = this.spreadsheetId();
    if (!id) return;

    const cleanNames = names.map((n) => n.trim()).filter((n) => n.length > 0);
    if (cleanNames.length === 0) return;

    this.isLoading.set(true);
    try {
      const configs: BabyConfig[] = cleanNames.map((name, idx) => {
        const palette = BABY_PALETTE[idx % BABY_PALETTE.length];
        return {
          id: `baby_${idx + 1}_${Date.now()}`,
          name,
          accentColor: palette.accentColor,
          bgTint: palette.bgTint,
        };
      });

      const rows = configs.map((b) => [b.id, b.name, b.accentColor, b.bgTint]);

      await firstValueFrom(
        this.http.post(
          `${SHEETS_API}/${id}/values/${SETTINGS_SHEET}!A2:D20:clear`,
          {},
          { headers: this.headers },
        ),
      );

      await firstValueFrom(
        this.http.put(
          `${SHEETS_API}/${id}/values/${SETTINGS_SHEET}!A2:D${rows.length + 1}?valueInputOption=USER_ENTERED`,
          { values: rows },
          { headers: this.headers },
        ),
      );

      this.babies.set(configs);
      localStorage.setItem('bt_babies', JSON.stringify(configs));
    } finally {
      this.isLoading.set(false);
    }
  }

  async loadRecords(): Promise<void> {
    const id = this.spreadsheetId();
    if (!id) return;

    const url = SHEETS_API + '/' + id + '/values/' + FEEDINGS_SHEET + '!A2:G';

    try {
      const res: any = await firstValueFrom(this.http.get(url, { headers: this.headers }));
      this.applyParsedRecords(res.values || []);
    } catch (err: any) {
      if (err?.status === 401) {
        const refreshed = await this.silentRefreshToken();
        if (refreshed) {
          const retryRes: any = await firstValueFrom(this.http.get(url, { headers: this.headers }));
          this.applyParsedRecords(retryRes.values || []);
        } else {
          this.error.set('Сессия истекла — нажмите «Обновить» или войдите снова');
        }
      }
    }
  }

  private applyParsedRecords(rows: string[][]): void {
    const parsed: FeedingRecord[] = rows
      .map((row, idx) => ({
        rowIndex: idx + 2,
        timestamp: row[0] || '',
        dateDisplay: row[1] || '',
        timeDisplay: row[2] || '',
        babyId: row[3] || '',
        babyName: row[4] || '',
        volumeMl: Number(row[5]) || 0,
        parentEmail: row[6] || '',
      }))
      .filter((r) => !!r.timestamp)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    this.records.set(parsed);
  }

  async addFeeding(baby: BabyConfig, date: Date, volumeMl: number): Promise<void> {
    const id = this.spreadsheetId();
    if (!id) return;

    this.isLoading.set(true);
    try {
      const dateDisplay = date.toLocaleDateString('ru-RU');
      const timeDisplay = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      const row = [
        [
          date.toISOString(),
          dateDisplay,
          timeDisplay,
          baby.id,
          baby.name,
          volumeMl,
          this.userEmail(),
        ],
      ];
      const appendUrl =
        SHEETS_API +
        '/' +
        id +
        '/values/' +
        FEEDINGS_SHEET +
        '!A:G:append?valueInputOption=USER_ENTERED';

      try {
        await firstValueFrom(this.http.post(appendUrl, { values: row }, { headers: this.headers }));
      } catch (err: any) {
        if (err?.status === 401 && (await this.silentRefreshToken())) {
          await firstValueFrom(
            this.http.post(appendUrl, { values: row }, { headers: this.headers }),
          );
        } else {
          throw err;
        }
      }
      await this.loadRecords();
    } finally {
      this.isLoading.set(false);
    }
  }

  async deleteRecord(rowIndex: number): Promise<void> {
    const id = this.spreadsheetId();
    if (!id) return;

    this.isLoading.set(true);
    try {
      const clearUrl =
        SHEETS_API +
        '/' +
        id +
        '/values/' +
        FEEDINGS_SHEET +
        '!A' +
        rowIndex +
        ':G' +
        rowIndex +
        ':clear';

      try {
        await firstValueFrom(this.http.post(clearUrl, {}, { headers: this.headers }));
      } catch (err: any) {
        if (err?.status === 401 && (await this.silentRefreshToken())) {
          await firstValueFrom(this.http.post(clearUrl, {}, { headers: this.headers }));
        } else {
          throw err;
        }
      }
      await this.loadRecords();
    } finally {
      this.isLoading.set(false);
    }
  }

  async shareWithParent(email: string): Promise<void> {
    const id = this.spreadsheetId();
    if (!id || !email.trim()) return;

    const url = DRIVE_FILES_API + '/' + id + '/permissions';
    await firstValueFrom(
      this.http.post(
        url,
        { type: 'user', role: 'writer', emailAddress: email.trim() },
        { headers: this.headers },
      ),
    );
  }
}
