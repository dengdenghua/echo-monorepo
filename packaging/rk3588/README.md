# Echo OS RK3588 (Debian 13 ARM64 + Ubuntu BSP Driver Overlay)

Dedicated ARM64 packaging for Rockchip RK3588 boards (Orange Pi 5 / 5 Plus, Radxa Rock 5A / 5B, FriendlyElec NanoPC-T6, Khadas Edge 2, etc.):

- **Userland & Desktop**: Debian 13 (Trixie) ARM64 (`arm64`), KWin Wayland + XWayland/SDDM, Electron ARM64 native desktop shell (`linux-arm64-unpacked`), Python 3.13 hash-locked Agent runtime + `@openai/codex-linux-arm64`.
- **Hardware BSP Overlay**: `extract-ubuntu-bsp.py` extracts the Rockchip vendor kernel `Image`, RK3588 `.dtb` files, `/usr/lib/modules/<kver>`, firmware (`arm/mali/arch10.8/mali_csffw.bin`, `rknpu`, Wi-Fi/BT), and ARM64 ELF user-space drivers (Mali Valhall/Panthor, Rockchip MPP, RGA, RKNN) from an Ubuntu RK3588 rootfs directory or `.img`/`.raw` image.

## Quick Commands (via WSL / Debian Chroot Orchestrator)

1. Setup ARM64 cross-build tooling (`qemu-user-static`, `u-boot-tools`, `device-tree-compiler`, `binfmt_misc`):
   ```bash
   /mnt/e/AGENT/echo-monorepo/scripts/rk3588-build.sh --setup-cross
   ```
2. Optional: Extract vendor Ubuntu RK3588 BSP drivers from a board image or unpacked rootfs:
   ```bash
   /mnt/e/AGENT/echo-monorepo/scripts/rk3588-build.sh --extract-bsp --bsp-source /path/to/ubuntu-rk3588.img --board orangepi-5-plus
   ```
3. Build ARM64 Agent runtime + ARM64 Electron native shell + Debian 13 ARM64 disk image (`E:\AGENT\.rk3588-build\output\echo-os-rk3588_0.3.0.raw`):
   ```bash
   /mnt/e/AGENT/echo-monorepo/scripts/rk3588-build.sh --all
   ```
4. Flash to microSD / NVMe / eMMC:
   ```bash
   sudo dd if=echo-os-rk3588_0.3.0.raw of=/dev/sdX bs=4M status=progress conv=fsync
   ```
   *(If your board stores U-Boot SPL / `idbloader.img` + `u-boot.itb` on SPI flash or raw LBA 64/16384 rather than onboard SPI NOR, flash the board-specific U-Boot SPL to SPI or before partition 1 without touching partitions `ECHO-RK-ESP` / `echo-rk-root`.)*
