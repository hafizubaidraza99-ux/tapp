import { HeadSession, ParentSession, SavedAccount, TeacherSession, UserRole } from '../types';
import {
  clearRememberedTeacher,
  clearSession,
  getStoredSession,
  saveRememberedTeacher,
  saveSession,
} from './authService';
import {
  clearParentSession,
  clearRememberedParent,
  getStoredParentSession,
  saveParentSession,
  saveRememberedParent,
} from './parentService';
import {
  clearHeadSession,
  getStoredHeadSession,
  saveHeadSession,
} from './headService';
import { formatWorkingDaysLabel } from '../utils/workingDays';
import { getSavedSchoolName, isGenericSchoolName } from './schoolService';

function pickBestSchoolName(...candidates: Array<string | null | undefined>): string {
  for (const raw of candidates) {
    const trimmed = String(raw ?? '').trim();
    if (trimmed && !isGenericSchoolName(trimmed)) {
      return trimmed;
    }
  }
  return 'School';
}

const SAVED_ACCOUNTS_KEY = 'amelina_saved_accounts';
const ACTIVE_ACCOUNT_KEY = 'amelina_active_account_key';

export function getAccountKey(role: UserRole, id: string): string {
  return `${role}:${id}`;
}

export function fromTeacherSession(session: TeacherSession): SavedAccount {
  const normalizedWorkingDays = formatWorkingDaysLabel(session.workingDays);
  const resolvedSchoolName = pickBestSchoolName(
    session.schoolName,
    getSavedSchoolName(session.schoolId)
  );
  return {
    role: 'teacher',
    id: session.teacherId,
    pin: session.pin || '',
    name: session.teacherName || 'Teacher',
    schoolName: resolvedSchoolName,
    teacherSession: {
      ...session,
      schoolName: resolvedSchoolName,
      workingDays: normalizedWorkingDays,
    },
  };
}

export function fromParentSession(session: ParentSession): SavedAccount {
  const resolvedSchoolName = pickBestSchoolName(
    session.school_name,
    getSavedSchoolName(session.school_id)
  );
  return {
    role: 'parent',
    id: session.parent_id,
    pin: session.pin || '',
    name: session.phone || 'Parent',
    schoolName: resolvedSchoolName,
    parentSession: {
      ...session,
      school_name: resolvedSchoolName,
    },
  };
}

export function fromHeadSession(session: HeadSession): SavedAccount {
  const resolvedSchoolName = pickBestSchoolName(
    session.schoolName,
    getSavedSchoolName(session.schoolId)
  );
  return {
    role: 'head',
    id: session.headId,
    pin: '',
    name: session.name || session.email || 'Principal',
    schoolName: resolvedSchoolName,
    headSession: {
      headId: session.headId,
      email: session.email,
      name: session.name,
      schoolId: session.schoolId,
      schoolName: resolvedSchoolName,
      schoolTimezone: session.schoolTimezone,
      accessToken: session.accessToken,
      ...(session.expiresAt ? { expiresAt: session.expiresAt } : {}),
      loginTime: session.loginTime,
    },
  };
}

export function toHeadSession(account: SavedAccount): HeadSession | null {
  if (!account.headSession?.accessToken || !account.headSession?.schoolId) {
    return null;
  }
  return {
    ...account.headSession,
    headId: account.id,
    name: account.name || account.headSession.name || 'Principal',
    schoolName: pickBestSchoolName(
      account.schoolName,
      account.headSession.schoolName,
      getSavedSchoolName(account.headSession.schoolId)
    ),
  };
}

export function toTeacherSession(account: SavedAccount): TeacherSession {
  if (account.teacherSession) {
    return {
      ...account.teacherSession,
      teacherId: account.id,
      teacherName: account.name || account.teacherSession.teacherName || 'Teacher',
      schoolName: pickBestSchoolName(
        account.schoolName,
        account.teacherSession.schoolName,
        getSavedSchoolName(account.teacherSession.schoolId)
      ),
      pin: account.pin || account.teacherSession.pin,
      workingDays: formatWorkingDaysLabel(account.teacherSession.workingDays),
    };
  }
  return {
    teacherId: account.id,
    teacherName: account.name || 'Teacher',
    whatsappNumber: '',
    schoolId: '',
    schoolName: pickBestSchoolName(account.schoolName),
    schoolTimezone: 'UTC',
    isHeadTeacher: false,
    loginTime: new Date().toISOString(),
    pin: account.pin,
    workingDays: undefined,
  };
}

export function toParentSession(account: SavedAccount): ParentSession {
  if (account.parentSession) {
    return {
      ...account.parentSession,
      parent_id: account.id,
      school_name: pickBestSchoolName(
        account.schoolName,
        account.parentSession.school_name,
        getSavedSchoolName(account.parentSession.school_id)
      ),
      pin: account.pin || account.parentSession.pin,
    };
  }
  return {
    parent_id: account.id,
    school_id: '',
    school_name: pickBestSchoolName(account.schoolName),
    pin: account.pin,
  };
}

function isValidSavedAccount(item: unknown): item is SavedAccount {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  return (
    (candidate.role === 'teacher' ||
      candidate.role === 'parent' ||
      candidate.role === 'head') &&
    typeof candidate.id === 'string' &&
    candidate.id.trim().length > 0 &&
    typeof candidate.pin === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.schoolName === 'string'
  );
}

export function getSavedAccounts(): SavedAccount[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: SavedAccount[] = [];
    for (const item of parsed) {
      if (!isValidSavedAccount(item)) continue;
      const key = getAccountKey(item.role, item.id);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  } catch {
    return [];
  }
}

export function saveSavedAccounts(accounts: SavedAccount[]): void {
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch (e) {
    console.warn('Could not save accounts list:', e);
  }
}

export function getActiveAccountKey(): string | null {
  try {
    return localStorage.getItem(ACTIVE_ACCOUNT_KEY);
  } catch {
    return null;
  }
}

export function setActiveAccountKey(key: string | null): void {
  try {
    if (key) {
      localStorage.setItem(ACTIVE_ACCOUNT_KEY, key);
    } else {
      localStorage.removeItem(ACTIVE_ACCOUNT_KEY);
    }
  } catch (e) {
    console.warn('Could not save active account key:', e);
  }
}

export function getActiveAccount(): SavedAccount | null {
  const accounts = getSavedAccounts();
  if (accounts.length === 0) return null;
  const activeKey = getActiveAccountKey();
  if (activeKey) {
    const found = accounts.find((a) => getAccountKey(a.role, a.id) === activeKey);
    if (found) return found;
  }
  return accounts[0];
}

export function activateAccount(account: SavedAccount): {
  teacherSession: TeacherSession | null;
  parentSession: ParentSession | null;
  headSession: HeadSession | null;
} {
  const key = getAccountKey(account.role, account.id);
  setActiveAccountKey(key);

  if (account.role === 'head') {
    const hs = toHeadSession(account);
    clearSession();
    clearParentSession();
    if (hs) {
      saveHeadSession(hs);
    }
    return { teacherSession: null, parentSession: null, headSession: hs };
  }

  if (account.role === 'teacher') {
    const ts = toTeacherSession(account);
    clearParentSession();
    clearHeadSession();
    saveSession(ts);
    saveRememberedTeacher(ts);
    return { teacherSession: ts, parentSession: null, headSession: null };
  }

  const ps = toParentSession(account);
  clearSession();
  clearHeadSession();
  saveParentSession(ps);
  saveRememberedParent({
    parent_id: ps.parent_id,
    school_id: ps.school_id,
    school_name: ps.school_name,
    ...(ps.phone ? { phone: ps.phone } : {}),
  });
  return { teacherSession: null, parentSession: ps, headSession: null };
}

export function upsertAccount(
  account: SavedAccount,
  makeActive: boolean = true
): {
  accounts: SavedAccount[];
  activeAccount: SavedAccount;
  alreadyExisted: boolean;
} {
  const accounts = getSavedAccounts();
  const key = getAccountKey(account.role, account.id);
  const existingIndex = accounts.findIndex((a) => getAccountKey(a.role, a.id) === key);

  let nextAccounts: SavedAccount[];
  let savedEntry: SavedAccount;
  let alreadyExisted = false;

  if (existingIndex >= 0) {
    alreadyExisted = true;
    const prev = accounts[existingIndex];
    const prevRealName =
      prev.schoolName && !isGenericSchoolName(prev.schoolName)
        ? prev.schoolName.trim()
        : '';
    const nextRealName =
      account.schoolName && !isGenericSchoolName(account.schoolName)
        ? account.schoolName.trim()
        : '';
    savedEntry = {
      ...prev,
      ...account,
      pin: account.pin || prev.pin,
      name: account.name || prev.name,
      schoolName: nextRealName || prevRealName || account.schoolName || prev.schoolName || 'School',
    };
    nextAccounts = [...accounts];
    nextAccounts[existingIndex] = savedEntry;
  } else {
    savedEntry = account;
    nextAccounts = [...accounts, savedEntry];
  }

  saveSavedAccounts(nextAccounts);
  if (makeActive) {
    setActiveAccountKey(key);
  }

  return {
    accounts: nextAccounts,
    activeAccount: savedEntry,
    alreadyExisted,
  };
}

export function removeAccountFromStore(
  role: UserRole,
  id: string
): {
  accounts: SavedAccount[];
  removedWasActive: boolean;
  nextActive: SavedAccount | null;
} {
  const targetKey = getAccountKey(role, id);
  const currentActiveKey = getActiveAccountKey();
  const accounts = getSavedAccounts();
  const nextAccounts = accounts.filter((a) => getAccountKey(a.role, a.id) !== targetKey);
  const removedWasActive = currentActiveKey === targetKey;

  saveSavedAccounts(nextAccounts);

  if (nextAccounts.length === 0) {
    setActiveAccountKey(null);
    clearRememberedTeacher();
    clearRememberedParent();
    clearHeadSession();
    return {
      accounts: [],
      removedWasActive,
      nextActive: null,
    };
  }

  if (removedWasActive) {
    const nextActive = nextAccounts[0];
    setActiveAccountKey(getAccountKey(nextActive.role, nextActive.id));
    return {
      accounts: nextAccounts,
      removedWasActive: true,
      nextActive,
    };
  }

  const stillActive =
    nextAccounts.find((a) => getAccountKey(a.role, a.id) === currentActiveKey) || nextAccounts[0];
  setActiveAccountKey(getAccountKey(stillActive.role, stillActive.id));

  return {
    accounts: nextAccounts,
    removedWasActive: false,
    nextActive: stillActive,
  };
}

/**
 * Migrate any existing single session into the multi-account localStorage list.
 * Runs cleanly on app bootstrap without losing existing logins.
 */
export function migrateAndLoadAccounts(): {
  accounts: SavedAccount[];
  activeAccount: SavedAccount | null;
} {
  let accounts = getSavedAccounts();
  const existingTeacher = getStoredSession();
  const existingParent = getStoredParentSession();
  const existingHead = getStoredHeadSession();

  if (accounts.length === 0) {
    if (existingHead?.headId) {
      const migrated = fromHeadSession(existingHead);
      accounts = [migrated];
      saveSavedAccounts(accounts);
      setActiveAccountKey(getAccountKey(migrated.role, migrated.id));
      return { accounts, activeAccount: migrated };
    }
    if (existingTeacher?.teacherId) {
      const migrated = fromTeacherSession(existingTeacher);
      accounts = [migrated];
      saveSavedAccounts(accounts);
      setActiveAccountKey(getAccountKey(migrated.role, migrated.id));
      return { accounts, activeAccount: migrated };
    }
    if (existingParent?.parent_id) {
      const migrated = fromParentSession(existingParent);
      accounts = [migrated];
      saveSavedAccounts(accounts);
      setActiveAccountKey(getAccountKey(migrated.role, migrated.id));
      return { accounts, activeAccount: migrated };
    }
    return { accounts: [], activeAccount: null };
  }

  const activeAccount = getActiveAccount();
  return { accounts, activeAccount };
}

export function updateSavedTeacherPin(teacherId: string, newPin: string): void {
  const accounts = getSavedAccounts();
  const key = getAccountKey('teacher', teacherId);
  const idx = accounts.findIndex((a) => getAccountKey(a.role, a.id) === key);
  if (idx < 0) return;

  const updated: SavedAccount = {
    ...accounts[idx],
    pin: newPin,
    ...(accounts[idx].teacherSession
      ? {
          teacherSession: {
            ...accounts[idx].teacherSession!,
            pin: newPin,
          },
        }
      : {}),
  };
  const next = [...accounts];
  next[idx] = updated;
  saveSavedAccounts(next);
}

export function updateSavedHeadTimezone(
  headId: string,
  newTimezone: string
): SavedAccount[] | null {
  const trimmed = newTimezone.trim();
  if (!trimmed) return null;
  const accounts = getSavedAccounts();
  const key = getAccountKey('head', headId);
  const idx = accounts.findIndex((a) => getAccountKey(a.role, a.id) === key);
  if (idx < 0) return null;

  const updated: SavedAccount = {
    ...accounts[idx],
    ...(accounts[idx].headSession
      ? {
          headSession: {
            ...accounts[idx].headSession!,
            schoolTimezone: trimmed,
          },
        }
      : {}),
  };
  const next = [...accounts];
  next[idx] = updated;
  saveSavedAccounts(next);
  return next;
}
