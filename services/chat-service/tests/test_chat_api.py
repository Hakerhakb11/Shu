"""HTTP and WebSocket tests for Chat Service."""

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect


def _headers(user_id: str) -> dict[str, str]:
    return {"X-User-Id": user_id}


def test_health_endpoints(chat_client: TestClient) -> None:
    r1 = chat_client.get("/health")
    assert r1.status_code == 200
    assert r1.json()["status"] == "ok"

    r2 = chat_client.get("/chat/health")
    assert r2.status_code == 200
    assert r2.json()["status"] == "ok"


def test_requires_user_header(chat_client: TestClient) -> None:
    resp = chat_client.get("/chat/conversations")
    assert resp.status_code == 401


def test_start_conversation_validation_and_idempotency(chat_client: TestClient) -> None:
    # Missing book -> 404
    missing = chat_client.post(
        "/chat/conversations",
        json={"item_id": 9999},
        headers=_headers("buyer-1"),
    )
    assert missing.status_code == 404

    # Non-APPROVED book -> 400
    pending = chat_client.post(
        "/chat/conversations",
        json={"item_id": 12},
        headers=_headers("buyer-1"),
    )
    assert pending.status_code == 400

    # Self-chat -> 400
    self_chat = chat_client.post(
        "/chat/conversations",
        json={"item_id": 10},
        headers=_headers("seller-1"),
    )
    assert self_chat.status_code == 400

    # First creation -> 201
    created = chat_client.post(
        "/chat/conversations",
        json={"item_id": 10, "initial_message": "Здравствуйте! Книга ещё в наличии?"},
        headers=_headers("buyer-1"),
    )
    assert created.status_code == 201
    body = created.json()
    assert body["item_id"] == 10
    assert body["buyer_id"] == "buyer-1"
    assert body["seller_id"] == "seller-1"
    assert body["item_title"] == "Мастер и Маргарита"
    assert body["last_message"]["body"] == "Здравствуйте! Книга ещё в наличии?"

    # Second call for same item + buyer -> 200 and same conversation ID
    repeated = chat_client.post(
        "/chat/conversations",
        json={"item_id": 10},
        headers=_headers("buyer-1"),
    )
    assert repeated.status_code == 200
    assert repeated.json()["id"] == body["id"]


def test_messaging_isolation_and_unread_tracking(chat_client: TestClient) -> None:
    conv = chat_client.post(
        "/chat/conversations",
        json={"item_id": 11},
        headers=_headers("buyer-1"),
    ).json()
    conv_id = conv["id"]

    # Buyer sends two messages
    m1 = chat_client.post(
        f"/chat/conversations/{conv_id}/messages",
        json={"body": "Готов обменять на 'Идиота'"},
        headers=_headers("buyer-1"),
    )
    assert m1.status_code == 201

    m2 = chat_client.post(
        f"/chat/conversations/{conv_id}/messages",
        json={"body": "Когда удобно встретиться?"},
        headers=_headers("buyer-1"),
    )
    assert m2.status_code == 201

    # Third party cannot read or post
    intruder_msgs = chat_client.get(
        f"/chat/conversations/{conv_id}/messages",
        headers=_headers("stranger"),
    )
    assert intruder_msgs.status_code == 403

    intruder_post = chat_client.post(
        f"/chat/conversations/{conv_id}/messages",
        json={"body": "Привет"},
        headers=_headers("stranger"),
    )
    assert intruder_post.status_code == 403

    # Seller sees unread = 2, buyer sees unread = 0
    assert chat_client.get("/chat/unread-count", headers=_headers("seller-1")).json() == {
        "unread_count": 2
    }
    assert chat_client.get("/chat/unread-count", headers=_headers("buyer-1")).json() == {
        "unread_count": 0
    }

    seller_convs = chat_client.get("/chat/conversations", headers=_headers("seller-1")).json()
    assert len(seller_convs) == 1
    assert seller_convs[0]["unread_count"] == 2
    assert seller_convs[0]["last_message"]["body"] == "Когда удобно встретиться?"

    # Seller reads messages in order
    msgs = chat_client.get(
        f"/chat/conversations/{conv_id}/messages",
        headers=_headers("seller-1"),
    ).json()
    assert [m["body"] for m in msgs] == [
        "Готов обменять на 'Идиота'",
        "Когда удобно встретиться?",
    ]

    # Mark read by seller
    read_resp = chat_client.post(
        f"/chat/conversations/{conv_id}/read",
        headers=_headers("seller-1"),
    )
    assert read_resp.status_code == 200
    assert read_resp.json() == {"updated": 2}
    assert chat_client.get("/chat/unread-count", headers=_headers("seller-1")).json() == {
        "unread_count": 0
    }


def test_websocket_rejects_missing_header(chat_client: TestClient) -> None:
    try:
        with chat_client.websocket_connect("/chat/ws") as ws:
            ws.receive_json()
        raise AssertionError("Expected WebSocket close without X-User-Id")
    except WebSocketDisconnect as exc:
        assert exc.code == 4401


def test_websocket_ping_and_realtime_delivery(chat_client: TestClient) -> None:
    conv = chat_client.post(
        "/chat/conversations",
        json={"item_id": 10},
        headers=_headers("buyer-1"),
    ).json()
    conv_id = conv["id"]

    with (
        chat_client.websocket_connect("/chat/ws", headers=_headers("seller-1")) as seller_ws,
        chat_client.websocket_connect("/chat/ws", headers=_headers("buyer-1")) as buyer_ws,
    ):
        buyer_ws.send_json({"type": "ping"})
        assert buyer_ws.receive_json() == {"type": "pong"}

        # Buyer sends via REST -> both sockets receive message.new
        post_resp = chat_client.post(
            f"/chat/conversations/{conv_id}/messages",
            json={"body": "Можно забрать сегодня вечером?"},
            headers=_headers("buyer-1"),
        )
        assert post_resp.status_code == 201

        seller_event = seller_ws.receive_json()
        assert seller_event["type"] == "message.new"
        assert seller_event["conversation_id"] == conv_id
        assert seller_event["message"]["body"] == "Можно забрать сегодня вечером?"

        buyer_event = buyer_ws.receive_json()
        assert buyer_event["type"] == "message.new"
        assert buyer_event["message"]["id"] == seller_event["message"]["id"]

        # Seller replies directly via WS -> buyer receives message.new
        seller_ws.send_json(
            {
                "type": "message.send",
                "conversation_id": conv_id,
                "body": "Да, после 18:00 буду дома",
            }
        )
        reply_for_buyer = buyer_ws.receive_json()
        assert reply_for_buyer["type"] == "message.new"
        assert reply_for_buyer["message"]["body"] == "Да, после 18:00 буду дома"
        assert reply_for_buyer["message"]["sender_id"] == "seller-1"
