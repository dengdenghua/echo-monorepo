"""Echo OS appliance —— 以 agent 官方扩展 API 挂载,不再 fork app.py。

经 ``ECHO_APP_EXTENSIONS=appliance.extension`` 在 agent 组装末尾被调用,
把 NAS 桌面启动器(单用户认证 + 应用注册器 + 文件管理器)挂到 FastAPI app 上。
这是「消费而非 fork」的落地:appliance 逻辑住在 os 自己的包里,与母体 app.py
零冲突(见 docs/OS_DIFFERENTIATION.md P0)。

语义与原 fork 块一致:仅 ``ECHO_APPLIANCE=1`` 时挂载,否则 no-op。
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
from typing import Any

_alog = logging.getLogger("echo.appliance")


def _route_paths(routes: Any, prefix: str = "") -> list[str]:
    """Return effective paths for both flattened and nested FastAPI routers.

    FastAPI 0.141/Starlette 1.6 retain included routers as lightweight nested
    wrappers instead of copying every route into ``app.routes``.  Older Agent
    releases still expose a flat list, so the appliance must understand both
    layouts while deciding whether Agent already mounted local auth.
    """
    paths: list[str] = []
    for route in routes or ():
        path = getattr(route, "path", None)
        if isinstance(path, str):
            paths.append(f"{prefix}{path}")

        original_router = getattr(route, "original_router", None)
        nested_routes = getattr(original_router, "routes", None)
        if nested_routes is None:
            continue
        context = getattr(route, "include_context", None)
        included_prefix = getattr(context, "prefix", "")
        if not isinstance(included_prefix, str):
            included_prefix = ""
        paths.extend(_route_paths(nested_routes, f"{prefix}{included_prefix}"))
    return paths


def register_app(app: Any, context: Any) -> None:
    """agent 扩展入口:挂载 appliance 路由。context.identity_store 来自 create_app。"""
    if os.environ.get("ECHO_APPLIANCE") != "1":
        return

    from appliance.agent_api.contract import require_agent_api_contract

    app.state.echo_agent_api_contract = require_agent_api_contract()

    from appliance.account_security import (
        ApplianceAccountSecurity,
        ApplianceLocalAuthMiddleware,
        ApplianceSessionRevocationMiddleware,
        create_account_security_router,
    )
    from appliance.agent_api.auth import create_local_auth_router, provision_owner_identity
    from appliance.agent_api.capabilities import AgentCapabilityBridge
    from appliance.agent_api.devices import create_device_coordinator
    from appliance.agent_assets import (
        AgentAssetCatalogService,
        create_agent_assets_router,
    )
    from appliance.agent_capabilities import create_agent_capabilities_router
    from appliance.app_registry.docker_client import DockerClient
    from appliance.app_registry.router import create_appliance_router
    from appliance.approval import HighRiskApprovalService, create_approval_router
    from appliance.audit import ApplianceAudit, create_audit_router
    from appliance.auth import ADMIN_USERNAME, load_or_bootstrap_auth
    from appliance.capabilities import build_builtin_registry, create_capabilities_router
    from appliance.component_installer import build_component_installer
    from appliance.desktop_root import ApplianceDesktopRootMiddleware
    from appliance.diagnostics import ApplianceDiagnosticService, create_diagnostics_router
    from appliance.hub import HubCatalog, HubService, create_hub_router
    from appliance.hub.operations import HubOperationService, HubOperationStore
    from appliance.profile import OSProfileService, create_profile_router
    from appliance.security import ApplianceAuthenticator
    from appliance.state_lock import StateDirectoryLock
    from appliance.state_schema import ensure_state_schema
    from appliance.task_projection import create_task_projection_router
    from appliance.web_security import ApplianceWebSecurityMiddleware

    data_dir = os.environ.get("ECHO_DATA_DIR") or os.environ.get("ECHO_DATA") or "."
    nas_root = os.environ.get("ECHO_NAS_ROOT") or os.path.join(
        os.environ.get("ECHO_DATA_DIR", "/data"), "nas"
    )
    if not getattr(app.state, "echo_appliance_state_lock", None):
        app.state.echo_appliance_state_lock = StateDirectoryLock.acquire(
            data_dir,
            exclusive=True,
            create=True,
            purpose="appliance runtime",
        )
    app.state.echo_appliance_state_schema = ensure_state_schema(data_dir)

    # Agent mounts ECHO_WEBUI_DIST under /ui/ but intentionally keeps its
    # historical dashboard at /.  The NAS entry URL is /#/desktop, whose hash
    # never reaches the server, so Echo OS must own exactly the two index paths.
    # Add this before the browser-security middleware so CSP still wraps it.
    if not getattr(app.state, "echo_appliance_desktop_root", False):
        app.add_middleware(ApplianceDesktopRootMiddleware)
        app.state.echo_appliance_desktop_root = True

    auth_cfg, generated_pw = load_or_bootstrap_auth()
    if generated_pw:
        _alog.warning(
            "appliance admin password generated (set ECHO_ADMIN_PASSWORD to "
            "choose your own): username=%s password=%s",
            ADMIN_USERNAME,
            generated_pw,
        )
    # 高风险控制面与本地设备态加密继续使用 appliance-auth.json 的持久化密钥；
    # 浏览器会话 JWT 域（签名密钥 / issuer / audience）则在宿主 Agent 配置了
    # jwt_secret 时与其对齐，保证 /api/auth/local/login 签发的会话同时通过
    # /api/auth/me、/api/agents 与 /api/appliance/*，避免 401 自动登出循环。
    if not auth_cfg.jwt_secret:
        raise RuntimeError("appliance auth requires a JWT secret")
    host_jwt_secret = str(getattr(context, "jwt_secret", None) or "").strip()
    session_jwt_secret = host_jwt_secret or auth_cfg.jwt_secret
    session_jwt_issuer = (
        getattr(context, "jwt_issuer", None)
        if host_jwt_secret
        else getattr(auth_cfg, "jwt_issuer", None)
    )
    session_jwt_audience = (
        getattr(context, "jwt_audience", None)
        if host_jwt_secret
        else getattr(auth_cfg, "jwt_audience", None)
    )
    session_auth_cfg = auth_cfg
    if (
        session_jwt_secret != auth_cfg.jwt_secret
        or session_jwt_issuer != getattr(auth_cfg, "jwt_issuer", None)
        or session_jwt_audience != getattr(auth_cfg, "jwt_audience", None)
    ):
        session_auth_cfg = auth_cfg.model_copy(
            update={
                "jwt_secret": session_jwt_secret,
                "jwt_issuer": session_jwt_issuer,
                "jwt_audience": session_jwt_audience,
            }
        )
        _alog.info(
            "aligning appliance session JWT domain with host Agent (issuer=%s)",
            session_jwt_issuer,
        )
    login_auth_cfg = session_auth_cfg
    if os.environ.get("ECHO_APPLIANCE_DEV_PASSWORDLESS") == "1":
        # The Vite all-in-one launcher is loopback-only and advertises a
        # passwordless local login. Keep the persistent device password for
        # high-risk approvals, while allowing only already-provisioned local
        # accounts (normally ``admin``) through the development login gate.
        login_auth_cfg = session_auth_cfg.model_copy(
            update={
                "allow_any_username": False,
                "allowed_usernames": list(auth_cfg.users),
                "users": {},
            }
        )
        _alog.warning(
            "development passwordless appliance login enabled for provisioned local accounts"
        )
    # 容器入口已把同一份凭据注入 Agent config 时，Agent 会先挂本地认证路由；开发环境
    # 直接调用扩展时仍由此处补挂。始终只保留一套路由和一套设备密码。
    # The owner account is the device administrator; Agent must agree, or its
    # own admin-gated control plane (model connections first) answers 403.
    provision_owner_identity(
        getattr(context, "identity_store", None),
        username=ADMIN_USERNAME,
        actor_prefix=getattr(auth_cfg, "actor_prefix", "local:"),
        base_roles=tuple(getattr(auth_cfg, "default_roles", ("user", "local"))),
    )
    has_local_auth = "/api/auth/local/login" in _route_paths(getattr(app, "routes", ()))
    if not has_local_auth:
        app.include_router(
            create_local_auth_router(
                config=session_auth_cfg,
                identity_store=context.identity_store,
            )
        )

    # 高风险控制面必须同时具备持久审计和人类密码复核。bootstrap 形态必定有
    # jwt_secret；若未来 Agent 配置意外改变，宁可拒绝启动控制面也不降级成
    # 只有确认框的假审批。
    authenticator = ApplianceAuthenticator(
        session_jwt_secret,
        expected_issuer=session_jwt_issuer,
        expected_audience=session_jwt_audience,
    )
    audit = ApplianceAudit.from_data_dir(data_dir, jwt_secret=auth_cfg.jwt_secret)
    approval = HighRiskApprovalService(
        password_hash=auth_cfg.users[ADMIN_USERNAME],
        jwt_secret=auth_cfg.jwt_secret,
        audit=audit,
    )
    account_security = ApplianceAccountSecurity(
        auth_config=auth_cfg,
        approval=approval,
        audit=audit,
        session_jwt_secret=session_jwt_secret,
    )
    app.state.echo_appliance_auth_config = auth_cfg
    app.state.echo_appliance_authenticator = authenticator
    app.state.echo_appliance_audit = audit
    app.state.echo_appliance_approval = approval
    app.state.echo_appliance_account_security = account_security
    app.include_router(create_approval_router(approval, authenticator=authenticator))
    app.include_router(
        create_audit_router(
            audit,
            authenticator=authenticator,
            approval=approval,
        )
    )
    app.include_router(
        create_account_security_router(
            account_security,
            approval=approval,
            authenticator=authenticator,
        )
    )
    # First-boot owner setup: only while the administrator password is still
    # the generated one. The development passwordless gate keeps its own flow.
    from appliance.owner_setup import OwnerSetupService, create_owner_setup_router

    owner_setup = OwnerSetupService(
        account_security=account_security,
        audit=audit,
        enabled=os.environ.get("ECHO_APPLIANCE_DEV_PASSWORDLESS") != "1",
    )
    app.state.echo_appliance_owner_setup = owner_setup
    app.include_router(create_owner_setup_router(owner_setup))

    # System-owned phone/device entry.  Development or NAS configurations may
    # already have Agent's Tentacle coordinator, in which case Echo projects it
    # without taking over the listener.  The native image disables that
    # convenience listener; Echo then creates it only after an authenticated,
    # password-approved opt-in and uses per-device, revocable credentials.
    from appliance.device_link import (
        DEFAULT_TENTACLE_PORT,
        DeviceLinkService,
        create_device_link_router,
    )
    from appliance.remote_access import RemoteAccessService

    existing_tentacle = getattr(app.state, "tentacle_coordinator", None)
    remote_access = RemoteAccessService.from_environment()
    device_link_port = int(os.environ.get("ECHO_DEVICE_LINK_PORT", str(DEFAULT_TENTACLE_PORT)))

    def _device_coordinator() -> Any:
        return create_device_coordinator(context, port=device_link_port)

    device_link = DeviceLinkService(
        data_dir=data_dir,
        jwt_secret=auth_cfg.jwt_secret,
        coordinator=existing_tentacle,
        coordinator_factory=None if existing_tentacle is not None else _device_coordinator,
        ws_port=device_link_port,
        device_sync_port=(
            int(os.environ["ECHO_DEVICE_SYNC_PORT"])
            if os.environ.get("ECHO_DEVICE_SYNC_PORT")
            else None
        ),
        public_host=os.environ.get("ECHO_DEVICE_LINK_HOST", ""),
        allow_host_resolver_fallback=(
            os.environ.get("ECHO_DEVICE_LINK_AUTO_HOST_FALLBACK", "1") == "1"
        ),
        remote_access=remote_access,
    )
    app.state.echo_remote_access = remote_access
    app.state.echo_device_link = device_link
    if existing_tentacle is None:
        # Native OS owns the coordinator lazily. AI's workbench must project that
        # pool as well, rather than require Agent's competing LAN listener.
        from appliance.agent_api.device_workspace import create_device_workspace_router

        app.include_router(create_device_workspace_router(device_link, authenticator=authenticator))
    app.include_router(
        create_device_link_router(
            device_link,
            authenticator=authenticator,
            approval=approval,
            audit=audit,
        )
    )
    app.router.add_event_handler("startup", remote_access.start)
    app.router.add_event_handler("shutdown", remote_access.stop)
    app.router.add_event_handler("startup", device_link.startup)
    app.router.add_event_handler("shutdown", device_link.shutdown)
    app.include_router(
        create_appliance_router(
            authenticator=authenticator,
            approval=approval,
            audit=audit,
        )
    )
    # Echo and Agent may have separate JWT signing domains.  Reuse Agent's
    # catalog abstraction behind the authenticated Echo boundary instead of
    # forwarding browser credentials or opening Agent's private state files.
    agent_assets = AgentAssetCatalogService()
    app.state.echo_agent_assets = agent_assets
    app.include_router(create_agent_assets_router(agent_assets, authenticator=authenticator))
    agent_capabilities = AgentCapabilityBridge()
    app.state.echo_agent_capabilities = agent_capabilities
    app.include_router(
        create_agent_capabilities_router(
            agent_capabilities,
            authenticator=authenticator,
            approval=approval,
            audit=audit,
        )
    )
    # Echo Hub owns the device-facing catalog projection.  The first slice is
    # intentionally read-only: it can browse curated apps and build a
    # deterministic install plan, but entries without a trusted immutable
    # package stay blocked instead of falling back to arbitrary Compose input.
    hub_docker = DockerClient()
    hub_service = HubService(HubCatalog.load(), docker=hub_docker, nas_root=nas_root)
    hub_operations = HubOperationService(
        HubOperationStore(data_dir, encryption_secret=auth_cfg.jwt_secret),
        executor=hub_docker,
        audit=audit,
    )
    app.state.echo_hub_service = hub_service
    app.state.echo_hub_operations = hub_operations
    app.router.add_event_handler("shutdown", hub_operations.shutdown)
    app.include_router(
        create_hub_router(
            hub_service,
            installer=hub_docker,
            authenticator=authenticator,
            approval=approval,
            audit=audit,
            operations=hub_operations,
        )
    )

    from appliance.deb_subsystem import (
        DebSubsystemService,
        create_deb_subsystem_router,
    )

    deb_subsystem = DebSubsystemService(data_dir)
    app.state.echo_deb_subsystem = deb_subsystem
    app.include_router(
        create_deb_subsystem_router(
            deb_subsystem,
            authenticator=authenticator,
            audit=audit,
        )
    )

    # 原生存储面:存储权威是主机本身(内核 / zpool / smartctl / 系统账号),
    # 不再依赖 OpenMediaVault。读取全部走标准件；窄写面只发布当前主机真正
    # 具备依赖的能力，前端据此隐藏不适用操作，不保留会落到 501 的假入口。
    from appliance.accounts import (
        ApplianceAccountDirectory,
        create_account_directory_router,
    )
    from appliance.native_storage import NativeStorageAuthority, storage_health
    from appliance.native_storage_routes import (
        create_native_storage_router,
        create_omv_alias_router,
    )

    native_authority = NativeStorageAuthority()

    account_directory = ApplianceAccountDirectory(
        auth_config=auth_cfg,
        omv=native_authority,
        jwt_secret=auth_cfg.jwt_secret,
        account_security=account_security,
    )
    app.state.echo_appliance_account_directory = account_directory
    app.include_router(
        create_account_directory_router(
            account_directory,
            authenticator=authenticator,
            approval=approval,
            audit=audit,
        )
    )
    app.include_router(create_native_storage_router(authenticator=authenticator))
    diagnostics = ApplianceDiagnosticService(
        audit=audit,
        storage_reader=storage_health,
    )
    app.state.echo_appliance_diagnostics = diagnostics
    app.include_router(
        create_diagnostics_router(
            diagnostics,
            audit=audit,
            authenticator=authenticator,
        )
    )
    # The AI browser start page lists loopback development servers; the device
    # probes its fixed port catalogue so the page never fetches closed ports.
    from appliance.local_services import create_local_services_router

    app.include_router(create_local_services_router(authenticator=authenticator))
    # 兼容别名:存量面板仍请求 /api/appliance/omv/*,由原生面同构应答;
    # 已接管的窄写切片均保留完整审批+审计语义。
    app.include_router(
        create_omv_alias_router(
            authenticator=authenticator,
            approval=approval,
            audit=audit,
        )
    )
    from appliance.nas_backup_routes import create_nas_backup_router

    app.include_router(
        create_nas_backup_router(
            authenticator=authenticator,
            approval=approval,
            audit=audit,
            credential_binding_key=hmac.new(
                auth_cfg.jwt_secret.encode("utf-8"),
                b"echo-nas-backup-credential-plan-v1",
                hashlib.sha256,
            ).digest(),
        )
    )

    # Headless NAS alert delivery must not depend on a signed-in browser. The
    # service polls the same bounded native storage/UPS readers used by the UI,
    # persists only an encrypted destination and deduplication cursor, and
    # exposes configuration through the normal approval + audit boundary.
    from appliance.nas_alert_delivery import (
        NasAlertDeliveryService,
        NasAlertSnapshotSource,
        create_nas_alert_delivery_router,
    )

    alert_snapshot_source = NasAlertSnapshotSource()
    alert_delivery = NasAlertDeliveryService(
        data_dir,
        encryption_secret=auth_cfg.jwt_secret,
        alert_reader=alert_snapshot_source.read,
        interval_seconds=int(os.environ.get("ECHO_NAS_ALERT_INTERVAL_SECONDS", "300")),
    )
    app.state.echo_nas_alert_delivery = alert_delivery
    app.include_router(
        create_nas_alert_delivery_router(
            alert_delivery,
            authenticator=authenticator,
            approval=approval,
            audit=audit,
        )
    )
    app.router.add_event_handler("startup", alert_delivery.start)
    app.router.add_event_handler("shutdown", alert_delivery.stop)

    from appliance.nas_email_alert_delivery import (
        NasEmailAlertDeliveryService,
        create_nas_email_alert_delivery_router,
    )

    email_alert_delivery = NasEmailAlertDeliveryService(
        data_dir,
        encryption_secret=auth_cfg.jwt_secret,
        alert_reader=alert_snapshot_source.read,
        interval_seconds=int(os.environ.get("ECHO_NAS_ALERT_INTERVAL_SECONDS", "300")),
    )
    app.state.echo_nas_email_alert_delivery = email_alert_delivery
    app.include_router(
        create_nas_email_alert_delivery_router(
            email_alert_delivery,
            authenticator=authenticator,
            approval=approval,
            audit=audit,
        )
    )
    app.router.add_event_handler("startup", email_alert_delivery.start)
    app.router.add_event_handler("shutdown", email_alert_delivery.stop)

    # Publish the verified Agent runtime/config identity. Echo OS owns the only
    # browser workbench and deliberately does not mount a second Agent WebUI.
    from appliance.agent_ui import mount_agent_ui

    mount_agent_ui(app)

    # NAS 文件管理器(回收站语义)。root 默认对齐 compose 的存储挂载点;
    # 路径不可用时跳过挂载,不影响其余功能。
    files_mounted = False
    photos_mounted = False
    try:
        from appliance.data_access import OmvDataAccessPolicy
        from appliance.files import FileManager, create_files_router

        file_manager = FileManager(nas_root)
        family_data_access = OmvDataAccessPolicy(
            accounts=account_directory,
            omv=native_authority,
            root=file_manager.root,
            mounted_share_uuid=os.environ.get(
                "ECHO_NAS_OMV_SHARED_FOLDER_REF",
                "",
            ),
            # Mutations re-resolve current member permissions at each file;
            # do not reuse a scope that predates a permission revocation.
            cache_seconds=0.0,
        )
        app.state.echo_family_data_access = family_data_access
        app.include_router(
            create_files_router(
                file_manager,
                authenticator=authenticator,
                approval=approval,
                audit=audit,
                data_access=family_data_access,
            )
        )
        from appliance.file_share_routes import create_file_share_router
        from appliance.file_shares import FileShareService

        file_share_service = FileShareService(
            file_manager,
            data_dir,
            token_pepper=auth_cfg.jwt_secret,
            data_access=family_data_access,
        )
        app.state.echo_file_share_service = file_share_service
        app.include_router(
            create_file_share_router(
                file_share_service,
                authenticator=authenticator,
                approval=approval,
                audit=audit,
            )
        )
        files_mounted = True
    except OSError as fs_exc:
        _alog.warning("NAS file manager not mounted (%s): %s", nas_root, fs_exc)

    if files_mounted:
        documents_compatible = any(
            domain.get("id") == "documents" and domain.get("compatible") is True
            for domain in app.state.echo_agent_api_contract.get("optional", ())
        )
        if documents_compatible:
            from appliance.files.organization import FileOrganizationService
            from appliance.files.organization_router import create_file_organization_router

            organization_service = FileOrganizationService(
                file_manager,
                data_dir,
                data_access=family_data_access,
                supervisor=getattr(app.state, "task_supervisor", None),
                audit=audit,
                auth_required=authenticator.required,
            )
            app.state.echo_file_organization = organization_service
            app.router.add_event_handler("shutdown", organization_service.shutdown)
            app.include_router(
                create_file_organization_router(
                    organization_service,
                    authenticator=authenticator,
                    approval=approval,
                )
            )
            registry = getattr(getattr(context, "stack", None), "registry", None)
            if registry is not None:
                from appliance.file_organization_tools import register_file_organization_tools

                app.state.echo_file_organization_tools = register_file_organization_tools(
                    registry, organization_service, security=account_security
                )
        else:
            _alog.warning("NAS document organization not mounted: Agent documents API unavailable")

        photo_service = None
        try:
            from appliance.photos import PhotoLibraryService, create_photos_router

            photo_service = PhotoLibraryService(file_manager.root, data_dir)
            app.state.echo_photo_service = photo_service
            app.include_router(
                create_photos_router(
                    photo_service,
                    authenticator=authenticator,
                    approval=approval,
                    audit=audit,
                    data_access=family_data_access,
                )
            )
            photos_mounted = True
            registry = getattr(getattr(context, "stack", None), "registry", None)
            if registry is not None:
                from appliance.photo_tools import register_photo_tools

                app.state.echo_photo_tools = register_photo_tools(
                    registry, photo_service, family_data_access, account_security=account_security
                )
        except OSError as photo_exc:
            _alog.warning("NAS photos not mounted (%s): %s", nas_root, photo_exc)

        try:
            from appliance.sync import DeviceSyncService, create_device_sync_router

            sync_service = DeviceSyncService(
                data_dir=data_dir,
                files=file_manager,
                device_link=device_link,
                photos=photo_service,
            )
            app.state.echo_device_sync = sync_service
            app.include_router(
                create_device_sync_router(
                    sync_service,
                    authenticator=authenticator,
                    approval=approval,
                    audit=audit,
                )
            )
            remote_access.set_sync_available(True)
        except OSError as sync_exc:
            _alog.warning("Device sync not mounted (%s): %s", nas_root, sync_exc)

    try:
        from pathlib import Path as _CinemaPath

        from appliance.cinema import CinemaLibraryService, CinemaStateStore, create_cinema_router

        cinema_store = CinemaStateStore(_CinemaPath(data_dir) / "cinema_state.json")
        cinema_service = CinemaLibraryService(
            store=cinema_store,
            nas_root=file_manager.root if files_mounted else None,
        )
        app.state.echo_cinema_service = cinema_service
        app.include_router(
            create_cinema_router(
                service=cinema_service,
                authenticator=authenticator,
                data_access=family_data_access,
            )
        )
    except OSError as cinema_exc:
        _alog.warning("Cinema engine not mounted: %s", cinema_exc)

    tv_os_mounted = False
    try:
        from appliance.tv_os import TVOSService, create_tv_os_router

        tv_os_service = TVOSService(data_dir)
        app.state.echo_tv_os_service = tv_os_service
        device_link.attach_tv_os_service(tv_os_service)
        app.include_router(
            create_tv_os_router(
                service=tv_os_service,
                authenticator=authenticator,
            )
        )
        tv_os_mounted = True
    except OSError as tv_exc:
        _alog.warning("TV OS engine not mounted: %s", tv_exc)

    try:
        from pathlib import Path as _FamilyCinemaPath

        from appliance.cinema.family_cinema_orchestrator import FamilyCinemaOrchestrator
        from appliance.cinema.family_cinema_router import create_family_cinema_router

        family_cinema = FamilyCinemaOrchestrator(
            _FamilyCinemaPath(data_dir) / "family_cinema_sessions.json",
            cinema_service=getattr(app.state, "echo_cinema_service", None),
            tv_os_service=getattr(app.state, "echo_tv_os_service", None),
        )
        app.state.echo_family_cinema = family_cinema
        app.include_router(
            create_family_cinema_router(
                orchestrator=family_cinema,
                authenticator=authenticator,
            )
        )
    except Exception as _fc_exc:  # noqa: BLE001
        _alog.warning("Family cinema orchestrator not mounted: %s", _fc_exc)

    try:
        from pathlib import Path as _FamilyHubPath

        from appliance.family_hub import FamilyHubService
        from appliance.family_hub_router import create_family_hub_router

        family_hub = FamilyHubService(_FamilyHubPath(data_dir) / "family_hub.json")
        app.state.echo_family_hub = family_hub
        app.include_router(
            create_family_hub_router(
                service=family_hub,
                authenticator=authenticator,
            )
        )
    except Exception as _fh_exc:  # noqa: BLE001
        _alog.warning("Family hub not mounted: %s", _fh_exc)

    try:
        from pathlib import Path as _SpatialPath

        from appliance.spatial_intelligence import SpatialIntelligenceService
        from appliance.spatial_intelligence_router import create_spatial_intelligence_router

        spatial_service = SpatialIntelligenceService(
            _SpatialPath(data_dir) / "spatial_intelligence.json",
            tv_os_service=getattr(app.state, "echo_tv_os_service", None),
        )
        app.state.echo_spatial_intelligence = spatial_service
        app.include_router(
            create_spatial_intelligence_router(
                service=spatial_service,
                authenticator=authenticator,
            )
        )
    except Exception as _sp_exc:  # noqa: BLE001
        _alog.warning("Spatial intelligence not mounted: %s", _sp_exc)

    # One contract spans the current OMV provider and future native Echo
    # storage provider. Only advertise file capabilities when their concrete
    # router mounted successfully; application and storage-health providers
    # already expose explicit unavailable states at execution time.
    capability_registry = build_builtin_registry(
        include_files=files_mounted,
        include_photos=photos_mounted,
        include_tv=tv_os_mounted,
    )
    app.state.echo_appliance_capabilities = capability_registry
    app.include_router(
        create_capabilities_router(
            capability_registry,
            authenticator=authenticator,
            audit=audit,
        )
    )
    app.include_router(
        create_task_projection_router(
            supervisor=getattr(app.state, "task_supervisor", None),
            realtime_gateway=getattr(app.state, "realtime_gateway", None),
            audit=audit,
            authenticator=authenticator,
            organization_service=lambda: getattr(app.state, "echo_file_organization", None),
        )
    )

    os_profile = OSProfileService(
        data_dir,
        installer_hook=build_component_installer(),
    )
    app.state.echo_os_profile = os_profile
    app.include_router(
        create_profile_router(
            os_profile,
            authenticator=authenticator,
            audit=audit,
        )
    )

    from appliance.continuity import (
        ApplianceContinuityService,
        create_continuity_router,
        create_sync_bootstrap_router,
    )

    continuity_service = ApplianceContinuityService(
        data_dir,
        supervisor=getattr(app.state, "task_supervisor", None),
        device_link=device_link,
        agent_assets=agent_assets,
        diagnostics=diagnostics,
        os_profile=os_profile,
    )
    app.state.echo_continuity = continuity_service
    mounted_paths = set(_route_paths(getattr(app, "routes", ())))
    if "/api/continuity/snapshot" not in mounted_paths:
        app.include_router(
            create_continuity_router(
                continuity_service,
                authenticator=authenticator,
            )
        )
    if "/api/sync/bootstrap" not in mounted_paths:
        app.include_router(
            create_sync_bootstrap_router(
                continuity_service,
                authenticator=authenticator,
            )
        )

    from appliance.embed_proxy import EmbedProxyPolicyStore, create_embed_proxy_router
    from appliance.guardrails import GuardrailsPolicyStore, create_guardrails_router

    embed_proxy_store = EmbedProxyPolicyStore(data_dir)
    guardrails_store = GuardrailsPolicyStore(data_dir)
    app.state.echo_embed_proxy = embed_proxy_store
    app.state.echo_guardrails = guardrails_store
    if "/api/appliance/embed-proxy/policy" not in mounted_paths:
        app.include_router(
            create_embed_proxy_router(
                embed_proxy_store,
                authenticator=authenticator,
                audit=audit,
            )
        )
    if "/api/appliance/guardrails/policy" not in mounted_paths:
        app.include_router(
            create_guardrails_router(
                guardrails_store,
                embed_proxy_store=embed_proxy_store,
                authenticator=authenticator,
                audit=audit,
                approval=approval,
                device_link=device_link,
            )
        )

    # Echo Storage 同机协同启动:autostart 启用时后台拉起 sibling 项目,
    # 失败只记录日志,不阻塞其余功能。tv-lite 出厂模式下仅在安装知识库包后启动。
    if os_profile.profile != "tv-lite" or os_profile.is_installed("knowledge-pack"):
        try:
            from appliance.storage_spawner import start_storage_service

            result = start_storage_service()
            if result["error"]:
                _alog.warning(
                    "Echo Storage autostart status: started=%s already_running=%s error=%s",
                    result["started"],
                    result["already_running"],
                    result["error"],
                )
            elif result["started"]:
                _alog.info("Echo Storage autostarted at %s", result["url"])
        except Exception as exc:  # pragma: no cover - defensive
            _alog.warning("Echo Storage autostart failed: %s", exc)

    # Agent can mount local auth before this extension with an immutable
    # boot-time config. Exact-prefix dispatch keeps the official router but
    # makes this live device config authoritative after password rotation.
    if not getattr(app.state, "echo_appliance_live_local_auth", False):
        app.add_middleware(
            ApplianceLocalAuthMiddleware,
            auth_config=login_auth_cfg,
            identity_store=context.identity_store,
            account_security=account_security,
        )
        app.state.echo_appliance_live_local_auth = True

    # Remove stale appliance JWTs before any Agent or Echo route resolves a
    # principal. Root/static requests still render, and public endpoints remain
    # public; revoked credentials simply no longer identify an actor.
    if not getattr(app.state, "echo_appliance_session_revocation", False):
        app.add_middleware(
            ApplianceSessionRevocationMiddleware,
            account_security=account_security,
        )
        app.state.echo_appliance_session_revocation = True

    # Bind an app-owned authorization grant through async/threaded Agent work.
    # Every OS photo tool checks this grant again, including expiry/revocation.
    if not getattr(app.state, "echo_appliance_agent_authorization", False):
        from appliance.agent_authorization import ApplianceAgentAuthorizationMiddleware

        app.add_middleware(
            ApplianceAgentAuthorizationMiddleware,
            authenticator=authenticator,
            account_security=account_security,
        )
        app.state.echo_appliance_agent_authorization = True

    # Browser boundary is added last so it wraps desktop, auth interception,
    # session revocation and every NAS control surface.
    if not getattr(app.state, "echo_appliance_web_security", False):
        app.add_middleware(ApplianceWebSecurityMiddleware)
        app.state.echo_appliance_web_security = True

    # 旧的 /api/appliance/nas ShareManager 路由仍保留给历史单元测试和
    # 独立调用，但不再挂进生产应用：它的直写接口没有原生写面所要求的
    # plan/approval/audit 信封。生产流量统一走上面的同构原生存储别名。
