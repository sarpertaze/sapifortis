; Draw in the MUI header during the stock install-files page only.
Function SapifortisShowInstallOrbit
!ifndef SAPIFORTIS_PREVIEW_REDUCED_MOTION
  System::Call 'user32::SystemParametersInfoW(i 0x1042, i 0, *i .r1, i 0)i.r0'
  ${If} $0 == 0
  ${OrIf} $1 == 0
    Return
  ${EndIf}
  InitPluginsDir
  SetDetailsPrint none
  File "/oname=$PLUGINSDIR\sapifortis-orbit-frames.bmp" "${SAPIFORTIS_WIZARD_ASSETS}\nsis-orbit-frames.bmp"
  SetDetailsPrint both
  SapifortisOrbit::Start /NOUNLOAD "$PLUGINSDIR\sapifortis-orbit-frames.bmp"
!endif
FunctionEnd

Function SapifortisHideInstallOrbit
!ifndef SAPIFORTIS_PREVIEW_REDUCED_MOTION
  SapifortisOrbit::Stop /NOUNLOAD
!endif
FunctionEnd
