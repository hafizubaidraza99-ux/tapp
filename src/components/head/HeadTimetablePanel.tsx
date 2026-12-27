import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  CalendarDays,
  RefreshCw,
  Save,
  Copy,
  RotateCcw,
  Loader2,
  X,
} from 'lucide-react';
import {
  HeadClassItem,
  HeadCoverEntry,
  HeadPaperGridCell,
  HeadPaperTimetableData,
  HeadPeriodTiming,
  HeadSession,
  HeadSubjectItem,
  HeadTeacherItem,
  HeadTeacherSubjectItem,
  HeadTimetableEntry,
} from '../../types';
import {
  buildDefaultPeriods,
  getHeadClasses,
  getHeadPaperTimetable,
  getHeadPeriods,
  getHeadSubjects,
  getHeadTeachers,
  getHeadTeacherSubjects,
  getHeadTimetable,
  getHeadTimetableEditor,
  peekHeadClassesCache,
  peekHeadSubjectsCache,
  peekHeadTeachersCache,
  peekHeadTimetableCache,
  saveHeadPaperTimetable,
  saveHeadPeriods,
  saveHeadTimetableDay,
  setHeadCover,
} from '../../services/headService';
import {
  getTodayIso,
  HeadEmptyState,
  HeadErrorState,
  HeadLoadingState,
  ToastMessage,
} from './HeadUI';
import { isWorkingDayOnDate } from '../../utils/workingDays';

interface HeadTimetablePanelProps {
  session: HeadSession;
  onToast: (type: ToastMessage['type'], text: string) => void;
}

type TimetableMode = 'today' | 'week' | 'timings' | 'editor' | 'paper';

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EDITOR_DAYS = [
  { weekday: 1, label: 'Mon' },
  { weekday: 2, label: 'Tue' },
  { weekday: 3, label: 'Wed' },
  { weekday: 4, label: 'Thu' },
  { weekday: 5, label: 'Fri' },
  { weekday: 6, label: 'Sat' },
  { weekday: 7, label: 'Sun' },
];

export const HeadTimetablePanel: React.FC<HeadTimetablePanelProps> = ({
  session,
  onToast,
}) => {
  const initialClasses = peekHeadClassesCache(session);
  const initialTeachers = peekHeadTeachersCache(session);
  const initialSubjects = peekHeadSubjectsCache(session);
  const initialTodayTT = peekHeadTimetableCache(session, 'today', getTodayIso());

  const [mode, setMode] = useState<TimetableMode>('today');
  const [classes, setClasses] = useState<HeadClassItem[]>(initialClasses || []);
  const [teachers, setTeachers] = useState<HeadTeacherItem[]>(initialTeachers || []);
  const [subjects, setSubjects] = useState<HeadSubjectItem[]>(initialSubjects || []);

  // Today / Week view
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIso());
  const [usingWeeklyFallback, setUsingWeeklyFallback] = useState<boolean>(false);
  const [entries, setEntries] = useState<HeadTimetableEntry[]>(initialTodayTT?.entries || []);
  const [covers, setCovers] = useState<HeadCoverEntry[]>(initialTodayTT?.covers || []);
  const [loadingView, setLoadingView] = useState<boolean>(!initialTodayTT);
  const [viewError, setViewError] = useState<string | null>(null);
  const [viewNotDeployed, setViewNotDeployed] = useState<boolean>(false);
  const [coverBusyKey, setCoverBusyKey] = useState<string | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [coverErrorEntryId, setCoverErrorEntryId] = useState<string | null>(null);

  // Period Timings
  const [periodCount, setPeriodCount] = useState<number>(6);
  const [periods, setPeriods] = useState<HeadPeriodTiming[]>(() => buildDefaultPeriods(6));
  const [loadingPeriods, setLoadingPeriods] = useState<boolean>(false);
  const [periodsError, setPeriodsError] = useState<string | null>(null);
  const [periodsNotDeployed, setPeriodsNotDeployed] = useState<boolean>(false);
  const [savingPeriods, setSavingPeriods] = useState<boolean>(false);

  // Timetable Editor
  const [editorClassId, setEditorClassId] = useState<string>('');
  const [editorWeekday, setEditorWeekday] = useState<number>(1);
  const [classAssignments, setClassAssignments] = useState<HeadTeacherSubjectItem[]>([]);
  const [editorSlots, setEditorSlots] = useState<Record<number, string>>({}); // period_number -> `${subject_id}::${teacher_id}`
  const [loadingEditor, setLoadingEditor] = useState<boolean>(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorNotDeployed, setEditorNotDeployed] = useState<boolean>(false);
  const [savingEditor, setSavingEditor] = useState<boolean>(false);
  const [showCopyModal, setShowCopyModal] = useState<boolean>(false);
  const [copyTargets, setCopyTargets] = useState<number[]>([]);
  const [copying, setCopying] = useState<boolean>(false);

  // Paper Timetable
  const [paperDate, setPaperDate] = useState<string>(getTodayIso());
  const [paperData, setPaperData] = useState<HeadPaperTimetableData | null>(null);
  const [paperOffIds, setPaperOffIds] = useState<string[]>([]);
  const [paperGrid, setPaperGrid] = useState<Record<string, string>>({}); // `${classId}:${period}` -> teacher_id
  const [paperDefaultGrid, setPaperDefaultGrid] = useState<Record<string, string>>({});
  const [loadingPaper, setLoadingPaper] = useState<boolean>(false);
  const [paperError, setPaperError] = useState<string | null>(null);
  const [paperNotDeployed, setPaperNotDeployed] = useState<boolean>(false);
  const [savingPaper, setSavingPaper] = useState<boolean>(false);

  const loadRefs = useCallback(async () => {
    const [cRes, tRes, sRes] = await Promise.all([
      getHeadClasses(session),
      getHeadTeachers(session),
      getHeadSubjects(session),
    ]);
    if (cRes.ok && cRes.data) {
      setClasses(cRes.data);
      setEditorClassId((prev) => prev || cRes.data?.[0]?.id || '');
    }
    if (tRes.ok && tRes.data) {
      setTeachers(tRes.data);
    }
    if (sRes.ok && sRes.data) {
      setSubjects(sRes.data);
    }
  }, [session]);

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

  const loadTodayOrWeek = useCallback(async () => {
    if (mode !== 'today' && mode !== 'week') return;
    const targetDate = mode === 'today' ? selectedDate || getTodayIso() : getTodayIso();
    const cached = peekHeadTimetableCache(session, mode, targetDate);
    if (cached && cached.entries.length > 0) {
      setEntries(cached.entries);
      setCovers(cached.covers);
      setUsingWeeklyFallback(false);
      setLoadingView(false);
    } else {
      setLoadingView(true);
    }
    setViewError(null);
    setViewNotDeployed(false);
    const res = await getHeadTimetable(session, mode, targetDate);
    if (res.ok && res.data) {
      if (mode === 'today' && res.data.entries.length === 0) {
        const weekRes = await getHeadTimetable(session, 'week', targetDate);
        const teacherByName = new Map<string, HeadTeacherItem>();
        teachers.forEach((t) => {
          teacherByName.set(t.name.trim().toLowerCase(), t);
        });
        if (weekRes.ok && weekRes.data && weekRes.data.entries.length > 0) {
          const dayEntries = weekRes.data.entries
            .filter((entry) => {
              const weekdayOk =
                entry.weekday !== null && entry.weekday !== undefined
                  ? isWorkingDayOnDate(entry.weekday, targetDate)
                  : entry.date
                    ? entry.date.slice(0, 10) === targetDate || isWorkingDayOnDate(entry.date, targetDate)
                    : false;
              if (!weekdayOk) return false;
              if (entry.teacher_name) {
                const matchedTeacher = teacherByName.get(entry.teacher_name.trim().toLowerCase());
                if (
                  matchedTeacher?.working_days &&
                  !isWorkingDayOnDate(matchedTeacher.working_days, targetDate)
                ) {
                  return false;
                }
              }
              return true;
            })
            .map((entry) => ({
              ...entry,
              date: targetDate,
            }));
          setEntries(dayEntries);
          setCovers(res.data.covers);
          setUsingWeeklyFallback(dayEntries.length > 0);
        } else {
          setEntries([]);
          setCovers(res.data.covers);
          setUsingWeeklyFallback(false);
        }
      } else {
        setEntries(res.data.entries);
        setCovers(res.data.covers);
        setUsingWeeklyFallback(false);
      }
    } else if (!cached) {
      setEntries([]);
      setCovers([]);
      setUsingWeeklyFallback(false);
      setViewNotDeployed(Boolean(res.notDeployed));
      setViewError(res.error || 'Could not load timetable.');
    }
    setLoadingView(false);
  }, [session, mode, selectedDate, teachers]);

  const loadPeriods = useCallback(async () => {
    setLoadingPeriods(true);
    setPeriodsError(null);
    setPeriodsNotDeployed(false);
    const res = await getHeadPeriods(session);
    if (res.ok && res.data) {
      if (res.data.length > 0) {
        setPeriods(res.data);
        setPeriodCount(res.data.length);
      } else {
        const defs = buildDefaultPeriods(6);
        setPeriods(defs);
        setPeriodCount(6);
      }
    } else {
      setPeriodsNotDeployed(Boolean(res.notDeployed));
      setPeriodsError(res.error || 'Could not load period timings.');
    }
    setLoadingPeriods(false);
  }, [session]);

  const loadEditor = useCallback(async () => {
    if (!editorClassId) return;
    setLoadingEditor(true);
    setEditorError(null);
    setEditorNotDeployed(false);
    const [pRes, aRes, eRes] = await Promise.all([
      getHeadPeriods(session),
      getHeadTeacherSubjects(session, editorClassId),
      getHeadTimetableEditor(session, editorClassId, editorWeekday),
    ]);
    if (pRes.ok && pRes.data && pRes.data.length > 0) {
      setPeriods(pRes.data);
      setPeriodCount(pRes.data.length);
    }
    if (aRes.ok && aRes.data) {
      setClassAssignments(aRes.data);
    } else {
      setClassAssignments([]);
    }
    if (eRes.ok && eRes.data) {
      const next: Record<number, string> = {};
      eRes.data.forEach((s) => {
        if (s.subject_id && s.teacher_id) {
          next[s.period_number] = `${s.subject_id}::${s.teacher_id}`;
        }
      });
      setEditorSlots(next);
    } else {
      setEditorSlots({});
      setEditorNotDeployed(Boolean(eRes.notDeployed));
      setEditorError(eRes.error || 'Could not load timetable editor.');
    }
    setLoadingEditor(false);
  }, [session, editorClassId, editorWeekday]);

  const loadPaper = useCallback(async () => {
    setLoadingPaper(true);
    setPaperError(null);
    setPaperNotDeployed(false);
    const res = await getHeadPaperTimetable(session, paperDate);
    if (res.ok && res.data) {
      setPaperData(res.data);
      setPaperOffIds(res.data.class_off_ids);
      const g: Record<string, string> = {};
      res.data.entries.forEach((c) => {
        if (c.teacher_id) g[`${c.class_id}:${c.period_number}`] = c.teacher_id;
      });
      setPaperGrid(g);
      const dg: Record<string, string> = {};
      res.data.default_entries.forEach((c) => {
        if (c.teacher_id) dg[`${c.class_id}:${c.period_number}`] = c.teacher_id;
      });
      setPaperDefaultGrid(dg);
    } else {
      setPaperData(null);
      setPaperNotDeployed(Boolean(res.notDeployed));
      setPaperError(res.error || 'Could not load paper timetable.');
    }
    setLoadingPaper(false);
  }, [session, paperDate]);

  useEffect(() => {
    void loadRefs();
  }, [loadRefs]);

  useEffect(() => {
    if (mode === 'today' || mode === 'week') void loadTodayOrWeek();
    if (mode === 'timings') void loadPeriods();
    if (mode === 'editor') void loadEditor();
    if (mode === 'paper') void loadPaper();
  }, [mode, loadTodayOrWeek, loadPeriods, loadEditor, loadPaper]);

  // Covers stat cards for Today view
  const coverStats = useMemo(() => {
    const total = entries.length;
    const covered = entries.filter((e) => Boolean(e.covering_teacher_name) || e.is_cover).length;
    const uncovered = entries.filter((e) => !e.teacher_name && !e.covering_teacher_name).length;
    const normal = Math.max(0, total - covered - uncovered);
    return { total, normal, covered, uncovered };
  }, [entries]);

  const handleSetCover = async (entry: HeadTimetableEntry, value: string) => {
    const classId =
      entry.class_id ||
      classes.find((c) => c.name.trim().toLowerCase() === entry.class_name.trim().toLowerCase())?.id ||
      '';
    if (!classId || entry.period_no <= 0) {
      const msg = 'Missing class or period information for cover.';
      setCoverError(msg);
      setCoverErrorEntryId(entry.id);
      onToast('error', msg);
      return;
    }
    const key = `${classId}:${entry.period_no}`;
    const isRevert = value === '__revert__';
    const isUncovered = value === '__none__';
    const isClear = isRevert || isUncovered;
    const nextCoverTeacherId = isClear ? null : value;
    const nextCoverName = isClear
      ? null
      : teachers.find((t) => t.id === value)?.name || 'Cover Teacher';
    const originalTeacherId =
      (entry.teacher_name &&
        teachers.find(
          (t) => t.name.trim().toLowerCase() === entry.teacher_name.trim().toLowerCase()
        )?.id) ||
      classes.find((c) => c.id === classId)?.head_teacher_id ||
      null;
    setCoverBusyKey(key);
    setCoverError(null);
    setCoverErrorEntryId(null);
    try {
      const res = await setHeadCover(session, {
        date: entry.date || selectedDate || getTodayIso(),
        class_id: classId,
        period_number: entry.period_no,
        cover_teacher_id: nextCoverTeacherId,
        original_teacher_id: originalTeacherId,
        status: isRevert ? 'original' : isUncovered ? 'uncovered' : 'covered',
        action: isRevert ? 'revert' : isUncovered ? 'uncovered' : 'set',
      });
      if (res.ok) {
        setEntries((prev) =>
          prev.map((row) =>
            row.id === entry.id
              ? {
                  ...row,
                  covering_teacher_name: nextCoverName,
                  is_cover: !isClear,
                }
              : row
          )
        );
        await loadTodayOrWeek();
        onToast(
          'success',
          isRevert
            ? 'Reverted to original teacher.'
            : isUncovered
              ? 'Period marked uncovered.'
              : `Cover assigned to ${nextCoverName}.`
        );
      } else {
        const errMsg = res.notDeployed
          ? 'Cover endpoint (head_set_cover) is not deployed on server yet.'
          : res.error || 'Could not save cover arrangement.';
        setCoverError(errMsg);
        setCoverErrorEntryId(entry.id);
        onToast('error', errMsg);
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Could not save cover arrangement.';
      setCoverError(errMsg);
      setCoverErrorEntryId(entry.id);
      onToast('error', errMsg);
    } finally {
      setCoverBusyKey(null);
    }
  };

  // Period timings handlers
  const handleChangePeriodCount = (count: number) => {
    const safe = Math.min(12, Math.max(1, Math.round(count)));
    setPeriodCount(safe);
    setPeriods((prev) => {
      if (prev.length >= safe) return prev.slice(0, safe);
      const defs = buildDefaultPeriods(safe);
      return defs.map((d, i) => prev[i] ?? d);
    });
  };

  const handleSavePeriods = async () => {
    if (savingPeriods) return;
    setSavingPeriods(true);
    const res = await saveHeadPeriods(session, periods);
    setSavingPeriods(false);
    if (res.ok) {
      onToast('success', 'Period timings saved.');
    } else {
      onToast(
        'error',
        res.notDeployed
          ? 'Period timings endpoint is not deployed on server yet.'
          : res.error || 'Could not save period timings.'
      );
    }
  };

  // Editor handlers
  const buildEditorEntries = () =>
    periods.map((p) => {
      const val = editorSlots[p.period_number] || '';
      if (!val || !val.includes('::')) {
        return { period_number: p.period_number, subject_id: null, teacher_id: null };
      }
      const [subject_id, teacher_id] = val.split('::');
      return { period_number: p.period_number, subject_id, teacher_id };
    });

  const handleSaveEditorDay = async () => {
    if (!editorClassId || savingEditor) return;
    setSavingEditor(true);
    const res = await saveHeadTimetableDay(session, {
      class_id: editorClassId,
      weekday: editorWeekday,
      entries: buildEditorEntries(),
    });
    setSavingEditor(false);
    if (res.ok) {
      onToast('success', 'Weekday schedule saved.');
    } else {
      onToast(
        'error',
        res.notDeployed
          ? 'Timetable editor save endpoint is not deployed on server yet.'
          : res.error || 'Could not save weekday schedule.'
      );
    }
  };

  const handleCopyDay = async () => {
    if (!editorClassId || copyTargets.length === 0 || copying) return;
    setCopying(true);
    const dayEntries = buildEditorEntries();
    const results = await Promise.all(
      copyTargets.map((wd) =>
        saveHeadTimetableDay(session, {
          class_id: editorClassId,
          weekday: wd,
          entries: dayEntries,
        })
      )
    );
    setCopying(false);
    setShowCopyModal(false);
    const firstErr = results.find((r) => !r.ok);
    if (!firstErr) {
      onToast('success', `Copied schedule to ${copyTargets.length} day(s).`);
    } else {
      onToast(
        'error',
        firstErr.notDeployed
          ? 'Timetable editor save endpoint is not deployed on server yet.'
          : firstErr.error || 'Could not copy schedule to some days.'
      );
    }
    setCopyTargets([]);
  };

  // Paper save
  const handleSavePaper = async () => {
    if (savingPaper) return;
    const periodMax = Math.min(4, Math.max(1, paperData?.paper_periods ?? 2));
    const gridEntries: HeadPaperGridCell[] = [];
    const defaultEntries: HeadPaperGridCell[] = [];
    classes.forEach((cls) => {
      for (let p = 1; p <= periodMax; p += 1) {
        const key = `${cls.id}:${p}`;
        gridEntries.push({
          class_id: cls.id,
          period_number: p,
          teacher_id: paperGrid[key] || null,
        });
        if (paperData && !paperData.paper_system_generated) {
          defaultEntries.push({
            class_id: cls.id,
            period_number: p,
            teacher_id: paperDefaultGrid[key] || null,
          });
        }
      }
    });
    setSavingPaper(true);
    const res = await saveHeadPaperTimetable(session, {
      date: paperDate,
      class_off_ids: paperOffIds,
      entries: gridEntries,
      ...(paperData && !paperData.paper_system_generated
        ? { default_entries: defaultEntries }
        : {}),
    });
    setSavingPaper(false);
    if (res.ok) {
      onToast('success', 'Paper timetable saved.');
    } else {
      onToast(
        'error',
        res.notDeployed
          ? 'Paper timetable endpoint is not deployed on server yet.'
          : res.error || 'Could not save paper timetable.'
      );
    }
  };

  const paperPeriodsCount = Math.min(4, Math.max(1, paperData?.paper_periods ?? 2));

  return (
    <div className="space-y-3.5">
      {/* Mode Switcher */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { key: 'today', label: 'Today' },
            { key: 'week', label: 'Week' },
            { key: 'timings', label: 'Timings' },
            { key: 'editor', label: 'Editor' },
            { key: 'paper', label: 'Paper' },
          ] as { key: TimetableMode; label: string }[]
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setMode(tab.key)}
            className={`min-h-[36px] px-3.5 rounded-xl text-xs font-bold border whitespace-nowrap shrink-0 ${
              mode === tab.key
                ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TODAY / WEEK VIEW */}
      {(mode === 'today' || mode === 'week') && (
        <>
          {mode === 'today' && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Schedule &amp; Arrangements Date
              </span>
              <div className="flex items-center gap-1.5">
                {selectedDate !== getTodayIso() && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(getTodayIso())}
                    className="px-2 py-1 rounded-lg bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-[#1D0410] dark:text-[#C9A227]"
                  >
                    Today
                  </button>
                )}
                <input
                  type="date"
                  aria-label="Schedule date"
                  value={selectedDate}
                  onChange={(e) => {
                    if (e.target.value) setSelectedDate(e.target.value);
                  }}
                  className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white"
                />
              </div>
            </div>
          )}

          {loadingView ? (
            <HeadLoadingState label="Loading timetable..." />
          ) : viewError ? (
            <HeadErrorState
              message={viewError}
              notDeployed={viewNotDeployed}
              onRetry={() => void loadTodayOrWeek()}
            />
          ) : entries.length === 0 && covers.length === 0 ? (
            <HeadEmptyState
              icon={CalendarDays}
              title={
                mode === 'today'
                  ? `No timetable entries for ${selectedDate}`
                  : 'No timetable entries for this week'
              }
              subtitle="Use Editor to configure periods and schedules."
            />
          ) : (
            <div className="space-y-3">
              {mode === 'today' && usingWeeklyFallback && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                  Daily rows not yet generated for {selectedDate} — showing weekly <span className="font-mono">period_timetable</span> schedule.
                </div>
              )}

              {mode === 'today' && (
                <div className="grid grid-cols-4 gap-1.5 text-center">
                  <div className="p-2 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800">
                    <p className="text-sm font-bold text-[#1D0410] dark:text-white tabular-nums">
                      {coverStats.total}
                    </p>
                    <p className="text-[9px] font-semibold text-neutral-500">Total</p>
                  </div>
                  <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                    <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      {coverStats.normal}
                    </p>
                    <p className="text-[9px] font-semibold text-emerald-800 dark:text-emerald-200">
                      Normal
                    </p>
                  </div>
                  <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                    <p className="text-sm font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                      {coverStats.covered}
                    </p>
                    <p className="text-[9px] font-semibold text-amber-800 dark:text-amber-200">
                      Covered
                    </p>
                  </div>
                  <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800">
                    <p className="text-sm font-bold text-rose-700 dark:text-rose-300 tabular-nums">
                      {coverStats.uncovered}
                    </p>
                    <p className="text-[9px] font-semibold text-rose-800 dark:text-rose-200">
                      Uncovered
                    </p>
                  </div>
                </div>
              )}

              {covers.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#C9A227] px-1">
                    Cover Arrangements
                  </h3>
                  {covers.map((cv) => (
                    <div
                      key={cv.id}
                      className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 text-xs space-y-0.5"
                    >
                      <p className="font-bold text-[#1D0410] dark:text-white">
                        {[cv.period_no > 0 ? `P${cv.period_no}` : '', cv.class_name]
                          .filter(Boolean)
                          .join(' · ') || 'Cover Lesson'}
                        {cv.subject_name ? ` — ${cv.subject_name}` : ''}
                      </p>
                      <p className="text-neutral-700 dark:text-neutral-200">
                        {cv.original_teacher_name}
                        {cv.original_teacher_name && cv.covering_teacher_name ? ' → ' : ''}
                        {cv.covering_teacher_name && <strong>{cv.covering_teacher_name}</strong>}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {coverError && mode === 'today' && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start justify-between gap-2">
                  <span className="break-words min-w-0">{coverError}</span>
                  <button
                    type="button"
                    onClick={() => setCoverError(null)}
                    aria-label="Dismiss cover error"
                    className="shrink-0 p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-900/40"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="space-y-2">
                {entries.map((entry) => {
                  const headingBase = [
                    entry.period_no > 0 ? `P${entry.period_no}` : '',
                    entry.class_name,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  const heading = headingBase
                    ? !entry.teacher_name && entry.subject_name
                      ? `${headingBase} — ${entry.subject_name}`
                      : headingBase
                    : entry.subject_name || 'Scheduled Period';
                  const teacherLine = entry.teacher_name
                    ? [
                        entry.teacher_name,
                        entry.subject_name,
                        entry.covering_teacher_name
                          ? `Cover: ${entry.covering_teacher_name}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : [
                        'Teacher not assigned',
                        entry.covering_teacher_name
                          ? `Cover: ${entry.covering_teacher_name}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ');
                  const dayLabel =
                    typeof entry.weekday === 'number' && WEEKDAY_NAMES[entry.weekday]
                      ? WEEKDAY_NAMES[entry.weekday]
                      : entry.date || '';
                  const timeLabel = entry.start_time
                    ? `${entry.start_time.slice(0, 5)}${
                        entry.end_time ? `-${entry.end_time.slice(0, 5)}` : ''
                      }`
                    : entry.end_time
                      ? entry.end_time.slice(0, 5)
                      : 'Time not set';
                  const hasTime = Boolean(entry.start_time || entry.end_time);
                  const entryClassId =
                    entry.class_id || classes.find((c) => c.name === entry.class_name)?.id || '';
                  const isBusy = coverBusyKey === `${entryClassId}:${entry.period_no}`;

                  return (
                    <div
                      key={entry.id}
                      className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                            {heading}
                          </p>
                          <p
                            className={`text-[11px] truncate mt-0.5 ${
                              entry.teacher_name
                                ? 'text-neutral-600 dark:text-neutral-300 font-medium'
                                : 'text-neutral-400 dark:text-neutral-500 italic'
                            }`}
                          >
                            {teacherLine}
                          </p>
                        </div>
                        <div className="text-right text-[10px] font-mono shrink-0">
                          {dayLabel && (
                            <p className="font-semibold text-[#C9A227]">{dayLabel}</p>
                          )}
                          <p
                            className={
                              hasTime
                                ? 'text-neutral-500 dark:text-neutral-400'
                                : 'text-neutral-400 dark:text-neutral-500 italic'
                            }
                          >
                            {timeLabel}
                          </p>
                        </div>
                      </div>

                      {mode === 'today' && teachers.length > 0 && entry.period_no > 0 && (
                        <div className="flex items-center gap-2 pt-1.5 border-t border-neutral-100 dark:border-neutral-800">
                          <span className="text-[10px] font-semibold text-neutral-500 shrink-0">
                            Cover:
                          </span>
                          <select
                            disabled={isBusy}
                            value=""
                            onChange={(e) => {
                              if (e.target.value) void handleSetCover(entry, e.target.value);
                            }}
                            aria-label={`Set cover for ${heading}`}
                            className="flex-1 min-h-[34px] px-2 rounded-lg bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-[11px] text-[#1D0410] dark:text-white"
                          >
                            <option value="">
                              {entry.covering_teacher_name
                                ? `Covered by ${entry.covering_teacher_name}`
                                : 'Select cover action...'}
                            </option>
                            <option value="__revert__">Original / Revert</option>
                            <option value="__none__">Uncovered / None</option>
                            {(() => {
                              const activeDateIso = selectedDate || getTodayIso();
                              const activeTeachers = teachers
                                .filter((t) => t.is_active !== false)
                                .slice()
                                .sort((a, b) => {
                                  const aWorks = isWorkingDayOnDate(a.working_days, activeDateIso) ? 0 : 1;
                                  const bWorks = isWorkingDayOnDate(b.working_days, activeDateIso) ? 0 : 1;
                                  return aWorks !== bWorks
                                    ? aWorks - bWorks
                                    : a.name.localeCompare(b.name);
                                });
                              return activeTeachers.map((t) => {
                                const worksOnDate = isWorkingDayOnDate(t.working_days, activeDateIso);
                                return (
                                  <option key={t.id} value={t.id}>
                                    {worksOnDate ? t.name : `${t.name} (Off on ${activeDateIso})`}
                                  </option>
                                );
                              });
                            })()}
                          </select>
                          {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C9A227]" />}
                        </div>
                      )}
                      {coverError && coverErrorEntryId === entry.id && mode === 'today' && (
                        <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg px-2.5 py-1.5 break-words">
                          {coverError}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* PERIOD TIMINGS */}
      {mode === 'timings' && (
        <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-3">
          {loadingPeriods ? (
            <HeadLoadingState label="Loading period timings..." />
          ) : (
            <>
              {periodsError && (
                <HeadErrorState
                  message={periodsError}
                  notDeployed={periodsNotDeployed}
                  onRetry={() => void loadPeriods()}
                />
              )}

              <div className="flex items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <label className="text-[11px] font-semibold text-neutral-500">
                    Number of Periods (1–12)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={periodCount}
                    onChange={(e) => handleChangePeriodCount(Number(e.target.value) || 1)}
                    className="w-24 min-h-[38px] px-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-mono text-[#1D0410] dark:text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setPeriods(buildDefaultPeriods(periodCount))}
                  className="min-h-[38px] px-3 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset 45m from 08:00</span>
                </button>
              </div>

              <div className="space-y-2">
                {periods.map((p, idx) => (
                  <div key={p.period_number} className="grid grid-cols-5 gap-2 items-center">
                    <span className="text-xs font-bold font-mono text-[#1D0410] dark:text-[#C9A227]">
                      P{p.period_number}
                    </span>
                    <input
                      type="time"
                      value={p.start_time}
                      onChange={(e) =>
                        setPeriods((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, start_time: e.target.value } : row
                          )
                        )
                      }
                      className="col-span-2 min-h-[38px] px-2 rounded-lg bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                    />
                    <input
                      type="time"
                      value={p.end_time}
                      onChange={(e) =>
                        setPeriods((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, end_time: e.target.value } : row
                          )
                        )
                      }
                      className="col-span-2 min-h-[38px] px-2 rounded-lg bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                    />
                  </div>
                ))}
              </div>

              <button
                type="button"
                disabled={savingPeriods}
                onClick={() => void handleSavePeriods()}
                className="w-full min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {savingPeriods ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{savingPeriods ? 'Saving...' : 'Save Period Timings'}</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* TIMETABLE EDITOR */}
      {mode === 'editor' && (
        <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <select
              value={editorClassId}
              onChange={(e) => setEditorClassId(e.target.value)}
              aria-label="Select class"
              className="flex-1 min-h-[40px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadEditor()}
              aria-label="Reload editor"
              className="w-10 h-10 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1">
            {EDITOR_DAYS.map((d) => (
              <button
                key={d.weekday}
                type="button"
                onClick={() => setEditorWeekday(d.weekday)}
                className={`min-h-[34px] rounded-lg text-[10px] font-bold border ${
                  editorWeekday === d.weekday
                    ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                    : 'bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-500 border-neutral-300 dark:border-neutral-700'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>

          {editorError && (
            <HeadErrorState
              message={editorError}
              notDeployed={editorNotDeployed}
              onRetry={() => void loadEditor()}
            />
          )}

          {loadingEditor ? (
            <HeadLoadingState label="Loading schedule..." />
          ) : (
            <div className="space-y-2">
              {periods.map((p) => (
                <div key={p.period_number} className="flex items-center gap-2">
                  <span className="w-8 text-xs font-mono font-bold text-[#1D0410] dark:text-[#C9A227] shrink-0">
                    P{p.period_number}
                  </span>
                  <select
                    value={editorSlots[p.period_number] || ''}
                    onChange={(e) =>
                      setEditorSlots((prev) => ({
                        ...prev,
                        [p.period_number]: e.target.value,
                      }))
                    }
                    className="flex-1 min-h-[40px] px-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                  >
                    <option value="">Free / none</option>
                    {classAssignments.map((a) => (
                      <option key={a.id} value={`${a.subject_id}::${a.teacher_id}`}>
                        {a.subject_name || subjectNameMap[a.subject_id] || 'Unknown Subject'} —{' '}
                        {a.teacher_name || teacherNameMap[a.teacher_id] || 'Unknown Teacher'}
                      </option>
                    ))}
                  </select>
                </div>
              ))}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setCopyTargets([]);
                    setShowCopyModal(true);
                  }}
                  className="min-h-[42px] px-3 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Day</span>
                </button>
                <button
                  type="button"
                  disabled={savingEditor || !editorClassId}
                  onClick={() => void handleSaveEditorDay()}
                  className="flex-1 min-h-[42px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {savingEditor ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{savingEditor ? 'Saving...' : 'Save Weekday'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PAPER TIMETABLE */}
      {mode === 'paper' && (
        <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-3.5">
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={paperDate}
              onChange={(e) => setPaperDate(e.target.value || getTodayIso())}
              className="flex-1 min-h-[40px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
            />
            <button
              type="button"
              onClick={() => void loadPaper()}
              aria-label="Reload paper timetable"
              className="w-10 h-10 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          {loadingPaper ? (
            <HeadLoadingState label="Loading paper timetable..." />
          ) : (
            <>
              {paperError && (
                <HeadErrorState
                  message={paperError}
                  notDeployed={paperNotDeployed}
                  onRetry={() => void loadPaper()}
                />
              )}

              {/* Classes off checkboxes */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-[#1D0410] dark:text-white">
                  Classes Off (Exam Day)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {classes.map((cls) => {
                    const checked = paperOffIds.includes(cls.id);
                    return (
                      <label
                        key={cls.id}
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          checked
                            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200'
                            : 'bg-neutral-50 dark:bg-[#0A0A0A] border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setPaperOffIds((prev) =>
                              e.target.checked
                                ? [...prev, cls.id]
                                : prev.filter((id) => id !== cls.id)
                            )
                          }
                          className="accent-rose-600"
                        />
                        <span>{cls.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Exam Duty Grid Class x Period */}
              <div className="space-y-2 overflow-x-auto">
                <p className="text-[11px] font-bold text-[#1D0410] dark:text-white">
                  Exam Duty Grid ({paperPeriodsCount} period{paperPeriodsCount > 1 ? 's' : ''})
                </p>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="text-neutral-500">
                      <th className="text-left py-1 pr-2 font-semibold">Class</th>
                      {Array.from({ length: paperPeriodsCount }).map((_, idx) => (
                        <th key={idx} className="text-center py-1 px-1 font-mono font-semibold">
                          P{idx + 1}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {classes.map((cls) => (
                      <tr key={cls.id}>
                        <td className="py-1.5 pr-2 font-semibold text-[#1D0410] dark:text-white whitespace-nowrap">
                          {cls.name}
                        </td>
                        {Array.from({ length: paperPeriodsCount }).map((_, idx) => {
                          const p = idx + 1;
                          const key = `${cls.id}:${p}`;
                          return (
                            <td key={key} className="py-1.5 px-1">
                              <select
                                disabled={paperOffIds.includes(cls.id)}
                                value={paperGrid[key] || ''}
                                onChange={(e) =>
                                  setPaperGrid((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                                className="w-full min-w-[90px] min-h-[34px] px-1.5 rounded-lg bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-[11px] text-[#1D0410] dark:text-white disabled:opacity-40"
                              >
                                <option value="">None</option>
                                {teachers.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Default paper grid when paper_system_generated = false */}
              {paperData && !paperData.paper_system_generated && (
                <div className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800 overflow-x-auto">
                  <p className="text-[11px] font-bold text-[#C9A227]">
                    Default Paper Grid (Manual Mode)
                  </p>
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="text-neutral-500">
                        <th className="text-left py-1 pr-2 font-semibold">Class</th>
                        {Array.from({ length: paperPeriodsCount }).map((_, idx) => (
                          <th key={idx} className="text-center py-1 px-1 font-mono font-semibold">
                            P{idx + 1}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                      {classes.map((cls) => (
                        <tr key={cls.id}>
                          <td className="py-1.5 pr-2 font-semibold text-[#1D0410] dark:text-white whitespace-nowrap">
                            {cls.name}
                          </td>
                          {Array.from({ length: paperPeriodsCount }).map((_, idx) => {
                            const p = idx + 1;
                            const key = `${cls.id}:${p}`;
                            return (
                              <td key={key} className="py-1.5 px-1">
                                <select
                                  value={paperDefaultGrid[key] || ''}
                                  onChange={(e) =>
                                    setPaperDefaultGrid((prev) => ({
                                      ...prev,
                                      [key]: e.target.value,
                                    }))
                                  }
                                  className="w-full min-w-[90px] min-h-[34px] px-1.5 rounded-lg bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-[11px] text-[#1D0410] dark:text-white"
                                >
                                  <option value="">None</option>
                                  {teachers.map((t) => (
                                    <option key={t.id} value={t.id}>
                                      {t.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <button
                type="button"
                disabled={savingPaper}
                onClick={() => void handleSavePaper()}
                className="w-full min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {savingPaper ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{savingPaper ? 'Saving...' : 'Save Paper Timetable'}</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Copy weekday modal */}
      {showCopyModal && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                Copy Schedule to Days
              </h3>
              <button
                type="button"
                disabled={copying}
                onClick={() => setShowCopyModal(false)}
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {EDITOR_DAYS.filter((d) => d.weekday !== editorWeekday).map((d) => {
                const checked = copyTargets.includes(d.weekday);
                return (
                  <label
                    key={d.weekday}
                    className="p-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center gap-2 text-xs font-semibold cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setCopyTargets((prev) =>
                          e.target.checked
                            ? [...prev, d.weekday]
                            : prev.filter((w) => w !== d.weekday)
                        )
                      }
                      className="accent-[#1D0410] dark:accent-[#C9A227]"
                    />
                    <span>{d.label}</span>
                  </label>
                );
              })}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={copying}
                onClick={() => setShowCopyModal(false)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={copying || copyTargets.length === 0}
                onClick={() => void handleCopyDay()}
                className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold disabled:opacity-50"
              >
                {copying ? 'Copying...' : `Copy (${copyTargets.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
