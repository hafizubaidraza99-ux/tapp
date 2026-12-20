import { gatewayRpc, isConnectionError, CONNECTION_ERROR_MESSAGE } from '../lib/supabase';
import {
  ChatContactItem,
  ChatContactsResult,
  ChatConversationItem,
  ChatListResult,
  ChatMessageItem,
  ChatMessagesResult,
  StartChatResult,
  TeachingClassOption,
  TeachingClassesResult,
  UserRole,
} from '../types';

function extractFirstRow(data: unknown): Record<string, any> | null {
  if (Array.isArray(data)) {
    return data.length > 0 && data[0] && typeof data[0] === 'object'
      ? (data[0] as Record<string, any>)
      : null;
  }
  if (data && typeof data === 'object') {
    return data as Record<string, any>;
  }
  return null;
}

function isRpcSuccess(row: Record<string, any> | null): boolean {
  if (!row) return false;
  return row.success === true || row.ok === true;
}

function getAuthArgs(role: UserRole, userId: string, pin: string): Record<string, any> {
  if (role === 'teacher') {
    return { p_teacher_id: userId, p_pin: pin };
  }
  return { p_parent_id: userId, p_pin: pin };
}

function mapChatRow(item: any): ChatConversationItem | null {
  if (!item || typeof item !== 'object') return null;
  const conversationId = String(item.conversation_id ?? item.id ?? '').trim();
  if (!conversationId) return null;
  const rawUnread = Number(item.unread_count ?? 0);
  return {
    conversation_id: conversationId,
    kind: String(item.kind ?? '').trim().toLowerCase(),
    title: String(item.title ?? 'Chat').trim() || 'Chat',
    last_message: String(item.last_message ?? '').trim(),
    last_at: String(item.last_at ?? '').trim(),
    unread_count: Number.isFinite(rawUnread) && rawUnread > 0 ? Math.round(rawUnread) : 0,
  };
}

function mapStartConversation(
  row: Record<string, any>,
  fallbackTitle: string,
  fallbackKind: string = 'direct'
): ChatConversationItem | null {
  const nested =
    row.conversation && typeof row.conversation === 'object'
      ? (row.conversation as Record<string, any>)
      : null;
  const conversationId = String(
    row.conversation_id ?? nested?.conversation_id ?? nested?.id ?? row.id ?? ''
  ).trim();
  if (!conversationId) return null;
  const title = String(
    row.title ?? nested?.title ?? fallbackTitle
  ).trim() || fallbackTitle || 'Chat';
  const kind = String(
    row.kind ?? nested?.kind ?? fallbackKind
  ).trim().toLowerCase();
  return {
    conversation_id: conversationId,
    kind,
    title,
    last_message: String(row.last_message ?? nested?.last_message ?? '').trim(),
    last_at: String(row.last_at ?? nested?.last_at ?? '').trim(),
    unread_count: 0,
  };
}

export function getTotalUnreadCount(chats: ChatConversationItem[]): number {
  return chats.reduce(
    (sum, chat) => sum + (Number.isFinite(chat.unread_count) && chat.unread_count > 0 ? chat.unread_count : 0),
    0
  );
}

/**
 * Fetch chat list for active teacher or parent account.
 */
export async function getChats(
  role: UserRole,
  userId: string,
  pin: string
): Promise<ChatListResult> {
  if (!userId || !pin) {
    return {
      success: false,
      chats: [],
      error: 'Please sign in again to view your chats.',
    };
  }

  const rpcName = role === 'teacher' ? 'get_teacher_chats' : 'get_parent_chats';

  try {
    const { data, error } = await gatewayRpc(rpcName, getAuthArgs(role, userId, pin));
    if (error) {
      return {
        success: false,
        chats: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load your chats. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.success === false || row.ok === false)) {
      return {
        success: false,
        chats: [],
        error: 'Could not load your chats. Please try again.',
      };
    }

    const rawList = Array.isArray(data)
      ? data
      : Array.isArray(row?.chats)
        ? row.chats
        : Array.isArray(row?.conversations)
          ? row.conversations
          : Array.isArray(row?.items)
            ? row.items
            : null;

    if (!rawList) {
      if (row && isRpcSuccess(row)) {
        return { success: true, chats: [] };
      }
      return {
        success: false,
        chats: [],
        error: 'Could not load your chats. Please try again.',
      };
    }

    const chats: ChatConversationItem[] = [];
    rawList.forEach((item: any) => {
      const mapped = mapChatRow(item);
      if (mapped) chats.push(mapped);
    });

    return { success: true, chats };
  } catch (err) {
    return {
      success: false,
      chats: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load your chats. Please try again.',
    };
  }
}

/**
 * Fetch messages for a conversation (ascending: oldest first).
 */
export async function getChatMessages(
  role: UserRole,
  userId: string,
  pin: string,
  conversationId: string
): Promise<ChatMessagesResult> {
  if (!userId || !pin || !conversationId) {
    return {
      success: false,
      messages: [],
      error: 'Could not load messages. Please try again.',
    };
  }

  const rpcName =
    role === 'teacher' ? 'get_teacher_chat_messages' : 'get_parent_chat_messages';

  try {
    const { data, error } = await gatewayRpc(rpcName, {
      ...getAuthArgs(role, userId, pin),
      p_conversation_id: conversationId,
    });

    if (error) {
      return {
        success: false,
        messages: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load messages. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.success === false || row.ok === false)) {
      return {
        success: false,
        messages: [],
        error: 'Could not load messages. Please try again.',
      };
    }

    const rawMessages = Array.isArray(data)
      ? data
      : Array.isArray(row?.messages)
        ? row.messages
        : Array.isArray(row?.items)
          ? row.items
          : null;

    if (!rawMessages) {
      if (row && isRpcSuccess(row)) {
        return { success: true, messages: [] };
      }
      return {
        success: false,
        messages: [],
        error: 'Could not load messages. Please try again.',
      };
    }

    const messages: ChatMessageItem[] = [];
    rawMessages.forEach((item: any, idx: number) => {
      if (!item || typeof item !== 'object') return;
      const body = String(item.body ?? item.message ?? '');
      const createdAt = String(item.created_at ?? '').trim();
      const senderName = String(item.sender_name ?? '').trim();
      const id = String(item.id ?? item.message_id ?? `${createdAt}-${idx}`).trim();

      let isMine: boolean | undefined;
      if (typeof item.is_mine === 'boolean') {
        isMine = item.is_mine;
      } else if (typeof item.isMine === 'boolean') {
        isMine = item.isMine;
      } else if (typeof item.mine === 'boolean') {
        isMine = item.mine;
      } else if (item.sender_id && String(item.sender_id).trim() === userId) {
        isMine = true;
      } else if (item.sender_id && String(item.sender_id).trim().length > 0) {
        isMine = false;
      }

      messages.push({
        id,
        sender_name: senderName,
        body,
        created_at: createdAt,
        is_mine: isMine,
      });
    });

    return { success: true, messages };
  } catch (err) {
    return {
      success: false,
      messages: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load messages. Please try again.',
    };
  }
}

/**
 * Send a message in a conversation.
 */
export async function sendChatMessage(
  role: UserRole,
  userId: string,
  pin: string,
  conversationId: string,
  body: string
): Promise<{ success: boolean; error?: string }> {
  const cleanBody = String(body ?? '').trim();
  if (!userId || !pin || !conversationId || !cleanBody) {
    return {
      success: false,
      error: 'Please write a message before sending.',
    };
  }

  const rpcName =
    role === 'teacher' ? 'send_teacher_chat_message' : 'send_parent_chat_message';

  try {
    const { data, error } = await gatewayRpc(rpcName, {
      ...getAuthArgs(role, userId, pin),
      p_conversation_id: conversationId,
      p_body: cleanBody,
    });

    if (error) {
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not send your message. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (isRpcSuccess(row)) {
      return { success: true };
    }

    return {
      success: false,
      error: 'Could not send your message. Please try again.',
    };
  } catch (err) {
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not send your message. Please try again.',
    };
  }
}

/**
 * Fetch available contacts for starting a new chat.
 */
export async function getChatContacts(
  role: UserRole,
  userId: string,
  pin: string
): Promise<ChatContactsResult> {
  if (!userId || !pin) {
    return {
      success: false,
      contacts: [],
      error: 'Please sign in again to view contacts.',
    };
  }

  const rpcName =
    role === 'teacher' ? 'get_teacher_chat_contacts' : 'get_parent_chat_contacts';

  try {
    const { data, error } = await gatewayRpc(rpcName, getAuthArgs(role, userId, pin));
    if (error) {
      return {
        success: false,
        contacts: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load contacts. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.success === false || row.ok === false)) {
      return {
        success: false,
        contacts: [],
        error: 'Could not load contacts. Please try again.',
      };
    }

    const rawContacts = Array.isArray(data)
      ? data
      : Array.isArray(row?.contacts)
        ? row.contacts
        : Array.isArray(row?.parents)
          ? row.parents
          : Array.isArray(row?.teachers)
            ? row.teachers
            : Array.isArray(row?.items)
              ? row.items
              : null;

    if (!rawContacts) {
      if (row && isRpcSuccess(row)) {
        return { success: true, contacts: [] };
      }
      return {
        success: false,
        contacts: [],
        error: 'Could not load contacts. Please try again.',
      };
    }

    const contacts: ChatContactItem[] = [];
    rawContacts.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      const id = String(
        role === 'teacher'
          ? item.parent_id ?? item.id ?? ''
          : item.teacher_id ?? item.id ?? ''
      ).trim();
      const name = String(
        item.name ?? item.parent_name ?? item.teacher_name ?? ''
      ).trim();
      if (!id || !name) return;

      const subtitleParts = [
        item.subtitle,
        item.student_name,
        item.child_name,
        item.class_name,
        item.subject_name,
      ]
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .filter(Boolean);

      contacts.push({
        id,
        name,
        ...(subtitleParts.length > 0 ? { subtitle: subtitleParts.join(' · ') } : {}),
      });
    });

    return { success: true, contacts };
  } catch (err) {
    return {
      success: false,
      contacts: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load contacts. Please try again.',
    };
  }
}

/**
 * Teacher: start or open chat with Principal Office.
 */
export async function startTeacherHeadChat(
  teacherId: string,
  pin: string
): Promise<StartChatResult> {
  if (!teacherId || !pin) {
    return { success: false, error: 'Please sign in again to start a chat.' };
  }

  try {
    const { data, error } = await gatewayRpc('start_teacher_head_chat', {
      p_teacher_id: teacherId,
      p_pin: pin,
    });

    if (error) {
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not open this chat. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!isRpcSuccess(row)) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    const conversation = mapStartConversation(row!, 'Principal Office', 'head');
    if (!conversation) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    return { success: true, conversation };
  } catch (err) {
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not open this chat. Please try again.',
    };
  }
}

/**
 * Teacher: start or open direct chat with a parent.
 */
export async function startTeacherParentChat(
  teacherId: string,
  pin: string,
  parentId: string,
  parentName: string
): Promise<StartChatResult> {
  if (!teacherId || !pin || !parentId) {
    return { success: false, error: 'Could not open this chat. Please try again.' };
  }

  try {
    const { data, error } = await gatewayRpc('start_teacher_parent_chat', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_parent_id: parentId,
    });

    if (error) {
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not open this chat. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!isRpcSuccess(row)) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    const conversation = mapStartConversation(row!, parentName || 'Parent', 'direct');
    if (!conversation) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    return { success: true, conversation };
  } catch (err) {
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not open this chat. Please try again.',
    };
  }
}

/**
 * Parent: start or open direct chat with a teacher.
 */
export async function startParentTeacherChat(
  parentId: string,
  pin: string,
  teacherId: string,
  teacherName: string
): Promise<StartChatResult> {
  if (!parentId || !pin || !teacherId) {
    return { success: false, error: 'Could not open this chat. Please try again.' };
  }

  try {
    const { data, error } = await gatewayRpc('start_parent_teacher_chat', {
      p_parent_id: parentId,
      p_pin: pin,
      p_teacher_id: teacherId,
    });

    if (error) {
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not open this chat. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!isRpcSuccess(row)) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    const conversation = mapStartConversation(row!, teacherName || 'Teacher', 'direct');
    if (!conversation) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    return { success: true, conversation };
  } catch (err) {
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not open this chat. Please try again.',
    };
  }
}

/**
 * Teacher only: list class + subject pairs this teacher teaches for creating a class group.
 */
export async function getTeacherTeachingClasses(
  teacherId: string,
  pin: string
): Promise<TeachingClassesResult> {
  if (!teacherId || !pin) {
    return {
      success: false,
      classes: [],
      error: 'Please sign in again to view your classes.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('get_teacher_teaching_classes', {
      p_teacher_id: teacherId,
      p_pin: pin,
    });

    if (error) {
      return {
        success: false,
        classes: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load your classes. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.success === false || row.ok === false)) {
      return {
        success: false,
        classes: [],
        error: 'Could not load your classes. Please try again.',
      };
    }

    const rawClasses = Array.isArray(data)
      ? data
      : Array.isArray(row?.classes)
        ? row.classes
        : Array.isArray(row?.items)
          ? row.items
          : null;

    if (!rawClasses) {
      if (row && isRpcSuccess(row)) {
        return { success: true, classes: [] };
      }
      return {
        success: false,
        classes: [],
        error: 'Could not load your classes. Please try again.',
      };
    }

    const classes: TeachingClassOption[] = [];
    rawClasses.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      const classId = String(item.class_id ?? '').trim();
      const subjectId = String(item.subject_id ?? '').trim();
      if (!classId) return;
      classes.push({
        class_id: classId,
        class_name: String(item.class_name ?? 'Class').trim() || 'Class',
        subject_id: subjectId,
        subject_name: String(item.subject_name ?? '').trim(),
      });
    });

    return { success: true, classes };
  } catch (err) {
    return {
      success: false,
      classes: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load your classes. Please try again.',
    };
  }
}

/**
 * Teacher only: create a class group chat with that class's parents.
 */
export async function createClassGroup(
  teacherId: string,
  pin: string,
  classId: string,
  subjectId: string,
  title: string
): Promise<StartChatResult> {
  const cleanTitle = String(title ?? '').trim();
  if (!teacherId || !pin || !classId || !cleanTitle) {
    return {
      success: false,
      error: 'Please enter a group name and try again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('create_class_group', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_class_id: classId,
      p_subject_id: subjectId || null,
      p_title: cleanTitle,
    });

    if (error) {
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not create the group. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!isRpcSuccess(row)) {
      return {
        success: false,
        error: 'Could not create the group. Please try again.',
      };
    }

    const conversation = mapStartConversation(row!, cleanTitle, 'class_group');
    if (!conversation) {
      return {
        success: false,
        error: 'Could not create the group. Please try again.',
      };
    }

    return { success: true, conversation };
  } catch (err) {
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not create the group. Please try again.',
    };
  }
}
