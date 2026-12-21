import {
  BatteryChargingIcon,
  BatteryFullIcon,
  BatteryIcon,
  BatteryLowIcon,
  BatteryMediumIcon,
} from "lucide-react";

import type { SystemControlState } from "@/types/electron";

export function MacBatteryIcon({
  battery,
  className,
}: {
  battery?: SystemControlState["battery"];
  className: string;
}) {
  const level = battery?.present ? battery.percentage : null;
  const Icon =
    battery?.present && battery.state === "charging"
      ? BatteryChargingIcon
      : level === null
        ? BatteryIcon
        : level <= 20
          ? BatteryLowIcon
          : level < 80
            ? BatteryMediumIcon
            : BatteryFullIcon;
  return <Icon className={className} aria-hidden />;
}
