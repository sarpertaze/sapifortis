!define SAPIFORTIS_PROGID "SapifortisBrowser.URL"
!define SAPIFORTIS_HTML "SapifortisBrowser.HTML"
!define SAPIFORTIS_CLIENT "Software\Clients\StartMenuInternet\SapifortisBrowser"
!define SAPIFORTIS_CAPABILITIES "${SAPIFORTIS_CLIENT}\Capabilities"
!define MUI_BGCOLOR "1C1635"
!define MUI_TEXTCOLOR "E8E5FA"

; SAPIFORTIS_ORBIT_BEGIN
!ifndef SAPIFORTIS_ORBIT_SOURCE
  !ifdef PROJECT_DIR
    !define SAPIFORTIS_ORBIT_SOURCE "${PROJECT_DIR}\assets\branding\nsis-orbit-frames.bmp"
  !else
    !define SAPIFORTIS_ORBIT_SOURCE "${__FILEDIR__}\..\assets\branding\nsis-orbit-frames.bmp"
  !endif
!endif

!define SAPIFORTIS_ORBIT_FRAME_WIDTH 288
!define SAPIFORTIS_ORBIT_FRAME_HEIGHT 104
!define SAPIFORTIS_ORBIT_FRAME_COUNT 42
!define SAPIFORTIS_ORBIT_INTERVAL_MS 67

Var SapifortisOrbitControl
Var SapifortisOrbitSprite
Var SapifortisOrbitBitmap
Var SapifortisOrbitSourceDC
Var SapifortisOrbitTargetDC
Var SapifortisOrbitWidth
Var SapifortisOrbitHeight
Var SapifortisOrbitFrame
Var SapifortisOrbitTimer
Var SapifortisOrbitBodyFits

!macro SapifortisOrbitFunctions PREFIX
  Function ${PREFIX}SapifortisOrbitReserveSpace
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9
    StrCpy $SapifortisOrbitBodyFits 0
    StrCpy $1 0

    ; Pinned MUI2 creates the image, heading and body as the first three nsDialogs controls.
    System::Call 'user32::GetParent(p $SapifortisOrbitControl) p.r0'
    GetDlgItem $0 $0 1202
    StrCmp $0 0 orbit_space_done
    System::Call '*(i 0, i 0, i 0, i 0) p.r1'
    StrCmp $1 0 orbit_space_done
    System::Call 'user32::GetWindowRect(p r0, p r1) i.r9'
    StrCmp $9 0 orbit_space_done
    System::Call '*$1(i.r2, i.r3, i.r4, i.r5)'
    System::Call 'user32::GetWindowRect(p $SapifortisOrbitControl, p r1) i.r9'
    StrCmp $9 0 orbit_space_done
    System::Call '*$1(i, i.r6, i, i)'
    IntOp $6 $6 - $3
    IntOp $6 $6 - 4
    IntOp $5 $5 - $3
    ${If} $6 >= $5
      StrCpy $SapifortisOrbitBodyFits 1
      Goto orbit_space_done
    ${EndIf}
    ${If} $6 <= 0
      Goto orbit_space_done
    ${EndIf}

    ; Measure the full localized text with its own font before trimming the unused bounds.
    IntOp $2 $4 - $2
    System::Call '*$1(i 0, i 0, i r2, i 0)'
    System::Call 'user32::GetWindowTextW(p r0, w .r9, i 1024)'
    System::Call 'user32::GetDC(p r0) p.r7'
    StrCmp $7 0 orbit_space_done
    SendMessage $0 ${WM_GETFONT} 0 0 $8
    System::Call 'gdi32::SelectObject(p r7, p r8) p.r8'
    System::Call 'user32::DrawTextW(p r7, w r9, i -1, p r1, i 0xC10) i.r5'
    ${If} $8 != 0
      System::Call 'gdi32::SelectObject(p r7, p r8)'
    ${EndIf}
    System::Call 'user32::ReleaseDC(p r0, p r7)'
    IntOp $5 $5 + 2
    ${If} $5 <= $6
      System::Call 'user32::SetWindowPos(p r0, p 0, i 0, i 0, i r2, i r6, i 0x16) i.s'
      Pop $SapifortisOrbitBodyFits
    ${EndIf}

  orbit_space_done:
    ${If} $1 != 0
      System::Free $1
    ${EndIf}
    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function ${PREFIX}SapifortisOrbitPaint
    Push $0
    Push $1
    System::Call 'gdi32::SelectObject(p $SapifortisOrbitTargetDC, p $SapifortisOrbitBitmap) p.r1'
    ${If} $1 == 0
      Goto orbit_paint_done
    ${EndIf}
    IntOp $0 $SapifortisOrbitFrame * ${SAPIFORTIS_ORBIT_FRAME_HEIGHT}
    System::Call 'gdi32::StretchBlt(p $SapifortisOrbitTargetDC, i 0, i 0, i $SapifortisOrbitWidth, i $SapifortisOrbitHeight, p $SapifortisOrbitSourceDC, i 0, i r0, i ${SAPIFORTIS_ORBIT_FRAME_WIDTH}, i ${SAPIFORTIS_ORBIT_FRAME_HEIGHT}, i 0x00CC0020) i.r0'
    System::Call 'gdi32::SelectObject(p $SapifortisOrbitTargetDC, p r1)'
    ${If} $0 != 0
      System::Call 'user32::InvalidateRect(p $SapifortisOrbitControl, p 0, i 0)'
    ${EndIf}
  orbit_paint_done:
    Pop $1
    Pop $0
  FunctionEnd

  Function ${PREFIX}SapifortisOrbitTick
    Push $0
    Push $1
    System::Call 'user32::IsIconic(p $HWNDPARENT) i.r0'
    System::Call 'user32::IsWindowVisible(p $HWNDPARENT) i.r1'
    ${If} $0 != 0
    ${OrIf} $1 == 0
      Goto orbit_tick_done
    ${EndIf}

    ${If} ${IsHighContrastModeActive}
      ShowWindow $SapifortisOrbitControl ${SW_HIDE}
      ${NSD_KillTimer} ${PREFIX}SapifortisOrbitTick
      StrCpy $SapifortisOrbitTimer 0
      Goto orbit_tick_done
    ${EndIf}

    System::Call 'user32::SystemParametersInfoW(i 0x1042, i 0, *i 0.r1, i 0) i.r0'
    ${If} $0 == 0
    ${OrIf} $1 == 0
      StrCpy $SapifortisOrbitFrame 0
      Call ${PREFIX}SapifortisOrbitPaint
      ${NSD_KillTimer} ${PREFIX}SapifortisOrbitTick
      StrCpy $SapifortisOrbitTimer 0
      Goto orbit_tick_done
    ${EndIf}

    IntOp $SapifortisOrbitFrame $SapifortisOrbitFrame + 1
    IntOp $SapifortisOrbitFrame $SapifortisOrbitFrame % ${SAPIFORTIS_ORBIT_FRAME_COUNT}
    Call ${PREFIX}SapifortisOrbitPaint

  orbit_tick_done:
    Pop $1
    Pop $0
  FunctionEnd

  Function ${PREFIX}SapifortisOrbitStop
    Push $0
    ; Windows removes the timer when the nsDialogs page is destroyed.
    ${If} $SapifortisOrbitControl != 0
      System::Call 'user32::IsWindow(p $SapifortisOrbitControl) i.r0'
      ${If} $0 != 0
        ${If} $SapifortisOrbitTimer == 1
          ${NSD_KillTimer} ${PREFIX}SapifortisOrbitTick
        ${EndIf}
        SendMessage $SapifortisOrbitControl ${STM_SETIMAGE} ${IMAGE_BITMAP} 0
        System::Call 'user32::DestroyWindow(p $SapifortisOrbitControl)'
      ${EndIf}
      StrCpy $SapifortisOrbitControl 0
    ${EndIf}
    StrCpy $SapifortisOrbitTimer 0
    ${If} $SapifortisOrbitTargetDC != 0
      System::Call 'gdi32::DeleteDC(p $SapifortisOrbitTargetDC)'
      StrCpy $SapifortisOrbitTargetDC 0
    ${EndIf}
    ${If} $SapifortisOrbitSourceDC != 0
      System::Call 'gdi32::DeleteDC(p $SapifortisOrbitSourceDC)'
      StrCpy $SapifortisOrbitSourceDC 0
    ${EndIf}
    ${If} $SapifortisOrbitBitmap != 0
      System::Call 'gdi32::DeleteObject(p $SapifortisOrbitBitmap)'
      StrCpy $SapifortisOrbitBitmap 0
    ${EndIf}
    ${If} $SapifortisOrbitSprite != 0
      System::Call 'gdi32::DeleteObject(p $SapifortisOrbitSprite)'
      StrCpy $SapifortisOrbitSprite 0
    ${EndIf}
    Pop $0
  FunctionEnd

  Function ${PREFIX}SapifortisOrbitShow
    Push $0
    Push $1
    Push $2
    Push $3
    StrCpy $SapifortisOrbitControl 0
    StrCpy $SapifortisOrbitSprite 0
    StrCpy $SapifortisOrbitBitmap 0
    StrCpy $SapifortisOrbitSourceDC 0
    StrCpy $SapifortisOrbitTargetDC 0
    StrCpy $SapifortisOrbitTimer 0

    ${If} ${Silent}
    ${OrIf} ${IsHighContrastModeActive}
      Goto orbit_show_done
    ${EndIf}

    InitPluginsDir
    IfFileExists "$PLUGINSDIR\sapifortis-orbit.bmp" orbit_file_ready
    File "/oname=$PLUGINSDIR\sapifortis-orbit.bmp" "${SAPIFORTIS_ORBIT_SOURCE}"

  orbit_file_ready:
    System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\sapifortis-orbit.bmp", i 0, i 0, i 0, i 0x2010) p.s'
    Pop $SapifortisOrbitSprite
    StrCmp $SapifortisOrbitSprite 0 orbit_show_failed

    ; Keep the animation within the unused lower right of the full-window pages.
    nsDialogs::CreateControl "STATIC" "${WS_CHILD}|${WS_VISIBLE}|${WS_CLIPSIBLINGS}|${SS_BITMAP}|${SS_CENTERIMAGE}" 0 120u 145u 195u 41u ""
    Pop $SapifortisOrbitControl
    ${If} $SapifortisOrbitControl == "error"
    ${OrIf} $SapifortisOrbitControl == 0
      StrCpy $SapifortisOrbitControl 0
      Goto orbit_show_failed
    ${EndIf}
    Call ${PREFIX}SapifortisOrbitReserveSpace
    StrCmp $SapifortisOrbitBodyFits 0 orbit_show_failed
    System::Call 'user32::SetWindowPos(p $SapifortisOrbitControl, p 0, i 0, i 0, i 0, i 0, i 0x13)'
    SetCtlColors $SapifortisOrbitControl "" "${MUI_BGCOLOR}"
    System::Call '*(i 0, i 0, i 0, i 0) p.r0'
    StrCmp $0 0 orbit_show_failed
    System::Call 'user32::GetClientRect(p $SapifortisOrbitControl, p r0) i.r1'
    System::Call '*$0(i, i, i.r2, i.r3)'
    System::Free $0
    ${If} $1 == 0
    ${OrIf} $2 < 80
    ${OrIf} $3 < 30
      Goto orbit_show_failed
    ${EndIf}

    ; Fit the source aspect ratio inside the DPI-scaled dialog rectangle.
    IntOp $SapifortisOrbitHeight $2 * ${SAPIFORTIS_ORBIT_FRAME_HEIGHT}
    IntOp $SapifortisOrbitHeight $SapifortisOrbitHeight / ${SAPIFORTIS_ORBIT_FRAME_WIDTH}
    ${If} $SapifortisOrbitHeight > $3
      StrCpy $SapifortisOrbitHeight $3
    ${EndIf}
    IntOp $SapifortisOrbitWidth $SapifortisOrbitHeight * ${SAPIFORTIS_ORBIT_FRAME_WIDTH}
    IntOp $SapifortisOrbitWidth $SapifortisOrbitWidth / ${SAPIFORTIS_ORBIT_FRAME_HEIGHT}

    System::Call 'user32::GetDC(p $SapifortisOrbitControl) p.r0'
    StrCmp $0 0 orbit_show_failed
    System::Call 'gdi32::CreateCompatibleDC(p r0) p.s'
    Pop $SapifortisOrbitSourceDC
    System::Call 'gdi32::CreateCompatibleDC(p r0) p.s'
    Pop $SapifortisOrbitTargetDC
    System::Call 'gdi32::CreateCompatibleBitmap(p r0, i $SapifortisOrbitWidth, i $SapifortisOrbitHeight) p.s'
    Pop $SapifortisOrbitBitmap
    System::Call 'user32::ReleaseDC(p $SapifortisOrbitControl, p r0)'
    ${If} $SapifortisOrbitSourceDC == 0
    ${OrIf} $SapifortisOrbitTargetDC == 0
    ${OrIf} $SapifortisOrbitBitmap == 0
      Goto orbit_show_failed
    ${EndIf}
    System::Call 'gdi32::SelectObject(p $SapifortisOrbitSourceDC, p $SapifortisOrbitSprite) p.r0'
    StrCmp $0 0 orbit_show_failed
    System::Call 'gdi32::SetStretchBltMode(p $SapifortisOrbitTargetDC, i 4)'
    System::Call 'gdi32::SetBrushOrgEx(p $SapifortisOrbitTargetDC, i 0, i 0, p 0)'

    StrCpy $SapifortisOrbitFrame 0
    Call ${PREFIX}SapifortisOrbitPaint
    SendMessage $SapifortisOrbitControl ${STM_SETIMAGE} ${IMAGE_BITMAP} $SapifortisOrbitBitmap
    System::Call 'user32::SystemParametersInfoW(i 0x1042, i 0, *i 0.r1, i 0) i.r0'
    ${If} $0 != 0
    ${AndIf} $1 != 0
      ${NSD_CreateTimer} ${PREFIX}SapifortisOrbitTick ${SAPIFORTIS_ORBIT_INTERVAL_MS}
      StrCpy $SapifortisOrbitTimer 1
    ${EndIf}
    Goto orbit_show_done

  orbit_show_failed:
    Call ${PREFIX}SapifortisOrbitStop
  orbit_show_done:
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd
!macroend

!macro SapifortisOrbitPageHooks PREFIX
  !ifndef SAPIFORTIS_ORBIT_FUNCTIONS_${PREFIX}
    !define SAPIFORTIS_ORBIT_FUNCTIONS_${PREFIX}
    !insertmacro SapifortisOrbitFunctions "${PREFIX}"
  !endif
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW "${PREFIX}SapifortisOrbitShow"
  !define MUI_PAGE_CUSTOMFUNCTION_DESTROYED "${PREFIX}SapifortisOrbitStop"
!macroend
; SAPIFORTIS_ORBIT_END

!macro customInstall
  ${IfNot} ${Silent}
    StrCpy $1 "en-US"
    ${If} $LANGUAGE == 1055
      StrCpy $1 "tr"
    ${ElseIf} $LANGUAGE == 1053
      StrCpy $1 "sv"
    ${EndIf}
    ClearErrors
    FileOpen $0 "$INSTDIR\resources\initial-locale.txt" w
    ${IfNot} ${Errors}
      FileWrite $0 "$1"
      FileClose $0
    ${EndIf}
  ${EndIf}
  SetRegView 64
  WriteRegStr HKLM "${SAPIFORTIS_CLIENT}" "" "Sapifortis Browser"
  WriteRegStr HKLM "${SAPIFORTIS_CLIENT}\DefaultIcon" "" '$\"$INSTDIR\Sapifortis.exe$\",0'
  WriteRegStr HKLM "${SAPIFORTIS_CLIENT}\shell\open\command" "" '$\"$INSTDIR\Sapifortis.exe$\"'
  WriteRegStr HKLM "${SAPIFORTIS_CAPABILITIES}" "ApplicationName" "Sapifortis Browser"
  WriteRegStr HKLM "${SAPIFORTIS_CAPABILITIES}" "ApplicationDescription" "Sapifortis Browser"
  WriteRegStr HKLM "${SAPIFORTIS_CAPABILITIES}" "ApplicationIcon" '$\"$INSTDIR\Sapifortis.exe$\",0'
  WriteRegStr HKLM "${SAPIFORTIS_CAPABILITIES}\URLAssociations" "http" "${SAPIFORTIS_PROGID}"
  WriteRegStr HKLM "${SAPIFORTIS_CAPABILITIES}\URLAssociations" "https" "${SAPIFORTIS_PROGID}"
  ; Advertise HTML support without changing the user's default application.
  WriteRegStr HKLM "${SAPIFORTIS_CAPABILITIES}\FileAssociations" ".html" "${SAPIFORTIS_HTML}"
  WriteRegStr HKLM "${SAPIFORTIS_CAPABILITIES}\FileAssociations" ".htm" "${SAPIFORTIS_HTML}"
  WriteRegStr HKLM "Software\Classes\${SAPIFORTIS_HTML}" "" "Sapifortis HTML"
  WriteRegStr HKLM "Software\Classes\${SAPIFORTIS_HTML}\DefaultIcon" "" '$\"$INSTDIR\Sapifortis.exe$\",0'
  WriteRegStr HKLM "Software\Classes\${SAPIFORTIS_HTML}\shell\open\command" "" '$\"$INSTDIR\Sapifortis.exe$\" $\"--open=%1$\"'
  WriteRegStr HKLM "Software\Classes\.html\OpenWithProgids" "${SAPIFORTIS_HTML}" ""
  WriteRegStr HKLM "Software\Classes\.htm\OpenWithProgids" "${SAPIFORTIS_HTML}" ""
  WriteRegStr HKLM "Software\RegisteredApplications" "Sapifortis Browser" "${SAPIFORTIS_CAPABILITIES}"
  WriteRegStr HKLM "Software\Classes\${SAPIFORTIS_PROGID}" "" "Sapifortis Browser URL"
  WriteRegStr HKLM "Software\Classes\${SAPIFORTIS_PROGID}" "URL Protocol" ""
  WriteRegStr HKLM "Software\Classes\${SAPIFORTIS_PROGID}\DefaultIcon" "" '$\"$INSTDIR\Sapifortis.exe$\",0'
  WriteRegStr HKLM "Software\Classes\${SAPIFORTIS_PROGID}\shell\open\command" "" '$\"$INSTDIR\Sapifortis.exe$\" $\"--open=%1$\"'
  System::Call 'shell32::SHChangeNotify(i 0x8000000, i 0, p 0, p 0)'
!macroend

!macro customUnInit
  ClearErrors
  FileOpen $0 "$INSTDIR\resources\initial-locale.txt" r
  ${IfNot} ${Errors}
    FileRead $0 $1
    FileClose $0
    ${If} $1 == "tr"
      StrCpy $LANGUAGE 1055
    ${ElseIf} $1 == "sv"
      StrCpy $LANGUAGE 1053
    ${ElseIf} $1 == "en-US"
      StrCpy $LANGUAGE 1033
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  SetRegView 64
  ReadRegStr $0 HKLM "Software\Classes\${SAPIFORTIS_HTML}\shell\open\command" ""
  ${If} $0 == '$\"$INSTDIR\Sapifortis.exe$\" $\"--open=%1$\"'
    DeleteRegValue HKLM "Software\Classes\.html\OpenWithProgids" "${SAPIFORTIS_HTML}"
    DeleteRegValue HKLM "Software\Classes\.htm\OpenWithProgids" "${SAPIFORTIS_HTML}"
    DeleteRegKey HKLM "Software\Classes\${SAPIFORTIS_HTML}"
  ${EndIf}
  ReadRegStr $0 HKLM "Software\Classes\${SAPIFORTIS_PROGID}\shell\open\command" ""
  ${If} $0 == '$\"$INSTDIR\Sapifortis.exe$\" $\"--open=%1$\"'
    DeleteRegKey HKLM "Software\Classes\${SAPIFORTIS_PROGID}"
    DeleteRegKey HKLM "${SAPIFORTIS_CLIENT}"
    DeleteRegValue HKLM "Software\RegisteredApplications" "Sapifortis Browser"
    System::Call 'shell32::SHChangeNotify(i 0x8000000, i 0, p 0, p 0)'
  ${EndIf}
  ${IfNot} ${isUpdated}
    SetShellVarContext all
    ReadRegStr $0 HKLM "Software\SapifortisBrowser" "DesktopShortcutOwner"
    ${If} $0 == "$INSTDIR\Sapifortis.exe"
      Delete "$DESKTOP\Sapifortis Browser.lnk"
      DeleteRegValue HKLM "Software\SapifortisBrowser" "DesktopShortcutOwner"
      DeleteRegKey /ifempty HKLM "Software\SapifortisBrowser"
    ${EndIf}
  ${EndIf}
!macroend

LangString SapifortisSetupTitle 1033 "Install Sapifortis"
LangString SapifortisSetupTitle 1055 "Sapifortis'i kur"
LangString SapifortisSetupTitle 1053 "Installera Sapifortis"
LangString SapifortisSetupText 1033 "You can use Sapifortis in English, Turkish, or Swedish. Setup works without an internet connection.$\r$\n$\r$\nLocal AI models can be added later."
LangString SapifortisSetupText 1055 "Sapifortis'i Türkçe, İngilizce veya İsveççe kullanabilirsiniz. Kurulum internet bağlantısı olmadan çalışır.$\r$\n$\r$\nYerel yapay zekâ modellerini daha sonra ekleyebilirsiniz."
LangString SapifortisSetupText 1053 "Använd Sapifortis på svenska, engelska eller turkiska. Installationen fungerar utan internetanslutning.$\r$\n$\r$\nLokala AI-modeller kan läggas till senare."
LangString SapifortisFinishTitle 1033 "Sapifortis is ready"
LangString SapifortisFinishTitle 1055 "Sapifortis hazır"
LangString SapifortisFinishTitle 1053 "Sapifortis är redo"
LangString SapifortisFinishText 1033 "Setup is complete. Choose any options you want to apply when you finish."
LangString SapifortisFinishText 1055 "Kurulum tamamlandı. Bitirirken uygulamak istediğiniz seçenekleri işaretleyin."
LangString SapifortisFinishText 1053 "Installationen är klar. Välj de alternativ du vill använda när du slutför den."
LangString SapifortisLaunch 1033 "Launch Sapifortis Browser"
LangString SapifortisLaunch 1055 "Sapifortis Browser'ı başlat"
LangString SapifortisLaunch 1053 "Starta Sapifortis Browser"
LangString SapifortisDesktop 1033 "Create a desktop shortcut"
LangString SapifortisDesktop 1055 "Masaüstü kısayolu oluştur"
LangString SapifortisDesktop 1053 "Skapa en genväg på skrivbordet"
LangString SapifortisShortcutError 1033 "Sapifortis could not create the desktop shortcut."
LangString SapifortisShortcutError 1055 "Masaüstü kısayolu oluşturulamadı."
LangString SapifortisShortcutError 1053 "Det gick inte att skapa genvägen på skrivbordet."
LangString SapifortisUninstallTitle 1033 "Uninstall Sapifortis"
LangString SapifortisUninstallTitle 1055 "Sapifortis'i kaldır"
LangString SapifortisUninstallTitle 1053 "Avinstallera Sapifortis"
LangString SapifortisUninstallText 1033 "This removes application files and Sapifortis shortcuts. Your browser profile, bookmarks, settings, and local AI models will stay on this computer."
LangString SapifortisUninstallText 1055 "Uygulama dosyaları ve Sapifortis kısayolları kaldırılır. Tarayıcı profiliniz, yer imleriniz, ayarlarınız ve yerel yapay zekâ modelleriniz bu bilgisayarda kalır."
LangString SapifortisUninstallText 1053 "Programfiler och genvägar för Sapifortis tas bort. Profilen, bokmärkena, inställningarna och de lokala AI-modellerna behålls på datorn."

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "$(SapifortisSetupTitle)"
  !define MUI_WELCOMEPAGE_TEXT "$(SapifortisSetupText)"
  !insertmacro SapifortisOrbitPageHooks ""
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customFinishPage
  Function SapifortisStartBrowser
    StrCpy $1 "--locale=en-US"
    ${If} $LANGUAGE == 1055
      StrCpy $1 "--locale=tr"
    ${ElseIf} $LANGUAGE == 1053
      StrCpy $1 "--locale=sv"
    ${EndIf}
    ${StdUtils.ExecShellAsUser} $0 "$INSTDIR\Sapifortis.exe" "open" "$1"
  FunctionEnd

  Function SapifortisCreateDesktopShortcut
    SetShellVarContext all
    IfFileExists "$DESKTOP\Sapifortis Browser.lnk" shortcut_done
    ClearErrors
    CreateShortCut "$DESKTOP\Sapifortis Browser.lnk" "$INSTDIR\Sapifortis.exe"
    IfErrors shortcut_error
    SetRegView 64
    WriteRegStr HKLM "Software\SapifortisBrowser" "DesktopShortcutOwner" "$INSTDIR\Sapifortis.exe"
    Goto shortcut_done
  shortcut_error:
    MessageBox MB_ICONEXCLAMATION|MB_OK "$(SapifortisShortcutError)"
  shortcut_done:
  FunctionEnd

  !define MUI_FINISHPAGE_TITLE "$(SapifortisFinishTitle)"
  !define MUI_FINISHPAGE_TEXT "$(SapifortisFinishText)"
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION SapifortisStartBrowser
  !define MUI_FINISHPAGE_RUN_TEXT "$(SapifortisLaunch)"
  !define MUI_FINISHPAGE_RUN_NOTCHECKED
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION SapifortisCreateDesktopShortcut
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "$(SapifortisDesktop)"
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !insertmacro SapifortisOrbitPageHooks ""
  !define MUI_FORCECLASSICCONTROLS
  !insertmacro MUI_PAGE_FINISH
  !undef MUI_FORCECLASSICCONTROLS
!macroend

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "$(SapifortisUninstallTitle)"
  !define MUI_WELCOMEPAGE_TEXT "$(SapifortisUninstallText)"
  !insertmacro SapifortisOrbitPageHooks "un."
  !insertmacro MUI_UNPAGE_WELCOME
!macroend

!macro customUninstallPage
  !insertmacro SapifortisOrbitPageHooks "un."
!macroend
