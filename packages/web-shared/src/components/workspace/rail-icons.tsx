import type { ComponentType, ReactNode, SVGProps } from "react";

import { cn } from "@/lib/utils";

export type RailIconProps = SVGProps<SVGSVGElement>;
export type RailIconComponent = ComponentType<RailIconProps>;

function createRailIcon(
  name: string,
  displayName: string,
  renderPaths: () => ReactNode,
  defaultStrokeWidth = 1.7,
): RailIconComponent {
  function RailIcon({
    className,
    strokeWidth = defaultStrokeWidth,
    ...props
  }: RailIconProps) {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        data-rail-icon={name}
        className={cn("echo-rail-icon", className)}
        {...props}
      >
        {renderPaths()}
      </svg>
    );
  }
  RailIcon.displayName = displayName;
  return RailIcon;
}

/** 对话：圆润 Echo 对话气泡 + 双行对话韵律 + 核心点睛 */
export const RailChatIcon = createRailIcon("chat", "RailChatIcon", () => (
  <>
    <path
      d="M7.5 4h9A3.5 3.5 0 0 1 20 7.5v5.5a3.5 3.5 0 0 1-3.5 3.5h-6.2L6.5 19.5V16.3A3.5 3.5 0 0 1 4 13V7.5A3.5 3.5 0 0 1 7.5 4Z"
      fill="currentColor"
      fillOpacity={0.12}
      stroke="none"
      data-rail-duotone="true"
    />
    <path d="M7.5 4h9A3.5 3.5 0 0 1 20 7.5v5.5a3.5 3.5 0 0 1-3.5 3.5h-6.2L6.5 19.5V16.3A3.5 3.5 0 0 1 4 13V7.5A3.5 3.5 0 0 1 7.5 4Z" />
    <circle
      cx="8.35"
      cy="10.25"
      r="1.15"
      fill="currentColor"
      stroke="none"
      data-rail-accent="fill"
    />
    <path d="M11.35 9h4.9M11.35 11.5h3.2" />
  </>
));

/** 工作台：非对称 Bento 画框（左侧主画布 + 右侧上下双卡片） */
export const RailWorkbenchIcon = createRailIcon(
  "workbench",
  "RailWorkbenchIcon",
  () => (
    <>
      <path
        d="M6.5 4h6v16h-6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z"
        fill="currentColor"
        fillOpacity={0.14}
        stroke="none"
        data-rail-duotone="true"
      />
      <rect x="3.5" y="4" width="17" height="16" rx="3" />
      <path d="M12.5 4v16M12.5 11.5h8" />
      <circle
        cx="16.5"
        cy="7.75"
        r="1.2"
        fill="currentColor"
        stroke="none"
        data-rail-accent="fill"
      />
    </>
  ),
);

/** HUB 能力中心：等轴六边形模块化立方体（与上方 Bento 轮廓完全区分，保留右上角标留白） */
export const RailHubIcon = createRailIcon("hub", "RailHubIcon", () => (
  <>
    <path
      d="M12 3.2 19.4 7.4 12 11.6 4.6 7.4Z"
      fill="currentColor"
      fillOpacity={0.16}
      stroke="none"
      data-rail-duotone="true"
    />
    <path d="M12 3.2 19.4 7.4v8.4L12 20l-7.4-4.2V7.4L12 3.2Z" />
    <path d="M4.6 7.4 12 11.6l7.4-4.2M12 11.6V20" />
    <circle
      cx="12"
      cy="11.6"
      r="1.8"
      fill="currentColor"
      stroke="none"
      data-rail-accent="fill"
    />
  </>
));

/** Echo 助手：极简拟人精灵（圆润鹅卵石胶囊面孔 + 灵动双胶囊眼 + 轻微笑弧） */
export const RailAssistantIcon = createRailIcon(
  "assistant",
  "RailAssistantIcon",
  () => (
    <>
      <rect
        x="3.75"
        y="4.75"
        width="16.5"
        height="14.5"
        rx="6.25"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="none"
        data-rail-duotone="true"
      />
      <rect x="3.75" y="4.75" width="16.5" height="14.5" rx="6.25" />
      <rect
        x="8.1"
        y="9"
        width="2"
        height="3.2"
        rx="1"
        fill="currentColor"
        stroke="none"
        data-rail-accent="fill"
      />
      <rect
        x="13.9"
        y="9"
        width="2"
        height="3.2"
        rx="1"
        fill="currentColor"
        stroke="none"
        data-rail-accent="fill"
      />
      <path
        d="M9.8 14.7c.62.62 1.4.95 2.2.95s1.58-.33 2.2-.95"
        strokeWidth={1.6}
      />
    </>
  ),
);

/** 组织与团队：主副成员分层轮廓（彼此留距，不糊线） */
export const RailOrganizationsIcon = createRailIcon(
  "organizations",
  "RailOrganizationsIcon",
  () => (
    <>
      <circle
        cx="9.2"
        cy="8.2"
        r="3.1"
        fill="currentColor"
        fillOpacity={0.14}
        stroke="none"
        data-rail-duotone="true"
      />
      <path
        d="M3.8 19.2c0-2.95 2.42-5.2 5.4-5.2s5.4 2.25 5.4 5.2Z"
        fill="currentColor"
        fillOpacity={0.14}
        stroke="none"
        data-rail-duotone="true"
      />
      <circle cx="9.2" cy="8.2" r="3.1" />
      <path d="M3.8 19.2c0-2.95 2.42-5.2 5.4-5.2s5.4 2.25 5.4 5.2" />
      <circle cx="16.3" cy="9" r="2.2" data-rail-accent="stroke" />
      <path
        d="M16.3 14.3c2.25.25 3.9 1.95 3.9 4.4"
        data-rail-accent="stroke"
      />
    </>
  ),
);

/** 更多应用 / 自定义加载区：三枚圆角微瓷砖 + 右上扩展加号 */
export const RailMoreAppsIcon = createRailIcon(
  "more",
  "RailMoreAppsIcon",
  () => (
    <>
      <rect
        x="4"
        y="4"
        width="6.5"
        height="6.5"
        rx="2"
        fill="currentColor"
        fillOpacity={0.14}
        stroke="none"
        data-rail-duotone="true"
      />
      <rect
        x="13.5"
        y="13.5"
        width="6.5"
        height="6.5"
        rx="2"
        fill="currentColor"
        fillOpacity={0.14}
        stroke="none"
        data-rail-duotone="true"
      />
      <rect x="4" y="4" width="6.5" height="6.5" rx="2" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="2" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2" />
      <path
        d="M16.75 4.75v5M14.25 7.25h5"
        strokeWidth={1.85}
        data-rail-accent="stroke"
      />
    </>
  ),
);

/** 知识库：精装典籍 + 书签丝带 */
export const RailKnowledgeIcon = createRailIcon(
  "knowledge",
  "RailKnowledgeIcon",
  () => (
    <>
      <path
        d="M5 5.25A2.25 2.25 0 0 1 7.25 3H18.5a1 1 0 0 1 1 1v13H7.25A2.25 2.25 0 0 0 5 19.25V5.25Z"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="none"
        data-rail-duotone="true"
      />
      <path d="M5 5.25A2.25 2.25 0 0 1 7.25 3H18.5a1 1 0 0 1 1 1v13H7.25A2.25 2.25 0 0 0 5 19.25V5.25Z" />
      <path d="M5 19.25C5 20.35 5.9 21 7.25 21H19.5v-4" />
      <path
        d="M12.5 3v6.5l2-1.45 2 1.45V3"
        data-rail-accent="stroke"
      />
    </>
  ),
);

/** 运行中心：监控视窗 + 遥测心电脉搏 + 运行指示灯 */
export const RailObservabilityIcon = createRailIcon(
  "observability",
  "RailObservabilityIcon",
  () => (
    <>
      <rect
        x="3.5"
        y="4.5"
        width="17"
        height="15"
        rx="3.2"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="none"
        data-rail-duotone="true"
      />
      <rect x="3.5" y="4.5" width="17" height="15" rx="3.2" />
      <path d="M6.2 12.2h2.4l1.65-3.4 2.75 6.4 1.85-3h2.95" />
      <circle
        cx="17.2"
        cy="7.6"
        r="1.15"
        fill="currentColor"
        stroke="none"
        data-rail-accent="fill"
      />
    </>
  ),
);

/** 自动化 / 定时任务：顺时针定时循环表盘 + 核心指针点 */
export const RailAutomationIcon = createRailIcon(
  "automation",
  "RailAutomationIcon",
  () => (
    <>
      <circle
        cx="12"
        cy="12"
        r="7.5"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="none"
        data-rail-duotone="true"
      />
      <path d="M19.75 12A7.75 7.75 0 1 1 17.5 6.5" />
      <path d="M17.5 3.7v2.8h-2.8" data-rail-accent="stroke" />
      <path d="M12 8.2V12l2.6 1.5" />
      <circle
        cx="12"
        cy="12"
        r="1.15"
        fill="currentColor"
        stroke="none"
        data-rail-accent="fill"
      />
    </>
  ),
);

/** 添加网页或文件标签：高光学居中圆头加号 */
export const RailAddTabIcon = createRailIcon(
  "add-tab",
  "RailAddTabIcon",
  () => <path d="M12 6v12M6 12h12" />,
  1.85,
);

/** 外观与主题：精雕调色盘 + 主题色点 */
export const RailAppearanceIcon = createRailIcon(
  "appearance",
  "RailAppearanceIcon",
  () => (
    <>
      <path
        d="M12 3.5a8.5 8.5 0 0 0-8.5 8.5c0 4.5 3.6 8.5 8.1 8.5 1.35 0 2.15-.75 2.15-1.75 0-.5-.2-.9-.5-1.25-.3-.35-.45-.75-.45-1.25 0-1.15.95-2 2.2-2h2c2.2 0 3.5-1.55 3.5-3.75 0-4.05-3.75-7.05-8.5-7.05Z"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="none"
        data-rail-duotone="true"
      />
      <path d="M12 3.5a8.5 8.5 0 0 0-8.5 8.5c0 4.5 3.6 8.5 8.1 8.5 1.35 0 2.15-.75 2.15-1.75 0-.5-.2-.9-.5-1.25-.3-.35-.45-.75-.45-1.25 0-1.15.95-2 2.2-2h2c2.2 0 3.5-1.55 3.5-3.75 0-4.05-3.75-7.05-8.5-7.05Z" />
      <circle cx="8" cy="11.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10.8" cy="7.8" r="1.1" fill="currentColor" stroke="none" />
      <circle
        cx="15.2"
        cy="8.6"
        r="1.25"
        fill="currentColor"
        stroke="none"
        data-rail-accent="fill"
      />
    </>
  ),
);

/** 搜索与命令面板：精密光学放大镜 + 高光弧 */
export const RailSearchIcon = createRailIcon(
  "search",
  "RailSearchIcon",
  () => (
    <>
      <circle
        cx="10.75"
        cy="10.75"
        r="6.25"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="none"
        data-rail-duotone="true"
      />
      <circle cx="10.75" cy="10.75" r="6.25" />
      <path d="M7.6 8.6a3.8 3.8 0 0 1 3.1-1.6" data-rail-accent="stroke" />
      <path d="m15.3 15.3 4.45 4.45" />
    </>
  ),
);

/** 设备互联：桌显与手持终端错位组合（留白清晰，无笔画重叠） */
export const RailDevicesIcon = createRailIcon(
  "devices",
  "RailDevicesIcon",
  () => (
    <>
      <path
        d="M5.2 4h11.6A2.2 2.2 0 0 1 19 6.2V8h-5a2.5 2.5 0 0 0-2.5 2.5v6H5.2A2.2 2.2 0 0 1 3 14.3V6.2A2.2 2.2 0 0 1 5.2 4Z"
        fill="currentColor"
        fillOpacity={0.08}
        stroke="none"
        data-rail-duotone="true"
      />
      <rect
        x="13.5"
        y="9.8"
        width="7"
        height="10.4"
        rx="1.8"
        fill="currentColor"
        fillOpacity={0.14}
        stroke="none"
        data-rail-duotone="true"
      />
      <path d="M11 16.5H5.2A2.2 2.2 0 0 1 3 14.3V6.2A2.2 2.2 0 0 1 5.2 4h11.6A2.2 2.2 0 0 1 19 6.2V8" />
      <path d="M7.2 19.8H11M9.2 16.5v3.3" />
      <rect x="13.5" y="9.8" width="7" height="10.4" rx="1.8" />
      <circle
        cx="17"
        cy="17.6"
        r="0.9"
        fill="currentColor"
        stroke="none"
        data-rail-accent="fill"
      />
    </>
  ),
);

export const RAIL_ICONS = {
  chat: RailChatIcon,
  workbench: RailWorkbenchIcon,
  hub: RailHubIcon,
  assistant: RailAssistantIcon,
  organizations: RailOrganizationsIcon,
  more: RailMoreAppsIcon,
  knowledge: RailKnowledgeIcon,
  observability: RailObservabilityIcon,
  automation: RailAutomationIcon,
  "add-tab": RailAddTabIcon,
  appearance: RailAppearanceIcon,
  search: RailSearchIcon,
  devices: RailDevicesIcon,
} as const satisfies Record<string, RailIconComponent>;
