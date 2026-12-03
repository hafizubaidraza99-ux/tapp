import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  CalendarDays,
  Clock,
  RefreshCw,
  AlertCircle,
  GraduationCap,
  FileText,
  Check,
  Users,
} from 'lucide-react';
import {
  TeacherSession,
  ClassStudentGroup,
  StudentAttendanceStatus,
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
import { getClassStudents, markClassAttendance } from '../../services/attendanceService';
import { CONNECTION_ERROR_MESSAGE } from '../../lib/supabase';
import { getTodayDateString } from '../../utils/dateUtils';

interface TimetableScreenProps {
  session: TeacherSession;
}

export const TimetableScreen: React.FC<TimetableScreenProps> = ({ session }) => {
  const [activeView, setActiveView] = useState<'my' | 'class'>('my');
  const [defaultPeriods, setDefaultPeriods] = useState<DefaultPeriodItem[]>([]);
  const [arrangements, setArrangements] = useState<ArrangementPeriodItem[]>([]);
  const [classPeriods, setClassPeriods] = useState<ClassTimetableDetailItem[]>([]);
  const [classArrangements, setClassArrangements] = useState<ClassArrangementItem[]>([]);
  const [paperDuties, setPaperDuties] = useState<PaperDutyItem[]>([]);
  const [className, setClassName] = useState<string>('');
  const [dayName, setDayName] = useState<string>('');
  const [todayDate, setTodayDate] = useState<string>('');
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
  const [selectedStudentClassId, setSelectedStudentClassId] = useState<string>('');
  const [studentSelectionsByClass, setStudentSelectionsByClass] = useState<
    Record<string, Record<string, StudentAttendanceStatus | null>>
  >({});
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentsError, setStudentsError] = useState<string | null>(null);
  const [savingStudents, setSavingStudents] = useState(false);
  const [studentSaveNotice, setStudentSaveNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const studentsReqIdRef = useRef<number>(0);

  const loadArrangementsForDate = useCallback(
    async (targetDate: string) => {
      const reqId = ++arrangementsReqIdRef.current;
      setArrangementsLoading(true);
      setArrangementsError(null);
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
    [session.schoolId, session.teacherId, session.schoolTimezone]
  );

  const handleArrangementDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextDate = e.target.value || getTodayDateString(session.schoolTimezone);
    setArrangementDate(nextDate);
    arrangementDateRef.current = nextDate;
    loadArrangementsForDate(nextDate);
  };

  const loadClassArrangementsForDate = useCallback(async (targetDate: string) => {
    const reqId = ++classArrangementsReqIdRef.current;
    setClassArrangementsLoading(true);
    setClassArrangementsError(null);
    try {
      const classArrangeData = await getClassArrangementsByDate(targetDate);
      if (reqId !== classArrangementsReqIdRef.current) return;
      if (classArrangeData.error) {
        setClassArrangementsError(classArrangeData.error);
        setClassArrangements([]);
      } else {
        setClassArrangements(classArrangeData.arrangements);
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
  }, []);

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
        const initialSelections: Record<string, Record<string, StudentAttendanceStatus | null>> = {};
        res.groups.forEach((grp) => {
          const map: Record<string, StudentAttendanceStatus | null> = {};
          grp.students.forEach((st) => {
            map[st.studentId] = st.status;
          });
          initialSelections[grp.classId] = map;
        });
        setStudentSelectionsByClass(initialSelections);
        setSelectedStudentClassId((prev) =>
          prev && res.groups.some((g) => g.classId === prev)
            ? prev
            : res.groups[0]?.classId || ''
        );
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
    const reqId = ++arrangementsReqIdRef.current;
    const classReqId = ++classArrangementsReqIdRef.current;
    const targetDate = arrangementDateRef.current || getTodayDateString(session.schoolTimezone);
    const targetClassDate = classArrangementDateRef.current || getTodayDateString(session.schoolTimezone);
    try {
      const [defaultData, arrangeData, classData, classArrangeData, paperDutyData] = await Promise.all([
        getTeacherDefaultTimetable({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
        }),
        getTeacherArrangementsByDate({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
          date: targetDate,
        }),
        getTeacherClassTimetable({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: session.schoolTimezone,
        }),
        getClassArrangementsByDate(targetClassDate),
        getTeacherPaperDuty(),
      ]);

      if (defaultData.error) {
        setError(defaultData.error);
      } else {
        setDefaultPeriods(defaultData.periods);
        setDayName(defaultData.dayName);
        setTodayDate(defaultData.todayDate);
      }

      if (reqId === arrangementsReqIdRef.current) {
        if (arrangeData.error) {
          setArrangementsError(arrangeData.error);
          setArrangements([]);
        } else {
          setArrangements(arrangeData.arrangements);
        }
      }

      if (classData.periods && classData.periods.length > 0) {
        setClassPeriods(classData.periods);
        setClassName(classData.className);
      } else {
        setClassPeriods([]);
      }

      if (classReqId === classArrangementsReqIdRef.current) {
        if (classArrangeData.error) {
          setClassArrangementsError(classArrangeData.error);
          setClassArrangements([]);
        } else {
          setClassArrangements(classArrangeData.arrangements);
        }
      }

      setPaperDuties(paperDutyData.duties || []);
    } catch (err: any) {
      setError('Could not load your timetable. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [session.schoolId, session.teacherId, session.schoolTimezone]);

  useEffect(() => {
    loadTimetable();
  }, [loadTimetable]);

  useEffect(() => {
    if (activeView === 'class') {
      setStudentSaveNotice(null);
      loadClassStudents();
    }
  }, [activeView, loadClassStudents]);

  const handleSelectStudentStatus = (
    targetClassId: string,
    studentId: string,
    status: StudentAttendanceStatus
  ) => {
    setStudentSaveNotice(null);
    setStudentSelectionsByClass((prev) => ({
      ...prev,
      [targetClassId]: {
        ...(prev[targetClassId] || {}),
        [studentId]: status,
      },
    }));
  };

  const handleMarkAllPresent = (group: ClassStudentGroup) => {
    setStudentSaveNotice(null);
    setStudentSelectionsByClass((prev) => {
      const nextClassMap: Record<string, StudentAttendanceStatus | null> = {
        ...(prev[group.classId] || {}),
      };
      group.students.forEach((st) => {
        nextClassMap[st.studentId] = 'present';
      });
      return {
        ...prev,
        [group.classId]: nextClassMap,
      };
    });
  };

  const handleSaveStudentAttendance = async (group: ClassStudentGroup) => {
    const classSelections = studentSelectionsByClass[group.classId] || {};
    const marks: Array<{ studentId: string; status: StudentAttendanceStatus }> = [];
    group.students.forEach((st) => {
      const sel = classSelections[st.studentId];
      if (sel === 'present' || sel === 'absent' || sel === 'late') {
        marks.push({ studentId: st.studentId, status: sel });
      }
    });

    if (marks.length === 0) return;

    setSavingStudents(true);
    setStudentSaveNotice(null);
    try {
      const res = await markClassAttendance({
        teacherId: session.teacherId,
        timezone: session.schoolTimezone,
        classId: group.classId,
        marks,
        pin: session.pin,
      });

      if (res.success) {
        setStudentSaveNotice({ type: 'success', text: 'Attendance saved.' });
        await loadClassStudents();
      } else {
        setStudentSaveNotice({
          type: 'error',
          text: res.error || 'Something went wrong. Please try again.',
        });
      }
    } catch {
      setStudentSaveNotice({
        type: 'error',
        text: CONNECTION_ERROR_MESSAGE,
      });
    } finally {
      setSavingStudents(false);
    }
  };

  const hasClassTimetable = classPeriods.length > 0;
  const schoolTodayDate = todayDate || getTodayDateString(session.schoolTimezone);
  const isClassDateToday = classArrangementDate === schoolTodayDate;
  const activeStudentGroup =
    studentGroups.find((g) => g.classId === selectedStudentClassId) ||
    studentGroups[0] ||
    null;

  return (
    <div className="flex-1 p-5 pb-8 overflow-y-auto space-y-4">
      {/* Title & Refresh */}
      <div className="flex items-center justify-between">
        <div>
          <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider">
            {dayName || 'Today'} · {todayDate}
          </span>
          <h2 className="text-lg font-bold text-black dark:text-white">
            Daily Timetable
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            loadTimetable();
            if (activeView === 'class') {
              setStudentSaveNotice(null);
              loadClassStudents();
            }
          }}
          disabled={loading}
          aria-label="Refresh timetable"
          className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Segmented Switcher for My Timetable and My Class (shown ONLY when get_my_class_timetable returns rows) */}
      {hasClassTimetable && (
        <div className="flex items-center p-1 bg-neutral-100 dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800">
          <button
            type="button"
            onClick={() => setActiveView('my')}
            className={`flex-1 min-h-[38px] text-xs font-semibold rounded-lg transition-all ${
              activeView === 'my'
                ? 'bg-black dark:bg-white text-white dark:text-black border border-[#C9A227] shadow-sm'
                : 'text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white'
            }`}
          >
            My Timetable
          </button>
          <button
            type="button"
            onClick={() => setActiveView('class')}
            className={`flex-1 min-h-[38px] text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
              activeView === 'class'
                ? 'bg-black dark:bg-white text-white dark:text-black border border-[#C9A227] shadow-sm'
                : 'text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white'
            }`}
          >
            <GraduationCap className="w-3.5 h-3.5" />
            <span>My Class</span>
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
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
              <div className="rounded-2xl border border-[#C9A227] bg-white dark:bg-neutral-950 shadow-sm divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden">
                {paperDuties.map((duty) => (
                  <div
                    key={duty.id}
                    className="px-4 py-3 flex items-center gap-3 text-sm font-semibold text-black dark:text-white"
                  >
                    <FileText className="w-4 h-4 text-black dark:text-white shrink-0" />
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
              <div className="text-center py-8 px-4 bg-white dark:bg-neutral-950 rounded-2xl border border-[#C9A227]">
                <CalendarDays className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  No Default Timetable Scheduled
                </p>
              </div>
            )}

            {defaultPeriods.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-[#C9A227] bg-white dark:bg-neutral-950 shadow-sm">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
                      <th className="p-3">Period</th>
                      <th className="p-3">Time</th>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Class</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {defaultPeriods.map((period) => (
                      <tr key={period.id} className="bg-white dark:bg-neutral-950 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-900">
                        <td className="p-3 font-bold whitespace-nowrap">
                          <span className="inline-block px-2.5 py-1 rounded-lg font-bold bg-black dark:bg-white text-white dark:text-black shadow-sm">
                            P{period.periodNumber}
                          </span>
                        </td>
                        <td className="p-3 font-mono tabular-nums whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {period.startTime} - {period.endTime}
                        </td>
                        <td className="p-3 font-semibold text-black dark:text-white">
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
                className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-black dark:text-white focus:outline-none focus:ring-2 focus:ring-black/30 dark:focus:ring-white/30"
              />
            </div>

            {arrangementsError && !arrangementsLoading && (
              <div className="p-3 rounded-xl bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{arrangementsError}</span>
              </div>
            )}

            {arrangementsLoading && (
              <div className="p-4 bg-white dark:bg-neutral-950 rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                Loading arrangement periods...
              </div>
            )}

            {!arrangementsLoading && !arrangementsError && arrangements.length === 0 && !loading && (
              <div className="p-4 bg-white dark:bg-neutral-950 rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                No arrangement periods on this day.
              </div>
            )}

            {!arrangementsLoading && arrangements.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-[#C9A227] bg-white dark:bg-neutral-950 shadow-sm">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
                      <th className="p-3">Period</th>
                      <th className="p-3">Time</th>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Class</th>
                      <th className="p-3">Covering for</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {arrangements.map((item) => (
                      <tr key={item.id} className="bg-white dark:bg-neutral-950 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-900">
                        <td className="p-3 font-bold whitespace-nowrap border-l-2 border-l-[#C9A227]">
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
                        <td className="p-3 font-semibold text-black dark:text-white">
                          {item.subjectName}
                        </td>
                        <td className="p-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {item.className}
                        </td>
                        <td className="p-3 font-bold text-black dark:text-white">
                          {item.coveringForName}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW: MY CLASS (HEAD TEACHER CLASS TIMETABLE & ARRANGEMENTS) */}
      {activeView === 'class' && hasClassTimetable && (
        <div className="space-y-6">
          {/* Top Section: Class Timetable */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
              Class Timetable — {className || 'Class'}
            </h3>

            {classPeriods.length === 0 && !loading && (
              <div className="text-center py-8 px-4 bg-white dark:bg-neutral-950 rounded-2xl border border-[#C9A227]">
                <CalendarDays className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  No Class Timetable Available
                </p>
              </div>
            )}

            {classPeriods.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-[#C9A227] bg-white dark:bg-neutral-950 shadow-sm">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
                      <th className="p-3">Period</th>
                      <th className="p-3">Time</th>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Teacher</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {classPeriods.map((item) => (
                      <tr key={item.id} className="bg-white dark:bg-neutral-950 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-900">
                        <td className="p-3 font-bold whitespace-nowrap">
                          <span className="inline-block px-2.5 py-1 rounded-lg font-bold bg-black dark:bg-white text-white dark:text-black shadow-sm">
                            P{item.periodNumber}
                          </span>
                        </td>
                        <td className="p-3 font-mono tabular-nums whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {item.startTime} - {item.endTime}
                        </td>
                        <td className="p-3 font-semibold text-black dark:text-white">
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
                className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-black dark:text-white focus:outline-none focus:ring-2 focus:ring-black/30 dark:focus:ring-white/30"
              />
            </div>

            {classArrangementsError && !classArrangementsLoading && (
              <div className="p-3 rounded-xl bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{classArrangementsError}</span>
              </div>
            )}

            {classArrangementsLoading && (
              <div className="p-4 bg-white dark:bg-neutral-950 rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                Loading class arrangements...
              </div>
            )}

            {!classArrangementsLoading && !classArrangementsError && classArrangements.length === 0 && !loading && (
              <div className="p-4 bg-white dark:bg-neutral-950 rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                {isClassDateToday ? 'No arrangements today.' : 'No arrangements on this day.'}
              </div>
            )}

            {!classArrangementsLoading && classArrangements.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-[#C9A227] bg-white dark:bg-neutral-950 shadow-sm">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider">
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
                          className={`bg-white dark:bg-neutral-950 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-900 ${
                            isUncovered ? 'text-neutral-400 dark:text-neutral-500' : ''
                          }`}
                        >
                          <td
                            className={`p-3 font-bold whitespace-nowrap ${
                              !isUncovered ? 'border-l-2 border-l-[#C9A227]' : ''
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
                                : 'text-black dark:text-white'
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
                              <span className="inline-block px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-900 text-neutral-500 dark:text-neutral-400 text-[11px] font-bold">
                                Uncovered
                              </span>
                            ) : (
                              <span className="text-black dark:text-white whitespace-nowrap">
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
          <div className="space-y-3 pt-4 border-t border-neutral-200 dark:border-neutral-800">
            <div className="flex items-center justify-between gap-2 px-1">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                  {studentGroups.length === 1 && activeStudentGroup
                    ? `Student Attendance — ${activeStudentGroup.className}`
                    : 'Student Attendance'}
                </h3>
              </div>

              {!studentsLoading && activeStudentGroup && activeStudentGroup.students.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleMarkAllPresent(activeStudentGroup)}
                  disabled={savingStudents}
                  className="px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-semibold text-black dark:text-white hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors disabled:opacity-50"
                >
                  Mark all Present
                </button>
              )}
            </div>

            {studentGroups.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1 px-1">
                {studentGroups.map((grp) => {
                  const isSelected = activeStudentGroup?.classId === grp.classId;
                  return (
                    <button
                      key={grp.classId}
                      type="button"
                      onClick={() => {
                        setSelectedStudentClassId(grp.classId);
                        setStudentSaveNotice(null);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                        isSelected
                          ? 'bg-black dark:bg-white text-white dark:text-black border border-[#C9A227] shadow-sm'
                          : 'bg-neutral-100 dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800 hover:text-black dark:hover:text-white'
                      }`}
                    >
                      {grp.className}
                    </button>
                  );
                })}
              </div>
            )}

            {studentsError && !studentsLoading && (
              <div className="p-3 rounded-xl bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{studentsError}</span>
              </div>
            )}

            {studentsLoading && (
              <div className="p-4 bg-white dark:bg-neutral-950 rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                Loading students...
              </div>
            )}

            {!studentsLoading && !studentsError && (!activeStudentGroup || activeStudentGroup.students.length === 0) && (
              <div className="text-center py-6 px-4 bg-white dark:bg-neutral-950 rounded-2xl border border-neutral-200 dark:border-neutral-800">
                <Users className="w-7 h-7 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  No students in your class yet. Students are added from the Dashboard.
                </p>
              </div>
            )}

            {!studentsLoading && activeStudentGroup && activeStudentGroup.students.length > 0 && (
              <div className="space-y-3">
                <div className="rounded-2xl border border-[#C9A227] bg-white dark:bg-neutral-950 shadow-sm divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden">
                  {activeStudentGroup.students.map((student) => {
                    const selectedStatus =
                      studentSelectionsByClass[activeStudentGroup.classId]?.[student.studentId] ?? null;

                    return (
                      <div
                        key={student.studentId}
                        className="px-3.5 py-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex items-baseline gap-2">
                          {student.rollNo && (
                            <span className="text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400 shrink-0">
                              {student.rollNo}
                            </span>
                          )}
                          <span className="text-sm font-semibold text-black dark:text-white truncate">
                            {student.studentName}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 shrink-0">
                          {(
                            [
                              { key: 'present', label: 'Present', dot: 'bg-emerald-500' },
                              { key: 'absent', label: 'Absent', dot: 'bg-rose-500' },
                              { key: 'late', label: 'Late', dot: 'bg-amber-500' },
                            ] as const
                          ).map((opt) => {
                            const isActive = selectedStatus === opt.key;
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                disabled={savingStudents}
                                onClick={() =>
                                  handleSelectStudentStatus(
                                    activeStudentGroup.classId,
                                    student.studentId,
                                    opt.key
                                  )
                                }
                                className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                                  isActive
                                    ? 'bg-black dark:bg-white text-white dark:text-black border border-[#C9A227]'
                                    : 'bg-white dark:bg-neutral-950 text-neutral-700 dark:text-neutral-300 border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-900'
                                }`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${opt.dot} shrink-0`} />
                                <span>{opt.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {studentSaveNotice && (
                  <div className="p-3 rounded-xl bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                    {studentSaveNotice.type === 'success' ? (
                      <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    )}
                    <span>{studentSaveNotice.text}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => handleSaveStudentAttendance(activeStudentGroup)}
                  disabled={
                    savingStudents ||
                    !activeStudentGroup.students.some((st) => {
                      const sel =
                        studentSelectionsByClass[activeStudentGroup.classId]?.[st.studentId];
                      return sel === 'present' || sel === 'absent' || sel === 'late';
                    })
                  }
                  className="w-full h-12 rounded-2xl bg-black hover:bg-neutral-900 dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-black border border-[#C9A227] font-semibold text-sm flex items-center justify-center shadow-sm transition-all disabled:opacity-50"
                >
                  {savingStudents ? 'Saving Attendance...' : 'Save Attendance'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
