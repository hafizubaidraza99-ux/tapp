/**
 * Shared residual/orphan/duplicate schedule filtering helpers used across
 * teacher timetable, half-leave, transfer, and head timetable views.
 */

const INACTIVE_STATUSES = new Set([
  'deleted',
  'cancelled',
  'canceled',
  'inactive',
  'archived',
  'void',
  'disabled',
  'deactivated',
]);

function isExplicitlyFalse(val: unknown): boolean {
  return val === false || val === 'false' || val === 0 || val === '0';
}

function isExplicitlyTrue(val: unknown): boolean {
  return val === true || val === 'true' || val === 1 || val === '1';
}

export function normalizeScheduleDate(raw: unknown): string {
  const text = String(raw ?? '').trim();
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function extractTextLabel(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const obj = v as Record<string, any>;
    const cand = obj.name ?? obj.full_name ?? obj.title ?? obj.label;
    if (typeof cand === 'string') return cand.trim();
  }
  return '';
}

/**
 * Returns false for soft-deleted, inactive, cancelled, orphan, wrong-date, or empty
 * placeholder rows in timetable/arrangement payloads.
 */
export function isActiveScheduleRow(row: unknown, targetDateIso?: string): boolean {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const r = row as Record<string, any>;

  const activeFlags = [
    r.is_active,
    r.active,
    r.out_is_active,
    r.teacher_active,
    r.out_teacher_active,
    r.teacher_is_active,
    r.class_active,
    r.out_class_active,
    r.class_is_active,
    r.subject_active,
    r.out_subject_active,
    r.subject_is_active,
  ];
  if (activeFlags.some(isExplicitlyFalse)) return false;

  const deletedFlags = [
    r.is_deleted,
    r.deleted,
    r.out_is_deleted,
    r.teacher_deleted,
    r.class_deleted,
    r.subject_deleted,
  ];
  if (deletedFlags.some(isExplicitlyTrue)) return false;

  const deletedTimestamps = [
    r.deleted_at,
    r.out_deleted_at,
    r.teacher_deleted_at,
    r.class_deleted_at,
    r.subject_deleted_at,
    r.archived_at,
  ];
  if (deletedTimestamps.some((ts) => ts !== null && ts !== undefined && String(ts).trim() !== '')) {
    return false;
  }

  const statuses = [
    r.status,
    r.out_status,
    r.cover_status,
    r.out_cover_status,
    r.record_status,
  ];
  for (const st of statuses) {
    const clean = String(st ?? '').trim().toLowerCase();
    if (clean && INACTIVE_STATUSES.has(clean)) {
      return false;
    }
  }

  if (targetDateIso) {
    const cleanTarget = normalizeScheduleDate(targetDateIso);
    const rowDate = normalizeScheduleDate(r.out_date ?? r.date);
    if (cleanTarget && rowDate && rowDate !== cleanTarget) {
      return false;
    }
  }

  const hasContent = Boolean(
    extractTextLabel(r.subject_name ?? r.subject ?? r.out_subject_name) ||
      extractTextLabel(r.class_name ?? r.class ?? r.out_class_name) ||
      extractTextLabel(
        r.teacher_name ??
          r.teacher ??
          r.out_teacher_name ??
          r.original_teacher_name ??
          r.out_original_teacher_name ??
          r.assigned_teacher_name ??
          r.out_assigned_teacher_name ??
          r.covering_teacher_name ??
          r.covering_teacher
      ) ||
      String(r.start_time ?? r.out_period_start ?? '').trim() ||
      String(r.end_time ?? r.out_period_end ?? '').trim()
  );

  return hasContent;
}

export function buildScheduleDedupeKey(parts: {
  dateOrWeekday?: string | number;
  periodNumber?: number | string;
  className?: string;
  subjectName?: string;
  teacherName?: string;
  startTime?: string;
}): string {
  return [
    String(parts.dateOrWeekday ?? '').trim().toLowerCase(),
    String(parts.periodNumber ?? '').trim(),
    String(parts.className ?? '').trim().toLowerCase(),
    String(parts.subjectName ?? '').trim().toLowerCase(),
    String(parts.teacherName ?? '').trim().toLowerCase(),
    String(parts.startTime ?? '').trim().slice(0, 5),
  ].join('|');
}
