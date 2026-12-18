"""Domain exceptions for Chat Service."""


class ChatError(Exception):
    """Base domain error for chat operations."""

    status_code: int = 400
    error_code: str = "CHAT_ERROR"

    def __init__(self, message: str, status_code: int | None = None, error_code: str | None = None):
        super().__init__(message)
        if status_code is not None:
            self.status_code = status_code
        if error_code is not None:
            self.error_code = error_code


class UnauthorizedUserError(ChatError):
    status_code = 401
    error_code = "UNAUTHORIZED"


class ForbiddenError(ChatError):
    status_code = 403
    error_code = "FORBIDDEN"


class BookNotFoundError(ChatError):
    status_code = 404
    error_code = "BOOK_NOT_FOUND"


class BookNotAvailableError(ChatError):
    status_code = 400
    error_code = "BOOK_NOT_AVAILABLE"


class SelfChatNotAllowedError(ChatError):
    status_code = 400
    error_code = "SELF_CHAT_NOT_ALLOWED"


class ConversationNotFoundError(ChatError):
    status_code = 404
    error_code = "CONVERSATION_NOT_FOUND"


class ValidationError(ChatError):
    status_code = 422
    error_code = "VALIDATION_ERROR"


class UpstreamServiceError(ChatError):
    status_code = 503
    error_code = "CATALOG_UNAVAILABLE"
