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

export function normalizePhoneDigits(value: unknown): string {
  const digits = String(value ?? '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('00') && digits.length > 9) return digits.slice(2);
  return digits;
}

export function isPhoneLikeLabel(value?: string | null): boolean {
  const raw = String(value ?? '').trim();
  if (!raw) return false;
  if (/[a-zA-Z]/.test(raw)) return false;
  if (!/^[\d+\s().-]+$/.test(raw)) return false;
  const digits = normalizePhoneDigits(raw);
  return digits.length >= 7 && digits.length <= 16;
}

export function phonesMatch(a?: string | null, b?: string | null): boolean {
  const da = normalizePhoneDigits(a);
  const db = normalizePhoneDigits(b);
  if (!da || !db) return false;
  if (da === db) return true;
  if (da.length >= 9 && db.length >= 9) {
    const suffixLen = Math.min(10, da.length, db.length);
    if (da.slice(-suffixLen) === db.slice(-suffixLen)) return true;
  }
  return false;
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
    isPrincipalOfficeLabel(lower) ||
    isPhoneLikeLabel(t)
  );
}

function extractNestedId(obj: unknown): string {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  const r = obj as Record<string, any>;
  return String(
    r.id ??
      r.user_id ??
      r.auth_user_id ??
      r.participant_id ??
      r.counterpart_id ??
      r.other_id ??
      r.teacher_id ??
      r.out_teacher_id ??
      r.parent_id ??
      r.out_parent_id ??
      r.head_id ??
      r.principal_id ??
      ''
  ).trim();
}

function extractNestedPhone(obj: unknown): string {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  const r = obj as Record<string, any>;
  for (const key of [
    'phone',
    'mobile',
    'whatsapp',
    'whatsapp_number',
    'phone_number',
    'contact_phone',
    'tel',
    'out_phone',
    'out_whatsapp',
    'out_whatsapp_number',
  ]) {
    const val = String(r[key] ?? '').trim();
    if (normalizePhoneDigits(val).length >= 7) return val;
  }
  return '';
}

function extractNestedName(obj: unknown): string {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  const r = obj as Record<string, any>;
  for (const key of [
    'name',
    'full_name',
    'display_name',
    'out_name',
    'teacher_name',
    'teacher_full_name',
    'out_teacher_name',
    'parent_name',
    'parent_full_name',
    'out_parent_name',
    'user_name',
    'username',
  ]) {
    const val = String(r[key] ?? '').trim();
    if (!isBlankOrUnknownName(val) && !isPhoneLikeLabel(val)) return val;
  }
  const first = String(r.first_name ?? '').trim();
  const last = String(r.last_name ?? '').trim();
  const combined = `${first} ${last}`.trim();
  if (!isBlankOrUnknownName(combined) && !isPhoneLikeLabel(combined)) return combined;
  return '';
}

interface ExtractedPeerInfo {
  peerId: string;
  peerIds: string[];
  peerRole: string;
  peerName: string;
  peerPhone: string;
  peerPhones: string[];
  hasDistinctPeerId: boolean;
  hasDistinctPeerName: boolean;
  hasExplicitNullTeacherAndParent: boolean;
  participantsOnlySelf: boolean;
  pairedSelfIds: boolean;
  explicitPeerMatchesSelf: boolean;
}

function addUniqueTrimmed(list: string[], raw: unknown): void {
  const val = String(raw ?? '').trim();
  if (!val) return;
  const lower = val.toLowerCase();
  if (!list.some((existing) => existing.toLowerCase() === lower)) {
    list.push(val);
  }
}

function addUniquePhone(list: string[], raw: unknown): void {
  const val = String(raw ?? '').trim();
  const digits = normalizePhoneDigits(val);
  if (digits.length < 7) return;
  if (!list.some((existing) => normalizePhoneDigits(existing) === digits)) {
    list.push(val);
  }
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
  const peerIds: string[] = [];
  let peerRole = normalizeCompareText(
    item.other_role ?? item.peer_role ?? item.participant_role ?? item.target_role ?? ''
  );
  let peerName = '';
  let peerPhone = '';
  const peerPhones: string[] = [];
  let participantsOnlySelf = false;
  let pairedSelfIds = false;
  let explicitPeerMatchesSelf = false;

  const isNonSelfId = (raw: unknown): string => {
    const id = String(raw ?? '').trim();
    if (!id) return '';
    if (normUserId && id === normUserId) return '';
    return id;
  };

  const capturePeerId = (raw: unknown): void => {
    const id = isNonSelfId(raw);
    if (!id) return;
    addUniqueTrimmed(peerIds, id);
  };

  const isUsablePeerName = (raw: unknown): string => {
    const name = String(raw ?? '').trim();
    if (isBlankOrUnknownName(name)) return '';
    if (viewerRole === 'head' && (isPrincipalOfficeLabel(name) || isPhoneLikeLabel(name))) {
      return '';
    }
    return name;
  };

  const capturePhone = (raw: unknown): void => {
    const val = String(raw ?? '').trim();
    if (normalizePhoneDigits(val).length >= 7) {
      if (!peerPhone) peerPhone = val;
      addUniquePhone(peerPhones, val);
    }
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
      if (normUserId && v1 && v2 && v1 !== v2) {
        if (v1 === normUserId) {
          if (!peerId) peerId = v2;
          capturePeerId(v2);
        } else if (v2 === normUserId) {
          if (!peerId) peerId = v1;
          capturePeerId(v1);
        }
      }
    }
  }

  // 2) Explicit teacher / parent peer IDs (strongest signal for Principal DMs)
  const teacherId = isNonSelfId(item.teacher_id ?? item.out_teacher_id ?? extractNestedId(item.teacher));
  const parentId = isNonSelfId(item.parent_id ?? item.out_parent_id ?? extractNestedId(item.parent));
  if (viewerRole === 'head') {
    if (teacherId) {
      peerId = teacherId;
      capturePeerId(teacherId);
      if (!peerRole || isHeadLikeRole(peerRole)) peerRole = 'teacher';
    } else if (parentId) {
      peerId = parentId;
      capturePeerId(parentId);
      if (!peerRole || isHeadLikeRole(peerRole)) peerRole = 'parent';
    }
  } else if (viewerRole === 'teacher' && parentId) {
    peerId = parentId;
    capturePeerId(parentId);
    if (!peerRole) peerRole = 'parent';
  } else if (viewerRole === 'parent' && teacherId) {
    peerId = teacherId;
    capturePeerId(teacherId);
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

    const entries: Array<{ id: string; role: string; name: string; phone: string }> = [];
    arr.forEach((el: any) => {
      if (typeof el === 'string' || typeof el === 'number') {
        const s = String(el).trim();
        if (s) entries.push({ id: s, role: '', name: '', phone: isPhoneLikeLabel(s) ? s : '' });
      } else if (el && typeof el === 'object') {
        const id = extractNestedId(el);
        const r = normalizeCompareText(
          el.role ?? el.user_role ?? el.type ?? el.participant_role ?? ''
        );
        const n = extractNestedName(el);
        const ph = extractNestedPhone(el);
        if (id || r || n || ph) entries.push({ id, role: r, name: n, phone: ph });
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
      nonSelfEntries.forEach((e) => {
        if (e.id && (!normUserId || e.id !== normUserId)) {
          capturePeerId(e.id);
        }
        if (e.phone) capturePhone(e.phone);
      });
      if (!peerRole && firstOther.role) {
        peerRole = firstOther.role;
      }
      if (!peerName) {
        const usable = isUsablePeerName(firstOther.name);
        if (usable) peerName = usable;
      }
      capturePhone(firstOther.phone);
    }
  }

  // 4) Generic peer ID fields (ignore school_id / principal_id / head_id since those exist on school DM rows)
  const genericPeerIdCandidates = [
    item.other_id,
    item.out_other_id,
    item.other_user_id,
    item.other_party_id,
    item.other_participant_id,
    item.peer_id,
    item.dm_peer_id,
    item.direct_peer_id,
    item.counterpart_id,
    item.counterparty_id,
    item.recipient_id,
    item.target_id,
    item.target_user_id,
    item.to_user_id,
    item.from_user_id,
    item.with_user_id,
    item.with_id,
    item.participant_id,
    item.member_id,
    item.contact_id,
    item.student_parent_id,
    extractNestedId(item.other_user),
    extractNestedId(item.peer),
    extractNestedId(item.counterpart),
    extractNestedId(item.target),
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

  if (!isGroup && peerRole !== 'self') {
    for (const candId of genericPeerIdCandidates) {
      if (!normUserId || candId !== normUserId) {
        capturePeerId(candId);
      }
    }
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

  // Last-message sender fallback for Principal when row carries last_sender_name / last_sender_phone / last_message object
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
    const lastSenderPhone = String(
      item.last_sender_phone ??
        item.last_sender_whatsapp ??
        lastMsgObj?.sender_phone ??
        lastMsgObj?.sender_whatsapp ??
        ''
    ).trim();
    const isNonSelfSender =
      !isHeadLikeRole(lastSenderRole) &&
      (!normUserId || !lastSenderId || lastSenderId !== normUserId);

    if (isNonSelfSender) {
      if (lastSenderId && (!normUserId || lastSenderId !== normUserId)) {
        capturePeerId(lastSenderId);
        if (!peerId) peerId = lastSenderId;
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
      capturePhone(lastSenderPhone);
      if (lastSenderName && isPhoneLikeLabel(lastSenderName)) {
        capturePhone(lastSenderName);
      }
    }
  }

  // 6) Extract phone number from flat/nested fields or phone-like title
  for (const phoneCand of [
    item.other_phone,
    item.peer_phone,
    item.teacher_phone,
    item.parent_phone,
    item.phone,
    item.mobile,
    item.whatsapp,
    item.whatsapp_number,
    item.phone_number,
    item.contact_phone,
    extractNestedPhone(item.teacher),
    extractNestedPhone(item.parent),
    extractNestedPhone(item.other_user),
    extractNestedPhone(item.peer),
    extractNestedPhone(item.counterpart),
    extractNestedPhone(item.target),
    extractNestedPhone(item.recipient),
    extractNestedPhone(item.participant),
    extractNestedPhone(item.other),
    extractNestedPhone(item.contact),
  ]) {
    capturePhone(phoneCand);
  }
  if (!isGroup && (viewerRole === 'head' || !isHeadChatKind(kind, peerRole))) {
    if (isPhoneLikeLabel(item.title)) capturePhone(item.title);
    if (isPhoneLikeLabel(item.other_name)) capturePhone(item.other_name);
    if (isPhoneLikeLabel(item.teacher_name)) capturePhone(item.teacher_name);
    if (isPhoneLikeLabel(item.parent_name)) capturePhone(item.parent_name);
    if (isPhoneLikeLabel(item.peer_name)) capturePhone(item.peer_name);
  }

  // Check explicit teacher_id AND parent_id both null/empty (DB self-row shape)
  const hasExplicitTeacherKey = 'teacher_id' in item || 'out_teacher_id' in item;
  const hasExplicitParentKey = 'parent_id' in item || 'out_parent_id' in item;
  const hasExplicitNullTeacherAndParent =
    hasExplicitTeacherKey &&
    hasExplicitParentKey &&
    !teacherId &&
    !parentId;

  if (peerId) addUniqueTrimmed(peerIds, peerId);
  if (peerPhone) addUniquePhone(peerPhones, peerPhone);

  return {
    peerId,
    peerIds,
    peerRole,
    peerName,
    peerPhone,
    peerPhones,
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
  peerPhone?: string;
}

interface RememberedPeerStore {
  byConv: Record<string, RememberedPeerMeta>;
  byPeerId: Record<string, RememberedPeerMeta>;
  byPhone: Record<string, RememberedPeerMeta>;
}

function headPeerMetaKey(schoolId: string, headId: string): string {
  return `head_chat_peer_meta_${schoolId}_${headId}`;
}

function sanitizePeerMeta(raw: unknown): RememberedPeerMeta | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, any>;
  const peerId = String(rec.peerId ?? '').trim();
  const peerRole = String(rec.peerRole ?? '').trim().toLowerCase();
  const peerName = String(rec.peerName ?? '').trim();
  const peerPhone = normalizePhoneDigits(rec.peerPhone ?? '');
  const validName = peerName && !isGenericHeadDmTitle(peerName) ? peerName : '';
  if (!peerId && !peerRole && !validName && !peerPhone) return null;
  return {
    ...(peerId ? { peerId } : {}),
    ...(peerRole ? { peerRole } : {}),
    ...(validName ? { peerName: validName } : {}),
    ...(peerPhone ? { peerPhone } : {}),
  };
}

function readRememberedHeadPeerStore(schoolId: string, headId: string): RememberedPeerStore {
  const empty: RememberedPeerStore = { byConv: {}, byPeerId: {}, byPhone: {} };
  if (!schoolId || !headId) return empty;
  try {
    const raw = localStorage.getItem(headPeerMetaKey(schoolId, headId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;

    // New indexed format { byConv, byPeerId, byPhone }
    if (
      (parsed.byConv && typeof parsed.byConv === 'object') ||
      (parsed.byPeerId && typeof parsed.byPeerId === 'object') ||
      (parsed.byPhone && typeof parsed.byPhone === 'object')
    ) {
      const store: RememberedPeerStore = { byConv: {}, byPeerId: {}, byPhone: {} };
      for (const [k, v] of Object.entries(parsed.byConv || {})) {
        const clean = sanitizePeerMeta(v);
        if (clean) store.byConv[k] = clean;
      }
      for (const [k, v] of Object.entries(parsed.byPeerId || {})) {
        const clean = sanitizePeerMeta(v);
        if (clean) store.byPeerId[k.trim().toLowerCase()] = clean;
      }
      for (const [k, v] of Object.entries(parsed.byPhone || {})) {
        const clean = sanitizePeerMeta(v);
        if (clean) {
          const digits = normalizePhoneDigits(k);
          if (digits) store.byPhone[digits] = clean;
        }
      }
      return store;
    }

    // Legacy flat format { [conversationId]: RememberedPeerMeta }
    for (const [k, v] of Object.entries(parsed)) {
      const clean = sanitizePeerMeta(v);
      if (!clean) continue;
      empty.byConv[k] = clean;
      if (clean.peerId) empty.byPeerId[clean.peerId.toLowerCase()] = clean;
      if (clean.peerPhone) empty.byPhone[clean.peerPhone] = clean;
    }
    return empty;
  } catch {
    return empty;
  }
}

export function getRememberedHeadPeerMap(
  schoolId: string,
  headId: string
): Record<string, RememberedPeerMeta> {
  return readRememberedHeadPeerStore(schoolId, headId).byConv;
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
  const peerPhone = normalizePhoneDigits(meta.peerPhone ?? '');
  const validPeerId = peerId && peerId !== headId ? peerId : '';
  const validPeerName = peerName && !isGenericHeadDmTitle(peerName) ? peerName : '';
  if (!validPeerId && !peerRole && !validPeerName && !peerPhone) return;
  try {
    const store = readRememberedHeadPeerStore(schoolId, headId);
    const prev = store.byConv[conversationId] || {};
    const merged: RememberedPeerMeta = {
      ...(validPeerId || prev.peerId ? { peerId: validPeerId || prev.peerId } : {}),
      ...(peerRole || prev.peerRole ? { peerRole: peerRole || prev.peerRole } : {}),
      ...(validPeerName || prev.peerName ? { peerName: validPeerName || prev.peerName } : {}),
      ...(peerPhone || prev.peerPhone ? { peerPhone: peerPhone || prev.peerPhone } : {}),
    };
    store.byConv[conversationId] = merged;
    if (merged.peerId && merged.peerName) {
      store.byPeerId[merged.peerId.toLowerCase()] = merged;
    }
    if (merged.peerPhone && merged.peerName) {
      store.byPhone[merged.peerPhone] = merged;
    }
    localStorage.setItem(headPeerMetaKey(schoolId, headId), JSON.stringify(store));
  } catch {
    // Non-fatal storage error
  }
}

function findContactMatch(
  contacts: ChatContactItem[],
  peerId?: string,
  peerPhone?: string,
  title?: string
): ChatContactItem | null {
  if (!contacts.length) return null;
  const normId = String(peerId ?? '').trim().toLowerCase();
  if (normId) {
    const idHit = contacts.find((c) => {
      if (c.id && c.id.trim().toLowerCase() === normId) return true;
      return Boolean(c.altIds?.some((aid) => aid.trim().toLowerCase() === normId));
    });
    if (idHit) return idHit;
  }

  const phoneCandidates: string[] = [];
  if (peerPhone && normalizePhoneDigits(peerPhone).length >= 7) {
    phoneCandidates.push(peerPhone);
  }
  if (title && isPhoneLikeLabel(title)) {
    phoneCandidates.push(title);
  }
  for (const ph of phoneCandidates) {
    const phHit = contacts.find((c) => {
      if (c.phone && phonesMatch(ph, c.phone)) return true;
      return Boolean(c.phones?.some((cp) => phonesMatch(ph, cp)));
    });
    if (phHit) return phHit;
  }
  return null;
}

function findRememberedMatch(
  store: RememberedPeerStore,
  conversationId: string,
  peerId?: string,
  peerPhone?: string,
  title?: string
): RememberedPeerMeta | null {
  const byConv = store.byConv[conversationId];
  if (byConv?.peerName && !isGenericHeadDmTitle(byConv.peerName)) return byConv;
  if (peerId) {
    const byId = store.byPeerId[peerId.trim().toLowerCase()];
    if (byId?.peerName && !isGenericHeadDmTitle(byId.peerName)) return byId;
  }
  const phoneCandidates = [peerPhone, title && isPhoneLikeLabel(title) ? title : ''].filter(Boolean) as string[];
  for (const ph of phoneCandidates) {
    const exact = store.byPhone[normalizePhoneDigits(ph)];
    if (exact?.peerName && !isGenericHeadDmTitle(exact.peerName)) return exact;
    for (const [k, v] of Object.entries(store.byPhone)) {
      if (v?.peerName && !isGenericHeadDmTitle(v.peerName) && phonesMatch(ph, k)) {
        return v;
      }
    }
  }
  return byConv || null;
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
  const nested =
    item.conversation && typeof item.conversation === 'object' && !Array.isArray(item.conversation)
      ? (item.conversation as Record<string, any>)
      : null;
  const merged = nested ? { ...nested, ...item } : item;
  const conversationId = String(merged.conversation_id ?? merged.id ?? '').trim();
  if (!conversationId) return null;

  const rawUnreadVal =
    merged.unread_count ??
    merged.unread ??
    merged.unread_messages ??
    merged.unread_messages_count ??
    merged.unread_msg_count ??
    merged.new_messages ??
    merged.out_unread_count ??
    0;
  const rawUnread = Number(rawUnreadVal);

  const kind = String(merged.kind ?? '').trim().toLowerCase();
  const isGroup = kind.includes('group') || kind.includes('class');
  const peer = extractPeerInfo(merged, viewerRole, viewerUserId);
  const otherRole = peer.peerRole;
  const otherId = peer.peerId;
  const otherPhone = peer.peerPhone;
  const peerIds = isGroup ? [] : peer.peerIds;
  const peerPhones = isGroup ? [] : peer.peerPhones;
  const title = resolveChatTitle(merged, kind, otherRole, viewerRole, viewerUserId);

  // Extract last message from string or nested object across plausible gateway field names
  const lastMsgCandidate =
    merged.last_message ??
    merged.latest_message ??
    merged.last_msg ??
    merged.out_last_message ??
    merged.last_message_body ??
    merged.last_message_text ??
    merged.last_body ??
    merged.preview ??
    merged.snippet ??
    merged.message ??
    merged.body;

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
      merged.last_message_body ??
      merged.last_message_text ??
      merged.last_body ??
      merged.preview ??
      merged.snippet;
    if (typeof fallbackText === 'string') {
      lastMessageText = fallbackText.trim();
    }
  }

  const rawMediaTypeVal =
    merged.last_media_type ??
    merged.out_last_media_type ??
    merged.last_message_media_type ??
    merged.last_attachment_type ??
    merged.media_type ??
    merged.attachment_type ??
    merged.media_kind ??
    lastMsgObj?.media_type ??
    lastMsgObj?.attachment_type ??
    lastMsgObj?.media_kind;
  const lastMediaType = normalizeMediaType(rawMediaTypeVal);

  const hasLastAttachment = Boolean(
    !lastMediaType &&
      ((typeof rawMediaTypeVal === 'string' && rawMediaTypeVal.trim().length > 0) ||
        merged.last_media_url ||
        merged.last_attachment_url ||
        merged.has_attachment === true ||
        lastMsgObj?.media_url ||
        lastMsgObj?.attachment_url)
  );

  const rawLastAt =
    merged.last_at ??
    merged.out_last_at ??
    merged.last_message_at ??
    merged.last_msg_at ??
    merged.latest_message_at ??
    lastMsgObj?.created_at ??
    lastMsgObj?.sent_at ??
    lastMsgObj?.timestamp ??
    merged.updated_at ??
    merged.last_updated_at ??
    merged.created_at ??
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
    ...(otherPhone ? { other_phone: otherPhone } : {}),
    ...(peerIds.length > 0 ? { peer_ids: peerIds } : {}),
    ...(peerPhones.length > 0 ? { peer_phones: peerPhones } : {}),
    ...(lastMediaType ? { last_media_type: lastMediaType } : {}),
    ...(hasLastAttachment ? { has_last_attachment: true } : {}),
  };
}

function mapStartConversation(
  row: Record<string, any>,
  fallbackTitle: string,
  fallbackKind: string = 'direct',
  viewerRole?: UserRole,
  peerMeta?: {
    other_id?: string;
    other_role?: string;
    other_phone?: string;
    peer_ids?: string[];
    peer_phones?: string[];
  },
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
  const otherPhone = String(
    peerMeta?.other_phone ?? extracted.peerPhone ?? ''
  ).trim();

  const peerIds: string[] = [];
  if (otherId) addUniqueTrimmed(peerIds, otherId);
  (peerMeta?.peer_ids || []).forEach((id) => addUniqueTrimmed(peerIds, id));
  extracted.peerIds.forEach((id) => addUniqueTrimmed(peerIds, id));
  const filteredPeerIds = viewerUserId
    ? peerIds.filter((id) => id !== viewerUserId.trim())
    : peerIds;

  const peerPhones: string[] = [];
  if (otherPhone) addUniquePhone(peerPhones, otherPhone);
  (peerMeta?.peer_phones || []).forEach((ph) => addUniquePhone(peerPhones, ph));
  extracted.peerPhones.forEach((ph) => addUniquePhone(peerPhones, ph));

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
    ...(otherPhone ? { other_phone: otherPhone } : {}),
    ...(filteredPeerIds.length > 0 ? { peer_ids: filteredPeerIds } : {}),
    ...(peerPhones.length > 0 ? { peer_phones: peerPhones } : {}),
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

const lastUnfilteredNonSelfChats = new Map<string, ChatConversationItem[]>();

function isGroupKind(kind?: string): boolean {
  const k = normalizeCompareText(kind);
  return k.includes('group') || k.includes('class');
}

function isPrincipalOfficeChat(chat: ChatConversationItem): boolean {
  return (
    !isGroupKind(chat.kind) &&
    (isHeadChatKind(chat.kind, chat.other_role) || isPrincipalOfficeLabel(chat.title))
  );
}

function hasChatPreview(chat: ChatConversationItem): boolean {
  return Boolean(
    (chat.last_message && chat.last_message.trim().length > 0) ||
      chat.last_media_type ||
      chat.has_last_attachment
  );
}

function hasResolvedDirectTitle(chat: ChatConversationItem, viewerRole: UserRole): boolean {
  if (viewerRole === 'head') {
    return !isGenericHeadDmTitle(chat.title);
  }
  const lower = normalizeCompareText(chat.title);
  return (
    !isBlankOrUnknownName(chat.title) &&
    !isPhoneLikeLabel(chat.title) &&
    lower !== 'chat' &&
    lower !== 'direct' &&
    lower !== 'direct chat' &&
    lower !== 'dm' &&
    lower !== 'conversation' &&
    lower !== 'message' &&
    lower !== 'teacher' &&
    lower !== 'parent'
  );
}

function collectChatPeerIds(chat: ChatConversationItem, viewerUserId?: string): string[] {
  const normSelf = String(viewerUserId ?? '').trim().toLowerCase();
  const out: string[] = [];
  const candidates = [chat.other_id, ...(chat.peer_ids || [])];
  for (const raw of candidates) {
    const id = String(raw ?? '').trim();
    if (!id) continue;
    const lower = id.toLowerCase();
    if (normSelf && lower === normSelf) continue;
    if (lower === '__principal__') continue;
    if (!out.includes(lower)) out.push(lower);
  }
  return out;
}

function collectChatPeerPhones(chat: ChatConversationItem): string[] {
  const out: string[] = [];
  const candidates = [
    chat.other_phone,
    ...(chat.peer_phones || []),
    isPhoneLikeLabel(chat.title) ? chat.title : '',
  ];
  for (const raw of candidates) {
    const digits = normalizePhoneDigits(raw);
    if (digits.length >= 7 && !out.includes(digits)) {
      out.push(digits);
    }
  }
  return out;
}

function hasConflictingStrictRole(roleA?: string, roleB?: string): boolean {
  const a = normalizeCompareText(roleA);
  const b = normalizeCompareText(roleB);
  return (a === 'teacher' && b === 'parent') || (a === 'parent' && b === 'teacher');
}

export interface PeerMatchTarget {
  id?: string;
  altIds?: string[];
  phone?: string;
  phones?: string[];
  role?: string;
}

/**
 * Checks whether an existing conversation matches a direct peer by real identity
 * (ID / altIds / phone suffix matching). Never matches groups, self-chats,
 * Principal Office rows for teacher/parent contacts, or generic titles alone.
 */
export function doesChatMatchPeer(
  chat: ChatConversationItem | null | undefined,
  peer: PeerMatchTarget,
  viewerRole: UserRole,
  viewerUserId?: string,
  viewerSchoolId?: string
): boolean {
  if (!chat) return false;
  if (isGroupKind(chat.kind)) return false;
  if (isSelfConversationItem(chat, viewerRole, viewerUserId, viewerSchoolId)) return false;

  const targetRole = normalizeCompareText(peer.role);
  if (viewerRole !== 'head' && targetRole !== 'head' && isPrincipalOfficeChat(chat)) {
    return false;
  }

  if (hasConflictingStrictRole(targetRole, chat.other_role)) {
    return false;
  }

  const normSelf = String(viewerUserId ?? '').trim().toLowerCase();
  const targetIds = new Set<string>();
  for (const raw of [peer.id, ...(peer.altIds || [])]) {
    const lower = String(raw ?? '').trim().toLowerCase();
    if (!lower || lower === '__principal__' || (normSelf && lower === normSelf)) continue;
    targetIds.add(lower);
  }

  if (targetIds.size > 0) {
    const chatIds = collectChatPeerIds(chat, viewerUserId);
    if (chatIds.some((id) => targetIds.has(id))) {
      return true;
    }
  }

  const targetPhones: string[] = [];
  for (const raw of [peer.phone, ...(peer.phones || [])]) {
    const digits = normalizePhoneDigits(raw);
    if (digits.length >= 7 && !targetPhones.includes(digits)) {
      targetPhones.push(digits);
    }
  }

  if (targetPhones.length > 0) {
    const chatPhones = collectChatPeerPhones(chat);
    for (const tp of targetPhones) {
      if (chatPhones.some((cp) => phonesMatch(tp, cp))) {
        return true;
      }
    }
  }

  return false;
}

function pickBetterChatRow(
  a: ChatConversationItem,
  b: ChatConversationItem,
  viewerRole: UserRole
): number {
  const aMs = parseTimestampMs(a.last_at);
  const bMs = parseTimestampMs(b.last_at);
  if (aMs !== bMs) return bMs - aMs;

  const aPreview = hasChatPreview(a) ? 1 : 0;
  const bPreview = hasChatPreview(b) ? 1 : 0;
  if (aPreview !== bPreview) return bPreview - aPreview;

  const aTitle = hasResolvedDirectTitle(a, viewerRole) ? 1 : 0;
  const bTitle = hasResolvedDirectTitle(b, viewerRole) ? 1 : 0;
  if (aTitle !== bTitle) return bTitle - aTitle;

  const aUnread = Number.isFinite(a.unread_count) ? a.unread_count : 0;
  const bUnread = Number.isFinite(b.unread_count) ? b.unread_count : 0;
  if (aUnread !== bUnread) return bUnread - aUnread;

  return 0;
}

function mergeDirectCluster(
  members: ChatConversationItem[],
  viewerRole: UserRole,
  viewerUserId?: string
): ChatConversationItem {
  if (members.length === 1) return members[0];
  const sorted = [...members].sort((a, b) => pickBetterChatRow(a, b, viewerRole));
  const winner: ChatConversationItem = { ...sorted[0] };
  const winnerMs = parseTimestampMs(winner.last_at);

  const mergedPeerIds: string[] = [];
  const mergedPeerPhones: string[] = [];

  for (const row of sorted) {
    if (row.other_id) addUniqueTrimmed(mergedPeerIds, row.other_id);
    (row.peer_ids || []).forEach((id) => addUniqueTrimmed(mergedPeerIds, id));
    if (row.other_phone) addUniquePhone(mergedPeerPhones, row.other_phone);
    (row.peer_phones || []).forEach((ph) => addUniquePhone(mergedPeerPhones, ph));
    if (isPhoneLikeLabel(row.title)) addUniquePhone(mergedPeerPhones, row.title);

    if (!winner.other_id && row.other_id) winner.other_id = row.other_id;
    if (!winner.other_role && row.other_role) winner.other_role = row.other_role;
    if (!winner.other_phone && row.other_phone) winner.other_phone = row.other_phone;
    if (!hasResolvedDirectTitle(winner, viewerRole) && hasResolvedDirectTitle(row, viewerRole)) {
      winner.title = row.title;
    }
    if (!hasChatPreview(winner) && hasChatPreview(row)) {
      const rowMs = parseTimestampMs(row.last_at);
      if (winnerMs === 0 || rowMs === winnerMs) {
        winner.last_message = row.last_message;
        if (row.last_media_type) winner.last_media_type = row.last_media_type;
        if (row.has_last_attachment) winner.has_last_attachment = true;
      }
    }
  }

  const normSelf = String(viewerUserId ?? '').trim();
  const cleanIds = normSelf
    ? mergedPeerIds.filter((id) => id !== normSelf && id.toLowerCase() !== '__principal__')
    : mergedPeerIds.filter((id) => id.toLowerCase() !== '__principal__');
  if (cleanIds.length > 0) winner.peer_ids = cleanIds;
  if (mergedPeerPhones.length > 0) winner.peer_phones = mergedPeerPhones;
  return winner;
}

/**
 * Deduplicates legacy duplicate direct (1:1) conversations for the same peer across all roles.
 * Keeps the latest/best row per peer. Never merges group chats or distinct unknown-peer DMs.
 */
export function dedupeDirectConversations(
  chats: ChatConversationItem[],
  viewerRole: UserRole,
  viewerUserId?: string,
  viewerSchoolId?: string
): ChatConversationItem[] {
  if (chats.length <= 1) return chats;

  // Dedupe exact duplicate conversation_ids first while preserving best metadata
  const byConvId = new Map<string, ChatConversationItem>();
  const uniqueRows: ChatConversationItem[] = [];
  for (const chat of chats) {
    if (!chat) continue;
    const cid = chat.conversation_id;
    const existing = byConvId.get(cid);
    if (!existing) {
      byConvId.set(cid, chat);
      uniqueRows.push(chat);
    } else {
      const merged = isGroupKind(chat.kind)
        ? pickBetterChatRow(existing, chat, viewerRole) <= 0
          ? existing
          : chat
        : mergeDirectCluster([existing, chat], viewerRole, viewerUserId);
      const idx = uniqueRows.indexOf(existing);
      if (idx >= 0) uniqueRows[idx] = merged;
      byConvId.set(cid, merged);
    }
  }

  if (uniqueRows.length <= 1) return uniqueRows;

  // Union-find over direct chat indices
  const parent = uniqueRows.map((_, i) => i);
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  // Precompute identity metadata per direct row
  const meta = uniqueRows.map((chat) => {
    const isGroup = isGroupKind(chat.kind);
    const isSelf = isSelfConversationItem(chat, viewerRole, viewerUserId, viewerSchoolId);
    const isHeadDm = viewerRole !== 'head' && !isGroup && isPrincipalOfficeChat(chat);
    const peerIds = isGroup || isSelf || isHeadDm ? [] : collectChatPeerIds(chat, viewerUserId);
    const peerPhones = isGroup || isSelf || isHeadDm ? [] : collectChatPeerPhones(chat);
    return { isGroup, isSelf, isHeadDm, peerIds, peerPhones, role: normalizeCompareText(chat.other_role) };
  });

  const canMergePair = (i: number, j: number): boolean => {
    if (meta[i].isGroup || meta[j].isGroup) return false;
    if (meta[i].isSelf || meta[j].isSelf) return false;
    if (meta[i].isHeadDm || meta[j].isHeadDm) {
      return meta[i].isHeadDm && meta[j].isHeadDm;
    }
    if (hasConflictingStrictRole(meta[i].role, meta[j].role)) return false;
    return true;
  };

  // Union all Principal Office DM rows for teacher/parent
  let firstHeadDmIdx = -1;
  for (let i = 0; i < uniqueRows.length; i++) {
    if (meta[i].isHeadDm) {
      if (firstHeadDmIdx === -1) firstHeadDmIdx = i;
      else union(firstHeadDmIdx, i);
    }
  }

  // Index by peer ID
  const idToIndices = new Map<string, number[]>();
  for (let i = 0; i < uniqueRows.length; i++) {
    for (const id of meta[i].peerIds) {
      const list = idToIndices.get(id);
      if (list) list.push(i);
      else idToIndices.set(id, [i]);
    }
  }
  for (const indices of idToIndices.values()) {
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        if (canMergePair(indices[a], indices[b])) {
          union(indices[a], indices[b]);
        }
      }
    }
  }

  // Pairwise phone suffix check only across direct rows with phones
  const phoneRowIndices: number[] = [];
  for (let i = 0; i < uniqueRows.length; i++) {
    if (meta[i].peerPhones.length > 0) phoneRowIndices.push(i);
  }
  for (let a = 0; a < phoneRowIndices.length; a++) {
    const i = phoneRowIndices[a];
    for (let b = a + 1; b < phoneRowIndices.length; b++) {
      const j = phoneRowIndices[b];
      if (!canMergePair(i, j)) continue;
      if (find(i) === find(j)) continue;
      const phoneOverlap = meta[i].peerPhones.some((pi) =>
        meta[j].peerPhones.some((pj) => phonesMatch(pi, pj))
      );
      if (phoneOverlap) {
        union(i, j);
      }
    }
  }

  // Collect clusters in original appearance order
  const clusters = new Map<number, ChatConversationItem[]>();
  const clusterOrder: number[] = [];
  for (let i = 0; i < uniqueRows.length; i++) {
    const root = find(i);
    const list = clusters.get(root);
    if (list) list.push(uniqueRows[i]);
    else {
      clusters.set(root, [uniqueRows[i]]);
      clusterOrder.push(root);
    }
  }

  const result = clusterOrder.map((root) => {
    const group = clusters.get(root)!;
    if (group.length === 1 || isGroupKind(group[0].kind)) return group[0];
    return mergeDirectCluster(group, viewerRole, viewerUserId);
  });

  // Sort by latest activity descending (stable for rows without timestamps)
  result.sort((a, b) => parseTimestampMs(b.last_at) - parseTimestampMs(a.last_at));
  return result;
}

/**
 * Upserts a newly opened or created conversation into the local chat list
 * without ever leaving duplicate rows for the same peer or conversation_id.
 */
export function upsertChatInList(
  list: ChatConversationItem[],
  incoming: ChatConversationItem,
  viewerRole: UserRole,
  viewerUserId?: string,
  viewerSchoolId?: string
): ChatConversationItem[] {
  if (!incoming || isSelfConversationItem(incoming, viewerRole, viewerUserId, viewerSchoolId)) {
    return list;
  }

  const existingIdx = list.findIndex((c) => c.conversation_id === incoming.conversation_id);
  let next: ChatConversationItem[];
  if (existingIdx >= 0) {
    const existing = list[existingIdx];
    const merged: ChatConversationItem = {
      ...existing,
      ...incoming,
      title: hasResolvedDirectTitle(incoming, viewerRole)
        ? incoming.title
        : hasResolvedDirectTitle(existing, viewerRole)
          ? existing.title
          : incoming.title || existing.title,
      last_message: incoming.last_message || existing.last_message,
      last_at:
        parseTimestampMs(incoming.last_at) >= parseTimestampMs(existing.last_at)
          ? incoming.last_at || existing.last_at
          : existing.last_at,
      unread_count: existing.unread_count,
      ...(existing.last_media_type && !incoming.last_media_type
        ? { last_media_type: existing.last_media_type }
        : {}),
      ...(existing.has_last_attachment && !incoming.has_last_attachment
        ? { has_last_attachment: true }
        : {}),
    };
    next = list.map((c, idx) => (idx === existingIdx ? merged : c));
  } else {
    next = [incoming, ...list];
  }

  const deduped = dedupeDirectConversations(next, viewerRole, viewerUserId, viewerSchoolId);
  // Keep a brand-new empty chat (no last_at) pinned at the top if it was just inserted
  if (existingIdx === -1 && !incoming.last_at) {
    const matchIdx = deduped.findIndex((c) => c.conversation_id === incoming.conversation_id);
    if (matchIdx > 0) {
      const [item] = deduped.splice(matchIdx, 1);
      deduped.unshift(item);
    }
  }
  return deduped;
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
  const visible = filterHiddenDeletedChats(nonSelf, role, userId, schoolId);
  return dedupeDirectConversations(visible, role, userId, schoolId);
}

export function invalidateChatsCache(role: UserRole, userId: string, schoolId?: string): void {
  if (!userId) return;
  const prefix = chatListCacheKey(role, userId, schoolId);
  invalidateCachePrefix(prefix);
  lastUnfilteredNonSelfChats.delete(prefix);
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
    const headContactsPromise =
      role === 'head' && headAuth?.accessToken
        ? getChatContacts('head', userId, '', headAuth).catch(() => ({
            success: false,
            contacts: [] as ChatContactItem[],
          }))
        : null;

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

    // Head-only proactive contact resolution, bounded preview & client-side unread hydration.
    if (role === 'head' && headAuth?.schoolId && chats.length > 0) {
      const lastReadMap = getHeadChatLastReadMap(headAuth.schoolId, userId);
      const peerStore = readRememberedHeadPeerStore(headAuth.schoolId, userId);
      const headContactsRes = headContactsPromise ? await headContactsPromise : null;
      const headContacts =
        headContactsRes && headContactsRes.success ? headContactsRes.contacts : [];

      const applyContactMatch = (chat: ChatConversationItem): boolean => {
        const hit = findContactMatch(headContacts, chat.other_id, chat.other_phone, chat.title);
        if (hit?.name && !isGenericHeadDmTitle(hit.name)) {
          chat.title = hit.name;
          if (!chat.other_id && hit.id && hit.id !== userId) chat.other_id = hit.id;
          if (!chat.other_role && (hit.role === 'teacher' || hit.role === 'parent')) {
            chat.other_role = hit.role;
          }
          if (!chat.other_phone && hit.phone) chat.other_phone = hit.phone;
          return true;
        }
        return false;
      };

      // Pass 1: backfill missing identifiers from remembered peer store & match against contacts immediately
      for (const chat of chats) {
        const isGroup = chat.kind.includes('group') || chat.kind.includes('class');
        if (isGroup) continue;
        const mem = findRememberedMatch(
          peerStore,
          chat.conversation_id,
          chat.other_id,
          chat.other_phone,
          chat.title
        );
        if (!chat.other_id && mem?.peerId && mem.peerId !== userId) {
          chat.other_id = mem.peerId;
        }
        if (!chat.other_phone && mem?.peerPhone) {
          chat.other_phone = mem.peerPhone;
        }
        if (!chat.other_role && (mem?.peerRole === 'teacher' || mem?.peerRole === 'parent')) {
          chat.other_role = mem.peerRole;
        }
        if (isGenericHeadDmTitle(chat.title)) {
          applyContactMatch(chat);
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

      // Hydrate ALL unresolved generic/phone-titled DM rows (up to 25) plus up to 12 other rows for preview/unread
      const MAX_PREVIEW_HYDRATE = 12;
      const MAX_TITLE_HYDRATE = 25;
      const CONCURRENCY = 4;

      const unresolvedTitleChats = chats
        .filter((chat) => {
          const isGroup = chat.kind.includes('group') || chat.kind.includes('class');
          return !isGroup && isGenericHeadDmTitle(chat.title);
        })
        .slice(0, MAX_TITLE_HYDRATE);

      const unresolvedSet = new Set(unresolvedTitleChats.map((c) => c.conversation_id));
      const previewOnlyChats = chats
        .filter((chat) => {
          if (unresolvedSet.has(chat.conversation_id)) return false;
          const missingPreview =
            !chat.last_message && !chat.last_media_type && !chat.has_last_attachment;
          const lastReadIso = lastReadMap[chat.conversation_id];
          const readMs = parseTimestampMs(lastReadIso);
          const lastAtMs = parseTimestampMs(chat.last_at);
          const alreadyReadUpToLastAt = readMs > 0 && lastAtMs > 0 && lastAtMs <= readMs;
          const needsUnreadCheck = chat.unread_count === 0 && !alreadyReadUpToLastAt;
          return missingPreview || needsUnreadCheck;
        })
        .slice(0, MAX_PREVIEW_HYDRATE);

      const toHydrate = [...unresolvedTitleChats, ...previewOnlyChats];

      for (let i = 0; i < toHydrate.length; i += CONCURRENCY) {
        const batch = toHydrate.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async (chat) => {
            try {
              const msgRes = await getChatMessages('head', userId, '', chat.conversation_id, headAuth);
              if (!msgRes.success) return;

              const isGroup = chat.kind.includes('group') || chat.kind.includes('class');
              if (!isGroup) {
                // Apply any participants / conversation / teacher / parent metadata returned with messages
                if (msgRes.peerHint) {
                  if (!chat.other_id && msgRes.peerHint.peerId && msgRes.peerHint.peerId !== userId) {
                    chat.other_id = msgRes.peerHint.peerId;
                  }
                  if (!chat.other_phone && msgRes.peerHint.peerPhone) {
                    chat.other_phone = msgRes.peerHint.peerPhone;
                  }
                  if (
                    !chat.other_role &&
                    (msgRes.peerHint.peerRole === 'teacher' || msgRes.peerHint.peerRole === 'parent')
                  ) {
                    chat.other_role = msgRes.peerHint.peerRole;
                  }
                  if (
                    isGenericHeadDmTitle(chat.title) &&
                    msgRes.peerHint.peerName &&
                    !isGenericHeadDmTitle(msgRes.peerHint.peerName)
                  ) {
                    chat.title = msgRes.peerHint.peerName.trim();
                  }
                }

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
                  if (withSenderId?.sender_id) chat.other_id = withSenderId.sender_id;
                }
                if (!chat.other_phone) {
                  const withSenderPhone = incomingNonHead.find(
                    (m) =>
                      (m.sender_phone && normalizePhoneDigits(m.sender_phone).length >= 7) ||
                      isPhoneLikeLabel(m.sender_name)
                  );
                  if (withSenderPhone) {
                    chat.other_phone = withSenderPhone.sender_phone || withSenderPhone.sender_name;
                  }
                }
                if (isGenericHeadDmTitle(chat.title)) {
                  const peerMsg = incomingNonHead.find(
                    (m) => m.sender_name && !isGenericHeadDmTitle(m.sender_name)
                  );
                  if (peerMsg) {
                    chat.title = peerMsg.sender_name.trim();
                    if (
                      !chat.other_role &&
                      (peerMsg.sender_role === 'teacher' || peerMsg.sender_role === 'parent')
                    ) {
                      chat.other_role = peerMsg.sender_role;
                    }
                  } else {
                    applyContactMatch(chat);
                  }
                }
              }

              if (msgRes.messages.length === 0) return;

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
                const unread = msgRes.messages.filter(
                  (m) => m.is_mine === false && parseTimestampMs(m.created_at) > readMs
                ).length;
                chat.unread_count = unread;
              } else if (chat.unread_count === 0) {
                const unread = msgRes.messages.filter((m) => m.is_mine === false).length;
                chat.unread_count = unread;
              }
            } catch {
              // Keep base chat row if individual preview fetch fails
            }
          })
        );
      }

      // Pass 3: match any newly discovered IDs/phones against contacts, then remembered peer store, & save resolved names
      for (const chat of chats) {
        const isGroup = chat.kind.includes('group') || chat.kind.includes('class');
        if (isGroup) continue;
        if (isGenericHeadDmTitle(chat.title)) {
          applyContactMatch(chat);
        }
        if (isGenericHeadDmTitle(chat.title)) {
          const mem = findRememberedMatch(
            peerStore,
            chat.conversation_id,
            chat.other_id,
            chat.other_phone,
            chat.title
          );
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
            peerPhone: chat.other_phone,
          });
        }
      }

      chats.sort((a, b) => parseTimestampMs(b.last_at) - parseTimestampMs(a.last_at));
    }

    if (role !== 'head') {
      chats.sort((a, b) => parseTimestampMs(b.last_at) - parseTimestampMs(a.last_at));
    }

    lastUnfilteredNonSelfChats.set(chatListCacheKey(role, userId, headAuth?.schoolId), chats);
    const visibleChats = filterHiddenDeletedChats(chats, role, userId, headAuth?.schoolId);
    const dedupedChats = dedupeDirectConversations(visibleChats, role, userId, headAuth?.schoolId);
    return { success: true, chats: dedupedChats };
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
      const senderPhone = String(
        item.sender_phone ??
          item.sender_whatsapp ??
          item.sender_mobile ??
          item.phone ??
          item.whatsapp_number ??
          ''
      ).trim();
      messages.push({
        id,
        ...(senderId ? { sender_id: senderId } : {}),
        ...(normalizePhoneDigits(senderPhone).length >= 7 ? { sender_phone: senderPhone } : {}),
        sender_name: senderName,
        ...(senderRole ? { sender_role: senderRole } : {}),
        body,
        created_at: createdAt,
        is_mine: isMine,
        ...(safeMediaUrl ? { media_url: safeMediaUrl } : {}),
        ...(mediaType ? { media_type: mediaType } : {}),
      });
    });

    let peerHint: { peerId?: string; peerRole?: string; peerName?: string; peerPhone?: string } | undefined;
    if (role === 'head' && row && typeof row === 'object') {
      const hintSource =
        row.conversation && typeof row.conversation === 'object' && !Array.isArray(row.conversation)
          ? { ...row.conversation, ...row }
          : row;
      const extractedHint = extractPeerInfo(hintSource, 'head', userId);
      if (
        extractedHint.peerId ||
        extractedHint.peerRole ||
        extractedHint.peerName ||
        extractedHint.peerPhone
      ) {
        peerHint = {
          ...(extractedHint.peerId ? { peerId: extractedHint.peerId } : {}),
          ...(extractedHint.peerRole ? { peerRole: extractedHint.peerRole } : {}),
          ...(extractedHint.peerName ? { peerName: extractedHint.peerName } : {}),
          ...(extractedHint.peerPhone ? { peerPhone: extractedHint.peerPhone } : {}),
        };
      }
    }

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

    return { success: true, messages, ...(peerHint ? { peerHint } : {}) };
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
      phones: Set<string>;
      altIds: Set<string>;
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
          ? item.parent_id ?? item.out_parent_id ?? item.id ?? item.user_id ?? ''
          : role === 'parent'
            ? itemRole === 'head'
              ? item.head_id ?? item.out_head_id ?? item.id ?? '__principal__'
              : item.teacher_id ?? item.out_teacher_id ?? item.id ?? item.user_id ?? ''
            : item.id ??
                item.teacher_id ??
                item.out_teacher_id ??
                item.parent_id ??
                item.out_parent_id ??
                item.user_id ??
                item.auth_user_id ??
                ''
      ).trim();
      const name = String(
        extractNestedName(item) ||
          item.name ||
          item.out_name ||
          item.full_name ||
          item.display_name ||
          item.parent_name ||
          item.out_parent_name ||
          item.teacher_name ||
          item.out_teacher_name ||
          item.head_name ||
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
          phones: new Set<string>(),
          altIds: new Set<string>(),
        };
        mergedMap.set(key, entry);
      } else {
        if (resolvedIsHeadTeacher) entry.isHeadTeacher = true;
        if (rowHasClass) entry.hasAnyClassInfo = true;
        if (rowMatchesClass && rowHasClass) entry.matchesAllowedClass = true;
      }

      for (const alt of [
        item.id,
        item.teacher_id,
        item.out_teacher_id,
        item.parent_id,
        item.out_parent_id,
        item.user_id,
        item.auth_user_id,
        item.member_id,
        item.contact_id,
      ]) {
        const s = String(alt ?? '').trim();
        if (s) entry.altIds.add(s);
      }
      for (const ph of [
        item.phone,
        item.mobile,
        item.whatsapp,
        item.whatsapp_number,
        item.phone_number,
        item.contact_phone,
        item.out_phone,
        item.out_whatsapp,
        item.out_whatsapp_number,
        extractNestedPhone(item.user),
        extractNestedPhone(item.teacher),
        extractNestedPhone(item.parent),
      ]) {
        const rawPh = String(ph ?? '').trim();
        if (normalizePhoneDigits(rawPh).length >= 7) {
          entry.phones.add(rawPh);
        }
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

      const phoneList = Array.from(entry.phones);
      const altIdList = Array.from(entry.altIds).filter((aid) => aid !== entry.id);
      contacts.push({
        id: entry.id,
        name: entry.name,
        ...(entry.itemRole ? { role: entry.itemRole } : {}),
        ...(entry.isHeadTeacher ? { isHeadTeacher: true } : {}),
        ...(subtitleParts.length > 0 ? { subtitle: subtitleParts.join(' · ') } : {}),
        ...(phoneList.length > 0 ? { phone: phoneList[0], phones: phoneList } : {}),
        ...(altIdList.length > 0 ? { altIds: altIdList } : {}),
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

export interface StartDirectChatPeerHints {
  altIds?: string[];
  phone?: string;
  phones?: string[];
}

const inFlightStartChats = new Map<string, Promise<StartChatResult>>();

function runStartChatGuarded(
  flightKey: string,
  work: () => Promise<StartChatResult>
): Promise<StartChatResult> {
  const existing = inFlightStartChats.get(flightKey);
  if (existing) return existing;

  const promise = work().finally(() => {
    inFlightStartChats.delete(flightKey);
  });
  inFlightStartChats.set(flightKey, promise);
  return promise;
}

async function findExistingDirectChatFresh(params: {
  role: UserRole;
  userId: string;
  pin: string;
  headAuth?: HeadChatAuth;
  peer?: PeerMatchTarget;
  matchPrincipalOffice?: boolean;
}): Promise<{ ok: boolean; match?: ChatConversationItem; wasHidden?: boolean; error?: string }> {
  const { role, userId, pin, headAuth, peer, matchPrincipalOffice } = params;
  const chatsRes = await getChats(role, userId, pin, headAuth, { force: true });
  if (!chatsRes.success) {
    // Fallback check against in-memory cache before failing — never create blind on refresh error
    const cached = peekChatsCache(role, userId, headAuth?.schoolId);
    if (cached && cached.length > 0) {
      const cachedMatch = matchPrincipalOffice
        ? cached.find((c) => isPrincipalOfficeChat(c))
        : peer
          ? cached.find((c) => doesChatMatchPeer(c, peer, role, userId, headAuth?.schoolId))
          : undefined;
      if (cachedMatch) return { ok: true, match: cachedMatch };
    }
    return {
      ok: false,
      error: chatsRes.error || 'Could not verify existing chats. Please try again.',
    };
  }

  const visibleMatch = matchPrincipalOffice
    ? chatsRes.chats.find((c) => isPrincipalOfficeChat(c))
    : peer
      ? chatsRes.chats.find((c) => doesChatMatchPeer(c, peer, role, userId, headAuth?.schoolId))
      : undefined;
  if (visibleMatch) {
    return { ok: true, match: visibleMatch };
  }

  // Also check unfiltered non-self list (e.g., if user previously deleted/hid the DM locally)
  const rawList = lastUnfilteredNonSelfChats.get(chatListCacheKey(role, userId, headAuth?.schoolId));
  if (rawList && rawList.length > 0) {
    const rawMatches = rawList.filter((c) =>
      matchPrincipalOffice
        ? isPrincipalOfficeChat(c)
        : peer
          ? doesChatMatchPeer(c, peer, role, userId, headAuth?.schoolId)
          : false
    );
    if (rawMatches.length > 0) {
      const dedupedRaw = dedupeDirectConversations(rawMatches, role, userId, headAuth?.schoolId);
      if (dedupedRaw[0]) {
        return { ok: true, match: dedupedRaw[0], wasHidden: true };
      }
    }
  }

  return { ok: true };
}

/**
 * Head / Principal: start or open direct chat with a teacher or parent.
 * Always re-checks the fresh chat list first and opens an existing DM without calling create.
 */
export async function startHeadDirectChat(
  headId: string,
  headAuth: HeadChatAuth,
  targetRole: 'teacher' | 'parent',
  targetId: string,
  targetName: string,
  peerHints?: StartDirectChatPeerHints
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

  const flightKey = `head:${headAuth.schoolId || ''}:${headId}:${targetRole}:${targetId.trim().toLowerCase()}`;
  return runStartChatGuarded(flightKey, async () => {
    try {
      const existingCheck = await findExistingDirectChatFresh({
        role: 'head',
        userId: headId,
        pin: '',
        headAuth,
        peer: {
          id: targetId,
          altIds: peerHints?.altIds,
          phone: peerHints?.phone,
          phones: peerHints?.phones,
          role: targetRole,
        },
      });
      if (!existingCheck.ok) {
        return { success: false, error: existingCheck.error };
      }
      if (existingCheck.match) {
        const existing = existingCheck.match;
        const resolvedTitle =
          !isGenericHeadDmTitle(existing.title)
            ? existing.title
            : targetName && !isGenericHeadDmTitle(targetName)
              ? targetName.trim()
              : existing.title;
        const mergedIds: string[] = [];
        if (existing.other_id) addUniqueTrimmed(mergedIds, existing.other_id);
        (existing.peer_ids || []).forEach((id) => addUniqueTrimmed(mergedIds, id));
        addUniqueTrimmed(mergedIds, targetId);
        (peerHints?.altIds || []).forEach((id) => addUniqueTrimmed(mergedIds, id));
        const mergedPhones: string[] = [];
        if (existing.other_phone) addUniquePhone(mergedPhones, existing.other_phone);
        (existing.peer_phones || []).forEach((ph) => addUniquePhone(mergedPhones, ph));
        if (peerHints?.phone) addUniquePhone(mergedPhones, peerHints.phone);
        (peerHints?.phones || []).forEach((ph) => addUniquePhone(mergedPhones, ph));

        const conversation: ChatConversationItem = {
          ...existing,
          title: resolvedTitle,
          other_id: existing.other_id || targetId,
          other_role: existing.other_role || targetRole,
          ...(existing.other_phone || peerHints?.phone
            ? { other_phone: existing.other_phone || peerHints?.phone }
            : {}),
          ...(mergedIds.length > 0 ? { peer_ids: mergedIds } : {}),
          ...(mergedPhones.length > 0 ? { peer_phones: mergedPhones } : {}),
        };

        saveRememberedHeadPeer(headAuth.schoolId, headId, conversation.conversation_id, {
          peerId: conversation.other_id || targetId,
          peerRole: conversation.other_role || targetRole,
          peerName: !isGenericHeadDmTitle(conversation.title) ? conversation.title : undefined,
          peerPhone: conversation.other_phone || peerHints?.phone,
        });
        if (existingCheck.wasHidden) {
          unhideDeletedChat('head', headId, conversation.conversation_id, headAuth.schoolId);
        }
        return { success: true, conversation };
      }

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
        {
          other_id: targetId,
          other_role: targetRole,
          other_phone: peerHints?.phone,
          peer_ids: peerHints?.altIds,
          peer_phones: peerHints?.phones,
        },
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
        peerPhone: conversation.other_phone || peerHints?.phone,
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
  });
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

  const flightKey = `teacher::${teacherId}:__principal_office__`;
  return runStartChatGuarded(flightKey, async () => {
    try {
      const existingCheck = await findExistingDirectChatFresh({
        role: 'teacher',
        userId: teacherId,
        pin,
        matchPrincipalOffice: true,
      });
      if (!existingCheck.ok) {
        return { success: false, error: existingCheck.error };
      }
      if (existingCheck.match) {
        if (existingCheck.wasHidden) {
          unhideDeletedChat('teacher', teacherId, existingCheck.match.conversation_id);
        }
        return {
          success: true,
          conversation: {
            ...existingCheck.match,
            title: isBlankOrUnknownName(existingCheck.match.title)
              ? 'Principal Office'
              : existingCheck.match.title,
          },
        };
      }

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
  });
}

/**
 * Teacher: start or open direct chat with a parent.
 */
export async function startTeacherParentChat(
  teacherId: string,
  pin: string,
  parentId: string,
  parentName: string,
  peerHints?: StartDirectChatPeerHints
): Promise<StartChatResult> {
  if (!teacherId || !pin || !parentId) {
    return { success: false, error: 'Could not open this chat. Please try again.' };
  }
  if (parentId === teacherId) {
    return { success: false, error: 'You cannot start a chat with yourself.' };
  }

  const flightKey = `teacher::${teacherId}:parent:${parentId.trim().toLowerCase()}`;
  return runStartChatGuarded(flightKey, async () => {
    try {
      const existingCheck = await findExistingDirectChatFresh({
        role: 'teacher',
        userId: teacherId,
        pin,
        peer: {
          id: parentId,
          altIds: peerHints?.altIds,
          phone: peerHints?.phone,
          phones: peerHints?.phones,
          role: 'parent',
        },
      });
      if (!existingCheck.ok) {
        return { success: false, error: existingCheck.error };
      }
      if (existingCheck.match) {
        const existing = existingCheck.match;
        if (existingCheck.wasHidden) {
          unhideDeletedChat('teacher', teacherId, existing.conversation_id);
        }
        return {
          success: true,
          conversation: {
            ...existing,
            title: hasResolvedDirectTitle(existing, 'teacher')
              ? existing.title
              : parentName || existing.title || 'Parent',
            other_id: existing.other_id || parentId,
            other_role: existing.other_role || 'parent',
          },
        };
      }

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

      const conversation = mapStartConversation(
        row!,
        parentName || 'Parent',
        'direct',
        'teacher',
        {
          other_id: parentId,
          other_role: 'parent',
          other_phone: peerHints?.phone,
          peer_ids: peerHints?.altIds,
          peer_phones: peerHints?.phones,
        },
        teacherId
      );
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
  });
}

/**
 * Parent: start or open direct chat with a teacher.
 */
export async function startParentTeacherChat(
  parentId: string,
  pin: string,
  teacherId: string,
  teacherName: string,
  peerHints?: StartDirectChatPeerHints
): Promise<StartChatResult> {
  if (!parentId || !pin || !teacherId) {
    return { success: false, error: 'Could not open this chat. Please try again.' };
  }
  if (teacherId === parentId) {
    return { success: false, error: 'You cannot start a chat with yourself.' };
  }

  const flightKey = `parent::${parentId}:teacher:${teacherId.trim().toLowerCase()}`;
  return runStartChatGuarded(flightKey, async () => {
    try {
      const existingCheck = await findExistingDirectChatFresh({
        role: 'parent',
        userId: parentId,
        pin,
        peer: {
          id: teacherId,
          altIds: peerHints?.altIds,
          phone: peerHints?.phone,
          phones: peerHints?.phones,
          role: 'teacher',
        },
      });
      if (!existingCheck.ok) {
        return { success: false, error: existingCheck.error };
      }
      if (existingCheck.match) {
        const existing = existingCheck.match;
        if (existingCheck.wasHidden) {
          unhideDeletedChat('parent', parentId, existing.conversation_id);
        }
        return {
          success: true,
          conversation: {
            ...existing,
            title: hasResolvedDirectTitle(existing, 'parent')
              ? existing.title
              : teacherName || existing.title || 'Teacher',
            other_id: existing.other_id || teacherId,
            other_role: existing.other_role || 'teacher',
          },
        };
      }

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

      const conversation = mapStartConversation(
        row!,
        teacherName || 'Teacher',
        'direct',
        'parent',
        {
          other_id: teacherId,
          other_role: 'teacher',
          other_phone: peerHints?.phone,
          peer_ids: peerHints?.altIds,
          peer_phones: peerHints?.phones,
        },
        parentId
      );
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
  });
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

  const flightKey = `parent::${parentId}:__principal_office__`;
  return runStartChatGuarded(flightKey, async () => {
    try {
      const existingCheck = await findExistingDirectChatFresh({
        role: 'parent',
        userId: parentId,
        pin,
        matchPrincipalOffice: true,
      });
      if (!existingCheck.ok) {
        return { success: false, error: existingCheck.error };
      }
      if (existingCheck.match) {
        if (existingCheck.wasHidden) {
          unhideDeletedChat('parent', parentId, existingCheck.match.conversation_id);
        }
        return {
          success: true,
          conversation: {
            ...existingCheck.match,
            title: isBlankOrUnknownName(existingCheck.match.title)
              ? headName || 'Principal'
              : existingCheck.match.title,
          },
        };
      }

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
  });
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
