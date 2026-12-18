; Uninstalling removes Axon's start-at-login entry, so Windows does not try to launch
; a program that is gone. An upgrade also runs the old uninstaller, but keeps the
; entry: the new version starts at login exactly as before.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.stellarinfomatica.axon"
  ${endIf}
!macroend
