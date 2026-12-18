"""Application settings for Chat Service."""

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

    APP_NAME: str = "Chat Service"
    APP_VERSION: str = "0.1.0"
    DEBUG: bool = False
    PORT: int = 5000

    CHAT_DB_HOST: str = "localhost"
    CHAT_DB_PORT: int = 5435
    CHAT_DB_USER: str = "chat_user"
    CHAT_DB_PASSWORD: str = "chat_password"
    CHAT_DB_NAME: str = "chat_db"
    DATABASE_URL: str | None = None

    CATALOG_SERVICE_URL: str = "http://catalog:5000"
    CATALOG_TIMEOUT_SECONDS: float = 5.0

    @computed_field  # type: ignore[prop-decorator]
    @property
    def async_database_url(self) -> str:
        if self.DATABASE_URL:
            url = self.DATABASE_URL
            if url.startswith("postgresql://"):
                return url.replace("postgresql://", "postgresql+asyncpg://", 1)
            return url
        return (
            f"postgresql+asyncpg://{self.CHAT_DB_USER}:{self.CHAT_DB_PASSWORD}"
            f"@{self.CHAT_DB_HOST}:{self.CHAT_DB_PORT}/{self.CHAT_DB_NAME}"
        )


settings = Settings()
