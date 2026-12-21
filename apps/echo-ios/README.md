# Echo iOS (Native SwiftUI + Live Activities + Siri AppIntents)

`apps/echo-ios` is Echo's native iOS 17+ companion engineered for **zero-server LAN + HTTPS failover** against your desktop **Echo AI** or **Echo OS** NAS host.

## Capabilities
- **Dual-Route Host Pairing**: Scan or open `echo://join?ws=...&http=...&remote=...&token=...&name=...&role=...` deep links to connect on LAN with automatic HTTPS tunnel failover.
- **HITL Quick Approvals**: Approve or reject high-risk agent actions from **Today** without sitting at your PC/NAS.
- **Dynamic Island & Lock Screen Live Activities**: `EchoLiveActivityWidget` tracks live host task progress right on the Dynamic Island.
- **Siri & Shortcuts (`AppIntents`)**: Say *"Ask Echo"* or *"Check Echo Status"* hands-free via `EchoAppShortcuts`.
- **`.echovault` + 6 Family Themes**: Import host vault manifests and switch across all 6 Echo visual themes (`Aurora`, `Ocean`, `Ember`, `Forest`, `Graphite`, `Sakura`).

## Building Locally (macOS + Xcode 15.4+)
```bash
brew install xcodegen
cd apps/echo-ios
xcodegen generate
xcodebuild test -project EchoIOS.xcodeproj -scheme EchoIOS -destination 'platform=iOS Simulator,name=iPhone 15'
```

## Cloud Packaging via GitHub Actions (Windows/Linux Workflow)
Push or manually dispatch `.github/workflows/build-ios.yml` (`macos-latest`) to run `xcodegen`, execute `EchoIOSTests`, and download the packaged `EchoIOS_v1.2.0.ipa` artifact for AltStore / SideStore / TestFlight re-signing.
