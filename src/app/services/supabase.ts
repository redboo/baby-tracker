import { computed, Injectable, signal } from '@angular/core';
import {
  createClient,
  type RealtimeChannel,
  type SupabaseClient,
  type User,
} from '@supabase/supabase-js';
import { environment } from '../../environments/environment';
import {
  BABY_PALETTE,
  BabyConfig,
  DEFAULT_FEEDING_INTERVAL_HOURS,
  DraftBaby,
  FamilyMember,
  FeedingRecord,
} from '../models/feeding.model';

const MAX_BABIES = 5;
const RECORDS_LIMIT = 200;
const BABIES_COUNT_KEY = 'baby_tracker_babies_count';
const SYNC_COOLDOWN_MS = 10_000;
const REALTIME_DELAY_MS = 2_500;

@Injectable({ providedIn: 'root' })
export class SupabaseStore {
  private client: SupabaseClient | null = null;
  private channel: RealtimeChannel | null = null;
  private realtimeTimer?: ReturnType<typeof setTimeout>;
  private signInTask: Promise<void> | null = null;
  private lastSyncAt = 0;

  readonly currentUser = signal<User | null>(null);
  readonly familyId = signal<string | null>(null);
  readonly feedingIntervalHours = signal<number>(DEFAULT_FEEDING_INTERVAL_HOURS);
  readonly babies = signal<BabyConfig[]>([]);
  readonly skeletonSlots = signal<number[]>(this.readSkeletonSlots());
  readonly records = signal<FeedingRecord[]>([]);
  readonly members = signal<FamilyMember[]>([]);
  readonly isAuthReady = signal<boolean>(false);
  readonly isLoading = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly isAuthenticated = computed(() => !!this.currentUser());
  readonly hasLoadedOnce = signal<boolean>(false);
  readonly needsOnboarding = computed(
    () =>
      this.isAuthenticated() &&
      this.hasLoadedOnce() &&
      !this.isLoading() &&
      this.babies().length === 0,
  );

  constructor() {
    this.initAuth();
  }

  private async db(): Promise<SupabaseClient> {
    if (!this.client) {
      this.client = createClient(environment.supabaseUrl, environment.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
    }
    return this.client;
  }

  private async from(table: string) {
    return (await this.db()).from(table);
  }

  private async withLoading<T>(task: () => Promise<T>): Promise<T> {
    this.isLoading.set(true);
    try {
      return await task();
    } finally {
      this.isLoading.set(false);
    }
  }

  private async initAuth(): Promise<void> {
    try {
      const supabase = await this.db();

      supabase.auth.onAuthStateChange((event, session) => {
        if (
          (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') &&
          session?.user
        ) {
          const user = session.user;
          this.currentUser.set(user);
          setTimeout(() => void this.handleUserSession(user), 0);
        } else if (event === 'SIGNED_OUT') {
          this.resetState();
        }
        this.isAuthReady.set(true);
      });
    } catch {
      this.isAuthReady.set(true);
    }
  }

  private async handleUserSession(user: User): Promise<void> {
    if (this.currentUser()?.id === user.id && this.familyId()) {
      this.currentUser.set(user);
      return;
    }

    if (this.signInTask) {
      return this.signInTask;
    }

    this.signInTask = this.onSignIn(user).finally(() => {
      this.signInTask = null;
    });

    return this.signInTask;
  }

  private resetState(): void {
    clearTimeout(this.realtimeTimer);
    this.currentUser.set(null);
    this.familyId.set(null);
    this.lastSyncAt = 0;
    this.hasLoadedOnce.set(false);
    this.feedingIntervalHours.set(DEFAULT_FEEDING_INTERVAL_HOURS);
    this.babies.set([]);
    this.records.set([]);
    this.members.set([]);
    this.syncBabiesCount(1);
    if (this.channel && this.client) {
      this.client.removeChannel(this.channel);
      this.channel = null;
    }
  }

  async login(): Promise<void> {
    this.error.set(null);
    const supabase = await this.db();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + window.location.pathname },
    });
    if (error) this.error.set('Не удалось открыть вход через Google: ' + error.message);
  }

  async logout(): Promise<void> {
    const supabase = await this.db();
    await supabase.auth.signOut();
  }

  private async onSignIn(user: User): Promise<void> {
    this.currentUser.set(user);
    this.error.set(null);

    await this.withLoading(async () => {
      try {
        const cacheKey = `baby_tracker_family_${user.id}`;
        let fId = localStorage.getItem(cacheKey);

        if (!fId) {
          const supabase = await this.db();
          const { data, error } = await supabase.rpc('get_or_create_family');
          if (error || !data) throw error || new Error('Не удалось получить ID семьи');
          fId = String(data);
          localStorage.setItem(cacheKey, fId);
        }

        this.familyId.set(fId);
        await this.syncAll(true);
        void this.subscribeRealtime(fId);
      } catch (err: unknown) {
        localStorage.removeItem(`baby_tracker_family_${user.id}`);
        const msg = err instanceof Error ? err.message : 'неизвестная ошибка';
        this.error.set(`Ошибка подключения к базе: ${msg}`);
      } finally {
        this.hasLoadedOnce.set(true);
      }
    });
  }

  private scheduleRealtime(fId: string): void {
    clearTimeout(this.realtimeTimer);
    this.realtimeTimer = setTimeout(() => {
      if (this.familyId() === fId) {
        void this.subscribeRealtime(fId);
      }
    }, REALTIME_DELAY_MS);
  }

  async syncAll(force = false): Promise<void> {
    if (!this.familyId()) return;
    const now = Date.now();
    if (!force && now - this.lastSyncAt < SYNC_COOLDOWN_MS) return;

    this.lastSyncAt = now;
    await Promise.all([
      this.loadFamilySettings(),
      this.loadBabies(),
      this.loadRecords(),
      this.loadMembers(),
    ]);
  }

  async loadFamilySettings(): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const query = await this.from('families');
    const { data } = await query.select('feeding_interval_hours').eq('id', fId).single();

    if (data?.feeding_interval_hours) {
      this.feedingIntervalHours.set(Number(data.feeding_interval_hours));
    }
  }

  async saveFeedingInterval(hours: number): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const prev = this.feedingIntervalHours();
    this.feedingIntervalHours.set(hours);

    const query = await this.from('families');
    const { error } = await query.update({ feeding_interval_hours: hours }).eq('id', fId);

    if (error) {
      this.feedingIntervalHours.set(prev);
      this.error.set('Не удалось сохранить интервал кормления');
      throw error;
    }

    void this.broadcastChange('settings');
  }

  async loadBabies(): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const query = await this.from('babies');
    const { data, error } = await query
      .select('id, name, accent_color, bg_tint, birth_date, weight_grams')
      .eq('family_id', fId)
      .order('sort_order', { ascending: true });

    if (error) {
      this.error.set('Ошибка загрузки списка детей');
      return;
    }

    const mapped = (data || []).map((row, idx) => this.mapBaby(row, idx));
    this.babies.set(mapped);
    this.syncBabiesCount(mapped.length);
  }

  async saveBabies(drafts: DraftBaby[]): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const rows = drafts
      .map((d) => ({ ...d, name: d.name.trim() }))
      .filter((d) => d.name.length > 0)
      .slice(0, MAX_BABIES)
      .map((item, idx) => ({
        id: item.id || `baby_${Date.now()}_${idx}_${fId.slice(0, 6)}`,
        family_id: fId,
        name: item.name,
        accent_color: item.accentColor,
        bg_tint: item.bgTint,
        sort_order: idx,
        birth_date: item.birthDate || null,
        weight_grams: item.weightGrams || null,
      }));

    await this.withLoading(async () => {
      const keptIds = new Set(rows.map((r) => r.id));
      const removedIds = this.babies()
        .map((b) => b.id)
        .filter((id) => !keptIds.has(id));

      if (removedIds.length > 0) {
        const delQuery = await this.from('babies');
        const { error } = await delQuery.delete().eq('family_id', fId).in('id', removedIds);
        if (error) throw error;
      }

      if (rows.length > 0) {
        const upsertQuery = await this.from('babies');
        const { error } = await upsertQuery.upsert(rows, { onConflict: 'id' });
        if (error) throw error;
      }

      await this.loadBabies();
      void this.broadcastChange('feedings');
    });
  }

  async loadMembers(): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const query = await this.from('family_members');
    const { data, error } = await query.select('email, role').eq('family_id', fId);
    if (error) return;

    const me = this.normalizedUserEmail();
    const activeEmails = new Set(
      this.records()
        .map((r) => (r.createdByEmail || '').toLowerCase().trim())
        .filter(Boolean),
    );

    const list: FamilyMember[] = (data || []).map((row) => {
      const email = (row.email || '').toLowerCase().trim();
      const isMe = email === me;
      return {
        email,
        role: row.role && row.role !== 'parent' ? row.role : isMe ? 'Папа' : 'Мама',
        isCurrentUser: isMe,
        hasRecords: isMe || activeEmails.has(email),
      };
    });

    if (me && !list.some((m) => m.isCurrentUser)) {
      list.unshift({
        email: me,
        role: localStorage.getItem('baby_tracker_role') || 'Папа',
        isCurrentUser: true,
        hasRecords: true,
      });
    }

    this.members.set(list);
  }

  async saveMemberRole(email: string, role: string): Promise<void> {
    const fId = this.familyId();
    const cleanEmail = email.trim().toLowerCase();
    if (!fId || !cleanEmail) return;

    const query = await this.from('family_members');
    const { error } = await query.upsert(
      { family_id: fId, email: cleanEmail, role: role.trim() || 'Близкий' },
      { onConflict: 'family_id,email' },
    );

    if (error) throw error;
    await this.loadMembers();
  }

  async removeMember(email: string): Promise<void> {
    const fId = this.familyId();
    const cleanEmail = email.trim().toLowerCase();
    if (!fId || !cleanEmail) return;

    const query = await this.from('family_members');
    const { error } = await query.delete().eq('family_id', fId).eq('email', cleanEmail);

    if (error) throw error;
    await this.loadMembers();
  }

  async loadRecords(): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const query = await this.from('feedings');
    const { data, error } = await query
      .select('id, baby_id, baby_name, volume_ml, fed_at, created_by_email')
      .eq('family_id', fId)
      .order('fed_at', { ascending: false })
      .limit(RECORDS_LIMIT);

    if (error) return;
    this.records.set((data || []).map((row) => this.mapRecord(row)));
  }

  async addFeeding(baby: BabyConfig, date: Date, volumeMl: number): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    await this.withLoading(async () => {
      const query = await this.from('feedings');
      const { error } = await query.insert({
        family_id: fId,
        baby_id: baby.id,
        baby_name: baby.name,
        volume_ml: volumeMl,
        fed_at: date.toISOString(),
        created_by_email: this.normalizedUserEmail() || null,
      });
      if (error) throw error;
      await this.loadRecords();
      void this.broadcastChange('feedings');
    });
  }

  async deleteRecord(id: string): Promise<void> {
    await this.withLoading(async () => {
      const query = await this.from('feedings');
      const { error } = await query.delete().eq('id', id);
      if (error) throw error;
      await this.loadRecords();
      void this.broadcastChange('feedings');
    });
  }

  async updateRecordVolume(recordId: string, volumeMl: number): Promise<void> {
    const query = await this.from('feedings');
    const { error } = await query.update({ volume_ml: volumeMl }).eq('id', recordId);

    if (error) {
      this.error.set('Не удалось обновить объём');
      throw error;
    }
    this.records.update((list) => list.map((r) => (r.id === recordId ? { ...r, volumeMl } : r)));
    void this.broadcastChange('feedings');
  }

  private readSkeletonSlots(): number[] {
    const count = Math.min(
      MAX_BABIES,
      Math.max(1, Number(localStorage.getItem(BABIES_COUNT_KEY)) || 1),
    );
    return Array.from({ length: count }, (_, i) => i);
  }

  private syncBabiesCount(count: number): void {
    const safeCount = Math.min(MAX_BABIES, Math.max(1, count || 1));
    localStorage.setItem(BABIES_COUNT_KEY, String(safeCount));
    this.skeletonSlots.set(Array.from({ length: safeCount }, (_, i) => i));
  }

  private normalizedUserEmail(): string {
    return (this.currentUser()?.email || '').toLowerCase().trim();
  }

  private mapBaby(row: any, idx: number): BabyConfig {
    const fb = BABY_PALETTE[idx % BABY_PALETTE.length];
    return {
      id: row.id,
      name: row.name,
      accentColor: row.accent_color || fb.accentColor,
      bgTint: row.bg_tint || fb.bgTint,
      birthDate: row.birth_date ?? null,
      weightGrams: row.weight_grams ?? null,
    };
  }

  private mapRecord(row: any): FeedingRecord {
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
  }

  async ensureRealtime(): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const state = (this.channel as { state?: string } | null)?.state;
    if (!this.channel || (state !== 'joined' && state !== 'joining')) {
      await this.subscribeRealtime(fId);
    }
  }
  private async broadcastChange(topic: 'feedings' | 'babies' | 'settings'): Promise<void> {
    if (!this.channel) return;
    await this.channel.send({
      type: 'broadcast',
      event: 'sync',
      payload: { topic, at: Date.now() },
    });
  }

  private async subscribeRealtime(fId: string): Promise<void> {
    if (this.channel && this.client) {
      await this.client.removeChannel(this.channel);
      this.channel = null;
    }

    const supabase = await this.db();
    this.channel = supabase
      .channel(`family-${fId}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'sync' }, ({ payload }) => {
        const topic = payload?.['topic'];
        if (topic === 'feedings') void this.loadRecords();
        else if (topic === 'babies') void this.loadBabies();
        else if (topic === 'settings') void this.loadFamilySettings();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'feedings' }, (payload) =>
        this.applyRealtimeFeeding(payload),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'babies' },
        () => void this.loadBabies(),
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'families' },
        () => void this.loadFamilySettings(),
      )
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          this.scheduleRealtime(fId);
        }
      });
  }

  private applyRealtimeFeeding(payload: { eventType: string; new: any; old: any }): void {
    const fId = this.familyId();
    if (payload.eventType === 'INSERT' && payload.new) {
      if (fId && payload.new.family_id && payload.new.family_id !== fId) return;
      const incoming = this.mapRecord(payload.new);
      this.records.update((list) =>
        list.some((r) => r.id === incoming.id)
          ? list
          : [incoming, ...list].sort(
              (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
            ),
      );
    } else if (payload.eventType === 'UPDATE' && payload.new) {
      const updated = this.mapRecord(payload.new);
      this.records.update((list) => list.map((r) => (r.id === updated.id ? updated : r)));
    } else if (payload.eventType === 'DELETE' && payload.old?.id) {
      this.records.update((list) => list.filter((r) => r.id !== payload.old.id));
    }
  }
}
