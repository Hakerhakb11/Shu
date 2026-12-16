"""Доменные исключения сервиса корзины."""


class DomainError(Exception):
    """Базовое доменное исключение с машиночитаемым кодом ошибки."""

    error_code: str = "DOMAIN_ERROR"

    def __init__(self, message: str, error_code: str | None = None) -> None:
        super().__init__(message)
        self.message = message
        if error_code is not None:
            self.error_code = error_code


class UnauthorizedUserError(DomainError):
    """Отсутствует или невалиден идентификатор пользователя (X-User-Id)."""

    error_code = "UNAUTHORIZED"


class InvalidCartOperationError(DomainError):
    """Некорректные параметры операции с корзиной."""

    error_code = "INVALID_CART_OPERATION"


class CartLimitExceededError(InvalidCartOperationError):
    """Превышено максимально допустимое количество одного товара в корзине."""

    error_code = "CART_LIMIT_EXCEEDED"


class ItemNotInCartError(DomainError):
    """Запрошенный товар отсутствует в корзине пользователя."""

    error_code = "ITEM_NOT_IN_CART"

    def __init__(self, item_id: int) -> None:
        super().__init__(
            message=f"Товар с ID {item_id} не найден в корзине",
            error_code=self.error_code,
        )
        self.item_id = item_id


class ItemNotFoundInCatalogError(DomainError):
    """Запрошенный товар не найден в Catalog Service."""

    error_code = "ITEM_NOT_FOUND"

    def __init__(self, item_id: int) -> None:
        super().__init__(
            message=f"Товар с ID {item_id} не найден в каталоге",
            error_code=self.error_code,
        )
        self.item_id = item_id


class ItemUnavailableError(DomainError):
    """Товар недоступен для добавления в корзину (например, не одобрен)."""

    error_code = "ITEM_UNAVAILABLE"

    def __init__(self, item_id: int, message: str | None = None) -> None:
        super().__init__(
            message=message or f"Товар с ID {item_id} недоступен для добавления в корзину",
            error_code=self.error_code,
        )
        self.item_id = item_id


class InsufficientStockError(DomainError):
    """Товара нет в наличии или недостаточно остатка на складе."""

    error_code = "INSUFFICIENT_STOCK"

    def __init__(
        self,
        item_id: int,
        available_stock: int,
        *,
        out_of_stock: bool = False,
    ) -> None:
        self.item_id = item_id
        self.available_stock = max(0, available_stock)
        if out_of_stock or available_stock <= 0:
            code = "OUT_OF_STOCK"
            msg = "Товара нет в наличии"
        else:
            code = "INSUFFICIENT_STOCK"
            msg = f"Недостаточно товара на складе (доступно: {self.available_stock} шт.)"
        super().__init__(message=msg, error_code=code)


class CatalogServiceUnavailableError(DomainError):
    """Сервис каталога временно недоступен или вернул некорректный ответ."""

    error_code = "CATALOG_SERVICE_UNAVAILABLE"


class CartStorageUnavailableError(DomainError):
    """Хранилище корзин (Redis) временно недоступно."""

    error_code = "CART_STORAGE_UNAVAILABLE"
