; English (1033), Turkish (1055), Swedish (1053) match package.json.
!include TextFunc.nsh
!define SAPIFORTIS_SHORTCUT_KEY "Software\Sapifortis Browser\InstallerOptions"
!define SAPIFORTIS_WIZARD_ASSETS "${__FILEDIR__}"
!addplugindir /x86-unicode "${SAPIFORTIS_ORBIT_PLUGIN_DIR}"
!define MUI_BGCOLOR "1C1635"
!define MUI_TEXTCOLOR "FFFFFF"
BrandingText " "

!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_GUIINIT SapifortisMidnightUi
  !define MUI_CUSTOMFUNCTION_ABORT SapifortisUserAbort
  Var SapifortisFinished
  Function SapifortisMidnightUi
    SapifortisOrbit::Midnight /NOUNLOAD
  FunctionEnd

  Function SapifortisUserAbort
    StrCmp $SapifortisFinished "1" 0 +2
      SetErrorLevel 0
  FunctionEnd
!endif

!macro customHeader
  ShowInstDetails show
  LangString SapifortisSetupTitle 1033 "Install Sapifortis"
  LangString SapifortisSetupTitle 1055 "Sapifortis’i kur"
  LangString SapifortisSetupTitle 1053 "Installera Sapifortis"
  LangString SapifortisSetupText 1033 "Use the browser in English, Turkish, or Swedish. You can complete setup without an internet connection.$\r$\n$\r$\nInstall location$\r$\n$INSTDIR$\r$\n$\r$\nLocal AI is optional. You can start browsing without downloading a model and add models later."
  LangString SapifortisSetupText 1055 "Tarayıcıyı İngilizce, Türkçe veya İsveççe kullanabilirsin. Kurulumu internet bağlantısı olmadan tamamlayabilirsin.$\r$\n$\r$\nKurulum konumu$\r$\n$INSTDIR$\r$\n$\r$\nYerel yapay zekâ isteğe bağlı. Model indirmeden başlayabilir ve daha sonra model ekleyebilirsin."
  LangString SapifortisSetupText 1053 "Du kan använda webbläsaren på engelska, turkiska eller svenska. Du kan slutföra installationen utan internetanslutning.$\r$\n$\r$\nInstallationsplats$\r$\n$INSTDIR$\r$\n$\r$\nLokal AI är valfri. Du kan börja surfa utan att hämta en modell och lägga till modeller senare."
  LangString SapifortisInstallButton 1033 "Install"
  LangString SapifortisInstallButton 1055 "Kur"
  LangString SapifortisInstallButton 1053 "Installera"
  LangString SapifortisFinishTitle 1033 "Sapifortis is ready"
  LangString SapifortisFinishTitle 1055 "Sapifortis hazır"
  LangString SapifortisFinishTitle 1053 "Sapifortis är redo"
  LangString SapifortisFinishText 1033 "Setup is complete. Choose any options you want to apply when you finish."
  LangString SapifortisFinishText 1055 "Kurulum tamamlandı. Bitirdiğinde uygulanmasını istediğin seçenekleri işaretle."
  LangString SapifortisFinishText 1053 "Installationen är klar. Välj de alternativ du vill använda när du slutför den."
  LangString SapifortisFinishClose 1033 "Close"
  LangString SapifortisFinishClose 1055 "Kapat"
  LangString SapifortisFinishClose 1053 "Stäng"
  LangString SapifortisLaunchOption 1033 "Launch Sapifortis Browser"
  LangString SapifortisLaunchOption 1055 "Sapifortis Browser’ı başlat"
  LangString SapifortisLaunchOption 1053 "Starta Sapifortis Browser"
  LangString SapifortisShortcutOption 1033 "Create a desktop shortcut"
  LangString SapifortisShortcutOption 1055 "Masaüstü kısayolu oluştur"
  LangString SapifortisShortcutOption 1053 "Skapa genväg på skrivbordet"
  LangString SapifortisShortcutUnavailable 1033 "Sapifortis could not create the desktop shortcut."
  LangString SapifortisShortcutUnavailable 1055 "Sapifortis masaüstü kısayolunu oluşturamadı."
  LangString SapifortisShortcutUnavailable 1053 "Det gick inte att skapa en genväg till Sapifortis på skrivbordet."
  LangString SapifortisProgressTitle 1033 "Installing files"
  LangString SapifortisProgressTitle 1055 "Dosyalar kuruluyor"
  LangString SapifortisProgressTitle 1053 "Installerar filer"
  LangString SapifortisProgressSubtitle 1033 "Keep setup open while files are written."
  LangString SapifortisProgressSubtitle 1055 "Dosya yazımı bitene kadar bekleyin."
  LangString SapifortisProgressSubtitle 1053 "Låt fönstret vara öppet medan filer skrivs."
  LangString SapifortisProgressDestination 1033 "Destination: $INSTDIR"
  LangString SapifortisProgressDestination 1055 "Kurulum konumu: $INSTDIR"
  LangString SapifortisProgressDestination 1053 "Installationsplats: $INSTDIR"
  LangString SapifortisPresentFiles 1033 "Installed files available at the destination:"
  LangString SapifortisPresentFiles 1055 "Kurulum konumundaki dosyalar:"
  LangString SapifortisPresentFiles 1053 "Installerade filer på installationsplatsen:"
  LangString SapifortisLanguageTitle 1033 "Language packs"
  LangString SapifortisLanguageTitle 1055 "Dil paketleri"
  LangString SapifortisLanguageTitle 1053 "Språkpaket"
  LangString SapifortisLanguageSubtitle 1033 "Review the offline display languages in this installer."
  LangString SapifortisLanguageSubtitle 1055 "Bu kurulumdaki çevrimdışı arayüz dillerini incele."
  LangString SapifortisLanguageSubtitle 1053 "Visa vilka gränssnittsspråk som finns i installationsprogrammet."
  LangString SapifortisCoreLanguages 1033 "Included in every edition"
  LangString SapifortisCoreLanguages 1055 "Tüm sürümlerde bulunan diller"
  LangString SapifortisCoreLanguages 1053 "Ingår i alla utgåvor"
  LangString SapifortisOptionalList 1033 "German, French, Spanish, Brazilian Portuguese, Russian, Arabic, Simplified Chinese"
  LangString SapifortisOptionalList 1055 "Almanca, Fransızca, İspanyolca, Brezilya Portekizcesi, Rusça, Arapça, Basitleştirilmiş Çince"
  LangString SapifortisOptionalList 1053 "Tyska, franska, spanska, brasiliansk portugisiska, ryska, arabiska, förenklad kinesiska"
!ifdef SAPIFORTIS_FULL_DISTRIBUTION
  LangString SapifortisOptionalLanguages 1033 "Seven additional packs included"
  LangString SapifortisOptionalLanguages 1055 "Yedi ek dil paketi kurulumda var"
  LangString SapifortisOptionalLanguages 1053 "Sju ytterligare paket ingår"
  LangString SapifortisOptionalInfo 1033 "The seven packs are available offline after setup. Some interface text falls back to English."
  LangString SapifortisOptionalInfo 1055 "Yedi paket kurulumdan sonra çevrimdışı kullanılabilir. Bazı arayüz metinleri İngilizce gösterilir."
  LangString SapifortisOptionalInfo 1053 "De sju paketen kan användas utan internet efter installationen. Vissa gränssnittstexter visas på engelska."
!else
  LangString SapifortisOptionalLanguages 1033 "Seven optional packs"
  LangString SapifortisOptionalLanguages 1055 "Yedi isteğe bağlı dil paketi"
  LangString SapifortisOptionalLanguages 1053 "Sju valfria språkpaket"
  LangString SapifortisOptionalInfo 1033 "This installer includes the three core languages. Signed optional downloads are currently unavailable."
  LangString SapifortisOptionalInfo 1055 "Bu kurulum üç temel dili içerir. İmzalı isteğe bağlı paketler şu anda indirilemiyor."
  LangString SapifortisOptionalInfo 1053 "Det här installationsprogrammet innehåller de tre grundspråken. Signerade valfria paket kan för närvarande inte hämtas."
!endif

  LangString SapifortisUninstallTitle 1033 "Uninstall Sapifortis"
  LangString SapifortisUninstallTitle 1055 "Sapifortis’i kaldır"
  LangString SapifortisUninstallTitle 1053 "Avinstallera Sapifortis"
  LangString SapifortisUninstallText 1033 "Close all Sapifortis windows before continuing.$\r$\n$\r$\nThis removes application files and Sapifortis shortcuts.$\r$\n$\r$\nYour browser profile will stay on this computer. Your bookmarks, settings, and downloaded local AI models will be kept."
  LangString SapifortisUninstallText 1055 "Devam etmeden önce tüm Sapifortis pencerelerini kapat.$\r$\n$\r$\nUygulama dosyaları ve Sapifortis kısayolları kaldırılacak.$\r$\n$\r$\nTarayıcı profilin bu bilgisayarda kalacak. Yer imlerin, ayarların ve indirdiğin yerel yapay zekâ modelleri korunacak."
  LangString SapifortisUninstallText 1053 "Stäng alla Sapifortis-fönster innan du fortsätter.$\r$\n$\r$\nProgramfiler och genvägar till Sapifortis tas bort.$\r$\n$\r$\nDin webbläsarprofil finns kvar. Bokmärken, inställningar och hämtade lokala AI-modeller sparas på datorn."
  LangString SapifortisUninstallButton 1033 "Uninstall"
  LangString SapifortisUninstallButton 1055 "Kaldır"
  LangString SapifortisUninstallButton 1053 "Avinstallera"
!macroend

!macro customFiles_x64
  ${IfNot} ${Silent}
    SetDetailsPrint both
    DetailPrint "$(SapifortisPresentFiles)"
!ifdef SAPIFORTIS_INSTALL_FILE_INVENTORY
    Push $R0
    Push $R1
    File /oname=$PLUGINSDIR\sapifortis-payload-files.txt "${SAPIFORTIS_INSTALL_FILE_INVENTORY}"
    FileOpen $R0 "$PLUGINSDIR\sapifortis-payload-files.txt" r
    IfErrors SapifortisConfirmFilesDone
    SapifortisConfirmFilesRead:
      ClearErrors
      FileReadUTF16LE $R0 $R1
      IfErrors SapifortisConfirmFilesClose
      ${TrimNewLines} $R1 $R1
      IfFileExists "$INSTDIR\$R1" 0 SapifortisConfirmFilesRead
      DetailPrint "$R1"
      Goto SapifortisConfirmFilesRead
    SapifortisConfirmFilesClose:
      FileClose $R0
    SapifortisConfirmFilesDone:
    Pop $R1
    Pop $R0
!else
    IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 +2
      DetailPrint "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    IfFileExists "$INSTDIR\resources\app.asar" 0 +2
      DetailPrint "$INSTDIR\resources\app.asar"
    IfFileExists "$INSTDIR\resources\sapifortis-core.node" 0 +2
      DetailPrint "$INSTDIR\resources\sapifortis-core.node"
    IfFileExists "$INSTDIR\resources\ai\sapifortis-ai.exe" 0 +2
      DetailPrint "$INSTDIR\resources\ai\sapifortis-ai.exe"
    IfFileExists "$INSTDIR\resources\licenses\components.tsv" 0 +2
      DetailPrint "$INSTDIR\resources\licenses\components.tsv"
!endif
  ${EndIf}
!macroend

!macro customFinishPage
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW SapifortisShowFinish
  !define MUI_FINISHPAGE_TITLE "$(SapifortisFinishTitle)"
  !define MUI_FINISHPAGE_TEXT "$(SapifortisFinishText)"
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "$(SapifortisLaunchOption)"
  !define MUI_FINISHPAGE_RUN_NOTCHECKED
  !define MUI_FINISHPAGE_RUN_FUNCTION SapifortisLaunch
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "$(SapifortisShortcutOption)"
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION SapifortisDesktopShortcut
  !insertmacro MUI_PAGE_FINISH

  Function SapifortisShowFinish
    StrCpy $SapifortisFinished "1"
    GetDlgItem $0 $HWNDPARENT 2
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(SapifortisFinishClose)"
    ; The MUI2 3.04 finish-cancel macro quits inside nsDialogs' message loop.
    EnableWindow $0 1
    System::Call 'USER32::GetSystemMenu(p$HWNDPARENT,i0)p.r0'
    System::Call 'USER32::EnableMenuItem(pr0,i0xF060,i0)'
    System::Call 'USER32::DrawMenuBar(p$HWNDPARENT)'
    Call SapifortisMidnightUi
  FunctionEnd

  Function SapifortisLaunch
!ifdef SAPIFORTIS_WIZARD_PREVIEW
    SetErrorLevel 42
!else
    ${If} ${isUpdated}
      StrCpy $1 "--updated"
    ${Else}
      StrCpy $1 ""
    ${EndIf}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
!endif
  FunctionEnd

  Function SapifortisDesktopShortcut
!ifdef SAPIFORTIS_WIZARD_PREVIEW
    SetErrorLevel 42
!else
    ${If} ${FileExists} "$newDesktopLink"
      ReadRegStr $0 SHELL_CONTEXT "${SAPIFORTIS_SHORTCUT_KEY}" "DesktopLink"
      ${If} $0 != "$newDesktopLink"
        MessageBox MB_OK|MB_ICONEXCLAMATION "$(SapifortisShortcutUnavailable)"
      ${EndIf}
      Return
    ${EndIf}
    ClearErrors
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(SapifortisShortcutUnavailable)"
      Return
    ${EndIf}
    WriteRegStr SHELL_CONTEXT "${SAPIFORTIS_SHORTCUT_KEY}" "DesktopLink" "$newDesktopLink"
    ${If} ${Errors}
      Delete "$newDesktopLink"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(SapifortisShortcutUnavailable)"
      Return
    ${EndIf}
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    System::Call 'Shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!endif
  FunctionEnd
!macroend

!macro customUnInstall
!ifndef SAPIFORTIS_WIZARD_PREVIEW
  ${IfNot} ${isKeepShortcuts}
    ReadRegStr $0 SHELL_CONTEXT "${SAPIFORTIS_SHORTCUT_KEY}" "DesktopLink"
    ${If} $0 == "$oldDesktopLink"
    ${AndIf} $0 != ""
      WinShell::UninstShortcut "$oldDesktopLink"
      Delete "$oldDesktopLink"
      DeleteRegValue SHELL_CONTEXT "${SAPIFORTIS_SHORTCUT_KEY}" "DesktopLink"
      DeleteRegKey /ifempty SHELL_CONTEXT "${SAPIFORTIS_SHORTCUT_KEY}"
    ${EndIf}
  ${EndIf}
!endif
!macroend

!macro customWelcomePage
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW SapifortisMidnightUi
  !define MUI_WELCOMEPAGE_TITLE "$(SapifortisSetupTitle)"
  !define MUI_WELCOMEPAGE_TEXT "$(SapifortisSetupText)"
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customPageAfterChangeDir
  Page custom SapifortisShowLanguages "" "" /ENABLECANCEL

  Function SapifortisShowLanguages
    !insertmacro MUI_HEADER_TEXT "$(SapifortisLanguageTitle)" "$(SapifortisLanguageSubtitle)"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0u 5u 100% 13u "$(SapifortisCoreLanguages)"
    Pop $0
    ${NSD_CreateLabel} 0u 21u 100% 16u "English, Türkçe, Svenska"
    Pop $0
    ${NSD_CreateLabel} 0u 45u 100% 14u "$(SapifortisOptionalLanguages)"
    Pop $0
    ${NSD_CreateLabel} 0u 63u 100% 27u "$(SapifortisOptionalList)"
    Pop $0
    ${NSD_CreateLabel} 0u 97u 100% 30u "$(SapifortisOptionalInfo)"
    Pop $0
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 0x000C 0 "STR:$(SapifortisInstallButton)"
    Call SapifortisMidnightUi
    nsDialogs::Show
  FunctionEnd

  !insertmacro SapifortisInstallProgressPageHooks
!macroend

!macro SapifortisInstallProgressPageHooks
  !include "${SAPIFORTIS_WIZARD_ASSETS}\sapifortis-install-orbit.nsh"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW SapifortisShowInstallProgress
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE SapifortisHideInstallOrbit
  Function SapifortisShowInstallProgress
    !insertmacro MUI_HEADER_TEXT "$(SapifortisProgressTitle)" "$(SapifortisProgressSubtitle)"
    DetailPrint "$(SapifortisProgressDestination)"
    Call SapifortisMidnightUi
    Call SapifortisShowInstallOrbit
  FunctionEnd
!macroend

!macro customUnWelcomePage
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.SapifortisMidnightUi
  Function un.SapifortisMidnightUi
    SapifortisOrbit::Midnight /NOUNLOAD
  FunctionEnd

  !define MUI_WELCOMEPAGE_TITLE "$(SapifortisUninstallTitle)"
  !define MUI_WELCOMEPAGE_TEXT "$(SapifortisUninstallText)"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.SapifortisSetUninstallButton
  !insertmacro MUI_UNPAGE_WELCOME

  Function un.SapifortisSetUninstallButton
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 0x000C 0 "STR:$(SapifortisUninstallButton)"
    Call un.SapifortisMidnightUi
  FunctionEnd
!macroend
