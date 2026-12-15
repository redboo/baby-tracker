import { computed, Injectable, signal } from '@angular/core';
import type { RealtimeChannel, SupabaseClient, User } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';
import { BABY_PALETTE, BabyConfig, FeedingRecord } from '../models/feeding.model';

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  private supabaseInstance: SupabaseClient | null = null;
  private realtimeChannel: RealtimeChannel | null = null;

  readonly currentUser = signal<User | null>(null);
  readonly familyId = signal<string | null>(null);
  readonly babies = signal<BabyConfig[]>([]);
  readonly records = signal<FeedingRecord[]>([]);
  readonly isLoading = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly isAuthenticated = computed(() => !!this.currentUser());
  readonly needsOnboarding = computed(
    () => this.isAuthenticated() && !this.isLoading() && this.babies().length === 0,
  );

  constructor() {
    this.initAuth();
  }

  private async getClient(): Promise<SupabaseClient> {
    if (!this.supabaseInstance) {
      const { createClient } = await import('@supabase/supabase-js');
      this.supabaseInstance = createClient(environment.supabaseUrl, environment.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
    }
    return this.supabaseInstance;
  }

  private async initAuth(): Promise<void> {
    const supabase = await this.getClient();
    const { data } = await supabase.auth.getSession();
    if (data.session?.user) {
      await this.handleUserSignedIn(data.session.user);
    }

    supabase.auth.onAuthStateChange(async (event, session) => {
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
        if (this.currentUser()?.id !== session.user.id) {
          await this.handleUserSignedIn(session.user);
        }
      } else if (event === 'SIGNED_OUT') {
        this.currentUser.set(null);
        this.familyId.set(null);
        this.babies.set([]);
        this.records.set([]);
        this.unsubscribeRealtime();
      }
    });
  }

  async login(): Promise<void> {
    this.error.set(null);
    const supabase = await this.getClient();
    const redirectTo = window.location.origin + window.location.pathname;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });
    if (error) {
      this.error.set('Не удалось открыть вход через Google: ' + error.message);
    }
  }

  async logout(): Promise<void> {
    const supabase = await this.getClient();
    await supabase.auth.signOut();
  }

  private async handleUserSignedIn(user: User): Promise<void> {
    this.currentUser.set(user);
    this.isLoading.set(true);
    this.error.set(null);

    try {
      const supabase = await this.getClient();
      const { data: activeFamilyId, error: rpcErr } = await supabase.rpc('get_or_create_family');

      if (rpcErr) throw rpcErr;
      if (!activeFamilyId) throw new Error('Не удалось получить ID семьи');

      this.familyId.set(activeFamilyId);
      await Promise.all([this.loadBabies(), this.loadRecords()]);
      await this.subscribeRealtime(activeFamilyId);
    } catch (err: any) {
      this.error.set('Ошибка подключения к базе: ' + (err?.message || 'неизвестная ошибка'));
    } finally {
      this.isLoading.set(false);
    }
  }

  async loadBabies(): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const supabase = await this.getClient();
    const { data, error } = await supabase
      .from('babies')
      .select('id, name, accent_color, bg_tint')
      .eq('family_id', fId)
      .order('sort_order', { ascending: true });

    if (error) {
      this.error.set('Ошибка загрузки списка детей');
      return;
    }

    this.babies.set(
      (data || []).map((b) => ({
        id: b.id,
        name: b.name,
        accentColor: b.accent_color,
        bgTint: b.bg_tint,
      })),
    );
  }

  async saveBabies(names: string[]): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const cleanNames = names
      .map((n) => n.trim())
      .filter((n) => n.length > 0)
      .slice(0, 5);
    this.isLoading.set(true);

    try {
      const supabase = await this.getClient();
      await supabase.from('babies').delete().eq('family_id', fId);

      const rows = cleanNames.map((name, idx) => {
        const palette = BABY_PALETTE[idx % BABY_PALETTE.length];
        return {
          id: 'baby_' + (idx + 1) + '_' + fId.slice(0, 8),
          family_id: fId,
          name,
          accent_color: palette.accentColor,
          bg_tint: palette.bgTint,
          sort_order: idx,
        };
      });

      if (rows.length > 0) {
        const { error } = await supabase.from('babies').insert(rows);
        if (error) throw error;
      }

      await this.loadBabies();
    } finally {
      this.isLoading.set(false);
    }
  }

  async shareWithParent(parentEmail: string): Promise<void> {
    const fId = this.familyId();
    const email = parentEmail.trim().toLowerCase();
    if (!fId || !email) return;

    const supabase = await this.getClient();
    const { error } = await supabase
      .from('family_members')
      .upsert({ family_id: fId, email, role: 'parent' }, { onConflict: 'family_id,email' });

    if (error) throw error;
  }

  async loadRecords(): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const supabase = await this.getClient();
    const { data, error } = await supabase
      .from('feedings')
      .select('id, baby_id, baby_name, volume_ml, fed_at, created_by_email')
      .eq('family_id', fId)
      .order('fed_at', { ascending: false })
      .limit(200);

    if (error) return;

    this.records.set(
      (data || []).map((row) => {
        const d = new Date(row.fed_at);
        return {
          id: row.id,
          timestamp: row.fed_at,
          dateDisplay: d.toLocaleDateString('ru-RU'),
          timeDisplay: d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
          babyId: row.baby_id,
          babyName: row.baby_name,
          volumeMl: row.volume_ml,
          createdByEmail: row.created_by_email,
        };
      }),
    );
  }

  async addFeeding(baby: BabyConfig, date: Date, volumeMl: number): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    this.isLoading.set(true);
    try {
      const supabase = await this.getClient();
      const email = (this.currentUser()?.email || '').toLowerCase().trim() || null;
      const { error } = await supabase.from('feedings').insert({
        family_id: fId,
        baby_id: baby.id,
        baby_name: baby.name,
        volume_ml: volumeMl,
        fed_at: date.toISOString(),
        created_by_email: email,
      });
      if (error) throw error;
      await this.loadRecords();
    } finally {
      this.isLoading.set(false);
    }
  }

  async deleteRecord(id: string): Promise<void> {
    this.isLoading.set(true);
    try {
      const supabase = await this.getClient();
      const { error } = await supabase.from('feedings').delete().eq('id', id);
      if (error) throw error;
      await this.loadRecords();
    } finally {
      this.isLoading.set(false);
    }
  }

  private async subscribeRealtime(fId: string): Promise<void> {
    this.unsubscribeRealtime();
    const supabase = await this.getClient();
    this.realtimeChannel = supabase
      .channel('family-' + fId)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'feedings', filter: `family_id=eq.${fId}` },
        () => this.loadRecords(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'babies', filter: `family_id=eq.${fId}` },
        () => this.loadBabies(),
      )
      .subscribe();
  }

  private unsubscribeRealtime(): void {
    if (this.realtimeChannel && this.supabaseInstance) {
      this.supabaseInstance.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  }
}
