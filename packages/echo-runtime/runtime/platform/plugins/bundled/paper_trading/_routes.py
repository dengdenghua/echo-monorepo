"""FastAPI route-mounting mixin for :class:`PaperTradingPlugin`."""

from __future__ import annotations

import asyncio
import contextlib
import json
import queue
from pathlib import Path
from typing import TYPE_CHECKING, Any

from ._http_support import (
    _CheckInRequest,
    _CheckInScheduleIn,
    _CredentialsIn,
    _FavIn,
    _GroupIn,
    _OrderIn,
    _PlatformApplyIn,
    _PlatformCancelIn,
    _PlatformMoneyIn,
    _PlatformOrderIn,
    _PlatformSessionIn,
    _proxy_disabled_page,
    _StockIn,
)
from ._plugin_support import _quote_codes
from .live import LiveDataSource, LivePushClient, _normalize_push
from .quote_hub import QuoteHub
from .service import PaperTradingEngine, WatchlistStore, is_trading_time

if TYPE_CHECKING:
    from .signin import DailySignInScheduler, PlatformSignInService

try:
    from fastapi import HTTPException, Request
    from fastapi.responses import HTMLResponse, Response, StreamingResponse
except ImportError:  # pragma: no cover
    HTTPException = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    HTMLResponse = None  # type: ignore[assignment,misc]
    Response = None  # type: ignore[assignment,misc]
    StreamingResponse = None  # type: ignore[assignment,misc]


class _PaperTradingRoutesMixin:
    """Mixin holding the route-mounting builders for ``PaperTradingPlugin``."""

    if TYPE_CHECKING:
        live: LiveDataSource | None
        push: LivePushClient | None
        watchlists: WatchlistStore | None
        sign_in_service: PlatformSignInService | None
        sign_in_scheduler: DailySignInScheduler | None
        auto_trade: bool
        _proxy_base_url: str
        _quote_hub_max_codes_per_client: int
        _quote_hub_queue_size: int

        def _push_client(self) -> LivePushClient | None: ...

        def _platform_client(self) -> Any: ...

        def _platform_read(self, fn: Any, **kw: Any) -> dict[str, Any]: ...

        def _platform_write(
            self, fn: Any, *, confirm: bool, what: str, **kw: Any
        ) -> dict[str, Any]: ...

    def _mount_quote_hub_routes(self, router: Any, hub: QuoteHub) -> Any:
        """Unified quote-hub status, snapshot, and SSE stream (quote-only, safe)."""

        def _public_quote_status() -> dict[str, Any]:
            status = dict(hub.status())
            # This endpoint is shared by every authenticated tenant.  Keep
            # aggregate health/capacity metrics, but never reveal another
            # tenant's watch symbols, reference counts or provider error
            # details (which may contain internal connection metadata).
            status.pop("subscribers", None)
            status.pop("subscribed_codes", None)
            status.pop("ref_counts", None)
            for source in status.get("sources", {}).values():
                if isinstance(source, dict):
                    source.pop("last_error", None)
            status["enabled"] = True
            status["source_labels"] = {
                "platform_ws": "平台直连",
                "platform_rest": "平台快照备用",
                "tdx": "通达信备用",
                "westock": "腾讯自选股备用",
            }
            return status

        def _sse_frame(event: str, payload: dict[str, Any]) -> str:
            seq = int(payload.get("seq") or 0)
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
            return f"id: {seq}\nevent: {event}\ndata: {body}\n\n"

        @router.get("/quotes/status")
        def quote_hub_status() -> dict[str, Any]:
            # Observability must never create a credentialed connection.
            return _public_quote_status()

        @router.get("/quotes/snapshot")
        def quote_hub_snapshot(codes: str = "") -> dict[str, Any]:
            try:
                selected = _quote_codes(
                    codes,
                    limit=self._quote_hub_max_codes_per_client,
                )
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            snapshot = hub.snapshot(selected or None)
            return {"ok": True, **snapshot, "status": _public_quote_status()}

        @router.get("/quotes/stream")
        def quote_hub_stream(request: Request, codes: str = "") -> Any:
            if StreamingResponse is None:
                raise HTTPException(status_code=503, detail="SSE 不可用")
            try:
                selected = _quote_codes(
                    codes,
                    limit=self._quote_hub_max_codes_per_client,
                    required=True,
                )
                subscription = hub.subscribe(
                    selected,
                    queue_size=self._quote_hub_queue_size,
                    replay=False,
                )
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except RuntimeError as exc:
                raise HTTPException(status_code=429, detail=str(exc)) from exc
            hub.start()

            async def _gen():
                try:
                    yield "retry: 3000\n\n"
                    yield _sse_frame("snapshot", hub.snapshot(selected))
                    yield _sse_frame("status", _public_quote_status())
                    while True:
                        if await request.is_disconnected():
                            break
                        try:
                            item = await asyncio.to_thread(subscription.get, 15.0)
                        except queue.Empty:
                            yield ": keepalive\n\n"
                            yield _sse_frame("status", _public_quote_status())
                            continue
                        kind = str(item.get("type") or "quotes")
                        if kind == "closed":
                            break
                        if kind == "source_changed":
                            yield _sse_frame("status", _public_quote_status())
                            if item.get("quotes"):
                                yield _sse_frame("quote", item)
                        elif kind == "snapshot":
                            yield _sse_frame("snapshot", item)
                        else:
                            yield _sse_frame("quote", item)
                finally:
                    subscription.close()

            return StreamingResponse(
                _gen(),
                media_type="text/event-stream",
                headers={
                    "Cache-Control": "no-cache, no-transform",
                    "X-Accel-Buffering": "no",
                    "Connection": "keep-alive",
                },
            )

        return _public_quote_status

    def _mount_page_routes(
        self, router: Any, *, plugin_dir: Any, page_path: Path, proxy_mounted: bool
    ) -> None:
        """The trading page, the watch page and its script."""

        @router.get("/page", response_class=HTMLResponse)
        def serve_page() -> HTMLResponse:
            if not proxy_mounted:
                return HTMLResponse(
                    content=_proxy_disabled_page(self._proxy_base_url),
                    headers={
                        "Content-Security-Policy": (
                            "default-src 'none'; style-src 'unsafe-inline'; "
                            "base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
                        )
                    },
                )
            html = "模拟炒股页面缺失(page/index.html)"
            try:
                if page_path.exists():
                    html = page_path.read_text(encoding="utf-8")
            except Exception as exc:  # noqa: BLE001
                html = f"读取页面失败: {exc}"
            return HTMLResponse(content=html)

        @router.get("/watch", response_class=HTMLResponse)
        def serve_watch_page() -> HTMLResponse:
            watch_html = "盯盘页面缺失(page/watch.html)"
            try:
                watch_path = Path(plugin_dir) / "page" / "watch.html"
                if watch_path.exists():
                    watch_html = watch_path.read_text(encoding="utf-8")
            except Exception as exc:  # noqa: BLE001
                watch_html = f"读取盯盘页面失败: {exc}"
            return HTMLResponse(content=watch_html)

        @router.get("/watch.js")
        def serve_watch_script() -> Response:
            script = "console.error('盯盘脚本缺失(page/watch.js)')"
            try:
                script_path = Path(plugin_dir) / "page" / "watch.js"
                if script_path.exists():
                    script = script_path.read_text(encoding="utf-8")
            except Exception as exc:  # noqa: BLE001
                script = f"console.error({json.dumps(f'读取盯盘脚本失败: {exc}')})"
            return Response(
                content=script,
                media_type="application/javascript",
                headers={"Cache-Control": "no-cache"},
            )

    def _mount_check_in_routes(self, router: Any) -> None:
        """Platform daily check-in: status, config, session sync, run, schedule."""
        # ── 平台每日签到 ───────────────────────────────────
        # 页面按钮和后台定时器都走这里。后端只允许签到当天，提交前后均查询状态，
        # 因此重复点击、自动任务重试和多实例竞争都会收敛为“今日已签”。

        @router.get("/check-in/status")
        def check_in_status() -> dict[str, Any]:
            service = self.sign_in_service
            scheduler = self.sign_in_scheduler
            if service is None:
                return {
                    "ok": False,
                    "signed": False,
                    "error": "平台签到未启用",
                    "schedule": {"enabled": False, "running": False},
                }
            result = service.status()
            result["schedule"] = (
                scheduler.snapshot()
                if scheduler is not None
                else {"enabled": False, "running": False}
            )
            return result

        @router.get("/check-in/config")
        def check_in_config() -> dict[str, Any]:
            service = self.sign_in_service
            if service is None:
                return {"ok": False, "error": "平台签到未启用"}
            return service.reward_config()

        @router.post("/check-in/session")
        def sync_check_in_session(payload: _PlatformSessionIn) -> dict[str, Any]:
            service = self.sign_in_service
            scheduler = self.sign_in_scheduler
            if service is None:
                return {"ok": False, "signed": False, "error": "平台签到未启用"}
            result = service.sync_browser_token(payload.token)
            if result.get("ok") and scheduler is not None and scheduler.enabled:
                result = scheduler.run_once()
            if scheduler is not None:
                result["schedule"] = scheduler.snapshot()
            return result

        @router.post("/check-in")
        def check_in(payload: _CheckInRequest) -> dict[str, Any]:
            if not payload.confirm:
                return {
                    "ok": False,
                    "signed": False,
                    "error": "已拦截：请确认后再签到",
                }
            service = self.sign_in_service
            scheduler = self.sign_in_scheduler
            if service is None:
                return {"ok": False, "signed": False, "error": "平台签到未启用"}
            result = scheduler.run_once() if scheduler is not None else service.sign_in()
            if scheduler is not None:
                result["schedule"] = scheduler.snapshot()
            return result

        @router.post("/check-in/schedule")
        def configure_check_in_schedule(payload: _CheckInScheduleIn) -> dict[str, Any]:
            scheduler = self.sign_in_scheduler
            if scheduler is None:
                return {"ok": False, "error": "自动签到未启用"}
            try:
                schedule = scheduler.configure(
                    enabled=payload.enabled,
                    hour=payload.hour,
                    minute=payload.minute,
                )
            except ValueError as exc:
                return {"ok": False, "error": str(exc)}
            return {"ok": True, "schedule": schedule}

    def _mount_market_routes(self, router: Any, engine: PaperTradingEngine) -> None:
        """Simulated symbols / quotes and the live-mode market endpoints."""

        @router.get("/symbols")
        def symbols() -> dict[str, Any]:
            return {"symbols": [{"code": c, "name": n} for c, n, _b in engine.universe]}

        @router.get("/quotes")
        def quotes() -> dict[str, Any]:
            engine.tick()
            return {"quotes": engine.quotes(), "trading": is_trading_time()}

        @router.get("/live/overview")
        def live_overview() -> dict[str, Any]:
            live = self.live
            if live is None:
                return {
                    "available": False,
                    "enabled": False,
                    "source": "",
                    "message": "未启用 live_mode,仅本地模拟行情",
                }
            return live.overview()

        @router.get("/live/watch")
        def live_watch(force: bool = False) -> dict[str, Any]:
            live = self.live
            if live is None:
                return {
                    "available": False,
                    "enabled": False,
                    "source": "",
                    "message": "未启用 live_mode,仅本地模拟行情",
                }
            return live.watch(force=force)

        @router.get("/live/status")
        def live_status() -> dict[str, Any]:
            live = self.live
            if live is None:
                return {
                    "enabled": False,
                    "configured": False,
                    "available": False,
                    "account": "",
                    "source": "",
                }
            return {
                "enabled": True,
                "configured": live.configured,
                "available": live.available,
                "account": live.account if live.configured else "",
                "source": live.client.base_url,
            }

        @router.post("/live/credentials")
        def set_credentials(payload: _CredentialsIn) -> dict[str, Any]:
            live = self.live
            if live is None:
                raise HTTPException(status_code=400, detail="未启用 live_mode")
            return live.save_credentials(payload.phone, payload.password)

        @router.post("/live/credentials/clear")
        def clear_credentials() -> dict[str, Any]:
            live = self.live
            if live is None:
                return {"ok": False, "message": "未启用 live_mode"}
            return live.clear_credentials()

    def _mount_live_push_routes(
        self, router: Any, hub: QuoteHub | None, _public_quote_status: Any
    ) -> None:
        """Live push status / subscribe / latest / SSE stream, and live refresh."""

        @router.get("/live/push/status")
        def live_push_status() -> dict[str, Any]:
            """实时推送连接状态(WS 是否在连、各事件订阅与最近推送时间)。"""
            push = self.push  # status inspection must not create a network connection
            raw = (
                push.status()
                if push is not None
                else {
                    "enabled": False,
                    "running": False,
                    "connected": False,
                }
            )
            return {
                **raw,
                "quote_hub": _public_quote_status() if hub is not None else {"enabled": False},
            }

        @router.get("/live/push/subscribe")
        def live_push_subscribe(event: str = "kLineRealTime", codes: str = "") -> dict[str, Any]:
            """订阅某个推送事件并返回其最新(已解码)快照。

            - ``event``: kLineRealTime(个股实时+十档盘口+分时) / todayStock(大盘) /
              stockPosition(持仓) / itemByStepDetailsV3(分时详情) 等;
            - ``codes``: 逗号分隔的代码列表,如 "605080.sh,003032.sz"(仅个股类事件需要)。
            订阅后该事件会持续推送到本地;可通过 /live/push/stream 或 Python 回调消费。
            """
            if event == "kLineRealTime" and hub is not None:
                try:
                    params = _quote_codes(
                        codes,
                        limit=self._quote_hub_max_codes_per_client,
                        required=True,
                    )
                    hub.subscribe(
                        params,
                        subscriber_id="legacy-http",
                        queue_size=self._quote_hub_queue_size,
                        replay=False,
                    )
                    hub.start()
                except (ValueError, RuntimeError) as exc:
                    return {"ok": False, "error": str(exc)}
                return {
                    "ok": True,
                    "event": event,
                    "params": params,
                    "latest": hub.snapshot(params),
                    "deprecated": True,
                }
            push = self._push_client()
            if push is None:
                return {"ok": False, "error": "推送未启用(缺凭证/依赖)"}
            params = [c.strip() for c in codes.split(",") if c.strip()]
            push.subscribe(event, params)
            return {"ok": True, "event": event, "params": params, "latest": push.latest(event)}

        @router.get("/live/push/latest")
        def live_push_latest(event: str = "kLineRealTime", light: bool = True) -> dict[str, Any]:
            """查询某个推送事件的当前最新快照(已解码)。

            - ``event``: kLineRealTime / todayStock / stockPosition 等;
            - ``light=true``: kLineRealTime 返回紧凑字段(默认,省流量)。
            供量化策略/页面按需取当前状态,无需订阅。
            """
            if event == "kLineRealTime" and hub is not None:
                snapshot = hub.snapshot()
                return {
                    "ok": True,
                    "event": event,
                    "latest": {"data": snapshot.get("quotes") or [], "raw": False},
                    "source": snapshot.get("source") or "",
                    "seq": snapshot.get("seq") or 0,
                }
            push = self._push_client()
            if push is None:
                return {"ok": False, "error": "推送未启用(缺凭证/依赖)"}
            latest = push.latest(event)
            if latest is None:
                return {"ok": True, "event": event, "latest": None}
            if light and event == "kLineRealTime":
                latest = _normalize_push(event, latest)
            return {"ok": True, "event": event, "latest": latest}

        @router.get("/live/push/stream")
        def live_push_stream(light: bool = True) -> Any:
            """SSE 实时推送流:把平台 WS 推送逐条转发给浏览器(替代轮询)。

            事件格式(每行一个):
                event: <event_name>
                data: <JSON>
            心跳每 15s 发一次 comment 保活。
            """
            push = self._push_client()
            if push is None or StreamingResponse is None:
                return {"ok": False, "error": "推送未启用(缺凭证/依赖)"}

            send_q: queue.Queue[tuple[str, dict[str, Any]]] = queue.Queue(
                maxsize=self._quote_hub_queue_size
            )

            def _on_event(event: str, data: dict[str, Any]) -> None:
                item = (event, _normalize_push(event, data) if light else data)
                try:
                    send_q.put_nowait(item)
                except queue.Full:
                    with contextlib.suppress(queue.Empty):
                        send_q.get_nowait()
                    with contextlib.suppress(queue.Full):
                        send_q.put_nowait(item)

            # 全事件回调:之后任何 /live/push/subscribe 订阅的新推送都会转发到这里。
            push.add_global_callback(_on_event)
            # 立即补发所有已订阅事件的最新快照,一接入就有数据。
            for ev in list(push._subs.keys()):
                latest = push.latest(ev)
                if latest is not None:
                    _on_event(ev, latest)

            def _gen():
                try:
                    while True:
                        try:
                            event, data = send_q.get(timeout=15)
                            yield f"event: {event}\n"
                            yield f"data: {json.dumps(data, ensure_ascii=False)}\n\n"
                        except queue.Empty:
                            yield ": keepalive\n\n"
                finally:
                    push.remove_global_callback(_on_event)

            return StreamingResponse(
                _gen(),
                media_type="text/event-stream",
                headers={
                    "Cache-Control": "no-cache, no-transform",
                    "X-Accel-Buffering": "no",
                },
            )

        @router.post("/live/refresh")
        def refresh_live() -> dict[str, Any]:
            live = self.live
            if live is None:
                return {
                    "available": False,
                    "enabled": False,
                    "message": "未启用 live_mode,仅本地模拟行情",
                }
            return live.overview(force=True)

    def _mount_platform_routes(self, router: Any) -> None:
        """Platform account reads and confirm-gated platform writes."""
        # ── 平台配资盘(真实交易) ───────────────────────────
        # 只读:合约/持仓/委托/费率/档位/卖出面板;操作类一律要求 confirm。

        @router.get("/platform/status")
        def platform_status() -> dict[str, Any]:
            live = self.live
            if live is None or not live.configured:
                return {
                    "enabled": True,
                    "configured": False,
                    "available": False,
                    "account": "",
                    "source": self.live.client.base_url if self.live else "",
                    "auto_trade": self.auto_trade,
                }
            return {
                "enabled": True,
                "configured": True,
                "available": True,
                "account": live.account,
                "source": live.client.base_url,
                "auto_trade": self.auto_trade,
            }

        @router.get("/platform/overview")
        def platform_overview() -> dict[str, Any]:
            client = self._platform_client()
            if client is None:
                return {
                    "ok": False,
                    "error": "未连接平台账号,请先登录",
                    "member": {},
                    "contracts": [],
                }
            try:
                member = client.get_member_info()
                contracts = client.list_contracts()
            except Exception as exc:  # noqa: BLE001
                return {"ok": False, "error": str(exc), "member": {}, "contracts": []}
            return {"ok": True, "member": member, "contracts": contracts}

        @router.get("/platform/contracts")
        def platform_contracts() -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_read(self.live.client.list_contracts)

        @router.get("/platform/contract-details")
        def platform_contract_details() -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_read(self.live.client.contract_list_full)

        @router.get("/platform/positions")
        def platform_positions() -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_read(self.live.client.positions)

        @router.get("/platform/orders")
        def platform_orders(type_: int = 1, current: int = 1, size: int = 20) -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_read(
                self.live.client.orders, type_=type_, current=current, size=size
            )

        @router.get("/platform/money-records")
        def platform_money_records(
            contract_id: str = "",
            type_: int | str = "",
            date: str = "",
            current: int = 1,
            size: int = 20,
        ) -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_read(
                self.live.client.money_records,
                contract_id=contract_id,
                type_=type_,
                date=date,
                current=current,
                size=size,
            )

        @router.get("/platform/rate-table")
        def platform_rate_table() -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_read(self.live.client.rate_table)

        @router.get("/platform/apply-options")
        def platform_apply_options() -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_read(self.live.client.apply_options)

        @router.get("/platform/sell-panel")
        def platform_sell_panel(contract_id: str = "", stock_code: str = "") -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_read(
                self.live.client.sell_panel,
                contract_id=contract_id,
                stock_code=stock_code,
            )

        @router.post("/platform/apply-contract")
        def platform_apply_contract(payload: _PlatformApplyIn) -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_write(
                self.live.client.apply_contract,
                confirm=payload.confirm,
                what="申请配资资金",
                contract_type=payload.contract_type,
                principal=payload.principal,
                multiple=payload.multiple,
            )

        @router.post("/platform/buy")
        def platform_buy(payload: _PlatformOrderIn) -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_write(
                self.live.client.buy,
                confirm=payload.confirm,
                what="真实买入",
                contract_id=payload.contract_id,
                stock_code=payload.stock_code,
                stock_name=payload.stock_name,
                entrust_type=payload.entrust_type,
                price=payload.price,
                number=payload.qty,
            )

        @router.post("/platform/sell")
        def platform_sell(payload: _PlatformOrderIn) -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_write(
                self.live.client.sell,
                confirm=payload.confirm,
                what="真实卖出",
                contract_id=payload.contract_id,
                stock_code=payload.stock_code,
                stock_name=payload.stock_name,
                entrust_type=payload.entrust_type,
                price=payload.price,
                number=payload.qty,
            )

        @router.post("/platform/add-capital")
        def platform_add_capital(payload: _PlatformMoneyIn) -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_write(
                self.live.client.add_capital,
                confirm=payload.confirm,
                what="追加资金",
                contract_id=payload.contract_id,
                money=payload.money,
            )

        @router.post("/platform/withdraw-profit")
        def platform_withdraw_profit(payload: _PlatformMoneyIn) -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_write(
                self.live.client.withdraw_profit,
                confirm=payload.confirm,
                what="提取盈利",
                contract_id=payload.contract_id,
                money=payload.money,
            )

        @router.post("/platform/cancel-order")
        def platform_cancel_order(payload: _PlatformCancelIn) -> dict[str, Any]:
            if self.live is None:
                return {"ok": False, "error": "未启用平台接入"}
            return self._platform_write(
                self.live.client.cancel_order,
                confirm=payload.confirm,
                what="撤单",
                order_id=payload.order_id,
                contract_id=payload.contract_id,
            )

    def _mount_simulation_routes(self, router: Any, engine: PaperTradingEngine) -> None:
        """Simulated quote/kline/order book, watchlists, account, orders, reset."""

        @router.get("/quote/{code}")
        def quote(code: str) -> dict[str, Any]:
            q = engine.quote(code)
            if q is None:
                raise HTTPException(status_code=404, detail=f"未知股票: {code}")
            return q

        @router.get("/kline/{code}")
        def kline(code: str, days: int = 60) -> dict[str, Any]:
            if days < 5:
                days = 5
            if days > 250:
                days = 250
            candles = engine.kline(code, days=days)
            if not candles:
                raise HTTPException(status_code=404, detail=f"未知股票: {code}")
            return {"code": code, "candles": candles}

        @router.get("/orderbook/{code}")
        def orderbook(code: str, levels: int = 10) -> dict[str, Any]:
            if levels < 1:
                levels = 1
            if levels > 20:
                levels = 20
            book = engine.order_book(code, levels=levels)
            if book is None:
                raise HTTPException(status_code=404, detail=f"未知股票: {code}")
            return book

        @router.get("/watchlists")
        def watchlists() -> dict[str, Any]:
            wl = self.watchlists
            if wl is None:
                return {"groups": []}
            groups = []
            for g in wl.list():
                quotes = []
                for code in g["codes"]:
                    q = engine.quote(code)
                    if q:
                        quotes.append(q)
                groups.append({**g, "quotes": quotes})
            return {
                "groups": groups,
                "default_group_id": wl.default_group().id,
                "universe": [{"code": c, "name": n} for c, n, _b in engine.universe],
            }

        @router.post("/watchlists")
        def create_group(payload: _GroupIn) -> dict[str, Any]:
            wl = self.watchlists
            if wl is None:
                raise HTTPException(status_code=400, detail="自选未初始化")
            return wl.create_group(payload.name)

        @router.patch("/watchlists/{group_id}")
        def rename_group(group_id: str, payload: _GroupIn) -> dict[str, Any]:
            wl = self.watchlists
            if wl is None:
                raise HTTPException(status_code=400, detail="自选未初始化")
            return wl.rename_group(group_id, payload.name)

        @router.delete("/watchlists/{group_id}")
        def delete_group(group_id: str) -> dict[str, Any]:
            wl = self.watchlists
            if wl is None:
                raise HTTPException(status_code=400, detail="自选未初始化")
            return wl.delete_group(group_id)

        @router.post("/watchlists/{group_id}/stocks")
        def add_stock(group_id: str, payload: _StockIn) -> dict[str, Any]:
            wl = self.watchlists
            if wl is None:
                raise HTTPException(status_code=400, detail="自选未初始化")
            if engine.quote(payload.code) is None:
                return {"ok": False, "message": f"未知股票: {payload.code}"}
            return wl.add_stock(group_id, payload.code)

        @router.delete("/watchlists/{group_id}/stocks/{code}")
        def remove_stock(group_id: str, code: str) -> dict[str, Any]:
            wl = self.watchlists
            if wl is None:
                raise HTTPException(status_code=400, detail="自选未初始化")
            return wl.remove_stock(group_id, code)

        @router.post("/watchlists/fav")
        def toggle_fav(payload: _FavIn) -> dict[str, Any]:
            wl = self.watchlists
            if wl is None:
                raise HTTPException(status_code=400, detail="自选未初始化")
            if engine.quote(payload.code) is None:
                return {"ok": False, "message": f"未知股票: {payload.code}"}
            if wl.has_code(payload.code):
                # 已在自选中 → 从所有分组移除
                for g in wl.list():
                    wl.remove_stock(g["id"], payload.code)
                return {"ok": True, "code": payload.code, "in_watchlist": False}
            default_group = wl.default_group()
            return wl.add_stock(default_group.id, payload.code)

        @router.get("/account")
        def account() -> dict[str, Any]:
            return engine.account()

        @router.get("/orders")
        def orders(limit: int = 100) -> dict[str, Any]:
            return {"orders": engine.orders(limit=limit)}

        @router.post("/orders")
        def create_order(payload: _OrderIn) -> dict[str, Any]:
            return engine.place_order(
                code=payload.code,
                side=payload.side,
                order_type=payload.order_type,
                price=payload.price,
                qty=payload.qty,
            )

        @router.post("/reset")
        def reset() -> dict[str, Any]:
            return engine.reset()
