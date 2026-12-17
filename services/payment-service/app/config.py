"""Application settings for Payment Service."""

import os

from pydantic import computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Configuration loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=os.getenv("ENV_FILE", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "Payment Service"
    APP_VERSION: str = "0.1.0"
    DEBUG: bool = False
    PORT: int = 5000

    PAYMENT_DB_HOST: str = "localhost"
    PAYMENT_DB_PORT: int = 5436
    PAYMENT_DB_USER: str = "payment_user"
    PAYMENT_DB_PASSWORD: str = "payment_password"
    PAYMENT_DB_NAME: str = "payment_db"
    DATABASE_URL: str | None = None

    CART_SERVICE_URL: str = "http://cart:5000"
    CATALOG_SERVICE_URL: str = "http://catalog:5000"

    YOOKASSA_API_URL: str = "https://api.yookassa.ru/v3"
    YOOKASSA_SHOP_ID: str = ""
    YOOKASSA_SECRET_KEY: str = ""
    YOOKASSA_TEST_ONLY: bool = True
    PAYMENT_RETURN_URL: str = "http://localhost:3000"

    HTTP_TIMEOUT_SECONDS: float = 25.0

    @computed_field  # type: ignore[prop-decorator]
    @property
    def async_database_url(self) -> str:
        if self.DATABASE_URL:
            url = self.DATABASE_URL
            if url.startswith("postgresql://"):
                return url.replace("postgresql://", "postgresql+asyncpg://", 1)
            return url
        return (
            f"postgresql+asyncpg://{self.PAYMENT_DB_USER}:{self.PAYMENT_DB_PASSWORD}"
            f"@{self.PAYMENT_DB_HOST}:{self.PAYMENT_DB_PORT}/{self.PAYMENT_DB_NAME}"
        )


settings = Settings()
