"""Domain exceptions for Payment Service."""


class PaymentError(Exception):
    """Base domain error for payment operations."""

    status_code: int = 400
    error_code: str = "PAYMENT_ERROR"

    def __init__(self, message: str, status_code: int | None = None, error_code: str | None = None):
        super().__init__(message)
        if status_code is not None:
            self.status_code = status_code
        if error_code is not None:
            self.error_code = error_code


class UnauthorizedUserError(PaymentError):
    status_code = 401
    error_code = "UNAUTHORIZED"


class ForbiddenError(PaymentError):
    status_code = 403
    error_code = "FORBIDDEN"


class OrderNotFoundError(PaymentError):
    status_code = 404
    error_code = "ORDER_NOT_FOUND"


class EmptyCartError(PaymentError):
    status_code = 400
    error_code = "EMPTY_CART"


class UnavailableCartItemsError(PaymentError):
    status_code = 409
    error_code = "UNAVAILABLE_CART_ITEMS"


class ZeroAmountOrderError(PaymentError):
    status_code = 400
    error_code = "ZERO_AMOUNT_ORDER"


class InvalidPlanError(PaymentError):
    status_code = 400
    error_code = "INVALID_SCAN_PLAN"


class GatewayNotConfiguredError(PaymentError):
    status_code = 503
    error_code = "YOOKASSA_NOT_CONFIGURED"


class UpstreamServiceError(PaymentError):
    status_code = 503
    error_code = "UPSTREAM_UNAVAILABLE"
