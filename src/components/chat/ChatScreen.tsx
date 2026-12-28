import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  MessageSquare,
  MessageSquarePlus,
  Users,
  RefreshCw,
  AlertCircle,
  X,
  Building2,
  UserRound,
  ChevronRight,
  Image as ImageIcon,
  Video as VideoIcon,
  Paperclip,
  Search,
  Trash2,
} from 'lucide-react';
import {
  ChatContactItem,
  ChatConversationItem,
  ChatMessageItem,
  TeachingClassOption,
  UserRole,
} from '../../types';
import {
  deleteChatForUser,
  getChats,
  getChatContacts,
  getTotalUnreadCount,
  isHeadChatKind,
  isSelfConversationItem,
  markHeadChatRead,
  peekChatsCache,
  startTeacherHeadChat,
  startTeacherParentChat,
  startParentTeacherChat,
  startParentHeadChat,
  startHeadDirectChat,
  getTeacherTeachingClasses,
  createClassGroup,
} from '../../services/chatService';
import { getClassStudents } from '../../services/attendanceService';
import { getTeacherClassTimetable } from '../../services/timetableService';
import { formatChatTimestamp } from '../../utils/dateUtils';
import { HeadToastBanner, ToastMessage } from '../head/HeadUI';
import { ChatWindow, isGroupChatKind } from './ChatWindow';

interface ChatScreenProps {
  role: UserRole;
  userId: string;
  pin: string;
  userName: string;
  schoolId?: string;
  schoolTimezone?: string;
  assignedClassId?: string;
  parentChildrenClasses?: Array<{ classId?: string; className?: string; headTeacherId?: string }>;
  headAccessToken?: string;
  mode?: 'tab' | 'modal';
  onUnreadChange?: (count: number) => void;
  onClose?: () => void;
}

export const ChatScreen: React.FC<ChatScreenProps> = ({
  role,
  userId,
  pin,
  userName,
  schoolId,
  schoolTimezone,
  assignedClassId,
  parentChildrenClasses,
  headAccessToken,
  mode = 'tab',
  onUnreadChange,
  onClose,
}) => {
  const initialChats = peekChatsCache(role, userId, schoolId);
  const [chats, setChats] = useState<ChatConversationItem[]>(initialChats || []);
  const [loadingChats, setLoadingChats] = useState<boolean>(!initialChats);
  const [refreshingChats, setRefreshingChats] = useState<boolean>(false);
  const [chatsError, setChatsError] = useState<string | null>(null);

  const [activeConversation, setActiveConversation] = useState<ChatConversationItem | null>(
    null
  );

  // New Chat contacts sheet
  const [showContacts, setShowContacts] = useState<boolean>(false);
  const [contacts, setContacts] = useState<ChatContactItem[]>([]);
  const [loadingContacts, setLoadingContacts] = useState<boolean>(false);
  const [contactsError, setContactsError] = useState<string | null>(null);
  const [startingContactId, setStartingContactId] = useState<string | null>(null);
  const [startChatError, setStartChatError] = useState<string | null>(null);
  const [contactSearch, setContactSearch] = useState<string>('');

  // Teacher-only Create Class Group sheet
  const [showGroupSheet, setShowGroupSheet] = useState<boolean>(false);
  const [teachingClasses, setTeachingClasses] = useState<TeachingClassOption[]>([]);
  const [loadingClasses, setLoadingClasses] = useState<boolean>(false);
  const [classesError, setClassesError] = useState<string | null>(null);
  const [selectedClass, setSelectedClass] = useState<TeachingClassOption | null>(null);
  const [groupTitle, setGroupTitle] = useState<string>('');
  const [creatingGroup, setCreatingGroup] = useState<boolean>(false);
  const [createGroupError, setCreateGroupError] = useState<string | null>(null);

  // Delete chat confirmation & toast
  const [pendingDeleteChat, setPendingDeleteChat] = useState<ChatConversationItem | null>(null);
  const [deletingChat, setDeletingChat] = useState<boolean>(false);
  const [deleteChatError, setDeleteChatError] = useState<string | null>(null);
  const [chatToast, setChatToast] = useState<ToastMessage | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef<boolean>(false);

  const showChatToast = useCallback((type: ToastMessage['type'], text: string) => {
    setChatToast({ id: Date.now(), type, text });
  }, []);

  useEffect(() => {
    if (!chatToast) return;
    const ms = chatToast.type === 'error' ? 5000 : 3000;
    const timer = setTimeout(() => setChatToast(null), ms);
    return () => clearTimeout(timer);
  }, [chatToast]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const loadChats = useCallback(
    async (isManualRefresh = false) => {
      const cached = peekChatsCache(role, userId, schoolId);
      if (isManualRefresh) {
        setRefreshingChats(true);
      } else if (cached) {
        setChats(cached);
        setLoadingChats(false);
        onUnreadChange?.(getTotalUnreadCount(cached));
      } else {
        setLoadingChats(true);
      }
      setChatsError(null);
      try {
        const headAuth =
          role === 'head' && headAccessToken && schoolId
            ? { schoolId, accessToken: headAccessToken }
            : undefined;
        const res = await getChats(role, userId, pin, headAuth, {
          force: isManualRefresh,
        });
        if (res.success) {
          setChats(res.chats);
          onUnreadChange?.(getTotalUnreadCount(res.chats));
        } else if (!cached || isManualRefresh) {
          setChatsError(res.error || 'Could not load your chats. Please try again.');
        }
      } catch {
        if (!cached || isManualRefresh) {
          setChatsError('Could not load your chats. Please try again.');
        }
      } finally {
        setLoadingChats(false);
        setRefreshingChats(false);
      }
    },
    [role, userId, pin, schoolId, headAccessToken, onUnreadChange]
  );

  useEffect(() => {
    setActiveConversation(null);
    setShowContacts(false);
    setShowGroupSheet(false);
    setSelectedClass(null);
    const cached = peekChatsCache(role, userId, schoolId);
    setChats(cached || []);
    void loadChats(true);
  }, [loadChats, role, userId, schoolId]);

  const openContactsSheet = async () => {
    setShowContacts(true);
    setContactSearch('');
    setContactsError(null);
    setStartChatError(null);
    setStartingContactId(null);
    setLoadingContacts(true);
    try {
      const headAuth =
        role === 'head' && headAccessToken && schoolId
          ? { schoolId, accessToken: headAccessToken }
          : undefined;
      const contactOptions =
        role === 'parent'
          ? {
              ...(schoolId ? { schoolId } : {}),
              ...(parentChildrenClasses && parentChildrenClasses.length > 0
                ? {
                    allowedClassIds: parentChildrenClasses
                      .map((c) => c.classId || '')
                      .filter(Boolean),
                    allowedClassNames: parentChildrenClasses
                      .map((c) => c.className || '')
                      .filter(Boolean),
                    allowedHeadTeacherIds: parentChildrenClasses
                      .map((c) => c.headTeacherId || '')
                      .filter(Boolean),
                  }
                : {}),
            }
          : undefined;
      const res = await getChatContacts(role, userId, pin, headAuth, contactOptions);
      if (res.success) {
        setContacts(res.contacts);
      } else {
        setContacts([]);
        setContactsError(res.error || 'Could not load contacts. Please try again.');
      }
    } catch {
      setContacts([]);
      setContactsError('Could not load contacts. Please try again.');
    } finally {
      setLoadingContacts(false);
    }
  };

  const handleStartPrincipalChat = async () => {
    if (role !== 'teacher' || startingContactId) return;
    setStartingContactId('__principal_office__');
    setStartChatError(null);
    try {
      const res = await startTeacherHeadChat(userId, pin);
      if (res.success && res.conversation) {
        setShowContacts(false);
        setActiveConversation(res.conversation);
      } else {
        setStartChatError(res.error || 'Could not open this chat. Please try again.');
      }
    } catch {
      setStartChatError('Could not open this chat. Please try again.');
    } finally {
      setStartingContactId(null);
    }
  };

  const handleStartContactChat = async (contact: ChatContactItem) => {
    if (startingContactId) return;
    // Never open or create a self-chat
    if (
      (role === 'head' &&
        (contact.role === 'head' || contact.id === userId || contact.id === '__principal__')) ||
      (role !== 'head' && contact.id === userId && (!contact.role || contact.role === role))
    ) {
      return;
    }
    setStartingContactId(contact.id);
    setStartChatError(null);
    try {
      const res =
        role === 'head' && headAccessToken && schoolId
          ? await startHeadDirectChat(
              userId,
              { schoolId, accessToken: headAccessToken },
              contact.role === 'teacher' ? 'teacher' : 'parent',
              contact.id,
              contact.name
            )
          : role === 'teacher'
            ? await startTeacherParentChat(userId, pin, contact.id, contact.name)
            : contact.role === 'head'
              ? await startParentHeadChat(userId, pin, contact.name)
              : await startParentTeacherChat(userId, pin, contact.id, contact.name);

      if (res.success && res.conversation) {
        if (isSelfConversationItem(res.conversation, role, userId, schoolId)) {
          setStartChatError('You cannot start a chat with yourself.');
          return;
        }
        if (role === 'head') {
          setChats((prev) => {
            const exists = prev.some((c) => c.conversation_id === res.conversation!.conversation_id);
            if (exists) {
              return prev.map((c) =>
                c.conversation_id === res.conversation!.conversation_id
                  ? {
                      ...c,
                      title: res.conversation!.title,
                      ...(res.conversation!.other_id ? { other_id: res.conversation!.other_id } : {}),
                      ...(res.conversation!.other_role ? { other_role: res.conversation!.other_role } : {}),
                    }
                  : c
              );
            }
            return [res.conversation!, ...prev];
          });
        }
        setShowContacts(false);
        setActiveConversation(res.conversation);
      } else {
        setStartChatError(res.error || 'Could not open this chat. Please try again.');
      }
    } catch {
      setStartChatError('Could not open this chat. Please try again.');
    } finally {
      setStartingContactId(null);
    }
  };

  const openCreateGroupSheet = async () => {
    if (role !== 'teacher') return;
    setShowGroupSheet(true);
    setSelectedClass(null);
    setGroupTitle('');
    setClassesError(null);
    setCreateGroupError(null);
    setLoadingClasses(true);
    try {
      const [teachingRes, studentsRes, classTtRes] = await Promise.all([
        getTeacherTeachingClasses(userId, pin),
        getClassStudents({
          teacherId: userId,
          timezone: schoolTimezone || 'UTC',
          pin,
        }).catch(() => ({ groups: [] as { classId: string; className: string }[] })),
        assignedClassId
          ? getTeacherClassTimetable({
              schoolId: schoolId || '',
              teacherId: userId,
              timezone: schoolTimezone || 'UTC',
            }).catch(() => ({ className: '', periods: [] }))
          : Promise.resolve({ className: '', periods: [] }),
      ]);

      const merged: TeachingClassOption[] = [];
      const seenKeys = new Set<string>();
      const coveredClassIds = new Set<string>();

      if (teachingRes.success) {
        for (const cls of teachingRes.classes) {
          const key = `${cls.class_id}::${cls.subject_id || ''}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          coveredClassIds.add(cls.class_id);
          merged.push(cls);
        }
      }

      // Include classes assigned via class_teachers / head teacher even if get_teacher_teaching_classes omits them
      for (const grp of studentsRes.groups || []) {
        if (!grp.classId || coveredClassIds.has(grp.classId)) continue;
        coveredClassIds.add(grp.classId);
        merged.push({
          class_id: grp.classId,
          class_name: grp.className || 'Assigned Class',
          subject_id: '',
          subject_name: 'Class Teacher',
        });
      }

      if (assignedClassId && !coveredClassIds.has(assignedClassId)) {
        const resolvedName =
          classTtRes.className && classTtRes.className !== 'Class Timetable'
            ? classTtRes.className
            : 'Assigned Class';
        merged.push({
          class_id: assignedClassId,
          class_name: resolvedName,
          subject_id: '',
          subject_name: 'Class Teacher',
        });
      }

      if (merged.length > 0 || teachingRes.success) {
        setTeachingClasses(merged);
      } else {
        setTeachingClasses([]);
        setClassesError(teachingRes.error || 'Could not load your classes. Please try again.');
      }
    } catch {
      setTeachingClasses([]);
      setClassesError('Could not load your classes. Please try again.');
    } finally {
      setLoadingClasses(false);
    }
  };

  const handlePickClass = (cls: TeachingClassOption) => {
    setSelectedClass(cls);
    const defaultTitle = cls.subject_name
      ? `${cls.class_name} — ${cls.subject_name}`
      : cls.class_name;
    setGroupTitle(defaultTitle);
    setCreateGroupError(null);
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role !== 'teacher' || !selectedClass || creatingGroup) return;
    const cleanTitle = groupTitle.trim();
    if (!cleanTitle) {
      setCreateGroupError('Please enter a group name.');
      return;
    }

    setCreatingGroup(true);
    setCreateGroupError(null);
    try {
      const res = await createClassGroup(
        userId,
        pin,
        selectedClass.class_id,
        selectedClass.subject_id,
        cleanTitle
      );
      if (res.success && res.conversation) {
        setShowGroupSheet(false);
        setSelectedClass(null);
        setGroupTitle('');
        setActiveConversation(res.conversation);
        void loadChats(false);
      } else {
        setCreateGroupError(res.error || 'Could not create the group. Please try again.');
      }
    } catch {
      setCreateGroupError('Could not create the group. Please try again.');
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleOpenConversation = useCallback(
    (chat: ChatConversationItem) => {
      if (isSelfConversationItem(chat, role, userId, schoolId)) {
        return;
      }
      if (role === 'head' && schoolId) {
        markHeadChatRead(schoolId, userId, chat.conversation_id, chat.last_at || undefined);
        setChats((prev) => {
          const next = prev.map((c) =>
            c.conversation_id === chat.conversation_id ? { ...c, unread_count: 0 } : c
          );
          onUnreadChange?.(getTotalUnreadCount(next));
          return next;
        });
      }
      setActiveConversation({ ...chat, unread_count: 0 });
    },
    [role, schoolId, userId, onUnreadChange]
  );

  const openDeleteConfirm = useCallback((chat: ChatConversationItem) => {
    setDeleteChatError(null);
    setPendingDeleteChat(chat);
  }, []);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const handleConfirmDeleteChat = async () => {
    if (!pendingDeleteChat || deletingChat) return;
    const target = pendingDeleteChat;
    setDeletingChat(true);
    setDeleteChatError(null);
    try {
      const res = await deleteChatForUser({
        role,
        userId,
        conversation: target,
        schoolId,
      });
      if (!res.success) {
        setDeleteChatError(res.error || 'Could not delete this chat. Please try again.');
        return;
      }
      setChats((prev) => {
        const next = prev.filter((c) => c.conversation_id !== target.conversation_id);
        onUnreadChange?.(getTotalUnreadCount(next));
        return next;
      });
      if (activeConversation?.conversation_id === target.conversation_id) {
        setActiveConversation(null);
      }
      setPendingDeleteChat(null);
      showChatToast('success', 'Chat deleted');
    } catch {
      setDeleteChatError('Could not delete this chat. Please try again.');
    } finally {
      setDeletingChat(false);
    }
  };

  const handleActiveMessagesLoaded = useCallback(
    (messages: ChatMessageItem[]) => {
      if (role !== 'head' || !schoolId || !activeConversation) return;
      let latestIso = activeConversation.last_at || undefined;
      let latestMs = latestIso ? Date.parse(latestIso) : 0;
      for (const m of messages) {
        const ms = m.created_at ? Date.parse(m.created_at) : 0;
        if (Number.isFinite(ms) && ms > latestMs) {
          latestMs = ms;
          latestIso = m.created_at;
        }
      }
      markHeadChatRead(schoolId, userId, activeConversation.conversation_id, latestIso);
    },
    [role, schoolId, userId, activeConversation]
  );

  const handleTitleResolved = useCallback(
    (conversationId: string, title: string, peerRole?: string) => {
      setChats((prev) =>
        prev.map((c) =>
          c.conversation_id === conversationId
            ? {
                ...c,
                title,
                ...(!c.other_role && (peerRole === 'teacher' || peerRole === 'parent')
                  ? { other_role: peerRole }
                  : {}),
              }
            : c
        )
      );
      setActiveConversation((prev) =>
        prev && prev.conversation_id === conversationId
          ? {
              ...prev,
              title,
              ...(!prev.other_role && (peerRole === 'teacher' || peerRole === 'parent')
                ? { other_role: peerRole }
                : {}),
            }
          : prev
      );
    },
    []
  );

  const handleCloseConversation = () => {
    setActiveConversation(null);
    void loadChats(false);
  };

  const content = (
    <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-[#0A0A0A]">
      <HeadToastBanner toast={chatToast} onDismiss={() => setChatToast(null)} />
      {/* Modal Header (only for Parent full-screen modal mode) */}
      {mode === 'modal' && (
        <div className="shrink-0 px-4 py-3 bg-[#1D0410] dark:bg-[#111111] text-white border-b border-neutral-800/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-base font-bold leading-tight truncate">Chats</h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadChats(true)}
              disabled={loadingChats || refreshingChats}
              aria-label="Refresh chats"
              className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${refreshingChats ? 'animate-spin' : ''}`} />
            </button>
            <MessageSquare className="w-5 h-5 text-[#C9A227] shrink-0" />
          </div>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-4">
        {/* Actions Row */}
        <div className={`grid gap-2.5 ${role === 'teacher' ? 'grid-cols-2' : 'grid-cols-1'}`}>
          <button
            type="button"
            onClick={() => void openContactsSheet()}
            className="min-h-[48px] px-3.5 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-xs flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98]"
          >
            <MessageSquarePlus className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">New Chat</span>
          </button>

          {role === 'teacher' && (
            <button
              type="button"
              onClick={() => void openCreateGroupSheet()}
              className="min-h-[48px] px-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] text-[#1D0410] dark:text-white border border-[#FFFFFF] font-semibold text-xs flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98]"
            >
              <Users className="w-4 h-4 text-[#C9A227] shrink-0" />
              <span className="whitespace-nowrap">Create Class Group</span>
            </button>
          )}
        </div>

        {/* Inline header + refresh for Tab mode */}
        {mode === 'tab' && (
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              Conversations
            </h3>
            <button
              type="button"
              onClick={() => void loadChats(true)}
              disabled={loadingChats || refreshingChats}
              aria-label="Refresh chats"
              className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 flex items-center justify-center"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingChats ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}

        {/* Chat List States */}
        {loadingChats ? (
          <div className="py-12 flex flex-col items-center justify-center text-center">
            <RefreshCw className="w-6 h-6 text-[#1D0410] dark:text-white animate-spin mb-2.5" />
            <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
              Loading chats...
            </p>
          </div>
        ) : chatsError ? (
          <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{chatsError}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadChats(true)}
              className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
            >
              Retry
            </button>
          </div>
        ) : chats.length === 0 ? (
          <div className="py-12 px-5 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 space-y-2">
            <MessageSquare className="w-9 h-9 text-[#C9A227] mx-auto stroke-[1.5]" />
            <p className="text-sm font-bold text-[#1D0410] dark:text-white">
              No chats yet
            </p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Tap New Chat above to start a conversation.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {chats.map((chat) => {
              const isGroup = isGroupChatKind(chat.kind);
              const isHead = isHeadChatKind(chat.kind, chat.other_role);
              const timeLabel = formatChatTimestamp(chat.last_at);
              const showMediaPreview =
                !chat.last_message &&
                (chat.last_media_type === 'image' ||
                  chat.last_media_type === 'video' ||
                  Boolean(chat.has_last_attachment));
              const showPrincipalSubtitle =
                role !== 'head' &&
                isHead &&
                !chat.title.toLowerCase().includes('principal') &&
                !chat.title.toLowerCase().includes('head');
              return (
                <div
                  key={chat.conversation_id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openDeleteConfirm(chat);
                  }}
                  onTouchStart={() => {
                    longPressTriggeredRef.current = false;
                    clearLongPressTimer();
                    longPressTimerRef.current = setTimeout(() => {
                      longPressTriggeredRef.current = true;
                      openDeleteConfirm(chat);
                    }, 550);
                  }}
                  onTouchEnd={clearLongPressTimer}
                  onTouchMove={clearLongPressTimer}
                  onTouchCancel={clearLongPressTimer}
                  className="w-full min-h-[68px] rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] border border-[#FFFFFF] shadow-sm flex items-center gap-1 pr-2.5 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (longPressTriggeredRef.current) {
                        longPressTriggeredRef.current = false;
                        return;
                      }
                      handleOpenConversation(chat);
                    }}
                    className="flex-1 min-w-0 p-3.5 pr-1 flex items-center gap-3 text-left transition-transform active:scale-[0.99]"
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#1D0410] dark:bg-white/10 text-[#C9A227] flex items-center justify-center shrink-0">
                      {isGroup ? (
                        <Users className="w-5 h-5" />
                      ) : isHead ? (
                        <Building2 className="w-5 h-5" />
                      ) : (
                        <MessageSquare className="w-5 h-5" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                          {chat.title}
                        </h4>
                        {timeLabel && (
                          <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0">
                            {timeLabel}
                          </span>
                        )}
                      </div>

                      {showPrincipalSubtitle && (
                        <p className="text-[10px] font-semibold text-[#C9A227] leading-tight mt-0.5">
                          Principal Office
                        </p>
                      )}

                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        {showMediaPreview ? (
                          <p className="text-xs text-neutral-600 dark:text-neutral-300 truncate flex items-center gap-1">
                            {chat.last_media_type === 'video' ? (
                              <>
                                <VideoIcon className="w-3.5 h-3.5 shrink-0 text-[#C9A227]" />
                                <span>Video</span>
                              </>
                            ) : chat.last_media_type === 'image' ? (
                              <>
                                <ImageIcon className="w-3.5 h-3.5 shrink-0 text-[#C9A227]" />
                                <span>Photo</span>
                              </>
                            ) : (
                              <>
                                <Paperclip className="w-3.5 h-3.5 shrink-0 text-[#C9A227]" />
                                <span>Attachment</span>
                              </>
                            )}
                          </p>
                        ) : (
                          <p className="text-xs text-neutral-600 dark:text-neutral-300 truncate">
                            {chat.last_message || 'No messages yet'}
                          </p>
                        )}
                        {chat.unread_count > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                            {chat.unread_count > 99 ? '99+' : chat.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openDeleteConfirm(chat);
                    }}
                    aria-label="Delete chat"
                    title="Delete chat"
                    className="w-9 h-9 rounded-xl text-neutral-400 hover:text-rose-600 dark:text-neutral-500 dark:hover:text-rose-400 hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center justify-center shrink-0 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* New Chat Contacts Sheet */}
      {showContacts && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] max-h-[85vh] flex flex-col">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto mb-3 sm:hidden shrink-0" />
            <div className="flex items-center justify-between gap-3 mb-3 shrink-0">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                New Chat
              </h3>
              <button
                type="button"
                disabled={Boolean(startingContactId)}
                onClick={() => setShowContacts(false)}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-600 dark:text-neutral-300 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {role !== 'head' && (
              <p className="mb-3 text-[11px] text-neutral-500 dark:text-neutral-400 shrink-0">
                {role === 'parent'
                  ? "You can message the school head and teachers of your child's class."
                  : 'You can message the school head and parents of your assigned or teaching classes.'}
              </p>
            )}

            {startChatError && (
              <div className="mb-3 p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2 shrink-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{startChatError}</span>
              </div>
            )}

            {!loadingContacts && !contactsError && contacts.length > 0 && (
              <div className="mb-3 space-y-1.5 shrink-0">
                <div className="relative">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="Search contacts..."
                    className="w-full min-h-[40px] pl-9 pr-9 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white"
                  />
                  {contactSearch && (
                    <button
                      type="button"
                      onClick={() => setContactSearch('')}
                      aria-label="Clear search"
                      className="w-7 h-7 rounded-full text-neutral-500 hover:bg-neutral-200 dark:hover:bg-white/10 flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 px-1">
                  Showing{' '}
                  {
                    contacts.filter((c) => {
                      const q = contactSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        c.name.toLowerCase().includes(q) ||
                        (c.subtitle || '').toLowerCase().includes(q)
                      );
                    }).length
                  }{' '}
                  of {contacts.length}
                </p>
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
              {/* Teacher only: Principal Office pinned first */}
              {role === 'teacher' && (
                <button
                  type="button"
                  disabled={Boolean(startingContactId)}
                  onClick={() => void handleStartPrincipalChat()}
                  className="w-full min-h-[56px] px-3.5 py-2.5 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] flex items-center justify-between gap-3 text-left transition-colors disabled:opacity-60"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-white/15 dark:bg-[#0A0A0A]/10 text-[#C9A227] flex items-center justify-center shrink-0">
                      <Building2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold truncate">Principal Office</p>
                      <p className="text-[11px] opacity-80 truncate">
                        Message the school head
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-70 shrink-0" />
                </button>
              )}

              {loadingContacts ? (
                <div className="py-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                  Loading contacts...
                </div>
              ) : contactsError ? (
                <div className="p-3.5 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3">
                  <span>{contactsError}</span>
                  <button
                    type="button"
                    onClick={() => void openContactsSheet()}
                    className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
                  >
                    Retry
                  </button>
                </div>
              ) : contacts.length === 0 ? (
                <div className="py-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
                  {role === 'teacher'
                    ? 'No parents available to message yet.'
                    : role === 'head'
                      ? 'No teachers or parents available to message yet.'
                      : 'No teachers available to message yet.'}
                </div>
              ) : (() => {
                const q = contactSearch.trim().toLowerCase();
                const filteredContacts = q
                  ? contacts.filter(
                      (c) =>
                        c.name.toLowerCase().includes(q) ||
                        (c.subtitle || '').toLowerCase().includes(q)
                    )
                  : contacts;
                if (filteredContacts.length === 0) {
                  return (
                    <div className="py-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
                      No results for &ldquo;{contactSearch.trim()}&rdquo;
                    </div>
                  );
                }
                return filteredContacts.map((contact) => {
                  const isStarting = startingContactId === contact.id;
                  const subLower = (contact.subtitle || '').toLowerCase();
                  const badgeLabel =
                    contact.role === 'head'
                      ? 'Principal'
                      : contact.role === 'teacher' &&
                          (contact.isHeadTeacher || subLower.includes('head teacher'))
                        ? 'Head Teacher'
                        : contact.role === 'teacher'
                          ? 'Teacher'
                          : contact.role === 'parent'
                            ? 'Parent'
                            : '';
                  const cleanSubtitle =
                    contact.subtitle &&
                    !['teacher', 'head teacher', 'principal', 'parent'].includes(
                      contact.subtitle.trim().toLowerCase()
                    )
                      ? contact.subtitle
                      : '';
                  const badgeClasses =
                    badgeLabel === 'Principal'
                      ? 'bg-[#1D0410] text-white dark:bg-[#C9A227] dark:text-[#0A0A0A]'
                      : badgeLabel === 'Head Teacher'
                        ? 'bg-[#C9A227]/20 text-[#7A5D07] dark:bg-[#C9A227]/20 dark:text-[#E5C158] border border-[#C9A227]/40'
                        : 'bg-neutral-200/80 text-neutral-700 dark:bg-[#1A1A1A] dark:text-neutral-300 border border-neutral-300/60 dark:border-neutral-700';

                  return (
                    <button
                      key={contact.id}
                      type="button"
                      disabled={Boolean(startingContactId)}
                      onClick={() => void handleStartContactChat(contact)}
                      className="w-full min-h-[54px] px-3.5 py-2.5 rounded-2xl bg-neutral-50 dark:bg-[#0A0A0A] hover:bg-neutral-100 dark:hover:bg-[#262626] border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 text-left transition-colors disabled:opacity-60"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-neutral-200/80 dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white flex items-center justify-center shrink-0">
                          <UserRound className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-sm font-semibold text-[#1D0410] dark:text-white truncate">
                              {contact.name}
                            </p>
                            {badgeLabel && (
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider shrink-0 ${badgeClasses}`}
                              >
                                {badgeLabel}
                              </span>
                            )}
                          </div>
                          {cleanSubtitle && (
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                              {cleanSubtitle}
                            </p>
                          )}
                        </div>
                      </div>
                      {isStarting ? (
                        <RefreshCw className="w-4 h-4 animate-spin text-neutral-500 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                      )}
                    </button>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Teacher-only Create Class Group Sheet */}
      {role === 'teacher' && showGroupSheet && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] max-h-[85vh] flex flex-col">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto mb-3 sm:hidden shrink-0" />
            <div className="flex items-center justify-between gap-3 mb-3 shrink-0">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                {selectedClass ? 'Name your class group' : 'Create Class Group'}
              </h3>
              <button
                type="button"
                disabled={creatingGroup}
                onClick={() => {
                  if (creatingGroup) return;
                  setShowGroupSheet(false);
                  setSelectedClass(null);
                }}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-600 dark:text-neutral-300 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedClass ? (
              <form onSubmit={handleCreateGroup} className="space-y-4">
                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  Creates a group chat with parents of{' '}
                  <strong>{selectedClass.class_name}</strong>
                  {selectedClass.subject_name ? ` (${selectedClass.subject_name})` : ''}.
                </p>

                <div className="space-y-1">
                  <label
                    htmlFor="class-group-title"
                    className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400"
                  >
                    Group title
                  </label>
                  <input
                    id="class-group-title"
                    type="text"
                    value={groupTitle}
                    onChange={(e) => {
                      setGroupTitle(e.target.value);
                      if (createGroupError) setCreateGroupError(null);
                    }}
                    placeholder="Class — Subject"
                    className="w-full min-h-[44px] h-11 px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white"
                  />
                </div>

                {createGroupError && (
                  <div className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <span>{createGroupError}</span>
                  </div>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={creatingGroup}
                    onClick={() => {
                      setSelectedClass(null);
                      setCreateGroupError(null);
                    }}
                    className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={creatingGroup || !groupTitle.trim()}
                    className="flex-1 min-h-[44px] h-11 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold disabled:opacity-50"
                  >
                    {creatingGroup ? 'Creating...' : 'Create Group'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 px-0.5 pb-1">
                  Groups can only be created for your assigned or teaching classes.
                </p>
                {loadingClasses ? (
                  <div className="py-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                    Loading your classes...
                  </div>
                ) : classesError ? (
                  <div className="p-3.5 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3">
                    <span>{classesError}</span>
                    <button
                      type="button"
                      onClick={() => void openCreateGroupSheet()}
                      className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                ) : teachingClasses.length === 0 ? (
                  <div className="py-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                    No classes are assigned to you yet.
                  </div>
                ) : (
                  teachingClasses.map((cls) => (
                    <button
                      key={`${cls.class_id}-${cls.subject_id}`}
                      type="button"
                      onClick={() => handlePickClass(cls)}
                      className="w-full min-h-[54px] px-4 py-2.5 rounded-2xl bg-neutral-50 dark:bg-[#0A0A0A] hover:bg-neutral-100 dark:hover:bg-[#262626] border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 text-left transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                          {cls.class_name}
                        </p>
                        {cls.subject_name && (
                          <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                            {cls.subject_name}
                          </p>
                        )}
                      </div>
                      <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Active Chat Window */}
      {activeConversation && (
        <ChatWindow
          role={role}
          userId={userId}
          pin={pin}
          userName={userName}
          schoolId={schoolId}
          headAccessToken={headAccessToken}
          conversation={activeConversation}
          onBack={handleCloseConversation}
          onMessagesLoaded={role === 'head' ? handleActiveMessagesLoaded : undefined}
          onTitleResolved={role === 'head' ? handleTitleResolved : undefined}
          onRequestDelete={() => openDeleteConfirm(activeConversation)}
        />
      )}

      {/* Delete Chat Confirmation Dialog */}
      {pendingDeleteChat && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-chat-title"
          className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto sm:hidden" />
            <div className="space-y-1.5">
              <h3
                id="delete-chat-title"
                className="text-base font-bold text-[#1D0410] dark:text-white"
              >
                Delete chat?
              </h3>
              <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                This removes &ldquo;{pendingDeleteChat.title}&rdquo; from your chats list. Other
                participants keep their messages.
              </p>
            </div>

            {deleteChatError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{deleteChatError}</span>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={deletingChat}
                onClick={() => {
                  setPendingDeleteChat(null);
                  setDeleteChatError(null);
                }}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingChat}
                onClick={() => void handleConfirmDeleteChat()}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {deletingChat ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (mode === 'modal') {
    return (
      <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
        <div className="w-full sm:max-w-[420px] h-full sm:h-[840px] bg-white dark:bg-[#0A0A0A] sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
          {content}
        </div>
      </div>
    );
  }

  return content;
};
