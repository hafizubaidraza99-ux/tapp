import { ParentSession, SavedAccount, TeacherSession, UserRole } from '../types';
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

const SAVED_ACCOUNTS_KEY = 'amelina_saved_accounts';
const ACTIVE_ACCOUNT_KEY = 'amelina_active_account_key';

export function getAccountKey(role: UserRole, id: string): string {
  return `${role}:${id}`;
}

export function fromTeacherSession(session: TeacherSession): SavedAccount {
  return {
    role: 'teacher',
    id: session.teacherId,
    pin: session.pin || '',
    name: session.teacherName || 'Teacher',
    schoolName: session.schoolName || 'School',
    teacherSession: session,
  };
}

export function fromParentSession(session: ParentSession): SavedAccount {
  return {
    role: 'parent',
    id: session.parent_id,
    pin: session.pin || '',
    name: session.phone || 'Parent',
    schoolName: session.school_name || 'School',
    parentSession: session,
  };
}

export function toTeacherSession(account: SavedAccount): TeacherSession {
  if (account.teacherSession) {
    return {
      ...account.teacherSession,
      teacherId: account.id,
      teacherName: account.name || account.teacherSession.teacherName || 'Teacher',
      schoolName: account.schoolName || account.teacherSession.schoolName || 'School',
      pin: account.pin || account.teacherSession.pin,
    };
  }
  return {
    teacherId: account.id,
    teacherName: account.name || 'Teacher',
    whatsappNumber: '',
    schoolId: '',
    schoolName: account.schoolName || 'School',
    schoolTimezone: 'UTC',
    isHeadTeacher: false,
    loginTime: new Date().toISOString(),
    pin: account.pin,
    workingDays: 'Mon-Fri',
  };
}

export function toParentSession(account: SavedAccount): ParentSession {
  if (account.parentSession) {
    return {
      ...account.parentSession,
      parent_id: account.id,
      school_name: account.schoolName || account.parentSession.school_name || 'School',
      pin: account.pin || account.parentSession.pin,
    };
  }
  return {
    parent_id: account.id,
    school_id: '',
    school_name: account.schoolName || 'School',
    pin: account.pin,
  };
}

function isValidSavedAccount(item: unknown): item is SavedAccount {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  return (
    (candidate.role === 'teacher' || candidate.role === 'parent') &&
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
    return parsed.filter(isValidSavedAccount);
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
} {
  const key = getAccountKey(account.role, account.id);
  setActiveAccountKey(key);

  if (account.role === 'teacher') {
    const ts = toTeacherSession(account);
    clearParentSession();
    saveSession(ts);
    saveRememberedTeacher(ts);
    return { teacherSession: ts, parentSession: null };
  }

  const ps = toParentSession(account);
  clearSession();
  saveParentSession(ps);
  saveRememberedParent({
    parent_id: ps.parent_id,
    school_id: ps.school_id,
    school_name: ps.school_name,
    ...(ps.phone ? { phone: ps.phone } : {}),
  });
  return { teacherSession: null, parentSession: ps };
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
    savedEntry = {
      ...prev,
      ...account,
      pin: account.pin || prev.pin,
      name: account.name || prev.name,
      schoolName: account.schoolName || prev.schoolName,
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

  if (accounts.length === 0) {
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
