export type Role = 'CLIENT' | 'SELLER' | 'MODERATOR' | 'COURIER' | 'ADMIN';
export type RegisterRole = 'CLIENT' | 'SELLER';
export type BookStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'BLOCKED';
export type DealType =
  | 'GIVEAWAY'
  | 'EXCHANGE_PERMANENT'
  | 'EXCHANGE_TEMPORARY'
  | 'EXCHANGE_OR_SELL'
  | 'SELL_ONLY';
export type ModerationTargetStatus = 'APPROVED' | 'REJECTED' | 'BLOCKED';
export type UnavailableReason =
  | 'DELETED'
  | 'NOT_APPROVED'
  | 'OUT_OF_STOCK'
  | 'INSUFFICIENT_STOCK';

export interface AuthUser {
  id: string;
  role: Role;
  email?: string;
  displayName?: string;
  publicId?: string;
  avatarUrl?: string | null;
}

export interface UserProfile {
  id: string;
  publicId: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: Role;
}

export interface PublicUserProfile {
  id: string;
  publicId: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface UpdateProfilePayload {
  displayName: string;
  avatarUrl: string | null;
}

export interface RegisterResponse {
  id: string;
  email: string;
  role: Role;
  displayName?: string;
  publicId?: string;
}

export interface LoginResponse {
  accessToken: string;
  tokenType: string;
  expiresIn?: number;
}

export interface Category {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
}

export interface Characteristic {
  id?: number | null;
  name: string;
  value: string;
}

export interface BookListItem {
  id: number;
  title: string;
  author: string;
  price: number;
  deal_type?: DealType;
  region?: string | null;
  category_id: number;
  seller_id: string;
  status: BookStatus;
  image_url: string | null;
  stock: number;
  condition?: string | null;
  publisher?: string | null;
  year?: number | null;
  genre?: string | null;
}

export interface BookDetail extends BookListItem {
  description: string;
  description_attribution?: { source: string; source_url: string; license: string; license_url: string; modified: boolean } | null;
  characteristics: Characteristic[];
  category: Category | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface PaginatedBooks {
  items: BookListItem[];
  total: number;
  page: number;
  size: number;
  pages: number;
}

export interface BookCreatePayload {
  description_source_id?: number;
  title: string;
  author: string;
  description: string;
  price: number;
  deal_type?: DealType;
  region?: string | null;
  category_id: number;
  stock: number;
  image_url: string | null;
  characteristics: { name: string; value: string }[];
}

export type BookUpdatePayload = Partial<BookCreatePayload>;

export interface CartItem {
  item_id: number;
  quantity: number;
  available: boolean;
  unavailable_reason: UnavailableReason | null;
  message: string | null;
  title: string | null;
  author: string | null;
  price: number | null;
  stock: number | null;
  image_url: string | null;
  line_total: number;
}

export interface CartResponse {
  user_id: string;
  items: CartItem[];
  total_price: number;
  has_unavailable_items: boolean;
}

export interface CartItemQuantityResponse {
  item_id: number;
  quantity: number;
}

export interface RecommendationsResponse {
  items: BookListItem[];
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface ChatConversation {
  id: string;
  item_id: number;
  buyer_id: string;
  seller_id: string;
  item_title: string;
  item_image_url: string | null;
  item_price: number | null;
  item_deal_type: DealType | null;
  last_message: ChatMessage | null;
  unread_count: number;
  created_at: string;
  updated_at: string;
}

export type ChatWsEvent =
  | { type: 'pong' }
  | { type: 'message.new'; conversation_id: string; message: ChatMessage }
  | {
      type: 'messages.read';
      conversation_id: string;
      reader_id: string;
      read_at: string;
      updated: number;
    }
  | { type: 'error'; error_code?: string; detail?: string };

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'CANCELED';
export type ScanPlanCode = 'SCAN_SINGLE' | 'SCAN_MONTH';

export interface ScanPlan {
  code: ScanPlanCode;
  title: string;
  price: number;
  uses: number;
  duration_days: number | null;
}

export interface ScanAccessStatus {
  has_access: boolean;
  total_remaining: number;
  has_monthly_subscription: boolean;
  subscription_expires_at: string | null;
  plans: ScanPlan[];
}

export interface OrderItem {
  id: string;
  item_id: number;
  title: string;
  author: string | null;
  image_url: string | null;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface OrderResponse {
  id: string;
  user_id: string;
  order_type?: 'CART' | 'SCAN_ACCESS';
  plan_code?: ScanPlanCode | null;
  status: OrderStatus;
  total_amount: number;
  currency: string;
  provider: string;
  provider_payment_id: string | null;
  confirmation_url: string | null;
  cancellation_reason: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
  items: OrderItem[];
}
