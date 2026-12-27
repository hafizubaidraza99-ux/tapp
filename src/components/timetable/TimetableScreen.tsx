import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  CalendarDays,
  RefreshCw,
  AlertCircle,
  GraduationCap,
  FileText,
} from 'lucide-react';
import {
  TeacherSession,
  ClassStudentGroup,
  DEFAULT_SCHOOL_FUNCTIONS,
  SchoolFunctions,
} from '../../types';
import {
  getTeacherDefaultTimetable,
  getTeacherArrangementsByDate,
  getTeacherClassTimetable,
  getClassArrangementsByDate,
  getTeacherPaperDuty,
  DefaultPeriodItem,
  ArrangementPeriodItem,
  ClassTimetableDetailItem,
  ClassArrangementItem,
  PaperDutyItem,
} from '../../services/timetableService';
import { getClassStudents } from '../../services/attendanceService';
import { CONNECTION_ERROR_MESSAGE } from '../../lib/supabase';
import { getTodayDateString } from '../../utils/dateUtils';
import { StudentAttendanceSection } from './StudentAttendanceSection';

interface TimetableScreenProps {
  session: TeacherSession;
  schoolFunctions?: SchoolFunctions;
}

export const TimetableScreen: React.FC<TimetableScreenProps> = ({
  session,
  schoolFunctions = DEFAULT_SCHOOL_FUNCTIONS,
}) => {
  const [activeView, setActiveView] = useState<'my' | 'class'>('my');
  const [defaultPeriods, setDefaultPeriods] = useState<DefaultPeriodItem[]>([]);
  const [arrangements, setArrangements] = useState<ArrangementPeriodItem[]>([]);
  const [classPeriods, setClassPeriods] = useState<ClassTimetableDetailItem[]>([]);
  const [hasClassAnyRows, setHasClassAnyRows] = useState<boolean>(false);
  const [classArrangements, setClassArrangements] = useState<ClassArrangementItem[]>([]);
  const [classScheduledFallback, setClassScheduledFallback] = useState<ClassTimetableDetailItem[]>([]);
  const [myScheduledFallback, setMyScheduledFallback] = useState<DefaultPeriodItem[]>([]);
  const [myFallbackNonWorking, setMyFallbackNonWorking] = useState<boolean>(false);
  const [paperDuties, setPaperDuties] = useState<PaperDutyItem[]>([]);
  const [className, setClassName] = useState<string>('');
  const [dayName, setDayName] = useState<string>('');
  const [todayDate, setTodayDate] = useState<string>('');
  const [isNonWorkingDay, setIsNonWorkingDay] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [arrangementDate, setArrangementDate] = useState<string>(() =>
    getTodayDateString(session.schoolTimezone)
  );
  const [arrangementsLoading, setArrangementsLoading] = useState(false);
  const [arrangementsError, setArrangementsError] = useState<string | null>(null);
  const arrangementDateRef = useRef<string>(arrangementDate);
  const arrangementsReqIdRef = useRef<number>(0);

  const [classArrangementDate, setClassArrangementDate] = useState<string>(() =>
    getTodayDateString(session.schoolTimezone)
  );
  const [classArrangementsLoading, setClassArrangementsLoading] = useState(false);
  const [classArrangementsError, setClassArrangementsError] = useState<string | null>(null);
  const classArrangementDateRef = useRef<string>(classArrangementDate);
  const classArrangementsReqIdRef = useRef<number>(0);

  const [studentGroups, setStudentGroups] = useState<ClassStudentGroup[]>([]);
  const [studentMarkingOpen, setStudentMarkingOpen] = useState(true);
  const [studentWindowStart, setStudentWindowStart] = useState<string | null>(null);
  const [studentWindowEnd, setStudentWindowEnd] = useState<string | null>(null);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentsError, setStudentsError] = useState<string | null>(null);
  const studentsReqIdRef = useRef<number>(0);

  const loadArrangementsForDate = useCallback(
    async (targetDate: string) => {
      const reqId = ++arrangementsReqIdRef.current;
      setArrangementsLoading(true);
      setArrangementsError(null);
      setMyScheduledFallback([]);
      setMyFallbackNonWorking(false);
      try {
        const arrangeData = await getTeacherArrangementsByDate({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
          date: targetDate,
        });
        if (reqId !== arrangementsReqIdRef.current) return;
        if (arrangeData.error) {
          setArrangementsError(arrangeData.error);
          setArrangements([]);
        } else {
          setArrangements(arrangeData.arrangements);
          if (arrangeData.arrangements.length === 0) {
            const defFallback = await getTeacherDefaultTimetable({
              schoolId: session.schoolId,
              teacherId: session.teacherId,
              timezone: session.schoolTimezone,
              workingDays: session.workingDays,
              date: targetDate,
            }).catch(() => null);
            if (reqId !== arrangementsReqIdRef.current) return;
            if (defFallback && !defFallback.error) {
              setMyScheduledFallback(defFallback.periods);
              setMyFallbackNonWorking(Boolean(defFallback.isNonWorkingDay));
            }
          }
        }
      } catch {
        if (reqId !== arrangementsReqIdRef.current) return;
        setArrangementsError('Could not load arrangement periods. Please try again.');
        setArrangements([]);
      } finally {
        if (reqId === arrangementsReqIdRef.current) {
          setArrangementsLoading(false);
        }
      }
    },
    [session.schoolId, session.teacherId, session.schoolTimezone, session.workingDays]
  );

  const handleArrangementDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextDate = e.target.value || getTodayDateString(session.schoolTimezone);
    setArrangementDate(nextDate);
    arrangementDateRef.current = nextDate;
    loadArrangementsForDate(nextDate);
  };

  const loadClassArrangementsForDate = useCallback(
    async (targetDate: string) => {
      const reqId = ++classArrangementsReqIdRef.current;
      setClassArrangementsLoading(true);
      setClassArrangementsError(null);
      setClassScheduledFallback([]);
      try {
        const classArrangeData = await getClassArrangementsByDate(targetDate);
        if (reqId !== classArrangementsReqIdRef.current) return;
        if (classArrangeData.error) {
          setClassArrangementsError(classArrangeData.error);
          setClassArrangements([]);
        } else {
          setClassArrangements(classArrangeData.arrangements);
          if (classArrangeData.arrangements.length === 0) {
            const [clsFallback, defFallback] = await Promise.all([
              getTeacherClassTimetable({
                schoolId: session.schoolId,
                teacherId: session.teacherId,
                timezone: session.schoolTimezone,
                date: targetDate,
              }).catch(() => null),
              getTeacherDefaultTimetable({
                schoolId: session.schoolId,
                teacherId: session.teacherId,
                timezone: session.schoolTimezone,
                workingDays: session.workingDays,
                date: targetDate,
              }).catch(() => null),
            ]);
            if (reqId !== classArrangementsReqIdRef.current) return;
            if (clsFallback?.periods && clsFallback.periods.length > 0) {
              setClassScheduledFallback(clsFallback.periods);
              if (clsFallback.className) setClassName(clsFallback.className);
            } else if (defFallback && !defFallback.error && defFallback.periods.length > 0) {
              setClassScheduledFallback(
                defFallback.periods.map((dp) => ({
                  id: `def-${dp.id}`,
                  periodNumber: dp.periodNumber,
                  startTime: dp.startTime,
                  endTime: dp.endTime,
                  subjectName: dp.subjectName,
                  teacherName: session.teacherName || 'Assigned Teacher',
                  className: dp.className,
                }))
              );
            }
          }
        }
      } catch {
        if (reqId !== classArrangementsReqIdRef.current) return;
        setClassArrangementsError('Could not load class arrangements. Please try again.');
        setClassArrangements([]);
      } finally {
        if (reqId === classArrangementsReqIdRef.current) {
          setClassArrangementsLoading(false);
        }
      }
    },
    [session.schoolId, session.teacherId, session.schoolTimezone, session.workingDays, session.teacherName]
  );

  const handleClassArrangementDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextDate = e.target.value || getTodayDateString(session.schoolTimezone);
    setClassArrangementDate(nextDate);
    classArrangementDateRef.current = nextDate;
    loadClassArrangementsForDate(nextDate);
  };

  const loadClassStudents = useCallback(async () => {
    const reqId = ++studentsReqIdRef.current;
    setStudentsLoading(true);
    setStudentsError(null);
    try {
      const res = await getClassStudents({
        teacherId: session.teacherId,
        timezone: session.schoolTimezone,
        pin: session.pin,
      });
      if (reqId !== studentsReqIdRef.current) return;
      if (res.error) {
        setStudentsError(res.error);
        setStudentGroups([]);
      } else {
        setStudentGroups(res.groups);
        setStudentMarkingOpen(res.markingOpen);
        setStudentWindowStart(res.windowStart);
        setStudentWindowEnd(res.windowEnd);
      }
    } catch {
      if (reqId !== studentsReqIdRef.current) return;
      setStudentsError(CONNECTION_ERROR_MESSAGE);
      setStudentGroups([]);
    } finally {
      if (reqId === studentsReqIdRef.current) {
        setStudentsLoading(false);
      }
    }
  }, [session.teacherId, session.schoolTimezone, session.pin]);

  const loadTimetable = useCallback(async () => {
    setLoading(true);
    setError(null);
    setArrangementsError(null);
    setClassArrangementsError(null);
    setMyScheduledFallback([]);
    setClassScheduledFallback([]);
    const reqId = ++arrangementsReqIdRef.current;
    const classReqId = ++classArrangementsReqIdRef.current;
    const targetDate = arrangementDateRef.current || getTodayDateString(session.schoolTimezone);
    const targetClassDate = classArrangementDateRef.current || getTodayDateString(session.schoolTimezone);
    try {
      const [
        defaultData,
        arrangeData,
        arrangeDefFallback,
        classData,
        classArrangeData,
        classFallbackData,
        classArrangeDefFallback,
        paperDutyData,
      ] = await Promise.all([
        getTeacherDefaultTimetable({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
          workingDays: session.workingDays,
        }),
        getTeacherArrangementsByDate({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
          date: targetDate,
        }),
        getTeacherDefaultTimetable({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
          workingDays: session.workingDays,
          date: targetDate,
        }),
        getTeacherClassTimetable({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
        }),
        getClassArrangementsByDate(targetClassDate),
        getTeacherClassTimetable({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
          date: targetClassDate,
        }),
        getTeacherDefaultTimetable({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
          workingDays: session.workingDays,
          date: targetClassDate,
        }),
        getTeacherPaperDuty(),
      ]);

      if (defaultData.error) {
        setError(defaultData.error);
      } else {
        setDefaultPeriods(defaultData.periods);
        setDayName(defaultData.dayName);
        setTodayDate(defaultData.todayDate);
        setIsNonWorkingDay(Boolean(defaultData.isNonWorkingDay));
      }

      if (reqId === arrangementsReqIdRef.current) {
        if (arrangeData.error) {
          setArrangementsError(arrangeData.error);
          setArrangements([]);
        } else {
          setArrangements(arrangeData.arrangements);
          if (arrangeData.arrangements.length === 0 && !arrangeDefFallback.error) {
            setMyScheduledFallback(arrangeDefFallback.periods);
            setMyFallbackNonWorking(Boolean(arrangeDefFallback.isNonWorkingDay));
          }
        }
      }

      setHasClassAnyRows(Boolean(classData.hasAnyRows || classFallbackData.hasAnyRows));
      if (classData.periods && classData.periods.length > 0) {
        setClassPeriods(classData.periods);
        setClassName(classData.className);
      } else {
        setClassPeriods([]);
        if (classData.className && classData.className !== 'Class Timetable') {
          setClassName(classData.className);
        }
      }

      if (classReqId === classArrangementsReqIdRef.current) {
        if (classArrangeData.error) {
          setClassArrangementsError(classArrangeData.error);
          setClassArrangements([]);
        } else {
          setClassArrangements(classArrangeData.arrangements);
          if (classArrangeData.arrangements.length === 0) {
            if (classFallbackData.periods && classFallbackData.periods.length > 0) {
              setClassScheduledFallback(classFallbackData.periods);
              if (classFallbackData.className) setClassName(classFallbackData.className);
            } else if (!classArrangeDefFallback.error && classArrangeDefFallback.periods.length > 0) {
              setClassScheduledFallback(
                classArrangeDefFallback.periods.map((dp) => ({
                  id: `def-${dp.id}`,
                  periodNumber: dp.periodNumber,
                  startTime: dp.startTime,
                  endTime: dp.endTime,
                  subjectName: dp.subjectName,
                  teacherName: session.teacherName || 'Assigned Teacher',
                  className: dp.className,
                }))
              );
            }
          }
        }
      }

      setPaperDuties(paperDutyData.duties || []);
    } catch (err: any) {
      setError('Could not load your timetable. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [session.schoolId, session.teacherId, session.schoolTimezone, session.workingDays, session.teacherName]);

  useEffect(() => {
    loadTimetable();
  }, [loadTimetable]);

  const hasClassTimetable = classPeriods.length > 0;
  const hasClassView = Boolean(
    session.isHeadTeacher || hasClassTimetable || hasClassAnyRows || studentGroups.length > 0
  );
  const schoolTodayDate = todayDate || getTodayDateString(session.schoolTimezone);
  const isClassDateToday = classArrangementDate === schoolTodayDate;

  useEffect(() => {
    if (!schoolFunctions.student_attendance) return;
    if (activeView === 'class' || (!loading && !error && !hasClassTimetable)) {
      loadClassStudents();
    }
  }, [schoolFunctions.student_attendance, activeView, loading, error, hasClassTimetable, loadClassStudents]);

  return (
    <div className="flex-1 p-5 pb-8 overflow-y-auto space-y-4">
      {/* Title & Refresh */}
      <div className="flex items-center justify-between">
        <div>
          <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider">
            {dayName || 'Today'} · {todayDate}
          </span>
          <h2 className="text-lg font-bold text-[#1D0410] dark:text-white">
            Daily Timetable
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            loadTimetable();
            if (schoolFunctions.student_attendance && (activeView === 'class' || !hasClassTimetable)) {
              loadClassStudents();
            }
          }}
          disabled={loading}
          aria-label="Refresh timetable"
          className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-[#262626] transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Segmented Switcher for My Timetable and My Class */}
      {hasClassView && (
        <div className="flex items-center p-1 bg-neutral-100 dark:bg-[#1A1A1A] rounded-xl border border-neutral-200 dark:border-neutral-800">
          <button
            type="button"
            onClick={() => setActiveView('my')}
            className={`flex-1 min-h-[38px] text-xs font-semibold rounded-lg transition-all ${
              activeView === 'my'
                ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm'
                : 'text-neutral-500 hover:text-[#1D0410] dark:text-neutral-400 dark:hover:text-white'
            }`}
          >
            My Timetable
          </button>
          <button
            type="button"
            onClick={() => setActiveView('class')}
            className={`flex-1 min-h-[38px] text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
              activeView === 'class'
                ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm'
                : 'text-neutral-500 hover:text-[#1D0410] dark:text-neutral-400 dark:hover:text-white'
            }`}
          >
            <GraduationCap className="w-3.5 h-3.5" />
            <span>My Class</span>
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* VIEW: MY TIMETABLE & ARRANGEMENTS */}
      {activeView === 'my' && (
        <div className="space-y-6">
          {/* Paper Duty Today (rendered ONLY when rows exist) */}
          {paperDuties.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-600 dark:text-neutral-400 px-1">
                Paper Duty Today
              </h3>
              <div className="rounded-2xl border border-[#FFFFFF] bg-white dark:bg-[#1A1A1A] shadow-sm divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden">
                {paperDuties.map((duty) => (
                  <div
                    key={duty.id}
                    className="px-4 py-3 flex items-center gap-3 text-sm font-semibold text-[#1D0410] dark:text-white"
                  >
                    <FileText className="w-4 h-4 text-[#1D0410] dark:text-white shrink-0" />
                    <span>
                      {duty.className} — Period {duty.periodNumber}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Top Section: My Timetable (Default Timetable) */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
              My Timetable
            </h3>

            {defaultPeriods.length === 0 && !loading && (
              <div className="text-center py-8 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-[#FFFFFF] space-y-1">
                <CalendarDays className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  {isNonWorkingDay
                    ? `Off Day — ${dayName || 'Today'} is not one of your working days`
                    : 'No Default Timetable Scheduled'}
                </p>
                {isNonWorkingDay && session.workingDays && (
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Working days: {session.workingDays}
                  </p>
                )}
              </div>
            )}

            {defaultPeriods.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-[#FFFFFF] bg-white dark:bg-[#1A1A1A] shadow-sm">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
                      <th className="p-3">Period</th>
                      <th className="p-3">Time</th>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Class</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {defaultPeriods.map((period) => (
                      <tr key={period.id} className="bg-white dark:bg-[#1A1A1A] transition-colors hover:bg-neutral-50 dark:hover:bg-[#262626]">
                        <td className="p-3 font-bold whitespace-nowrap">
                          <span className="inline-block px-2.5 py-1 rounded-lg font-bold bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm">
                            P{period.periodNumber}
                          </span>
                        </td>
                        <td className="p-3 font-mono tabular-nums whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {period.startTime} - {period.endTime}
                        </td>
                        <td className="p-3 font-semibold text-[#1D0410] dark:text-white">
                          {period.subjectName}
                        </td>
                        <td className="p-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {period.className}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Separate Section Below: Arrangement Periods */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                Arrangement Periods
              </h3>
              <input
                type="date"
                aria-label="Arrangement date"
                value={arrangementDate}
                onChange={handleArrangementDateChange}
                className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D0410]/30 dark:focus:ring-white/30"
              />
            </div>

            {arrangementsError && !arrangementsLoading && (
              <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{arrangementsError}</span>
              </div>
            )}

            {arrangementsLoading && (
              <div className="p-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                Loading arrangement periods...
              </div>
            )}

            {!arrangementsLoading && !arrangementsError && arrangements.length === 0 && !loading && (
              myScheduledFallback.length > 0 ? (
                <div className="space-y-2">
                  <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                    No cover arrangements yet for {arrangementDate} — showing your weekly <span className="font-mono">period_timetable</span> schedule.
                  </div>
                  <div className="overflow-x-auto rounded-2xl border border-[#FFFFFF] bg-white dark:bg-[#1A1A1A] shadow-sm">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
                          <th className="p-3">Period</th>
                          <th className="p-3">Time</th>
                          <th className="p-3">Subject</th>
                          <th className="p-3">Class</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                        {myScheduledFallback.map((item) => (
                          <tr key={`fallback-my-${item.id}`} className="bg-white dark:bg-[#1A1A1A]">
                            <td className="p-3 font-bold whitespace-nowrap">
                              <span className="inline-block px-2.5 py-1 rounded-lg font-bold bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm">
                                P{item.periodNumber}
                              </span>
                            </td>
                            <td className="p-3 font-mono tabular-nums whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {item.startTime} - {item.endTime}
                            </td>
                            <td className="p-3 font-semibold text-[#1D0410] dark:text-white">
                              {item.subjectName}
                            </td>
                            <td className="p-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {item.className}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                  {myFallbackNonWorking
                    ? `Off day — ${arrangementDate} is not one of your working days (${session.workingDays || 'non-working'}).`
                    : 'No arrangement periods on this day.'}
                </div>
              )
            )}

            {!arrangementsLoading && arrangements.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-[#FFFFFF] bg-white dark:bg-[#1A1A1A] shadow-sm">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
                      <th className="p-3">Period</th>
                      <th className="p-3">Time</th>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Class</th>
                      <th className="p-3">Covering for</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {arrangements.map((item) => (
                      <tr key={item.id} className="bg-white dark:bg-[#1A1A1A] transition-colors hover:bg-neutral-50 dark:hover:bg-[#262626]">
                        <td className="p-3 font-bold whitespace-nowrap border-l-2 border-l-[#FFFFFF]">
                          <span className="inline-block px-2.5 py-1 rounded-lg font-bold bg-[#DC2626] text-white shadow-sm">
                            P{item.periodNumber}
                          </span>
                          <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-400">
                            Cover
                          </span>
                        </td>
                        <td className="p-3 font-mono tabular-nums whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {item.startTime} - {item.endTime}
                        </td>
                        <td className="p-3 font-semibold text-[#1D0410] dark:text-white">
                          {item.subjectName}
                        </td>
                        <td className="p-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {item.className}
                        </td>
                        <td className="p-3 font-bold text-[#1D0410] dark:text-white">
                          {item.coveringForName}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {schoolFunctions.student_attendance && !loading && !hasClassTimetable && studentGroups.length > 0 && (
            <StudentAttendanceSection
              teacherId={session.teacherId}
              schoolTimezone={session.schoolTimezone}
              pin={session.pin}
              studentGroups={studentGroups}
              markingOpen={studentMarkingOpen}
              windowStart={studentWindowStart}
              windowEnd={studentWindowEnd}
              loading={studentsLoading}
              error={studentsError}
              onReloadStudents={loadClassStudents}
            />
          )}
        </div>
      )}

      {/* VIEW: MY CLASS (HEAD TEACHER CLASS TIMETABLE & ARRANGEMENTS) */}
      {activeView === 'class' && hasClassView && (
        <div className="space-y-6">
          {/* Top Section: Class Timetable */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
              Class Timetable — {className || 'Class'}
            </h3>

            {classPeriods.length === 0 && !loading && (
              <div className="text-center py-8 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-[#FFFFFF]">
                <CalendarDays className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  No Class Timetable Available
                </p>
              </div>
            )}

            {classPeriods.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-[#FFFFFF] bg-white dark:bg-[#1A1A1A] shadow-sm">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
                      <th className="p-3">Period</th>
                      <th className="p-3">Time</th>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Teacher</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {classPeriods.map((item) => (
                      <tr key={item.id} className="bg-white dark:bg-[#1A1A1A] transition-colors hover:bg-neutral-50 dark:hover:bg-[#262626]">
                        <td className="p-3 font-bold whitespace-nowrap">
                          <span className="inline-block px-2.5 py-1 rounded-lg font-bold bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm">
                            P{item.periodNumber}
                          </span>
                        </td>
                        <td className="p-3 font-mono tabular-nums whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {item.startTime} - {item.endTime}
                        </td>
                        <td className="p-3 font-semibold text-[#1D0410] dark:text-white">
                          {item.subjectName}
                        </td>
                        <td className="p-3 font-medium text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                          {item.teacherName}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Bottom Section: Arrangements Today / by Date */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                {isClassDateToday ? 'Arrangements Today' : `Arrangements on ${classArrangementDate}`}
              </h3>
              <input
                type="date"
                aria-label="Class arrangement date"
                value={classArrangementDate}
                onChange={handleClassArrangementDateChange}
                className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D0410]/30 dark:focus:ring-white/30"
              />
            </div>

            {classArrangementsError && !classArrangementsLoading && (
              <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{classArrangementsError}</span>
              </div>
            )}

            {classArrangementsLoading && (
              <div className="p-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                Loading class arrangements...
              </div>
            )}

            {!classArrangementsLoading && !classArrangementsError && classArrangements.length === 0 && !loading && (
              classScheduledFallback.length > 0 ? (
                <div className="space-y-2">
                  <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                    Daily arrangement rows not yet generated for {classArrangementDate} — showing weekly <span className="font-mono">period_timetable</span> schedule.
                  </div>
                  <div className="overflow-x-auto rounded-2xl border border-[#FFFFFF] bg-white dark:bg-[#1A1A1A] shadow-sm">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
                          <th className="p-3">Period</th>
                          <th className="p-3">Time</th>
                          <th className="p-3">Subject</th>
                          <th className="p-3">Teacher</th>
                          <th className="p-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                        {classScheduledFallback.map((item) => (
                          <tr key={`fallback-cls-${item.id}`} className="bg-white dark:bg-[#1A1A1A]">
                            <td className="p-3 font-bold whitespace-nowrap">
                              <span className="inline-block px-2.5 py-1 rounded-lg font-bold bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm">
                                P{item.periodNumber}
                              </span>
                            </td>
                            <td className="p-3 font-mono tabular-nums whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {item.startTime} - {item.endTime}
                            </td>
                            <td className="p-3 font-semibold text-[#1D0410] dark:text-white">
                              {item.subjectName}
                            </td>
                            <td className="p-3 font-medium text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                              {item.teacherName}
                            </td>
                            <td className="p-3 whitespace-nowrap">
                              <span className="inline-block px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-600 dark:text-neutral-300 text-[11px] font-semibold">
                                Scheduled
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                  {isClassDateToday ? 'No arrangements today.' : 'No arrangements on this day.'}
                </div>
              )
            )}

            {!classArrangementsLoading && classArrangements.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-[#FFFFFF] bg-white dark:bg-[#1A1A1A] shadow-sm">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
                      <th className="p-3">Period</th>
                      <th className="p-3">Time</th>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Absent Teacher</th>
                      <th className="p-3">Covering Teacher</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {classArrangements.map((item) => {
                      const isUncovered = item.coverStatus === 'uncovered' || item.coveringTeacherName === 'Uncovered';
                      return (
                        <tr
                          key={item.id}
                          className={`bg-white dark:bg-[#1A1A1A] transition-colors hover:bg-neutral-50 dark:hover:bg-[#262626] ${
                            isUncovered ? 'text-neutral-400 dark:text-neutral-500' : ''
                          }`}
                        >
                          <td
                            className={`p-3 font-bold whitespace-nowrap ${
                              !isUncovered ? 'border-l-2 border-l-[#FFFFFF]' : ''
                            }`}
                          >
                            <span className="inline-block px-2.5 py-1 rounded-lg font-bold bg-[#DC2626] text-white shadow-sm">
                              P{item.periodNumber}
                            </span>
                            {!isUncovered && (
                              <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-400">
                                Cover
                              </span>
                            )}
                          </td>
                          <td
                            className={`p-3 font-mono tabular-nums whitespace-nowrap ${
                              isUncovered
                                ? 'text-neutral-400 dark:text-neutral-500'
                                : 'text-neutral-700 dark:text-neutral-300'
                            }`}
                          >
                            {item.startTime} - {item.endTime}
                          </td>
                          <td
                            className={`p-3 font-semibold ${
                              isUncovered
                                ? 'text-neutral-400 dark:text-neutral-500'
                                : 'text-[#1D0410] dark:text-white'
                            }`}
                          >
                            {item.subjectName}
                          </td>
                          <td
                            className={`p-3 font-medium whitespace-nowrap ${
                              isUncovered
                                ? 'text-neutral-400 dark:text-neutral-500'
                                : 'text-neutral-700 dark:text-neutral-300'
                            }`}
                          >
                            {item.absentTeacherName}
                          </td>
                          <td className="p-3 font-bold">
                            {isUncovered ? (
                              <span className="inline-block px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-500 dark:text-neutral-400 text-[11px] font-bold">
                                Uncovered
                              </span>
                            ) : (
                              <span className="text-[#1D0410] dark:text-white whitespace-nowrap">
                                {item.coveringTeacherName}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Student Attendance Section */}
          {schoolFunctions.student_attendance && (
            <StudentAttendanceSection
              teacherId={session.teacherId}
              schoolTimezone={session.schoolTimezone}
              pin={session.pin}
              studentGroups={studentGroups}
              markingOpen={studentMarkingOpen}
              windowStart={studentWindowStart}
              windowEnd={studentWindowEnd}
              loading={studentsLoading}
              error={studentsError}
              onReloadStudents={loadClassStudents}
            />
          )}
        </div>
      )}
    </div>
  );
};
