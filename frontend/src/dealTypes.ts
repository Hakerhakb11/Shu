import type { DealType } from './types';

export interface DealTypeOption {
  value: DealType;
  label: string;
  shortLabel: string;
}

export const DEAL_TYPE_OPTIONS: DealTypeOption[] = [
  { value: 'GIVEAWAY', label: 'отдают', shortLabel: 'Отдают бесплатно' },
  { value: 'EXCHANGE_PERMANENT', label: 'меняют насовсем', shortLabel: 'Меняют насовсем' },
  { value: 'EXCHANGE_TEMPORARY', label: 'обмен с возвратом', shortLabel: 'Обмен с возвратом' },
  { value: 'EXCHANGE_OR_SELL', label: 'меняют/продают', shortLabel: 'Меняют / продают' },
  { value: 'SELL_ONLY', label: 'только продают', shortLabel: 'Продажа' },
];

export const POPULAR_REGIONS: string[] = [
  'Москва',
  'Санкт-Петербург',
  'Новосибирск',
  'Екатеринбург',
  'Казань',
  'Нижний Новгород',
  'Красноярск',
  'Челябинск',
  'Самара',
  'Уфа',
  'Ростов-на-Дону',
  'Омск',
  'Краснодар',
  'Воронеж',
  'Пермь',
];

const ZERO_PRICE_TYPES = new Set<DealType>([
  'GIVEAWAY',
  'EXCHANGE_PERMANENT',
  'EXCHANGE_TEMPORARY',
]);

const EXCHANGE_ONLY_TYPES = new Set<DealType>([
  'EXCHANGE_PERMANENT',
  'EXCHANGE_TEMPORARY',
]);

export function isZeroPriceDeal(dealType?: DealType): boolean {
  return dealType !== undefined && ZERO_PRICE_TYPES.has(dealType);
}

export function isExchangeOnlyDeal(dealType?: DealType): boolean {
  return dealType !== undefined && EXCHANGE_ONLY_TYPES.has(dealType);
}

export function getDealTypeLabel(dealType?: DealType): string {
  const found = DEAL_TYPE_OPTIONS.find((opt) => opt.value === dealType);
  return found ? found.shortLabel : 'Продажа';
}

export function formatBookPrice(price: number, dealType?: DealType): string {
  if (dealType === 'GIVEAWAY') {
    return 'Отдают бесплатно';
  }
  if (isExchangeOnlyDeal(dealType)) {
    return getDealTypeLabel(dealType);
  }
  if (price <= 0) {
    return 'Бесплатно';
  }
  return `${price.toFixed(2)} ₽`;
}
