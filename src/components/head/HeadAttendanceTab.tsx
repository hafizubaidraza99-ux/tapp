import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Search,
  RefreshCw,
  CalendarCheck,
  Users,
  X,
  Phone,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Check,
  CalendarOff,
  FileText,
} from 'lucide-react';
import {
  AttendanceStatus,
  HeadAttendanceWeekData,
  HeadClassAttendanceSummary,
  HeadHalfLeaveItem,
  HeadSchoolSettings,
  HeadSession,
  HeadTeacherAttendanceRow,
  SchoolFunctions,
} from '../../types';
import {
  decideHeadHalfLeave,
  getHeadAttendance,
  getHeadAttendanceWeek,
  getHeadFullSettings,
  getHeadHalfLeaves,
  getHeadTeachers,
  peekHeadAttendanceCache,
  peekHeadHalfLeavesCache,
  peekHeadSettingsCache,
  setHeadTeacherAttendance,
} from '../../services/headService';
import {
  getTodayIso,
  HeadConfirmDialog,
  HeadEmptyState,
  HeadErrorState,
  HeadLoadingState,
  ToastMessage,
} from './HeadUI';
import { getTodayDateString, isCutoffPassed } from '../../utils/dateUtils';
import { isWorkingDayOnDate } from '../../utils/workingDays';

interface HeadAttendanceTabProps {
  session: HeadSession;
  schoolFunctions: SchoolFunctions;
  onToast: (type: ToastMessage['type'], text: string) => void;
}

const STATUS_OPTIONS: { value: AttendanceStatus; label: string }[] = [
  { value: 'present', label: 'Present' },
  { value: 'late', label: 'Late' },
  { value: 'absent', label: 'Absent' },
  { value: 'no_reply', label: 'No Reply' },
  { value: 'pending', label: 'Pending' },
];

function statusBadgeClass(status: AttendanceStatus): string {
  switch (status) {
    case 'present':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300';
    case 'absent':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300';
    case 'late':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300';
    case 'no_reply':
      return 'bg-neutral-200 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200';
    default:
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300';
  }
}

function statusShort(status: AttendanceStatus): string {
  switch (status) {
    case 'present':
      return 'P';
    case 'late':
      return 'L';
    case 'absent':
      return 'A';
    case 'no_reply':
      return 'NR';
    default:
      return '—';
  }
}

function statusLabel(status: AttendanceStatus): string {
  return STATUS_OPTIONS.find((s) => s.value === status)?.label || status;
}

function getMondayIso(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return getTodayIso();
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

function shiftDaysIso(isoDate: string, delta: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export const HeadAttendanceTab: React.FC<HeadAttendanceTabProps> = ({
  session,
  schoolFunctions,
  onToast,
}) => {
  const initialDate = getTodayIso();
  const initialAtt = peekHeadAttendanceCache(session, initialDate);
  const initialSettings = peekHeadSettingsCache(session);
  const initialHalf = peekHeadHalfLeavesCache(session);

  const [viewMode, setViewMode] = useState<'daily' | 'week'>('daily');
  const [date, setDate] = useState<string>(initialDate);
  const [teachers, setTeachers] = useState<HeadTeacherAttendanceRow[]>(
    initialAtt?.teachers || []
  );
  const [teacherWorkingDaysMap, setTeacherWorkingDaysMap] = useState<Record<string, number[]>>({});
  const [classes, setClasses] = useState<HeadClassAttendanceSummary[]>(
    initialAtt?.classes || []
  );
  const [settings, setSettings] = useState<HeadSchoolSettings | null>(
    initialSettings?.settings || null
  );
  const [loading, setLoading] = useState<boolean>(!initialAtt);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState<boolean>(false);

  const [search, setSearch] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<AttendanceStatus | 'all'>('all');
  const [selectedTeacher, setSelectedTeacher] = useState<HeadTeacherAttendanceRow | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState<boolean>(false);

  // Half-leave requests
  const [halfLeaves, setHalfLeaves] = useState<HeadHalfLeaveItem[]>(initialHalf || []);
  const [halfLeavesError, setHalfLeavesError] = useState<string | null>(null);
  const [halfLeavesNotDeployed, setHalfLeavesNotDeployed] = useState<boolean>(false);
  const [confirmHalfLeave, setConfirmHalfLeave] = useState<{
    item: HeadHalfLeaveItem;
    approve: boolean;
  } | null>(null);
  const [decidingHalf, setDecidingHalf] = useState<boolean>(false);

  // Week view
  const [weekStart, setWeekStart] = useState<string>(() => getMondayIso(getTodayIso()));
  const [weekData, setWeekData] = useState<HeadAttendanceWeekData | null>(null);
  const [weekLoading, setWeekLoading] = useState<boolean>(false);
  const [weekError, setWeekError] = useState<string | null>(null);
  const [weekNotDeployed, setWeekNotDeployed] = useState<boolean>(false);

  const loadAttendance = useCallback(
    async (manual = false) => {
      const cached = peekHeadAttendanceCache(session, date);
      if (manual) {
        setRefreshing(true);
      } else if (cached) {
        setTeachers(cached.teachers);
        setClasses(cached.classes);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setError(null);
      setNotDeployed(false);

      const force = manual;

      // Secondary non-blocking calls: update banners & half-leave requests independently
      void getHeadFullSettings(session, { force })
        .then((sRes) => {
          setSettings(sRes.settings);
        })
        .catch(() => {});

      void getHeadHalfLeaves(session, { force })
        .then((hRes) => {
          if (hRes.ok && hRes.data) {
            setHalfLeaves(hRes.data);
            setHalfLeavesError(null);
            setHalfLeavesNotDeployed(false);
          } else {
            setHalfLeaves([]);
            setHalfLeavesNotDeployed(Boolean(hRes.notDeployed));
            setHalfLeavesError(hRes.error || null);
          }
        })
        .catch(() => {});

      void getHeadTeachers(session, { force })
        .then((tRes) => {
          if (tRes.ok && Array.isArray(tRes.data)) {
            const wdMap: Record<string, number[]> = {};
            tRes.data.forEach((t) => {
              if (t.id && Array.isArray(t.working_days) && t.working_days.length > 0) {
                wdMap[t.id] = t.working_days;
              }
            });
            setTeacherWorkingDaysMap(wdMap);
          }
        })
        .catch(() => {});

      const res = await getHeadAttendance(session, date, { force });

      if (res.ok && res.data) {
        setTeachers(res.data.teachers);
        setClasses(res.data.classes);
      } else if (!cached || manual) {
        setTeachers([]);
        setClasses([]);
        setNotDeployed(Boolean(res.notDeployed));
        setError(res.error || 'Could not load attendance.');
      }

      setLoading(false);
      setRefreshing(false);
    },
    [session, date]
  );

  const loadWeek = useCallback(async () => {
    setWeekLoading(true);
    setWeekError(null);
    setWeekNotDeployed(false);
    const res = await getHeadAttendanceWeek(session, weekStart);
    if (res.ok && res.data) {
      setWeekData(res.data);
    } else {
      setWeekData(null);
      setWeekNotDeployed(Boolean(res.notDeployed));
      setWeekError(res.error || 'Could not load weekly attendance.');
    }
    setWeekLoading(false);
  }, [session, weekStart]);

  useEffect(() => {
    void loadAttendance(false);
  }, [loadAttendance]);

  useEffect(() => {
    if (viewMode === 'week') void loadWeek();
  }, [viewMode, loadWeek]);

  const activeBanner = useMemo(() => {
    if (!settings) return null;
    if (
      settings.vacation_start &&
      settings.vacation_end &&
      date >= settings.vacation_start &&
      date <= settings.vacation_end
    ) {
      return {
        type: 'vacation' as const,
        title: `Vacation Active (${settings.vacation_start} → ${settings.vacation_end})`,
        subtitle:
          settings.vacation_message ||
          (settings.vacation_attendance_required
            ? 'Attendance required, no timetable.'
            : 'Full holiday.'),
      };
    }
    if (
      settings.paper_start &&
      settings.paper_end &&
      date >= settings.paper_start &&
      date <= settings.paper_end
    ) {
      return {
        type: 'paper' as const,
        title: `Paper Days Active (${settings.paper_start} → ${settings.paper_end})`,
        subtitle: `${settings.paper_periods} exam period(s) per day.`,
      };
    }
    return null;
  }, [settings, date]);

  const effectiveTeachers = useMemo(() => {
    const todayInSchoolTz = getTodayDateString(session.schoolTimezone);
    const cutoffPassedToday = isCutoffPassed(
      settings?.cutoff_time || '08:00',
      session.schoolTimezone
    ).passed;
    const isPastOrAfterCutoff =
      date < todayInSchoolTz || (date === todayInSchoolTz && cutoffPassedToday);
    const keepNoReply = settings?.keep_no_reply !== false;

    return teachers.reduce<HeadTeacherAttendanceRow[]>((acc, t) => {
      const wd = teacherWorkingDaysMap[t.id];
      const isOffDay = Array.isArray(wd) && wd.length > 0 && !isWorkingDayOnDate(wd, date);
      if (isOffDay && !t.reply_at && (t.status === 'pending' || t.status === 'no_reply')) {
        return acc;
      }
      if (isPastOrAfterCutoff && !isOffDay && t.status === 'pending') {
        acc.push({ ...t, status: (keepNoReply ? 'no_reply' : 'absent') as AttendanceStatus });
      } else {
        acc.push(t);
      }
      return acc;
    }, []);
  }, [
    teachers,
    teacherWorkingDaysMap,
    date,
    session.schoolTimezone,
    settings?.cutoff_time,
    settings?.keep_no_reply,
  ]);

  const counts = useMemo(() => {
    const c = { all: effectiveTeachers.length, present: 0, absent: 0, late: 0, no_reply: 0, pending: 0 };
    for (const t of effectiveTeachers) {
      c[t.status] += 1;
    }
    return c;
  }, [effectiveTeachers]);

  const filteredTeachers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return effectiveTeachers.filter((t) => {
      if (filterStatus !== 'all' && t.status !== filterStatus) return false;
      if (
        q &&
        !t.name.toLowerCase().includes(q) &&
        !(t.subject_name || '').toLowerCase().includes(q) &&
        !(t.class_name || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [effectiveTeachers, filterStatus, search]);

  const handleChangeStatus = async (status: AttendanceStatus) => {
    if (!selectedTeacher || updatingStatus) return;
    const teacher = selectedTeacher;
    setUpdatingStatus(true);
    const res = await setHeadTeacherAttendance(session, {
      teacher_id: teacher.id,
      date,
      status,
    });

    if (res.ok) {
      setTeachers((prev) =>
        prev.map((t) => (t.id === teacher.id ? { ...t, status } : t))
      );
      setSelectedTeacher((prev) => (prev && prev.id === teacher.id ? { ...prev, status } : prev));
      await loadAttendance(true);
      setUpdatingStatus(false);
      setSelectedTeacher(null);
      onToast('success', `${teacher.name} marked ${statusLabel(status)}.`);
    } else {
      setUpdatingStatus(false);
      onToast('error', res.error || 'Could not update teacher attendance.');
    }
  };

  const handleDecideHalfLeave = async () => {
    if (!confirmHalfLeave || decidingHalf) return;
    const target = confirmHalfLeave;
    setDecidingHalf(true);
    const res = await decideHeadHalfLeave(session, {
      leave_id: target.item.id,
      approve: target.approve,
    });
    if (res.ok) {
      setHalfLeaves((prev) => prev.filter((h) => h.id !== target.item.id));
      await loadAttendance(true);
      setDecidingHalf(false);
      setConfirmHalfLeave(null);
      onToast(
        'success',
        `Half-leave ${target.approve ? 'approved' : 'rejected'}.`
      );
    } else {
      setDecidingHalf(false);
      setConfirmHalfLeave(null);
      onToast(
        'error',
        res.notDeployed
          ? 'Half-leave endpoint is not deployed on server yet.'
          : res.error || 'Could not update half-leave request.'
      );
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-4">
      {/* View Mode Switcher */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setViewMode('daily')}
          className={`min-h-[38px] rounded-xl text-xs font-bold border ${
            viewMode === 'daily'
              ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
              : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
          }`}
        >
          Daily View
        </button>
        <button
          type="button"
          onClick={() => setViewMode('week')}
          className={`min-h-[38px] rounded-xl text-xs font-bold border ${
            viewMode === 'week'
              ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
              : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
          }`}
        >
          Week View
        </button>
      </div>

      {/* Vacation / Paper Banner */}
      {activeBanner && (
        <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
          {activeBanner.type === 'vacation' ? (
            <CalendarOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          ) : (
            <FileText className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          )}
          <div className="min-w-0">
            <p className="font-bold">{activeBanner.title}</p>
            <p className="text-[11px] opacity-90">{activeBanner.subtitle}</p>
          </div>
        </div>
      )}

      {viewMode === 'week' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setWeekStart((prev) => shiftDaysIso(prev, -7))}
              aria-label="Previous week"
              className="w-10 h-10 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-bold font-mono text-[#1D0410] dark:text-white">
              {weekStart} → {shiftDaysIso(weekStart, 6)}
            </span>
            <button
              type="button"
              onClick={() => setWeekStart((prev) => shiftDaysIso(prev, 7))}
              aria-label="Next week"
              className="w-10 h-10 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {weekLoading ? (
            <HeadLoadingState label="Loading weekly attendance..." />
          ) : weekError ? (
            <HeadErrorState
              message={weekError}
              notDeployed={weekNotDeployed}
              onRetry={() => void loadWeek()}
            />
          ) : !weekData || weekData.teachers.length === 0 ? (
            <HeadEmptyState
              icon={CalendarCheck}
              title="No weekly attendance data"
              subtitle="Try navigating to another week."
            />
          ) : (
            <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm overflow-x-auto p-3">
              <table className="w-full text-[11px] border-collapse">
                <thead>
                  <tr className="text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
                    <th className="text-left py-1.5 pr-2 font-semibold whitespace-nowrap">
                      Teacher
                    </th>
                    {weekData.dates.map((dt) => (
                      <th key={dt} className="text-center py-1.5 px-1 font-mono font-semibold">
                        {dt.slice(8, 10)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {weekData.teachers.map((row) => (
                    <tr key={row.teacher_id}>
                      <td className="py-2 pr-2 font-semibold text-[#1D0410] dark:text-white whitespace-nowrap">
                        {row.name}
                      </td>
                      {weekData.dates.map((dt) => {
                        const st = row.days[dt] || 'pending';
                        return (
                          <td key={dt} className="py-2 px-1 text-center">
                            <span
                              className={`inline-block min-w-[24px] py-0.5 px-1 rounded text-[10px] font-bold ${statusBadgeClass(
                                st
                              )}`}
                            >
                              {statusShort(st)}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Date + Refresh */}
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value || getTodayIso())}
              aria-label="Attendance date"
              className="flex-1 min-h-[44px] h-11 px-3.5 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 text-xs font-semibold"
            />
            <button
              type="button"
              onClick={() => void loadAttendance(true)}
              disabled={loading || refreshing}
              aria-label="Refresh attendance"
              className="w-11 h-11 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] flex items-center justify-center shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {loading ? (
            <HeadLoadingState label="Loading attendance..." />
          ) : error ? (
            <HeadErrorState
              message={error}
              notDeployed={notDeployed}
              onRetry={() => void loadAttendance(true)}
            />
          ) : (
            <>
              {schoolFunctions.teacher_attendance && (
                <div className="space-y-3">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1 flex items-center gap-1.5">
                    <CalendarCheck className="w-3.5 h-3.5 text-[#C9A227]" />
                    <span>Teacher Attendance ({counts.all})</span>
                  </h2>

                  {/* Filter Chips */}
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setFilterStatus('all')}
                      className={`min-h-[34px] px-3 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 border ${
                        filterStatus === 'all'
                          ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                          : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
                      }`}
                    >
                      All ({counts.all})
                    </button>
                    {STATUS_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFilterStatus(opt.value)}
                        className={`min-h-[34px] px-3 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 border ${
                          filterStatus === opt.value
                            ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                            : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
                        }`}
                      >
                        {opt.label} ({counts[opt.value]})
                      </button>
                    ))}
                  </div>

                  {/* Search */}
                  <div className="space-y-1">
                    <div className="relative">
                      <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Filter by teacher or class..."
                        className="w-full min-h-[42px] h-10 pl-9 pr-9 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 border border-neutral-300 dark:border-neutral-700 text-xs"
                      />
                      {search && (
                        <button
                          type="button"
                          onClick={() => setSearch('')}
                          aria-label="Clear search"
                          className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 absolute right-2 top-1/2 -translate-y-1/2"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 text-right">
                      Showing {filteredTeachers.length} of {effectiveTeachers.length}
                    </p>
                  </div>

                  {filteredTeachers.length === 0 ? (
                    <HeadEmptyState
                      icon={CalendarCheck}
                      title={
                        search.trim()
                          ? `No results for "${search.trim()}"`
                          : 'No matching teachers'
                      }
                      subtitle="Try changing the filter or search term."
                    />
                  ) : (
                    <div className="space-y-2">
                      {filteredTeachers.map((teacher) => (
                        <button
                          key={teacher.id}
                          type="button"
                          onClick={() => setSelectedTeacher(teacher)}
                          className="w-full p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 text-left shadow-sm active:scale-[0.99]"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                              {teacher.name}
                            </p>
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                              {[teacher.subject_name, teacher.class_name, teacher.phone]
                                .filter(Boolean)
                                .join(' · ') || 'Staff'}
                            </p>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 ${statusBadgeClass(
                              teacher.status
                            )}`}
                          >
                            {statusLabel(teacher.status)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Half-Leave Requests */}
              <div className="space-y-2 pt-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
                  Teacher Half-Leave Requests ({halfLeaves.length})
                </h2>
                {halfLeavesError && halfLeavesNotDeployed ? (
                  <HeadErrorState message={halfLeavesError} notDeployed />
                ) : halfLeaves.length === 0 ? (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-3 text-center">
                    No half-leave requests.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {halfLeaves.map((hl) => (
                      <div
                        key={hl.id}
                        className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                              {hl.teacher_name}
                            </p>
                            <p className="text-[11px] text-neutral-500">
                              {[hl.date, hl.half_type, hl.from_period ? `From P${hl.from_period}` : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 text-[10px] font-bold capitalize shrink-0">
                            {hl.status}
                          </span>
                        </div>
                        {hl.reason && (
                          <p className="text-xs text-neutral-600 dark:text-neutral-300">
                            {hl.reason}
                          </p>
                        )}
                        {hl.status === 'pending' && (
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmHalfLeave({ item: hl, approve: false })}
                              className="min-h-[38px] rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center justify-center gap-1"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmHalfLeave({ item: hl, approve: true })}
                              className="min-h-[38px] rounded-xl bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Student Attendance Summary by Class */}
              {schoolFunctions.student_attendance && (
                <div className="space-y-2.5 pt-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#C9A227]" />
                    <span>Student Attendance by Class</span>
                  </h2>
                  {classes.length === 0 ? (
                    <HeadEmptyState
                      icon={Users}
                      title="No student attendance yet"
                      subtitle="Class summaries appear here once teachers mark attendance."
                    />
                  ) : (
                    <div className="space-y-2">
                      {classes.map((cls) => (
                        <div
                          key={cls.class_id}
                          className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 space-y-2 shadow-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                              {cls.class_name}
                            </p>
                            <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 shrink-0">
                              {`${cls.total_students} ${cls.total_students === 1 ? 'student' : 'students'}`}
                            </span>
                          </div>
                          {cls.total_students === 0 ? (
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 py-1">
                              No students in this class
                            </p>
                          ) : (
                            <div className="grid grid-cols-4 gap-1.5 text-center">
                              <div className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30">
                                <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                                  {cls.present_count}
                                </p>
                                <p className="text-[9px] text-emerald-800 dark:text-emerald-200">
                                  P
                                </p>
                              </div>
                              <div className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/30">
                                <p className="text-xs font-bold text-rose-700 dark:text-rose-300 tabular-nums">
                                  {cls.absent_count}
                                </p>
                                <p className="text-[9px] text-rose-800 dark:text-rose-200">A</p>
                              </div>
                              <div className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30">
                                <p className="text-xs font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                                  {cls.late_count}
                                </p>
                                <p className="text-[9px] text-amber-800 dark:text-amber-200">L</p>
                              </div>
                              <div className="p-1.5 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A]">
                                <p className="text-xs font-bold text-neutral-700 dark:text-neutral-300 tabular-nums">
                                  {cls.unmarked_count}
                                </p>
                                <p className="text-[9px] text-neutral-600 dark:text-neutral-400">
                                  Left
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* Teacher Detail & Status Update Sheet */}
      {selectedTeacher && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#1D0410] dark:text-white truncate">
                  {selectedTeacher.name}
                </h3>
                <div className="flex flex-wrap gap-3 text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                  {selectedTeacher.phone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="w-3 h-3" />
                      {selectedTeacher.phone}
                    </span>
                  )}
                  {(selectedTeacher.subject_name || selectedTeacher.class_name) && (
                    <span className="inline-flex items-center gap-1">
                      <BookOpen className="w-3 h-3" />
                      {[selectedTeacher.subject_name, selectedTeacher.class_name]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={updatingStatus}
                onClick={() => setSelectedTeacher(null)}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Change Status for {date}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {STATUS_OPTIONS.map((opt) => {
                  const isCurrent = selectedTeacher.status === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={updatingStatus || isCurrent}
                      onClick={() => void handleChangeStatus(opt.value)}
                      className={`min-h-[44px] px-3 rounded-xl text-xs font-bold border transition-all disabled:opacity-50 ${
                        isCurrent
                          ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                          : 'bg-neutral-50 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white border-neutral-300 dark:border-neutral-700 hover:border-[#C9A227]'
                      }`}
                    >
                      {opt.label}
                      {isCurrent ? ' (Current)' : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      <HeadConfirmDialog
        open={Boolean(confirmHalfLeave)}
        title={confirmHalfLeave?.approve ? 'Approve half-leave?' : 'Reject half-leave?'}
        description={`${confirmHalfLeave?.approve ? 'Approve' : 'Reject'} half-leave for ${confirmHalfLeave?.item.teacher_name || 'this teacher'} on ${confirmHalfLeave?.item.date || ''}?`}
        confirmLabel={confirmHalfLeave?.approve ? 'Approve' : 'Reject'}
        danger={!confirmHalfLeave?.approve}
        loading={decidingHalf}
        onConfirm={() => void handleDecideHalfLeave()}
        onCancel={() => setConfirmHalfLeave(null)}
      />
    </div>
  );
};
