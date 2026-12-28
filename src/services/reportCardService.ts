import {
  gatewayAction,
  gatewayRpc,
  isConnectionError,
  CONNECTION_ERROR_MESSAGE,
} from '../lib/supabase';
import { fetchDeduped, invalidateCachePrefix } from '../lib/requestCache';
import {
  HeadSession,
  ParentMonthlyReport,
  ReportCardStatus,
  SaveReportCardResult,
  SendReportCardResult,
  StudentReportCard,
  StudentReportCardsResult,
} from '../types';
import { normalizeMonthKey } from '../utils/dateUtils';

const NOT_DEPLOYED_MESSAGE =
  "Report Cards aren't enabled on the server yet. Please run the report card SQL migration and update the Edge Function gateway.";

// In-flight guard map to prevent double-taps / concurrent duplicate sends
const sendInFlightMap = new Map<string, Promise<SendReportCardResult>>();

/**
 * Clamps and rounds any numeric or string percentage input into an integer in [0, 100].
 */
export function clampReportCardPercent(value: number | string): number {
  const raw = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * Formats a performance percentage as "70/100".
 */
export function formatPercentScore(value: number | string): string {
  return `${clampReportCardPercent(value)}/100`;
}

/**
 * Builds canonical "YYYY-MM" key from year and 1-based month.
 */
export function formatReportCardPeriodKey(year: number, month: number): string {
  const safeYear = Math.round(year);
  const safeMonth = Math.max(1, Math.min(12, Math.round(month)));
  return `${String(safeYear).padStart(4, '0')}-${String(safeMonth).padStart(2, '0')}`;
}

/**
 * Parses "YYYY-MM" (or compatible month formats) into numeric { year, month }.
 */
export function parseReportCardPeriod(periodKey: string): { year: number; month: number } | null {
  const norm = normalizeMonthKey(periodKey);
  const match = norm.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || year < 2000 || year > 2100) return null;
  if (!Number.isFinite(month) || month < 1 || month > 12) return null;
  return { year, month };
}

/**
 * Returns true if the given draft values differ from the currently saved report card
 * (or if no report card has been saved for this month yet).
 */
export function isReportCardDirty(
  saved: StudentReportCard | null | undefined,
  draftPercent: number,
  draftRemarks: string
): boolean {
  if (!saved) return true;
  const normPercent = clampReportCardPercent(draftPercent);
  const normRemarks = String(draftRemarks ?? '').trim();
  return (
    clampReportCardPercent(saved.performance_percent) !== normPercent ||
    String(saved.remarks ?? '').trim() !== normRemarks
  );
}

/**
 * Returns true when the report card has already been sent to the parent AND
 * neither saved content nor current draft values have changed since the last send.
 */
export function isReportCardUnchangedSinceSend(
  saved: StudentReportCard | null | undefined,
  draftPercent: number,
  draftRemarks: string
): boolean {
  if (!saved || saved.status !== 'sent' || !saved.sent_at) return false;
  if (saved.has_unsent_changes === true) return false;

  const normPercent = clampReportCardPercent(draftPercent);
  const normRemarks = String(draftRemarks ?? '').trim();

  const sentPercent =
    saved.sent_snapshot_percent !== undefined && saved.sent_snapshot_percent !== null
      ? clampReportCardPercent(saved.sent_snapshot_percent)
      : clampReportCardPercent(saved.performance_percent);
  const sentRemarks =
    saved.sent_snapshot_remarks !== undefined && saved.sent_snapshot_remarks !== null
      ? String(saved.sent_snapshot_remarks).trim()
      : String(saved.remarks ?? '').trim();

  return normPercent === sentPercent && normRemarks === sentRemarks;
}

function extractFirstRow(data: unknown): Record<string, any> | null {
  if (Array.isArray(data)) {
    return data.length > 0 && data[0] && typeof data[0] === 'object'
      ? (data[0] as Record<string, any>)
      : null;
  }
  if (data && typeof data === 'object') {
    return data as Record<string, any>;
  }
  return null;
}

function extractErrorText(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err.trim();
  if (typeof err !== 'object' || Array.isArray(err)) return '';
  const obj = err as Record<string, any>;
  const nested = obj.error && typeof obj.error === 'object' ? obj.error : null;
  const candidates = [
    obj.message,
    typeof obj.error === 'string' ? obj.error : '',
    nested?.message,
    nested?.error,
    obj.details,
    obj.detail,
    obj.hint,
    obj.reason,
    obj.msg,
    obj.code,
  ];
  for (const cand of candidates) {
    if (typeof cand === 'string' && cand.trim()) return cand.trim();
  }
  return '';
}

function isNotDeployedError(err: unknown): boolean {
  if (!err) return false;
  const obj = typeof err === 'object' && err !== null ? (err as Record<string, any>) : null;
  const status = Number(obj?.status ?? obj?.statusCode ?? 0);
  const msg = extractErrorText(err).toLowerCase();
  return (
    status === 404 ||
    msg.includes('rpc_not_allowed') ||
    msg.includes('unknown_action') ||
    msg.includes('unknown action') ||
    msg.includes('unknown_rpc') ||
    msg.includes('pgrst202') ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

function isUnauthorizedError(err: unknown): boolean {
  if (!err) return false;
  const obj = typeof err === 'object' && err !== null ? (err as Record<string, any>) : null;
  const status = Number(obj?.status ?? obj?.statusCode ?? 0);
  const msg = extractErrorText(err).toLowerCase();
  return (
    status === 401 ||
    msg.includes('unauthorized') ||
    msg.includes('invalid_credentials') ||
    msg.includes('invalid_token') ||
    msg.includes('session_expired')
  );
}

function mapFailureError(
  err: unknown,
  fallback: string,
  rpcOrAction?: string
): { error: string; notDeployed?: boolean; unauthorized?: boolean } {
  if (isConnectionError(err)) {
    return { error: CONNECTION_ERROR_MESSAGE };
  }
  if (isNotDeployedError(err)) {
    const raw = extractErrorText(err);
    const label = rpcOrAction ? ` (${rpcOrAction})` : '';
    return {
      notDeployed: true,
      error: raw
        ? `${NOT_DEPLOYED_MESSAGE} [${raw}]${label}`
        : `${NOT_DEPLOYED_MESSAGE}${label}`,
    };
  }
  if (isUnauthorizedError(err)) {
    return {
      unauthorized: true,
      error: 'Your session expired or access was denied. Please sign in again.',
    };
  }
  const raw = extractErrorText(err).toLowerCase();
  if (raw === 'forbidden') {
    return { error: 'You do not have permission to access this student’s report card.' };
  }
  if (raw === 'already_sent') {
    return { error: 'This report card has already been sent without changes.' };
  }
  if (raw === 'not_found') {
    return { error: 'Report card record not found. Please refresh and try again.' };
  }
  const text = extractErrorText(err);
  return { error: text || fallback };
}

function normalizeStatus(raw: unknown, sentAt: string | null): ReportCardStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'sent') return 'sent';
  if (s === 'draft') return 'draft';
  return sentAt ? 'sent' : 'draft';
}

export function mapReportCardRow(raw: unknown): StudentReportCard | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, any>;

  const id = String(r.id ?? r.out_id ?? r.report_card_id ?? '').trim();
  const studentId = String(r.student_id ?? r.out_student_id ?? '').trim();
  if (!id && !studentId) return null;

  const rawPeriod = String(r.period_key ?? r.out_period_key ?? r.period ?? '').trim();
  const parsedPeriod = rawPeriod ? parseReportCardPeriod(rawPeriod) : null;
  const rawYear = Number(r.year ?? r.out_year ?? parsedPeriod?.year ?? 0);
  const rawMonth = Number(r.month ?? r.out_month ?? parsedPeriod?.month ?? 0);
  if (!Number.isFinite(rawYear) || rawYear < 2000 || !Number.isFinite(rawMonth) || rawMonth < 1 || rawMonth > 12) {
    return null;
  }

  const year = Math.round(rawYear);
  const month = Math.round(rawMonth);
  const periodKey = formatReportCardPeriodKey(year, month);

  const percentRaw =
    r.performance_percent ??
    r.out_performance_percent ??
    r.overall_percent ??
    r.percentage ??
    0;
  const performancePercent = clampReportCardPercent(percentRaw);
  const remarks = String(r.remarks ?? r.out_remarks ?? r.remark ?? '').trim();
  const sentAtRaw = r.sent_at ?? r.out_sent_at;
  const sentAt =
    typeof sentAtRaw === 'string' && sentAtRaw.trim().length > 0 ? sentAtRaw.trim() : null;
  const status = normalizeStatus(r.status ?? r.out_status, sentAt);

  const snapPercentRaw = r.sent_snapshot_percent ?? r.out_sent_snapshot_percent;
  const sentSnapshotPercent =
    snapPercentRaw !== null && snapPercentRaw !== undefined && snapPercentRaw !== ''
      ? clampReportCardPercent(snapPercentRaw)
      : null;
  const snapRemarksRaw = r.sent_snapshot_remarks ?? r.out_sent_snapshot_remarks;
  const sentSnapshotRemarks =
    typeof snapRemarksRaw === 'string' ? snapRemarksRaw.trim() : null;

  const explicitUnsent = r.has_unsent_changes ?? r.out_has_unsent_changes;
  const hasUnsentChanges =
    typeof explicitUnsent === 'boolean'
      ? explicitUnsent
      : sentAt === null
        ? true
        : (sentSnapshotPercent !== null && sentSnapshotPercent !== performancePercent) ||
          (sentSnapshotRemarks !== null && sentSnapshotRemarks !== remarks);

  return {
    id: id || `${studentId}:${periodKey}`,
    student_id: studentId,
    class_id: String(r.class_id ?? r.out_class_id ?? '').trim(),
    teacher_id: String(r.teacher_id ?? r.out_teacher_id ?? '').trim(),
    ...(r.student_name || r.out_student_name
      ? { student_name: String(r.student_name ?? r.out_student_name).trim() }
      : {}),
    ...(r.class_name || r.out_class_name
      ? { class_name: String(r.class_name ?? r.out_class_name).trim() }
      : {}),
    ...(r.teacher_name || r.out_teacher_name
      ? { teacher_name: String(r.teacher_name ?? r.out_teacher_name).trim() }
      : {}),
    month,
    year,
    period_key: periodKey,
    performance_percent: performancePercent,
    remarks,
    status,
    sent_at: sentAt,
    sent_snapshot_percent: sentSnapshotPercent,
    sent_snapshot_remarks: sentSnapshotRemarks,
    has_unsent_changes: hasUnsentChanges,
    ...(r.created_at || r.out_created_at
      ? { created_at: String(r.created_at ?? r.out_created_at).trim() }
      : {}),
    ...(r.updated_at || r.out_updated_at
      ? { updated_at: String(r.updated_at ?? r.out_updated_at).trim() }
      : {}),
  };
}

export function sortReportCardsNewestFirst(cards: StudentReportCard[]): StudentReportCard[] {
  return [...cards].sort((a, b) => {
    if (b.year !== a.year) return b.year - a.year;
    if (b.month !== a.month) return b.month - a.month;
    const tA = Date.parse(a.updated_at || a.sent_at || a.created_at || '') || 0;
    const tB = Date.parse(b.updated_at || b.sent_at || b.created_at || '') || 0;
    return tB - tA;
  });
}

function extractReportCardsArray(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  const row = extractFirstRow(data);
  if (!row) return [];
  if (Array.isArray(row.report_cards)) return row.report_cards;
  if (Array.isArray(row.items)) return row.items;
  if (Array.isArray(row.reports)) return row.reports;
  if (Array.isArray(row.data)) return row.data;
  return [];
}

/**
 * Merges sent student report cards for a specific month into a ParentMonthlyReport.
 * Does NOT include marks, grades, or subjects — percentage + remarks only.
 */
export function mergeReportCardsIntoMonthlyReport(
  report: ParentMonthlyReport,
  reportCards: StudentReportCard[],
  targetMonth?: string
): ParentMonthlyReport {
  const effectiveMonth = normalizeMonthKey(targetMonth || report.month);
  if (!effectiveMonth || reportCards.length === 0 || report.children.length === 0) {
    return report;
  }

  const byStudent = new Map<string, StudentReportCard>();
  for (const card of reportCards) {
    if (!card || card.status !== 'sent' || !card.sent_at) continue;
    if (card.period_key !== effectiveMonth) continue;
    if (!byStudent.has(card.student_id)) {
      byStudent.set(card.student_id, card);
    }
  }

  if (byStudent.size === 0) return report;

  return {
    ...report,
    children: report.children.map((child) => {
      const matched = byStudent.get(child.student_id);
      return matched ? { ...child, report_card: matched } : child;
    }),
  };
}

// ============================================================================
// TEACHER RPCs
// ============================================================================

function teacherRcScope(teacherId: string, studentId: string): string {
  return `rc:teacher:${teacherId}:${studentId}`;
}

function parentRcScope(parentId: string): string {
  return `rc:parent:${parentId}`;
}

function headRcScope(session: HeadSession, studentId: string): string {
  return `rc:head:${session.schoolId}:${studentId}`;
}

export async function getTeacherStudentReportCards(
  teacherId: string,
  pin: string,
  studentId: string,
  options?: { force?: boolean }
): Promise<StudentReportCardsResult> {
  if (!teacherId || !pin || !studentId) {
    return {
      ok: false,
      report_cards: [],
      error: 'Please sign in again to load report cards.',
    };
  }

  return fetchDeduped(
    teacherRcScope(teacherId, studentId),
    async () => {
      try {
        const { data, error } = await gatewayRpc('get_student_report_cards_teacher', {
          p_teacher_id: teacherId,
          p_pin: pin,
          p_student_id: studentId,
        });

        if (error) {
          return {
            ok: false,
            report_cards: [],
            ...mapFailureError(
              error,
              'Could not load report cards. Please try again.',
              'get_student_report_cards_teacher'
            ),
          };
        }

        const top = extractFirstRow(data);
        if (top && (top.ok === false || top.success === false)) {
          return {
            ok: false,
            report_cards: [],
            ...mapFailureError(
              top,
              'Could not load report cards. Please try again.',
              'get_student_report_cards_teacher'
            ),
          };
        }

        const mapped = extractReportCardsArray(data)
          .map(mapReportCardRow)
          .filter((c): c is StudentReportCard => c !== null);

        return {
          ok: true,
          report_cards: sortReportCardsNewestFirst(mapped),
        };
      } catch (err) {
        return {
          ok: false,
          report_cards: [],
          ...mapFailureError(
            err,
            'Could not load report cards. Please try again.',
            'get_student_report_cards_teacher'
          ),
        };
      }
    },
    { ttlMs: 15_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

export async function saveStudentReportCard(params: {
  teacherId: string;
  pin: string;
  studentId: string;
  month: number;
  year: number;
  performancePercent: number | string;
  remarks: string;
}): Promise<SaveReportCardResult> {
  const { teacherId, pin, studentId } = params;
  if (!teacherId || !pin || !studentId) {
    return {
      ok: false,
      error: 'Your session expired. Please sign in again.',
    };
  }

  const month = Math.round(params.month);
  const year = Math.round(params.year);
  if (!Number.isFinite(month) || month < 1 || month > 12 || !Number.isFinite(year) || year < 2000 || year > 2100) {
    return {
      ok: false,
      error: 'Please select a valid month and year.',
    };
  }

  const performancePercent = clampReportCardPercent(params.performancePercent);
  const remarks = String(params.remarks ?? '').trim();

  try {
    const { data, error } = await gatewayRpc('save_student_report_card', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_student_id: studentId,
      p_month: month,
      p_year: year,
      p_performance_percent: performancePercent,
      p_remarks: remarks,
    });

    if (error) {
      return {
        ok: false,
        ...mapFailureError(
          error,
          'Could not save report card. Please try again.',
          'save_student_report_card'
        ),
      };
    }

    const row = extractFirstRow(data);
    if (!row || (row.ok !== true && row.success !== true)) {
      return {
        ok: false,
        ...mapFailureError(
          row,
          'Could not save report card. Please try again.',
          'save_student_report_card'
        ),
      };
    }

    const card = mapReportCardRow(row.report_card ?? row);
    if (!card) {
      return {
        ok: false,
        error: 'Server saved an incomplete report card response. Please refresh.',
      };
    }

    invalidateCachePrefix(teacherRcScope(teacherId, studentId));
    return {
      ok: true,
      report_card: card,
    };
  } catch (err) {
    return {
      ok: false,
      ...mapFailureError(
        err,
        'Could not save report card. Please try again.',
        'save_student_report_card'
      ),
    };
  }
}

export async function sendStudentReportCard(params: {
  teacherId: string;
  pin: string;
  studentId: string;
  reportCardId: string;
}): Promise<SendReportCardResult> {
  const { teacherId, pin, studentId, reportCardId } = params;
  if (!teacherId || !pin || !reportCardId) {
    return {
      ok: false,
      error: 'Please save the report card first before sending.',
    };
  }

  const guardKey = `${teacherId}:${reportCardId}`;
  const existingFlight = sendInFlightMap.get(guardKey);
  if (existingFlight) {
    return existingFlight;
  }

  const runPromise = (async (): Promise<SendReportCardResult> => {
    try {
      const { data, error } = await gatewayRpc('send_student_report_card', {
        p_teacher_id: teacherId,
        p_pin: pin,
        p_report_card_id: reportCardId,
      });

      if (error) {
        const mapped = mapFailureError(
          error,
          'Could not send report card. Please try again.',
          'send_student_report_card'
        );
        return {
          ok: false,
          alreadySent: extractErrorText(error).toLowerCase().includes('already_sent'),
          ...mapped,
        };
      }

      const row = extractFirstRow(data);
      if (!row || (row.ok !== true && row.success !== true)) {
        const rawErr = extractErrorText(row).toLowerCase();
        if (rawErr === 'already_sent') {
          return {
            ok: false,
            alreadySent: true,
            error: 'This report card has already been sent without changes.',
          };
        }
        return {
          ok: false,
          ...mapFailureError(
            row,
            'Could not send report card. Please try again.',
            'send_student_report_card'
          ),
        };
      }

      const card = mapReportCardRow(row.report_card ?? row);
      if (!card) {
        return {
          ok: false,
          error: 'Server returned an incomplete response while sending. Please refresh.',
        };
      }

      if (studentId) {
        invalidateCachePrefix(teacherRcScope(teacherId, studentId));
      }
      return {
        ok: true,
        report_card: card,
        pushDispatched:
          typeof row.push_dispatched === 'boolean' ? row.push_dispatched : true,
      };
    } catch (err) {
      return {
        ok: false,
        ...mapFailureError(
          err,
          'Could not send report card. Please try again.',
          'send_student_report_card'
        ),
      };
    } finally {
      sendInFlightMap.delete(guardKey);
    }
  })();

  sendInFlightMap.set(guardKey, runPromise);
  return runPromise;
}

// ============================================================================
// PARENT RPC (sent reports only)
// ============================================================================

export async function getParentReportCards(
  parentId: string,
  pin: string,
  studentId?: string,
  month?: string,
  options?: { force?: boolean }
): Promise<StudentReportCardsResult> {
  if (!parentId || !pin) {
    return {
      ok: false,
      report_cards: [],
      error: 'Please sign in again to view report cards.',
    };
  }

  const cleanMonth = month ? normalizeMonthKey(month) : '';
  const cacheKey = `${parentRcScope(parentId)}:${studentId || 'all'}:${cleanMonth || 'all'}`;

  return fetchDeduped(
    cacheKey,
    async () => {
      try {
        const { data, error } = await gatewayRpc('get_parent_report_cards', {
          p_parent_id: parentId,
          p_pin: pin,
          ...(studentId ? { p_student_id: studentId } : {}),
          ...(cleanMonth ? { p_month: cleanMonth } : {}),
        });

        if (error) {
          return {
            ok: false,
            report_cards: [],
            ...mapFailureError(
              error,
              'Could not load report cards. Please try again.',
              'get_parent_report_cards'
            ),
          };
        }

        const top = extractFirstRow(data);
        if (top && (top.ok === false || top.success === false)) {
          return {
            ok: false,
            report_cards: [],
            ...mapFailureError(
              top,
              'Could not load report cards. Please try again.',
              'get_parent_report_cards'
            ),
          };
        }

        // Strict parent safeguard: only display sent reports
        const mapped = extractReportCardsArray(data)
          .map(mapReportCardRow)
          .filter(
            (c): c is StudentReportCard =>
              c !== null && c.status === 'sent' && Boolean(c.sent_at)
          );

        return {
          ok: true,
          report_cards: sortReportCardsNewestFirst(mapped),
        };
      } catch (err) {
        return {
          ok: false,
          report_cards: [],
          ...mapFailureError(
            err,
            'Could not load report cards. Please try again.',
            'get_parent_report_cards'
          ),
        };
      }
    },
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

// ============================================================================
// HEAD / PRINCIPAL ACTION (read-only)
// ============================================================================

export async function getHeadStudentReportCards(
  session: HeadSession,
  studentId: string,
  options?: { force?: boolean }
): Promise<StudentReportCardsResult> {
  if (!session?.accessToken || !session?.schoolId || !studentId) {
    return {
      ok: false,
      report_cards: [],
      error: 'Please sign in again to view report cards.',
    };
  }

  return fetchDeduped(
    headRcScope(session, studentId),
    async () => {
      try {
        const { data, error } = await gatewayAction('head_get_student_report_cards', {
          access_token: session.accessToken,
          head_id: session.headId,
          school_id: session.schoolId,
          student_id: studentId,
        });

        if (error) {
          return {
            ok: false,
            report_cards: [],
            ...mapFailureError(
              error,
              'Could not load report cards. Please try again.',
              'head_get_student_report_cards'
            ),
          };
        }

        const top = extractFirstRow(data);
        if (top && (top.ok === false || top.success === false)) {
          return {
            ok: false,
            report_cards: [],
            ...mapFailureError(
              top,
              'Could not load report cards. Please try again.',
              'head_get_student_report_cards'
            ),
          };
        }

        const mapped = extractReportCardsArray(data)
          .map(mapReportCardRow)
          .filter((c): c is StudentReportCard => c !== null);

        return {
          ok: true,
          report_cards: sortReportCardsNewestFirst(mapped),
        };
      } catch (err) {
        return {
          ok: false,
          report_cards: [],
          ...mapFailureError(
            err,
            'Could not load report cards. Please try again.',
            'head_get_student_report_cards'
          ),
        };
      }
    },
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}
