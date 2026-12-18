import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  MessageCircle,
  RefreshCw,
  Send,
  Wifi,
} from 'lucide-react';
import {
  ApiError,
  authApi,
  chatApi,
  getAccessToken,
  getChatWebSocketUrl,
  refreshAccessToken,
} from '../api/client';
import { BookCover } from '../components/BookCover';
import { UserAvatar } from '../components/UserAvatar';
import { useAuth } from '../context/AuthContext';
import { formatBookPrice } from '../dealTypes';
import type { ChatConversation, ChatMessage, ChatWsEvent, PublicUserProfile } from '../types';

interface ChatPageProps {
  initialConversationId: string | null;
  onSelectConversation: (conversationId: string | null) => void;
  onUnreadChanged: (count: number) => void;
  onGoToCatalog: () => void;
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  return sameDay
    ? date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
}

function sumUnread(items: ChatConversation[]): number {
  return items.reduce((acc, item) => acc + item.unread_count, 0);
}

function sortConversations(items: ChatConversation[]): ChatConversation[] {
  return [...items].sort(
    (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
  );
}

export function ChatPage({
  initialConversationId,
  onSelectConversation,
  onUnreadChanged,
  onGoToCatalog,
}: ChatPageProps) {
  const { user } = useAuth();
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialConversationId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [mobileShowThread, setMobileShowThread] = useState(Boolean(initialConversationId));
  const [profiles, setProfiles] = useState<Record<string, PublicUserProfile>>({});
  const fetchedProfileIdsRef = useRef<Set<string>>(new Set());

  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const onUnreadChangedRef = useRef(onUnreadChanged);
  onUnreadChangedRef.current = onUnreadChanged;

  useEffect(() => {
    if (initialConversationId) {
      setSelectedId(initialConversationId);
      setMobileShowThread(true);
    }
  }, [initialConversationId]);

  const activeConversation = useMemo(
    () => conversations.find((item) => item.id === selectedId) ?? null,
    [conversations, selectedId]
  );

  useEffect(() => {
    if (!user) return;
    const missingIds = Array.from(
      new Set(
        conversations
          .map((conv) => (conv.buyer_id === user.id ? conv.seller_id : conv.buyer_id))
          .filter((id) => Boolean(id) && !fetchedProfileIdsRef.current.has(id))
      )
    );
    if (missingIds.length === 0) return;
    missingIds.forEach((id) => fetchedProfileIdsRef.current.add(id));

    let active = true;
    void authApi
      .getPublicProfilesBatch(missingIds)
      .then((list) => {
        if (!active || list.length === 0) return;
        setProfiles((prev) => {
          const next = { ...prev };
          for (const profile of list) {
            next[profile.id] = profile;
          }
          return next;
        });
      })
      .catch(() => {
        missingIds.forEach((id) => fetchedProfileIdsRef.current.delete(id));
      });
    return () => {
      active = false;
    };
  }, [conversations, user]);

  const loadConversations = useCallback(async (silent = false) => {
    if (!silent) setLoadingList(true);
    try {
      const list = sortConversations(await chatApi.listConversations());
      setConversations(list);
      onUnreadChangedRef.current(sumUnread(list));
      setSelectedId((prev) => {
        if (prev && list.some((item) => item.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (failure) {
      if (!silent) {
        setError(failure instanceof ApiError ? failure.message : 'Не удалось загрузить диалоги');
      }
    } finally {
      if (!silent) setLoadingList(false);
    }
  }, []);

  const markConversationAsRead = useCallback(async (conversationId: string) => {
    try {
      const res = await chatApi.markRead(conversationId);
      if (res.updated > 0) {
        setConversations((prev) => {
          const next = prev.map((conv) =>
            conv.id === conversationId ? { ...conv, unread_count: 0 } : conv
          );
          onUnreadChangedRef.current(sumUnread(next));
          return next;
        });
      } else {
        setConversations((prev) => {
          const target = prev.find((c) => c.id === conversationId);
          if (!target || target.unread_count === 0) return prev;
          const next = prev.map((conv) =>
            conv.id === conversationId ? { ...conv, unread_count: 0 } : conv
          );
          onUnreadChangedRef.current(sumUnread(next));
          return next;
        });
      }
    } catch {
      // Не блокируем интерфейс, если отметка прочтения не удалась
    }
  }, []);

  const loadMessages = useCallback(
    async (conversationId: string, silent = false) => {
      if (!silent) setLoadingMessages(true);
      try {
        const list = await chatApi.listMessages(conversationId);
        if (selectedIdRef.current !== conversationId) return;
        setMessages(list);
        void markConversationAsRead(conversationId);
      } catch (failure) {
        if (!silent) {
          setError(
            failure instanceof ApiError ? failure.message : 'Не удалось загрузить сообщения'
          );
        }
      } finally {
        if (!silent) setLoadingMessages(false);
      }
    },
    [markConversationAsRead]
  );

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      return;
    }
    onSelectConversation(selectedId);
    void loadMessages(selectedId);
  }, [selectedId, loadMessages, onSelectConversation]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedId]);

  const applyIncomingMessage = useCallback(
    (incoming: ChatMessage, currentUserId: string) => {
      const isCurrentThread = selectedIdRef.current === incoming.conversation_id;

      if (isCurrentThread) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev;
          return [...prev, incoming];
        });
        if (incoming.sender_id !== currentUserId) {
          void markConversationAsRead(incoming.conversation_id);
        }
      }

      setConversations((prev) => {
        const exists = prev.some((c) => c.id === incoming.conversation_id);
        if (!exists) {
          void loadConversations(true);
          return prev;
        }
        const next = sortConversations(
          prev.map((conv) => {
            if (conv.id !== incoming.conversation_id) return conv;
            const shouldIncrement =
              !isCurrentThread && incoming.sender_id !== currentUserId;
            return {
              ...conv,
              last_message: incoming,
              updated_at: incoming.created_at,
              unread_count: shouldIncrement ? conv.unread_count + 1 : isCurrentThread ? 0 : conv.unread_count,
            };
          })
        );
        onUnreadChangedRef.current(sumUnread(next));
        return next;
      });
    },
    [loadConversations, markConversationAsRead]
  );

  useEffect(() => {
    if (!user) return;

    let cancelled = false;
    let socket: WebSocket | null = null;
    let heartbeatTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const cleanupTimers = () => {
      if (heartbeatTimer !== null) {
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = async () => {
      if (cancelled) return;
      let token = getAccessToken();
      if (!token) {
        token = await refreshAccessToken();
      }
      if (cancelled || !token) {
        setWsConnected(false);
        return;
      }

      const ws = new WebSocket(getChatWebSocketUrl(token));
      socket = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        attempt = 0;
        setWsConnected(true);
        heartbeatTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        try {
          const payload = JSON.parse(String(event.data)) as ChatWsEvent;
          if (payload.type === 'message.new') {
            applyIncomingMessage(payload.message, user.id);
          } else if (payload.type === 'messages.read') {
            if (selectedIdRef.current === payload.conversation_id) {
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.sender_id === user.id && !msg.is_read
                    ? { ...msg, is_read: true, read_at: payload.read_at }
                    : msg
                )
              );
            }
          }
        } catch {
          // Игнорируем некорректное WS-сообщение
        }
      };

      ws.onclose = () => {
        cleanupTimers();
        setWsConnected(false);
        if (!cancelled) {
          const delay = Math.min(15000, 1500 * 2 ** attempt);
          attempt += 1;
          reconnectTimer = window.setTimeout(() => {
            void connect();
          }, delay);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    void connect();

    return () => {
      cancelled = true;
      cleanupTimers();
      setWsConnected(false);
      socket?.close();
    };
  }, [user, applyIncomingMessage]);

  useEffect(() => {
    if (wsConnected) return;
    const interval = window.setInterval(() => {
      void loadConversations(true);
      if (selectedIdRef.current) {
        void loadMessages(selectedIdRef.current, true);
      }
    }, 5000);
    return () => window.clearInterval(interval);
  }, [wsConnected, loadConversations, loadMessages]);

  const handleSelectConversation = (conversationId: string) => {
    setError('');
    setSelectedId(conversationId);
    setMobileShowThread(true);
  };

  const submitMessage = async () => {
    if (!selectedId || !user) return;
    const trimmed = draft.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setError('');
    try {
      const created = await chatApi.sendMessage(selectedId, trimmed);
      setDraft('');
      applyIncomingMessage(created, user.id);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Не удалось отправить сообщение');
    } finally {
      setSending(false);
    }
  };

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitMessage();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitMessage();
    }
  };

  if (loadingList) {
    return (
      <section className="stack">
        <div className="page-header">
          <h1>Сообщения</h1>
        </div>
        <p role="status" className="muted">
          Загрузка диалогов…
        </p>
      </section>
    );
  }

  if (conversations.length === 0) {
    return (
      <section className="stack">
        <div className="page-header">
          <h1>Сообщения</h1>
        </div>
        <div className="card flex flex-col items-center gap-3 py-12 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
            <MessageCircle className="h-6 w-6" />
          </span>
          <h2 className="m-0 text-lg font-bold">Пока нет диалогов</h2>
          <p className="muted m-0 max-w-md">
            Откройте понравившуюся книгу в каталоге и нажмите «Написать продавцу», чтобы обсудить
            состояние, встречу или обмен.
          </p>
          <button type="button" className="btn btn-primary mt-2" onClick={onGoToCatalog}>
            Перейти в каталог
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="stack">
      <div className="page-header">
        <div>
          <h1>Сообщения</h1>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
            wsConnected
              ? 'bg-brand-soft text-brand'
              : 'bg-field text-muted'
          }`}
        >
          {wsConnected ? (
            <>
              <Wifi className="h-3.5 w-3.5" />В сети
            </>
          ) : (
            <>
              <RefreshCw className="h-3.5 w-3.5" />
              Автообновление
            </>
          )}
        </span>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 overflow-hidden rounded-2xl border border-line bg-surface shadow-xs lg:grid-cols-[340px_1fr] lg:h-[640px]">
        <aside
          aria-label="Список диалогов"
          className={`flex flex-col border-b border-line bg-surface lg:border-b-0 lg:border-r lg:overflow-y-auto ${
            mobileShowThread ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="border-b border-line px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted">
            Диалоги ({conversations.length})
          </div>
          <div className="divide-y divide-line">
            {conversations.map((conv) => {
              const active = conv.id === selectedId;
              const isBuyer = user?.id === conv.buyer_id;
              const peerId = isBuyer ? conv.seller_id : conv.buyer_id;
              const peerProfile = profiles[peerId];
              const peerName = peerProfile?.displayName ?? (isBuyer ? 'Продавец' : 'Покупатель');
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => handleSelectConversation(conv.id)}
                  className={`flex w-full items-start gap-3 border-0 px-4 py-3 text-left transition-colors cursor-pointer ${
                    active ? 'bg-brand-soft/70' : 'bg-surface hover:bg-field'
                  }`}
                >
                  <div className="h-14 w-11 shrink-0 overflow-hidden rounded-lg border border-line bg-field">
                    <BookCover src={conv.item_image_url} lazy />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-bold text-ink">
                        {conv.item_title}
                      </span>
                      {conv.last_message && (
                        <span className="shrink-0 text-[11px] text-muted">
                          {formatMessageTime(conv.last_message.created_at)}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                      <UserAvatar
                        name={peerName}
                        avatarUrl={peerProfile?.avatarUrl}
                        size="sm"
                      />
                      <span className="truncate font-medium text-ink">{peerName}</span>
                      {peerProfile?.publicId && (
                        <span className="shrink-0 font-mono text-[11px] text-muted">
                          ({peerProfile.publicId})
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                      <span className="font-medium text-brand">
                        {formatBookPrice(conv.item_price ?? 0, conv.item_deal_type ?? undefined)}
                      </span>
                      <span>·</span>
                      <span>{isBuyer ? 'Покупка' : 'Ваш товар'}</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p className="m-0 truncate text-xs text-muted">
                        {conv.last_message
                          ? `${conv.last_message.sender_id === user?.id ? 'Вы: ' : ''}${conv.last_message.body}`
                          : 'Сообщений пока нет'}
                      </p>
                      {conv.unread_count > 0 && (
                        <span className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-brand px-1.5 py-0.5 text-[11px] font-bold text-white">
                          {conv.unread_count}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        <div
          className={`flex min-h-[480px] flex-col bg-canvas/40 lg:min-h-0 ${
            mobileShowThread ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {activeConversation ? (
            (() => {
              const activeIsBuyer = user?.id === activeConversation.buyer_id;
              const activePeerId = activeIsBuyer
                ? activeConversation.seller_id
                : activeConversation.buyer_id;
              const activePeer = profiles[activePeerId];
              const activePeerName =
                activePeer?.displayName ?? (activeIsBuyer ? 'Продавец' : 'Покупатель');
              return (
                <>
                  <div className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm lg:hidden"
                        onClick={() => setMobileShowThread(false)}
                        aria-label="Назад к списку диалогов"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <div className="h-11 w-9 shrink-0 overflow-hidden rounded-lg border border-line bg-field">
                        <BookCover src={activeConversation.item_image_url} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h2 className="m-0 truncate text-base font-bold text-ink">
                          {activeConversation.item_title}
                        </h2>
                        <p className="m-0 text-xs text-muted">
                          {formatBookPrice(
                            activeConversation.item_price ?? 0,
                            activeConversation.item_deal_type ?? undefined
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 rounded-xl bg-field px-2.5 py-1.5">
                      <UserAvatar
                        name={activePeerName}
                        avatarUrl={activePeer?.avatarUrl}
                        size="sm"
                      />
                      <div className="hidden sm:block text-right leading-tight">
                        <div className="text-xs font-semibold text-ink">{activePeerName}</div>
                        <div className="font-mono text-[11px] text-muted">
                          {activePeer?.publicId ?? (activeIsBuyer ? 'Продавец' : 'Покупатель')}
                        </div>
                      </div>
                    </div>
                  </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
                {loadingMessages ? (
                  <p role="status" className="muted text-center">
                    Загрузка сообщений…
                  </p>
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center text-sm text-muted">
                    Напишите первое сообщение, чтобы начать обсуждение книги.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMine = msg.sender_id === user?.id;
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm shadow-2xs ${
                            isMine
                              ? 'rounded-br-sm bg-brand text-white'
                              : 'rounded-bl-sm border border-line bg-surface text-ink'
                          }`}
                        >
                          <p className="m-0 whitespace-pre-wrap break-words leading-relaxed">
                            {msg.body}
                          </p>
                          <div
                            className={`mt-1 flex items-center justify-end gap-1 text-[11px] ${
                              isMine ? 'text-white/75' : 'text-muted'
                            }`}
                          >
                            <span>{formatMessageTime(msg.created_at)}</span>
                            {isMine &&
                              (msg.is_read ? (
                                <CheckCheck className="h-3.5 w-3.5" aria-label="Прочитано" />
                              ) : (
                                <Check className="h-3.5 w-3.5" aria-label="Отправлено" />
                              ))}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <form
                onSubmit={handleFormSubmit}
                className="flex items-end gap-2 border-t border-line bg-surface p-3"
              >
                <textarea
                  rows={2}
                  value={draft}
                  maxLength={2000}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Напишите сообщение… (Enter — отправить)"
                  className="min-h-11 max-h-32 flex-1 resize-none rounded-xl border border-line bg-field px-3.5 py-2 text-sm text-ink outline-none focus:border-brand focus:bg-surface"
                />
                <button
                  type="submit"
                  className="btn btn-primary shrink-0"
                  disabled={sending || !draft.trim()}
                >
                  <Send className="h-4 w-4" />
                  {sending ? 'Отправка…' : 'Отправить'}
                </button>
              </form>
                </>
              );
            })()
          ) : (
            <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted">
              Выберите диалог слева
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
