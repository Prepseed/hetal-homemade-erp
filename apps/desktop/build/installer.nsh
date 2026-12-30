; electron-builder includes this file in the installer by itself.
; Uninstalling also stops Windows trying to start the app at sign-in. An update leaves the choice alone.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.hetalshomemade.erp"
  ${endIf}
!macroend
