import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Users,
  Plus,
  Pencil,
  Trash2,
  ChevronRight,
  RefreshCw,
  ArrowRightLeft,
  Search,
  X,
  KeyRound,
  RotateCcw,
  Copy,
  Check,
  Loader2,
  CalendarCheck,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  ShieldOff,
  AlertCircle,
} from 'lucide-react';
import {
  HeadClassItem,
  HeadFeeChallan,
  HeadSession,
  HeadStudentAttendanceRoster,
  HeadStudentItem,
  HeadTeacherItem,
} from '../../types';
import {
  deleteHeadClass,
  deleteHeadStudent,
  generateHeadStudentParentCode,
  getHeadClasses,
  getHeadFees,
  getHeadStudentAttendance,
  getHeadStudents,
  getHeadTeachers,
  moveHeadStudent,
  peekHeadClassesCache,
  peekHeadStudentsCache,
  peekHeadTeachersCache,
  revokeHeadStudentParentCode,
  upsertHeadClass,
  upsertHeadStudent,
  voidHeadFeeChallan,
} from '../../services/headService';
import {
  getTodayIso,
  HeadConfirmDialog,
  HeadEmptyState,
  HeadErrorState,
  HeadLoadingState,
  ToastMessage,
} from './HeadUI';
import {
  StudentDetailModal,
  StudentDetailTab,
} from '../reportCard/StudentDetailModal';

interface HeadClassesTabProps {
  session: HeadSession;
  onToast: (type: ToastMessage['type'], text: string) => void;
}

function parentStatusBadge(st: HeadStudentItem) {
  if (st.parent_status === 'joined' || st.parent_joined) {
    return {
      label: 'Parent joined',
      className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
    };
  }
  if (st.parent_status === 'code_ready' || st.has_parent_code) {
    return {
      label: 'Code ready',
      className: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
    };
  }
  return {
    label: 'No code',
    className: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  };
}

function feeStatusBadgeClass(status?: string | null): string {
  const s = (status || '').toLowerCase();
  if (s === 'paid') return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300';
  if (s === 'parent_done') return 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300';
  if (s === 'overdue') return 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300';
  return 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300';
}

export const HeadClassesTab: React.FC<HeadClassesTabProps> = ({
  session,
  onToast,
}) => {
  const initialClasses = peekHeadClassesCache(session);
  const initialTeachers = peekHeadTeachersCache(session);
  const initialAllStudents = peekHeadStudentsCache(session);

  const [viewMode, setViewMode] = useState<'classes' | 'students'>('classes');
  const [classes, setClasses] = useState<HeadClassItem[]>(initialClasses || []);
  const [teachers, setTeachers] = useState<HeadTeacherItem[]>(initialTeachers || []);
  const [loadingClasses, setLoadingClasses] = useState<boolean>(!initialClasses);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [classesError, setClassesError] = useState<string | null>(null);
  const [classesNotDeployed, setClassesNotDeployed] = useState<boolean>(false);
  const [classSearch, setClassSearch] = useState<string>('');

  // All Students view
  const [allStudents, setAllStudents] = useState<HeadStudentItem[]>(initialAllStudents || []);
  const [loadingAllStudents, setLoadingAllStudents] = useState<boolean>(false);
  const [allStudentsError, setAllStudentsError] = useState<string | null>(null);
  const [allStudentsNotDeployed, setAllStudentsNotDeployed] = useState<boolean>(false);
  const [allStudentSearch, setAllStudentSearch] = useState<string>('');
  const [allStudentClassFilter, setAllStudentClassFilter] = useState<string>('');

  // Selected class drilldown -> Students
  const [selectedClass, setSelectedClass] = useState<HeadClassItem | null>(null);
  const [students, setStudents] = useState<HeadStudentItem[]>([]);
  const [loadingStudents, setLoadingStudents] = useState<boolean>(false);
  const [reportCardStudent, setReportCardStudent] = useState<HeadStudentItem | null>(null);
  const [studentDetailInitialTab, setStudentDetailInitialTab] =
    useState<StudentDetailTab>('details');
  const [studentsError, setStudentsError] = useState<string | null>(null);
  const [studentsNotDeployed, setStudentsNotDeployed] = useState<boolean>(false);
  const [studentSearch, setStudentSearch] = useState<string>('');

  // Class student attendance by date (read-only)
  const [showRosterAtt, setShowRosterAtt] = useState<boolean>(false);
  const [attDate, setAttDate] = useState<string>(getTodayIso());
  const [attRoster, setAttRoster] = useState<HeadStudentAttendanceRoster | null>(null);
  const [attLoading, setAttLoading] = useState<boolean>(false);
  const [attError, setAttError] = useState<string | null>(null);
  const [attNotDeployed, setAttNotDeployed] = useState<boolean>(false);

  // Class form
  const [showClassForm, setShowClassForm] = useState<boolean>(false);
  const [editingClass, setEditingClass] = useState<HeadClassItem | null>(null);
  const [className, setClassName] = useState<string>('');
  const [headTeacherId, setHeadTeacherId] = useState<string>('');
  const [savingClass, setSavingClass] = useState<boolean>(false);
  const [confirmDeleteClass, setConfirmDeleteClass] = useState<HeadClassItem | null>(null);
  const [deletingClass, setDeletingClass] = useState<boolean>(false);
  const [deleteClassError, setDeleteClassError] = useState<string | null>(null);

  // Student form
  const [showStudentForm, setShowStudentForm] = useState<boolean>(false);
  const [editingStudent, setEditingStudent] = useState<HeadStudentItem | null>(null);
  const [studentName, setStudentName] = useState<string>('');
  const [studentRoll, setStudentRoll] = useState<string>('');
  const [studentClassId, setStudentClassId] = useState<string>('');
  const [parentName, setParentName] = useState<string>('');
  const [parentPhone, setParentPhone] = useState<string>('');
  const [savingStudent, setSavingStudent] = useState<boolean>(false);

  // Move student
  const [movingStudent, setMovingStudent] = useState<HeadStudentItem | null>(null);
  const [targetClassId, setTargetClassId] = useState<string>('');
  const [movingBusy, setMovingBusy] = useState<boolean>(false);

  // Delete / Archive student (with challan safety check)
  const [confirmDeleteStudent, setConfirmDeleteStudent] = useState<HeadStudentItem | null>(null);
  const [deletingStudent, setDeletingStudent] = useState<boolean>(false);
  const [removeBusyMode, setRemoveBusyMode] = useState<'remove' | 'archive' | 'void_remove' | null>(null);
  const [removeChallansLoading, setRemoveChallansLoading] = useState<boolean>(false);
  const [removeChallansError, setRemoveChallansError] = useState<string | null>(null);
  const [removePaidChallans, setRemovePaidChallans] = useState<HeadFeeChallan[]>([]);
  const [removeUnpaidChallans, setRemoveUnpaidChallans] = useState<HeadFeeChallan[]>([]);
  const [removeStudentError, setRemoveStudentError] = useState<string | null>(null);
  const [removeVoidNotDeployed, setRemoveVoidNotDeployed] = useState<boolean>(false);

  // Parent Code actions
  const [codeBusyId, setCodeBusyId] = useState<string | null>(null);
  const [revealParentCode, setRevealParentCode] = useState<{
    studentName: string;
    code: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [confirmResetParentCode, setConfirmResetParentCode] = useState<HeadStudentItem | null>(
    null
  );
  const [confirmRevokeParentCode, setConfirmRevokeParentCode] = useState<HeadStudentItem | null>(
    null
  );
  // Status-only overrides for current session (NO plaintext stored/displayed)
  const [sessionParentStatuses, setSessionParentStatuses] = useState<
    Record<string, 'code_ready' | 'no_code'>
  >({});

  const loadClasses = useCallback(
    async (manual = false) => {
      const cached = peekHeadClassesCache(session);
      if (manual) {
        setRefreshing(true);
      } else if (cached) {
        setClasses(cached);
        const cachedTeachers = peekHeadTeachersCache(session);
        if (cachedTeachers) setTeachers(cachedTeachers);
        setLoadingClasses(false);
      } else {
        setLoadingClasses(true);
      }
      setClassesError(null);
      setClassesNotDeployed(false);

      const force = manual;
      const [cRes, tRes] = await Promise.all([
        getHeadClasses(session, { force }),
        getHeadTeachers(session, { force }),
      ]);

      if (cRes.ok && cRes.data) {
        setClasses(cRes.data);
      } else if (!cached || manual) {
        setClasses([]);
        setClassesNotDeployed(Boolean(cRes.notDeployed));
        setClassesError(cRes.error || 'Could not load classes.');
      }

      if (tRes.ok && tRes.data) {
        setTeachers(tRes.data);
      }

      setLoadingClasses(false);
      setRefreshing(false);
    },
    [session]
  );

  const loadAllStudents = useCallback(async () => {
    const cached = peekHeadStudentsCache(session);
    if (cached) {
      setAllStudents(cached);
      setLoadingAllStudents(false);
    } else {
      setLoadingAllStudents(true);
    }
    setAllStudentsError(null);
    setAllStudentsNotDeployed(false);
    const res = await getHeadStudents(session);
    if (res.ok && res.data) {
      setAllStudents(res.data);
    } else if (!cached) {
      setAllStudents([]);
      setAllStudentsNotDeployed(Boolean(res.notDeployed));
      setAllStudentsError(res.error || 'Could not load students.');
    }
    setLoadingAllStudents(false);
  }, [session]);

  const loadStudents = useCallback(
    async (classId: string) => {
      const cached = peekHeadStudentsCache(session, classId);
      if (cached) {
        setStudents(cached);
        setLoadingStudents(false);
      } else {
        setLoadingStudents(true);
      }
      setStudentsError(null);
      setStudentsNotDeployed(false);

      const res = await getHeadStudents(session, classId);
      if (res.ok && res.data) {
        setStudents(res.data);
      } else if (!cached) {
        setStudents([]);
        setStudentsNotDeployed(Boolean(res.notDeployed));
        setStudentsError(res.error || 'Could not load students.');
      }
      setLoadingStudents(false);
    },
    [session]
  );

  const loadClassAttendanceRoster = useCallback(
    async (classId: string, dt: string) => {
      setAttLoading(true);
      setAttError(null);
      setAttNotDeployed(false);
      const res = await getHeadStudentAttendance(session, classId, dt);
      if (res.ok && res.data) {
        setAttRoster(res.data);
      } else {
        setAttRoster(null);
        setAttNotDeployed(Boolean(res.notDeployed));
        setAttError(res.error || 'Could not load student attendance.');
      }
      setAttLoading(false);
    },
    [session]
  );

  useEffect(() => {
    void loadClasses(false);
  }, [loadClasses]);

  useEffect(() => {
    if (viewMode === 'students' && !selectedClass) {
      void loadAllStudents();
    }
  }, [viewMode, selectedClass, loadAllStudents]);

  useEffect(() => {
    if (selectedClass && showRosterAtt) {
      void loadClassAttendanceRoster(selectedClass.id, attDate);
    }
  }, [selectedClass, showRosterAtt, attDate, loadClassAttendanceRoster]);

  const classNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    classes.forEach((c) => {
      map[c.id] = c.name;
    });
    return map;
  }, [classes]);

  const filteredClasses = useMemo(() => {
    const q = classSearch.trim().toLowerCase();
    if (!q) return classes;
    return classes.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.head_teacher_name || '').toLowerCase().includes(q)
    );
  }, [classes, classSearch]);

  const filteredAllStudents = useMemo(() => {
    const q = allStudentSearch.trim().toLowerCase();
    return allStudents.filter((s) => {
      if (allStudentClassFilter && s.class_id !== allStudentClassFilter) return false;
      if (!q) return true;
      const clsName = s.class_name || classNameMap[s.class_id] || '';
      return (
        s.name.toLowerCase().includes(q) ||
        clsName.toLowerCase().includes(q) ||
        (s.roll_no || '').toLowerCase().includes(q)
      );
    });
  }, [allStudents, allStudentSearch, allStudentClassFilter, classNameMap]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.roll_no || '').toLowerCase().includes(q) ||
        (s.parent_phone || '').toLowerCase().includes(q)
    );
  }, [students, studentSearch]);

  const handleOpenClass = (cls: HeadClassItem) => {
    setSelectedClass(cls);
    setStudentSearch('');
    setShowRosterAtt(false);
    setAttRoster(null);
    void loadStudents(cls.id);
  };

  // Class CRUD
  const openAddClass = () => {
    setEditingClass(null);
    setClassName('');
    setHeadTeacherId('');
    setShowClassForm(true);
  };

  const openEditClass = (cls: HeadClassItem) => {
    setEditingClass(cls);
    setClassName(cls.name);
    setHeadTeacherId(cls.head_teacher_id || '');
    setShowClassForm(true);
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!className.trim() || savingClass) return;
    setSavingClass(true);
    const res = await upsertHeadClass(session, {
      ...(editingClass ? { id: editingClass.id } : {}),
      name: className.trim(),
      head_teacher_id: headTeacherId || null,
    });

    if (res.ok) {
      await loadClasses(true);
      setSavingClass(false);
      setShowClassForm(false);
      onToast('success', editingClass ? 'Class updated.' : 'Class added.');
    } else {
      setSavingClass(false);
      onToast('error', res.error || 'Could not save class.');
    }
  };

  const handleConfirmDeleteClass = async () => {
    if (!confirmDeleteClass || deletingClass) return;
    setDeletingClass(true);
    setDeleteClassError(null);
    const deletedName = confirmDeleteClass.name;
    try {
      const res = await deleteHeadClass(session, confirmDeleteClass.id);
      if (res.ok) {
        await loadClasses(true);
        setConfirmDeleteClass(null);
        onToast('success', `Class "${deletedName}" deleted.`);
      } else {
        const msg = res.error || 'Could not delete class.';
        setDeleteClassError(msg);
        onToast('error', msg);
      }
    } catch (err: any) {
      const msg = err?.message || 'Could not delete class.';
      setDeleteClassError(msg);
      onToast('error', msg);
    } finally {
      setDeletingClass(false);
    }
  };

  // Student CRUD
  const openAddStudent = (defaultClassId?: string) => {
    setEditingStudent(null);
    setStudentName('');
    setStudentRoll('');
    setStudentClassId(defaultClassId || selectedClass?.id || classes[0]?.id || '');
    setParentName('');
    setParentPhone('');
    setShowStudentForm(true);
  };

  const openEditStudent = (st: HeadStudentItem) => {
    setEditingStudent(st);
    setStudentName(st.name);
    setStudentRoll(st.roll_no || '');
    setStudentClassId(st.class_id || selectedClass?.id || '');
    setParentName(st.parent_name || '');
    setParentPhone(st.parent_phone || '');
    setShowStudentForm(true);
  };

  const refreshAfterStudentChange = async (classId?: string) => {
    const tasks: Promise<unknown>[] = [loadClasses(true)];
    if (selectedClass) {
      tasks.push(loadStudents(selectedClass.id));
    } else if (viewMode === 'students') {
      tasks.push(loadAllStudents());
    }
    if (classId && selectedClass && classId !== selectedClass.id) {
      tasks.push(loadStudents(selectedClass.id));
    }
    await Promise.all(tasks);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentName.trim() || !studentClassId || savingStudent) return;
    setSavingStudent(true);
    const cleanParentName = parentName.trim();
    const cleanParentPhone = parentPhone.trim();
    const res = await upsertHeadStudent(session, {
      ...(editingStudent ? { id: editingStudent.id } : {}),
      name: studentName.trim(),
      roll_no: studentRoll.trim() || null,
      class_id: studentClassId,
      parent_name: editingStudent ? cleanParentName : cleanParentName || undefined,
      parent_phone: editingStudent ? cleanParentPhone : cleanParentPhone || undefined,
      is_active: editingStudent ? editingStudent.is_active : true,
    });
    if (res.ok) {
      await refreshAfterStudentChange(studentClassId);
      setSavingStudent(false);
      setShowStudentForm(false);
      onToast('success', editingStudent ? 'Student updated.' : 'Student added.');
    } else {
      setSavingStudent(false);
      onToast('error', res.error || 'Could not save student.');
    }
  };

  const handleMoveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movingStudent || !targetClassId || movingBusy) return;
    setMovingBusy(true);
    const movedName = movingStudent.name;
    const res = await moveHeadStudent(session, movingStudent.id, targetClassId);
    if (res.ok) {
      await refreshAfterStudentChange();
      setMovingBusy(false);
      setMovingStudent(null);
      onToast('success', `${movedName} moved.`);
    } else {
      setMovingBusy(false);
      onToast('error', res.error || 'Could not move student.');
    }
  };

  const closeRemoveStudentModal = () => {
    if (deletingStudent) return;
    setConfirmDeleteStudent(null);
    setRemoveChallansLoading(false);
    setRemoveChallansError(null);
    setRemovePaidChallans([]);
    setRemoveUnpaidChallans([]);
    setRemoveStudentError(null);
    setRemoveVoidNotDeployed(false);
    setRemoveBusyMode(null);
  };

  const openRemoveStudentModal = (st: HeadStudentItem) => {
    setConfirmDeleteStudent(st);
    setRemoveStudentError(null);
    setRemoveVoidNotDeployed(false);
    setRemovePaidChallans([]);
    setRemoveUnpaidChallans([]);
    setRemoveChallansError(null);
    setRemoveChallansLoading(true);
    void (async () => {
      try {
        const fRes = await getHeadFees(session);
        if (fRes.ok && fRes.data) {
          const mine = fRes.data.challans.filter((c) => c.student_id === st.id);
          setRemovePaidChallans(mine.filter((c) => c.status === 'paid'));
          setRemoveUnpaidChallans(mine.filter((c) => c.status !== 'paid'));
        } else {
          setRemoveChallansError(
            fRes.error || 'Could not check fee challans for this student.'
          );
        }
      } catch (err: any) {
        setRemoveChallansError(
          err?.message || 'Could not check fee challans for this student.'
        );
      } finally {
        setRemoveChallansLoading(false);
      }
    })();
  };

  const verifyStudentRemovedOrArchived = async (
    student: HeadStudentItem,
    expectArchived: boolean
  ): Promise<{ verified: boolean; stillPresent: boolean }> => {
    const res = await getHeadStudents(session, student.class_id);
    if (!res.ok || !res.data) {
      return { verified: true, stillPresent: false };
    }
    const found = res.data.find((s) => s.id === student.id);
    if (!found) return { verified: true, stillPresent: false };
    if (expectArchived && found.is_active === false) {
      return { verified: true, stillPresent: true };
    }
    return { verified: false, stillPresent: true };
  };

  const handleArchiveStudent = async () => {
    if (!confirmDeleteStudent || deletingStudent) return;
    const st = confirmDeleteStudent;
    setDeletingStudent(true);
    setRemoveBusyMode('archive');
    setRemoveStudentError(null);
    try {
      const res = await upsertHeadStudent(session, {
        id: st.id,
        name: st.name,
        roll_no: st.roll_no ?? null,
        class_id: st.class_id,
        parent_name: st.parent_name || undefined,
        parent_phone: st.parent_phone || undefined,
        is_active: false,
      });
      await refreshAfterStudentChange(st.class_id);
      if (!res.ok) {
        const msg = res.error || 'Could not archive student.';
        setRemoveStudentError(msg);
        onToast('error', msg);
        return;
      }
      const check = await verifyStudentRemovedOrArchived(st, true);
      if (!check.verified) {
        const msg = `${st.name} is still active after archiving. Backend head_upsert_student must persist students.is_active = false.`;
        setRemoveStudentError(msg);
        onToast('error', msg);
        return;
      }
      setConfirmDeleteStudent(null);
      onToast('success', `${st.name} archived. Fee records were kept safe.`);
    } catch (err: any) {
      const msg = err?.message || 'Could not archive student.';
      setRemoveStudentError(msg);
      onToast('error', msg);
    } finally {
      setDeletingStudent(false);
      setRemoveBusyMode(null);
    }
  };

  const handleVoidUnpaidAndRemoveStudent = async () => {
    if (!confirmDeleteStudent || deletingStudent) return;
    const st = confirmDeleteStudent;
    if (removePaidChallans.length > 0) {
      const msg = 'Paid fee records exist and cannot be deleted. Use Archive Student instead.';
      setRemoveStudentError(msg);
      return;
    }
    setDeletingStudent(true);
    setRemoveBusyMode('void_remove');
    setRemoveStudentError(null);
    setRemoveVoidNotDeployed(false);
    try {
      // Void each unpaid challan explicitly via head_void_fee_challan
      for (const challan of removeUnpaidChallans) {
        const vRes = await voidHeadFeeChallan(
          session,
          challan.id,
          `Student removed by Head (${st.name})`
        );
        if (!vRes.ok) {
          if (vRes.notDeployed) {
            setRemoveVoidNotDeployed(true);
            const msg =
              'Server action head_void_fee_challan is not deployed yet, so unpaid challans cannot be voided from mobile. Use Archive Student instead or deploy head_void_fee_challan.';
            setRemoveStudentError(msg);
            onToast('error', 'Void challan endpoint not deployed yet.');
            return;
          }
          const msg = `Could not void challan ${challan.challan_no || challan.month}: ${vRes.error}`;
          setRemoveStudentError(msg);
          onToast('error', msg);
          return;
        }
      }

      const delRes = await deleteHeadStudent(session, st.id, {
        voidUnpaidChallans: true,
      });
      await refreshAfterStudentChange(st.class_id);
      if (!delRes.ok) {
        const msg = delRes.error || 'Unpaid challan(s) were voided, but could not remove student.';
        setRemoveStudentError(msg);
        onToast('error', msg);
        return;
      }
      const check = await verifyStudentRemovedOrArchived(st, false);
      if (!check.verified) {
        const msg = `${st.name} is still in the class after voiding challans and calling head_delete_student.`;
        setRemoveStudentError(msg);
        onToast('error', msg);
        return;
      }
      setConfirmDeleteStudent(null);
      onToast(
        'success',
        `Voided ${removeUnpaidChallans.length} unpaid challan(s) and removed ${st.name}.`
      );
    } catch (err: any) {
      const msg = err?.message || 'Could not void challan(s) and remove student.';
      setRemoveStudentError(msg);
      onToast('error', msg);
    } finally {
      setDeletingStudent(false);
      setRemoveBusyMode(null);
    }
  };

  const handleConfirmDeleteStudent = async () => {
    if (!confirmDeleteStudent || deletingStudent) return;
    const st = confirmDeleteStudent;
    setDeletingStudent(true);
    setRemoveBusyMode('remove');
    setRemoveStudentError(null);
    try {
      const res = await deleteHeadStudent(session, st.id);
      await refreshAfterStudentChange(st.class_id);
      if (!res.ok) {
        const msg = res.error || 'Could not remove student.';
        setRemoveStudentError(msg);
        onToast('error', msg);
        return;
      }
      const check = await verifyStudentRemovedOrArchived(st, true);
      if (!check.verified) {
        const msg = `${st.name} remained in the class after calling head_delete_student. They may have linked records (try Archive Student).`;
        setRemoveStudentError(msg);
        onToast('error', msg);
        return;
      }
      setConfirmDeleteStudent(null);
      onToast('success', `${st.name} removed.`);
    } catch (err: any) {
      const msg = err?.message || 'Could not remove student.';
      setRemoveStudentError(msg);
      onToast('error', msg);
    } finally {
      setDeletingStudent(false);
      setRemoveBusyMode(null);
    }
  };

  // Parent Code handlers
  const handleGenerateParentCode = async (st: HeadStudentItem) => {
    if (codeBusyId) return;
    setCodeBusyId(st.id);
    const res = await generateHeadStudentParentCode(session, st.id);
    if (res.ok && res.data) {
      setSessionParentStatuses((prev) => ({ ...prev, [st.id]: 'code_ready' }));
      await refreshAfterStudentChange();
      setCodeBusyId(null);
      setCopiedCode(false);
      setRevealParentCode({ studentName: st.name, code: res.data.code });
    } else {
      setCodeBusyId(null);
      onToast(
        'error',
        res.notDeployed
          ? 'Parent code endpoint is not deployed on server yet.'
          : res.error || 'Could not generate parent code.'
      );
    }
  };

  const handleResetParentCode = async () => {
    if (!confirmResetParentCode || codeBusyId) return;
    const st = confirmResetParentCode;
    setConfirmResetParentCode(null);
    setCodeBusyId(st.id);

    const revRes = await revokeHeadStudentParentCode(session, st.id);
    if (!revRes.ok) {
      setCodeBusyId(null);
      onToast(
        'error',
        revRes.notDeployed
          ? 'Parent code revoke endpoint is not deployed on server yet.'
          : revRes.error || 'Could not revoke previous parent code.'
      );
      return;
    }

    const genRes = await generateHeadStudentParentCode(session, st.id);
    if (genRes.ok && genRes.data) {
      setSessionParentStatuses((prev) => ({ ...prev, [st.id]: 'code_ready' }));
      await refreshAfterStudentChange();
      setCodeBusyId(null);
      setCopiedCode(false);
      setRevealParentCode({ studentName: st.name, code: genRes.data.code });
    } else {
      setCodeBusyId(null);
      onToast(
        'error',
        genRes.notDeployed
          ? 'Parent code endpoint is not deployed on server yet.'
          : genRes.error || 'Could not generate new parent code.'
      );
    }
  };

  const handleRevokeParentCode = async () => {
    if (!confirmRevokeParentCode || codeBusyId) return;
    const st = confirmRevokeParentCode;
    setConfirmRevokeParentCode(null);
    setCodeBusyId(st.id);

    const revRes = await revokeHeadStudentParentCode(session, st.id);
    if (revRes.ok) {
      setSessionParentStatuses((prev) => ({ ...prev, [st.id]: 'no_code' }));
      await refreshAfterStudentChange();
      setCodeBusyId(null);
      onToast('success', `Parent code revoked for ${st.name}.`);
    } else {
      setCodeBusyId(null);
      onToast(
        'error',
        revRes.notDeployed
          ? 'Parent code revoke endpoint is not deployed on server yet.'
          : revRes.error || 'Could not revoke parent code.'
      );
    }
  };

  const handleCopyParentCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      onToast('success', 'Parent code copied.');
    } catch {
      onToast('error', 'Could not copy code.');
    }
  };

  const getEffectiveStudent = (st: HeadStudentItem): HeadStudentItem => {
    if (st.parent_status === 'joined' || st.parent_joined) return st;
    const override = sessionParentStatuses[st.id];
    if (override === 'code_ready') {
      return { ...st, parent_status: 'code_ready', has_parent_code: true };
    }
    if (override === 'no_code') {
      return { ...st, parent_status: 'no_code', has_parent_code: false };
    }
    return st;
  };

  const renderStudentCard = (rawSt: HeadStudentItem, showClassBadge: boolean) => {
    const st = getEffectiveStudent(rawSt);
    const pBadge = parentStatusBadge(st);
    const busy = codeBusyId === st.id;
    const clsName = st.class_name || classNameMap[st.class_id] || '';
    return (
      <div
        key={st.id}
        className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2"
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1 space-y-1">
            <button
              type="button"
              onClick={() => {
                setStudentDetailInitialTab('details');
                setReportCardStudent(st);
              }}
              aria-label={`Open details for ${st.name}`}
              className="flex items-center gap-1.5 flex-wrap text-left rounded-lg -mx-1 px-1 py-0.5 hover:bg-neutral-50 dark:hover:bg-[#262626] transition-colors max-w-full"
            >
              <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                {st.name}
                {st.roll_no ? (
                  <span className="text-xs font-mono font-medium text-neutral-500 ml-1.5">
                    #{st.roll_no}
                  </span>
                ) : null}
              </p>
              {showClassBadge && clsName && (
                <span className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-[10px] font-bold">
                  {clsName}
                </span>
              )}
              <ChevronRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            </button>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${pBadge.className}`}>
                {pBadge.label}
              </span>
              {st.is_active === false && (
                <span className="px-2 py-0.5 rounded-full bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 text-[10px] font-bold">
                  Archived
                </span>
              )}
              {st.fee_status && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${feeStatusBadgeClass(
                    st.fee_status
                  )}`}
                >
                  Fee: {st.fee_status.replace('_', ' ')}
                </span>
              )}
            </div>
            {(st.parent_name || st.parent_phone) && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                {[st.parent_name, st.parent_phone].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {classes.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setMovingStudent(st);
                  const other = classes.find((c) => c.id !== st.class_id);
                  setTargetClassId(other?.id || '');
                }}
                aria-label={`Move ${st.name}`}
                className="w-8 h-8 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => openEditStudent(st)}
              aria-label={`Edit ${st.name}`}
              className="w-8 h-8 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openRemoveStudentModal(st)}
              aria-label={`Remove ${st.name}`}
              className="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          <button
            type="button"
            onClick={() => {
              setStudentDetailInitialTab('report_card');
              setReportCardStudent(st);
            }}
            className="min-h-[32px] px-2.5 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white text-[11px] font-bold inline-flex items-center gap-1"
          >
            <ClipboardList className="w-3 h-3 text-[#C9A227]" />
            <span>Report Card</span>
          </button>
          {st.parent_status === 'no_code' ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGenerateParentCode(st)}
              className="min-h-[32px] px-2.5 rounded-lg bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <KeyRound className="w-3 h-3" />
              )}
              <span>Generate Parent Code</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmResetParentCode(st)}
                className="min-h-[32px] px-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RotateCcw className="w-3 h-3" />
                )}
                <span>Reset Parent Code</span>
              </button>
              {st.parent_status === 'code_ready' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmRevokeParentCode(st)}
                  className="min-h-[32px] px-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <ShieldOff className="w-3 h-3" />
                  <span>Revoke</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  // Shared modals helper
  const renderSharedModals = () => (
    <>
      {showStudentForm && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveStudent}
            className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-3 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                {editingStudent ? 'Edit Student' : 'Add Student'}
              </h3>
              <button
                type="button"
                disabled={savingStudent}
                onClick={() => setShowStudentForm(false)}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Class *
              </label>
              <select
                required
                value={studentClassId}
                onChange={(e) => setStudentClassId(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
              >
                <option value="">Select class...</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Student Name *
              </label>
              <input
                type="text"
                required
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Roll Number
              </label>
              <input
                type="text"
                value={studentRoll}
                onChange={(e) => setStudentRoll(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Parent Name
              </label>
              <input
                type="text"
                value={parentName}
                onChange={(e) => setParentName(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Parent Phone
              </label>
              <input
                type="tel"
                value={parentPhone}
                onChange={(e) => setParentPhone(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={savingStudent}
                onClick={() => setShowStudentForm(false)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingStudent}
                className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold disabled:opacity-50"
              >
                {savingStudent ? 'Saving...' : editingStudent ? 'Save Changes' : 'Add Student'}
              </button>
            </div>
          </form>
        </div>
      )}

      {movingStudent && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleMoveStudent}
            className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4"
          >
            <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
              Move {movingStudent.name}
            </h3>
            <select
              value={targetClassId}
              onChange={(e) => setTargetClassId(e.target.value)}
              required
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
            >
              <option value="">Select destination class...</option>
              {classes
                .filter((c) => c.id !== movingStudent.class_id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={movingBusy}
                onClick={() => setMovingStudent(null)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={movingBusy || !targetClassId}
                className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold disabled:opacity-50"
              >
                {movingBusy ? 'Moving...' : 'Move Student'}
              </button>
            </div>
          </form>
        </div>
      )}

      {revealParentCode && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#1A1A1A] rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4 text-center">
            <div className="w-11 h-11 rounded-2xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center mx-auto">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                Parent Code Ready
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Share this code with the parent of <strong>{revealParentCode.studentName}</strong>.
                Copy it now — it is shown only once.
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-[#0A0A0A] border border-[#C9A227] font-mono text-2xl font-bold tracking-widest text-[#1D0410] dark:text-[#C9A227]">
              {revealParentCode.code}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleCopyParentCode(revealParentCode.code)}
                className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5"
              >
                {copiedCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
              </button>
              <button
                type="button"
                onClick={() => setRevealParentCode(null)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      <HeadConfirmDialog
        open={Boolean(confirmResetParentCode)}
        title="Reset parent code?"
        description={`Revoke the existing parent code for ${confirmResetParentCode?.name || 'this student'} and generate a new one?`}
        confirmLabel="Reset Code"
        danger
        onConfirm={() => void handleResetParentCode()}
        onCancel={() => setConfirmResetParentCode(null)}
      />

      <HeadConfirmDialog
        open={Boolean(confirmRevokeParentCode)}
        title="Revoke parent code?"
        description={`Revoke the unused parent code for ${confirmRevokeParentCode?.name || 'this student'}?`}
        confirmLabel="Revoke"
        danger
        onConfirm={() => void handleRevokeParentCode()}
        onCancel={() => setConfirmRevokeParentCode(null)}
      />

      {confirmDeleteStudent && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-3.5 max-h-[90vh] overflow-y-auto">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto sm:hidden" />
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                Remove {confirmDeleteStudent.name}?
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Checking linked fee challans so paid records are never lost.
              </p>
            </div>

            {removeChallansLoading ? (
              <div className="py-4 flex items-center justify-center gap-2 text-xs text-neutral-500">
                <Loader2 className="w-4 h-4 animate-spin text-[#C9A227]" />
                <span>Checking fee challans...</span>
              </div>
            ) : (
              <>
                {removeChallansError && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span className="break-words">{removeChallansError}</span>
                  </div>
                )}

                {removePaidChallans.length > 0 && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-xs space-y-1">
                    <p className="font-bold">
                      {removePaidChallans.length} paid fee challan
                      {removePaidChallans.length === 1 ? '' : 's'} found — cannot delete
                    </p>
                    <p className="leading-relaxed">
                      Paid records are permanently kept for accounting. Archive this student instead
                      to hide them from active classes while preserving history.
                    </p>
                  </div>
                )}

                {removePaidChallans.length === 0 && removeUnpaidChallans.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs space-y-1.5">
                    <p className="font-bold">
                      {removeUnpaidChallans.length} unpaid fee challan
                      {removeUnpaidChallans.length === 1 ? '' : 's'} exist (Total:{' '}
                      {removeUnpaidChallans
                        .reduce((sum, c) => sum + (c.total ?? c.amount), 0)
                        .toLocaleString()}
                      )
                    </p>
                    <p className="leading-relaxed">
                      {removeUnpaidChallans
                        .map((c) => c.challan_no || c.month || 'Challan')
                        .slice(0, 4)
                        .join(', ')}
                      {removeUnpaidChallans.length > 4
                        ? ` +${removeUnpaidChallans.length - 4} more`
                        : ''}
                    </p>
                    <p className="leading-relaxed opacity-90">
                      Archive keeps challans intact, or void unpaid challan(s) and remove the
                      student.
                    </p>
                  </div>
                )}

                {removePaidChallans.length === 0 &&
                  removeUnpaidChallans.length === 0 &&
                  !removeChallansError && (
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                      No fee challans found for {confirmDeleteStudent.name}. You can remove them or
                      archive to keep attendance history.
                    </p>
                  )}
              </>
            )}

            {removeStudentError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span className="break-words min-w-0 leading-snug">{removeStudentError}</span>
              </div>
            )}

            <div className="space-y-2 pt-1">
              {removePaidChallans.length === 0 && removeUnpaidChallans.length > 0 && !removeVoidNotDeployed && (
                <button
                  type="button"
                  disabled={deletingStudent || removeChallansLoading}
                  onClick={() => void handleVoidUnpaidAndRemoveStudent()}
                  className="w-full min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {removeBusyMode === 'void_remove' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {removeBusyMode === 'void_remove'
                      ? 'Voiding & removing...'
                      : `Void ${removeUnpaidChallans.length} Unpaid Challan${
                          removeUnpaidChallans.length === 1 ? '' : 's'
                        } & Remove`}
                  </span>
                </button>
              )}

              {removePaidChallans.length === 0 && removeUnpaidChallans.length === 0 && (
                <button
                  type="button"
                  disabled={deletingStudent || removeChallansLoading}
                  onClick={() => void handleConfirmDeleteStudent()}
                  className="w-full min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {removeBusyMode === 'remove' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{removeBusyMode === 'remove' ? 'Removing...' : 'Remove Student'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={deletingStudent || removeChallansLoading}
                onClick={() => void handleArchiveStudent()}
                className="w-full min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {removeBusyMode === 'archive' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {removeBusyMode === 'archive'
                    ? 'Archiving...'
                    : removeVoidNotDeployed
                      ? 'Archive Student Instead'
                      : 'Archive Student (Keep History)'}
                </span>
              </button>

              <button
                type="button"
                disabled={deletingStudent}
                onClick={closeRemoveStudentModal}
                className="w-full min-h-[42px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {reportCardStudent && (
        <StudentDetailModal
          open={Boolean(reportCardStudent)}
          mode="head"
          student={{
            id: reportCardStudent.id,
            name: reportCardStudent.name,
            rollNo: reportCardStudent.roll_no ?? null,
            className:
              reportCardStudent.class_name ||
              classNameMap[reportCardStudent.class_id] ||
              selectedClass?.name ||
              '',
            parentName: reportCardStudent.parent_name,
            parentPhone: reportCardStudent.parent_phone,
            parentStatusLabel: parentStatusBadge(getEffectiveStudent(reportCardStudent)).label,
            feeStatus: reportCardStudent.fee_status ?? null,
            isActive: reportCardStudent.is_active,
          }}
          schoolTimezone={session.schoolTimezone}
          headSession={session}
          initialTab={studentDetailInitialTab}
          onClose={() => setReportCardStudent(null)}
        />
      )}
    </>
  );

  // Class Drilldown View
  if (selectedClass) {
    return (
      <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedClass(null)}
            className="w-10 h-10 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white flex items-center justify-center shrink-0"
            aria-label="Back to classes"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
              {selectedClass.name}
            </h2>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {loadingStudents
                ? 'Loading…'
                : `${students.length} ${students.length === 1 ? 'student' : 'students'}`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => openAddStudent(selectedClass.id)}
            className="min-h-[40px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center gap-1 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Student</span>
          </button>
        </div>

        {/* Read-only Student Attendance by Class + Date */}
        <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm overflow-hidden">
          <button
            type="button"
            onClick={() => setShowRosterAtt((v) => !v)}
            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-2">
              <CalendarCheck className="w-4 h-4 text-[#C9A227]" />
              <span className="text-xs font-bold text-[#1D0410] dark:text-white">
                Class Attendance by Date (Read-Only)
              </span>
            </div>
            {showRosterAtt ? (
              <ChevronUp className="w-4 h-4 text-neutral-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-neutral-400" />
            )}
          </button>

          {showRosterAtt && (
            <div className="px-3.5 pb-3.5 pt-1 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value || getTodayIso())}
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => void loadClassAttendanceRoster(selectedClass.id, attDate)}
                  aria-label="Refresh roster attendance"
                  className="w-9 h-9 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${attLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {attLoading ? (
                <p className="text-xs text-neutral-500 py-3 text-center">Loading attendance...</p>
              ) : attError ? (
                <HeadErrorState
                  message={attError}
                  notDeployed={attNotDeployed}
                  onRetry={() => void loadClassAttendanceRoster(selectedClass.id, attDate)}
                />
              ) : attRoster ? (
                <>
                  <div className="grid grid-cols-4 gap-1.5 text-center">
                    <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30">
                      <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                        {attRoster.present_count}
                      </p>
                      <p className="text-[9px] text-emerald-800 dark:text-emerald-200">Present</p>
                    </div>
                    <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/30">
                      <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                        {attRoster.absent_count}
                      </p>
                      <p className="text-[9px] text-rose-800 dark:text-rose-200">Absent</p>
                    </div>
                    <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30">
                      <p className="text-xs font-bold text-amber-700 dark:text-amber-300">
                        {attRoster.late_count}
                      </p>
                      <p className="text-[9px] text-amber-800 dark:text-amber-200">Late</p>
                    </div>
                    <div className="p-2 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A]">
                      <p className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
                        {Math.max(
                          attRoster.unmarked_count,
                          students.length -
                            attRoster.present_count -
                            attRoster.absent_count -
                            attRoster.late_count,
                          0
                        )}
                      </p>
                      <p className="text-[9px] text-neutral-600 dark:text-neutral-400">Not marked</p>
                    </div>
                  </div>
                  {attRoster.students.length > 0 && (
                    <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs max-h-48 overflow-y-auto">
                      {attRoster.students.map((row) => (
                        <div
                          key={row.student_id}
                          className="py-1.5 flex items-center justify-between gap-2"
                        >
                          <span className="truncate text-[#1D0410] dark:text-white">
                            {row.roll_no ? `#${row.roll_no} ` : ''}
                            {row.student_name}
                          </span>
                          <span className="text-[10px] font-bold uppercase text-neutral-500 shrink-0">
                            {row.status === 'unmarked' ? 'Not marked' : row.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="Search students by name or class…"
              className="w-full min-h-[42px] h-10 pl-9 pr-9 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 border border-neutral-300 dark:border-neutral-700 text-xs"
            />
            {studentSearch && (
              <button
                type="button"
                onClick={() => setStudentSearch('')}
                aria-label="Clear search"
                className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 absolute right-2 top-1/2 -translate-y-1/2"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 text-right">
            Showing {filteredStudents.length} of {students.length}
          </p>
        </div>

        {loadingStudents ? (
          <HeadLoadingState label="Loading students..." />
        ) : studentsError ? (
          <HeadErrorState
            message={studentsError}
            notDeployed={studentsNotDeployed}
            onRetry={() => void loadStudents(selectedClass.id)}
          />
        ) : filteredStudents.length === 0 ? (
          <HeadEmptyState
            icon={Users}
            title={
              students.length === 0
                ? 'No students yet'
                : `No results for "${studentSearch.trim()}"`
            }
            subtitle={
              students.length === 0
                ? 'Tap + Student to add a student to this class.'
                : 'Try a different search.'
            }
          />
        ) : (
          <div className="space-y-2">{filteredStudents.map((st) => renderStudentCard(st, false))}</div>
        )}

        {renderSharedModals()}
      </div>
    );
  }

  // Top-level Classes / All Students toggle
  return (
    <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3.5">
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setViewMode('classes')}
          className={`min-h-[38px] rounded-xl text-xs font-bold border ${
            viewMode === 'classes'
              ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
              : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
          }`}
        >
          Classes
        </button>
        <button
          type="button"
          onClick={() => setViewMode('students')}
          className={`min-h-[38px] rounded-xl text-xs font-bold border ${
            viewMode === 'students'
              ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
              : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
          }`}
        >
          All Students
        </button>
      </div>

      {viewMode === 'students' ? (
        <>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openAddStudent()}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>Add Student</span>
            </button>
            <button
              type="button"
              onClick={() => void loadAllStudents()}
              disabled={loadingAllStudents}
              aria-label="Refresh students"
              className="w-11 h-11 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${loadingAllStudents ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={allStudentSearch}
                onChange={(e) => setAllStudentSearch(e.target.value)}
                placeholder="Search students by name or class…"
                className="w-full min-h-[42px] h-10 pl-9 pr-9 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 border border-neutral-300 dark:border-neutral-700 text-xs"
              />
              {allStudentSearch && (
                <button
                  type="button"
                  onClick={() => setAllStudentSearch('')}
                  aria-label="Clear search"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 absolute right-2 top-1/2 -translate-y-1/2"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <select
                value={allStudentClassFilter}
                onChange={(e) => setAllStudentClassFilter(e.target.value)}
                aria-label="Filter students by class"
                className="min-h-[36px] px-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white"
              >
                <option value="">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                Showing {filteredAllStudents.length} of {allStudents.length}
              </p>
            </div>
          </div>

          {loadingAllStudents ? (
            <HeadLoadingState label="Loading students..." />
          ) : allStudentsError ? (
            <HeadErrorState
              message={allStudentsError}
              notDeployed={allStudentsNotDeployed}
              onRetry={() => void loadAllStudents()}
            />
          ) : filteredAllStudents.length === 0 ? (
            <HeadEmptyState
              icon={Users}
              title={
                allStudents.length === 0
                  ? 'No students yet'
                  : allStudentSearch.trim()
                    ? `No results for "${allStudentSearch.trim()}"`
                    : 'No matching students'
              }
              subtitle="Add a student or try a different search."
            />
          ) : (
            <div className="space-y-2">
              {filteredAllStudents.map((st) => renderStudentCard(st, true))}
            </div>
          )}

          {renderSharedModals()}
        </>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openAddClass}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Class</span>
            </button>
            <button
              type="button"
              onClick={() => void loadClasses(true)}
              disabled={loadingClasses || refreshing}
              aria-label="Refresh classes"
              className="w-11 h-11 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white flex items-center justify-center shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={classSearch}
                onChange={(e) => setClassSearch(e.target.value)}
                placeholder="Search classes by name or head teacher…"
                className="w-full min-h-[42px] h-10 pl-9 pr-9 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 border border-neutral-300 dark:border-neutral-700 text-xs"
              />
              {classSearch && (
                <button
                  type="button"
                  onClick={() => setClassSearch('')}
                  aria-label="Clear search"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 absolute right-2 top-1/2 -translate-y-1/2"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 text-right">
              Showing {filteredClasses.length} of {classes.length}
            </p>
          </div>

          {loadingClasses ? (
            <HeadLoadingState label="Loading classes..." />
          ) : classesError ? (
            <HeadErrorState
              message={classesError}
              notDeployed={classesNotDeployed}
              onRetry={() => void loadClasses(true)}
            />
          ) : filteredClasses.length === 0 ? (
            <HeadEmptyState
              icon={BookOpen}
              title={
                classes.length === 0
                  ? 'No classes yet'
                  : `No results for "${classSearch.trim()}"`
              }
              subtitle={
                classes.length === 0
                  ? 'Tap Add Class to create your first class.'
                  : 'Try a different search.'
              }
            />
          ) : (
            <div className="space-y-2.5">
              {filteredClasses.map((cls) => (
                <div
                  key={cls.id}
                  className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm p-2 flex items-center gap-2"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenClass(cls)}
                    className="flex-1 min-w-0 p-2 text-left flex items-center gap-3 rounded-xl hover:bg-neutral-50 dark:hover:bg-[#262626]"
                  >
                    <div className="w-10 h-10 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
                      <BookOpen className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                        {cls.name}
                      </p>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                        {`${cls.student_count} ${cls.student_count === 1 ? 'student' : 'students'}`}
                        {cls.head_teacher_name ? ` · ${cls.head_teacher_name}` : ''}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                  </button>
                  <div className="flex flex-col gap-1 shrink-0 pr-1">
                    <button
                      type="button"
                      onClick={() => openEditClass(cls)}
                      aria-label={`Edit ${cls.name}`}
                      className="w-8 h-8 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteClassError(null);
                        setConfirmDeleteClass(cls);
                      }}
                      aria-label={`Delete ${cls.name}`}
                      className="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Add / Edit Class Modal */}
          {showClassForm && (
            <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
              <form
                onSubmit={handleSaveClass}
                className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                    {editingClass ? 'Edit Class' : 'Add Class'}
                  </h3>
                  <button
                    type="button"
                    disabled={savingClass}
                    onClick={() => setShowClassForm(false)}
                    aria-label="Close"
                    className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                    Class Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                    placeholder="e.g. Class 1"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                    Class Teacher (optional)
                  </label>
                  <select
                    value={headTeacherId}
                    onChange={(e) => setHeadTeacherId(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
                  >
                    <option value="">None</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingClass}
                    onClick={() => setShowClassForm(false)}
                    className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingClass}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold disabled:opacity-50"
                  >
                    {savingClass ? 'Saving...' : editingClass ? 'Save Changes' : 'Add Class'}
                  </button>
                </div>
              </form>
            </div>
          )}

          <HeadConfirmDialog
            open={Boolean(confirmDeleteClass)}
            title="Delete class?"
            description={`Delete "${confirmDeleteClass?.name || 'this class'}"? Make sure students are moved first.`}
            confirmLabel="Delete"
            danger
            loading={deletingClass}
            error={deleteClassError}
            onConfirm={() => void handleConfirmDeleteClass()}
            onCancel={() => {
              setDeleteClassError(null);
              setConfirmDeleteClass(null);
            }}
          />
        </>
      )}
    </div>
  );
};
