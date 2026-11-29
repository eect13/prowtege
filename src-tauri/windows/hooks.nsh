; Tauri 2 NSIS has no createDesktopShortcut schema key.
; Always keep Start Menu and Desktop shortcuts named "Prowtege.lnk" (with
; AppUserModelID for Windows Search & taskbar pinning) and remove legacy aliases.

!macro NSIS_HOOK_POSTINSTALL
  Delete "$DESKTOP\finance-manager.lnk"
  Delete "$DESKTOP\FinanceManager.lnk"
  Delete "$DESKTOP\Finance Manager.lnk"
  Delete "$SMPROGRAMS\finance-manager.lnk"
  Delete "$SMPROGRAMS\FinanceManager.lnk"
  Delete "$SMPROGRAMS\Finance Manager.lnk"
  ${If} $NoShortcutMode != 1
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$DESKTOP\finance-manager.lnk"
  Delete "$DESKTOP\FinanceManager.lnk"
  Delete "$DESKTOP\Finance Manager.lnk"
  Delete "$SMPROGRAMS\finance-manager.lnk"
  Delete "$SMPROGRAMS\FinanceManager.lnk"
  Delete "$SMPROGRAMS\Finance Manager.lnk"
!macroend
