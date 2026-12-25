!macro customInstall
  ; The program keeps its path in every version, and for a path that it knows Explorer goes on showing the icon it has
  ; stored: after an update over 3.0.0 the one of LX Music. An icon file of its own shows the new icon at once.
  ; When the icon changes again, change the name of this file as well.
  ${If} ${FileExists} "$newDesktopLink"
    File "/oname=$INSTDIR\resources\nyatune.ico" "${BUILD_RESOURCES_DIR}\icons\icon.ico"
    CreateShortCut "$newDesktopLink" "$appExe" "" "$INSTDIR\resources\nyatune.ico" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${EndIf}
!macroend
