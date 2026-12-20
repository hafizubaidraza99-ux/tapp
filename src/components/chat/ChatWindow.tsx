import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  RefreshCw,
  Send,
  AlertCircle,
  MessageSquare,
  Users,
} from 'lucide-react';
import { ChatConversationItem, ChatMessageItem, UserRole } from '../../types';
import { getChatMessages, sendChatMessage } from '../../services/chatService';
import { formatChatTimestamp } from '../../utils/dateUtils';

interface ChatWindowProps {
  role: UserRole;
  userId: string;
  pin: string;
  userName: string;
  conversation: ChatConversationItem;
  onBack: () => void;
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
  conversation,
  onBack,
}) => {
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [draft, setDraft] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastSignatureRef = useRef<string>('');
  const didInitialScrollRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);

  const isGroup = isGroupChatKind(conversation.kind);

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
        const res = await getChatMessages(role, userId, pin, conversation.conversation_id);
        if (!mountedRef.current) return;

        if (res.success) {
          setMessages(res.messages);
          setLoadError(null);
          const lastMsg = res.messages[res.messages.length - 1];
          const signature = `${res.messages.length}:${lastMsg?.id || ''}:${lastMsg?.created_at || ''}`;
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
    [role, userId, pin, conversation.conversation_id, scrollToBottom]
  );

  useEffect(() => {
    mountedRef.current = true;
    didInitialScrollRef.current = false;
    lastSignatureRef.current = '';
    setMessages([]);
    void fetchMessages({ initial: true });

    const intervalId = setInterval(() => {
      void fetchMessages();
    }, 5000);

    return () => {
      mountedRef.current = false;
      clearInterval(intervalId);
    };
  }, [fetchMessages]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = draft.trim();
    if (!cleanText || sending) return;

    setSending(true);
    setSendError(null);
    try {
      const res = await sendChatMessage(
        role,
        userId,
        pin,
        conversation.conversation_id,
        cleanText
      );
      if (!mountedRef.current) return;
      if (res.success) {
        setDraft('');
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

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-[420px] h-full sm:h-[840px] bg-white dark:bg-[#1D0410] sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-4 py-3 bg-[#1D0410] text-white border-b border-neutral-800/60 flex items-center justify-between gap-3">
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
                {conversation.title}
              </h2>
              {isGroup && (
                <p className="text-[11px] text-[#C9A227] font-medium flex items-center gap-1 mt-0.5">
                  <Users className="w-3 h-3 shrink-0" />
                  <span>Group chat</span>
                </p>
              )}
            </div>
          </div>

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

        {/* Messages List */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-white dark:bg-[#1D0410]">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center text-center">
              <RefreshCw className="w-6 h-6 text-[#1D0410] dark:text-white animate-spin mb-2.5" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Loading messages...
              </p>
            </div>
          ) : loadError && messages.length === 0 ? (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#2A0719] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => void fetchMessages({ initial: true })}
                className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#1D0410] text-xs font-semibold shrink-0"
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
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                >
                  {isGroup && !mine && msg.sender_name && (
                    <span className="text-[11px] font-semibold text-[#C9A227] px-1 mb-1">
                      {msg.sender_name}
                    </span>
                  )}
                  <div
                    className={`max-w-[82%] px-3.5 py-2.5 rounded-2xl shadow-sm break-words ${
                      mine
                        ? 'bg-[#1D0410] text-white dark:bg-white dark:text-[#1D0410] rounded-br-md'
                        : 'bg-neutral-100 text-[#1D0410] dark:bg-[#2A0719] dark:text-white border border-neutral-200 dark:border-neutral-700 rounded-bl-md'
                    }`}
                  >
                    <p className="text-sm leading-relaxed whitespace-pre-line">
                      {msg.body}
                    </p>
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
          className="shrink-0 px-3 py-3 bg-white dark:bg-[#1D0410] border-t border-neutral-200 dark:border-neutral-800 space-y-2"
        >
          {sendError && (
            <div className="px-3 py-2 rounded-xl bg-white dark:bg-[#2A0719] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
              <span>{sendError}</span>
            </div>
          )}

          <div className="flex items-end gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (sendError) setSendError(null);
              }}
              placeholder="Type a message..."
              aria-label="Message"
              className="flex-1 min-h-[44px] h-11 px-4 rounded-2xl bg-neutral-100 dark:bg-[#2A0719] text-[#1D0410] dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-200 dark:border-neutral-700 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white"
            />
            <button
              type="submit"
              disabled={!draft.trim() || sending}
              aria-label="Send message"
              className="min-w-[44px] min-h-[44px] h-11 px-4 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#1D0410] border border-[#FFFFFF] font-semibold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-[0.98] disabled:opacity-40 shrink-0"
            >
              <Send className="w-4 h-4 shrink-0" />
              <span>Send</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
