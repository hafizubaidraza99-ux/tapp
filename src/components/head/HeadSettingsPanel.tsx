import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Save,
  RotateCcw,
  Loader2,
  AlertCircle,
  Building2,
  Clock,
  Users,
  RefreshCw,
  CalendarOff,
  FileText,
  CalendarCheck,
  Bell,
} from 'lucide-react';
import { HeadSchoolSettings, HeadSession, SchoolFunctions } from '../../types';
import {
  buildDefaultHeadSettings,
  getHeadFullSettings,
  headSettingsToSchoolFunctions,
  isValidTimezone,
  updateHeadFullSettings,
  updateHeadFunctions,
  updateStoredHeadTimezone,
} from '../../services/headService';
import { updateSavedHeadTimezone } from '../../services/accountService';
import {
  getTodayIso,
  HeadConfirmDialog,
  HeadErrorState,
  HeadLoadingState,
  ToastMessage,
} from './HeadUI';

interface HeadSettingsPanelProps {
  session: HeadSession;
  onFunctionsUpdated: (fns: SchoolFunctions) => void;
  onTimezoneUpdated?: (timezone: string) => void;
  onToast: (type: ToastMessage['type'], text: string) => void;
}

type AccordionKey =
  | 'school'
  | 'dispatch'
  | 'student_marking'
  | 'cover'
  | 'vacation'
  | 'paper_days'
  | 'leave'
  | 'alerts_functions';

const BASE_TIMEZONES = [
  'Asia/Karachi',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Kolkata',
  'Asia/Dhaka',
  'Asia/London',
  'UTC',
  'America/New_York',
];

interface AccordionCardProps {
  id: AccordionKey;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  isOpen: boolean;
  onToggle: (id: AccordionKey) => void;
  children: React.ReactNode;
}

const AccordionCard: React.FC<AccordionCardProps> = ({
  id,
  title,
  subtitle,
  icon: Icon,
  badge,
  isOpen,
  onToggle,
  children,
}) => (
  <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm overflow-hidden">
    <button
      type="button"
      onClick={() => onToggle(id)}
      className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-bold text-[#1D0410] dark:text-white truncate">{title}</p>
            {badge && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[9px] font-bold shrink-0">
                {badge}
              </span>
            )}
          </div>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
            {subtitle}
          </p>
        </div>
      </div>
      {isOpen ? (
        <ChevronUp className="w-4 h-4 text-neutral-500 shrink-0" />
      ) : (
        <ChevronDown className="w-4 h-4 text-neutral-500 shrink-0" />
      )}
    </button>
    {isOpen && (
      <div className="px-4 pb-4 pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
        {children}
      </div>
    )}
  </div>
);

export const HeadSettingsPanel: React.FC<HeadSettingsPanelProps> = ({
  session,
  onFunctionsUpdated,
  onTimezoneUpdated,
  onToast,
}) => {
  const sessionRef = useRef<HeadSession>(session);
  sessionRef.current = session;

  const [draft, setDraft] = useState<HeadSchoolSettings>(() => buildDefaultHeadSettings(session));
  const [loading, setLoading] = useState<boolean>(true);
  const [loadedFromServer, setLoadedFromServer] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotDeployed, setSaveNotDeployed] = useState<boolean>(false);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);

  const [openSections, setOpenSections] = useState<Record<AccordionKey, boolean>>({
    school: true,
    dispatch: false,
    student_marking: false,
    cover: false,
    vacation: false,
    paper_days: false,
    leave: false,
    alerts_functions: false,
  });

  const toggleSection = (key: AccordionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setSaveError(null);
    setSaveNotDeployed(false);
    const res = await getHeadFullSettings(sessionRef.current);
    setDraft(res.settings);
    setLoadedFromServer(res.loadedFromServer);
    onFunctionsUpdated(headSettingsToSchoolFunctions(res.settings));
    setLoading(false);
  }, [session.headId, session.schoolId, session.accessToken, onFunctionsUpdated]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const timezoneOptions = useMemo(() => {
    const list = [...BASE_TIMEZONES];
    if (draft.timezone && !list.includes(draft.timezone)) {
      list.unshift(draft.timezone);
    }
    return list;
  }, [draft.timezone]);

  const vacationActive = useMemo(() => {
    if (!draft.vacation_start || !draft.vacation_end) return false;
    const today = getTodayIso();
    return today >= draft.vacation_start && today <= draft.vacation_end;
  }, [draft.vacation_start, draft.vacation_end]);

  const validate = (): string | null => {
    if (!draft.school_name.trim()) return 'School name is required.';
    if (!draft.send_time || !draft.cutoff_time) return 'Send time and cutoff time are required.';
    if (draft.cutoff_time < draft.send_time) {
      return 'Cutoff time must be the same as or after send time.';
    }
    if (!Number.isFinite(draft.reminder_after_minutes) || draft.reminder_after_minutes < 0) {
      return 'Reminder minutes must be 0 or greater.';
    }
    if (
      draft.student_marking_start &&
      draft.student_marking_end &&
      draft.student_marking_end <= draft.student_marking_start
    ) {
      return 'Student marking end time must be after start time.';
    }
    if (
      draft.vacation_start &&
      draft.vacation_end &&
      draft.vacation_end < draft.vacation_start
    ) {
      return 'Vacation end date must be on or after start date.';
    }
    if (draft.paper_start && draft.paper_end && draft.paper_end < draft.paper_start) {
      return 'Paper days end date must be on or after start date.';
    }
    if (!Number.isFinite(draft.paper_periods) || draft.paper_periods < 1 || draft.paper_periods > 4) {
      return 'Paper periods must be between 1 and 4.';
    }
    if (!Number.isFinite(draft.leave_max_days) || draft.leave_max_days < 1) {
      return 'Maximum leave days must be at least 1.';
    }
    return null;
  };

  const handleSaveAll = async () => {
    if (saving) return;
    const err = validate();
    if (err) {
      setSaveError(err);
      setSaveNotDeployed(false);
      onToast('error', err);
      return;
    }

    setSaving(true);
    setSaveError(null);
    setSaveNotDeployed(false);
    const savedTimezone = draft.timezone.trim();
    const res = await updateHeadFullSettings(session, draft);
    if (!res.ok) {
      setSaving(false);
      setSaveNotDeployed(Boolean(res.notDeployed));
      setSaveError(res.error || 'Could not save school settings.');
      onToast(
        'error',
        res.notDeployed
          ? 'Settings update endpoint is not deployed on server yet.'
          : res.error || 'Could not save school settings.'
      );
      return;
    }

    // Also persist function/alert toggles via head_update_functions so
    // school_functions stays in sync even if head_update_settings ignores fn_*.
    const desiredFns = headSettingsToSchoolFunctions(draft);
    const fnRes = await updateHeadFunctions(session, desiredFns);
    if (!fnRes.ok && !fnRes.notDeployed) {
      setSaving(false);
      setSaveError(fnRes.error || 'Could not save school feature settings.');
      onToast('error', fnRes.error || 'Could not save school feature settings.');
      return;
    }

    // Update stored head session & saved accounts so reloads stay correct even if
    // get_school_settings omits timezone.
    const validSavedTz = isValidTimezone(savedTimezone) ? savedTimezone : null;
    if (validSavedTz) {
      updateStoredHeadTimezone(session.headId, validSavedTz);
      updateSavedHeadTimezone(session.headId, validSavedTz);
      onTimezoneUpdated?.(validSavedTz);
    }

    // Reload authoritative values from server after save
    const updatedSession: HeadSession = validSavedTz
      ? { ...session, schoolTimezone: validSavedTz }
      : session;
    const reloaded = await getHeadFullSettings(updatedSession);
    setDraft(reloaded.settings);
    setLoadedFromServer(reloaded.loadedFromServer);
    onFunctionsUpdated(headSettingsToSchoolFunctions(reloaded.settings));
    setSaving(false);
    onToast('success', 'All school settings saved.');
  };

  const handleResetDefaults = () => {
    setDraft(buildDefaultHeadSettings(session, { useFactoryTimezone: true }));
    setConfirmReset(false);
    setSaveError(null);
    setSaveNotDeployed(false);
    onToast('info', 'Defaults loaded locally. Tap Save All Settings to apply.');
  };

  if (loading) {
    return <HeadLoadingState label="Loading school settings..." />;
  }

  return (
    <div className="space-y-3 pb-4">
      {!loadedFromServer && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Live server settings could not be loaded; showing defaults. Changes will only persist if
            the server endpoint is deployed.
          </span>
        </div>
      )}

      {saveError && (
        <HeadErrorState
          message={saveError}
          notDeployed={saveNotDeployed}
          onRetry={() => void loadSettings()}
        />
      )}

      {/* 1. School */}
      <AccordionCard
        id="school"
        title="School"
        subtitle={draft.school_name || 'School name & timezone'}
        icon={Building2}
        isOpen={openSections.school}
        onToggle={toggleSection}
      >
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
            School Name
          </label>
          <input
            type="text"
            value={draft.school_name}
            onChange={(e) => setDraft({ ...draft, school_name: e.target.value })}
            className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
            Timezone
          </label>
          <select
            value={draft.timezone}
            onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}
            className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white"
          >
            {timezoneOptions.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>
      </AccordionCard>

      {/* 2. Morning Dispatch & Cutoff */}
      <AccordionCard
        id="dispatch"
        title="Morning Dispatch & Cutoff"
        subtitle={`${draft.send_time} send · ${draft.cutoff_time} cutoff`}
        icon={Clock}
        isOpen={openSections.dispatch}
        onToggle={toggleSection}
      >
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              Send Time
            </label>
            <input
              type="time"
              value={draft.send_time}
              onChange={(e) => setDraft({ ...draft, send_time: e.target.value })}
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              Cutoff Time
            </label>
            <input
              type="time"
              value={draft.cutoff_time}
              onChange={(e) => setDraft({ ...draft, cutoff_time: e.target.value })}
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
            Reminder After (minutes)
          </label>
          <input
            type="number"
            min={0}
            value={draft.reminder_after_minutes}
            onChange={(e) =>
              setDraft({ ...draft, reminder_after_minutes: Math.max(0, Number(e.target.value) || 0) })
            }
            className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-mono text-[#1D0410] dark:text-white"
          />
        </div>

        {/* SINGLE TOGGLE across the entire app */}
        <label className="flex items-start gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.keep_no_reply}
            onChange={(e) => setDraft({ ...draft, keep_no_reply: e.target.checked })}
            className="w-4 h-4 mt-0.5 accent-[#1D0410] dark:accent-[#C9A227] shrink-0"
          />
          <div className="min-w-0">
            <span className="text-xs font-bold text-[#1D0410] dark:text-white block">
              Teachers who do not reply stay No Reply
            </span>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block mt-0.5">
              Untick to count them as Absent at cutoff instead.
            </span>
          </div>
        </label>
      </AccordionCard>

      {/* 3. Student Marking */}
      <AccordionCard
        id="student_marking"
        title="Student Marking"
        subtitle={
          draft.student_marking_start && draft.student_marking_end
            ? `${draft.student_marking_start} – ${draft.student_marking_end}`
            : 'Allowed all day'
        }
        icon={Users}
        isOpen={openSections.student_marking}
        onToggle={toggleSection}
      >
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              Window Start
            </label>
            <input
              type="time"
              value={draft.student_marking_start || ''}
              onChange={(e) =>
                setDraft({ ...draft, student_marking_start: e.target.value || null })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              Window End
            </label>
            <input
              type="time"
              value={draft.student_marking_end || ''}
              onChange={(e) => setDraft({ ...draft, student_marking_end: e.target.value || null })}
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            />
          </div>
        </div>
        <button
          type="button"
          onClick={() =>
            setDraft({ ...draft, student_marking_start: null, student_marking_end: null })
          }
          className="text-[11px] font-semibold text-[#1D0410] dark:text-[#C9A227] underline underline-offset-2"
        >
          Clear window (allow all day)
        </button>
      </AccordionCard>

      {/* 4. Cover & Half Leave */}
      <AccordionCard
        id="cover"
        title="Cover & Half Leave"
        subtitle={draft.cover_mode === 'subject' ? 'Cover by subject' : 'Cover by class teacher'}
        icon={RefreshCw}
        isOpen={openSections.cover}
        onToggle={toggleSection}
      >
        <div className="space-y-2">
          <p className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
            Cover assignment mode
          </p>
          <div className="grid grid-cols-2 gap-2">
            <label
              className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                draft.cover_mode === 'subject'
                  ? 'border-[#1D0410] dark:border-[#C9A227] bg-[#1D0410]/5 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white'
                  : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <input
                type="radio"
                name="cover_mode"
                checked={draft.cover_mode === 'subject'}
                onChange={() => setDraft({ ...draft, cover_mode: 'subject' })}
                className="accent-[#1D0410] dark:accent-[#C9A227]"
              />
              <span>By subject</span>
            </label>
            <label
              className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                draft.cover_mode === 'class'
                  ? 'border-[#1D0410] dark:border-[#C9A227] bg-[#1D0410]/5 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white'
                  : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <input
                type="radio"
                name="cover_mode"
                checked={draft.cover_mode === 'class'}
                onChange={() => setDraft({ ...draft, cover_mode: 'class' })}
                className="accent-[#1D0410] dark:accent-[#C9A227]"
              />
              <span>By class teacher</span>
            </label>
          </div>
        </div>

        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.cover_fallback}
            onChange={(e) => setDraft({ ...draft, cover_fallback: e.target.checked })}
            className="w-4 h-4 mt-0.5 accent-[#1D0410] dark:accent-[#C9A227] shrink-0"
          />
          <span className="text-xs font-medium text-[#1D0410] dark:text-white leading-snug">
            If no relevant teacher is free, assign the period to any free teacher
          </span>
        </label>

        <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 cursor-pointer">
          <span className="text-xs font-semibold text-[#1D0410] dark:text-white">
            Teacher half leave needs approval
          </span>
          <input
            type="checkbox"
            checked={draft.half_leave_requires_approval}
            onChange={(e) => setDraft({ ...draft, half_leave_requires_approval: e.target.checked })}
            className="w-4 h-4 accent-[#1D0410] dark:accent-[#C9A227] shrink-0"
          />
        </label>
      </AccordionCard>

      {/* 5. Vacation */}
      <AccordionCard
        id="vacation"
        title="Vacation"
        subtitle={
          draft.vacation_start && draft.vacation_end
            ? `${draft.vacation_start} → ${draft.vacation_end}`
            : 'No vacation scheduled'
        }
        badge={vacationActive ? 'Active' : undefined}
        icon={CalendarOff}
        isOpen={openSections.vacation}
        onToggle={toggleSection}
      >
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              Start Date
            </label>
            <input
              type="date"
              value={draft.vacation_start || ''}
              onChange={(e) => setDraft({ ...draft, vacation_start: e.target.value || null })}
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              End Date
            </label>
            <input
              type="date"
              value={draft.vacation_end || ''}
              onChange={(e) => setDraft({ ...draft, vacation_end: e.target.value || null })}
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
            Vacation Message
          </label>
          <input
            type="text"
            value={draft.vacation_message || ''}
            onChange={(e) => setDraft({ ...draft, vacation_message: e.target.value || null })}
            placeholder="e.g. Winter vacations"
            className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
          />
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
            Attendance during vacation
          </p>
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 text-xs text-[#1D0410] dark:text-white cursor-pointer">
              <input
                type="radio"
                name="vacation_attendance_required"
                checked={!draft.vacation_attendance_required}
                onChange={() => setDraft({ ...draft, vacation_attendance_required: false })}
                className="accent-[#1D0410] dark:accent-[#C9A227]"
              />
              <span>No full holiday</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-[#1D0410] dark:text-white cursor-pointer">
              <input
                type="radio"
                name="vacation_attendance_required"
                checked={draft.vacation_attendance_required}
                onChange={() => setDraft({ ...draft, vacation_attendance_required: true })}
                className="accent-[#1D0410] dark:accent-[#C9A227]"
              />
              <span>Yes attendance no timetable</span>
            </label>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            setDraft({
              ...draft,
              vacation_start: null,
              vacation_end: null,
              vacation_message: null,
              vacation_attendance_required: false,
            })
          }
          className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 underline underline-offset-2"
        >
          Clear vacation
        </button>
      </AccordionCard>

      {/* 6. Paper Days */}
      <AccordionCard
        id="paper_days"
        title="Paper Days"
        subtitle={
          draft.paper_start && draft.paper_end
            ? `${draft.paper_start} → ${draft.paper_end}`
            : 'Exam period schedule'
        }
        icon={FileText}
        isOpen={openSections.paper_days}
        onToggle={toggleSection}
      >
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              Start Date
            </label>
            <input
              type="date"
              value={draft.paper_start || ''}
              onChange={(e) => setDraft({ ...draft, paper_start: e.target.value || null })}
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              End Date
            </label>
            <input
              type="date"
              value={draft.paper_end || ''}
              onChange={(e) => setDraft({ ...draft, paper_end: e.target.value || null })}
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
            Paper Periods per Day (1–4)
          </label>
          <input
            type="number"
            min={1}
            max={4}
            value={draft.paper_periods}
            onChange={(e) =>
              setDraft({
                ...draft,
                paper_periods: Math.min(4, Math.max(1, Number(e.target.value) || 1)),
              })
            }
            className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-mono text-[#1D0410] dark:text-white"
          />
        </div>

        <label className="flex items-center gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.paper_system_generated}
            onChange={(e) => setDraft({ ...draft, paper_system_generated: e.target.checked })}
            className="w-4 h-4 accent-[#1D0410] dark:accent-[#C9A227] shrink-0"
          />
          <span className="text-xs font-medium text-[#1D0410] dark:text-white">
            Paper duty schedule generated automatically
          </span>
        </label>

        <button
          type="button"
          onClick={() =>
            setDraft({
              ...draft,
              paper_start: null,
              paper_end: null,
              paper_system_generated: false,
            })
          }
          className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 underline underline-offset-2"
        >
          Clear paper days
        </button>
      </AccordionCard>

      {/* 7. Leave */}
      <AccordionCard
        id="leave"
        title="Leave"
        subtitle={`Max ${draft.leave_max_days} days · ${draft.leave_receiver === 'head_teacher' ? 'Head teacher' : 'Principal'}`}
        icon={CalendarCheck}
        isOpen={openSections.leave}
        onToggle={toggleSection}
      >
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              Leave Receiver
            </label>
            <select
              value={draft.leave_receiver}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  leave_receiver:
                    e.target.value === 'head_teacher' ? 'head_teacher' : 'principal',
                })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white"
            >
              <option value="principal">Principal</option>
              <option value="head_teacher">Head teacher</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              Max Leave Days
            </label>
            <input
              type="number"
              min={1}
              value={draft.leave_max_days}
              onChange={(e) =>
                setDraft({ ...draft, leave_max_days: Math.max(1, Number(e.target.value) || 1) })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-mono text-[#1D0410] dark:text-white"
            />
          </div>
        </div>

        <label className="flex items-center gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.leave_approval_required}
            onChange={(e) => setDraft({ ...draft, leave_approval_required: e.target.checked })}
            className="w-4 h-4 accent-[#1D0410] dark:accent-[#C9A227] shrink-0"
          />
          <span className="text-xs font-medium text-[#1D0410] dark:text-white">
            Student leave applications require approval
          </span>
        </label>
      </AccordionCard>

      {/* 8. Alerts & Functions */}
      <AccordionCard
        id="alerts_functions"
        title="Alerts & Functions"
        subtitle="Parent alerts & active school modules"
        icon={Bell}
        isOpen={openSections.alerts_functions}
        onToggle={toggleSection}
      >
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 pb-1">
            Alerts
          </p>
          {[
            {
              key: 'absent_alert_enabled' as const,
              label: 'Absent Alert',
              desc: 'Notify parents when child is marked absent',
            },
            {
              key: 'monthly_report_enabled' as const,
              label: 'Monthly Report',
              desc: 'Send monthly student attendance & remarks',
            },
            {
              key: 'fee_reminder_enabled' as const,
              label: 'Fee Reminder',
              desc: 'Send fee reminders to parents',
            },
          ].map((item) => (
            <label
              key={item.key}
              className="py-2 flex items-center justify-between gap-3 cursor-pointer border-b border-neutral-100 dark:border-neutral-800 last:border-b-0"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#1D0410] dark:text-white">{item.label}</p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={draft[item.key]}
                onChange={(e) => setDraft({ ...draft, [item.key]: e.target.checked })}
                className="w-4 h-4 accent-[#1D0410] dark:accent-[#C9A227] shrink-0"
              />
            </label>
          ))}
        </div>

        <div className="space-y-1 pt-2 border-t border-neutral-200 dark:border-neutral-800">
          <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 pb-1">
            Functions
          </p>
          {[
            {
              key: 'fn_teacher_attendance' as const,
              label: 'Teacher Attendance',
              desc: 'Daily teacher check-in & cutoff reports',
            },
            {
              key: 'fn_student_attendance' as const,
              label: 'Student Attendance',
              desc: 'Class student attendance marking',
            },
            {
              key: 'fn_fees' as const,
              label: 'Fees',
              desc: 'Fee challans & payment tracking',
            },
            {
              key: 'fn_announcements' as const,
              label: 'Announcements',
              desc: 'School notices & broadcasts',
            },
          ].map((item) => (
            <label
              key={item.key}
              className="py-2 flex items-center justify-between gap-3 cursor-pointer border-b border-neutral-100 dark:border-neutral-800 last:border-b-0"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#1D0410] dark:text-white">{item.label}</p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={draft[item.key]}
                onChange={(e) => setDraft({ ...draft, [item.key]: e.target.checked })}
                className="w-4 h-4 accent-[#1D0410] dark:accent-[#C9A227] shrink-0"
              />
            </label>
          ))}
        </div>
      </AccordionCard>

      {/* Single Save All Settings + Reset Defaults */}
      <div className="space-y-2 pt-1">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSaveAll()}
          className="w-full min-h-[46px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          <span>{saving ? 'Saving All Settings...' : 'Save All Settings'}</span>
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => setConfirmReset(true)}
          className="w-full min-h-[42px] rounded-xl bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset Defaults</span>
        </button>
      </div>

      <HeadConfirmDialog
        open={confirmReset}
        title="Reset to defaults?"
        description="This resets the form values on this screen to default settings. Nothing is changed on the server until you tap Save All Settings."
        confirmLabel="Reset Form"
        danger
        onConfirm={handleResetDefaults}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  );
};
