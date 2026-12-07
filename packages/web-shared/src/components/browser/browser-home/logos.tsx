/** App and search engine logo tiles extracted from ``browser-home.tsx``. */

import { useState } from "react";

import { EchoAppTile } from "@/components/ui/echo-app-tile";
import { cn } from "@/lib/utils";

import type { SearchEngine } from "../search-engines";
import type { BrowserDesktopApp } from "./catalog";

export function DesktopAppLogo({
  app,
  className,
  iconClassName,
}: {
  app: BrowserDesktopApp;
  className?: string;
  iconClassName?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed || !app.logoUrl) {
    return (
      <EchoAppTile
        icon={app.icon}
        className={cn("rounded-md", className)}
        iconClassName={iconClassName}
      />
    );
  }

  return (
    <span
      className={cn(
        "grid place-items-center overflow-hidden rounded-md text-foreground transition",
        className,
      )}
    >
      <img
        src={app.logoUrl}
        alt=""
        className={cn("size-[68%] object-contain", iconClassName)}
        onError={() => setFailed(true)}
      />
    </span>
  );
}

export function SearchEngineLogo({
  engine,
  className,
}: {
  engine: SearchEngine;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <span
      className={cn(
        "grid place-items-center overflow-hidden rounded-md",
        className,
      )}
    >
      {failed ? (
        <span
          className={cn(
            "grid size-full place-items-center text-micro font-black leading-none rounded-md",
            engine.accent,
          )}
        >
          {engine.icon}
        </span>
      ) : (
        <img
          src={engine.logoUrl}
          alt=""
          className="size-full object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}
