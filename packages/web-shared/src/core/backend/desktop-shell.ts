interface PackagedShellWindow {
  location: { protocol: string; hostname?: string };
  document?: Pick<Document, "querySelector">;
  echo?: { isElectron?: boolean; isEchoShell?: boolean };
}

export function isDesktopShell(
  shellWindow: PackagedShellWindow | undefined = typeof window === "undefined"
    ? undefined
    : window,
): boolean {
  return Boolean(shellWindow?.echo?.isElectron || shellWindow?.echo?.isEchoShell);
}

export function isPackagedShell(
  shellWindow: PackagedShellWindow | undefined = typeof window === "undefined"
    ? undefined
    : window,
): boolean {
  return (
    (!!shellWindow?.echo?.isElectron &&
      shellWindow.location.protocol === "echo-app:") ||
    (!!shellWindow?.echo?.isEchoShell &&
      shellWindow.location.protocol === "app:") ||
    (shellWindow?.echo?.isEchoShell === true &&
      shellWindow.location.protocol === "http:" &&
      shellWindow.location.hostname === "127.0.0.1" &&
      !!shellWindow.document?.querySelector(
        'meta[name="echo-desktop"][content="managed"]',
      ))
  );
}
