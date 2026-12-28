import React, { useState, useEffect } from 'react';
import { AlertCircle, Check, ChevronRight, Users } from 'lucide-react';
import { ClassStudentGroup, StudentAttendanceStatus } from '../../types';
import {
  markClassAttendance,
  buildMarkingWindowMessage,
} from '../../services/attendanceService';
import { CONNECTION_ERROR_MESSAGE } from '../../lib/supabase';

interface StudentAttendanceSectionProps {
  teacherId: string;
  schoolTimezone: string;
  pin?: string;
  studentGroups: ClassStudentGroup[];
  markingOpen: boolean;
  windowStart: string | null;
  windowEnd: string | null;
  loading: boolean;
  error: string | null;
  onReloadStudents: () => Promise<void>;
  onSelectStudent?: (student: {
    studentId: string;
    studentName: string;
    rollNo: string | null;
    classId: string;
    className: string;
    status: StudentAttendanceStatus | null;
  }) => void;
}

export const StudentAttendanceSection: React.FC<StudentAttendanceSectionProps> = ({
  teacherId,
  schoolTimezone,
  pin,
  studentGroups,
  markingOpen,
  windowStart,
  windowEnd,
  loading,
  error,
  onReloadStudents,
  onSelectStudent,
}) => {
  const [selectedStudentClassId, setSelectedStudentClassId] = useState<string>('');
  const [studentSelectionsByClass, setStudentSelectionsByClass] = useState<
    Record<string, Record<string, StudentAttendanceStatus | null>>
  >({});
  const [savingStudents, setSavingStudents] = useState(false);
  const [studentSaveNotice, setStudentSaveNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const initialSelections: Record<string, Record<string, StudentAttendanceStatus | null>> = {};
    studentGroups.forEach((grp) => {
      const map: Record<string, StudentAttendanceStatus | null> = {};
      grp.students.forEach((st) => {
        map[st.studentId] = st.status;
      });
      initialSelections[grp.classId] = map;
    });
    setStudentSelectionsByClass(initialSelections);
    setSelectedStudentClassId((prev) =>
      prev && studentGroups.some((g) => g.classId === prev)
        ? prev
        : studentGroups[0]?.classId || ''
    );
  }, [studentGroups]);

  const activeStudentGroup =
    studentGroups.find((g) => g.classId === selectedStudentClassId) ||
    studentGroups[0] ||
    null;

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
      if (sel === 'present' || sel === 'absent' || sel === 'late' || sel === 'leave') {
        marks.push({ studentId: st.studentId, status: sel });
      }
    });

    if (marks.length === 0) return;

    setSavingStudents(true);
    setStudentSaveNotice(null);
    try {
      const res = await markClassAttendance({
        teacherId,
        timezone: schoolTimezone,
        classId: group.classId,
        marks,
        pin,
        windowStart,
        windowEnd,
      });

      if (res.success) {
        setStudentSaveNotice({ type: 'success', text: 'Attendance saved.' });
        await onReloadStudents();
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

  const hasSelectedStudents = activeStudentGroup
    ? activeStudentGroup.students.some((st) => {
        const sel = studentSelectionsByClass[activeStudentGroup.classId]?.[st.studentId];
        return sel === 'present' || sel === 'absent' || sel === 'late' || sel === 'leave';
      })
    : false;

  return (
    <div className="space-y-3 pt-4 border-t border-neutral-200 dark:border-neutral-800">
      <div className="flex items-center justify-between gap-2 px-1">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
            {studentGroups.length === 1 && activeStudentGroup
              ? `Student Attendance — ${activeStudentGroup.className}`
              : 'Student Attendance'}
          </h3>
        </div>

        {!loading && activeStudentGroup && activeStudentGroup.students.length > 0 && (
          <button
            type="button"
            onClick={() => handleMarkAllPresent(activeStudentGroup)}
            disabled={savingStudents}
            className="px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-xs font-semibold text-[#1D0410] dark:text-white hover:bg-neutral-50 dark:hover:bg-[#262626] transition-colors disabled:opacity-50"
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
                    ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm'
                    : 'bg-neutral-100 dark:bg-[#1A1A1A] text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800 hover:text-[#1D0410] dark:hover:text-white'
                }`}
              >
                {grp.className}
              </button>
            );
          })}
        </div>
      )}

      {error && !loading && (
        <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <div className="p-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 font-medium">
          Loading students...
        </div>
      )}

      {!loading && !error && (!activeStudentGroup || activeStudentGroup.students.length === 0) && (
        <div className="text-center py-6 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800">
          <Users className="w-7 h-7 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
          <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400 leading-relaxed">
            No students in your class yet. Students are added from the Dashboard.
          </p>
        </div>
      )}

      {!loading && activeStudentGroup && activeStudentGroup.students.length > 0 && (
        <div className="space-y-3">
          {!markingOpen && (
            <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400 px-1">
              {buildMarkingWindowMessage(windowStart, windowEnd)}
            </p>
          )}

          <div className="rounded-2xl border border-[#FFFFFF] bg-white dark:bg-[#1A1A1A] shadow-sm divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden">
            {activeStudentGroup.students.map((student) => {
              const selectedStatus =
                studentSelectionsByClass[activeStudentGroup.classId]?.[student.studentId] ?? null;

              return (
                <div
                  key={student.studentId}
                  className="px-3.5 py-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  {onSelectStudent ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSelectStudent({
                          studentId: student.studentId,
                          studentName: student.studentName,
                          rollNo: student.rollNo ?? null,
                          classId: activeStudentGroup.classId,
                          className: activeStudentGroup.className,
                          status: selectedStatus,
                        })
                      }
                      aria-label={`Open details for ${student.studentName}`}
                      className="min-w-0 flex items-center gap-1.5 text-left rounded-lg py-1 -mx-1 px-1 hover:bg-neutral-50 dark:hover:bg-[#262626] transition-colors"
                    >
                      {student.rollNo && (
                        <span className="text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400 shrink-0">
                          {student.rollNo}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-[#1D0410] dark:text-white truncate">
                        {student.studentName}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                    </button>
                  ) : (
                    <div className="min-w-0 flex items-baseline gap-2">
                      {student.rollNo && (
                        <span className="text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400 shrink-0">
                          {student.rollNo}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-[#1D0410] dark:text-white truncate">
                        {student.studentName}
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-4 gap-1.5 shrink-0">
                    {(
                      [
                        { key: 'present', label: 'Present', dot: 'bg-emerald-500' },
                        { key: 'absent', label: 'Absent', dot: 'bg-rose-500' },
                        { key: 'late', label: 'Late', dot: 'bg-amber-500' },
                        { key: 'leave', label: 'Leave', dot: 'bg-sky-500' },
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
                          className={`min-h-[36px] px-2 py-1.5 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors ${
                            isActive
                              ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF]'
                              : 'bg-white dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-[#262626]'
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
            <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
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
            disabled={!markingOpen || savingStudents || !hasSelectedStudents}
            className="w-full h-12 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-sm flex items-center justify-center shadow-sm transition-all disabled:opacity-50"
          >
            {savingStudents ? 'Saving Attendance...' : 'Save Attendance'}
          </button>
        </div>
      )}
    </div>
  );
};
