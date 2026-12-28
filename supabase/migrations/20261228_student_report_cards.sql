-- ============================================================================
-- Amelina Student Report Card Feature
-- Migration: 20261228_student_report_cards.sql
-- Target Supabase project: yutnoyupoxlmxrcoqfui
--
-- Scope: Report Card feature ONLY (overall performance percentage 0-100 +
--        free-text remarks; strictly NO marks, grades, or subjects).
--
-- Idempotent: Safe to re-run in the Supabase SQL Editor.
--
-- SCHEMA ASSUMPTIONS EVIDENCED FROM CLIENT CODEBASE:
--   1. Auth RPCs (salted SHA-256 PINs — NOT bcrypt/extensions.crypt!):
--      - `src/services/authService.ts:51` states SQL hashes PINs with salted SHA-256.
--      - `src/services/authService.ts:304` calls `verify_teacher_pin_by_id(p_teacher_id, p_pin)`
--        returning `out_success, out_reason, out_teacher_id, out_school_id, out_teacher_name, ...`.
--      - `src/services/parentService.ts:350` calls `verify_parent_pin_by_id(p_parent_id, p_pin)`
--        returning `out_success, out_reason, out_parent_id, out_school_id, ...`.
--      -> This migration calls those EXISTING RPCs inside `_rc_verify_teacher` /
--         `_rc_verify_parent` so it reuses live hashing, lockouts, and active checks.
--   2. Core tables/columns evidenced across `headService.ts`, `attendanceService.ts`,
--      `parentService.ts`, `chatService.ts`:
--      - `public.schools(id)`
--      - `public.classes(id, school_id, name, head_teacher_id)`
--      - `public.students(id, class_id, name)` (optional: `is_active`, `parent_id`)
--      - `public.teachers(id, school_id, name)` (optional: `is_active`, `class_id`)
--      - `public.parents(id, school_id)`
--   3. Optional tables guarded dynamically at runtime (will NOT crash if absent):
--      - `public.teacher_subjects(teacher_id, class_id)` (evidenced by `head_get_teacher_subjects`)
--      - `public.parent_students(student_id, parent_id)` (optional join table fallback)
--      - `public.parent_device_tokens` (evidenced by `register_parent_device_token` in
--        `src/services/parentService.ts:900`), with fallback check for `public.device_tokens`
--        and either `token` or `fcm_token` column.
--
-- ============================================================================
-- EDGE FUNCTION `api` (`supabase/functions/api/index.ts`) SNIPPETS TO PASTE
-- Note: The Edge Function source is NOT in this repo. Apply these 3 snippets
--       in the Supabase Dashboard -> Edge Functions -> `api` (or your backend repo).
-- ============================================================================
--
-- ----------------------------------------------------------------------------
-- SNIPPET A — Paste inside your `ALLOWED_RPCS` Set / array (top of `index.ts`):
--   (Do NOT add `get_head_student_report_cards` here — it is Head-only via Snippet B.)
-- ----------------------------------------------------------------------------
--   'save_student_report_card',
--   'get_student_report_cards_teacher',
--   'send_student_report_card',
--   'get_parent_report_cards',
--
-- ----------------------------------------------------------------------------
-- SNIPPET B — Paste inside your action switch/if handler (alongside other `head_*`
--   actions, using your existing Head session verifier + service-role `admin` client).
--   Request shape sent by `src/services/reportCardService.ts`:
--     { action: 'head_get_student_report_cards', args: { school_id, head_id, access_token, student_id } }
--   Response shape expected by `src/lib/supabase.ts`:
--     { data: { ok: true, student_id, student_name, class_name, report_cards: [...] }, error: null }
-- ----------------------------------------------------------------------------
--   case 'head_get_student_report_cards': {
--     const auth = await verifyHeadSession(args); // reuse existing head_id + school_id + access_token check
--     if (!auth?.ok) {
--       return new Response(
--         JSON.stringify({ data: null, error: { message: 'unauthorized' } }),
--         { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
--       );
--     }
--     const studentId = String(args?.student_id ?? '').trim();
--     if (!studentId) {
--       return new Response(
--         JSON.stringify({ data: { ok: false, error: 'missing_student_id' }, error: null }),
--         { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
--       );
--     }
--     const { data, error } = await admin.rpc('get_head_student_report_cards', {
--       p_school_id: auth.school_id,
--       p_student_id: studentId,
--     });
--     if (error) {
--       return new Response(
--         JSON.stringify({ data: null, error: { message: error.message, code: error.code } }),
--         { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
--       );
--     }
--     return new Response(
--       JSON.stringify({ data, error: null }),
--       { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
--     );
--   }
--
-- ----------------------------------------------------------------------------
-- SNIPPET C — Paste inside `action === 'rpc'` RIGHT AFTER `admin.rpc(name, args)`
--   succeeds and BEFORE returning `{ data, error: null }` to the client:
--   Dispatches FCM push notifications using your existing Firebase helper, then
--   strips `device_tokens` and `parent_ids` from the response sent to the client.
-- ----------------------------------------------------------------------------
--   if (name === 'send_student_report_card' && data && data.ok === true) {
--     const tokens: string[] = Array.isArray(data.device_tokens)
--       ? data.device_tokens.filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0)
--       : [];
--     const notif = data.notification ?? {};
--     if (tokens.length > 0 && notif.title && notif.body) {
--       try {
--         // Reuse your existing FCM HTTP v1 / sendPushToTokens helper here:
--         await sendFcmPushToTokens(tokens, {
--           title: String(notif.title),
--           body: String(notif.body),
--           data: {
--             type: 'report_card',
--             student_id: String(notif.student_id ?? ''),
--             report_card_id: String(notif.report_card_id ?? ''),
--           },
--         });
--       } catch (pushErr) {
--         console.error('Report card FCM push dispatch failed:', pushErr);
--         // Do not fail the already-committed report card send if push delivery fails.
--       }
--     }
--     // Never leak parent device tokens or internal parent IDs to teacher clients:
--     const { device_tokens: _tokens, parent_ids: _pids, ...safeData } = data;
--     return new Response(
--       JSON.stringify({ data: safeData, error: null }),
--       { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
--     );
--   }
--
-- ============================================================================
-- 0. PREFLIGHT SCHEMA CHECKS (fails early with clear messages before DDL)
-- ============================================================================

do $$
declare
  v_missing text[] := '{}'::text[];
  v_tbl text;
  v_req record;
  v_has_teacher_pin_rpc boolean := false;
  v_has_parent_pin_rpc boolean := false;
begin
  -- Ensure gen_random_uuid() is available (built into PG 13+; fallback to pgcrypto if needed)
  if not exists (select 1 from pg_proc where proname = 'gen_random_uuid') then
    begin
      create extension if not exists pgcrypto;
    exception when others then
      raise exception 'Missing gen_random_uuid() and could not enable pgcrypto: %', sqlerrm;
    end;
  end if;

  -- Check required core tables
  foreach v_tbl in array array['schools', 'classes', 'students', 'teachers', 'parents'] loop
    if to_regclass('public.' || v_tbl) is null then
      v_missing := array_append(v_missing, 'table public.' || v_tbl);
    end if;
  end loop;

  if cardinality(v_missing) > 0 then
    raise exception 'Report card migration aborted — missing required objects: %', array_to_string(v_missing, ', ');
  end if;

  -- Check required core columns
  for v_req in
    select * from (values
      ('schools',  'id'),
      ('classes',  'id'),
      ('classes',  'school_id'),
      ('classes',  'name'),
      ('classes',  'head_teacher_id'),
      ('students', 'id'),
      ('students', 'class_id'),
      ('students', 'name'),
      ('teachers', 'id'),
      ('teachers', 'school_id'),
      ('teachers', 'name'),
      ('parents',  'id'),
      ('parents',  'school_id')
    ) as req(table_name, column_name)
  loop
    if not exists (
      select 1
      from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = v_req.table_name
        and c.column_name = v_req.column_name
    ) then
      v_missing := array_append(v_missing, 'column public.' || v_req.table_name || '.' || v_req.column_name);
    end if;
  end loop;

  if cardinality(v_missing) > 0 then
    raise exception 'Report card migration aborted — missing required columns: %', array_to_string(v_missing, ', ');
  end if;

  -- Check existing PIN verification RPCs evidenced in authService.ts / parentService.ts
  select exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'verify_teacher_pin_by_id'
  ) into v_has_teacher_pin_rpc;

  select exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'verify_parent_pin_by_id'
  ) into v_has_parent_pin_rpc;

  if not v_has_teacher_pin_rpc then
    raise exception 'Report card migration aborted — missing required RPC public.verify_teacher_pin_by_id(p_teacher_id, p_pin). Verify existing teacher auth RPC name before re-running.';
  end if;

  if not v_has_parent_pin_rpc then
    raise exception 'Report card migration aborted — missing required RPC public.verify_parent_pin_by_id(p_parent_id, p_pin). Verify existing parent auth RPC name before re-running.';
  end if;

  -- Non-fatal notices for optional schema features the migration adapts to dynamically
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'students' and column_name = 'parent_id'
  ) and to_regclass('public.parent_students') is null then
    raise notice 'NOTICE: Neither public.students.parent_id nor public.parent_students was found. Update _rc_get_student_parent_ids() to match your student-parent link schema.';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'teachers' and column_name = 'class_id'
  ) then
    raise notice 'NOTICE: public.teachers.class_id not found — _rc_teacher_owns_student() will match classes.head_teacher_id (and teacher_subjects if present).';
  end if;

  if to_regclass('public.teacher_subjects') is null then
    raise notice 'NOTICE: public.teacher_subjects not found — skipped cleanly in _rc_teacher_owns_student().';
  end if;

  if to_regclass('public.parent_device_tokens') is null and to_regclass('public.device_tokens') is null then
    raise notice 'NOTICE: Neither public.parent_device_tokens nor public.device_tokens was found — send_student_report_card() will return empty device_tokens until mapped to your push token table.';
  end if;

  raise notice 'Preflight checks passed for Report Card migration.';
end;
$$;

-- ============================================================================
-- 1. TABLE: public.student_report_cards (idempotent)
-- ============================================================================

create table if not exists public.student_report_cards (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  teacher_id uuid not null references public.teachers(id) on delete restrict,
  month int not null check (month between 1 and 12),
  year int not null check (year between 2000 and 2100),
  performance_percent int not null check (performance_percent between 0 and 100),
  remarks text not null default '',
  status text not null default 'draft' check (status in ('draft', 'sent')),
  sent_at timestamptz null,
  sent_snapshot_percent int null check (sent_snapshot_percent is null or sent_snapshot_percent between 0 and 100),
  sent_snapshot_remarks text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_report_cards_unique_student_period unique (student_id, month, year)
);

-- Defensive column additions if an earlier partial version of the table already existed
alter table public.student_report_cards
  add column if not exists status text not null default 'draft';
alter table public.student_report_cards
  add column if not exists sent_at timestamptz null;
alter table public.student_report_cards
  add column if not exists sent_snapshot_percent int null;
alter table public.student_report_cards
  add column if not exists sent_snapshot_remarks text null;
alter table public.student_report_cards
  add column if not exists created_at timestamptz not null default now();
alter table public.student_report_cards
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_student_report_cards_student_period
  on public.student_report_cards (student_id, year desc, month desc);

create index if not exists idx_student_report_cards_class_period
  on public.student_report_cards (class_id, year desc, month desc);

create index if not exists idx_student_report_cards_school_period
  on public.student_report_cards (school_id, year desc, month desc);

-- Keep updated_at current on updates
create or replace function public.tg_student_report_cards_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_student_report_cards_updated_at on public.student_report_cards;
create trigger trg_student_report_cards_updated_at
  before update on public.student_report_cards
  for each row execute function public.tg_student_report_cards_updated_at();

-- Strict RLS: deny direct anon/authenticated access; all reads/writes go through
-- SECURITY DEFINER RPCs executed by the Edge Function service_role.
alter table public.student_report_cards enable row level security;

revoke all on table public.student_report_cards from public, anon, authenticated;

-- ============================================================================
-- 2. PRIVATE AUTH / OWNERSHIP HELPERS (reuses live PIN RPCs & guards optionals)
-- ============================================================================

create or replace function public._rc_verify_teacher(
  p_teacher_id uuid,
  p_pin text
)
returns table (
  teacher_id uuid,
  school_id uuid,
  teacher_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth jsonb;
  v_is_ok boolean := false;
  v_tid uuid;
  v_trow record;
begin
  if p_teacher_id is null or p_pin is null or length(btrim(p_pin)) = 0 then
    return;
  end if;

  -- Reuse existing salted SHA-256 PIN verification & lockout logic
  select to_jsonb(r)
    into v_auth
  from public.verify_teacher_pin_by_id(p_teacher_id, btrim(p_pin)) r
  limit 1;

  if v_auth is null then
    return;
  end if;

  v_is_ok := coalesce(
    (v_auth->>'out_success')::boolean,
    (v_auth->>'success')::boolean,
    (v_auth->>'ok')::boolean,
    false
  );

  if not v_is_ok then
    return;
  end if;

  v_tid := coalesce(
    nullif(v_auth->>'out_teacher_id', '')::uuid,
    nullif(v_auth->>'teacher_id', '')::uuid,
    p_teacher_id
  );

  if v_tid is distinct from p_teacher_id then
    return;
  end if;

  select
    t.id,
    t.school_id,
    coalesce(nullif(btrim(t.name), ''), 'Teacher') as name,
    coalesce((to_jsonb(t)->>'is_active')::boolean, true) as is_active
    into v_trow
  from public.teachers t
  where t.id = p_teacher_id
  limit 1;

  if not found or not v_trow.is_active then
    return;
  end if;

  teacher_id := v_trow.id;
  school_id := v_trow.school_id;
  teacher_name := v_trow.name;
  return next;
end;
$$;

revoke all on function public._rc_verify_teacher(uuid, text) from public, anon, authenticated;

create or replace function public._rc_verify_parent(
  p_parent_id uuid,
  p_pin text
)
returns table (
  parent_id uuid,
  school_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth jsonb;
  v_is_ok boolean := false;
  v_pid uuid;
  v_prow record;
begin
  if p_parent_id is null or p_pin is null or length(btrim(p_pin)) = 0 then
    return;
  end if;

  -- Reuse existing salted SHA-256 PIN verification & lockout logic
  select to_jsonb(r)
    into v_auth
  from public.verify_parent_pin_by_id(p_parent_id, btrim(p_pin)) r
  limit 1;

  if v_auth is null then
    return;
  end if;

  v_is_ok := coalesce(
    (v_auth->>'out_success')::boolean,
    (v_auth->>'success')::boolean,
    (v_auth->>'ok')::boolean,
    false
  );

  if not v_is_ok then
    return;
  end if;

  v_pid := coalesce(
    nullif(v_auth->>'out_parent_id', '')::uuid,
    nullif(v_auth->>'parent_id', '')::uuid,
    p_parent_id
  );

  if v_pid is distinct from p_parent_id then
    return;
  end if;

  select p.id, p.school_id
    into v_prow
  from public.parents p
  where p.id = p_parent_id
  limit 1;

  if not found then
    return;
  end if;

  parent_id := v_prow.id;
  school_id := v_prow.school_id;
  return next;
end;
$$;

revoke all on function public._rc_verify_parent(uuid, text) from public, anon, authenticated;

create or replace function public._rc_teacher_owns_student(
  p_teacher_id uuid,
  p_school_id uuid,
  p_student_id uuid
)
returns table (
  student_id uuid,
  class_id uuid,
  student_name text,
  class_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_authorized boolean := false;
  v_has_teacher_class_col boolean := false;
  v_has_teacher_subjects boolean := false;
  v_has_match boolean := false;
begin
  select
    s.id as student_id,
    s.class_id as class_id,
    coalesce(nullif(btrim(s.name), ''), 'Student') as student_name,
    coalesce(nullif(btrim(c.name), ''), '') as class_name,
    c.head_teacher_id as head_teacher_id,
    coalesce((to_jsonb(s)->>'is_active')::boolean, true) as is_active
    into v_row
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.id = p_student_id
    and c.school_id = p_school_id
  limit 1;

  if not found or not v_row.is_active then
    return;
  end if;

  -- 1) Head teacher of the student's class (evidenced across headService / chatService / parentService)
  if v_row.head_teacher_id = p_teacher_id then
    v_authorized := true;
  end if;

  -- 2) Optional: teachers.class_id assignment (only queried if column exists)
  if not v_authorized then
    select exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'teachers'
        and column_name = 'class_id'
    ) into v_has_teacher_class_col;

    if v_has_teacher_class_col then
      execute $q$
        select exists (
          select 1
          from public.teachers t
          where t.id = $1
            and t.school_id = $2
            and t.class_id = $3
        )
      $q$
      into v_has_match
      using p_teacher_id, p_school_id, v_row.class_id;

      if v_has_match then
        v_authorized := true;
      end if;
    end if;
  end if;

  -- 3) Optional: public.teacher_subjects(teacher_id, class_id) assignment
  if not v_authorized and to_regclass('public.teacher_subjects') is not null then
    select (
      exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'teacher_subjects' and column_name = 'teacher_id'
      )
      and exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'teacher_subjects' and column_name = 'class_id'
      )
    ) into v_has_teacher_subjects;

    if v_has_teacher_subjects then
      execute $q$
        select exists (
          select 1
          from public.teacher_subjects ts
          where ts.teacher_id = $1
            and ts.class_id = $2
        )
      $q$
      into v_has_match
      using p_teacher_id, v_row.class_id;

      if v_has_match then
        v_authorized := true;
      end if;
    end if;
  end if;

  if not v_authorized then
    return;
  end if;

  student_id := v_row.student_id;
  class_id := v_row.class_id;
  student_name := v_row.student_name;
  class_name := v_row.class_name;
  return next;
end;
$$;

revoke all on function public._rc_teacher_owns_student(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public._rc_get_student_parent_ids(
  p_student_id uuid
)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent_ids uuid[] := '{}'::uuid[];
  v_extra_ids uuid[] := '{}'::uuid[];
  v_has_student_parent_col boolean := false;
  v_has_join_table boolean := false;
begin
  if p_student_id is null then
    return '{}'::uuid[];
  end if;

  -- Direct column students.parent_id (evidenced in headService.ts:1556)
  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'students'
      and column_name = 'parent_id'
  ) into v_has_student_parent_col;

  if v_has_student_parent_col then
    execute $q$
      select coalesce(array_agg(distinct s.parent_id), '{}'::uuid[])
      from public.students s
      where s.id = $1
        and s.parent_id is not null
    $q$
    into v_parent_ids
    using p_student_id;
  end if;

  -- Optional join table public.parent_students(student_id, parent_id)
  if to_regclass('public.parent_students') is not null then
    select (
      exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'parent_students' and column_name = 'student_id'
      )
      and exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'parent_students' and column_name = 'parent_id'
      )
    ) into v_has_join_table;

    if v_has_join_table then
      execute $q$
        select coalesce(array_agg(distinct ps.parent_id), '{}'::uuid[])
        from public.parent_students ps
        where ps.student_id = $1
          and ps.parent_id is not null
      $q$
      into v_extra_ids
      using p_student_id;

      if cardinality(v_extra_ids) > 0 then
        select coalesce(array_agg(distinct x), '{}'::uuid[])
          into v_parent_ids
        from unnest(coalesce(v_parent_ids, '{}'::uuid[]) || v_extra_ids) as x;
      end if;
    end if;
  end if;

  return coalesce(v_parent_ids, '{}'::uuid[]);
end;
$$;

revoke all on function public._rc_get_student_parent_ids(uuid) from public, anon, authenticated;

-- ============================================================================
-- 3. TEACHER RPCs
-- ============================================================================

create or replace function public.save_student_report_card(
  p_teacher_id uuid,
  p_pin text,
  p_student_id uuid,
  p_month int,
  p_year int,
  p_performance_percent int,
  p_remarks text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teacher record;
  v_student record;
  v_percent int;
  v_remarks text;
  v_existing public.student_report_cards%rowtype;
  v_next_status text;
  v_saved public.student_report_cards%rowtype;
begin
  select * into v_teacher from public._rc_verify_teacher(p_teacher_id, p_pin);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  if p_month is null or p_month < 1 or p_month > 12 then
    return jsonb_build_object('ok', false, 'error', 'invalid_month');
  end if;

  if p_year is null or p_year < 2000 or p_year > 2100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_year');
  end if;

  if p_performance_percent is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_percent');
  end if;

  v_percent := greatest(0, least(100, p_performance_percent));
  v_remarks := btrim(coalesce(p_remarks, ''));
  if length(v_remarks) > 4000 then
    v_remarks := left(v_remarks, 4000);
  end if;

  select * into v_student
  from public._rc_teacher_owns_student(v_teacher.teacher_id, v_teacher.school_id, p_student_id);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select * into v_existing
  from public.student_report_cards
  where student_id = v_student.student_id
    and month = p_month
    and year = p_year
  limit 1;

  if found then
    if v_existing.sent_at is not null
       and v_existing.sent_snapshot_percent = v_percent
       and coalesce(v_existing.sent_snapshot_remarks, '') = v_remarks then
      v_next_status := 'sent';
    else
      v_next_status := 'draft';
    end if;

    update public.student_report_cards
       set class_id = v_student.class_id,
           teacher_id = v_teacher.teacher_id,
           performance_percent = v_percent,
           remarks = v_remarks,
           status = v_next_status,
           updated_at = now()
     where id = v_existing.id
     returning * into v_saved;
  else
    insert into public.student_report_cards (
      school_id,
      student_id,
      class_id,
      teacher_id,
      month,
      year,
      performance_percent,
      remarks,
      status
    )
    values (
      v_teacher.school_id,
      v_student.student_id,
      v_student.class_id,
      v_teacher.teacher_id,
      p_month,
      p_year,
      v_percent,
      v_remarks,
      'draft'
    )
    returning * into v_saved;
  end if;

  return jsonb_build_object(
    'ok', true,
    'report_card', jsonb_build_object(
      'id', v_saved.id,
      'student_id', v_saved.student_id,
      'student_name', v_student.student_name,
      'class_id', v_saved.class_id,
      'class_name', v_student.class_name,
      'teacher_id', v_saved.teacher_id,
      'teacher_name', v_teacher.teacher_name,
      'month', v_saved.month,
      'year', v_saved.year,
      'period_key', format('%s-%s', v_saved.year, lpad(v_saved.month::text, 2, '0')),
      'performance_percent', v_saved.performance_percent,
      'remarks', v_saved.remarks,
      'status', v_saved.status,
      'sent_at', v_saved.sent_at,
      'sent_snapshot_percent', v_saved.sent_snapshot_percent,
      'sent_snapshot_remarks', v_saved.sent_snapshot_remarks,
      'has_unsent_changes', (
        v_saved.sent_at is null
        or v_saved.sent_snapshot_percent is distinct from v_saved.performance_percent
        or coalesce(v_saved.sent_snapshot_remarks, '') is distinct from coalesce(v_saved.remarks, '')
      ),
      'created_at', v_saved.created_at,
      'updated_at', v_saved.updated_at
    )
  );
end;
$$;

create or replace function public.get_student_report_cards_teacher(
  p_teacher_id uuid,
  p_pin text,
  p_student_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teacher record;
  v_student record;
  v_items jsonb;
begin
  select * into v_teacher from public._rc_verify_teacher(p_teacher_id, p_pin);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  select * into v_student
  from public._rc_teacher_owns_student(v_teacher.teacher_id, v_teacher.school_id, p_student_id);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', rc.id,
        'student_id', rc.student_id,
        'student_name', v_student.student_name,
        'class_id', rc.class_id,
        'class_name', v_student.class_name,
        'teacher_id', rc.teacher_id,
        'teacher_name', coalesce(nullif(btrim(t.name), ''), v_teacher.teacher_name),
        'month', rc.month,
        'year', rc.year,
        'period_key', format('%s-%s', rc.year, lpad(rc.month::text, 2, '0')),
        'performance_percent', rc.performance_percent,
        'remarks', rc.remarks,
        'status', rc.status,
        'sent_at', rc.sent_at,
        'sent_snapshot_percent', rc.sent_snapshot_percent,
        'sent_snapshot_remarks', rc.sent_snapshot_remarks,
        'has_unsent_changes', (
          rc.sent_at is null
          or rc.sent_snapshot_percent is distinct from rc.performance_percent
          or coalesce(rc.sent_snapshot_remarks, '') is distinct from coalesce(rc.remarks, '')
        ),
        'created_at', rc.created_at,
        'updated_at', rc.updated_at
      )
      order by rc.year desc, rc.month desc, rc.updated_at desc
    ),
    '[]'::jsonb
  )
  into v_items
  from public.student_report_cards rc
  left join public.teachers t on t.id = rc.teacher_id
  where rc.student_id = v_student.student_id
    and rc.school_id = v_teacher.school_id;

  return jsonb_build_object(
    'ok', true,
    'student_id', v_student.student_id,
    'student_name', v_student.student_name,
    'class_name', v_student.class_name,
    'report_cards', v_items
  );
end;
$$;

create or replace function public.send_student_report_card(
  p_teacher_id uuid,
  p_pin text,
  p_report_card_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teacher record;
  v_rc public.student_report_cards%rowtype;
  v_student record;
  v_sent public.student_report_cards%rowtype;
  v_parent_ids uuid[];
  v_device_tokens text[] := '{}'::text[];
  v_token_table text := null;
  v_token_col text := null;
  v_has_token_active boolean := false;
  v_month_label text;
  v_notif_title text;
  v_notif_body text;
begin
  select * into v_teacher from public._rc_verify_teacher(p_teacher_id, p_pin);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  select * into v_rc
  from public.student_report_cards
  where id = p_report_card_id
    and school_id = v_teacher.school_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  select * into v_student
  from public._rc_teacher_owns_student(v_teacher.teacher_id, v_teacher.school_id, v_rc.student_id);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  -- Block duplicate sends of an unchanged already-sent report card
  if v_rc.status = 'sent'
     and v_rc.sent_at is not null
     and v_rc.sent_snapshot_percent = v_rc.performance_percent
     and coalesce(v_rc.sent_snapshot_remarks, '') = coalesce(v_rc.remarks, '') then
    return jsonb_build_object(
      'ok', false,
      'error', 'already_sent',
      'message', 'This report card has already been sent without changes.'
    );
  end if;

  update public.student_report_cards
     set status = 'sent',
         sent_at = now(),
         sent_snapshot_percent = performance_percent,
         sent_snapshot_remarks = remarks,
         updated_at = now()
   where id = v_rc.id
   returning * into v_sent;

  -- Collect linked parent IDs (students.parent_id and/or parent_students join table)
  v_parent_ids := public._rc_get_student_parent_ids(v_sent.student_id);

  -- Resolve registered FCM device tokens defensively across parent_device_tokens / device_tokens
  if cardinality(v_parent_ids) > 0 then
    if to_regclass('public.parent_device_tokens') is not null then
      v_token_table := 'parent_device_tokens';
    elsif to_regclass('public.device_tokens') is not null then
      v_token_table := 'device_tokens';
    end if;

    if v_token_table is not null then
      if exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = v_token_table and column_name = 'token'
      ) then
        v_token_col := 'token';
      elsif exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = v_token_table and column_name = 'fcm_token'
      ) then
        v_token_col := 'fcm_token';
      end if;

      if v_token_col is not null and exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = v_token_table and column_name = 'parent_id'
      ) then
        select exists (
          select 1 from information_schema.columns
          where table_schema = 'public' and table_name = v_token_table and column_name = 'is_active'
        ) into v_has_token_active;

        execute format(
          'select coalesce(array_agg(distinct %I), ''{}''::text[]) from public.%I where parent_id = any($1) and %I is not null and length(btrim(%I)) > 0%s',
          v_token_col,
          v_token_table,
          v_token_col,
          v_token_col,
          case when v_has_token_active then ' and coalesce(is_active, true) = true' else '' end
        )
        into v_device_tokens
        using v_parent_ids;
      end if;
    end if;
  end if;

  v_month_label := to_char(make_date(v_sent.year, v_sent.month, 1), 'FMMonth YYYY');
  v_notif_title := format('Report Card — %s', v_student.student_name);
  v_notif_body := case
    when length(btrim(coalesce(v_sent.remarks, ''))) > 0
      then format('%s: %s/100. %s', v_month_label, v_sent.performance_percent, v_sent.remarks)
    else format('%s: %s/100.', v_month_label, v_sent.performance_percent)
  end;

  return jsonb_build_object(
    'ok', true,
    'parent_ids', to_jsonb(coalesce(v_parent_ids, '{}'::uuid[])),
    'device_tokens', to_jsonb(coalesce(v_device_tokens, '{}'::text[])),
    'notification', jsonb_build_object(
      'title', v_notif_title,
      'body', v_notif_body,
      'type', 'report_card',
      'student_id', v_sent.student_id,
      'report_card_id', v_sent.id
    ),
    'report_card', jsonb_build_object(
      'id', v_sent.id,
      'student_id', v_sent.student_id,
      'student_name', v_student.student_name,
      'class_id', v_sent.class_id,
      'class_name', v_student.class_name,
      'teacher_id', v_sent.teacher_id,
      'teacher_name', v_teacher.teacher_name,
      'month', v_sent.month,
      'year', v_sent.year,
      'period_key', format('%s-%s', v_sent.year, lpad(v_sent.month::text, 2, '0')),
      'performance_percent', v_sent.performance_percent,
      'remarks', v_sent.remarks,
      'status', v_sent.status,
      'sent_at', v_sent.sent_at,
      'sent_snapshot_percent', v_sent.sent_snapshot_percent,
      'sent_snapshot_remarks', v_sent.sent_snapshot_remarks,
      'has_unsent_changes', false,
      'created_at', v_sent.created_at,
      'updated_at', v_sent.updated_at
    )
  );
end;
$$;

-- ============================================================================
-- 4. PARENT RPC (SENT REPORTS ONLY — percentage + remarks ONLY)
-- ============================================================================

create or replace function public.get_parent_report_cards(
  p_parent_id uuid,
  p_pin text,
  p_student_id uuid default null,
  p_month text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent record;
  v_filter_year int := null;
  v_filter_month int := null;
  v_items jsonb;
begin
  select * into v_parent from public._rc_verify_parent(p_parent_id, p_pin);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  if p_month is not null and btrim(p_month) ~ '^\d{4}-\d{2}$' then
    v_filter_year := split_part(btrim(p_month), '-', 1)::int;
    v_filter_month := split_part(btrim(p_month), '-', 2)::int;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', rc.id,
        'student_id', rc.student_id,
        'student_name', coalesce(nullif(btrim(s.name), ''), 'Student'),
        'class_id', rc.class_id,
        'class_name', coalesce(nullif(btrim(c.name), ''), ''),
        'teacher_id', rc.teacher_id,
        'teacher_name', coalesce(nullif(btrim(t.name), ''), 'Teacher'),
        'month', rc.month,
        'year', rc.year,
        'period_key', format('%s-%s', rc.year, lpad(rc.month::text, 2, '0')),
        -- Return the last published snapshot so draft edits after sending do not leak prematurely
        'performance_percent', coalesce(rc.sent_snapshot_percent, rc.performance_percent),
        'remarks', coalesce(rc.sent_snapshot_remarks, rc.remarks, ''),
        'status', 'sent',
        'sent_at', rc.sent_at,
        'updated_at', rc.updated_at
      )
      order by rc.year desc, rc.month desc, rc.sent_at desc
    ),
    '[]'::jsonb
  )
  into v_items
  from public.student_report_cards rc
  join public.students s on s.id = rc.student_id
  join public.classes c on c.id = rc.class_id
  left join public.teachers t on t.id = rc.teacher_id
  where rc.school_id = v_parent.school_id
    and rc.sent_at is not null
    and v_parent.parent_id = any(public._rc_get_student_parent_ids(rc.student_id))
    and (p_student_id is null or rc.student_id = p_student_id)
    and (v_filter_year is null or (rc.year = v_filter_year and rc.month = v_filter_month));

  return jsonb_build_object(
    'ok', true,
    'report_cards', v_items
  );
end;
$$;

-- ============================================================================
-- 5. HEAD / PRINCIPAL READ-ONLY RPC (called by Edge Function Snippet B only)
-- ============================================================================

create or replace function public.get_head_student_report_cards(
  p_school_id uuid,
  p_student_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student record;
  v_items jsonb;
begin
  select
    s.id,
    coalesce(nullif(btrim(s.name), ''), 'Student') as name,
    coalesce(nullif(btrim(c.name), ''), '') as class_name
    into v_student
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.id = p_student_id
    and c.school_id = p_school_id
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', rc.id,
        'student_id', rc.student_id,
        'student_name', v_student.name,
        'class_id', rc.class_id,
        'class_name', v_student.class_name,
        'teacher_id', rc.teacher_id,
        'teacher_name', coalesce(nullif(btrim(t.name), ''), 'Teacher'),
        'month', rc.month,
        'year', rc.year,
        'period_key', format('%s-%s', rc.year, lpad(rc.month::text, 2, '0')),
        'performance_percent', rc.performance_percent,
        'remarks', rc.remarks,
        'status', rc.status,
        'sent_at', rc.sent_at,
        'has_unsent_changes', (
          rc.sent_at is null
          or rc.sent_snapshot_percent is distinct from rc.performance_percent
          or coalesce(rc.sent_snapshot_remarks, '') is distinct from coalesce(rc.remarks, '')
        ),
        'created_at', rc.created_at,
        'updated_at', rc.updated_at
      )
      order by rc.year desc, rc.month desc, rc.updated_at desc
    ),
    '[]'::jsonb
  )
  into v_items
  from public.student_report_cards rc
  left join public.teachers t on t.id = rc.teacher_id
  where rc.school_id = p_school_id
    and rc.student_id = p_student_id;

  return jsonb_build_object(
    'ok', true,
    'student_id', v_student.id,
    'student_name', v_student.name,
    'class_name', v_student.class_name,
    'report_cards', v_items
  );
end;
$$;

-- Restrict RPC execute privileges strictly to service_role (Edge Function gateway only)
revoke all on function public.save_student_report_card(uuid, text, uuid, int, int, int, text) from public, anon, authenticated;
revoke all on function public.get_student_report_cards_teacher(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.send_student_report_card(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.get_parent_report_cards(uuid, text, uuid, text) from public, anon, authenticated;
revoke all on function public.get_head_student_report_cards(uuid, uuid) from public, anon, authenticated;

grant execute on function public.save_student_report_card(uuid, text, uuid, int, int, int, text) to service_role;
grant execute on function public.get_student_report_cards_teacher(uuid, text, uuid) to service_role;
grant execute on function public.send_student_report_card(uuid, text, uuid) to service_role;
grant execute on function public.get_parent_report_cards(uuid, text, uuid, text) to service_role;
grant execute on function public.get_head_student_report_cards(uuid, uuid) to service_role;
