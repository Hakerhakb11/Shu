"""Tests for Payment Service REST endpoints, scan subscriptions, and test-only validation."""

import httpx
import pytest

from app.domain.exceptions import GatewayNotConfiguredError
from app.infrastructure.clients.yookassa_client import HttpYooKassaClient, YooKassaPaymentResult


def _headers(user_id: str) -> dict[str, str]:
    return {"X-User-Id": user_id}


def test_health_endpoints(payment_env) -> None:
    client, _, _, _ = payment_env
    assert client.get("/health").status_code == 200
    assert client.get("/payments/health").status_code == 200


def test_checkout_validation_errors(payment_env) -> None:
    client, _, _, yookassa = payment_env

    assert client.post("/payments/checkout").status_code == 401
    assert client.post("/payments/checkout", headers=_headers("buyer-empty")).status_code == 400
    assert (
        client.post("/payments/checkout", headers=_headers("buyer-unavailable")).status_code == 409
    )
    assert client.post("/payments/checkout", headers=_headers("buyer-free")).status_code == 400

    yookassa.fail_not_configured = True
    missing_keys = client.post("/payments/checkout", headers=_headers("buyer-1"))
    assert missing_keys.status_code == 503
    assert missing_keys.json()["error_code"] == "YOOKASSA_NOT_CONFIGURED"


def test_checkout_and_sync_succeeded_clears_cart(payment_env) -> None:
    client, cart_client, _, yookassa = payment_env

    resp = client.post(
        "/payments/checkout",
        json={"return_url_base": "http://localhost:3000"},
        headers=_headers("buyer-1"),
    )
    assert resp.status_code == 201
    order = resp.json()
    assert order["order_type"] == "CART"
    assert order["status"] == "PENDING_PAYMENT"
    assert order["total_amount"] == 900.0
    assert order["confirmation_url"].startswith("https://yoomoney.ru/checkout/")
    assert len(order["items"]) == 1
    assert order["items"][0]["title"] == "Мастер и Маргарита"

    assert len(cart_client.cleared_users) == 0

    payment_id = order["provider_payment_id"]
    yookassa.payments[payment_id] = YooKassaPaymentResult(
        payment_id=payment_id,
        status="succeeded",
        paid=True,
        confirmation_url=order["confirmation_url"],
        cancellation_reason=None,
    )

    synced = client.post(
        f"/payments/orders/{order['id']}/sync",
        headers=_headers("buyer-1"),
    )
    assert synced.status_code == 200
    assert synced.json()["status"] == "PAID"
    assert synced.json()["paid_at"] is not None
    assert cart_client.cleared_users == ["buyer-1"]

    assert (
        client.get(f"/payments/orders/{order['id']}", headers=_headers("other-user")).status_code
        == 403
    )
    assert (
        client.post(
            f"/payments/orders/{order['id']}/sync", headers=_headers("other-user")
        ).status_code
        == 403
    )


def test_sync_canceled_keeps_cart_and_webhook_verifies(payment_env) -> None:
    client, cart_client, _, yookassa = payment_env

    order = client.post("/payments/checkout", headers=_headers("buyer-1")).json()
    payment_id = order["provider_payment_id"]

    yookassa.payments[payment_id] = YooKassaPaymentResult(
        payment_id=payment_id,
        status="canceled",
        paid=False,
        confirmation_url=order["confirmation_url"],
        cancellation_reason="insufficient_funds",
    )

    hook = client.post(
        "/payments/webhook",
        json={"event": "payment.succeeded", "object": {"id": payment_id, "status": "succeeded"}},
    )
    assert hook.status_code == 200

    fetched = client.get(f"/payments/orders/{order['id']}", headers=_headers("buyer-1")).json()
    assert fetched["status"] == "CANCELED"
    assert fetched["cancellation_reason"] == "insufficient_funds"
    assert cart_client.cleared_users == []


def test_scan_plans_and_grant_activation(payment_env) -> None:
    client, _, _, yookassa = payment_env

    initial = client.get("/payments/scan-access", headers=_headers("seller-1"))
    assert initial.status_code == 200
    body = initial.json()
    assert body["has_access"] is False
    assert body["total_remaining"] == 0
    assert [plan["code"] for plan in body["plans"]] == ["SCAN_SINGLE", "SCAN_MONTH"]

    invalid = client.post(
        "/payments/scan-checkout",
        json={"plan_code": "UNKNOWN"},
        headers=_headers("seller-1"),
    )
    assert invalid.status_code == 400

    single_resp = client.post(
        "/payments/scan-checkout",
        json={"plan_code": "SCAN_SINGLE", "return_url_base": "http://localhost:3000"},
        headers=_headers("seller-1"),
    )
    assert single_resp.status_code == 201
    single_order = single_resp.json()
    assert single_order["order_type"] == "SCAN_ACCESS"
    assert single_order["plan_code"] == "SCAN_SINGLE"
    assert single_order["total_amount"] == 49.0

    # Confirm single scan payment
    pid1 = single_order["provider_payment_id"]
    yookassa.payments[pid1] = YooKassaPaymentResult(
        payment_id=pid1,
        status="succeeded",
        paid=True,
        confirmation_url=single_order["confirmation_url"],
        cancellation_reason=None,
    )
    synced1 = client.post(
        f"/payments/orders/{single_order['id']}/sync",
        headers=_headers("seller-1"),
    )
    assert synced1.status_code == 200
    assert synced1.json()["status"] == "PAID"

    after_single = client.get("/payments/scan-access", headers=_headers("seller-1")).json()
    assert after_single["has_access"] is True
    assert after_single["total_remaining"] == 20
    assert after_single["has_monthly_subscription"] is False

    # Purchase monthly subscription
    month_order = client.post(
        "/payments/scan-checkout",
        json={"plan_code": "SCAN_MONTH"},
        headers=_headers("seller-1"),
    ).json()
    pid2 = month_order["provider_payment_id"]
    yookassa.payments[pid2] = YooKassaPaymentResult(
        payment_id=pid2,
        status="succeeded",
        paid=True,
        confirmation_url=month_order["confirmation_url"],
        cancellation_reason=None,
    )
    client.post(f"/payments/orders/{month_order['id']}/sync", headers=_headers("seller-1"))

    after_month = client.get("/payments/scan-access", headers=_headers("seller-1")).json()
    assert after_month["has_access"] is True
    assert after_month["has_monthly_subscription"] is True
    assert after_month["subscription_expires_at"] is not None
    assert after_month["total_remaining"] == 1020


def test_yookassa_client_rejects_live_key_in_test_only_mode() -> None:
    async_client = httpx.AsyncClient()
    yk = HttpYooKassaClient(
        async_client,
        api_url="https://api.yookassa.ru/v3",
        shop_id="123456",
        secret_key="live_not_allowed_in_test_only",
        test_only=True,
    )
    with pytest.raises(GatewayNotConfiguredError):
        yk._require_credentials()
