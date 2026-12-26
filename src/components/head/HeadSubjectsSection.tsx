import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  BookOpen,
  Plus,
  Pencil,
  Trash2,
  Search,
  RefreshCw,
  X,
  UserCheck,
  Loader2,
} from 'lucide-react';
import {
  HeadClassItem,
  HeadSession,
  HeadSubjectItem,
  HeadTeacherItem,
  HeadTeacherSubjectItem,
} from '../../types';
import {
  assignHeadTeacherSubject,
  deleteHeadSubject,
  getHeadClasses,
  getHeadSubjects,
  getHeadTeachers,
  getHeadTeacherSubjects,
  removeHeadTeacherSubject,
  upsertHeadSubject,
} from '../../services/headService';
import {
  HeadConfirmDialog,
  HeadEmptyState,
  HeadErrorState,
  HeadLoadingState,
  ToastMessage,
} from './HeadUI';

interface HeadSubjectsSectionProps {
  session: HeadSession;
  onToast: (type: ToastMessage['type'], text: string) => void;
}

export const HeadSubjectsSection: React.FC<HeadSubjectsSectionProps> = ({
  session,
  onToast,
}) => {
  const [subjects, setSubjects] = useState<HeadSubjectItem[]>([]);
  const [classes, setClasses] = useState<HeadClassItem[]>([]);
  const [teachers, setTeachers] = useState<HeadTeacherItem[]>([]);
  const [assignments, setAssignments] = useState<HeadTeacherSubjectItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState<boolean>(false);

  const [search, setSearch] = useState<string>('');
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignNotDeployed, setAssignNotDeployed] = useState<boolean>(false);

  // Add / Edit Subject modal
  const [showForm, setShowForm] = useState<boolean>(false);
  const [editing, setEditing] = useState<HeadSubjectItem | null>(null);
  const [subjectName, setSubjectName] = useState<string>('');
  const [savingSubject, setSavingSubject] = useState<boolean>(false);
  const [confirmDeleteSubject, setConfirmDeleteSubject] = useState<HeadSubjectItem | null>(null);
  const [deletingSubject, setDeletingSubject] = useState<boolean>(false);

  // Who Teaches What form
  const [assignSubjectId, setAssignSubjectId] = useState<string>('');
  const [assignTeacherId, setAssignTeacherId] = useState<string>('');
  const [savingAssign, setSavingAssign] = useState<boolean>(false);
  const [confirmRemoveAssign, setConfirmRemoveAssign] = useState<HeadTeacherSubjectItem | null>(
    null
  );
  const [removingAssign, setRemovingAssign] = useState<boolean>(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotDeployed(false);
    const [sRes, cRes, tRes] = await Promise.all([
      getHeadSubjects(session),
      getHeadClasses(session),
      getHeadTeachers(session),
    ]);
    if (sRes.ok && sRes.data) {
      setSubjects(sRes.data);
    } else {
      setSubjects([]);
      setNotDeployed(Boolean(sRes.notDeployed));
      setError(sRes.error || 'Could not load subjects.');
    }
    if (cRes.ok && cRes.data) {
      setClasses(cRes.data);
      setSelectedClassId((prev) => prev || cRes.data?.[0]?.id || '');
    }
    if (tRes.ok && tRes.data) {
      setTeachers(tRes.data);
    }
    setLoading(false);
  }, [session]);

  const loadAssignments = useCallback(
    async (classId: string) => {
      if (!classId) {
        setAssignments([]);
        return;
      }
      setAssignError(null);
      setAssignNotDeployed(false);
      const res = await getHeadTeacherSubjects(session, classId);
      if (res.ok && res.data) {
        setAssignments(res.data);
      } else {
        setAssignments([]);
        setAssignNotDeployed(Boolean(res.notDeployed));
        setAssignError(res.error || 'Could not load assignments.');
      }
    },
    [session]
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (selectedClassId) void loadAssignments(selectedClassId);
  }, [selectedClassId, loadAssignments]);

  const filteredSubjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return subjects;
    return subjects.filter((s) => s.name.toLowerCase().includes(q));
  }, [subjects, search]);

  const subjectNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    subjects.forEach((s) => {
      map[s.id] = s.name;
    });
    return map;
  }, [subjects]);

  const teacherNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    teachers.forEach((t) => {
      map[t.id] = t.name;
    });
    return map;
  }, [teachers]);

  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectName.trim() || savingSubject) return;
    setSavingSubject(true);
    const res = await upsertHeadSubject(session, {
      ...(editing ? { id: editing.id } : {}),
      name: subjectName.trim(),
    });
    setSavingSubject(false);
    if (res.ok) {
      await loadAll();
      setSavingSubject(false);
      setShowForm(false);
      onToast('success', editing ? 'Subject updated.' : 'Subject added.');
    } else {
      setSavingSubject(false);
      onToast(
        'error',
        res.notDeployed
          ? 'Subjects endpoint is not deployed on server yet.'
          : res.error || 'Could not save subject.'
      );
    }
  };

  const handleConfirmDeleteSubject = async () => {
    if (!confirmDeleteSubject || deletingSubject) return;
    setDeletingSubject(true);
    const deletedName = confirmDeleteSubject.name;
    const res = await deleteHeadSubject(session, confirmDeleteSubject.id);
    if (res.ok) {
      await loadAll();
      setDeletingSubject(false);
      setConfirmDeleteSubject(null);
      onToast('success', `Deleted "${deletedName}".`);
    } else {
      setDeletingSubject(false);
      setConfirmDeleteSubject(null);
      onToast(
        'error',
        res.notDeployed
          ? 'Delete subject endpoint is not deployed on server yet.'
          : res.error || 'Could not delete subject.'
      );
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClassId || !assignSubjectId || !assignTeacherId || savingAssign) return;
    setSavingAssign(true);
    const res = await assignHeadTeacherSubject(session, {
      class_id: selectedClassId,
      subject_id: assignSubjectId,
      teacher_id: assignTeacherId,
    });
    if (res.ok) {
      await loadAssignments(selectedClassId);
      setSavingAssign(false);
      setAssignSubjectId('');
      setAssignTeacherId('');
      onToast('success', 'Teacher assigned to subject.');
    } else {
      setSavingAssign(false);
      onToast(
        'error',
        res.notDeployed
          ? 'Assign teacher endpoint is not deployed on server yet.'
          : res.error || 'Could not assign teacher.'
      );
    }
  };

  const handleRemoveAssignment = async () => {
    if (!confirmRemoveAssign || removingAssign) return;
    setRemovingAssign(true);
    const res = await removeHeadTeacherSubject(session, confirmRemoveAssign.id);
    if (res.ok) {
      await loadAssignments(selectedClassId);
      setRemovingAssign(false);
      setConfirmRemoveAssign(null);
      onToast('success', 'Assignment removed.');
    } else {
      setRemovingAssign(false);
      setConfirmRemoveAssign(null);
      onToast(
        'error',
        res.notDeployed
          ? 'Remove assignment endpoint is not deployed on server yet.'
          : res.error || 'Could not remove assignment.'
      );
    }
  };

  if (loading) return <HeadLoadingState label="Loading subjects..." />;

  return (
    <div className="space-y-4">
      {/* Subjects List */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setSubjectName('');
              setShowForm(true);
            }}
            className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Add Subject</span>
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            aria-label="Refresh subjects"
            className="w-10 h-10 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search subjects..."
              className="w-full min-h-[40px] pl-9 pr-9 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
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
            Showing {filteredSubjects.length} of {subjects.length}
          </p>
        </div>

        {error ? (
          <HeadErrorState message={error} notDeployed={notDeployed} onRetry={() => void loadAll()} />
        ) : filteredSubjects.length === 0 ? (
          <HeadEmptyState
            icon={BookOpen}
            title={
              subjects.length === 0
                ? 'No subjects yet'
                : `No results for "${search.trim()}"`
            }
            subtitle="Add subjects to assign teachers per class."
          />
        ) : (
          <div className="space-y-2">
            {filteredSubjects.map((s) => (
              <div
                key={s.id}
                className="px-3.5 py-2.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 shadow-sm"
              >
                <span className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                  {s.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(s);
                      setSubjectName(s.name);
                      setShowForm(true);
                    }}
                    aria-label={`Edit ${s.name}`}
                    className="w-8 h-8 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteSubject(s)}
                    aria-label={`Delete ${s.name}`}
                    className="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Who Teaches What */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-[#C9A227]" />
          <h3 className="text-sm font-bold text-[#1D0410] dark:text-white">Who Teaches What</h3>
        </div>

        <select
          value={selectedClassId}
          onChange={(e) => setSelectedClassId(e.target.value)}
          aria-label="Select class"
          className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white"
        >
          {classes.length === 0 ? (
            <option value="">No classes available</option>
          ) : (
            classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))
          )}
        </select>

        {assignError && (
          <HeadErrorState
            message={assignError}
            notDeployed={assignNotDeployed}
            onRetry={() => void loadAssignments(selectedClassId)}
          />
        )}

        <form onSubmit={handleAssign} className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <select
              value={assignSubjectId}
              onChange={(e) => setAssignSubjectId(e.target.value)}
              required
              aria-label="Select subject"
              className="min-h-[40px] px-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            >
              <option value="">Subject...</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={assignTeacherId}
              onChange={(e) => setAssignTeacherId(e.target.value)}
              required
              aria-label="Select teacher"
              className="min-h-[40px] px-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            >
              <option value="">Teacher...</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={!selectedClassId || !assignSubjectId || !assignTeacherId || savingAssign}
            className="w-full min-h-[40px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {savingAssign ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            <span>Assign Teacher</span>
          </button>
        </form>

        <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {assignments.length === 0 ? (
            <p className="text-xs text-neutral-500 dark:text-neutral-400 py-2 text-center">
              No subject assignments for this class yet.
            </p>
          ) : (
            assignments.map((a) => (
              <div key={a.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-[#1D0410] dark:text-white truncate">
                    {a.subject_name || subjectNameMap[a.subject_id] || 'Subject'}
                  </p>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                    {a.teacher_name || teacherNameMap[a.teacher_id] || 'Teacher'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveAssign(a)}
                  aria-label="Remove assignment"
                  className="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Subject Modal */}
      {showForm && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveSubject}
            className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                {editing ? 'Edit Subject' : 'Add Subject'}
              </h3>
              <button
                type="button"
                disabled={savingSubject}
                onClick={() => setShowForm(false)}
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={subjectName}
              onChange={(e) => setSubjectName(e.target.value)}
              placeholder="e.g. Mathematics"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={savingSubject}
                onClick={() => setShowForm(false)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingSubject}
                className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold disabled:opacity-50"
              >
                {savingSubject ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      <HeadConfirmDialog
        open={Boolean(confirmDeleteSubject)}
        title="Delete subject?"
        description={`Delete "${confirmDeleteSubject?.name || 'this subject'}"? Existing timetable references may be affected.`}
        confirmLabel="Delete"
        danger
        loading={deletingSubject}
        onConfirm={() => void handleConfirmDeleteSubject()}
        onCancel={() => setConfirmDeleteSubject(null)}
      />

      <HeadConfirmDialog
        open={Boolean(confirmRemoveAssign)}
        title="Remove assignment?"
        description="Remove this teacher from teaching this subject in this class?"
        confirmLabel="Remove"
        danger
        loading={removingAssign}
        onConfirm={() => void handleRemoveAssignment()}
        onCancel={() => setConfirmRemoveAssign(null)}
      />
    </div>
  );
};
