; Display-only test. It extracts a small fixture into NSIS's disposable plugins
; directory and never performs a Sapifortis installation or changes registration.
Unicode true
RequestExecutionLevel user
Name "Sapifortis orbital progress fixture"
OutFile "${ORBIT_PREVIEW_EXE}"
InstallDir "$TEMP\Sapifortis test location (unused)"

!define SAPIFORTIS_WIZARD_PREVIEW
!define MUI_ICON "${ORBIT_PREVIEW_ASSETS}\sapifortis.ico"
!define MUI_UNICON "${ORBIT_PREVIEW_ASSETS}\sapifortis.ico"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "${ORBIT_PREVIEW_ASSETS}\nsis-header.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ORBIT_PREVIEW_ASSETS}\nsis-sidebar-install.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${ORBIT_PREVIEW_ASSETS}\nsis-sidebar-uninstall.bmp"
!include MUI2.nsh
!include FileFunc.nsh
!include /CHARSET=UTF8 "${ORBIT_PREVIEW_ASSETS}\sapifortis-wizard.nsh"

!ifdef SAPIFORTIS_PREVIEW_NAVIGATION
  !insertmacro customWelcomePage
  !insertmacro customPageAfterChangeDir
!else
  !insertmacro SapifortisInstallProgressPageHooks
!endif
!insertmacro MUI_PAGE_INSTFILES
!insertmacro customFinishPage
!ifdef ORBIT_PREVIEW_UNINSTALL_EXE
  !insertmacro customUnWelcomePage
  !insertmacro MUI_UNPAGE_INSTFILES
!endif
!insertmacro MUI_LANGUAGE English
!insertmacro MUI_LANGUAGE Turkish
!insertmacro MUI_LANGUAGE Swedish
!insertmacro customHeader

Function .onInit
  ${GetParameters} $0
!ifdef ORBIT_PREVIEW_UNINSTALL_EXE
  ${GetOptions} $0 "/EXTRACT" $1
  ${IfNot} ${Errors}
    WriteUninstaller "${ORBIT_PREVIEW_UNINSTALL_EXE}"
    Quit
  ${EndIf}
!endif
  ${GetOptions} $0 "/LANG=" $1
  StrCpy $LANGUAGE $1
FunctionEnd

!ifdef ORBIT_PREVIEW_UNINSTALL_EXE
  Function un.onInit
    ${GetParameters} $0
    ${GetOptions} $0 "/LANG=" $1
    StrCpy $LANGUAGE $1
  FunctionEnd

  Section "Uninstall"
  SectionEnd
!endif

Section
  InitPluginsDir
  DetailPrint "one.png"
  File "/oname=$PLUGINSDIR\one.png" "${ORBIT_PREVIEW_ASSETS}\sapifortis-icon-128.png"
  Sleep 3500
  DetailPrint "two.png"
  File "/oname=$PLUGINSDIR\two.png" "${ORBIT_PREVIEW_ASSETS}\sapifortis-icon-256.png"
  Sleep 1700
SectionEnd
