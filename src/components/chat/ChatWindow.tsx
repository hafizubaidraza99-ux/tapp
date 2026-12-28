import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  RefreshCw,
  Send,
  AlertCircle,
  MessageSquare,
  Users,
  Building2,
  Paperclip,
  X,
  Image as ImageIcon,
  Video as VideoIcon,
  Trash2,
} from 'lucide-react';
import {
  ChatConversationItem,
  ChatMediaType,
  ChatMessageItem,
  UserRole,
} from '../../types';
import {
  CHAT_MEDIA_ACCEPT,
  formatMediaSize,
  getChatContacts,
  getChatMessages,
  isGenericHeadDmTitle,
  isHeadChatKind,
  isPhoneLikeLabel,
  isSafeMediaUrl,
  phonesMatch,
  saveRememberedHeadPeer,
  sendChatMessage,
  uploadChatMedia,
  validateChatMediaFile,
} from '../../services/chatService';
import { formatChatTimestamp } from '../../utils/dateUtils';

interface ChatWindowProps {
  role: UserRole;
  userId: string;
  pin: string;
  userName: string;
  schoolId?: string;
  headAccessToken?: string;
  conversation: ChatConversationItem;
  onBack: () => void;
  onMessagesLoaded?: (messages: ChatMessageItem[]) => void;
  onTitleResolved?: (conversationId: string, title: string, peerRole?: string) => void;
  onRequestDelete?: () => void;
}

interface PendingAttachment {
  file: File;
  previewUrl: string;
  mediaType: ChatMediaType;
  ext: string;
  contentType: string;
  uploaded?: {
    media_url: string;
    media_type: ChatMediaType;
  };
}

export function isGroupChatKind(kind: string): boolean {
  const k = String(kind || '').trim().toLowerCase();
  return k.includes('group') || k.includes('class');
}

export const ChatWindow: React.FC<ChatWindowProps> = ({
  role,
  userId,
  pin,
  userName,
  schoolId,
  headAccessToken,
  conversation,
  onBack,
  onMessagesLoaded,
  onTitleResolved,
  onRequestDelete,
}) => {
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [resolvedTitle, setResolvedTitle] = useState<string>(conversation.title);

  const [draft, setDraft] = useState<string>('');
  const [pendingMedia, setPendingMedia] = useState<PendingAttachment | null>(null);
  const [sending, setSending] = useState<boolean>(false);
  const [uploadStage, setUploadStage] = useState<'idle' | 'uploading' | 'sending'>('idle');
  const [sendError, setSendError] = useState<string | null>(null);

  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [failedMediaIds, setFailedMediaIds] = useState<Record<string, boolean>>({});

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastSignatureRef = useRef<string>('');
  const didInitialScrollRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const previewUrlRef = useRef<string | null>(null);
  const resolvedTitleRef = useRef<string>(conversation.title);
  const contactsLookupTriedRef = useRef<Set<string>>(new Set());

  const isGroup = isGroupChatKind(conversation.kind);
  const isHead = isHeadChatKind(conversation.kind, conversation.other_role);

  useEffect(() => {
    resolvedTitleRef.current = resolvedTitle;
  }, [resolvedTitle]);

  useEffect(() => {
    setResolvedTitle(conversation.title);
    resolvedTitleRef.current = conversation.title;
  }, [conversation.conversation_id, conversation.title]);

  const applyResolvedPeerTitle = useCallback(
    (name: string, peerId?: string, peerRole?: string, peerPhone?: string) => {
      const cleanName = name.trim();
      if (!cleanName || isGenericHeadDmTitle(cleanName)) return;
      if (resolvedTitleRef.current === cleanName) return;
      resolvedTitleRef.current = cleanName;
      setResolvedTitle(cleanName);
      if (role === 'head' && schoolId) {
        saveRememberedHeadPeer(schoolId, userId, conversation.conversation_id, {
          peerId: peerId || conversation.other_id,
          peerRole: peerRole || conversation.other_role,
          peerName: cleanName,
          peerPhone: peerPhone || conversation.other_phone,
        });
      }
      onTitleResolved?.(conversation.conversation_id, cleanName, peerRole);
    },
    [
      role,
      schoolId,
      userId,
      conversation.conversation_id,
      conversation.other_id,
      conversation.other_role,
      conversation.other_phone,
      onTitleResolved,
    ]
  );

  const matchContact = useCallback(
    (contacts: Array<{ id: string; name: string; role?: string; phone?: string; phones?: string[]; altIds?: string[] }>, peerId?: string, peerPhone?: string) => {
      const normId = String(peerId ?? '').trim().toLowerCase();
      if (normId) {
        const byId = contacts.find(
          (c) =>
            (c.id && c.id.trim().toLowerCase() === normId) ||
            Boolean(c.altIds?.some((aid) => aid.trim().toLowerCase() === normId))
        );
        if (byId) return byId;
      }
      const phoneCands = [
        peerPhone,
        isPhoneLikeLabel(resolvedTitleRef.current) ? resolvedTitleRef.current : '',
      ].filter(Boolean) as string[];
      for (const ph of phoneCands) {
        const byPh = contacts.find(
          (c) =>
            (c.phone && phonesMatch(ph, c.phone)) ||
            Boolean(c.phones?.some((cp) => phonesMatch(ph, cp)))
        );
        if (byPh) return byPh;
      }
      return null;
    },
    []
  );

  useEffect(() => {
    const hasLookupKey =
      Boolean(conversation.other_id) ||
      Boolean(conversation.other_phone) ||
      isPhoneLikeLabel(resolvedTitleRef.current);
    if (
      role !== 'head' ||
      isGroup ||
      !headAccessToken ||
      !schoolId ||
      !hasLookupKey ||
      !isGenericHeadDmTitle(resolvedTitleRef.current)
    ) {
      return;
    }
    const lookupKey = `${conversation.conversation_id}:${conversation.other_id || ''}:${conversation.other_phone || ''}:${resolvedTitleRef.current}`;
    if (contactsLookupTriedRef.current.has(lookupKey)) return;
    contactsLookupTriedRef.current.add(lookupKey);

    let cancelled = false;
    void (async () => {
      try {
        const res = await getChatContacts('head', userId, '', {
          schoolId,
          accessToken: headAccessToken,
        });
        if (cancelled || !mountedRef.current || !res.success) return;
        const hit = matchContact(res.contacts, conversation.other_id, conversation.other_phone);
        if (hit?.name && !isGenericHeadDmTitle(hit.name)) {
          applyResolvedPeerTitle(hit.name, hit.id, hit.role, hit.phone);
        }
      } catch {
        // Keep fallback title if lookup fails
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    role,
    isGroup,
    headAccessToken,
    schoolId,
    userId,
    conversation.conversation_id,
    conversation.other_id,
    conversation.other_phone,
    matchContact,
    applyResolvedPeerTitle,
  ]);

  useEffect(() => {
    previewUrlRef.current = pendingMedia?.previewUrl ?? null;
  }, [pendingMedia]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxUrl(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxUrl]);

  const clearPendingMedia = useCallback(() => {
    setPendingMedia((prev) => {
      if (prev?.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      return null;
    });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior });
    });
  }, []);

  const fetchMessages = useCallback(
    async (opts?: { initial?: boolean; manual?: boolean }) => {
      if (opts?.initial) {
        setLoading(true);
        setLoadError(null);
      } else if (opts?.manual) {
        setRefreshing(true);
        setLoadError(null);
      }

      try {
        const headAuth =
          role === 'head' && headAccessToken && schoolId
            ? { schoolId, accessToken: headAccessToken }
            : undefined;
        const res = await getChatMessages(
          role,
          userId,
          pin,
          conversation.conversation_id,
          headAuth
        );
        if (!mountedRef.current) return;

        if (res.success) {
          setMessages(res.messages);
          setLoadError(null);
          onMessagesLoaded?.(res.messages);
          if (
            role === 'head' &&
            !isGroup &&
            isGenericHeadDmTitle(resolvedTitleRef.current)
          ) {
            if (res.peerHint?.peerName && !isGenericHeadDmTitle(res.peerHint.peerName)) {
              applyResolvedPeerTitle(
                res.peerHint.peerName,
                res.peerHint.peerId,
                res.peerHint.peerRole,
                res.peerHint.peerPhone
              );
            } else {
              const incomingNonHead = res.messages.filter(
                (m) =>
                  m.is_mine === false &&
                  (!m.sender_role ||
                    (!m.sender_role.includes('head') &&
                      !m.sender_role.includes('principal') &&
                      m.sender_role !== 'self')) &&
                  (!m.sender_id || m.sender_id !== userId)
              );
              const namedMsg = incomingNonHead.find(
                (m) => m.sender_name && !isGenericHeadDmTitle(m.sender_name)
              );
              if (namedMsg) {
                applyResolvedPeerTitle(
                  namedMsg.sender_name,
                  namedMsg.sender_id,
                  namedMsg.sender_role,
                  namedMsg.sender_phone
                );
              } else if (headAuth) {
                const candidatePeerId =
                  conversation.other_id ||
                  res.peerHint?.peerId ||
                  incomingNonHead.find((m) => Boolean(m.sender_id))?.sender_id ||
                  '';
                const candidatePeerPhone =
                  conversation.other_phone ||
                  res.peerHint?.peerPhone ||
                  incomingNonHead.find(
                    (m) => Boolean(m.sender_phone) || isPhoneLikeLabel(m.sender_name)
                  )?.sender_phone ||
                  incomingNonHead.find((m) => isPhoneLikeLabel(m.sender_name))?.sender_name ||
                  '';
                const lookupKey = `${conversation.conversation_id}:${candidatePeerId}:${candidatePeerPhone}`;
                if ((candidatePeerId || candidatePeerPhone) && !contactsLookupTriedRef.current.has(lookupKey)) {
                  contactsLookupTriedRef.current.add(lookupKey);
                  void getChatContacts('head', userId, '', headAuth)
                    .then((contactsRes) => {
                      if (!mountedRef.current || !contactsRes.success) return;
                      const hit = matchContact(
                        contactsRes.contacts,
                        candidatePeerId,
                        candidatePeerPhone
                      );
                      if (hit?.name && !isGenericHeadDmTitle(hit.name)) {
                        applyResolvedPeerTitle(hit.name, hit.id, hit.role, hit.phone);
                      }
                    })
                    .catch(() => undefined);
                }
              }
            }
          }
          const lastMsg = res.messages[res.messages.length - 1];
          const signature = `${res.messages.length}:${lastMsg?.id || ''}:${lastMsg?.created_at || ''}:${lastMsg?.media_url || ''}`;
          if (!didInitialScrollRef.current) {
            didInitialScrollRef.current = true;
            lastSignatureRef.current = signature;
            scrollToBottom('auto');
          } else if (signature !== lastSignatureRef.current) {
            lastSignatureRef.current = signature;
            scrollToBottom('smooth');
          }
        } else if (opts?.initial || opts?.manual) {
          setLoadError(res.error || 'Could not load messages. Please try again.');
        }
      } catch {
        if (!mountedRef.current) return;
        if (opts?.initial || opts?.manual) {
          setLoadError('Could not load messages. Please try again.');
        }
      } finally {
        if (mountedRef.current) {
          if (opts?.initial) setLoading(false);
          if (opts?.manual) setRefreshing(false);
        }
      }
    },
    [
      role,
      userId,
      pin,
      schoolId,
      headAccessToken,
      isGroup,
      conversation.conversation_id,
      conversation.other_id,
      conversation.other_phone,
      scrollToBottom,
      onMessagesLoaded,
      matchContact,
      applyResolvedPeerTitle,
    ]
  );

  useEffect(() => {
    mountedRef.current = true;
    didInitialScrollRef.current = false;
    lastSignatureRef.current = '';
    setMessages([]);
    setFailedMediaIds({});
    setLightboxUrl(null);
    void fetchMessages({ initial: true });

    const intervalId = setInterval(() => {
      void fetchMessages();
    }, 5000);

    return () => {
      mountedRef.current = false;
      clearInterval(intervalId);
    };
  }, [fetchMessages]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so selecting the same file again after removal still fires onChange
    e.target.value = '';
    if (!file) return;

    const validation = validateChatMediaFile(file);
    if (!validation.ok) {
      setSendError(validation.error);
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setPendingMedia((prev) => {
      if (prev?.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      return {
        file,
        previewUrl,
        mediaType: validation.mediaType,
        ext: validation.ext,
        contentType: validation.contentType,
      };
    });
    setSendError(null);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = draft.trim();
    if ((!cleanText && !pendingMedia) || sending) return;

    setSending(true);
    setSendError(null);
    try {
      let mediaPayload: { media_url: string; media_type: ChatMediaType } | undefined;

      if (pendingMedia) {
        if (pendingMedia.uploaded) {
          mediaPayload = pendingMedia.uploaded;
        } else {
          setUploadStage('uploading');
          const uploadRes = await uploadChatMedia({
            role,
            userId,
            pin,
            schoolId,
            conversationId: conversation.conversation_id,
            file: pendingMedia.file,
            mediaType: pendingMedia.mediaType,
            ext: pendingMedia.ext,
            contentType: pendingMedia.contentType,
            headAccessToken,
          });
          if (!mountedRef.current) return;
          if (!uploadRes.success || !uploadRes.media_url || !uploadRes.media_type) {
            setSendError(
              uploadRes.error || 'Could not upload this file right now. Please try again.'
            );
            return;
          }
          mediaPayload = {
            media_url: uploadRes.media_url,
            media_type: uploadRes.media_type,
          };
          setPendingMedia((prev) => (prev ? { ...prev, uploaded: mediaPayload } : prev));
        }
      }

      setUploadStage('sending');
      const headAuth =
        role === 'head' && headAccessToken && schoolId
          ? { schoolId, accessToken: headAccessToken }
          : undefined;
      const res = await sendChatMessage(
        role,
        userId,
        pin,
        conversation.conversation_id,
        cleanText,
        mediaPayload,
        headAuth
      );
      if (!mountedRef.current) return;
      if (res.success) {
        setDraft('');
        clearPendingMedia();
        await fetchMessages();
        scrollToBottom('smooth');
      } else {
        setSendError(res.error || 'Could not send your message. Please try again.');
      }
    } catch {
      if (mountedRef.current) {
        setSendError('Could not send your message. Please try again.');
      }
    } finally {
      if (mountedRef.current) {
        setSending(false);
        setUploadStage('idle');
      }
    }
  };

  const isMyMessage = (msg: ChatMessageItem): boolean => {
    if (typeof msg.is_mine === 'boolean') return msg.is_mine;
    const normalizedSender = msg.sender_name.trim().toLowerCase();
    const normalizedMe = userName.trim().toLowerCase();
    if (!normalizedSender || !normalizedMe) return false;
    return normalizedSender === normalizedMe;
  };

  const markMediaFailed = (id: string) => {
    setFailedMediaIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  };

  const sendButtonLabel =
    uploadStage === 'uploading'
      ? pendingMedia?.mediaType === 'video'
        ? 'Uploading...'
        : 'Uploading...'
      : uploadStage === 'sending'
        ? 'Sending...'
        : 'Send';

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-[420px] h-full sm:h-[840px] bg-white dark:bg-[#0A0A0A] sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-4 py-3 bg-[#1D0410] dark:bg-[#111111] text-white border-b border-neutral-800/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to chats"
              className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-base font-bold leading-tight truncate">
                {resolvedTitle}
              </h2>
              {isGroup ? (
                <p className="text-[11px] text-[#C9A227] font-medium flex items-center gap-1 mt-0.5">
                  <Users className="w-3 h-3 shrink-0" />
                  <span>Group chat</span>
                </p>
              ) : isHead && role !== 'head' ? (
                <p className="text-[11px] text-[#C9A227] font-medium flex items-center gap-1 mt-0.5">
                  <Building2 className="w-3 h-3 shrink-0" />
                  <span>Principal Office</span>
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onRequestDelete && (
              <button
                type="button"
                onClick={onRequestDelete}
                aria-label="Delete chat"
                title="Delete chat"
                className="w-10 h-10 rounded-xl bg-white/10 hover:bg-rose-600/80 text-white flex items-center justify-center shrink-0 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void fetchMessages({ manual: true })}
              disabled={loading || refreshing}
              aria-label="Refresh messages"
              className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Messages List */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-white dark:bg-[#0A0A0A]">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center text-center">
              <RefreshCw className="w-6 h-6 text-[#1D0410] dark:text-white animate-spin mb-2.5" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Loading messages...
              </p>
            </div>
          ) : loadError && messages.length === 0 ? (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => void fetchMessages({ initial: true })}
                className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
              >
                Retry
              </button>
            </div>
          ) : messages.length === 0 ? (
            <div className="py-16 px-4 text-center">
              <MessageSquare className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                No messages yet. Say hello to start the conversation!
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const mine = isMyMessage(msg);
              const timeLabel = formatChatTimestamp(msg.created_at);
              const safeUrl = msg.media_url && isSafeMediaUrl(msg.media_url) ? msg.media_url : null;
              const hasRenderableMedia = Boolean(safeUrl && msg.media_type);
              const mediaFailed = Boolean(failedMediaIds[msg.id]);
              const showSenderLabel =
                !mine &&
                msg.sender_name &&
                (isGroup || isHeadChatKind('', msg.sender_role));

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                >
                  {showSenderLabel && (
                    <span className="text-[11px] font-semibold text-[#C9A227] px-1 mb-1">
                      {msg.sender_name}
                    </span>
                  )}
                  <div
                    className={`max-w-[82%] rounded-2xl shadow-sm break-words overflow-hidden ${
                      hasRenderableMedia ? 'p-1.5' : 'px-3.5 py-2.5'
                    } ${
                      mine
                        ? 'bg-[#1D0410] text-white dark:bg-white dark:text-[#0A0A0A] rounded-br-md'
                        : 'bg-neutral-100 text-[#1D0410] dark:bg-[#1A1A1A] dark:text-white border border-neutral-200 dark:border-neutral-700 rounded-bl-md'
                    }`}
                  >
                    {hasRenderableMedia && !mediaFailed && msg.media_type === 'image' && (
                      <button
                        type="button"
                        onClick={() => setLightboxUrl(safeUrl)}
                        aria-label="Open photo"
                        className="block rounded-xl overflow-hidden focus:outline-none focus:ring-2 focus:ring-[#C9A227]"
                      >
                        <img
                          src={safeUrl!}
                          alt={msg.body ? msg.body : 'Shared photo'}
                          loading="lazy"
                          onError={() => markMediaFailed(msg.id)}
                          className="w-full max-w-[260px] max-h-64 object-cover rounded-xl block"
                        />
                      </button>
                    )}

                    {hasRenderableMedia && !mediaFailed && msg.media_type === 'video' && (
                      <video
                        src={safeUrl!}
                        controls
                        playsInline
                        preload="metadata"
                        onError={() => markMediaFailed(msg.id)}
                        className="w-full max-w-[260px] max-h-64 rounded-xl bg-black block"
                      />
                    )}

                    {hasRenderableMedia && mediaFailed && (
                      <div
                        className={`px-3 py-2.5 rounded-xl text-xs flex items-center gap-2 ${
                          mine
                            ? 'bg-white/10 dark:bg-[#0A0A0A]/10'
                            : 'bg-neutral-200/70 dark:bg-[#0A0A0A]'
                        }`}
                      >
                        {msg.media_type === 'video' ? (
                          <VideoIcon className="w-4 h-4 shrink-0" />
                        ) : (
                          <ImageIcon className="w-4 h-4 shrink-0" />
                        )}
                        <span>
                          {msg.media_type === 'video'
                            ? 'Video could not be loaded.'
                            : 'Photo could not be loaded.'}
                        </span>
                      </div>
                    )}

                    {msg.body && (
                      <p
                        className={`text-sm leading-relaxed whitespace-pre-line ${
                          hasRenderableMedia ? 'px-2 pt-2 pb-1' : ''
                        }`}
                      >
                        {msg.body}
                      </p>
                    )}
                  </div>
                  {timeLabel && (
                    <span className="text-[10px] font-medium text-neutral-400 dark:text-neutral-500 px-1 mt-1">
                      {timeLabel}
                    </span>
                  )}
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSend}
          className="shrink-0 px-3 py-3 bg-white dark:bg-[#0A0A0A] border-t border-neutral-200 dark:border-neutral-800 space-y-2"
        >
          {sendError && (
            <div
              role="alert"
              className="px-3 py-2 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" />
              <span>{sendError}</span>
            </div>
          )}

          {pendingMedia && (
            <div className="p-2 rounded-2xl bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-700 flex items-center gap-2.5">
              <div className="w-14 h-14 rounded-xl overflow-hidden bg-black/10 dark:bg-black/40 shrink-0 flex items-center justify-center">
                {pendingMedia.mediaType === 'image' ? (
                  <img
                    src={pendingMedia.previewUrl}
                    alt="Selected photo preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <video
                    src={pendingMedia.previewUrl}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-cover bg-black"
                  />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-[#1D0410] dark:text-white truncate">
                  {pendingMedia.file.name ||
                    (pendingMedia.mediaType === 'video' ? 'Video' : 'Photo')}
                </p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 flex items-center gap-1 mt-0.5">
                  {pendingMedia.mediaType === 'video' ? (
                    <VideoIcon className="w-3 h-3 shrink-0" />
                  ) : (
                    <ImageIcon className="w-3 h-3 shrink-0" />
                  )}
                  <span>
                    {pendingMedia.mediaType === 'video' ? 'Video' : 'Photo'} ·{' '}
                    {formatMediaSize(pendingMedia.file.size)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                disabled={sending}
                onClick={() => {
                  clearPendingMedia();
                  setSendError(null);
                }}
                aria-label="Remove attachment"
                className="w-9 h-9 rounded-full bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 flex items-center justify-center shrink-0 disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {sending && uploadStage === 'uploading' && pendingMedia && (
            <p className="text-[11px] font-medium text-[#C9A227] px-1">
              Uploading {pendingMedia.mediaType === 'video' ? 'video' : 'photo'}...
            </p>
          )}

          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={CHAT_MEDIA_ACCEPT}
              onChange={handleFileChange}
              aria-label="Attach photo or video"
              className="hidden"
            />
            <button
              type="button"
              disabled={sending}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach photo or video"
              title="Attach photo or video"
              className="min-w-[44px] min-h-[44px] h-11 w-11 rounded-2xl bg-neutral-100 hover:bg-neutral-200 dark:bg-[#1A1A1A] dark:hover:bg-[#262626] text-[#1D0410] dark:text-white border border-neutral-200 dark:border-neutral-700 flex items-center justify-center shrink-0 transition-colors disabled:opacity-40"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (sendError) setSendError(null);
              }}
              placeholder={pendingMedia ? 'Add a caption (optional)...' : 'Type a message...'}
              aria-label="Message"
              className="flex-1 min-h-[44px] h-11 px-4 rounded-2xl bg-neutral-100 dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-200 dark:border-neutral-700 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white"
            />
            <button
              type="submit"
              disabled={(!draft.trim() && !pendingMedia) || sending}
              aria-label="Send message"
              className="min-w-[44px] min-h-[44px] h-11 px-4 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-[0.98] disabled:opacity-40 shrink-0"
            >
              {sending ? (
                <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />
              ) : (
                <Send className="w-4 h-4 shrink-0" />
              )}
              <span>{sendButtonLabel}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Full-size Image Lightbox */}
      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Photo preview"
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-[80] bg-black/90 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="Close photo preview"
            className="absolute top-4 right-4 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Full size photo"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[90vh] object-contain rounded-xl shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
