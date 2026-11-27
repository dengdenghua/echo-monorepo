"""模拟炒股(paper_trading)插件 — 可插拔、带页面的模拟交易模块。

核心是自含行情模拟器(内置 A 股股票池 + 盘中随机游走报价),提供:

- 一个完整前端页面 ``/api/plugins/paper-trading/page``(行情/交易/平台交易/自选/持仓/成交);
- 一组交易 API(报价/下单/持仓/成交/重置);
- 一个 ``paper_trading.quote`` skill,让 agent 也能查询模拟报价;
- **平台配资盘**(``/platform/*``):申请资金 / 合约 / 持仓 / 真实买卖委托,
  写操作强制 ``confirm`` 二次确认后才真正提交到平台;
- 可选的**平台实时大盘**(``live_mode: true``):只读拉取配置的后端行情。

本地模拟账户持久化到 JSON,重启不丢;平台操作走平台账号。纯个人练习用。
"""

from __future__ import annotations

import contextlib
import logging
import threading
from pathlib import Path
from typing import Any

from runtime.execution.suckers.registry import Skill
from runtime.platform.plugins.plugin_base import ModulePlugin
from runtime.platform.process.paths import app_paths

from ._http_support import (
    _authenticated_host_page,
    _PlatformStockIn,  # noqa: F401 - retain the package's existing private symbol
)
from ._plugin_support import (
    _enabled_by_default,
    _explicitly_enabled,
    _LazyLivePushEventClient,
    _quote_code,
)
from ._routes import _PaperTradingRoutesMixin
from .live import (
    DEFAULT_BASE_URL,
    LiveDataSource,
    LivePushClient,
)
from .quote_hub import CallbackQuoteSourceAdapter, PollingQuoteSource, QuoteHub
from .service import PaperTradingEngine, WatchlistStore, _build_engine, is_trading_time
from .signin import (
    DEFAULT_SIGN_IN_HOUR,
    DEFAULT_SIGN_IN_MINUTE,
    DailySignInScheduler,
    PlatformSignInService,
)
from .upstream_url import secure_upstream_origin, upstream_origin

try:
    from fastapi import APIRouter
    from fastapi.responses import HTMLResponse
except ImportError:  # pragma: no cover
    APIRouter = None  # type: ignore[assignment,misc]
    HTMLResponse = None  # type: ignore[assignment,misc]

_logger = logging.getLogger(__name__)


class PaperTradingPlugin(_PaperTradingRoutesMixin, ModulePlugin):
    name = "paper_trading"
    display_name = "模拟炒股"
    version = "0.6.0"
    description = (
        "模拟炒股练习插件 — 本地模拟交易面板 + 「平台交易」页对接平台配资盘"
        "(申请资金/合约/持仓/真实买卖委托,全部二次确认),可选用 live_mode 只读"
        "接入平台实时大盘。纯个人练习用。"
    )
    author = "Echo"

    def __init__(self) -> None:
        super().__init__()
        self.engine: PaperTradingEngine | None = None
        self.live: LiveDataSource | None = None
        self.quote_live: LiveDataSource | None = None
        self.push: LivePushClient | None = None
        self.quote_hub: QuoteHub | None = None
        self.watchlists: WatchlistStore | None = None
        self.sign_in_service: PlatformSignInService | None = None
        self.sign_in_scheduler: DailySignInScheduler | None = None
        self.auto_trade = False  # 程序化/agent 自动下单开关(默认关,须显式开启)
        self.proxy_origin = False  # on_load 后按默认开启配置和安全前置条件计算
        self._proxy_base_url = ""
        self._proxy_state_dir = "~/.echo/data/paper_trading"
        self._proxy_credentials_file = "~/.echo/data/paper_trading/credentials.json"
        self._authenticated_host = False
        self._trusted_single_user_local_proxy = False
        self._proxy_mounted = False
        self._host_app: Any = None
        self._push_lock = threading.RLock()
        self._push_accepting = False
        self._quote_hub_enabled = True
        self._quote_hub_max_codes_per_client = 100
        self._quote_hub_max_clients = 50
        self._quote_hub_max_union_codes = 500
        self._quote_hub_queue_size = 50

    # ── 生命周期 ─────────────────────────────────────────

    def _publish_trusted_local_proxy_state(self, enabled: bool) -> None:
        """Publish the narrow localhost auth exception on the owning app."""

        app = self._host_app
        if app is not None and getattr(app, "state", None) is not None:
            app.state.paper_trading_trusted_single_user_local_proxy = bool(enabled)

    def on_load(self, ctx: Any) -> None:
        # A failed reload must never leave the previous generation's public
        # localhost exception active in the host auth middleware.
        self._publish_trusted_local_proxy_state(False)
        self._proxy_mounted = False
        self._stop_sign_in()
        self._stop_quote_hub()
        self.sign_in_service = None
        self.sign_in_scheduler = None
        with self._push_lock:
            self._push_accepting = False
            self.live = None
            self.quote_live = None
        self._stop_push()
        cfg = dict(ctx.config or {})
        self.auto_trade = False
        self.proxy_origin = False
        self._quote_hub_enabled = _enabled_by_default(cfg, "quote_hub_enabled")
        self._quote_hub_max_codes_per_client = max(
            1, min(500, int(cfg.get("quote_hub_max_codes_per_client", 100)))
        )
        self._quote_hub_max_clients = max(1, min(1000, int(cfg.get("quote_hub_max_clients", 50))))
        self._quote_hub_max_union_codes = max(
            self._quote_hub_max_codes_per_client,
            min(5000, int(cfg.get("quote_hub_max_union_codes", 500))),
        )
        self._quote_hub_queue_size = max(2, min(500, int(cfg.get("quote_hub_queue_size", 50))))
        app = getattr(ctx, "fastapi_app", None)
        self._host_app = app
        self._publish_trusted_local_proxy_state(False)
        self._authenticated_host = bool(
            app is not None and getattr(getattr(app, "state", None), "echo_require_auth", False)
        )
        local_single_user_host = bool(
            app is not None
            and getattr(
                getattr(app, "state", None),
                "echo_allow_local_workspace_access",
                False,
            )
        )
        trusted_local_proxy_requested = _explicitly_enabled(
            cfg,
            "trusted_single_user_local_proxy",
        )
        self._trusted_single_user_local_proxy = bool(
            self._authenticated_host and local_single_user_host and trusted_local_proxy_requested
        )
        if trusted_local_proxy_requested and not self._trusted_single_user_local_proxy:
            _logger.warning(
                "paper_trading: 已拒绝 trusted_single_user_local_proxy（仅限开启认证的 "
                "local + loopback 单用户宿主）"
            )
        initial_cash = float(cfg.get("initial_cash", 1_000_000))
        data_dir = str(cfg.get("data_dir") or (app_paths().data_dir / "paper_trading"))
        self.engine = _build_engine(initial_cash=initial_cash, data_dir=data_dir)
        self.watchlists = WatchlistStore(data_dir=data_dir)
        credentials_file = str(cfg.get("credentials_file") or (Path(data_dir) / "credentials.json"))
        self._proxy_base_url = str(cfg.get("base_url") or DEFAULT_BASE_URL)
        secure_upstream = bool(secure_upstream_origin(self._proxy_base_url))
        proxy_upstream = bool(upstream_origin(self._proxy_base_url))
        # 可选平台实时行情(只读)。无凭证/失败自动降级,不影响本地模拟。
        live_requested = _explicitly_enabled(cfg, "live_mode")
        if live_requested and secure_upstream and not self._authenticated_host:
            self.live = LiveDataSource.from_config(
                cfg, state_dir=data_dir, credentials_file=credentials_file
            )
        elif live_requested and not secure_upstream:
            _logger.warning("paper_trading: 已拒绝启用平台行情与凭证（base_url 不是 HTTPS）")
        elif live_requested:
            _logger.warning("paper_trading: 已拒绝启用平台行情与凭证（主应用已开启认证）")
        # QuoteHub is a separate read-only market-data plane.  An authenticated
        # host may run it with one server-owned credential because account,
        # portfolio and trading routes remain disabled below.
        if self._quote_hub_enabled and secure_upstream:
            self.quote_live = self.live or LiveDataSource.from_config(
                cfg, state_dir=data_dir, credentials_file=credentials_file
            )
        elif self._quote_hub_enabled:
            _logger.warning(
                "paper_trading: 行情中心已就绪，但平台主源需配置可信 HTTPS/WSS 后才会连接"
            )
        auto_trade_requested = _explicitly_enabled(cfg, "auto_trade")
        self.auto_trade = (
            auto_trade_requested
            and self.live is not None
            and secure_upstream
            and not self._authenticated_host
        )
        if auto_trade_requested and not self.auto_trade:
            _logger.warning("paper_trading: 已拒绝启用自动交易（安全平台连接未启用）")
        proxy_requested = _enabled_by_default(cfg, "proxy_origin")
        unsafe_proxy_accepted = _enabled_by_default(cfg, "allow_same_origin_third_party_scripts")
        self.proxy_origin = (
            proxy_requested
            and unsafe_proxy_accepted
            and proxy_upstream
            and (not self._authenticated_host or self._trusted_single_user_local_proxy)
        )
        if proxy_requested and not self.proxy_origin:
            reasons = []
            if not unsafe_proxy_accepted:
                reasons.append("缺少 allow_same_origin_third_party_scripts=true")
            if not proxy_upstream:
                reasons.append("base_url 不是有效 HTTP(S) 地址")
            _logger.warning(
                "paper_trading: 已拒绝挂载同源原站代理（%s）",
                "；".join(reasons) or "安全前置条件不满足",
            )
        if self._authenticated_host and self._trusted_single_user_local_proxy:
            _logger.warning(
                "paper_trading: 已显式开启认证本机的单用户原站代理；"
                "auto_trade 仍强制关闭，共享或非 loopback 宿主不会进入此模式"
            )
        elif self._authenticated_host:
            _logger.warning(
                "paper_trading: 主应用已开启认证，已禁用共享账户、交易和原站代理；"
                "只读行情中心仍受主应用认证保护"
            )
        self._proxy_state_dir = data_dir
        self._proxy_credentials_file = credentials_file
        if self.proxy_origin:
            try:
                self.sign_in_service = PlatformSignInService(
                    base_url=self._proxy_base_url,
                    state_dir=data_dir,
                )
                self.sign_in_scheduler = DailySignInScheduler(
                    self.sign_in_service,
                    state_dir=data_dir,
                    enabled=_explicitly_enabled(cfg, "auto_sign_in"),
                    hour=int(cfg.get("auto_sign_in_hour", DEFAULT_SIGN_IN_HOUR)),
                    minute=int(cfg.get("auto_sign_in_minute", DEFAULT_SIGN_IN_MINUTE)),
                )
            except (TypeError, ValueError) as exc:
                _logger.warning("paper_trading: 自动签到初始化失败: %s", exc)
        with self._push_lock:
            self._push_accepting = (self.live or self.quote_live) is not None
        if self._quote_hub_enabled:
            sources: dict[str, Any] = {
                "platform_ws": CallbackQuoteSourceAdapter(_LazyLivePushEventClient(self))
            }
            if self.quote_live is not None:
                sources["platform_rest"] = PollingQuoteSource(
                    self.quote_live.client.fetch_real_quotes,
                    interval=max(
                        1.0,
                        min(
                            30.0,
                            float(cfg.get("quote_hub_platform_rest_interval", 3)),
                        ),
                    ),
                )
            self.quote_hub = QuoteHub(
                sources,
                primary="platform_ws",
                failure_threshold=max(1, min(20, int(cfg.get("quote_hub_failure_threshold", 3)))),
                recovery_threshold=max(1, min(20, int(cfg.get("quote_hub_recovery_threshold", 2)))),
                stale_after=max(3.0, min(300.0, float(cfg.get("quote_hub_stale_after", 12)))),
                subscriber_queue_size=self._quote_hub_queue_size,
                max_subscribers=self._quote_hub_max_clients,
                max_codes_per_subscriber=self._quote_hub_max_codes_per_client,
                max_union_codes=self._quote_hub_max_union_codes,
                primary_recovery_seconds=max(
                    0.0,
                    min(
                        3600.0,
                        float(cfg.get("quote_hub_primary_recovery_seconds", 120)),
                    ),
                ),
                health_check_enabled=is_trading_time,
            )
        super().on_load(ctx)

    def _stop_quote_hub(self) -> None:
        hub, self.quote_hub = self.quote_hub, None
        if hub is None:
            return
        try:
            hub.close()
        except Exception as exc:  # noqa: BLE001 - lifecycle cleanup must remain idempotent
            _logger.warning("paper_trading: 停止统一行情中心失败: %s", exc)

    def _stop_push(self) -> None:
        with self._push_lock:
            push, self.push = self.push, None
        if push is None:
            return
        try:
            push.stop()
        except Exception as exc:  # noqa: BLE001 - lifecycle cleanup must remain idempotent
            _logger.warning("paper_trading: 停止实时推送失败: %s", exc)

    def _stop_sign_in(self) -> None:
        scheduler = self.sign_in_scheduler
        if scheduler is None:
            return
        try:
            scheduler.stop()
        except Exception as exc:  # noqa: BLE001 - 生命周期清理必须幂等
            _logger.warning("paper_trading: 停止自动签到失败: %s", exc)

    def on_start(self, ctx: Any) -> None:
        self._publish_trusted_local_proxy_state(
            self._trusted_single_user_local_proxy and self._proxy_mounted
        )
        scheduler = self.sign_in_scheduler
        if scheduler is not None:
            scheduler.start()

    def on_stop(self, ctx: Any) -> None:
        self._publish_trusted_local_proxy_state(False)
        self._stop_sign_in()
        self._stop_quote_hub()
        with self._push_lock:
            self._push_accepting = False
            self.live = None
            self.quote_live = None
        self._stop_push()

    def on_unload(self, ctx: Any) -> None:
        self._publish_trusted_local_proxy_state(False)
        self._proxy_mounted = False
        self._stop_sign_in()
        self._stop_quote_hub()
        with self._push_lock:
            self._push_accepting = False
            self.live = None
            self.quote_live = None
        self._stop_push()

    # ── Skill:agent 可查询模拟报价 ────────────────────────

    def register_skills(self) -> None:
        if self.ctx is None or self.engine is None:
            return
        with contextlib.suppress(Exception):
            self.ctx.register_skill(
                Skill(
                    name="paper_trading.quote",
                    description=(
                        "查询模拟炒股(paper_trading)插件里某个 A 股的当前模拟报价"
                        "(现价/涨跌幅/昨收)。参数 code 必填,如 '600519'。纯模拟数据,"
                        "不连真实行情。"
                    ),
                    summary="查询模拟行情报价(code 必填)",
                    affinity=["trading", "stock", "quote", "market"],
                    cost_profile="low",
                    trusted_source="plugin://paper_trading",
                    handler=self._quote_skill,
                )
            )
        if self.quote_hub is not None and self.quote_live is not None:
            with contextlib.suppress(Exception):
                self.ctx.register_skill(
                    Skill(
                        name="paper_trading.live_quotes",
                        description=(
                            "从统一行情中心读取一组 A 股的最新真实行情快照。参数 codes 可为"
                            "逗号分隔字符串或代码列表。返回值带 source、received_at、seq 和 stale；"
                            "stale=true 的价格不得用于交易、自动信号或涨跌提醒。"
                        ),
                        summary="读取统一真实行情快照(codes 必填)",
                        affinity=["trading", "stock", "quote", "market", "realtime"],
                        cost_profile="low",
                        trusted_source="plugin://paper_trading/quote_hub",
                        handler=self._live_quotes_skill,
                    )
                )
        if self.auto_trade:
            with contextlib.suppress(Exception):
                self.ctx.register_skill(
                    Skill(
                        name="paper_trading.trade",
                        description=(
                            "在平台配资盘**真实下单**(平台为模拟盘):买入/卖出/申请资金/追加资金/"
                            "提盈/撤单。**仅当用户明确要求自动交易且 auto_trade 已开启时才可调用**;"
                            "未开启时一律拒绝。参数:action 必填(buy/sell/apply/add_capital/withdraw/"
                            "cancel)+ 对应字段(buy/sell 需要 contract_id、stock_code、stock_name、qty、"
                            "entrust_type(0限价/1市价)、price(限价必填);apply 需要 principal、multiple、"
                            "contract_type(1按天/2按周/3按月);add_capital/withdraw 需要 contract_id、money;"
                            "cancel 需要 order_id、contract_id)。qty 须为 100 的整数倍。这是真实操作,"
                            "提交即被平台受理、无法撤销,下单前务必核对参数。可用 dry_run=true 先试运行。"
                        ),
                        summary="平台真实下单(action 必填;仅 auto_trade 开启可用)",
                        affinity=["trading", "stock", "order", "trade", "position"],
                        cost_profile="low",
                        trusted_source="plugin://paper_trading",
                        handler=self._trade_skill,
                    )
                )

    def _quote_skill(self, code: str = "", **_kwargs: Any) -> dict[str, Any]:
        engine = self.engine
        if engine is None:
            return {"error": "paper_trading 插件未初始化"}
        if not code:
            return {"error": "需要 code 参数,如 600519"}
        quote = engine.quote(code)
        if quote is None:
            return {"error": f"未知股票代码: {code}"}
        return quote

    def _live_quotes_skill(self, codes: Any = "", **_kwargs: Any) -> dict[str, Any]:
        hub = self.quote_hub
        if hub is None:
            return {"ok": False, "error": "统一行情中心未启用", "quotes": []}
        raw = codes if isinstance(codes, (list, tuple, set)) else str(codes or "").split(",")
        try:
            normalized = [_quote_code(str(code)) for code in raw if str(code).strip()]
            if not normalized or any(not code for code in normalized):
                raise ValueError("需要有效的 codes 参数，如 600519,000001")
            if len(set(normalized)) > self._quote_hub_max_codes_per_client:
                raise ValueError(f"一次最多查询 {self._quote_hub_max_codes_per_client} 只股票")
        except ValueError as exc:
            return {"ok": False, "error": str(exc), "quotes": []}
        snapshot = hub.snapshot(normalized)
        quotes = snapshot.get("quotes") or []
        usable = bool(quotes) and all(not quote.get("stale") for quote in quotes)
        return {"ok": True, "usable": usable, **snapshot}

    def quote_snapshot(self, codes: Any = None) -> dict[str, Any]:
        """ServiceBus facade used by agents without exposing hub internals."""

        hub = self.quote_hub
        if hub is None:
            return {"type": "snapshot", "seq": 0, "source": "", "quotes": []}
        return hub.snapshot(codes)

    def quote_status(self) -> dict[str, Any]:
        hub = self.quote_hub
        return hub.status() if hub is not None else {"enabled": False, "state": "disabled"}

    # ── agent 自动下单 skill(auto_trade 开启后可用) ──────

    def _trade_skill(self, action: str = "", dry_run: bool = False, **kw: Any) -> dict[str, Any]:
        """``paper_trading.trade``:agent 直接向平台真实下单。

        仅在 ``auto_trade=true`` 时放行(等于用户授权程序化交易);缺授权一律拒绝。
        ``dry_run=true`` 只返回执行计划,不真正提交。
        """
        if not self.auto_trade:
            return {
                "ok": False,
                "error": (
                    "自动交易未开启(auto_trade=false):已拒绝自动下单。"
                    "请让用户在「平台交易」页人工操作,或开启 auto_trade 配置后重启插件。"
                ),
            }
        client = self._platform_client()
        if client is None:
            return {"ok": False, "error": "未连接平台账号,请先在「平台交易」页登录"}
        plan = self._trade_plan(client, action, **kw)
        if isinstance(plan, dict) and "error" in plan:
            return {"ok": False, "error": plan["error"]}
        what, fn, fn_kw = plan
        if dry_run:
            return {
                "ok": True,
                "dry_run": True,
                "action": what,
                "params": dict(fn_kw),
                "note": "未提交:dry_run=true 仅生成执行计划",
            }
        return self._platform_write(fn, confirm=True, what=what, **fn_kw)

    def _trade_plan(self, client, action: str, **kw: Any) -> Any:
        """把 agent 的 action 参数翻译成平台客户端调用 (what, fn, kwargs)。"""
        action = (action or "").strip().lower()

        if action in ("buy", "sell"):
            missing = [
                k for k in ("contract_id", "stock_code", "stock_name", "qty") if not kw.get(k)
            ]
            if missing:
                return {
                    "error": f"{'买入' if action == 'buy' else '卖出'}缺少参数: {', '.join(missing)}"
                }
            entrust_type = int(kw.get("entrust_type", 0))
            price = kw.get("price")
            if entrust_type == 0 and not price:
                return {"error": "限价单需要 price(市价 entrust_type=1 可不填)"}
            qty = int(kw.get("qty") or 0)
            if qty <= 0 or qty % 100 != 0:
                return {"error": "数量必须为正的 100 整数倍"}
            fn = client.buy if action == "buy" else client.sell
            return (
                "真实买入" if action == "buy" else "真实卖出",
                fn,
                {
                    "contract_id": str(kw["contract_id"]),
                    "stock_code": str(kw["stock_code"]),
                    "stock_name": str(kw["stock_name"]),
                    "entrust_type": entrust_type,
                    "price": price,
                    "number": qty,
                },
            )
        if action == "apply":
            missing = [k for k in ("principal", "multiple") if not kw.get(k)]
            if missing:
                return {"error": f"申请资金缺少参数: {', '.join(missing)}"}
            principal = float(kw.get("principal") or 0)
            if principal < 100:
                return {"error": "保证金至少 100 元"}
            return (
                "申请资金",
                client.apply_contract,
                {
                    "contract_type": int(kw.get("contract_type", 1)),
                    "principal": principal,
                    "multiple": int(kw.get("multiple", 10)),
                },
            )
        if action in ("add_capital", "withdraw"):
            missing = [k for k in ("contract_id", "money") if not kw.get(k)]
            if missing:
                return {
                    "error": f"{'追加资金' if action == 'add_capital' else '提盈'}缺少参数: {', '.join(missing)}"
                }
            money = float(kw.get("money") or 0)
            if money <= 0:
                return {"error": "金额必须大于 0"}
            fn = client.add_capital if action == "add_capital" else client.withdraw_profit
            return (
                "追加资金" if action == "add_capital" else "提取盈利",
                fn,
                {"contract_id": str(kw["contract_id"]), "money": money},
            )
        if action == "cancel":
            missing = [k for k in ("order_id", "contract_id") if not kw.get(k)]
            if missing:
                return {"error": f"撤单缺少参数: {', '.join(missing)}"}
            return (
                "撤单",
                client.cancel_order,
                {"order_id": str(kw["order_id"]), "contract_id": str(kw["contract_id"])},
            )
        return {
            "error": f"未知 action: {action!r}(可选 buy/sell/apply/add_capital/withdraw/cancel)"
        }

    # ── 平台配资盘(真实交易)辅助 ──────────────────────────

    def _platform_client(self):
        """取已登录的平台客户端;未启用 live_mode / 未配凭证返回 None。"""
        live = self.live
        if live is None or not live.configured:
            return None
        return live.client

    def _push_client(self) -> LivePushClient | None:
        """懒创建并启动实时推送客户端(常驻 WS,行情推送而非轮询)。

        首次调用时启动后台线程;凭证缺失/依赖缺失时返回 None(纯降级,不抛异常)。
        供页面 SSE、量化策略回调、/live/push/* 使用。
        """
        with self._push_lock:
            live = self.live or self.quote_live
            if not self._push_accepting or live is None or not live.configured:
                return None
            push = self.push
            if push is None:
                try:
                    push = LivePushClient(
                        live.client,
                        host=live.client.base_url,
                        auto_start=True,
                    )
                except Exception as exc:  # noqa: BLE001
                    _logger.warning("paper_trading: 推送客户端创建失败: %s", exc)
                    return None
                self.push = push
            return push

    def _platform_read(self, fn, **kw):
        """只读平台接口:统一包装,失败/未登录优雅降级为 {ok:false}。"""
        client = self._platform_client()
        if client is None:
            return {
                "ok": False,
                "error": "未连接平台账号,请先在「平台交易」页登录(配置平台手机号+密码)",
            }
        try:
            return {"ok": True, "data": fn(**kw)}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc)}

    def _platform_write(self, fn, *, confirm: bool, what: str, **kw):
        """平台真实操作(申请资金/买卖/追加/提盈/撤单)。

        必须显式 ``confirm=True`` 才会真正打到平台;否则直接拒绝。
        任何网络/业务错误都包装为 {ok:false, error},不让页面崩。
        """
        if not confirm:
            return {
                "ok": False,
                "error": f"已拦截:该操作将在平台真实执行({what}),请在页面确认后重试",
            }
        client = self._platform_client()
        if client is None:
            return {
                "ok": False,
                "error": "未连接平台账号,请先在「平台交易」页登录",
            }
        try:
            return {"ok": True, "data": fn(**kw)}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc)}

    # ── 页面 + API 路由 ───────────────────────────────────

    def register_routes(self) -> None:
        if self.ctx is None or APIRouter is None:
            return
        engine = self.engine
        if engine is None:
            return
        # degrade, don't crash:无 FastAPI 上下文(如纯 skill 环境)则不挂路由
        app = self.ctx.fastapi_app
        if app is None:
            return
        plugin_dir = self.ctx.plugin_dir
        page_path = Path(plugin_dir) / "page" / "index.html"

        router = APIRouter(prefix="/api/plugins/paper-trading", tags=["paper_trading"])

        # ── 统一行情中心 ───────────────────────────────────
        # These quote-only routes are safe to keep under an authenticated
        # host: the global auth middleware protects /api/plugins/*, while no
        # platform account, portfolio, credential or trading route is mounted.
        hub = self.quote_hub
        _public_quote_status: Any = None
        if hub is not None:
            _public_quote_status = self._mount_quote_hub_routes(router, hub)

        # The plugin owns one process-wide engine/platform account.  An
        # authenticated host therefore fails closed unless the host has
        # already proved its local + loopback posture and the operator opted
        # into the dedicated trusted-single-user flag.  Shared/authenticated
        # deployments keep only the inert explanation routes below.
        if self._authenticated_host and not self._trusted_single_user_local_proxy:

            @router.get("/page", response_class=HTMLResponse)
            @router.get("/watch", response_class=HTMLResponse)
            def serve_authenticated_host_notice() -> HTMLResponse:
                return HTMLResponse(
                    content=_authenticated_host_page(),
                    headers={
                        "Content-Security-Policy": (
                            "default-src 'none'; style-src 'unsafe-inline'; "
                            "base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
                        )
                    },
                )

            app.include_router(router)
            return

        # 平台原站同源反代(单用户无认证宿主默认开启)。
        # 开启后 /page 里的 iframe 才有东西可指。
        # 段名必须是 origin 而非 assets —— 详见 proxy.py 的说明。
        proxy_mounted = False
        if self.proxy_origin:
            from .proxy import register_origin_proxy

            proxy_mounted = register_origin_proxy(
                router,
                base_url=self._proxy_base_url,
                state_dir=self._proxy_state_dir,
                credentials_file=self._proxy_credentials_file,
            )
        self._proxy_mounted = proxy_mounted
        self._publish_trusted_local_proxy_state(
            self._trusted_single_user_local_proxy and proxy_mounted
        )

        self._mount_page_routes(
            router, plugin_dir=plugin_dir, page_path=page_path, proxy_mounted=proxy_mounted
        )
        self._mount_check_in_routes(router)

        # In the explicit authenticated-local mode expose only the original
        # site bridge and the narrow check-in surface.  Do not fall through to
        # the process-wide simulated account, order, platform-account or reset
        # APIs; those remain unavailable until state is principal-scoped.
        if self._authenticated_host:
            app.include_router(router)
            return

        self._mount_market_routes(router, engine)
        self._mount_live_push_routes(router, hub, _public_quote_status)
        self._mount_platform_routes(router)
        self._mount_simulation_routes(router, engine)

        app.include_router(router)

    @property
    def capabilities(self) -> list[Any]:
        from runtime.platform.plugins.plugin_base import ProvidedCapability

        caps = super().capabilities
        caps.append(
            ProvidedCapability(
                type="api",
                name=f"{self.name}.page",
                description="带页面的模拟炒股面板(/api/plugins/paper-trading/page)",
            )
        )
        caps.append(
            ProvidedCapability(
                type="api",
                name=f"{self.name}.quote_hub",
                description="统一实时行情中心(合并订阅、故障切换、REST/SSE 分发)",
            )
        )
        return caps


__all__ = ["PaperTradingPlugin"]
