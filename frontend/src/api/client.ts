import type {
  AuthUser,
  BookCreatePayload,
  BookDetail,
  BookUpdatePayload,
  CartItemQuantityResponse,
  CartResponse,
  Category,
  ChatConversation,
  ChatMessage,
  DealType,
  LoginResponse,
  ModerationTargetStatus,
  OrderResponse,
  PaginatedBooks,
  PublicUserProfile,
  RegisterResponse,
  RecommendationsResponse,
  RegisterRole,
  Role,
  ScanAccessStatus,
  ScanPlanCode,
  UpdateProfilePayload,
  UserProfile,
} from '../types';

export class ApiError extends Error {
  status: number;
  errorCode?: string;
  availableStock?: number;

  constructor(message: string, status: number, errorCode?: string, availableStock?: number) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
    this.availableStock = availableStock;
  }
}

let currentAccessToken: string | null = null;
let refreshFlight: { session: AbortController; promise: Promise<string | null> } | null = null;
let tokenListener: ((token: string | null) => void) | null = null;

let session = new AbortController();

export function getRecommendationSession() {
  return currentAccessToken ? session.signal : null;
}

export function setAccessToken(token: string | null): void {
  session.abort();
  session = new AbortController();
  publishAccessToken(token);
}

function publishAccessToken(token: string | null): void {
  currentAccessToken = token;
  tokenListener?.(token);
}

export function getAccessToken(): string | null {
  return currentAccessToken;
}

export function subscribeTokenChanges(listener: (token: string | null) => void): () => void {
  tokenListener = listener;
  return () => {
    tokenListener = null;
  };
}

export function decodeUserFromJwt(token: string, email?: string): AuthUser | null {
  try {
    const [, payloadPart] = token.split('.');
    if (!payloadPart) return null;
    const base64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json = decodeURIComponent(
      atob(padded)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    const claims = JSON.parse(json) as { sub?: string; role?: string | string[] };
    if (!claims.sub) return null;
    const rawRole = Array.isArray(claims.role) ? claims.role[0] : claims.role;
    const role = (rawRole || 'CLIENT') as Role;
    return { id: String(claims.sub), role, email };
  } catch {
    return null;
  }
}

async function parseErrorMessage(
  response: Response
): Promise<{ message: string; code?: string; availableStock?: number }> {
  try {
    const data = await response.json();
    const availableStock =
      typeof data?.available_stock === 'number' ? data.available_stock : undefined;
    if (typeof data?.detail === 'string') {
      return { message: data.detail, code: data.error_code, availableStock };
    }
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      const first = data.detail[0];
      const field = Array.isArray(first?.loc) ? first.loc.join('.') : '';
      return { message: field ? `${field}: ${first.msg}` : String(first.msg), availableStock };
    }
    if (typeof data?.message === 'string') {
      return { message: data.message, code: data.code || data.error_code, availableStock };
    }
  } catch {
    // Тело ответа не является JSON
  }
  return { message: `Ошибка сервера (HTTP ${response.status})` };
}

export async function refreshAccessToken(): Promise<string | null> {
  if (refreshFlight?.session === session) return refreshFlight.promise;

  const previousSession = session;
  const previousToken = currentAccessToken;
  const promise = (async () => {
    try {
      const response = await fetch('/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        signal: previousSession.signal,
      });
      if (session !== previousSession) return null;
      if (!response.ok) {
        setAccessToken(null);
        return null;
      }
      const data = (await response.json()) as LoginResponse;
      if (session !== previousSession) return null;
      if (data.accessToken) {
        const previousUser = previousToken && decodeUserFromJwt(previousToken);
        const refreshedUser = decodeUserFromJwt(data.accessToken);
        if (previousUser && previousUser.id !== refreshedUser?.id) {
          setAccessToken(null);
          return null;
        }
        if (previousUser) publishAccessToken(data.accessToken);
        else setAccessToken(data.accessToken);
        return data.accessToken;
      }
      setAccessToken(null);
      return null;
    } catch {
      return null;
    } finally {
      if (refreshFlight?.session === previousSession) refreshFlight = null;
    }
  })();

  refreshFlight = { session: previousSession, promise };
  return promise;
}

interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
  skipRefresh?: boolean;
  recommendationSession?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { skipAuth = false, skipRefresh = false, recommendationSession, headers: rawHeaders, ...rest } = options;

  const buildHeaders = (token: string | null): Headers => {
    const headers = new Headers(rawHeaders);
    if (rest.body && !(rest.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (!skipAuth && token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return headers;
  };

  const checkSession = () => {
    rest.signal?.throwIfAborted();
    if (recommendationSession && recommendationSession !== getRecommendationSession()) {
      throw new DOMException('Session changed', 'AbortError');
    }
  };
  checkSession();
  let response = await fetch(path, {
    ...rest,
    headers: buildHeaders(currentAccessToken),
    credentials: 'include',
  });

  checkSession();
  if (response.status === 401 && !skipAuth && !skipRefresh && !path.startsWith('/auth/')) {
    const newToken = await refreshAccessToken();
    checkSession();
    if (newToken) {
      response = await fetch(path, {
        ...rest,
        headers: buildHeaders(newToken),
        credentials: 'include',
      });
    }
  }

  checkSession();
  if (!response.ok) {
    const { message, code, availableStock } = await parseErrorMessage(response);
    throw new ApiError(message, response.status, code, availableStock);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export const authApi = {
  register(
    email: string,
    password: string,
    role: RegisterRole,
    displayName?: string
  ): Promise<RegisterResponse> {
    const trimmedName = displayName?.trim();
    return request<RegisterResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        role,
        ...(trimmedName ? { displayName: trimmedName } : {}),
      }),
      skipAuth: true,
      skipRefresh: true,
    });
  },

  login(email: string, password: string): Promise<LoginResponse> {
    return request<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      skipAuth: true,
      skipRefresh: true,
    });
  },

  logout(): Promise<void> {
    return request<void>('/auth/logout', {
      method: 'POST',
      skipRefresh: true,
    });
  },

  becomeSeller(): Promise<LoginResponse> {
    return request<LoginResponse>('/auth/become-seller', {
      method: 'POST',
    });
  },

  getProfile(): Promise<UserProfile> {
    return request<UserProfile>('/auth/profile');
  },

  updateProfile(payload: UpdateProfilePayload): Promise<UserProfile> {
    return request<UserProfile>('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getPublicProfile(userId: string): Promise<PublicUserProfile> {
    return request<PublicUserProfile>(`/auth/users/${encodeURIComponent(userId)}`, {
      skipAuth: true,
    });
  },

  getPublicProfilesBatch(userIds: string[]): Promise<PublicUserProfile[]> {
    if (userIds.length === 0) return Promise.resolve([]);
    return request<PublicUserProfile[]>('/auth/users/batch', {
      method: 'POST',
      body: JSON.stringify({ userIds }),
      skipAuth: true,
    });
  },
};

export interface CatalogQuery {
  page?: number;
  size?: number;
  category_id?: number;
  min_price?: number;
  max_price?: number;
  search?: string;
  condition?: string;
  publisher?: string;
  year_from?: number;
  year_to?: number;
  sort?: string;
  region?: string;
  deal_type?: DealType[];
  genre?: string;
}

export const catalogApi = {
  listItems(query: CatalogQuery = {}): Promise<PaginatedBooks> {
    const params = new URLSearchParams();
    if (query.page) params.set('page', String(query.page));
    if (query.size) params.set('size', String(query.size));
    if (query.category_id) params.set('category_id', String(query.category_id));
    if (query.min_price !== undefined) params.set('min_price', String(query.min_price));
    if (query.max_price !== undefined) params.set('max_price', String(query.max_price));
    if (query.search?.trim()) params.set('search', query.search.trim());
    if (query.condition) params.set('condition', query.condition);
    if (query.publisher) params.set('publisher', query.publisher);
    if (query.year_from !== undefined) params.set('year_from', String(query.year_from));
    if (query.year_to !== undefined) params.set('year_to', String(query.year_to));
    if (query.sort) params.set('sort', query.sort);
    if (query.region?.trim()) params.set('region', query.region.trim());
    if (query.genre?.trim()) params.set('genre', query.genre.trim());
    query.deal_type?.forEach((dt) => params.append('deal_type', dt));
    const qs = params.toString();
    return request<PaginatedBooks>(`/catalog/items${qs ? `?${qs}` : ''}`, { skipAuth: true });
  },

  listRegions(): Promise<string[]> {
    return request<string[]>('/catalog/regions', { skipAuth: true });
  },

  getItem(itemId: number): Promise<BookDetail> {
    return request<BookDetail>(`/catalog/items/${itemId}`, { skipAuth: true });
  },

  suggestFromPhotos(photos: File[], key: string, signal: AbortSignal) {
    const body = new FormData();
    photos.forEach((photo) => body.append('photos', photo));
    return request<{
      status: 'library' | 'generated' | 'needs_more_info' | 'unsupported_content';
      hint?: string | null;
      result?: {
        book: {
          title?: string | null;
          author?: string | null;
          isbn?: string | null;
          publisher?: string | null;
          year?: number | null;
          pages?: number | null;
          binding?: string | null;
          genres?: string[];
        };
        description?: string | null;
        description_id?: number | null;
        cover_image_url?: string | null;
      } | null;
    }>('/catalog/book-descriptions/suggest', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body,
      signal,
    });
  },

  getBookAuthors(query?: string) {
    const suffix = query?.trim() ? `?query=${encodeURIComponent(query.trim())}` : '';
    return request<string[]>(`/catalog/book-descriptions/authors${suffix}`);
  },

  getBookTitles(query: string) {
    return request<string[]>(`/catalog/book-descriptions/titles?query=${encodeURIComponent(query)}`);
  },


  getBookGenres() {
    return request<string[]>('/catalog/book-descriptions/genres');
  },

  createItem(payload: BookCreatePayload): Promise<BookDetail> {
    return request<BookDetail>('/catalog/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateItem(itemId: number, payload: BookUpdatePayload): Promise<BookDetail> {
    return request<BookDetail>(`/catalog/items/${itemId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteItem(itemId: number): Promise<void> {
    return request<void>(`/catalog/items/${itemId}`, { method: 'DELETE' });
  },

  listCategories(): Promise<Category[]> {
    return request<Category[]>('/catalog/categories', { skipAuth: true });
  },

  createCategory(payload: { name: string; slug: string; description?: string | null }): Promise<Category> {
    return request<Category>('/catalog/categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listModerationItems(page = 1, size = 20): Promise<PaginatedBooks> {
    return request<PaginatedBooks>(`/catalog/moderation/items?page=${page}&size=${size}`);
  },

  updateItemStatus(itemId: number, status: ModerationTargetStatus): Promise<BookDetail> {
    return request<BookDetail>(`/catalog/items/${itemId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },
};

export const cartApi = {
  getCart(): Promise<CartResponse> {
    return request<CartResponse>('/cart');
  },

  addItem(item_id: number, quantity = 1): Promise<CartItemQuantityResponse> {
    return request<CartItemQuantityResponse>('/cart/items', {
      method: 'POST',
      body: JSON.stringify({ item_id, quantity }),
    });
  },

  removeItem(itemId: number, quantity?: number): Promise<CartItemQuantityResponse> {
    const qs = quantity ? `?quantity=${quantity}` : '';
    return request<CartItemQuantityResponse>(`/cart/items/${itemId}${qs}`, {
      method: 'DELETE',
    });
  },

  clearCart(): Promise<void> {
    return request<void>('/cart', { method: 'DELETE' });
  },
};
export const recommendationsApi = {
  list(recommendationSession: AbortSignal, signal: AbortSignal) {
    return request<RecommendationsResponse>('/catalog/recommendations', { recommendationSession, signal });
  },

  recordView(itemId: number, recommendationSession: AbortSignal) {
    return request<void>('/catalog/recommendations/views', {
      method: 'POST',
      body: JSON.stringify({ item_id: itemId }),
      recommendationSession,
      signal: recommendationSession,
    });
  },
};

export function getChatWebSocketUrl(token: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/chat/ws?access_token=${encodeURIComponent(token)}`;
}

export const chatApi = {
  listConversations(): Promise<ChatConversation[]> {
    return request<ChatConversation[]>('/chat/conversations');
  },

  createConversation(itemId: number, initialMessage?: string): Promise<ChatConversation> {
    return request<ChatConversation>('/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({
        item_id: itemId,
        ...(initialMessage?.trim() ? { initial_message: initialMessage.trim() } : {}),
      }),
    });
  },

  listMessages(conversationId: string, limit = 50, before?: string): Promise<ChatMessage[]> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set('before', before);
    return request<ChatMessage[]>(`/chat/conversations/${conversationId}/messages?${params.toString()}`);
  },

  sendMessage(conversationId: string, body: string): Promise<ChatMessage> {
    return request<ChatMessage>(`/chat/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
  },

  markRead(conversationId: string): Promise<{ updated: number }> {
    return request<{ updated: number }>(`/chat/conversations/${conversationId}/read`, {
      method: 'POST',
    });
  },

  getUnreadCount(): Promise<{ unread_count: number }> {
    return request<{ unread_count: number }>('/chat/unread-count');
  },
};

export const paymentApi = {
  checkout(returnUrlBase?: string): Promise<OrderResponse> {
    return request<OrderResponse>('/payments/checkout', {
      method: 'POST',
      body: JSON.stringify(returnUrlBase ? { return_url_base: returnUrlBase } : {}),
    });
  },

  getScanAccess(): Promise<ScanAccessStatus> {
    return request<ScanAccessStatus>('/payments/scan-access');
  },

  checkoutScanPlan(planCode: ScanPlanCode, returnUrlBase?: string): Promise<OrderResponse> {
    return request<OrderResponse>('/payments/scan-checkout', {
      method: 'POST',
      body: JSON.stringify({
        plan_code: planCode,
        ...(returnUrlBase ? { return_url_base: returnUrlBase } : {}),
      }),
    });
  },

  listOrders(): Promise<OrderResponse[]> {
    return request<OrderResponse[]>('/payments/orders');
  },

  getOrder(orderId: string): Promise<OrderResponse> {
    return request<OrderResponse>(`/payments/orders/${orderId}`);
  },

  syncOrder(orderId: string): Promise<OrderResponse> {
    return request<OrderResponse>(`/payments/orders/${orderId}/sync`, {
      method: 'POST',
    });
  },
};
