import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Plus,
  Search,
  RefreshCw,
  GraduationCap,
  Pencil,
  Trash2,
  X,
  Phone,
  BookOpen,
  KeyRound,
  Copy,
  RotateCcw,
  ShieldOff,
  Check,
  Loader2,
} from 'lucide-react';
import { HeadClassItem, HeadSession, HeadTeacherItem } from '../../types';
import {
  clearLegacyTeacherCodeCache,
  deleteHeadTeacher,
  generateActivationCodePlaintext,
  generateHeadTeacherActivationCode,
  getHeadClasses,
  getHeadTeachers,
  getTeacherCodeStatuses,
  hashActivationCode,
  peekHeadClassesCache,
  peekHeadTeachersCache,
  revokeHeadTeacherActivationCode,
  setTeacherCodeStatus,
  upsertHeadClass,
  upsertHeadTeacher,
} from '../../services/headService';
import {
  HeadConfirmDialog,
  HeadEmptyState,
  HeadErrorState,
  HeadLoadingState,
  ToastMessage,
} from './HeadUI';

interface HeadTeachersTabProps {
  session: HeadSession;
  onToast: (type: ToastMessage['type'], text: string) => void;
  openAddTrigger?: number;
  onOpenAddHandled?: () => void;
}

const WEEKDAYS: { day: number; label: string }[] = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 7, label: 'Sun' },
];

function codeStatusBadge(status: HeadTeacherItem['activation_code_status']) {
  if (status === 'pin_set') {
    return {
      label: 'PIN set',
      className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
    };
  }
  if (status === 'code_ready') {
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

export const HeadTeachersTab: React.FC<HeadTeachersTabProps> = ({
  session,
  onToast,
  openAddTrigger,
  onOpenAddHandled,
}) => {
  const initialTeachers = peekHeadTeachersCache(session);
  const initialClasses = peekHeadClassesCache(session);

  const [teachers, setTeachers] = useState<HeadTeacherItem[]>(initialTeachers || []);
  const [classes, setClasses] = useState<HeadClassItem[]>(initialClasses || []);
  const [loading, setLoading] = useState<boolean>(!initialTeachers);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [classFilter, setClassFilter] = useState<string>('');

  // Status-only persistence across reloads (NO plaintext codes or hashes stored/displayed)
  const [sessionCodeStatuses, setSessionCodeStatuses] = useState<
    Record<string, 'code_ready' | 'no_code'>
  >(() => getTeacherCodeStatuses(session.schoolId));

  useEffect(() => {
    clearLegacyTeacherCodeCache(session.schoolId);
    setSessionCodeStatuses(getTeacherCodeStatuses(session.schoolId));
  }, [session.schoolId]);

  // Form modal
  const [showForm, setShowForm] = useState<boolean>(false);
  const [editing, setEditing] = useState<HeadTeacherItem | null>(null);
  const [name, setName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [subject, setSubject] = useState<string>('');
  const [classId, setClassId] = useState<string>('');
  const [isHeadTeacher, setIsHeadTeacher] = useState<boolean>(false);
  const [workingDays, setWorkingDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [saving, setSaving] = useState<boolean>(false);

  // Activation code modal / actions
  const [codeBusyId, setCodeBusyId] = useState<string | null>(null);
  const [revealModal, setRevealModal] = useState<{ teacherName: string; code: string } | null>(
    null
  );
  const [copiedOne, setCopiedOne] = useState<boolean>(false);
  const [confirmResetCode, setConfirmResetCode] = useState<HeadTeacherItem | null>(null);
  const [confirmRevokeCode, setConfirmRevokeCode] = useState<HeadTeacherItem | null>(null);

  // Confirm delete/deactivate
  const [confirmTarget, setConfirmTarget] = useState<HeadTeacherItem | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  const loadData = useCallback(
    async (manual = false) => {
      const cached = peekHeadTeachersCache(session);
      if (manual) {
        setRefreshing(true);
      } else if (cached) {
        setTeachers(cached);
        const cachedClasses = peekHeadClassesCache(session);
        if (cachedClasses) setClasses(cachedClasses);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setError(null);
      setNotDeployed(false);

      const force = manual;
      const [tRes, cRes] = await Promise.all([
        getHeadTeachers(session, { force }),
        getHeadClasses(session, { force }),
      ]);

      if (tRes.ok && tRes.data) {
        setTeachers(tRes.data);
        // If server confirms PIN set or code ready, drop redundant local status-only override
        tRes.data.forEach((t) => {
          if (t.activation_code_status === 'pin_set' || t.has_pin) {
            setTeacherCodeStatus(session.schoolId, t.id, null);
          } else if (t.activation_code_status === 'code_ready') {
            setTeacherCodeStatus(session.schoolId, t.id, null);
          }
        });
        setSessionCodeStatuses(getTeacherCodeStatuses(session.schoolId));
      } else if (!cached || manual) {
        setTeachers([]);
        setNotDeployed(Boolean(tRes.notDeployed));
        setError(tRes.error || 'Could not load teachers.');
      }

      if (cRes.ok && cRes.data) {
        setClasses(cRes.data);
      }

      setLoading(false);
      setRefreshing(false);
    },
    [session]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const headTeacherIdsFromClasses = useMemo(() => {
    const ids = new Set<string>();
    classes.forEach((c) => {
      if (c.head_teacher_id) ids.add(c.head_teacher_id);
    });
    return ids;
  }, [classes]);

  const getEffectiveCodeStatus = useCallback(
    (teacher: HeadTeacherItem): HeadTeacherItem['activation_code_status'] => {
      if (teacher.activation_code_status === 'pin_set' || teacher.has_pin) return 'pin_set';
      if (teacher.activation_code_status === 'code_ready') return 'code_ready';
      const override = sessionCodeStatuses[teacher.id];
      if (override === 'code_ready') return 'code_ready';
      if (override === 'no_code') return 'no_code';
      return teacher.activation_code_status;
    },
    [sessionCodeStatuses]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return teachers.filter((t) => {
      if (classFilter && t.class_id !== classFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.whatsapp_number.toLowerCase().includes(q) ||
        (t.subject_name || '').toLowerCase().includes(q) ||
        (t.class_name || '').toLowerCase().includes(q)
      );
    });
  }, [teachers, search, classFilter]);

  const openAdd = useCallback(() => {
    setEditing(null);
    setName('');
    setPhone('');
    setSubject('');
    setClassId(classes[0]?.id || '');
    setIsHeadTeacher(false);
    setWorkingDays([1, 2, 3, 4, 5]);
    setShowForm(true);
  }, [classes]);

  useEffect(() => {
    if (!openAddTrigger || loading) return;
    openAdd();
    onOpenAddHandled?.();
  }, [openAddTrigger, loading, openAdd, onOpenAddHandled]);

  const openEdit = (teacher: HeadTeacherItem) => {
    setEditing(teacher);
    setName(teacher.name);
    setPhone(teacher.whatsapp_number);
    setSubject(teacher.subject_name || '');
    setClassId(teacher.class_id || '');
    setIsHeadTeacher(teacher.is_head_teacher || headTeacherIdsFromClasses.has(teacher.id));
    setWorkingDays(
      teacher.working_days && teacher.working_days.length > 0
        ? [...teacher.working_days]
        : [1, 2, 3, 4, 5]
    );
    setShowForm(true);
  };

  const toggleWorkingDay = (day: number) => {
    setWorkingDays((prev) => {
      if (prev.includes(day)) {
        if (prev.length <= 1) return prev; // min 1 working day
        return prev.filter((d) => d !== day);
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanPhone = phone.trim();
    if (!cleanName || !cleanPhone || saving) {
      onToast('error', 'Please enter teacher name and phone number.');
      return;
    }
    if (!classId) {
      onToast('error', 'Please select an assigned class.');
      return;
    }
    if (workingDays.length === 0) {
      onToast('error', 'Select at least 1 working day.');
      return;
    }

    const normalizedPhone = cleanPhone.replace(/\s+/g, '').toLowerCase();
    const duplicate = teachers.find(
      (t) =>
        t.id !== editing?.id &&
        t.whatsapp_number.replace(/\s+/g, '').toLowerCase() === normalizedPhone
    );
    if (duplicate) {
      onToast('error', `Phone number already belongs to ${duplicate.name}.`);
      return;
    }

    setSaving(true);
    const res = await upsertHeadTeacher(session, {
      ...(editing ? { id: editing.id } : {}),
      name: cleanName,
      whatsapp_number: cleanPhone,
      subject_name: subject.trim() || undefined,
      is_head_teacher: isHeadTeacher,
      class_id: classId,
      working_days: workingDays,
      is_active: editing ? editing.is_active : true,
    });
    setSaving(false);

    if (res.ok) {
      const savedTeacherId = res.data?.id || editing?.id || '';
      const targetClass = classes.find((c) => c.id === classId);
      if (isHeadTeacher && savedTeacherId && targetClass && targetClass.head_teacher_id !== savedTeacherId) {
        await upsertHeadClass(session, {
          id: targetClass.id,
          name: targetClass.name,
          head_teacher_id: savedTeacherId,
        });
      } else if (!isHeadTeacher && editing?.id) {
        const prevHeadClass = classes.find((c) => c.head_teacher_id === editing.id);
        if (prevHeadClass) {
          await upsertHeadClass(session, {
            id: prevHeadClass.id,
            name: prevHeadClass.name,
            head_teacher_id: null,
          });
        }
      }
      await loadData(true);
      setShowForm(false);
      onToast('success', editing ? 'Teacher updated.' : 'Teacher added.');
    } else {
      onToast('error', res.error || 'Could not save teacher.');
    }
  };

  const handleGenerateCode = async (teacher: HeadTeacherItem) => {
    if (codeBusyId) return;
    setCodeBusyId(teacher.id);
    const plaintext = generateActivationCodePlaintext();
    const codeHash = await hashActivationCode(plaintext);
    const res = await generateHeadTeacherActivationCode(session, teacher.id, codeHash);

    if (res.ok) {
      setTeacherCodeStatus(session.schoolId, teacher.id, 'code_ready');
      setSessionCodeStatuses((prev) => ({ ...prev, [teacher.id]: 'code_ready' }));
      setTeachers((prev) =>
        prev.map((t) =>
          t.id === teacher.id && t.activation_code_status !== 'pin_set'
            ? { ...t, activation_code_status: 'code_ready' }
            : t
        )
      );
      await loadData(true);
      setCodeBusyId(null);
      setCopiedOne(false);
      setRevealModal({ teacherName: teacher.name, code: plaintext });
    } else {
      setCodeBusyId(null);
      onToast(
        'error',
        res.notDeployed
          ? 'Activation code endpoint is not deployed on server yet.'
          : res.error || 'Could not generate activation code.'
      );
    }
  };

  const handleResetCode = async () => {
    if (!confirmResetCode || codeBusyId) return;
    const teacher = confirmResetCode;
    setConfirmResetCode(null);
    setCodeBusyId(teacher.id);

    const revRes = await revokeHeadTeacherActivationCode(session, teacher.id);
    if (!revRes.ok && !revRes.notDeployed) {
      setCodeBusyId(null);
      onToast('error', revRes.error || 'Could not revoke previous code.');
      return;
    }
    if (revRes.notDeployed) {
      setCodeBusyId(null);
      onToast('error', 'Activation code revoke endpoint is not deployed on server yet.');
      return;
    }

    const plaintext = generateActivationCodePlaintext();
    const codeHash = await hashActivationCode(plaintext);
    const genRes = await generateHeadTeacherActivationCode(session, teacher.id, codeHash);

    if (genRes.ok) {
      setTeacherCodeStatus(session.schoolId, teacher.id, 'code_ready');
      setSessionCodeStatuses((prev) => ({ ...prev, [teacher.id]: 'code_ready' }));
      setTeachers((prev) =>
        prev.map((t) =>
          t.id === teacher.id ? { ...t, activation_code_status: 'code_ready', has_pin: false } : t
        )
      );
      await loadData(true);
      setCodeBusyId(null);
      setCopiedOne(false);
      setRevealModal({ teacherName: teacher.name, code: plaintext });
    } else {
      setCodeBusyId(null);
      onToast(
        'error',
        genRes.notDeployed
          ? 'Activation code endpoint is not deployed on server yet.'
          : genRes.error || 'Could not generate new activation code.'
      );
    }
  };

  const handleRevokeCode = async () => {
    if (!confirmRevokeCode || codeBusyId) return;
    const teacher = confirmRevokeCode;
    setConfirmRevokeCode(null);
    setCodeBusyId(teacher.id);

    const res = await revokeHeadTeacherActivationCode(session, teacher.id);

    if (res.ok) {
      setTeacherCodeStatus(session.schoolId, teacher.id, 'no_code');
      setSessionCodeStatuses((prev) => ({ ...prev, [teacher.id]: 'no_code' }));
      setTeachers((prev) =>
        prev.map((t) =>
          t.id === teacher.id && t.activation_code_status !== 'pin_set'
            ? { ...t, activation_code_status: 'no_code' }
            : t
        )
      );
      await loadData(true);
      setCodeBusyId(null);
      onToast('success', `Activation code revoked for ${teacher.name}.`);
    } else {
      setCodeBusyId(null);
      onToast(
        'error',
        res.notDeployed
          ? 'Activation code revoke endpoint is not deployed on server yet.'
          : res.error || 'Could not revoke activation code.'
      );
    }
  };

  const handleCopySingle = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedOne(true);
      onToast('success', 'Code copied.');
    } catch {
      onToast('error', 'Could not copy code.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmTarget || deleting) return;
    const target = confirmTarget;
    setDeleting(true);
    setDeactivateError(null);
    try {
      const delRes = await deleteHeadTeacher(session, target.id, true);

      // Verify actual server state after head_delete_teacher
      let verifyRes = await getHeadTeachers(session);
      if (verifyRes.ok && verifyRes.data) {
        setTeachers(verifyRes.data);
      }
      const afterDel = verifyRes.ok
        ? verifyRes.data?.find((t) => t.id === target.id)
        : undefined;
      const stillActive = afterDel ? afterDel.is_active !== false : !delRes.ok;

      if (!stillActive && delRes.ok) {
        setConfirmTarget(null);
        onToast('success', `${target.name} deactivated.`);
        return;
      }

      // Fallback: explicitly persist is_active: false via head_upsert_teacher with all fields
      const upsertRes = await upsertHeadTeacher(session, {
        id: target.id,
        name: target.name,
        whatsapp_number: target.whatsapp_number,
        subject_name: target.subject_name || undefined,
        is_head_teacher: target.is_head_teacher,
        class_id: target.class_id || classes[0]?.id || null,
        working_days:
          target.working_days && target.working_days.length > 0
            ? target.working_days
            : [1, 2, 3, 4, 5],
        is_active: false,
      });

      verifyRes = await getHeadTeachers(session);
      if (verifyRes.ok && verifyRes.data) {
        setTeachers(verifyRes.data);
      }
      const afterUpsert = verifyRes.ok
        ? verifyRes.data?.find((t) => t.id === target.id)
        : undefined;
      const confirmedInactive = afterUpsert
        ? afterUpsert.is_active === false
        : verifyRes.ok && upsertRes.ok;

      if (confirmedInactive) {
        setConfirmTarget(null);
        onToast('success', `${target.name} deactivated.`);
        return;
      }

      const reason =
        (!upsertRes.ok && upsertRes.error) ||
        (!delRes.ok && delRes.error) ||
        `${target.name} is still active after calling head_delete_teacher and head_upsert_teacher (is_active: false). Backend must update teachers.is_active = false.`;
      setDeactivateError(reason);
      onToast('error', reason);
    } catch (err: any) {
      const msg = err?.message || 'Could not deactivate teacher.';
      setDeactivateError(msg);
      onToast('error', msg);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={openAdd}
          className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98]"
        >
          <Plus className="w-4 h-4" />
          <span>Add Teacher</span>
        </button>
        <button
          type="button"
          onClick={() => void loadData(true)}
          disabled={loading || refreshing}
          aria-label="Refresh teachers"
          className="w-11 h-11 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white flex items-center justify-center shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Search & Class Filter */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search teachers by name, subject, phone, or class…"
            className="w-full min-h-[42px] h-10 pl-9 pr-9 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 border border-neutral-300 dark:border-neutral-700 text-xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:text-[#1D0410] dark:hover:text-white absolute right-2 top-1/2 -translate-y-1/2"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            aria-label="Filter by class"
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
            Showing {filtered.length} of {teachers.length}
          </p>
        </div>
      </div>

      {loading ? (
        <HeadLoadingState label="Loading teachers..." />
      ) : error ? (
        <HeadErrorState
          message={error}
          notDeployed={notDeployed}
          onRetry={() => void loadData(true)}
        />
      ) : filtered.length === 0 ? (
        <HeadEmptyState
          icon={GraduationCap}
          title={
            teachers.length === 0
              ? 'No teachers yet'
              : search.trim()
                ? `No results for "${search.trim()}"`
                : 'No matching teachers'
          }
          subtitle={
            teachers.length === 0
              ? 'Tap Add Teacher to register your school staff.'
              : 'Try a different search or class filter.'
          }
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((teacher) => {
            const effectiveStatus = getEffectiveCodeStatus(teacher);
            const badge = codeStatusBadge(effectiveStatus);
            const busy = codeBusyId === teacher.id;
            const isClassHead =
              teacher.is_head_teacher || headTeacherIdsFromClasses.has(teacher.id);
            return (
              <div
                key={teacher.id}
                className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                        {teacher.name}
                      </p>
                      {isClassHead && (
                        <span className="px-2 py-0.5 rounded-full bg-[#C9A227]/20 text-[#8F6F0F] dark:text-[#C9A227] text-[10px] font-bold">
                          Class Head
                        </span>
                      )}
                      {!teacher.is_active && (
                        <span className="px-2 py-0.5 rounded-full bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 text-[10px] font-bold">
                          Inactive
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-1">
                      <Phone className="w-3 h-3 shrink-0" />
                      <span className="truncate">{teacher.whatsapp_number || 'No phone'}</span>
                    </p>
                    {(teacher.subject_name || teacher.class_name) && (
                      <p className="text-xs text-neutral-600 dark:text-neutral-300 flex items-center gap-1">
                        <BookOpen className="w-3 h-3 shrink-0 text-[#C9A227]" />
                        <span className="truncate">
                          {[teacher.subject_name, teacher.class_name].filter(Boolean).join(' · ')}
                        </span>
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(teacher)}
                      aria-label={`Edit ${teacher.name}`}
                      className="w-9 h-9 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {teacher.is_active !== false && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeactivateError(null);
                          setConfirmTarget(teacher);
                        }}
                        aria-label={`Deactivate ${teacher.name}`}
                        className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Activation Code Actions */}
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  {effectiveStatus === 'no_code' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleGenerateCode(teacher)}
                      className="min-h-[34px] px-2.5 rounded-lg bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      {busy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <KeyRound className="w-3 h-3" />
                      )}
                      <span>Generate Code</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmResetCode(teacher)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        {busy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3 h-3" />
                        )}
                        <span>Reset Code</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRevokeCode(teacher)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <ShieldOff className="w-3 h-3" />
                        <span>Revoke</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Teacher Sheet */}
      {showForm && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSave}
            className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-3.5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                {editing ? 'Edit Teacher' : 'Add Teacher'}
              </h3>
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowForm(false)}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Full Name *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g. Ayesha Khan"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Phone / WhatsApp *
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                placeholder="+92 300 1234567"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Primary Subject
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Mathematics"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Assigned Class *
              </label>
              <select
                required
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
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

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
                Working Days (min 1)
              </label>
              <div className="grid grid-cols-7 gap-1">
                {WEEKDAYS.map((wd) => {
                  const active = workingDays.includes(wd.day);
                  return (
                    <button
                      key={wd.day}
                      type="button"
                      onClick={() => toggleWorkingDay(wd.day)}
                      className={`min-h-[38px] rounded-lg text-[10px] font-bold border transition-colors ${
                        active
                          ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                          : 'bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-500 dark:text-neutral-400 border-neutral-300 dark:border-neutral-700'
                      }`}
                    >
                      {wd.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex items-center gap-2.5 p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800">
              <input
                type="checkbox"
                checked={isHeadTeacher}
                onChange={(e) => setIsHeadTeacher(e.target.checked)}
                className="w-4 h-4 accent-[#1D0410] dark:accent-[#C9A227]"
              />
              <span className="text-xs font-semibold text-[#1D0410] dark:text-white">
                Assign as class head teacher
              </span>
            </label>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowForm(false)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold disabled:opacity-50"
              >
                {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Teacher'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Once-only Activation Code Reveal Modal */}
      {revealModal && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#1A1A1A] rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4 text-center">
            <div className="w-11 h-11 rounded-2xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center mx-auto">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                Activation Code Ready
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Share this code with <strong>{revealModal.teacherName}</strong>. Only a secure hash
                is stored on the server — save it now.
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-[#0A0A0A] border border-[#C9A227] font-mono text-2xl font-bold tracking-widest text-[#1D0410] dark:text-[#C9A227]">
              {revealModal.code}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleCopySingle(revealModal.code)}
                className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5"
              >
                {copiedOne ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedOne ? 'Copied' : 'Copy Code'}</span>
              </button>
              <button
                type="button"
                onClick={() => setRevealModal(null)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      <HeadConfirmDialog
        open={Boolean(confirmResetCode)}
        title="Reset activation code?"
        description={`Revoke ${confirmResetCode?.name || 'this teacher'}'s existing code and generate a new one? The old code will stop working immediately.`}
        confirmLabel="Reset Code"
        danger
        onConfirm={() => void handleResetCode()}
        onCancel={() => setConfirmResetCode(null)}
      />

      <HeadConfirmDialog
        open={Boolean(confirmRevokeCode)}
        title="Revoke activation code?"
        description={`Revoke ${confirmRevokeCode?.name || 'this teacher'}'s activation code?`}
        confirmLabel="Revoke"
        danger
        onConfirm={() => void handleRevokeCode()}
        onCancel={() => setConfirmRevokeCode(null)}
      />

      <HeadConfirmDialog
        open={Boolean(confirmTarget)}
        title="Deactivate teacher?"
        description={`Deactivate ${confirmTarget?.name || 'this teacher'}? They will no longer receive attendance messages.`}
        confirmLabel="Deactivate"
        danger
        loading={deleting}
        error={deactivateError}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          setDeactivateError(null);
          setConfirmTarget(null);
        }}
      />
    </div>
  );
};
