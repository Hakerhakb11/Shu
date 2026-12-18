"""In-memory WebSocket connection registry keyed by user_id."""

import asyncio
from collections import defaultdict
from collections.abc import Iterable
from typing import Any

from fastapi import WebSocket


class ConnectionManager:
    """Tracks active WebSocket connections per user (supports multiple tabs)."""

    def __init__(self) -> None:
        self._connections: dict[str, set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()

    async def connect(self, user_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._connections[user_id].add(websocket)

    async def disconnect(self, user_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            sockets = self._connections.get(user_id)
            if not sockets:
                return
            sockets.discard(websocket)
            if not sockets:
                self._connections.pop(user_id, None)

    async def send_to_users(self, user_ids: Iterable[str], payload: dict[str, Any]) -> None:
        async with self._lock:
            targets: list[tuple[str, WebSocket]] = []
            for uid in set(user_ids):
                for ws in self._connections.get(uid, ()):
                    targets.append((uid, ws))

        stale: list[tuple[str, WebSocket]] = []
        for uid, ws in targets:
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append((uid, ws))

        if stale:
            async with self._lock:
                for uid, ws in stale:
                    sockets = self._connections.get(uid)
                    if sockets:
                        sockets.discard(ws)
                        if not sockets:
                            self._connections.pop(uid, None)
