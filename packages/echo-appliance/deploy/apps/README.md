# Echo OS persistent application layer

Echo OS replaces its root filesystem atomically during A/B updates, so
applications installed into `/usr` with `apt` are not a durable user-facing
installation model. System components are supplied only by signed Echo OS
images. Desktop applications use Flatpak instead:

- system installations and their exports live under `/var/lib/flatpak`;
- per-user installations live below `~/.local/share/flatpak`;
- both `/var` and `/home` are persistent partitions outside the A/B roots;
- applications are launched from exported freedesktop desktop files and use
  `xdg-desktop-portal-kde` for mediated host access.

`echo-app-catalog.service` runs once per device and adds Flathub from the
repository definition shipped in the signed root. The definition includes the
upstream public signing key and its entire file is pinned by SHA-256 in the
provisioning script. It does not download application metadata during boot.
The current definition was fetched from the official
`https://dl.flathub.org/repo/flathub.flatpakrepo` endpoint on 2026-08-26 and
has SHA-256
`3371dd250e61d9e1633630073fefda153cd4426f72f4afa0c3373ae2e8fea03a`.
An existing remote with the same name but a different URL is never replaced
silently. The completion marker is stored in `/var/lib/echo-os`, so an A/B root
switch neither re-adds a deliberately removed source nor overwrites an
administrator's later source policy.

The visible `echo-app-store.desktop` starts KDE Discover with its supported
`--backends flatpak` whitelist and advertises the persistent Flatpak package
MIME types (`application/vnd.flatpak`, `application/vnd.flatpak.ref`, and
`application/vnd.flatpak.repo`). `/etc/xdg/mimeapps.list` binds those MIME types
to `echo-app-store.desktop` so double-clicking an offline `.flatpak` bundle or
`.flatpakref` file opens Echo App Store's sandbox permission flow directly. A
higher-precedence hidden desktop entry masks Discover's generic PackageKit
launcher, because deb packages written to the current root would disappear when
the other root is activated. The PackageKit binary remains a Debian dependency
of Discover, but it is not part of the Echo application-store route.

Flathub is a third-party catalog, not an Echo OS trust root. Flatpak validates
repository commits with the public key in the definition; users must still
review each application's publisher and requested sandbox permissions. Disk
encryption is still required before application data or the system Flatpak
repository can be considered protected at rest.

## Containerized `.deb` Compatibility Subsystem

Third-party Linux software distributed only as `.deb` packages (e.g. WeChat,
QQ, WPS Office, Chrome) is never installed into the read-only dm-verity root.
Instead, `echo-deb-subsystem` (`/usr/bin/echo-deb-subsystem`) and
`echo-deb-installer.desktop` route double-clicked `.deb` files and ECHO Hub
offline uploads into a persistent isolated Debian container
(`echo-debian-apps`), exporting wrapped `.desktop` launchers into
`~/.local/share/applications` so installed `.deb` apps survive A/B OS upgrades
without mutating `/usr`.

The desktop installer, CLI, and Hub share one package registry through
`DebSubsystemService`. The native image stores the registry at
`/var/lib/echo-agent/deb-subsystem/installed.json`. In other deployments set
`ECHO_DATA_DIR` consistently for the Hub and desktop session, or set
`ECHO_DEB_STATE_DIR` in both processes to override the registry directory.
The first access merges the previous CLI `registry.json` with the Hub records,
keeps the latest install per package, and retains the legacy file for recovery.
