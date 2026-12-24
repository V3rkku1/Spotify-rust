; Spotify shortcuts that open Kaiku get their original target back.
!macro NSIS_HOOK_PREUNINSTALL
  ExecWait '"$INSTDIR\kaiku.exe" --give-back'
!macroend
