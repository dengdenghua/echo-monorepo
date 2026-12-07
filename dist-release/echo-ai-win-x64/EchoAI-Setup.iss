; Auto-generated per-user Inno Setup script (zero UAC elevation required)
[Setup]
AppId={{8B7D4C32-4C9A-4E12-A211-9D381E201A01}
AppName=Echo AI
AppVersion=0.3.0
DefaultDirName={localappdata}\Programs\EchoAI
DefaultGroupName=Echo AI
PrivilegesRequired=lowest
OutputBaseFilename=EchoAI-Setup-0.3.0-win-x64
Compression=lzma2
SolidCompression=yes
UninstallDisplayIcon={app}\echo-runtime\echo_shell.exe

[Files]
Source: "E:\AGENT\echo-monorepo\dist-portable\echo-ai-win-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Echo AI"; Filename: "cmd.exe"; Parameters: "/c node ""{app}\start-echo-ai.mjs"""
Name: "{autodesktop}\Echo AI"; Filename: "cmd.exe"; Parameters: "/c node ""{app}\start-echo-ai.mjs"""
Name: "{group}\Uninstall Echo AI"; Filename: "{uninstallexe}"

[Registry]
Root: HKCU; Subkey: "Software\Classes\echo"; ValueType: string; ValueName: ""; ValueData: "URL:Echo Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\echo"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\echo\shell\open\command"; ValueType: string; ValueName: ""; ValueData: "cmd.exe /c node ""{app}\start-echo-ai.mjs"" ""%1"""
