; 自定义 NSIS 脚本：安装完成后提示该版本为实测专用版本
!macro customInstall
  DetailPrint "Mail Agent 实测专用版安装完成"
!macroend

!macro customUnInstall
  ; 卸载时清理 .eml 关联：仅在默认值仍指向本应用时移除，避免破坏用户原有默认程序
  ReadRegStr $0 HKCU "Software\Classes\.eml" ""
  ${If} $0 == "MailAgent.EML"
    DeleteRegValue HKCU "Software\Classes\.eml" ""
  ${EndIf}
  DeleteRegValue HKCU "Software\Classes\.eml\OpenWithProgids" "MailAgent.EML"
  DeleteRegKey /ifempty HKCU "Software\Classes\.eml\OpenWithProgids"
  DeleteRegKey /ifempty HKCU "Software\Classes\.eml"
  DetailPrint "Mail Agent 实测专用版已卸载，本地数据保留在 %APPDATA%\\MailAgent"
!macroend
