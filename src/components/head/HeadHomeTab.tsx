import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  CalendarCheck,
  GraduationCap,
  BookOpen,
  Users,
  Receipt,
  CalendarPlus,
  MessageSquare,
  Megaphone,
  UserPlus,
  RefreshCw,
  AlertTriangle,
  X,
} from 'lucide-react';
import {
  AttendanceStatus,
  HeadClassAttendanceSummary,
  HeadDashboardStats,
  HeadFeeSummary,
  HeadMoreSection,
  HeadSchoolSettings,
  HeadSession,
  HeadTabKey,
  HeadTeacherAttendanceRow,
  SchoolFunctions,
} from '../../types';
import {
  getHeadAttendance,
  getHeadDashboard,
  getHeadFees,
  getHeadFullSettings,
  peekHeadAttendanceCache,
  peekHeadDashboardCache,
  peekHeadFeesCache,
  peekHeadSettingsCache,
  setHeadTeacherAttendance,
} from '../../services/headService';
import {
  formatMoney,
  getTodayIso,
  HeadErrorState,
  HeadLoadingState,
  ToastMessage,
} from './HeadUI';
import { getTodayDateString, isCutoffPassed } from '../../utils/dateUtils';

interface HeadHomeTabProps {
  session: HeadSession;
  schoolFunctions: SchoolFunctions;
  chatUnreadCount: number;
  chatUnreadLoaded?: boolean;
  onNavigateTab: (tab: HeadTabKey) => void;
  onNavigateMore: (section: HeadMoreSection) => void;
  onQuickAddTeacher?: () => void;
  onPendingLeaveCount: (count: number) => void;
  onToast?: (type: ToastMessage['type'], text: string) => void;
}

type AnalyticsTab = 'teachers' | 'students' | 'fees';

const STATUS_OPTIONS: { value: AttendanceStatus; label: string }[] = [
  { value: 'present', label: 'Present' },
  { value: 'absent', label: 'Absent' },
  { value: 'late', label: 'Late' },
  { value: 'no_reply', label: 'No Reply' },
  { value: 'pending', label: 'Pending' },
];

export const HeadHomeTab: React.FC<HeadHomeTabProps> = ({
  session,
  schoolFunctions,
  chatUnreadCount,
  chatUnreadLoaded = false,
  onNavigateTab,
  onNavigateMore,
  onQuickAddTeacher,
  onPendingLeaveCount,
  onToast,
}) => {
  const initialToday = getTodayIso();
  const initialMonth = new Date().toISOString().slice(0, 7);
  const initialDashboard = peekHeadDashboardCache(session, initialToday);
  const initialAttendance = peekHeadAttendanceCache(session, initialToday);
  const initialFees = peekHeadFeesCache(session, { month: initialMonth });

  const [stats, setStats] = useState<HeadDashboardStats | null>(initialDashboard);
  const [teacherRows, setTeacherRows] = useState<HeadTeacherAttendanceRow[]>(
    initialAttendance?.teachers || []
  );
  const [classRows, setClassRows] = useState<HeadClassAttendanceSummary[]>(
    initialAttendance?.classes || []
  );
  const [feeSummary, setFeeSummary] = useState<HeadFeeSummary | null>(
    initialFees?.summary || null
  );
  const initialSettings = peekHeadSettingsCache(session);
  const [schoolSettings, setSchoolSettings] = useState<HeadSchoolSettings | null>(
    initialSettings?.settings || null
  );
  const [loading, setLoading] = useState<boolean>(!initialDashboard);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState<boolean>(false);

  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTab>(() => {
    if (schoolFunctions.teacher_attendance) return 'teachers';
    if (schoolFunctions.student_attendance) return 'students';
    return 'fees';
  });

  // Quick Change Status modal from Immediate Follow-ups
  const [selectedTeacher, setSelectedTeacher] = useState<HeadTeacherAttendanceRow | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState<boolean>(false);

  const todayIso = getTodayIso();
  const todayDisplay = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const loadDashboard = useCallback(
    async (manual = false) => {
      const currentMonth = new Date().toISOString().slice(0, 7);
      const cached = peekHeadDashboardCache(session, todayIso);
      if (manual) {
        setRefreshing(true);
      } else if (cached) {
        setStats(cached);
        setLoading(false);
        const cachedAtt = peekHeadAttendanceCache(session, todayIso);
        if (cachedAtt) {
          setTeacherRows(cachedAtt.teachers);
          setClassRows(cachedAtt.classes);
        }
        const cachedFees = peekHeadFeesCache(session, { month: currentMonth });
        if (cachedFees) setFeeSummary(cachedFees.summary);
      } else {
        setLoading(true);
      }
      setError(null);
      setNotDeployed(false);

      const force = manual;
      const [dRes, aRes, fRes, sRes] = await Promise.all([
        getHeadDashboard(session, todayIso, { force }),
        schoolFunctions.teacher_attendance || schoolFunctions.student_attendance
          ? getHeadAttendance(session, todayIso, { force })
          : Promise.resolve(null),
        schoolFunctions.fees
          ? getHeadFees(session, { month: currentMonth }, { force })
          : Promise.resolve(null),
        getHeadFullSettings(session, { force }).catch(() => null),
      ]);

      if (sRes?.settings) {
        setSchoolSettings(sRes.settings);
      }

      if (dRes.ok && dRes.data) {
        setStats(dRes.data);
        onPendingLeaveCount(dRes.data.pending_leave_count);
      } else if (!cached || manual) {
        setStats(null);
        setNotDeployed(Boolean(dRes.notDeployed));
        setError(dRes.error || 'Could not load dashboard summary.');
      }

      if (aRes && aRes.ok && aRes.data) {
        setTeacherRows(aRes.data.teachers);
        setClassRows(aRes.data.classes);
      }
      if (fRes && fRes.ok && fRes.data) {
        setFeeSummary(fRes.data.summary);
      }

      setLoading(false);
      setRefreshing(false);
    },
    [
      session,
      todayIso,
      onPendingLeaveCount,
      schoolFunctions.teacher_attendance,
      schoolFunctions.student_attendance,
      schoolFunctions.fees,
    ]
  );

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  // Keep analyticsTab valid when fn_* toggles change
  useEffect(() => {
    if (analyticsTab === 'teachers' && !schoolFunctions.teacher_attendance) {
      if (schoolFunctions.student_attendance) setAnalyticsTab('students');
      else if (schoolFunctions.fees) setAnalyticsTab('fees');
    } else if (analyticsTab === 'students' && !schoolFunctions.student_attendance) {
      if (schoolFunctions.teacher_attendance) setAnalyticsTab('teachers');
      else if (schoolFunctions.fees) setAnalyticsTab('fees');
    } else if (analyticsTab === 'fees' && !schoolFunctions.fees) {
      if (schoolFunctions.teacher_attendance) setAnalyticsTab('teachers');
      else if (schoolFunctions.student_attendance) setAnalyticsTab('students');
    }
  }, [analyticsTab, schoolFunctions]);

  const effectiveUnread = chatUnreadLoaded
    ? chatUnreadCount
    : Math.max(chatUnreadCount, stats?.unread_chats_count ?? 0);

  const effectiveTeacherRows = useMemo(() => {
    const todayInSchoolTz = getTodayDateString(session.schoolTimezone);
    const cutoffPassed = isCutoffPassed(
      schoolSettings?.cutoff_time || '08:00',
      session.schoolTimezone
    ).passed;
    const isPastOrAfterCutoff =
      todayIso < todayInSchoolTz || (todayIso === todayInSchoolTz && cutoffPassed);
    if (!isPastOrAfterCutoff) return teacherRows;
    const keepNoReply = schoolSettings?.keep_no_reply !== false;
    return teacherRows.map((t) =>
      t.status === 'pending'
        ? { ...t, status: (keepNoReply ? 'no_reply' : 'absent') as AttendanceStatus }
        : t
    );
  }, [teacherRows, todayIso, session.schoolTimezone, schoolSettings?.cutoff_time, schoolSettings?.keep_no_reply]);

  const effectiveTeacherCounts = useMemo(() => {
    if (!stats) return null;
    if (effectiveTeacherRows.length === 0) return stats;
    let present = 0;
    let late = 0;
    let absent = 0;
    let no_reply = 0;
    let pending = 0;
    for (const t of effectiveTeacherRows) {
      if (t.status === 'present') present += 1;
      else if (t.status === 'late') late += 1;
      else if (t.status === 'absent') absent += 1;
      else if (t.status === 'no_reply') no_reply += 1;
      else pending += 1;
    }
    return {
      ...stats,
      teachers_present: present,
      teachers_late: late,
      teachers_absent: absent,
      teachers_no_reply: no_reply,
      teachers_pending: pending,
    };
  }, [stats, effectiveTeacherRows]);

  const followUps = useMemo(() => {
    return effectiveTeacherRows.filter(
      (t) => t.status === 'no_reply' || t.status === 'absent' || t.status === 'pending'
    );
  }, [effectiveTeacherRows]);

  const responsePercent = useMemo(() => {
    const src = effectiveTeacherCounts || stats;
    if (!src || src.teachers_total <= 0) return 0;
    const responded = src.teachers_present + src.teachers_late + src.teachers_absent;
    return Math.round((responded / src.teachers_total) * 100);
  }, [effectiveTeacherCounts, stats]);

  const handleChangeStatus = async (status: AttendanceStatus) => {
    if (!selectedTeacher || updatingStatus) return;
    const teacher = selectedTeacher;
    setUpdatingStatus(true);
    const res = await setHeadTeacherAttendance(session, {
      teacher_id: teacher.id,
      date: todayIso,
      status,
    });
    if (res.ok) {
      setTeacherRows((prev) =>
        prev.map((t) => (t.id === teacher.id ? { ...t, status } : t))
      );
      setSelectedTeacher((prev) => (prev && prev.id === teacher.id ? { ...prev, status } : prev));
      await loadDashboard(true);
      setUpdatingStatus(false);
      setSelectedTeacher(null);
      onToast?.('success', `${teacher.name} marked ${status.replace('_', ' ')}.`);
    } else {
      setUpdatingStatus(false);
      onToast?.('error', res.error || 'Could not update attendance.');
    }
  };

  const availableAnalyticsTabs = [
    schoolFunctions.teacher_attendance
      ? { key: 'teachers' as AnalyticsTab, label: 'Teacher Attendance' }
      : null,
    schoolFunctions.student_attendance
      ? { key: 'students' as AnalyticsTab, label: 'Student Attendance' }
      : null,
    schoolFunctions.fees ? { key: 'fees' as AnalyticsTab, label: 'Fees' } : null,
  ].filter(Boolean) as { key: AnalyticsTab; label: string }[];

  const totalT = stats?.teachers_total || 1;

  return (
    <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-4">
      {/* School Banner */}
      <div className="p-4 rounded-2xl bg-[#1D0410] dark:bg-[#111111] text-white border border-[#FFFFFF] shadow-sm flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#C9A227]">
            Principal Dashboard
          </p>
          <h2 className="text-lg font-bold leading-tight truncate mt-0.5">
            {session.schoolName}
          </h2>
          <p className="text-xs text-neutral-300 mt-1">{todayDisplay}</p>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard(true)}
          disabled={loading || refreshing}
          aria-label="Refresh dashboard"
          className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Quick Actions */}
      <div className="space-y-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
          Quick Actions
        </h3>
        <div className="grid grid-cols-2 gap-2.5">
          {schoolFunctions.announcements && (
            <button
              type="button"
              onClick={() => onNavigateMore('announcements')}
              className="min-h-[52px] px-3 py-2.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 hover:border-[#C9A227] flex items-center gap-2.5 text-left shadow-sm active:scale-[0.98] transition-all"
            >
              <div className="w-9 h-9 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
                <Megaphone className="w-4 h-4" />
              </div>
              <span className="text-xs font-bold text-[#1D0410] dark:text-white leading-tight">
                Announcement
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => (onQuickAddTeacher ? onQuickAddTeacher() : onNavigateTab('teachers'))}
            className="min-h-[52px] px-3 py-2.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 hover:border-[#C9A227] flex items-center gap-2.5 text-left shadow-sm active:scale-[0.98] transition-all"
          >
            <div className="w-9 h-9 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
              <UserPlus className="w-4 h-4" />
            </div>
            <span className="text-xs font-bold text-[#1D0410] dark:text-white leading-tight">
              Add Teacher
            </span>
          </button>
          {schoolFunctions.fees && (
            <button
              type="button"
              onClick={() => onNavigateTab('fees')}
              className="min-h-[52px] px-3 py-2.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 hover:border-[#C9A227] flex items-center gap-2.5 text-left shadow-sm active:scale-[0.98] transition-all"
            >
              <div className="w-9 h-9 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
                <Receipt className="w-4 h-4" />
              </div>
              <span className="text-xs font-bold text-[#1D0410] dark:text-white leading-tight">
                Fees
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigateMore('leave')}
            className="min-h-[52px] px-3 py-2.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 hover:border-[#C9A227] flex items-center gap-2.5 text-left shadow-sm active:scale-[0.98] transition-all"
          >
            <div className="w-9 h-9 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
              <CalendarPlus className="w-4 h-4" />
            </div>
            <span className="text-xs font-bold text-[#1D0410] dark:text-white leading-tight">
              Leave Requests
            </span>
          </button>
        </div>
      </div>

      {/* Dashboard Body */}
      {loading ? (
        <HeadLoadingState label="Loading dashboard..." />
      ) : error ? (
        <HeadErrorState
          message={error}
          notDeployed={notDeployed}
          onRetry={() => void loadDashboard(true)}
        />
      ) : stats ? (
        <div className="space-y-4">
          {/* Analytics View Switcher */}
          {availableAnalyticsTabs.length > 0 && (
            <div className="space-y-3">
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                {availableAnalyticsTabs.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setAnalyticsTab(tab.key)}
                    className={`min-h-[36px] px-3 rounded-xl text-[11px] font-bold border whitespace-nowrap shrink-0 ${
                      analyticsTab === tab.key
                        ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                        : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Teacher Attendance Analytics */}
              {analyticsTab === 'teachers' && schoolFunctions.teacher_attendance && (
                <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CalendarCheck className="w-4 h-4 text-[#C9A227]" />
                      <h3 className="text-sm font-bold text-[#1D0410] dark:text-white">
                        Teachers Today
                      </h3>
                    </div>
                    <span className="text-[11px] font-mono font-bold text-[#C9A227]">
                      {responsePercent}% responded
                    </span>
                  </div>

                  {/* Breakdown bar */}
                  <div className="h-3 w-full rounded-full overflow-hidden flex bg-neutral-200 dark:bg-[#0A0A0A]">
                    <div
                      className="bg-emerald-500 h-full"
                      style={{ width: `${((effectiveTeacherCounts?.teachers_present ?? stats.teachers_present) / totalT) * 100}%` }}
                    />
                    <div
                      className="bg-amber-400 h-full"
                      style={{ width: `${((effectiveTeacherCounts?.teachers_late ?? stats.teachers_late) / totalT) * 100}%` }}
                    />
                    <div
                      className="bg-rose-500 h-full"
                      style={{ width: `${((effectiveTeacherCounts?.teachers_absent ?? stats.teachers_absent) / totalT) * 100}%` }}
                    />
                    <div
                      className="bg-neutral-400 h-full"
                      style={{ width: `${((effectiveTeacherCounts?.teachers_no_reply ?? stats.teachers_no_reply) / totalT) * 100}%` }}
                    />
                    <div
                      className="bg-sky-400 h-full"
                      style={{ width: `${((effectiveTeacherCounts?.teachers_pending ?? stats.teachers_pending) / totalT) * 100}%` }}
                    />
                  </div>

                  <div className="grid grid-cols-5 gap-1.5 text-center">
                    <div className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30">
                      <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                        {effectiveTeacherCounts?.teachers_present ?? stats.teachers_present}
                      </p>
                      <p className="text-[9px] text-emerald-800 dark:text-emerald-200">Present</p>
                    </div>
                    <div className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30">
                      <p className="text-sm font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                        {effectiveTeacherCounts?.teachers_late ?? stats.teachers_late}
                      </p>
                      <p className="text-[9px] text-amber-800 dark:text-amber-200">Late</p>
                    </div>
                    <div className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/30">
                      <p className="text-sm font-bold text-rose-700 dark:text-rose-300 tabular-nums">
                        {effectiveTeacherCounts?.teachers_absent ?? stats.teachers_absent}
                      </p>
                      <p className="text-[9px] text-rose-800 dark:text-rose-200">Absent</p>
                    </div>
                    <div className="p-1.5 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A]">
                      <p className="text-sm font-bold text-neutral-700 dark:text-neutral-200 tabular-nums">
                        {effectiveTeacherCounts?.teachers_no_reply ?? stats.teachers_no_reply}
                      </p>
                      <p className="text-[9px] text-neutral-600 dark:text-neutral-400">No Reply</p>
                    </div>
                    <div className="p-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/30">
                      <p className="text-sm font-bold text-sky-700 dark:text-sky-300 tabular-nums">
                        {effectiveTeacherCounts?.teachers_pending ?? stats.teachers_pending}
                      </p>
                      <p className="text-[9px] text-sky-800 dark:text-sky-200">Pending</p>
                    </div>
                  </div>

                  {/* Immediate Follow-ups */}
                  {followUps.length > 0 && (
                    <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                      <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Immediate Follow-ups ({followUps.length})</span>
                      </p>
                      <div className="space-y-1.5 max-h-48 overflow-y-auto">
                        {followUps.map((t) => (
                          <div
                            key={t.id}
                            className="p-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-[#1D0410] dark:text-white truncate">
                                {t.name}
                              </p>
                              <p className="text-[10px] text-neutral-500 capitalize">
                                {t.status.replace('_', ' ')}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setSelectedTeacher(t)}
                              className="min-h-[30px] px-2.5 rounded-lg bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-[10px] font-bold shrink-0"
                            >
                              Change Status
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Student Attendance Analytics */}
              {analyticsTab === 'students' && schoolFunctions.student_attendance && (
                <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-[#C9A227]" />
                      <h3 className="text-sm font-bold text-[#1D0410] dark:text-white">
                        Students Today
                      </h3>
                    </div>
                    <span className="text-xs font-mono text-neutral-500">
                      {stats.students_total} total
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30">
                      <p className="text-base font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                        {stats.students_present}
                      </p>
                      <p className="text-[10px] font-medium text-emerald-800 dark:text-emerald-200">
                        Present
                      </p>
                    </div>
                    <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/30">
                      <p className="text-base font-bold text-rose-700 dark:text-rose-300 tabular-nums">
                        {stats.students_absent}
                      </p>
                      <p className="text-[10px] font-medium text-rose-800 dark:text-rose-200">
                        Absent
                      </p>
                    </div>
                    <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/30">
                      <p className="text-base font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                        {stats.students_late}
                      </p>
                      <p className="text-[10px] font-medium text-amber-800 dark:text-amber-200">
                        Late
                      </p>
                    </div>
                  </div>
                  {classRows.length > 0 && (
                    <div className="overflow-x-auto pt-1">
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
                            <th className="text-left py-1.5 font-semibold">Class</th>
                            <th className="text-center py-1.5 font-semibold">P</th>
                            <th className="text-center py-1.5 font-semibold">A</th>
                            <th className="text-center py-1.5 font-semibold">L</th>
                            <th className="text-center py-1.5 font-semibold">Left</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                          {classRows.map((c) => (
                            <tr key={c.class_id}>
                              <td className="py-1.5 font-semibold text-[#1D0410] dark:text-white">
                                {c.class_name}
                              </td>
                              <td className="py-1.5 text-center font-mono text-emerald-700 dark:text-emerald-300">
                                {c.present_count}
                              </td>
                              <td className="py-1.5 text-center font-mono text-rose-700 dark:text-rose-300">
                                {c.absent_count}
                              </td>
                              <td className="py-1.5 text-center font-mono text-amber-700 dark:text-amber-300">
                                {c.late_count}
                              </td>
                              <td className="py-1.5 text-center font-mono text-neutral-500">
                                {Math.max(
                                  c.unmarked_count,
                                  c.total_students -
                                    c.present_count -
                                    c.absent_count -
                                    c.late_count,
                                  0
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Fees Analytics */}
              {analyticsTab === 'fees' && schoolFunctions.fees && (
                <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-[#C9A227]" />
                    <h3 className="text-sm font-bold text-[#1D0410] dark:text-white">
                      Fees Overview
                    </h3>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A]">
                      <p className="text-[10px] font-medium text-neutral-500">Total Challans</p>
                      <p className="text-base font-bold text-[#1D0410] dark:text-white font-mono tabular-nums mt-0.5">
                        {feeSummary?.total_challans ?? stats.fees_total_challans ?? '—'}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30">
                      <p className="text-[10px] font-medium text-emerald-800 dark:text-emerald-200">
                        Collected
                      </p>
                      <p className="text-base font-bold text-emerald-700 dark:text-emerald-300 font-mono tabular-nums mt-0.5">
                        Rs {formatMoney(feeSummary?.collected ?? stats.fees_collected)}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30">
                      <p className="text-[10px] font-medium text-amber-800 dark:text-amber-200">
                        Waiting Confirmation
                      </p>
                      <p className="text-base font-bold text-amber-700 dark:text-amber-300 font-mono tabular-nums mt-0.5">
                        Rs{' '}
                        {formatMoney(
                          feeSummary?.waiting_confirmation ?? stats.fees_waiting_confirmation ?? 0
                        )}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30">
                      <p className="text-[10px] font-medium text-sky-800 dark:text-sky-200">
                        Pending
                      </p>
                      <p className="text-base font-bold text-sky-700 dark:text-sky-300 font-mono tabular-nums mt-0.5">
                        Rs {formatMoney(feeSummary?.pending ?? stats.fees_pending)}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Counts Grid */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigateTab('classes')}
              className="p-3 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-left shadow-sm active:scale-[0.98]"
            >
              <BookOpen className="w-4 h-4 text-[#C9A227] mb-1.5" />
              <p className="text-lg font-bold text-[#1D0410] dark:text-white tabular-nums">
                {stats.classes_total}
              </p>
              <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                Classes
              </p>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('classes')}
              className="p-3 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-left shadow-sm active:scale-[0.98]"
            >
              <Users className="w-4 h-4 text-[#C9A227] mb-1.5" />
              <p className="text-lg font-bold text-[#1D0410] dark:text-white tabular-nums">
                {stats.students_total}
              </p>
              <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                Students
              </p>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('teachers')}
              className="p-3 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-left shadow-sm active:scale-[0.98]"
            >
              <GraduationCap className="w-4 h-4 text-[#C9A227] mb-1.5" />
              <p className="text-lg font-bold text-[#1D0410] dark:text-white tabular-nums">
                {stats.teachers_total}
              </p>
              <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                Teachers
              </p>
            </button>
          </div>

          {/* Leave + Chat Row */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigateMore('leave')}
              className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-left shadow-sm active:scale-[0.98]"
            >
              <CalendarPlus className="w-4 h-4 text-[#C9A227] mb-1.5" />
              <p className="text-lg font-bold text-[#1D0410] dark:text-white tabular-nums">
                {stats.pending_leave_count}
              </p>
              <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                Pending Leave
              </p>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('chat')}
              className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-left shadow-sm active:scale-[0.98]"
            >
              <MessageSquare className="w-4 h-4 text-[#C9A227] mb-1.5" />
              <p className="text-lg font-bold text-[#1D0410] dark:text-white tabular-nums">
                {effectiveUnread}
              </p>
              <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                Unread Chats
              </p>
            </button>
          </div>
        </div>
      ) : null}

      {/* Quick Change Status Sheet */}
      {selectedTeacher && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#1D0410] dark:text-white truncate">
                  {selectedTeacher.name}
                </h3>
                <p className="text-xs text-neutral-500">Change status for {todayIso}</p>
              </div>
              <button
                type="button"
                disabled={updatingStatus}
                onClick={() => setSelectedTeacher(null)}
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {STATUS_OPTIONS.map((opt) => {
                const isCurrent = selectedTeacher.status === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={updatingStatus || isCurrent}
                    onClick={() => void handleChangeStatus(opt.value)}
                    className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border disabled:opacity-50 ${
                      isCurrent
                        ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                        : 'bg-neutral-50 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white border-neutral-300 dark:border-neutral-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
