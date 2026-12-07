@echo off
setlocal EnableExtensions

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "REPO_ROOT=%%~fI"

if not defined ECHO_SHELL_EXE (
  if exist "%REPO_ROOT%\echo-runtime\echo_shell.exe" (
    set "ECHO_SHELL_EXE=%REPO_ROOT%\echo-runtime\echo_shell.exe"
  ) else if exist "%REPO_ROOT%\..\echo-chromium\dist\echo-runtime\echo_shell.exe" (
    for %%P in ("%REPO_ROOT%\..\echo-chromium\dist\echo-runtime\echo_shell.exe") do set "ECHO_SHELL_EXE=%%~fP"
  )
)

if not exist "%ECHO_SHELL_EXE%" (
  echo [ECHO OS] echo_shell.exe not found. Set ECHO_SHELL_EXE or extract echo-runtime-win-x64.7z into ..\echo-chromium\dist\echo-runtime. 1>&2
  exit /b 1
)

if not defined EGO_CHROME_EXE (
  if exist "%REPO_ROOT%\..\echo-chromium\dist\lean-browser\Chrome-bin\chrome.exe" (
    for %%C in ("%REPO_ROOT%\..\echo-chromium\dist\lean-browser\Chrome-bin\chrome.exe") do set "EGO_CHROME_EXE=%%~fC"
  )
)

pushd "%REPO_ROOT%"
node "%REPO_ROOT%\apps\echo-os-desktop\scripts\echo-shell-main.mjs" %*
set "EC=%ERRORLEVEL%"
popd
exit /b %EC%
