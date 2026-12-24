; electron-builder keeps a copy of the setup file (over 100 MB) for its updater.
; PiPulse Studio has no updater, so remove that copy.
!macro customInstall
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\pipulse-studio-updater"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend
