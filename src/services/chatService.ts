import {
  gatewayAction,
  gatewayRpc,
  gatewayCreateChatMediaUploadUrl,
  gatewayCreateChatMediaReadUrl,
  isConnectionError,
  CONNECTION_ERROR_MESSAGE,
} from '../lib/supabase';
import { fetchDeduped, getCached, invalidateCachePrefix } from '../lib/requestCache';
import {
  ChatContactItem,
  ChatContactsResult,
  ChatConversationItem,
  ChatListResult,
  ChatMediaType,
  ChatMediaUploadResult,
  ChatMessageItem,
  ChatMessagesResult,
  StartChatResult,
  TeachingClassOption,
  TeachingClassesResult,
  UserRole,
} from '../types';

export const CHAT_MEDIA_BUCKET = 'chat-media';
export const CHAT_MEDIA_MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const CHAT_MEDIA_MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB
export const CHAT_MEDIA_ACCEPT =
  'image/jpeg,image/png,image/gif,image/webp,image/*,video/mp4,video/webm,video/quicktime,video/*';

const IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/bmp',
]);

const VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/3gpp',
]);

const IMAGE_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
};

const VIDEO_EXT_TO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  '3gp': 'video/3gpp',
};

const MEDIA_WRONG_TYPE_ERROR =
  'Only photos (JPG, PNG, GIF, WebP — max 10 MB) and videos (MP4, WebM, MOV — max 25 MB) can be sent.';

const MEDIA_NOT_ENABLED_ERROR =
  'Photo and video sending is not enabled on the school server yet. Please try again later.';

const HEAD_CHAT_NOT_DEPLOYED_ERROR =
  "Principal chat isn't deployed on the server yet. Please try again once the backend update is live.";

export interface HeadChatAuth {
  schoolId: string;
  accessToken: string;
}

const MEDIA_UPLOAD_TIMEOUT_MS = 60000;

const signedReadUrlCache = new Map<string, string>();
let readUrlActionMissing = false;

export function isHeadChatKind(kind?: string, otherRole?: string): boolean {
  const combined = `${String(kind ?? '')} ${String(otherRole ?? '')}`.trim().toLowerCase();
  if (!combined) return false;
  return (
    combined.includes('head') ||
    combined.includes('principal') ||
    combined.includes('office') ||
    combined.includes('admin') ||
    combined.includes('director')
  );
}

function isBlankOrUnknownName(value: unknown): boolean {
  const text = String(value ?? '').trim().toLowerCase();
  return (
    !text ||
    text === 'unknown' ||
    text === 'null' ||
    text === 'undefined' ||
    text === 'n/a' ||
    text === '-'
  );
}

function normalizeMediaType(value: unknown): ChatMediaType | null {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'image' || raw === 'photo' || raw.startsWith('image/')) return 'image';
  if (raw === 'video' || raw.startsWith('video/')) return 'video';
  return null;
}

export function isSafeMediaUrl(url?: string | null): boolean {
  const raw = String(url ?? '').trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isSafeRelativeStoragePath(path: string): boolean {
  const raw = String(path ?? '').trim();
  if (!raw) return false;
  if (raw.startsWith('/') || raw.startsWith('\\') || raw.includes('..') || raw.includes('://')) {
    return false;
  }
  return /^[a-zA-Z0-9._\-/]+$/.test(raw);
}

function sanitizePathSegment(value: string, fallback: string): string {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned || fallback;
}

function randomPathToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return Math.random().toString(36).slice(2, 10);
}

export function formatMediaSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type ChatMediaValidationResult =
  | {
      ok: true;
      mediaType: ChatMediaType;
      ext: string;
      contentType: string;
    }
  | {
      ok: false;
      error: string;
    };

export function validateChatMediaFile(file: File): ChatMediaValidationResult {
  const rawName = String(file.name || '').trim().toLowerCase();
  const dotIdx = rawName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? rawName.slice(dotIdx + 1) : '';
  const mime = String(file.type || '').trim().toLowerCase();

  // Explicitly block SVG and non-image/video files
  if (ext === 'svg' || mime === 'image/svg+xml' || mime.includes('svg')) {
    return { ok: false, error: MEDIA_WRONG_TYPE_ERROR };
  }

  let mediaType: ChatMediaType | null = null;
  let resolvedExt = '';
  let contentType = '';

  const extImageMime = IMAGE_EXT_TO_MIME[ext];
  const extVideoMime = VIDEO_EXT_TO_MIME[ext];

  if (mime) {
    if (IMAGE_MIME_TYPES.has(mime)) {
      if (ext && !extImageMime) {
        return { ok: false, error: MEDIA_WRONG_TYPE_ERROR };
      }
      mediaType = 'image';
      resolvedExt = extImageMime ? ext : mime === 'image/png' ? 'png' : mime === 'image/gif' ? 'gif' : mime === 'image/webp' ? 'webp' : 'jpg';
      contentType = mime === 'image/jpg' ? 'image/jpeg' : mime;
    } else if (VIDEO_MIME_TYPES.has(mime)) {
      if (ext && !extVideoMime) {
        return { ok: false, error: MEDIA_WRONG_TYPE_ERROR };
      }
      mediaType = 'video';
      resolvedExt = extVideoMime ? ext : mime === 'video/webm' ? 'webm' : mime === 'video/quicktime' ? 'mov' : 'mp4';
      contentType = mime;
    } else {
      return { ok: false, error: MEDIA_WRONG_TYPE_ERROR };
    }
  } else if (extImageMime) {
    mediaType = 'image';
    resolvedExt = ext;
    contentType = extImageMime;
  } else if (extVideoMime) {
    mediaType = 'video';
    resolvedExt = ext;
    contentType = extVideoMime;
  } else {
    return { ok: false, error: MEDIA_WRONG_TYPE_ERROR };
  }

  if (mediaType === 'image' && file.size > CHAT_MEDIA_MAX_IMAGE_BYTES) {
    return {
      ok: false,
      error: `This photo is too large (${formatMediaSize(file.size)}). Maximum photo size is 10 MB.`,
    };
  }

  if (mediaType === 'video' && file.size > CHAT_MEDIA_MAX_VIDEO_BYTES) {
    return {
      ok: false,
      error: `This video is too large (${formatMediaSize(file.size)}). Maximum video size is 25 MB.`,
    };
  }

  if (file.size <= 0) {
    return {
      ok: false,
      error: 'This file appears to be empty. Please choose another photo or video.',
    };
  }

  return { ok: true, mediaType, ext: resolvedExt, contentType };
}

function isUnknownActionError(err: any): boolean {
  if (!err) return false;
  const status = Number(err.status || err.statusCode || 0);
  const msg = String(err.message || err.error || '').toLowerCase();
  return status === 404 || msg.includes('unknown_action') || msg.includes('unknown action');
}

function normalizeCompareText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isPrincipalOfficeLabel(value: unknown): boolean {
  const norm = normalizeCompareText(value);
  return (
    norm === 'principal office' ||
    norm === "principal's office" ||
    norm === 'principals office' ||
    norm === 'principal' ||
    norm === 'school principal' ||
    norm === 'school head' ||
    norm === 'head office' ||
    norm === 'my office'
  );
}

function isHeadLikeRole(value: unknown): boolean {
  const norm = normalizeCompareText(value);
  return (
    norm === 'head' ||
    norm === 'principal' ||
    norm === 'school_head' ||
    norm === 'principal_office' ||
    norm === 'office' ||
    norm === 'admin' ||
    norm === 'director' ||
    norm === 'self'
  );
}

export function isGenericHeadDmTitle(t?: string | null): boolean {
  const lower = normalizeCompareText(t);
  return (
    !lower ||
    lower === 'chat' ||
    lower === 'direct' ||
    lower === 'direct chat' ||
    lower === 'dm' ||
    lower === 'teacher' ||
    lower === 'parent' ||
    lower === 'unknown' ||
    lower === 'conversation' ||
    lower === 'message' ||
    isPrincipalOfficeLabel(lower)
  );
}

function extractNestedId(obj: unknown): string {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  const r = obj as Record<string, any>;
  return String(
    r.id ??
      r.user_id ??
      r.participant_id ??
      r.head_id ??
      r.principal_id ??
      r.teacher_id ??
      r.parent_id ??
      ''
  ).trim();
}

function extractNestedName(obj: unknown): string {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  const r = obj as Record<string, any>;
  for (const key of [
    'name',
    'full_name',
    'display_name',
    'teacher_name',
    'teacher_full_name',
    'parent_name',
    'parent_full_name',
    'user_name',
    'username',
  ]) {
    const val = String(r[key] ?? '').trim();
    if (!isBlankOrUnknownName(val)) return val;
  }
  const first = String(r.first_name ?? '').trim();
  const last = String(r.last_name ?? '').trim();
  const combined = `${first} ${last}`.trim();
  if (!isBlankOrUnknownName(combined)) return combined;
  return '';
}

interface ExtractedPeerInfo {
  peerId: string;
  peerRole: string;
  peerName: string;
  hasDistinctPeerId: boolean;
  hasDistinctPeerName: boolean;
  hasExplicitNullTeacherAndParent: boolean;
  participantsOnlySelf: boolean;
  pairedSelfIds: boolean;
  explicitPeerMatchesSelf: boolean;
}

function extractPeerInfo(
  item: Record<string, any>,
  viewerRole?: UserRole,
  viewerUserId?: string
): ExtractedPeerInfo {
  const normUserId = String(viewerUserId ?? '').trim();
  const kind = normalizeCompareText(item.kind);
  const isGroup = kind.includes('group') || kind.includes('class');

  let peerId = '';
  let peerRole = normalizeCompareText(
    item.other_role ?? item.peer_role ?? item.participant_role ?? item.target_role ?? ''
  );
  let peerName = '';
  let participantsOnlySelf = false;
  let pairedSelfIds = false;
  let explicitPeerMatchesSelf = false;

  const isNonSelfId = (raw: unknown): string => {
    const id = String(raw ?? '').trim();
    if (!id) return '';
    if (normUserId && id === normUserId) return '';
    return id;
  };

  const isUsablePeerName = (raw: unknown): string => {
    const name = String(raw ?? '').trim();
    if (isBlankOrUnknownName(name)) return '';
    if (viewerRole === 'head' && isPrincipalOfficeLabel(name)) return '';
    return name;
  };

  // 1) Paired endpoint IDs (equal => self; distinct where one is self => other is peerId)
  if (!isGroup) {
    const pairedFields: Array<[string, string]> = [
      ['participant_a_id', 'participant_b_id'],
      ['participant_1_id', 'participant_2_id'],
      ['user_a_id', 'user_b_id'],
      ['user_1_id', 'user_2_id'],
      ['sender_id', 'recipient_id'],
      ['from_id', 'to_id'],
      ['created_by_id', 'target_id'],
      ['initiator_id', 'peer_id'],
    ];
    for (const [k1, k2] of pairedFields) {
      const v1 = String(item[k1] ?? '').trim();
      const v2 = String(item[k2] ?? '').trim();
      if (v1 && v2 && v1 === v2) {
        pairedSelfIds = true;
        break;
      }
      if (!peerId && normUserId && v1 && v2 && v1 !== v2) {
        if (v1 === normUserId) peerId = v2;
        else if (v2 === normUserId) peerId = v1;
      }
    }
  }

  // 2) Explicit teacher / parent peer IDs (strongest signal for Principal DMs)
  const teacherId = isNonSelfId(item.teacher_id ?? item.out_teacher_id ?? extractNestedId(item.teacher));
  const parentId = isNonSelfId(item.parent_id ?? item.out_parent_id ?? extractNestedId(item.parent));
  if (viewerRole === 'head') {
    if (teacherId) {
      peerId = teacherId;
      if (!peerRole || isHeadLikeRole(peerRole)) peerRole = 'teacher';
    } else if (parentId) {
      peerId = parentId;
      if (!peerRole || isHeadLikeRole(peerRole)) peerRole = 'parent';
    }
  } else if (viewerRole === 'teacher' && parentId) {
    peerId = parentId;
    if (!peerRole) peerRole = 'parent';
  } else if (viewerRole === 'parent' && teacherId) {
    peerId = teacherId;
    if (!peerRole) peerRole = 'teacher';
  }

  // 3) Participants / members / users / *_ids arrays
  for (const arrKey of [
    'participants',
    'members',
    'users',
    'participant_ids',
    'member_ids',
    'user_ids',
  ]) {
    const arr = item[arrKey];
    if (!Array.isArray(arr) || arr.length === 0 || isGroup) continue;

    const entries: Array<{ id: string; role: string; name: string }> = [];
    arr.forEach((el: any) => {
      if (typeof el === 'string' || typeof el === 'number') {
        const id = String(el).trim();
        if (id) entries.push({ id, role: '', name: '' });
      } else if (el && typeof el === 'object') {
        const id = extractNestedId(el);
        const r = normalizeCompareText(
          el.role ?? el.user_role ?? el.type ?? el.participant_role ?? ''
        );
        const n = extractNestedName(el);
        if (id || r || n) entries.push({ id, role: r, name: n });
      }
    });

    if (entries.length === 0) continue;

    const nonSelfEntries = entries.filter((e) => {
      if (e.id) return !normUserId || e.id !== normUserId;
      if (viewerRole === 'head' && e.role && !isHeadLikeRole(e.role)) return true;
      return false;
    });

    const ids = entries.map((e) => e.id).filter(Boolean);
    const allIdsSelf =
      ids.length > 0 &&
      ((normUserId && ids.every((id) => id === normUserId)) ||
        (ids.length >= 2 && new Set(ids).size === 1 && nonSelfEntries.length === 0));

    if (allIdsSelf || (nonSelfEntries.length === 0 && !peerId)) {
      participantsOnlySelf = true;
    } else if (nonSelfEntries.length > 0) {
      const firstOther =
        nonSelfEntries.find((e) => e.id && (e.role === 'teacher' || e.role === 'parent')) ||
        nonSelfEntries.find((e) => Boolean(e.id)) ||
        nonSelfEntries[0];
      if (!peerId && firstOther.id && (!normUserId || firstOther.id !== normUserId)) {
        peerId = firstOther.id;
      }
      if (!peerRole && firstOther.role) {
        peerRole = firstOther.role;
      }
      if (!peerName) {
        const usable = isUsablePeerName(firstOther.name);
        if (usable) peerName = usable;
      }
    }
  }

  // 4) Generic peer ID fields (ignore school_id / principal_id / head_id since those exist on school DM rows)
  const genericPeerIdCandidates = [
    item.other_id,
    item.other_user_id,
    item.peer_id,
    item.recipient_id,
    item.target_id,
    item.participant_id,
    item.contact_id,
    extractNestedId(item.other_user),
    extractNestedId(item.peer),
    extractNestedId(item.recipient),
    extractNestedId(item.participant),
    extractNestedId(item.other),
    extractNestedId(item.contact),
  ]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);

  if (!isGroup && normUserId && genericPeerIdCandidates.includes(normUserId)) {
    explicitPeerMatchesSelf = true;
  }

  if (!peerId) {
    const firstDistinctGeneric = genericPeerIdCandidates.find(
      (id) => !normUserId || id !== normUserId
    );
    if (firstDistinctGeneric && peerRole !== 'self') {
      peerId = firstDistinctGeneric;
    }
  }

  // 5) Explicit peer names (flat + nested + non-head last message sender)
  const nameCandidates =
    viewerRole === 'head'
      ? [
          item.teacher_name,
          item.out_teacher_name,
          item.teacher_full_name,
          item.parent_name,
          item.out_parent_name,
          item.parent_full_name,
          item.other_name,
          item.other_full_name,
          item.peer_name,
          item.peer_full_name,
          item.other_user_name,
          item.target_name,
          item.target_user_name,
          item.recipient_name,
          item.recipient_full_name,
          item.participant_name,
          item.contact_name,
          extractNestedName(item.teacher),
          extractNestedName(item.parent),
          extractNestedName(item.other_user),
          extractNestedName(item.peer),
          extractNestedName(item.target),
          extractNestedName(item.recipient),
          extractNestedName(item.participant),
          extractNestedName(item.other),
          extractNestedName(item.contact),
        ]
      : [
          item.head_name,
          item.school_head_name,
          item.principal_name,
          item.other_name,
          item.peer_name,
          item.other_user_name,
          item.recipient_name,
          item.participant_name,
          item.contact_name,
          item.teacher_name,
          item.parent_name,
          extractNestedName(item.other_user),
          extractNestedName(item.peer),
          extractNestedName(item.other),
          extractNestedName(item.teacher),
          extractNestedName(item.parent),
        ];

  if (!peerName) {
    for (const cand of nameCandidates) {
      const usable = isUsablePeerName(cand);
      if (usable) {
        peerName = usable;
        break;
      }
    }
  }

  // Last-message sender fallback for Principal when row carries last_sender_name / last_message object
  if (viewerRole === 'head') {
    const lastMsgObj =
      item.last_message && typeof item.last_message === 'object' && !Array.isArray(item.last_message)
        ? (item.last_message as Record<string, any>)
        : null;
    const lastSenderRole = normalizeCompareText(
      item.last_sender_role ?? lastMsgObj?.sender_role ?? lastMsgObj?.role ?? ''
    );
    const lastSenderId = String(
      item.last_sender_id ?? lastMsgObj?.sender_id ?? ''
    ).trim();
    const lastSenderName = String(
      item.last_sender_name ?? lastMsgObj?.sender_name ?? ''
    ).trim();
    const isNonSelfSender =
      !isHeadLikeRole(lastSenderRole) &&
      (!normUserId || !lastSenderId || lastSenderId !== normUserId);

    if (isNonSelfSender) {
      if (!peerId && lastSenderId && (!normUserId || lastSenderId !== normUserId)) {
        peerId = lastSenderId;
      }
      if (!peerRole && (lastSenderRole === 'teacher' || lastSenderRole === 'parent')) {
        peerRole = lastSenderRole;
      }
      if (!peerName && lastSenderName) {
        const usable = isUsablePeerName(lastSenderName);
        if (usable && !isGenericHeadDmTitle(usable)) {
          peerName = usable;
        }
      }
    }
  }

  // Check explicit teacher_id AND parent_id both null/empty (DB self-row shape)
  const hasExplicitTeacherKey = 'teacher_id' in item || 'out_teacher_id' in item;
  const hasExplicitParentKey = 'parent_id' in item || 'out_parent_id' in item;
  const hasExplicitNullTeacherAndParent =
    hasExplicitTeacherKey &&
    hasExplicitParentKey &&
    !teacherId &&
    !parentId;

  return {
    peerId,
    peerRole,
    peerName,
    hasDistinctPeerId: Boolean(peerId),
    hasDistinctPeerName: Boolean(peerName),
    hasExplicitNullTeacherAndParent,
    participantsOnlySelf,
    pairedSelfIds,
    explicitPeerMatchesSelf,
  };
}

/**
 * Detects whether a raw chat list row is a TRUE self-conversation.
 * Never hides based on title 'Principal Office' alone or school_id / principal_id / head_id fields.
 * Never hides legitimate Principal<->Teacher/Parent DMs or group chats.
 */
export function isSelfConversationRow(
  item: Record<string, any>,
  viewerRole?: UserRole,
  viewerUserId?: string,
  _viewerSchoolId?: string
): boolean {
  if (!item || typeof item !== 'object') return false;

  const kind = normalizeCompareText(item.kind);
  const isGroup = kind.includes('group') || kind.includes('class');
  if (isGroup) return false;

  if (
    item.is_self === true ||
    item.is_self === 'true' ||
    item.is_self === 1 ||
    item.is_self_chat === true ||
    item.is_self_chat === 'true' ||
    item.self_chat === true ||
    item.self_chat === 'true' ||
    item.isSelf === true
  ) {
    return true;
  }

  const peer = extractPeerInfo(item, viewerRole, viewerUserId);
  if (peer.pairedSelfIds) return true;

  const hasDistinctPeer = peer.hasDistinctPeerId || peer.hasDistinctPeerName;

  if (viewerRole === 'teacher' || viewerRole === 'parent') {
    if (peer.participantsOnlySelf && !hasDistinctPeer) return true;
    if (peer.explicitPeerMatchesSelf && !hasDistinctPeer) return true;
    if (peer.peerRole === viewerRole && !hasDistinctPeer) return true;
    return false;
  }

  if (viewerRole === 'head') {
    // Explicit participant list contains only the Principal themselves
    if (peer.participantsOnlySelf && !hasDistinctPeer) return true;

    // A conversation with a distinct teacher/parent peer ID or peer name MUST show (even if titled 'Principal Office')
    if (hasDistinctPeer) return false;

    // No distinct peer ID and no distinct peer name: hide true self rows
    if (peer.explicitPeerMatchesSelf) return true;
    if (peer.hasExplicitNullTeacherAndParent) return true;
    if (isHeadLikeRole(peer.peerRole)) return true;
    if (peer.peerRole === 'teacher' || peer.peerRole === 'parent') return false;
    if (
      kind === 'head' ||
      kind === 'principal' ||
      kind === 'principal_office' ||
      kind === 'office' ||
      kind === 'self'
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Lightweight guard on an already-mapped ChatConversationItem.
 * NEVER hides based on title 'Principal Office' or kind 'head' alone.
 */
export function isSelfConversationItem(
  chat: ChatConversationItem | null | undefined,
  viewerRole?: UserRole,
  viewerUserId?: string,
  _viewerSchoolId?: string
): boolean {
  if (!chat) return false;
  const kind = normalizeCompareText(chat.kind);
  if (kind.includes('group') || kind.includes('class')) return false;

  const normUserId = String(viewerUserId ?? '').trim();
  const otherId = String(chat.other_id ?? '').trim();
  if (normUserId && otherId && otherId === normUserId) return true;

  if (viewerRole === 'head' && !otherId && isHeadLikeRole(chat.other_role)) {
    return true;
  }
  return false;
}

function resolveChatTitle(
  item: Record<string, any>,
  kind: string,
  otherRole: string,
  viewerRole?: UserRole,
  viewerUserId?: string
): string {
  const isGroup = kind.includes('group') || kind.includes('class');
  const rawTitle = String(item.title ?? '').trim();

  if (isGroup && !isBlankOrUnknownName(rawTitle)) {
    return rawTitle;
  }

  // For Principal DMs, prefer peer name over generic / 'Principal Office' row titles
  if (viewerRole === 'head') {
    const peer = extractPeerInfo(item, 'head', viewerUserId);
    if (peer.peerName && !isGenericHeadDmTitle(peer.peerName)) return peer.peerName;
    if (!isGenericHeadDmTitle(rawTitle)) {
      return rawTitle;
    }
    if (peer.peerRole === 'teacher') return 'Teacher';
    if (peer.peerRole === 'parent') return 'Parent';
    return 'Direct Chat';
  }

  if (!isBlankOrUnknownName(rawTitle) && rawTitle.toLowerCase() !== 'chat') {
    return rawTitle;
  }

  const peer = extractPeerInfo(item, viewerRole, viewerUserId);
  if (peer.peerName) {
    return peer.peerName;
  }

  if (isHeadChatKind(kind, otherRole)) {
    return 'Principal';
  }

  return 'Chat';
}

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

function headChatReadKey(schoolId: string, headId: string): string {
  return `head_chat_last_read_${schoolId}_${headId}`;
}

export function getHeadChatLastReadMap(schoolId: string, headId: string): Record<string, string> {
  if (!schoolId || !headId) return {};
  try {
    const raw = localStorage.getItem(headChatReadKey(schoolId, headId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.trim()) {
        out[k] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function markHeadChatRead(
  schoolId: string,
  headId: string,
  conversationId: string,
  isoTimestamp?: string
): void {
  if (!schoolId || !headId || !conversationId) return;
  try {
    const map = getHeadChatLastReadMap(schoolId, headId);
    const candidateIso = isoTimestamp && Number.isFinite(Date.parse(isoTimestamp))
      ? isoTimestamp
      : new Date().toISOString();
    const prevMs = map[conversationId] ? Date.parse(map[conversationId]) : 0;
    const nextMs = Date.parse(candidateIso);
    if (!Number.isFinite(prevMs) || nextMs >= prevMs) {
      map[conversationId] = candidateIso;
      localStorage.setItem(headChatReadKey(schoolId, headId), JSON.stringify(map));
    }
  } catch {
    // Non-fatal storage error
  }
}

interface RememberedPeerMeta {
  peerId?: string;
  peerRole?: string;
  peerName?: string;
}

function headPeerMetaKey(schoolId: string, headId: string): string {
  return `head_chat_peer_meta_${schoolId}_${headId}`;
}

export function getRememberedHeadPeerMap(
  schoolId: string,
  headId: string
): Record<string, RememberedPeerMeta> {
  if (!schoolId || !headId) return {};
  try {
    const raw = localStorage.getItem(headPeerMetaKey(schoolId, headId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, RememberedPeerMeta> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const rec = v as Record<string, any>;
        const peerId = String(rec.peerId ?? '').trim();
        const peerRole = String(rec.peerRole ?? '').trim().toLowerCase();
        const peerName = String(rec.peerName ?? '').trim();
        if (peerId || peerRole || peerName) {
          out[k] = {
            ...(peerId ? { peerId } : {}),
            ...(peerRole ? { peerRole } : {}),
            ...(peerName && !isGenericHeadDmTitle(peerName) ? { peerName } : {}),
          };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveRememberedHeadPeer(
  schoolId: string,
  headId: string,
  conversationId: string,
  meta: RememberedPeerMeta
): void {
  if (!schoolId || !headId || !conversationId) return;
  const peerId = String(meta.peerId ?? '').trim();
  const peerRole = String(meta.peerRole ?? '').trim().toLowerCase();
  const peerName = String(meta.peerName ?? '').trim();
  const validPeerId = peerId && peerId !== headId ? peerId : '';
  const validPeerName = peerName && !isGenericHeadDmTitle(peerName) ? peerName : '';
  if (!validPeerId && !peerRole && !validPeerName) return;
  try {
    const map = getRememberedHeadPeerMap(schoolId, headId);
    const prev = map[conversationId] || {};
    map[conversationId] = {
      ...(validPeerId || prev.peerId ? { peerId: validPeerId || prev.peerId } : {}),
      ...(peerRole || prev.peerRole ? { peerRole: peerRole || prev.peerRole } : {}),
      ...(validPeerName || prev.peerName ? { peerName: validPeerName || prev.peerName } : {}),
    };
    localStorage.setItem(headPeerMetaKey(schoolId, headId), JSON.stringify(map));
  } catch {
    // Non-fatal storage error
  }
}

function parseTimestampMs(value?: string | null): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

interface DeletedChatRecord {
  deletedAt: string;
  lastAtAtDelete: string;
  lastMessageAtDelete: string;
}

function deletedChatsStorageKey(role: UserRole, userId: string, schoolId?: string): string {
  const scope =
    role === 'head' && schoolId ? `${role}:${schoolId}:${userId}` : `${role}:${userId}`;
  return `chat_deleted_conversations:${scope}`;
}

function getDeletedChatsMap(
  role: UserRole,
  userId: string,
  schoolId?: string
): Record<string, DeletedChatRecord> {
  if (!userId) return {};
  try {
    const raw = localStorage.getItem(deletedChatsStorageKey(role, userId, schoolId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, DeletedChatRecord> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const rec = v as Record<string, any>;
        out[k] = {
          deletedAt: String(rec.deletedAt ?? ''),
          lastAtAtDelete: String(rec.lastAtAtDelete ?? ''),
          lastMessageAtDelete: String(rec.lastMessageAtDelete ?? ''),
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveDeletedChatsMap(
  role: UserRole,
  userId: string,
  map: Record<string, DeletedChatRecord>,
  schoolId?: string
): boolean {
  if (!userId) return false;
  try {
    localStorage.setItem(deletedChatsStorageKey(role, userId, schoolId), JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

export function unhideDeletedChat(
  role: UserRole,
  userId: string,
  conversationId: string,
  schoolId?: string
): void {
  if (!userId || !conversationId) return;
  const map = getDeletedChatsMap(role, userId, schoolId);
  if (!(conversationId in map)) return;
  delete map[conversationId];
  saveDeletedChatsMap(role, userId, map, schoolId);
}

function filterHiddenDeletedChats(
  chats: ChatConversationItem[],
  role: UserRole,
  userId: string,
  schoolId?: string
): ChatConversationItem[] {
  const map = getDeletedChatsMap(role, userId, schoolId);
  const keys = Object.keys(map);
  if (keys.length === 0) return chats;

  let mapMutated = false;
  const visible = chats.filter((chat) => {
    const rec = map[chat.conversation_id];
    if (!rec) return true;

    const chatLastMs = parseTimestampMs(chat.last_at);
    const deleteLastMs = parseTimestampMs(rec.lastAtAtDelete);
    const deletedAtMs = parseTimestampMs(rec.deletedAt);

    const hasNewerTimestamp =
      deleteLastMs > 0
        ? chatLastMs > deleteLastMs
        : chatLastMs > deletedAtMs;
    const becameNonEmptyWithUnread =
      !rec.lastAtAtDelete &&
      !rec.lastMessageAtDelete &&
      Boolean(chat.last_message) &&
      chat.unread_count > 0;

    if (hasNewerTimestamp || becameNonEmptyWithUnread) {
      delete map[chat.conversation_id];
      mapMutated = true;
      return true;
    }

    return false;
  });

  if (mapMutated) {
    saveDeletedChatsMap(role, userId, map, schoolId);
  }
  return visible;
}

/**
 * Deletes/hides a conversation FOR THE CURRENT USER ONLY (never deletes the other participant's copy).
 * Persists per-user deleted state locally keyed by user role & ID; reappears only if a newer message arrives later.
 */
export async function deleteChatForUser(params: {
  role: UserRole;
  userId: string;
  conversation: ChatConversationItem;
  schoolId?: string;
}): Promise<{ success: boolean; error?: string }> {
  const { role, userId, conversation, schoolId } = params;
  if (!userId || !conversation?.conversation_id) {
    return { success: false, error: 'Could not delete this chat. Please try again.' };
  }

  const deletedAt = new Date().toISOString();
  const map = getDeletedChatsMap(role, userId, schoolId);
  map[conversation.conversation_id] = {
    deletedAt,
    lastAtAtDelete: conversation.last_at || '',
    lastMessageAtDelete: conversation.last_message || '',
  };

  const saved = saveDeletedChatsMap(role, userId, map, schoolId);
  if (!saved) {
    return {
      success: false,
      error: 'Could not save deletion on this device. Please try again.',
    };
  }

  if (role === 'head' && schoolId) {
    markHeadChatRead(schoolId, userId, conversation.conversation_id, conversation.last_at || deletedAt);
  }

  invalidateChatsCache(role, userId, schoolId);
  return { success: true };
}

function mapChatRow(
  item: any,
  viewerRole?: UserRole,
  viewerUserId?: string
): ChatConversationItem | null {
  if (!item || typeof item !== 'object') return null;
  const conversationId = String(item.conversation_id ?? item.id ?? '').trim();
  if (!conversationId) return null;

  const rawUnreadVal =
    item.unread_count ??
    item.unread ??
    item.unread_messages ??
    item.unread_messages_count ??
    item.unread_msg_count ??
    item.new_messages ??
    item.out_unread_count ??
    0;
  const rawUnread = Number(rawUnreadVal);

  const kind = String(item.kind ?? '').trim().toLowerCase();
  const peer = extractPeerInfo(item, viewerRole, viewerUserId);
  const otherRole = peer.peerRole;
  const otherId = peer.peerId;
  const title = resolveChatTitle(item, kind, otherRole, viewerRole, viewerUserId);

  // Extract last message from string or nested object across plausible gateway field names
  const lastMsgCandidate =
    item.last_message ??
    item.latest_message ??
    item.last_msg ??
    item.out_last_message ??
    item.last_message_body ??
    item.last_message_text ??
    item.last_body ??
    item.preview ??
    item.snippet ??
    item.message ??
    item.body;

  let lastMsgObj: Record<string, any> | null = null;
  let lastMessageText = '';
  if (lastMsgCandidate && typeof lastMsgCandidate === 'object' && !Array.isArray(lastMsgCandidate)) {
    lastMsgObj = lastMsgCandidate as Record<string, any>;
    const objText =
      lastMsgObj.body ??
      lastMsgObj.message ??
      lastMsgObj.text ??
      lastMsgObj.content ??
      lastMsgObj.caption ??
      '';
    lastMessageText = typeof objText === 'string' ? objText.trim() : '';
  } else if (typeof lastMsgCandidate === 'string') {
    lastMessageText = lastMsgCandidate.trim();
  }

  // Fallback text fields if top-level last_message was an object without text
  if (!lastMessageText) {
    const fallbackText =
      item.last_message_body ??
      item.last_message_text ??
      item.last_body ??
      item.preview ??
      item.snippet;
    if (typeof fallbackText === 'string') {
      lastMessageText = fallbackText.trim();
    }
  }

  const rawMediaTypeVal =
    item.last_media_type ??
    item.out_last_media_type ??
    item.last_message_media_type ??
    item.last_attachment_type ??
    item.media_type ??
    item.attachment_type ??
    item.media_kind ??
    lastMsgObj?.media_type ??
    lastMsgObj?.attachment_type ??
    lastMsgObj?.media_kind;
  const lastMediaType = normalizeMediaType(rawMediaTypeVal);

  const hasLastAttachment = Boolean(
    !lastMediaType &&
      ((typeof rawMediaTypeVal === 'string' && rawMediaTypeVal.trim().length > 0) ||
        item.last_media_url ||
        item.last_attachment_url ||
        item.has_attachment === true ||
        lastMsgObj?.media_url ||
        lastMsgObj?.attachment_url)
  );

  const rawLastAt =
    item.last_at ??
    item.out_last_at ??
    item.last_message_at ??
    item.last_msg_at ??
    item.latest_message_at ??
    lastMsgObj?.created_at ??
    lastMsgObj?.sent_at ??
    lastMsgObj?.timestamp ??
    item.updated_at ??
    item.last_updated_at ??
    item.created_at ??
    '';

  return {
    conversation_id: conversationId,
    kind,
    title,
    last_message: lastMessageText,
    last_at: typeof rawLastAt === 'string' ? rawLastAt.trim() : '',
    unread_count: Number.isFinite(rawUnread) && rawUnread > 0 ? Math.round(rawUnread) : 0,
    ...(otherId ? { other_id: otherId } : {}),
    ...(otherRole ? { other_role: otherRole } : {}),
    ...(lastMediaType ? { last_media_type: lastMediaType } : {}),
    ...(hasLastAttachment ? { has_last_attachment: true } : {}),
  };
}

function mapStartConversation(
  row: Record<string, any>,
  fallbackTitle: string,
  fallbackKind: string = 'direct',
  viewerRole?: UserRole,
  peerMeta?: { other_id?: string; other_role?: string },
  viewerUserId?: string
): ChatConversationItem | null {
  const nested =
    row.conversation && typeof row.conversation === 'object'
      ? (row.conversation as Record<string, any>)
      : null;
  const merged = nested ? { ...nested, ...row } : row;
  const conversationId = String(
    row.conversation_id ?? nested?.conversation_id ?? nested?.id ?? row.id ?? ''
  ).trim();
  if (!conversationId) return null;

  const rawTitle = String(row.title ?? nested?.title ?? '').trim();
  const kind = String(
    row.kind ?? nested?.kind ?? fallbackKind
  ).trim().toLowerCase();
  const extracted = extractPeerInfo(merged, viewerRole, viewerUserId);
  const otherId = String(
    peerMeta?.other_id ?? row.other_id ?? nested?.other_id ?? extracted.peerId ?? ''
  ).trim();
  const otherRole = String(
    peerMeta?.other_role ?? row.other_role ?? nested?.other_role ?? extracted.peerRole ?? ''
  ).trim().toLowerCase();

  let title: string;
  if (viewerRole === 'head') {
    const cleanFallback = String(fallbackTitle ?? '').trim();
    if (cleanFallback && !isGenericHeadDmTitle(cleanFallback)) {
      title = cleanFallback;
    } else if (extracted.peerName && !isGenericHeadDmTitle(extracted.peerName)) {
      title = extracted.peerName;
    } else if (rawTitle && !isGenericHeadDmTitle(rawTitle)) {
      title = rawTitle;
    } else if (otherRole === 'teacher') {
      title = 'Teacher';
    } else if (otherRole === 'parent') {
      title = 'Parent';
    } else {
      title = 'Direct Chat';
    }
  } else {
    title = rawTitle || fallbackTitle || 'Chat';
  }

  return {
    conversation_id: conversationId,
    kind,
    title,
    last_message: String(row.last_message ?? nested?.last_message ?? '').trim(),
    last_at: String(row.last_at ?? nested?.last_at ?? '').trim(),
    unread_count: 0,
    ...(otherId ? { other_id: otherId } : {}),
    ...(otherRole ? { other_role: otherRole } : {}),
  };
}

export function getTotalUnreadCount(chats: ChatConversationItem[]): number {
  return chats.reduce(
    (sum, chat) => sum + (Number.isFinite(chat.unread_count) && chat.unread_count > 0 ? chat.unread_count : 0),
    0
  );
}

function chatListCacheKey(role: UserRole, userId: string, schoolId?: string): string {
  return `chat:list:${role}:${schoolId || ''}:${userId}`;
}

export function peekChatsCache(
  role: UserRole,
  userId: string,
  schoolId?: string
): ChatConversationItem[] | null {
  if (!userId) return null;
  const hit = getCached<ChatListResult>(chatListCacheKey(role, userId, schoolId));
  if (!hit || !hit.value.success) return null;
  const nonSelf = hit.value.chats.filter(
    (c) => !isSelfConversationItem(c, role, userId, schoolId)
  );
  return filterHiddenDeletedChats(nonSelf, role, userId, schoolId);
}

export function invalidateChatsCache(role: UserRole, userId: string, schoolId?: string): void {
  if (!userId) return;
  invalidateCachePrefix(chatListCacheKey(role, userId, schoolId));
}

/**
 * Fetch chat list for active teacher, parent, or head account.
 */
export async function getChats(
  role: UserRole,
  userId: string,
  pin: string,
  headAuth?: HeadChatAuth,
  options?: { force?: boolean }
): Promise<ChatListResult> {
  if (!userId || (role !== 'head' && !pin) || (role === 'head' && !headAuth?.accessToken)) {
    return {
      success: false,
      chats: [],
      error: 'Please sign in again to view your chats.',
    };
  }

  const key = chatListCacheKey(role, userId, headAuth?.schoolId);
  return fetchDeduped(
    key,
    () => fetchChatsInternal(role, userId, pin, headAuth),
    {
      ttlMs: 15_000,
      force: options?.force,
      shouldCache: (r) => r.success,
    }
  );
}

async function fetchChatsInternal(
  role: UserRole,
  userId: string,
  pin: string,
  headAuth?: HeadChatAuth
): Promise<ChatListResult> {
  try {
    const { data, error } =
      role === 'head'
        ? await gatewayAction('head_get_chats', {
            access_token: headAuth!.accessToken,
            head_id: userId,
            school_id: headAuth!.schoolId,
          })
        : await gatewayRpc(
            role === 'teacher' ? 'get_teacher_chats' : 'get_parent_chats',
            getAuthArgs(role, userId, pin)
          );
    if (error) {
      if (role === 'head' && isUnknownActionError(error)) {
        return { success: false, chats: [], error: HEAD_CHAT_NOT_DEPLOYED_ERROR };
      }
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
      if (isSelfConversationRow(item, role, userId, headAuth?.schoolId)) return;
      const mapped = mapChatRow(item, role, userId);
      if (mapped && !isSelfConversationItem(mapped, role, userId, headAuth?.schoolId)) {
        chats.push(mapped);
      }
    });

    // Head-only bounded preview, peer-name & client-side unread hydration:
    // If head_get_chats omits last-message previews, unread counts, or peer names, inspect up to 12
    // conversations (concurrency 3) once per call without modifying Teacher/Parent flows.
    if (role === 'head' && headAuth?.schoolId && chats.length > 0) {
      const lastReadMap = getHeadChatLastReadMap(headAuth.schoolId, userId);
      const rememberedMap = getRememberedHeadPeerMap(headAuth.schoolId, userId);

      // Backfill missing other_id/other_role from remembered peer metadata (never overrides server name yet)
      for (const chat of chats) {
        const isGroup = chat.kind.includes('group') || chat.kind.includes('class');
        if (isGroup) continue;
        const mem = rememberedMap[chat.conversation_id];
        if (!chat.other_id && mem?.peerId && mem.peerId !== userId) {
          chat.other_id = mem.peerId;
        }
        if (!chat.other_role && (mem?.peerRole === 'teacher' || mem?.peerRole === 'parent')) {
          chat.other_role = mem.peerRole;
        }
      }

      // Reconcile server-supplied unread_count against local last-read timestamp first
      for (const chat of chats) {
        const lastReadIso = lastReadMap[chat.conversation_id];
        if (lastReadIso && chat.last_at) {
          const lastAtMs = parseTimestampMs(chat.last_at);
          const readMs = parseTimestampMs(lastReadIso);
          if (lastAtMs > 0 && readMs > 0 && lastAtMs <= readMs) {
            chat.unread_count = 0;
          }
        }
      }

      const MAX_HYDRATE = 12;
      const CONCURRENCY = 3;
      const toHydrate = chats
        .filter((chat) => {
          const isGroup = chat.kind.includes('group') || chat.kind.includes('class');
          const missingPreview =
            !chat.last_message && !chat.last_media_type && !chat.has_last_attachment;
          const missingPeerName = !isGroup && isGenericHeadDmTitle(chat.title);
          const lastReadIso = lastReadMap[chat.conversation_id];
          const readMs = parseTimestampMs(lastReadIso);
          const lastAtMs = parseTimestampMs(chat.last_at);
          const alreadyReadUpToLastAt = readMs > 0 && lastAtMs > 0 && lastAtMs <= readMs;
          const needsUnreadCheck = chat.unread_count === 0 && !alreadyReadUpToLastAt;
          return missingPreview || missingPeerName || needsUnreadCheck;
        })
        .slice(0, MAX_HYDRATE);

      for (let i = 0; i < toHydrate.length; i += CONCURRENCY) {
        const batch = toHydrate.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async (chat) => {
            try {
              const msgRes = await getChatMessages('head', userId, '', chat.conversation_id, headAuth);
              if (!msgRes.success || msgRes.messages.length === 0) return;

              // Find newest message (timestamp-aware, fallback last element)
              let newest = msgRes.messages[msgRes.messages.length - 1];
              let newestMs = parseTimestampMs(newest.created_at);
              for (const m of msgRes.messages) {
                const ms = parseTimestampMs(m.created_at);
                if (ms > newestMs) {
                  newest = m;
                  newestMs = ms;
                }
              }

              const isGroup = chat.kind.includes('group') || chat.kind.includes('class');
              if (!isGroup) {
                const incomingNonHead = msgRes.messages.filter(
                  (m) =>
                    m.is_mine === false &&
                    !isHeadLikeRole(m.sender_role) &&
                    (!m.sender_id || m.sender_id !== userId)
                );
                if (!chat.other_id) {
                  const withSenderId = incomingNonHead.find(
                    (m) => Boolean(m.sender_id && m.sender_id !== userId)
                  );
                  if (withSenderId?.sender_id) {
                    chat.other_id = withSenderId.sender_id;
                  }
                }
                if (isGenericHeadDmTitle(chat.title)) {
                  const peerMsg = incomingNonHead.find(
                    (m) => m.sender_name && !isGenericHeadDmTitle(m.sender_name)
                  );
                  if (peerMsg) {
                    chat.title = peerMsg.sender_name.trim();
                    if (!chat.other_role && (peerMsg.sender_role === 'teacher' || peerMsg.sender_role === 'parent')) {
                      chat.other_role = peerMsg.sender_role;
                    }
                  }
                }
              }

              if (!chat.last_message && !chat.last_media_type && !chat.has_last_attachment) {
                chat.last_message = String(newest.body ?? '').trim();
                if (newest.media_type) {
                  chat.last_media_type = newest.media_type;
                } else if (newest.media_url) {
                  chat.has_last_attachment = true;
                }
              }
              if (newest.created_at && (!chat.last_at || newestMs > parseTimestampMs(chat.last_at))) {
                chat.last_at = newest.created_at;
              }

              const lastReadIso = lastReadMap[chat.conversation_id];
              const readMs = parseTimestampMs(lastReadIso);
              if (readMs > 0) {
                // Count incoming messages newer than the last time Head opened this chat
                const unread = msgRes.messages.filter(
                  (m) => m.is_mine === false && parseTimestampMs(m.created_at) > readMs
                ).length;
                chat.unread_count = unread;
              } else if (chat.unread_count === 0) {
                // Never opened on this device: count incoming messages from other participants
                const unread = msgRes.messages.filter((m) => m.is_mine === false).length;
                chat.unread_count = unread;
              }
            } catch {
              // Keep base chat row if individual preview fetch fails
            }
          })
        );
      }

      // Resolve any remaining missing/generic DM titles by looking up peer ID in head_get_chat_contacts
      const unresolvedWithPeerId = chats.filter((chat) => {
        const isGroup = chat.kind.includes('group') || chat.kind.includes('class');
        return !isGroup && Boolean(chat.other_id) && isGenericHeadDmTitle(chat.title);
      });
      if (unresolvedWithPeerId.length > 0) {
        try {
          const contactsRes = await getChatContacts('head', userId, '', headAuth);
          if (contactsRes.success && contactsRes.contacts.length > 0) {
            const byId = new Map<string, ChatContactItem>();
            contactsRes.contacts.forEach((c) => {
              if (c.id) byId.set(c.id.trim().toLowerCase(), c);
            });
            unresolvedWithPeerId.forEach((chat) => {
              const hit = byId.get(String(chat.other_id || '').trim().toLowerCase());
              if (hit && hit.name && !isGenericHeadDmTitle(hit.name)) {
                chat.title = hit.name;
                if (!chat.other_role && (hit.role === 'teacher' || hit.role === 'parent')) {
                  chat.other_role = hit.role;
                }
              }
            });
          }
        } catch {
          // Keep fallback title if contacts lookup fails
        }
      }

      // Final fallback to remembered peer name (from New Chat / prior resolution) & persist resolved names
      for (const chat of chats) {
        const isGroup = chat.kind.includes('group') || chat.kind.includes('class');
        if (isGroup) continue;
        if (isGenericHeadDmTitle(chat.title)) {
          const mem = rememberedMap[chat.conversation_id];
          if (mem?.peerName && !isGenericHeadDmTitle(mem.peerName)) {
            chat.title = mem.peerName;
            if (!chat.other_role && (mem.peerRole === 'teacher' || mem.peerRole === 'parent')) {
              chat.other_role = mem.peerRole;
            }
          }
        }
        if (!isGenericHeadDmTitle(chat.title)) {
          saveRememberedHeadPeer(headAuth.schoolId, userId, chat.conversation_id, {
            peerId: chat.other_id,
            peerRole: chat.other_role,
            peerName: chat.title,
          });
        }
      }

      chats.sort((a, b) => parseTimestampMs(b.last_at) - parseTimestampMs(a.last_at));
    }

    const visibleChats = filterHiddenDeletedChats(chats, role, userId, headAuth?.schoolId);
    return { success: true, chats: visibleChats };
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
  conversationId: string,
  headAuth?: HeadChatAuth
): Promise<ChatMessagesResult> {
  if (
    !userId ||
    !conversationId ||
    (role !== 'head' && !pin) ||
    (role === 'head' && !headAuth?.accessToken)
  ) {
    return {
      success: false,
      messages: [],
      error: 'Could not load messages. Please try again.',
    };
  }

  try {
    const { data, error } =
      role === 'head'
        ? await gatewayAction('head_get_chat_messages', {
            access_token: headAuth!.accessToken,
            head_id: userId,
            school_id: headAuth!.schoolId,
            conversation_id: conversationId,
          })
        : await gatewayRpc(
            role === 'teacher' ? 'get_teacher_chat_messages' : 'get_parent_chat_messages',
            {
              ...getAuthArgs(role, userId, pin),
              p_conversation_id: conversationId,
            }
          );

    if (error) {
      if (role === 'head' && isUnknownActionError(error)) {
        return { success: false, messages: [], error: HEAD_CHAT_NOT_DEPLOYED_ERROR };
      }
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
    const relativePathsToResolve: { index: number; path: string }[] = [];

    rawMessages.forEach((item: any, idx: number) => {
      if (!item || typeof item !== 'object') return;
      const body = String(item.body ?? item.message ?? '');
      const createdAt = String(item.created_at ?? '').trim();
      const senderRole = String(
        item.sender_role ?? item.sender_type ?? item.role ?? item.author_role ?? ''
      )
        .trim()
        .toLowerCase();
      let senderName = String(item.sender_name ?? '').trim();
      if (isBlankOrUnknownName(senderName) && isHeadChatKind('', senderRole)) {
        senderName = 'Principal Office';
      }
      const id = String(item.id ?? item.message_id ?? `${createdAt}-${idx}`).trim();

      const mediaType = normalizeMediaType(
        item.media_type ?? item.attachment_type ?? item.media_kind
      );
      const rawMediaUrl = String(item.media_url ?? item.attachment_url ?? '').trim();
      let safeMediaUrl: string | null = null;
      if (rawMediaUrl) {
        if (isSafeMediaUrl(rawMediaUrl)) {
          safeMediaUrl = rawMediaUrl;
        } else if (isSafeRelativeStoragePath(rawMediaUrl)) {
          const cached = signedReadUrlCache.get(rawMediaUrl);
          if (cached && isSafeMediaUrl(cached)) {
            safeMediaUrl = cached;
          } else if (!readUrlActionMissing) {
            relativePathsToResolve.push({ index: messages.length, path: rawMediaUrl });
          }
        }
      }

      let isMine: boolean | undefined;
      if (typeof item.is_mine === 'boolean') {
        isMine = item.is_mine;
      } else if (typeof item.isMine === 'boolean') {
        isMine = item.isMine;
      } else if (typeof item.mine === 'boolean') {
        isMine = item.mine;
      } else if (role === 'head' && senderRole && isHeadChatKind('', senderRole)) {
        isMine = true;
      } else if (item.sender_id && String(item.sender_id).trim() === userId) {
        const roleMismatch =
          senderRole &&
          ((role === 'parent' && !senderRole.includes('parent')) ||
            (role === 'teacher' && !senderRole.includes('teacher')) ||
            (role === 'head' && !isHeadChatKind('', senderRole)));
        isMine = !roleMismatch;
      } else if (item.sender_id && String(item.sender_id).trim().length > 0) {
        isMine = false;
      }

      const senderId = String(item.sender_id ?? item.author_id ?? '').trim();
      messages.push({
        id,
        ...(senderId ? { sender_id: senderId } : {}),
        sender_name: senderName,
        ...(senderRole ? { sender_role: senderRole } : {}),
        body,
        created_at: createdAt,
        is_mine: isMine,
        ...(safeMediaUrl ? { media_url: safeMediaUrl } : {}),
        ...(mediaType ? { media_type: mediaType } : {}),
      });
    });

    if (relativePathsToResolve.length > 0 && !readUrlActionMissing) {
      await Promise.all(
        relativePathsToResolve.map(async ({ index, path }) => {
          try {
            const { data: readData, error: readErr } = await gatewayCreateChatMediaReadUrl({
              role,
              user_id: userId,
              pin,
              conversation_id: conversationId,
              bucket: CHAT_MEDIA_BUCKET,
              path,
            });
            if (readErr) {
              if (isUnknownActionError(readErr)) {
                readUrlActionMissing = true;
              }
              return;
            }
            const readRow = extractFirstRow(readData);
            const signedUrl = String(
              readRow?.signed_url ?? readRow?.url ?? readRow?.read_url ?? ''
            ).trim();
            if (isSafeMediaUrl(signedUrl)) {
              signedReadUrlCache.set(path, signedUrl);
              messages[index].media_url = signedUrl;
            }
          } catch {
            // Keep message visible without media if read-URL signing fails
          }
        })
      );
    }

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
 * Upload an image or video attachment to the scoped chat-media bucket path via the gateway.
 */
export async function uploadChatMedia(params: {
  role: UserRole;
  userId: string;
  pin: string;
  schoolId?: string;
  conversationId: string;
  file: File;
  mediaType: ChatMediaType;
  ext: string;
  contentType: string;
  headAccessToken?: string;
}): Promise<ChatMediaUploadResult> {
  const {
    role,
    userId,
    pin,
    schoolId,
    conversationId,
    file,
    mediaType,
    ext,
    contentType,
    headAccessToken,
  } = params;

  if (
    !userId ||
    !conversationId ||
    (role !== 'head' && !pin) ||
    (role === 'head' && !headAccessToken)
  ) {
    return {
      success: false,
      error: 'Please sign in again before sending photos or videos.',
    };
  }

  const safeSchool = sanitizePathSegment(schoolId || 'school', 'school');
  const safeConv = sanitizePathSegment(conversationId, 'conv');
  const safeUser = sanitizePathSegment(userId, 'user');
  const safeExt = sanitizePathSegment(ext, mediaType === 'video' ? 'mp4' : 'jpg').toLowerCase();
  const objectPath = `${safeSchool}/${safeConv}/${safeUser}/${Date.now()}-${randomPathToken()}.${safeExt}`;

  try {
    const { data, error } = await gatewayCreateChatMediaUploadUrl({
      role,
      user_id: userId,
      pin: role === 'head' ? '' : pin,
      ...(role === 'head' ? { access_token: headAccessToken } : {}),
      school_id: schoolId || null,
      conversation_id: conversationId,
      bucket: CHAT_MEDIA_BUCKET,
      path: objectPath,
      content_type: contentType,
      media_type: mediaType,
      file_size: file.size,
    });

    if (error) {
      if (isUnknownActionError(error)) {
        return {
          success: false,
          notEnabled: true,
          error: MEDIA_NOT_ENABLED_ERROR,
        };
      }
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not upload this file right now. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.success === false || row.ok === false)) {
      const code = String(row.error ?? '').toLowerCase();
      if (code.includes('bucket') || code.includes('not_found') || code.includes('disabled')) {
        return {
          success: false,
          notEnabled: true,
          error: MEDIA_NOT_ENABLED_ERROR,
        };
      }
      return {
        success: false,
        error: 'Could not upload this file right now. Please try again.',
      };
    }

    const signedUploadUrl = String(
      row?.signed_url ?? row?.upload_url ?? row?.signedUrl ?? ''
    ).trim();
    const returnedPath = String(row?.path ?? objectPath).trim();
    const resolvedMediaUrl = String(
      row?.media_url ?? row?.public_url ?? row?.read_url ?? row?.url ?? ''
    ).trim();

    if (!isSafeMediaUrl(signedUploadUrl)) {
      return {
        success: false,
        notEnabled: true,
        error: MEDIA_NOT_ENABLED_ERROR,
      };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), MEDIA_UPLOAD_TIMEOUT_MS);
    let putRes: Response;
    try {
      putRes = await fetch(signedUploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': contentType,
        },
        body: file,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!putRes.ok) {
      return {
        success: false,
        error:
          putRes.status === 413
            ? mediaType === 'video'
              ? 'This video is too large. Maximum video size is 25 MB.'
              : 'This photo is too large. Maximum photo size is 10 MB.'
            : 'Could not finish uploading this file. Please try again.',
      };
    }

    if (isSafeMediaUrl(resolvedMediaUrl)) {
      return {
        success: true,
        media_url: resolvedMediaUrl,
        media_type: mediaType,
        path: returnedPath,
      };
    }

    return {
      success: false,
      error: 'Upload finished, but the file link could not be prepared. Please try again.',
    };
  } catch (err) {
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not upload this file right now. Please try again.',
    };
  }
}

/**
 * Send a message (text, media, or media with caption) in a conversation.
 */
export async function sendChatMessage(
  role: UserRole,
  userId: string,
  pin: string,
  conversationId: string,
  body: string,
  media?: { media_url: string; media_type: ChatMediaType },
  headAuth?: HeadChatAuth
): Promise<{ success: boolean; error?: string }> {
  const cleanBody = String(body ?? '').trim();
  const hasMedia = Boolean(media?.media_url && media?.media_type);

  if (hasMedia && !isSafeMediaUrl(media!.media_url)) {
    return {
      success: false,
      error: 'Could not attach this file safely. Please try again.',
    };
  }

  if (
    !userId ||
    !conversationId ||
    (!cleanBody && !hasMedia) ||
    (role !== 'head' && !pin) ||
    (role === 'head' && !headAuth?.accessToken)
  ) {
    return {
      success: false,
      error: 'Please write a message or choose a photo or video before sending.',
    };
  }

  try {
    const { data, error } =
      role === 'head'
        ? await gatewayAction('head_send_chat_message', {
            access_token: headAuth!.accessToken,
            head_id: userId,
            school_id: headAuth!.schoolId,
            conversation_id: conversationId,
            body: cleanBody,
            ...(hasMedia
              ? { media_url: media!.media_url, media_type: media!.media_type }
              : {}),
          })
        : await gatewayRpc(
            role === 'teacher' ? 'send_teacher_chat_message' : 'send_parent_chat_message',
            {
              ...getAuthArgs(role, userId, pin),
              p_conversation_id: conversationId,
              p_body: cleanBody,
              ...(hasMedia
                ? { p_media_url: media!.media_url, p_media_type: media!.media_type }
                : {}),
            }
          );

    if (error) {
      if (role === 'head' && isUnknownActionError(error)) {
        return { success: false, error: HEAD_CHAT_NOT_DEPLOYED_ERROR };
      }
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : hasMedia
            ? 'Could not send this attachment right now. Please try again.'
            : 'Could not send your message. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (isRpcSuccess(row)) {
      invalidateChatsCache(role, userId, headAuth?.schoolId);
      return { success: true };
    }

    return {
      success: false,
      error: hasMedia
        ? 'Could not send this attachment right now. Please try again.'
        : 'Could not send your message. Please try again.',
    };
  } catch (err) {
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : hasMedia
          ? 'Could not send this attachment right now. Please try again.'
          : 'Could not send your message. Please try again.',
    };
  }
}

export interface GetChatContactsOptions {
  allowedClassIds?: string[];
  allowedClassNames?: string[];
  allowedHeadTeacherIds?: string[];
  schoolId?: string;
}

function getStoredHeadSessionForSchool(schoolId?: string): HeadChatAuth & { headId: string } | null {
  if (!schoolId) return null;
  try {
    const rawHead = localStorage.getItem('head_app_session');
    if (rawHead) {
      const parsed = JSON.parse(rawHead);
      if (parsed?.accessToken && parsed?.headId && parsed?.schoolId === schoolId) {
        return {
          headId: String(parsed.headId),
          schoolId: String(parsed.schoolId),
          accessToken: String(parsed.accessToken),
        };
      }
    }
    const rawAccounts = localStorage.getItem('amelina_saved_accounts');
    if (rawAccounts) {
      const list = JSON.parse(rawAccounts);
      if (Array.isArray(list)) {
        for (const acc of list) {
          const hs = acc?.headSession;
          if (acc?.role === 'head' && hs?.accessToken && hs?.headId && hs?.schoolId === schoolId) {
            return {
              headId: String(hs.headId),
              schoolId: String(hs.schoolId),
              accessToken: String(hs.accessToken),
            };
          }
        }
      }
    }
  } catch {
    // Ignore local storage errors
  }
  return null;
}

function isTruthyContactFlag(v: unknown): boolean {
  return v === true || v === 'true' || v === 1 || v === '1';
}

function isFalsyContactFlag(v: unknown): boolean {
  return v === false || v === 'false' || v === 0 || v === '0';
}

function hasInactiveObjectFlags(obj: Record<string, any> | null | undefined): boolean {
  if (!obj || typeof obj !== 'object') return false;
  if (
    isFalsyContactFlag(obj.is_active) ||
    isFalsyContactFlag(obj.out_is_active) ||
    isFalsyContactFlag(obj.active) ||
    isFalsyContactFlag(obj.out_active) ||
    isTruthyContactFlag(obj.is_deleted) ||
    isTruthyContactFlag(obj.out_is_deleted) ||
    isTruthyContactFlag(obj.deleted) ||
    (obj.deleted_at !== null &&
      obj.deleted_at !== undefined &&
      String(obj.deleted_at).trim() !== '') ||
    (obj.out_deleted_at !== null &&
      obj.out_deleted_at !== undefined &&
      String(obj.out_deleted_at).trim() !== '')
  ) {
    return true;
  }
  const st = String(obj.status ?? obj.out_status ?? '').trim().toLowerCase();
  return (
    st === 'inactive' ||
    st === 'deleted' ||
    st === 'deactivated' ||
    st === 'archived' ||
    st === 'disabled' ||
    st === 'removed' ||
    st === 'suspended'
  );
}

function isInactiveOrDeletedContactRow(item: Record<string, any>): boolean {
  if (hasInactiveObjectFlags(item)) return true;
  for (const nestedKey of ['teacher', 'user', 'parent', 'staff', 'class']) {
    const nested = item[nestedKey];
    if (nested && typeof nested === 'object' && !Array.isArray(nested) && hasInactiveObjectFlags(nested)) {
      return true;
    }
  }
  return false;
}

function extractContactClassRefs(item: Record<string, any>): {
  classIds: string[];
  classNames: string[];
  subjectNames: string[];
} {
  const classIds: string[] = [];
  const classNames: string[] = [];
  const subjectNames: string[] = [];
  const pushUnique = (list: string[], val: unknown) => {
    const s = String(val ?? '').trim();
    if (s && !list.includes(s)) list.push(s);
  };

  const singleClassIdCandidates = [
    item.class_id,
    item.out_class_id,
    item.assigned_class_id,
    item.out_assigned_class_id,
    item.head_class_id,
    item.class && typeof item.class === 'object' ? item.class.id ?? item.class.class_id : undefined,
  ];
  singleClassIdCandidates.forEach((v) => pushUnique(classIds, v));

  const singleClassNameCandidates = [
    item.class_name,
    item.out_class_name,
    item.assigned_class_name,
    item.out_assigned_class_name,
    item.class && typeof item.class === 'object'
      ? item.class.class_name ?? item.class.name
      : undefined,
  ];
  singleClassNameCandidates.forEach((v) => pushUnique(classNames, v));

  const singleSubjectCandidates = [
    item.subject_name,
    item.out_subject_name,
    item.subject && typeof item.subject === 'object'
      ? item.subject.subject_name ?? item.subject.name
      : undefined,
  ];
  singleSubjectCandidates.forEach((v) => pushUnique(subjectNames, v));

  for (const arrayKey of [
    'classes',
    'class_ids',
    'teaching_classes',
    'assigned_classes',
    'class_teachers',
    'subjects',
  ]) {
    const arr = item[arrayKey];
    if (!Array.isArray(arr)) continue;
    arr.forEach((el: any) => {
      if (el === null || el === undefined) return;
      if (typeof el === 'string' || typeof el === 'number') {
        const s = String(el).trim();
        if (!s) return;
        if (arrayKey === 'class_ids' || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(s)) {
          pushUnique(classIds, s);
        } else if (arrayKey === 'subjects') {
          pushUnique(subjectNames, s);
        } else {
          pushUnique(classNames, s);
        }
        return;
      }
      if (typeof el === 'object') {
        if (hasInactiveObjectFlags(el)) return;
        if (arrayKey !== 'subjects') {
          pushUnique(classIds, el.class_id ?? el.out_class_id ?? el.id);
          pushUnique(classNames, el.class_name ?? el.out_class_name ?? el.name);
        }
        pushUnique(
          subjectNames,
          el.subject_name ?? el.out_subject_name ?? (arrayKey === 'subjects' ? el.name : undefined)
        );
      }
    });
  }

  return { classIds, classNames, subjectNames };
}

/**
 * Fetch available contacts for starting a new chat.
 */
export async function getChatContacts(
  role: UserRole,
  userId: string,
  pin: string,
  headAuth?: HeadChatAuth,
  options?: GetChatContactsOptions
): Promise<ChatContactsResult> {
  if (!userId || (role !== 'head' && !pin) || (role === 'head' && !headAuth?.accessToken)) {
    return {
      success: false,
      contacts: [],
      error: 'Please sign in again to view contacts.',
    };
  }

  try {
    const rpcName =
      role === 'head'
        ? 'head_get_chat_contacts'
        : role === 'teacher'
          ? 'get_teacher_chat_contacts'
          : 'get_parent_chat_contacts';

    const { data, error } =
      role === 'head'
        ? await gatewayAction('head_get_chat_contacts', {
            access_token: headAuth!.accessToken,
            head_id: userId,
            school_id: headAuth!.schoolId,
          })
        : await gatewayRpc(
            rpcName,
            getAuthArgs(role, userId, pin)
          );
    if (error) {
      if (role === 'head' && isUnknownActionError(error)) {
        return { success: false, contacts: [], error: HEAD_CHAT_NOT_DEPLOYED_ERROR };
      }
      const msg = extractChatErrorMessage(error, rpcName);
      return {
        success: false,
        contacts: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not load contacts. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.success === false || row.ok === false)) {
      const msg = extractChatErrorMessage(row, rpcName);
      return {
        success: false,
        contacts: [],
        error: msg || 'Could not load contacts. Please try again.',
      };
    }

    const collectedRaw: any[] = [];
    const seenRawRefs = new Set<any>();
    const knownHeadTeacherIds = new Set<string>(
      (options?.allowedHeadTeacherIds || [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    );
    const pushItem = (
      item: any,
      inferredRole?: string,
      inheritedClass?: { class_id?: string; class_name?: string; student_name?: string }
    ) => {
      if (!item || typeof item !== 'object' || seenRawRefs.has(item)) return;
      seenRawRefs.add(item);
      const patched: Record<string, any> = { ...item };
      if (
        inferredRole &&
        !patched.role &&
        !patched.user_role &&
        !patched.contact_role &&
        !patched.type &&
        !patched.user_type
      ) {
        patched.role = inferredRole;
      }
      if (inheritedClass?.class_id && !patched.class_id && !patched.out_class_id) {
        patched.class_id = inheritedClass.class_id;
      }
      if (inheritedClass?.class_name && !patched.class_name && !patched.out_class_name) {
        patched.class_name = inheritedClass.class_name;
      }
      if (inheritedClass?.student_name && !patched.student_name && !patched.child_name) {
        patched.child_name = inheritedClass.student_name;
      }
      collectedRaw.push(patched);
    };

    const collectFromContainer = (container: Record<string, any>): boolean => {
      if (container.head_teacher_id) {
        knownHeadTeacherIds.add(String(container.head_teacher_id).trim());
      }
      const arrayFields: Array<[string, string | undefined]> = [
        ['contacts', undefined],
        ['teachers', 'teacher'],
        ['class_teachers', 'teacher'],
        ['assigned_teachers', 'teacher'],
        ['subject_teachers', 'teacher'],
        ['class_subjects', 'teacher'],
        ['child_teachers', 'teacher'],
        ['head_teachers', 'teacher'],
        ['staff', undefined],
        ['recipients', undefined],
        ['heads', 'head'],
        ['principals', 'head'],
        ['parents', 'parent'],
        ['items', undefined],
      ];
      let foundAnyList = false;
      for (const [key, inferredRole] of arrayFields) {
        const val = container[key];
        if (Array.isArray(val)) {
          foundAnyList = true;
          val.forEach((it) => {
            if (key === 'head_teachers' && it && typeof it === 'object') {
              const htId = String(it.teacher_id ?? it.out_teacher_id ?? it.id ?? '').trim();
              if (htId) knownHeadTeacherIds.add(htId);
              pushItem({ ...it, is_head_teacher: true }, inferredRole);
            } else {
              pushItem(it, inferredRole);
            }
          });
        }
      }
      if (Array.isArray(container.children)) {
        container.children.forEach((child: any) => {
          if (!child || typeof child !== 'object') return;
          if (child.head_teacher_id) {
            knownHeadTeacherIds.add(String(child.head_teacher_id).trim());
          }
          const inherited = {
            class_id: child.class_id ? String(child.class_id) : undefined,
            class_name: child.class_name ? String(child.class_name) : undefined,
            student_name: child.student_name ? String(child.student_name) : undefined,
          };
          for (const key of [
            'teachers',
            'class_teachers',
            'assigned_teachers',
            'subject_teachers',
          ]) {
            if (Array.isArray(child[key])) {
              foundAnyList = true;
              child[key].forEach((it: any) => pushItem(it, 'teacher', inherited));
            }
          }
          if (child.head_teacher && typeof child.head_teacher === 'object') {
            foundAnyList = true;
            const htId = String(
              child.head_teacher.teacher_id ??
                child.head_teacher.out_teacher_id ??
                child.head_teacher.id ??
                ''
            ).trim();
            if (htId) knownHeadTeacherIds.add(htId);
            pushItem({ ...child.head_teacher, is_head_teacher: true }, 'teacher', inherited);
          }
        });
      }
      if (
        container.principal &&
        typeof container.principal === 'object' &&
        !Array.isArray(container.principal)
      ) {
        foundAnyList = true;
        pushItem(container.principal, 'head');
      }
      if (
        container.head &&
        typeof container.head === 'object' &&
        !Array.isArray(container.head)
      ) {
        foundAnyList = true;
        pushItem(container.head, 'head');
      }
      return foundAnyList;
    };

    if (Array.isArray(data)) {
      data.forEach((it) => pushItem(it));
    } else if (row && typeof row === 'object') {
      let foundAnyList = collectFromContainer(row);
      if (row.data && typeof row.data === 'object' && !Array.isArray(row.data)) {
        if (collectFromContainer(row.data)) foundAnyList = true;
      } else if (Array.isArray(row.data)) {
        foundAnyList = true;
        row.data.forEach((it: any) => pushItem(it));
      }
      if (!foundAnyList) {
        if (isRpcSuccess(row)) {
          return { success: true, contacts: [] };
        }
        return {
          success: false,
          contacts: [],
          error: 'Could not load contacts. Please try again.',
        };
      }
    } else {
      return {
        success: false,
        contacts: [],
        error: 'Could not load contacts. Please try again.',
      };
    }

    const allowedClassIdSet = new Set(
      (options?.allowedClassIds || [])
        .map((id) => String(id || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const allowedClassNameSet = new Set(
      (options?.allowedClassNames || [])
        .map((name) => String(name || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const hasAllowedClassFilter =
      role === 'parent' && (allowedClassIdSet.size > 0 || allowedClassNameSet.size > 0);

    type MergedContact = {
      id: string;
      name: string;
      itemRole: string;
      isPrincipal: boolean;
      isHeadTeacher: boolean;
      matchesAllowedClass: boolean;
      hasAnyClassInfo: boolean;
      classNames: Set<string>;
      matchedClassNames: Set<string>;
      subjectNames: Set<string>;
      matchedSubjectNames: Set<string>;
      extraLabels: Set<string>;
    };

    const mergedMap = new Map<string, MergedContact>();

    collectedRaw.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      if (isInactiveOrDeletedContactRow(item)) return;

      let itemRole = String(
        item.role ?? item.user_role ?? item.contact_role ?? item.type ?? item.user_type ?? ''
      )
        .trim()
        .toLowerCase();
      let roleHintHeadTeacher = false;
      if (itemRole === 'head_teacher' || itemRole === 'class_head') {
        itemRole = 'teacher';
        roleHintHeadTeacher = true;
      } else if (itemRole === 'principal' || itemRole === 'school_head') {
        itemRole = 'head';
      }

      // Never show other parents inside a parent's New Chat list
      if (role === 'parent' && itemRole === 'parent') return;

      const designationLower = String(
        item.designation ?? item.title ?? item.role_label ?? item.position ?? ''
      )
        .trim()
        .toLowerCase();
      const subtitleLower = String(item.subtitle ?? '').trim().toLowerCase();

      const hasTeacherId = Boolean(item.teacher_id || item.out_teacher_id);
      const explicitTeacherHead =
        roleHintHeadTeacher ||
        isTruthyContactFlag(item.is_head_teacher) ||
        isTruthyContactFlag(item.out_is_head_teacher) ||
        isTruthyContactFlag(item.is_class_head_teacher) ||
        isTruthyContactFlag(item.out_is_class_head_teacher) ||
        isTruthyContactFlag(item.is_class_head) ||
        isTruthyContactFlag(item.head_teacher) ||
        (item.teacher &&
          typeof item.teacher === 'object' &&
          (isTruthyContactFlag(item.teacher.is_head_teacher) ||
            isTruthyContactFlag(item.teacher.is_class_head) ||
            isTruthyContactFlag(item.teacher.is_head))) ||
        (Array.isArray(item.classes) &&
          item.classes.some(
            (c: any) =>
              c &&
              typeof c === 'object' &&
              (isTruthyContactFlag(c.is_head_teacher) ||
                isTruthyContactFlag(c.is_class_head) ||
                isTruthyContactFlag(c.is_head))
          )) ||
        (Array.isArray(item.class_teachers) &&
          item.class_teachers.some(
            (c: any) =>
              c &&
              typeof c === 'object' &&
              (isTruthyContactFlag(c.is_head_teacher) ||
                isTruthyContactFlag(c.is_class_head) ||
                isTruthyContactFlag(c.is_head))
          )) ||
        designationLower.includes('head teacher') ||
        designationLower.includes('class head') ||
        designationLower.includes('head of class') ||
        subtitleLower.includes('head teacher') ||
        (isTruthyContactFlag(item.is_head) && (hasTeacherId || itemRole === 'teacher'));

      if (role === 'head' && itemRole !== 'teacher' && itemRole !== 'parent') {
        if (isTruthyContactFlag(item.is_teacher) || hasTeacherId || Boolean(item.subject_name)) {
          itemRole = 'teacher';
        } else if (
          isTruthyContactFlag(item.is_parent) ||
          Boolean(item.parent_id) ||
          Boolean(item.student_name) ||
          Boolean(item.child_name)
        ) {
          itemRole = 'parent';
        }
      } else if (role === 'parent' && itemRole !== 'teacher' && itemRole !== 'head') {
        if (
          isTruthyContactFlag(item.is_principal) ||
          Boolean(item.head_id || item.out_head_id) ||
          (isTruthyContactFlag(item.is_head) && !hasTeacherId && !explicitTeacherHead)
        ) {
          itemRole = 'head';
        } else {
          itemRole = 'teacher';
        }
      }

      const id = String(
        role === 'teacher'
          ? item.parent_id ?? item.out_parent_id ?? item.id ?? ''
          : role === 'parent'
            ? itemRole === 'head'
              ? item.head_id ?? item.out_head_id ?? item.id ?? '__principal__'
              : item.teacher_id ?? item.out_teacher_id ?? item.id ?? ''
            : item.id ?? item.teacher_id ?? item.out_teacher_id ?? item.parent_id ?? ''
      ).trim();
      const name = String(
        item.name ??
          item.out_name ??
          item.parent_name ??
          item.teacher_name ??
          item.out_teacher_name ??
          item.head_name ??
          (itemRole === 'head' ? 'Principal' : '')
      ).trim();
      if (!id || !name) return;

      // Never allow self-contacts or Principal Office in Principal's New Chat picker
      if (
        role === 'head' &&
        (itemRole === 'head' ||
          id === userId ||
          id === '__principal__' ||
          isTruthyContactFlag(item.is_principal) ||
          isTruthyContactFlag(item.is_self) ||
          isPrincipalOfficeLabel(name))
      ) {
        return;
      }
      if ((role === 'teacher' || role === 'parent') && id === userId && (!itemRole || itemRole === role)) {
        return;
      }

      const nestedHeadId =
        item.head_teacher_id ??
        item.out_head_teacher_id ??
        item.class_head_id ??
        (item.class && typeof item.class === 'object' ? item.class.head_teacher_id : undefined);

      const arrayHeadMatch =
        (Array.isArray(item.classes) &&
          item.classes.some(
            (c: any) =>
              c &&
              typeof c === 'object' &&
              c.head_teacher_id &&
              String(c.head_teacher_id).trim() === id
          )) ||
        (Array.isArray(item.class_teachers) &&
          item.class_teachers.some(
            (c: any) =>
              c &&
              typeof c === 'object' &&
              c.head_teacher_id &&
              String(c.head_teacher_id).trim() === id
          ));

      const isHeadOfKnownClass =
        itemRole === 'teacher' &&
        (knownHeadTeacherIds.has(id) ||
          (nestedHeadId && String(nestedHeadId).trim() === id) ||
          Boolean(arrayHeadMatch) ||
          (hasAllowedClassFilter &&
            item.head_class_id &&
            allowedClassIdSet.has(String(item.head_class_id).trim().toLowerCase())));
      const resolvedIsHeadTeacher = explicitTeacherHead || isHeadOfKnownClass;

      const classRefs = extractContactClassRefs(item);
      const rowHasClass = classRefs.classIds.length > 0 || classRefs.classNames.length > 0;
      const rowMatchesClass =
        !hasAllowedClassFilter ||
        itemRole === 'head' ||
        classRefs.classIds.some((cid) => allowedClassIdSet.has(cid.toLowerCase())) ||
        classRefs.classNames.some((cname) => allowedClassNameSet.has(cname.toLowerCase()));

      // Strict parent class filter: if row carries explicit class info belonging to another class, exclude it
      if (hasAllowedClassFilter && itemRole === 'teacher' && rowHasClass && !rowMatchesClass) {
        return;
      }

      const key = `${itemRole}:${id}`;
      let entry = mergedMap.get(key);
      if (!entry) {
        entry = {
          id,
          name,
          itemRole,
          isPrincipal: itemRole === 'head' || isTruthyContactFlag(item.is_principal),
          isHeadTeacher: resolvedIsHeadTeacher,
          matchesAllowedClass: itemRole === 'head' || (rowHasClass ? rowMatchesClass : false),
          hasAnyClassInfo: rowHasClass,
          classNames: new Set<string>(),
          matchedClassNames: new Set<string>(),
          subjectNames: new Set<string>(),
          matchedSubjectNames: new Set<string>(),
          extraLabels: new Set<string>(),
        };
        mergedMap.set(key, entry);
      } else {
        if (resolvedIsHeadTeacher) entry.isHeadTeacher = true;
        if (rowHasClass) entry.hasAnyClassInfo = true;
        if (rowMatchesClass && rowHasClass) entry.matchesAllowedClass = true;
      }

      classRefs.classNames.forEach((cn) => {
        entry!.classNames.add(cn);
        if (rowMatchesClass) entry!.matchedClassNames.add(cn);
      });
      classRefs.subjectNames.forEach((sn) => {
        entry!.subjectNames.add(sn);
        if (rowMatchesClass) entry!.matchedSubjectNames.add(sn);
      });
      for (const field of [item.subtitle, item.student_name, item.child_name]) {
        if (typeof field === 'string' && field.trim()) {
          const cleanField = field.trim();
          const lowerField = cleanField.toLowerCase();
          if (
            lowerField !== 'teacher' &&
            lowerField !== 'head teacher' &&
            lowerField !== 'principal' &&
            lowerField !== 'parent'
          ) {
            entry.extraLabels.add(cleanField);
          }
        }
      }
    });

    // If parent contact rows omitted is_head_teacher / head_teacher_id and a same-school Head session exists on device,
    // enrich head_teacher_id from head_get_classes so the class Head Teacher still gets labeled properly.
    if (
      role === 'parent' &&
      options?.schoolId &&
      !Array.from(mergedMap.values()).some((e) => e.itemRole === 'teacher' && e.isHeadTeacher)
    ) {
      const localHead = getStoredHeadSessionForSchool(options.schoolId);
      if (localHead) {
        try {
          const classesRes = await gatewayAction<any>('head_get_classes', {
            school_id: localHead.schoolId,
            head_id: localHead.headId,
            access_token: localHead.accessToken,
          });
          const rawData = classesRes?.data;
          const classList: any[] = Array.isArray(rawData)
            ? rawData
            : Array.isArray(rawData?.classes)
              ? rawData.classes
              : Array.isArray(rawData?.items)
                ? rawData.items
                : [];
          classList.forEach((cls: any) => {
            if (!cls || typeof cls !== 'object' || !cls.head_teacher_id) return;
            const clsId = String(cls.id ?? cls.class_id ?? '').trim().toLowerCase();
            const clsName = String(cls.name ?? cls.class_name ?? '').trim().toLowerCase();
            const matches =
              !hasAllowedClassFilter ||
              (clsId && allowedClassIdSet.has(clsId)) ||
              (clsName && allowedClassNameSet.has(clsName));
            if (!matches) return;
            const headTid = String(cls.head_teacher_id).trim();
            const matchedEntry = mergedMap.get(`teacher:${headTid}`);
            if (matchedEntry) {
              matchedEntry.isHeadTeacher = true;
            }
          });
        } catch {
          // Best-effort only
        }
      }
    }

    const anyTeacherHasClassInfo =
      role === 'parent' &&
      Array.from(mergedMap.values()).some((e) => e.itemRole === 'teacher' && e.hasAnyClassInfo);

    const contacts: ChatContactItem[] = [];
    mergedMap.forEach((entry) => {
      if (
        hasAllowedClassFilter &&
        entry.itemRole === 'teacher' &&
        ((entry.hasAnyClassInfo && !entry.matchesAllowedClass) ||
          (anyTeacherHasClassInfo && !entry.matchesAllowedClass))
      ) {
        return;
      }

      const classesToShow =
        hasAllowedClassFilter && entry.matchedClassNames.size > 0
          ? Array.from(entry.matchedClassNames)
          : Array.from(entry.classNames);
      const subjectsToShow =
        hasAllowedClassFilter && entry.matchedSubjectNames.size > 0
          ? Array.from(entry.matchedSubjectNames)
          : Array.from(entry.subjectNames);

      const subtitleParts = [
        ...classesToShow,
        ...subjectsToShow,
        ...Array.from(entry.extraLabels),
      ].filter((v, idx, arr) => {
        if (!v || arr.indexOf(v) !== idx) return false;
        const lower = v.trim().toLowerCase();
        return (
          lower !== 'teacher' &&
          lower !== 'head teacher' &&
          lower !== 'principal' &&
          lower !== 'parent'
        );
      });

      contacts.push({
        id: entry.id,
        name: entry.name,
        ...(entry.itemRole ? { role: entry.itemRole } : {}),
        ...(entry.isHeadTeacher ? { isHeadTeacher: true } : {}),
        ...(subtitleParts.length > 0 ? { subtitle: subtitleParts.join(' · ') } : {}),
      });
    });

    // Sort parent contacts: Principal first, then Head Teacher, then other teachers alphabetically
    if (role === 'parent') {
      contacts.sort((a, b) => {
        const rank = (c: ChatContactItem) =>
          c.role === 'head'
            ? 0
            : c.isHeadTeacher || (c.subtitle || '').toLowerCase().includes('head teacher')
              ? 1
              : 2;
        const diff = rank(a) - rank(b);
        return diff !== 0 ? diff : a.name.localeCompare(b.name);
      });
    }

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
 * Head / Principal: start or open direct chat with a teacher or parent.
 */
export async function startHeadDirectChat(
  headId: string,
  headAuth: HeadChatAuth,
  targetRole: 'teacher' | 'parent',
  targetId: string,
  targetName: string
): Promise<StartChatResult> {
  if (!headId || !headAuth?.accessToken || !targetId) {
    return { success: false, error: 'Could not open this chat. Please try again.' };
  }
  if (
    targetId === headId ||
    targetId === '__principal__' ||
    (targetRole as string) === 'head' ||
    isPrincipalOfficeLabel(targetName)
  ) {
    return { success: false, error: 'You cannot start a chat with yourself.' };
  }

  try {
    const { data, error } = await gatewayAction('head_start_chat', {
      access_token: headAuth.accessToken,
      head_id: headId,
      school_id: headAuth.schoolId,
      target_role: targetRole,
      target_id: targetId,
      participant_type: targetRole,
      participant_id: targetId,
      created_by_type: 'head',
      created_by_id: headId,
    });

    if (error) {
      if (isUnknownActionError(error)) {
        return { success: false, error: HEAD_CHAT_NOT_DEPLOYED_ERROR };
      }
      const serverMsg =
        (typeof error === 'string' && error.trim()) ||
        (typeof error.message === 'string' && error.message.trim()) ||
        (typeof error.error === 'string' && error.error.trim()) ||
        (typeof error.details === 'string' && error.details.trim()) ||
        (typeof error.detail === 'string' && error.detail.trim()) ||
        (typeof error.hint === 'string' && error.hint.trim()) ||
        (typeof error.reason === 'string' && error.reason.trim()) ||
        (typeof error.msg === 'string' && error.msg.trim()) ||
        '';
      return {
        success: false,
        error:
          serverMsg && serverMsg !== CONNECTION_ERROR_MESSAGE
            ? serverMsg
            : isConnectionError(error)
              ? CONNECTION_ERROR_MESSAGE
              : 'Could not open this chat. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row || row.success === false || row.ok === false) {
      const serverMsg =
        (row && typeof row.message === 'string' && row.message.trim()) ||
        (row && typeof row.error === 'string' && row.error.trim()) ||
        (row && typeof row.details === 'string' && row.details.trim()) ||
        (row && typeof row.detail === 'string' && row.detail.trim()) ||
        (row && typeof row.hint === 'string' && row.hint.trim()) ||
        (row && typeof row.reason === 'string' && row.reason.trim()) ||
        '';
      return {
        success: false,
        error: serverMsg || 'Could not open this chat. Please try again.',
      };
    }

    const conversation = mapStartConversation(
      row,
      targetName || (targetRole === 'teacher' ? 'Teacher' : 'Parent'),
      'direct',
      'head',
      { other_id: targetId, other_role: targetRole },
      headId
    );
    if (!conversation) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    if (isGenericHeadDmTitle(conversation.title)) {
      try {
        const contactsRes = await getChatContacts('head', headId, '', headAuth);
        if (contactsRes.success && contactsRes.contacts.length > 0) {
          const hit = contactsRes.contacts.find(
            (c) => c.id && c.id.trim().toLowerCase() === targetId.trim().toLowerCase()
          );
          if (hit?.name && !isGenericHeadDmTitle(hit.name)) {
            conversation.title = hit.name;
          }
        }
      } catch {
        // Keep best available title if lookup fails
      }
    }

    saveRememberedHeadPeer(headAuth.schoolId, headId, conversation.conversation_id, {
      peerId: targetId,
      peerRole: targetRole,
      peerName: !isGenericHeadDmTitle(conversation.title) ? conversation.title : undefined,
    });
    unhideDeletedChat('head', headId, conversation.conversation_id, headAuth.schoolId);
    invalidateChatsCache('head', headId, headAuth.schoolId);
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
      const msg = extractChatErrorMessage(error);
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not open this chat. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!isRpcSuccess(row)) {
      const msg = extractChatErrorMessage(row);
      return { success: false, error: msg || 'Could not open this chat. Please try again.' };
    }

    const conversation = mapStartConversation(row!, 'Principal Office', 'head', 'teacher');
    if (!conversation) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    unhideDeletedChat('teacher', teacherId, conversation.conversation_id);
    invalidateChatsCache('teacher', teacherId);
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
  if (parentId === teacherId) {
    return { success: false, error: 'You cannot start a chat with yourself.' };
  }

  try {
    const { data, error } = await gatewayRpc('start_teacher_parent_chat', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_parent_id: parentId,
    });

    if (error) {
      const msg = extractChatErrorMessage(error);
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not open this chat. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!isRpcSuccess(row)) {
      const msg = extractChatErrorMessage(row);
      return { success: false, error: msg || 'Could not open this chat. Please try again.' };
    }

    const conversation = mapStartConversation(row!, parentName || 'Parent', 'direct', 'teacher');
    if (!conversation) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    unhideDeletedChat('teacher', teacherId, conversation.conversation_id);
    invalidateChatsCache('teacher', teacherId);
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
  if (teacherId === parentId) {
    return { success: false, error: 'You cannot start a chat with yourself.' };
  }

  try {
    const { data, error } = await gatewayRpc('start_parent_teacher_chat', {
      p_parent_id: parentId,
      p_pin: pin,
      p_teacher_id: teacherId,
    });

    if (error) {
      const msg = extractChatErrorMessage(error);
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not open this chat. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!isRpcSuccess(row)) {
      const msg = extractChatErrorMessage(row);
      return { success: false, error: msg || 'Could not open this chat. Please try again.' };
    }

    const conversation = mapStartConversation(row!, teacherName || 'Teacher', 'direct', 'parent');
    if (!conversation) {
      return { success: false, error: 'Could not open this chat. Please try again.' };
    }

    unhideDeletedChat('parent', parentId, conversation.conversation_id);
    invalidateChatsCache('parent', parentId);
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
 * Parent: start or open direct chat with Principal / School Head.
 */
export async function startParentHeadChat(
  parentId: string,
  pin: string,
  headName: string = 'Principal'
): Promise<StartChatResult> {
  if (!parentId || !pin) {
    return { success: false, error: 'Please sign in again to start a chat.' };
  }

  try {
    const { data, error } = await gatewayRpc('start_parent_head_chat', {
      p_parent_id: parentId,
      p_pin: pin,
    });

    if (error) {
      const msg = extractChatErrorMessage(error);
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not open Principal chat (start_parent_head_chat not available on server).',
      };
    }

    const row = extractFirstRow(data);
    if (!isRpcSuccess(row)) {
      const msg = extractChatErrorMessage(row);
      return {
        success: false,
        error: msg || 'Could not open Principal chat. Please try again.',
      };
    }

    const conversation = mapStartConversation(row!, headName || 'Principal', 'head', 'parent');
    if (!conversation) {
      return { success: false, error: 'Could not open Principal chat. Please try again.' };
    }

    unhideDeletedChat('parent', parentId, conversation.conversation_id);
    invalidateChatsCache('parent', parentId);
    return { success: true, conversation };
  } catch (err) {
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not open Principal chat. Please try again.',
    };
  }
}

function extractChatErrorMessage(source: any, rpcName?: string): string {
  if (!source) return '';
  let raw = '';
  if (typeof source === 'string') {
    raw = source.trim();
  } else if (typeof source === 'object') {
    const candidates = [
      source.message,
      source.error,
      source.details,
      source.detail,
      source.hint,
      source.reason,
      source.msg,
      source.code,
    ];
    for (const c of candidates) {
      if (typeof c === 'string' && c.trim() && c.trim() !== CONNECTION_ERROR_MESSAGE) {
        raw = c.trim();
        break;
      }
    }
  }
  if (!raw || raw === CONNECTION_ERROR_MESSAGE) return '';
  const lower = raw.toLowerCase();
  if (
    lower.includes('rpc_not_allowed') ||
    lower.includes('unknown_rpc') ||
    lower.includes('permission denied')
  ) {
    const target = rpcName ? `${rpcName}: ` : '';
    return `Server RPC blocked (${target}${raw}). Update the Edge gateway allowlist / RPC permissions.`;
  }
  return raw;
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
      const msg = extractChatErrorMessage(error, 'get_teacher_teaching_classes');
      return {
        success: false,
        classes: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not load your classes. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.success === false || row.ok === false)) {
      const msg = extractChatErrorMessage(row, 'get_teacher_teaching_classes');
      return {
        success: false,
        classes: [],
        error: msg || 'Could not load your classes. Please try again.',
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
    const seenClassSubjects = new Set<string>();
    rawClasses.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      if (
        isInactiveOrDeletedContactRow(item) ||
        item.class_active === false ||
        item.subject_active === false
      ) {
        return;
      }
      const classId = String(item.class_id ?? '').trim();
      const subjectId = String(item.subject_id ?? '').trim();
      if (!classId) return;
      const key = `${classId}::${subjectId}`;
      if (seenClassSubjects.has(key)) return;
      seenClassSubjects.add(key);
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
      const msg = extractChatErrorMessage(error, 'create_class_group');
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not create the group. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!isRpcSuccess(row)) {
      const msg = extractChatErrorMessage(row, 'create_class_group');
      return {
        success: false,
        error: msg || 'Could not create the group. Please try again.',
      };
    }

    const conversation = mapStartConversation(row!, cleanTitle, 'class_group', 'teacher');
    if (!conversation) {
      return {
        success: false,
        error: 'Could not create the group. Please try again.',
      };
    }

    unhideDeletedChat('teacher', teacherId, conversation.conversation_id);
    invalidateChatsCache('teacher', teacherId);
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
