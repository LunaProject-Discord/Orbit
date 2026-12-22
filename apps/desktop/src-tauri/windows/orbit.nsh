; Orbit の Windows インストーラー (windows/installer.nsi) の部品。
; tauri.conf.json の bundle.windows.nsis.installerHooks としてテンプレートの先頭で読み込まれる。
; この時点では PRODUCTNAME などがまだ無いので、ここには定義とマクロだけを置き、
; 関数はテンプレートの中で ORBIT_FUNCTIONS を展開して作る。
;
; 見た目: ウィザード (次へ・次へ…) を出さず、ロゴと進み具合だけの小さな画面で入れて、終わったら起動する。
; アンインストールも確認 1 つだけ。色は assets/brand/README.md の暗い背景に合わせる。

; インストーラーの画像 (scripts/generate-assets.mjs が作る)。
; Windows の makensis は区切りが / のパスを見つけられないので、OS に合わせる (Linux でのビルドは / のみ)。
!ifdef NSIS_WIN32_MAKENSIS
  !define ORBIT_IMAGES "${__FILEDIR__}\images"
  !define ORBIT_LOGO "${ORBIT_IMAGES}\logo"
!else
  !define ORBIT_IMAGES "${__FILEDIR__}/images"
  !define ORBIT_LOGO "${ORBIT_IMAGES}/logo"
!endif

; 旧名。v0.2.0 までは「Orbit Mail」という名前で入っていた (識別子は同じ jp.lunaproject.orbit)。
!define ORBIT_LEGACY_NAME "Orbit Mail"
; 発行元も、v0.2.0 までは識別子から作られた「lunaproject」だった (今は Luna Project)。
!define ORBIT_LEGACY_MANUKEY "Software\lunaproject"
!define ORBIT_LEGACY_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ORBIT_LEGACY_NAME}"

Var OrbitDpi
Var OrbitInner
Var OrbitFont
Var OrbitTitleFont
Var OrbitMigrated
Var OrbitLegacyDesktop
Var OrbitLegacyUninstaller
Var OrbitLegacyDir
Var OrbitLog
Var OrbitTick

; 画面の大きさ (拡大率 100% での px)。
!define ORBIT_WIDTH 440
!define ORBIT_HEIGHT 300
; 色。SetCtlColors は RRGGBB、プログレスバー (PBM_SETBARCOLOR) は 0x00BBGGRR。
!define ORBIT_BG "14162A"
!define ORBIT_TEXT "FFFFFF"
!define ORBIT_SUBTEXT "B8BDD8"
!define ORBIT_BAR 0x0036C6FF        ; #FFC636 (Luna Project の月の黄色)
!define ORBIT_BAR_TRACK 0x00482E2A  ; #2A2E48

!define /ifndef SW_HIDE 0
!define /ifndef SW_SHOW 5
!define /ifndef WM_SETFONT 0x0030
!define /ifndef STM_SETIMAGE 0x0172
!define /ifndef BM_SETCHECK 0x00F1
!define /ifndef BM_GETCHECK 0x00F0
!define /ifndef PBM_SETBARCOLOR 0x0409
!define /ifndef PBM_SETBKCOLOR 0x2001

; ショートカットを置くアプリ。どれも同じ実行ファイルを --app=<ID> 付きで起動する (src/launch.rs)。
; 連絡先は、アプリにできたらここへ足す (アイコンは icons/apps/ に用意してある)。
!macro ORBIT_APPS MACRO
  !insertmacro ${MACRO} "mail" "Orbit Mail"
  !insertmacro ${MACRO} "calendar" "Orbit Calendar"
  ; !insertmacro ${MACRO} "contacts" "Orbit Contacts"
!macroend

; ---- 文言 ----------------------------------------------------------------------------------------
!macro ORBIT_LANG_STRINGS
  LangString orbitPreparing ${LANG_JAPANESE} "準備しています…"
  LangString orbitPreparing ${LANG_ENGLISH} "Getting ready…"
  LangString orbitInstalling ${LANG_JAPANESE} "Orbit をインストールしています…"
  LangString orbitInstalling ${LANG_ENGLISH} "Installing Orbit…"
  LangString orbitMigrating ${LANG_JAPANESE} "以前の Orbit Mail を置き換えています…"
  LangString orbitMigrating ${LANG_ENGLISH} "Replacing the previous Orbit Mail…"
  LangString orbitFinishing ${LANG_JAPANESE} "まもなく完了します…"
  LangString orbitFinishing ${LANG_ENGLISH} "Almost done…"
  LangString orbitInstallFailed ${LANG_JAPANESE} "Orbit をインストールできませんでした。もう一度インストーラーを実行してください。"
  LangString orbitInstallFailed ${LANG_ENGLISH} "Orbit could not be installed. Please run the installer again."
  LangString orbitFileInUse ${LANG_JAPANESE} "Orbit の本体 (orbit-desktop.exe) をほかのアプリ (ウイルス対策のソフトなど) が使っているため、置き換えられませんでした。パソコンを再起動してから、もう一度インストーラーを実行してください。"
  LangString orbitFileInUse ${LANG_ENGLISH} "Another app (such as antivirus software) is using Orbit's program file (orbit-desktop.exe), so it could not be replaced. Restart your PC and run the installer again."
  LangString orbitClose ${LANG_JAPANESE} "閉じる"
  LangString orbitClose ${LANG_ENGLISH} "Close"
  LangString orbitUninstallTitle ${LANG_JAPANESE} "Orbit をアンインストールしますか?"
  LangString orbitUninstallTitle ${LANG_ENGLISH} "Uninstall Orbit?"
  LangString orbitUninstallBody ${LANG_JAPANESE} "Orbit Mail などの Orbit のアプリを、このパソコンから削除します。メールはサーバーに残るので、入れ直せばまた使えます。"
  LangString orbitUninstallBody ${LANG_ENGLISH} "Orbit Mail and the other Orbit apps will be removed from this PC. Your mail stays on the server, so you can reinstall at any time."
  LangString orbitDeleteData ${LANG_JAPANESE} "このパソコンに保存したデータ (ログイン状態・設定・キャッシュ) も削除する"
  LangString orbitDeleteData ${LANG_ENGLISH} "Also delete data saved on this PC (sign-in, settings and cache)"
  LangString orbitUninstallButton ${LANG_JAPANESE} "アンインストール"
  LangString orbitUninstallButton ${LANG_ENGLISH} "Uninstall"
  LangString orbitCancel ${LANG_JAPANESE} "キャンセル"
  LangString orbitCancel ${LANG_ENGLISH} "Cancel"
  LangString orbitUninstalling ${LANG_JAPANESE} "Orbit をアンインストールしています…"
  LangString orbitUninstalling ${LANG_ENGLISH} "Uninstalling Orbit…"
  LangString orbitUninstalled ${LANG_JAPANESE} "Orbit をアンインストールしました。"
  LangString orbitUninstalled ${LANG_ENGLISH} "Orbit has been uninstalled."
  LangString orbitUninstallFailed ${LANG_JAPANESE} "Orbit をアンインストールできませんでした。Orbit を終了してから、もう一度お試しください。"
  LangString orbitUninstallFailed ${LANG_ENGLISH} "Orbit could not be uninstalled. Quit Orbit and try again."
!macroend

; どこまで進んだかを %TEMP%\orbit-installer.log に書き足す (止まったり失敗したりしたときに、場所が分かるように)。
; 文字は英数字だけにする (FileWrite は ANSI で書くため)。先頭の数字は Windows の起動からのミリ秒。
; エラーの印 (${Errors}) を消すので、直前の命令の失敗を見る所の間には置かない。
!macro ORBIT_LOG TEXT
  System::Call "kernel32::GetTickCount() i .s"
  Pop $OrbitTick
  ClearErrors
  FileOpen $OrbitLog "$TEMP\orbit-installer.log" a
  ${IfNot} ${Errors}
    FileSeek $OrbitLog 0 END
    FileWrite $OrbitLog "$OrbitTick ${TEXT}$\r$\n"
    FileClose $OrbitLog
  ${EndIf}
  ClearErrors
!macroend

; 画面の下の状態の文字だけを変える (詳細の一覧は出さない)。
!macro ORBIT_STATUS TEXT
  SetDetailsPrint textonly
  DetailPrint "${TEXT}"
  SetDetailsPrint none
!macroend

; インストーラーとアンインストーラーに画像を入れ、一時フォルダーへ取り出す (.onInit / un.onInit)。
!macro ORBIT_EXTRACT_IMAGES
  InitPluginsDir
  File "/oname=$PLUGINSDIR\orbit-logo-100.bmp" "${ORBIT_LOGO}-100.bmp"
  File "/oname=$PLUGINSDIR\orbit-logo-125.bmp" "${ORBIT_LOGO}-125.bmp"
  File "/oname=$PLUGINSDIR\orbit-logo-150.bmp" "${ORBIT_LOGO}-150.bmp"
  File "/oname=$PLUGINSDIR\orbit-logo-200.bmp" "${ORBIT_LOGO}-200.bmp"
!macroend

; 100% のときの px を、画面の拡大率に合わせた px にする。
!macro ORBIT_PX OUT VALUE
  IntOp ${OUT} ${VALUE} * $OrbitDpi
  IntOp ${OUT} ${OUT} / 96
!macroend

!macro ORBIT_HIDE PARENT ID
  GetDlgItem $0 ${PARENT} ${ID}
  ShowWindow $0 ${SW_HIDE}
!macroend

; 子のウィンドウを置く (x, y, 幅, 高さは 100% のときの px)。
!macro ORBIT_PLACE HWND X Y W H
  !insertmacro ORBIT_PX $R5 ${X}
  !insertmacro ORBIT_PX $R6 ${Y}
  !insertmacro ORBIT_PX $R7 ${W}
  !insertmacro ORBIT_PX $R8 ${H}
  System::Call "user32::SetWindowPos(p ${HWND}, p 0, i R5, i R6, i R7, i R8, i 0x14)"
!macroend

; 動いている Orbit を、確認を出さずに終わらせる (Install / Uninstall の最初)。
; 標準の CheckIfAppIsRunning は、画面を出して入れるときに「OK を押すと終了します」の確認を出し、
; 終わらせるときも Restart Manager がアプリの応答を待つ。Orbit は閉じてもトレイに残るので、
; 確認がほかの窓の後ろに隠れたり、応答待ちで進み具合が止まって見えたりする。
; 先にここで終わらせておけば、標準の確認は「動いていない」として何もしない。
; /T (子のプロセスも) は付けない。自動更新ではインストーラー自身が Orbit の子として起動されるため。
!macro ORBIT_CLOSE_RUNNING
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM "${MAINBINARYNAME}.exe"'
  Pop $R0
  !insertmacro ORBIT_LOG "close running: taskkill exit $R0"
  ${If} $R0 = 0
    ; 終わったプロセスがファイルを手放すのを待つ。
    Sleep 1000
  ${EndIf}
!macroend

; 続けられない失敗を、その場で知らせて終わる。Abort は使わない: この画面にはキャンセルのボタンも
; 詳細の一覧も無いので、Abort だと何も出ないまま進み具合の棒が止まって見える (v0.3.0 で起きた)。
!macro ORBIT_FAIL MESSAGE
  !insertmacro ORBIT_LOG "FAILED (see message box)"
  ${IfNot} ${Silent}
    MessageBox MB_ICONSTOP|MB_TOPMOST "${MESSAGE}"
  ${EndIf}
  SetErrorLevel 1
  Quit
!macroend

; 本体の exe を置き換えられる (消せる) 状態にする。Tauri 標準の CheckIfAppIsRunning の代わり。
; 標準の確認は、Orbit 以外 (ウイルス対策のソフトなど) が exe を開いているだけでも
; 「終わらせる権限がない」として Abort する。実際に McAfee が開いたままにしていて v0.3.0 が入らなかった。
; ここでは Orbit を終わらせたうえで、
;   1. 書き込みで開ければそのまま上書きできる
;   2. 開けなくても名前を変えられれば、新しい exe を元の名前で置ける (古い方は後で消す)
; のどちらかになるまで 15 秒ほど待ち、だめなら理由を出して終わる。
!macro ORBIT_FREE_MAIN_BINARY
  !insertmacro ORBIT_CLOSE_RUNNING
  ; 前に名前を変えて残した古い exe を片付ける (まだ使われていれば残る)。
  Delete "$INSTDIR\${MAINBINARYNAME}.old-*.exe"
  StrCpy $R4 0 ; 1 = 置き換えられる
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    StrCpy $R2 0
    ${DoWhile} $R2 < 30
      ClearErrors
      FileOpen $R1 "$INSTDIR\${MAINBINARYNAME}.exe" a
      ${IfNot} ${Errors}
        FileClose $R1
        StrCpy $R4 1
        !insertmacro ORBIT_LOG "main binary: writable (try $R2)"
        ${ExitDo}
      ${EndIf}
      System::Call "kernel32::GetTickCount() i .R3"
      ClearErrors
      Rename "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\${MAINBINARYNAME}.old-$R3.exe"
      ${IfNot} ${Errors}
        StrCpy $R4 1
        !insertmacro ORBIT_LOG "main binary: in use by another process, renamed aside (try $R2)"
        Delete /REBOOTOK "$INSTDIR\${MAINBINARYNAME}.old-$R3.exe"
        ${ExitDo}
      ${EndIf}
      IntOp $R2 $R2 + 1
      Sleep 500
    ${Loop}
  ${Else}
    StrCpy $R4 1
  ${EndIf}
  ClearErrors
  ${If} $R4 = 0
    !insertmacro ORBIT_LOG "main binary: still in use, giving up"
    !insertmacro ORBIT_FAIL "$(orbitFileInUse)"
  ${EndIf}
!macroend

; ウィジェットのプログラム (widgets\orbit-widgets.exe) を置き換えられる (消せる) 状態にする。
; ウィジェット ボードを開いていると動いていて、終わらせてもすぐ起動し直されることがあるので、
; 終わらせたら exe を先に消しておく (この後で新しいものを置く)。使っている DLL も、これで手放される。
!macro ORBIT_FREE_WIDGETS
  ${If} ${FileExists} "$INSTDIR\widgets\orbit-widgets.exe"
    StrCpy $R2 0
    ${DoWhile} $R2 < 10
      nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM "orbit-widgets.exe"'
      Pop $R0
      Delete "$INSTDIR\widgets\orbit-widgets.exe"
      ${IfNot} ${FileExists} "$INSTDIR\widgets\orbit-widgets.exe"
        ${ExitDo}
      ${EndIf}
      IntOp $R2 $R2 + 1
      Sleep 300
    ${Loop}
    !insertmacro ORBIT_LOG "widgets: freed (try $R2)"
  ${EndIf}
  ClearErrors
!macroend

; ---- ショートカット --------------------------------------------------------------------------------
; ショートカットには、そのアプリのウィンドウと同じ AppUserModelID を付ける。Windows の通知とタスクバーの
; まとまりは、この ID のショートカットの名前とアイコンを使う。メールはアプリの識別子 (通知もこの ID)、
; ほかのアプリは識別子の後ろに .calendar などを付ける (src/taskbar.rs の app_user_model_id と合わせる)。
; 中身は Tauri の SetLnkAppUserModelId (includes/shell.nsh) と同じで、ID だけを変えられるようにしたもの。
!macro ORBIT_SET_LNK_APP_ID LNK APP_ID
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      ${IPersistFile::Load} $1 '("${LNK}", ${STGM_READWRITE})'
      ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r2)'
      ${If} $2 P<> 0
        System::Call 'Oleaut32::SysAllocString(w "${APP_ID}") p.r3'
        System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r4'
        System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_BSTR},,&i${NSIS_PTR_SIZE} $3)p.r5'
        ${IPropertyStore::SetValue} $2 '($4,$5)'

        System::Call 'Oleaut32::SysFreeString(p r3)'
        System::Free $4
        System::Free $5
        ${IPropertyStore::Commit} $2 ""
        ${IUnknown::Release} $2 ""
        ${IPersistFile::Save} $1 '("${LNK}",1)'
      ${EndIf}
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
!macroend

!macro ORBIT_LNK_APP_ID LNK ID
  !if "${ID}" == "mail"
    !insertmacro ORBIT_SET_LNK_APP_ID "${LNK}" "${BUNDLEID}"
  !else
    !insertmacro ORBIT_SET_LNK_APP_ID "${LNK}" "${BUNDLEID}.${ID}"
  !endif
!macroend

!macro ORBIT_CREATE_START_MENU ID TITLE
  CreateShortcut "$SMPROGRAMS\${TITLE}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--app=${ID}" "$INSTDIR\icons\orbit-${ID}.ico" 0
  !insertmacro ORBIT_LNK_APP_ID "$SMPROGRAMS\${TITLE}.lnk" "${ID}"
!macroend

!macro ORBIT_CREATE_DESKTOP ID TITLE
  CreateShortcut "$DESKTOP\${TITLE}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--app=${ID}" "$INSTDIR\icons\orbit-${ID}.ico" 0
  !insertmacro ORBIT_LNK_APP_ID "$DESKTOP\${TITLE}.lnk" "${ID}"
!macroend

; このインストール先の実行ファイルを指しているときだけ消す (ほかの場所の Orbit のものは残す)。
!macro ORBIT_DELETE_SHORTCUT LNK
  !insertmacro IsShortcutTarget "${LNK}" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro UnpinShortcut "${LNK}"
    Delete "${LNK}"
  ${EndIf}
!macroend

!macro ORBIT_DELETE_SHORTCUTS ID TITLE
  !insertmacro ORBIT_DELETE_SHORTCUT "$SMPROGRAMS\${TITLE}.lnk"
  !insertmacro ORBIT_DELETE_SHORTCUT "$DESKTOP\${TITLE}.lnk"
!macroend

; ---- 関数 (UN が "" ならインストーラー、"un." ならアンインストーラーの分) ------------------------
!macro ORBIT_FUNCTIONS UN
  ; 枠の無い小さな画面にする。NSIS のウィザードの部品 (見出し、ボタン、区切り線) は隠す。
  Function ${UN}OrbitCompactWindow
    System::Call "user32::GetDpiForWindow(p $HWNDPARENT) i .r0"
    StrCpy $OrbitDpi 96
    ${If} $0 != "error"
    ${AndIf} $0 >= 96
      StrCpy $OrbitDpi $0
    ${EndIf}

    ; 1028/1256: 下の文字、1034〜1039: 見出し、1035/1036/1045: 区切り線、1〜3: ボタン
    !insertmacro ORBIT_HIDE $HWNDPARENT 1028
    !insertmacro ORBIT_HIDE $HWNDPARENT 1256
    !insertmacro ORBIT_HIDE $HWNDPARENT 1034
    !insertmacro ORBIT_HIDE $HWNDPARENT 1035
    !insertmacro ORBIT_HIDE $HWNDPARENT 1036
    !insertmacro ORBIT_HIDE $HWNDPARENT 1037
    !insertmacro ORBIT_HIDE $HWNDPARENT 1038
    !insertmacro ORBIT_HIDE $HWNDPARENT 1039
    !insertmacro ORBIT_HIDE $HWNDPARENT 1045
    !insertmacro ORBIT_HIDE $HWNDPARENT 1
    !insertmacro ORBIT_HIDE $HWNDPARENT 2
    !insertmacro ORBIT_HIDE $HWNDPARENT 3

    ; タイトルバーと枠を外す (WS_CAPTION、WS_SYSMENU、WS_THICKFRAME、最小化・最大化、DS_MODALFRAME)。
    System::Call "user32::GetWindowLongW(p $HWNDPARENT, i -16) i .r0"
    IntOp $0 $0 & 0xFF30FF7F
    System::Call "user32::SetWindowLongW(p $HWNDPARENT, i -16, i r0)"
    System::Call "user32::GetWindowLongW(p $HWNDPARENT, i -20) i .r0"
    IntOp $0 $0 & 0xFFFFFCFE
    System::Call "user32::SetWindowLongW(p $HWNDPARENT, i -20, i r0)"

    ; 作業領域 (タスクバーを除いた画面) の真ん中に置く。
    !insertmacro ORBIT_PX $1 ${ORBIT_WIDTH}
    !insertmacro ORBIT_PX $2 ${ORBIT_HEIGHT}
    System::Call "*(i, i, i, i) p .r3"
    System::Call "user32::SystemParametersInfoW(i 0x30, i 0, p r3, i 0)"
    System::Call "*$3(i .r4, i .r5, i .r6, i .r7)"
    System::Free $3
    IntOp $6 $6 - $4
    IntOp $6 $6 - $1
    IntOp $6 $6 / 2
    IntOp $6 $6 + $4
    IntOp $7 $7 - $5
    IntOp $7 $7 - $2
    IntOp $7 $7 / 2
    IntOp $7 $7 + $5
    System::Call "user32::SetWindowPos(p $HWNDPARENT, p 0, i r6, i r7, i r1, i r2, i 0x24)"

    ; Windows 11 では角を丸める (DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_ROUND)。それより前の Windows では何もしない。
    System::Call "*(i 2) p .r3"
    System::Call "dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, p r3, i 4)"
    System::Free $3

    SetCtlColors $HWNDPARENT "" "${ORBIT_BG}"

    ${If} $OrbitFont == ""
      CreateFont $OrbitFont "Yu Gothic UI" 9 400
      CreateFont $OrbitTitleFont "Yu Gothic UI" 13 700
    ${EndIf}
  FunctionEnd

  ; ページの中身 ($OrbitInner) を画面いっぱいに広げ、ボタンより後ろに置く。
  Function ${UN}OrbitFillInner
    !insertmacro ORBIT_PX $1 ${ORBIT_WIDTH}
    !insertmacro ORBIT_PX $2 ${ORBIT_HEIGHT}
    System::Call "user32::SetWindowPos(p $OrbitInner, p 1, i 0, i 0, i r1, i r2, i 0x10)"
    SetCtlColors $OrbitInner "" "${ORBIT_BG}"
  FunctionEnd

  ; ロゴを置く。$R0 = 上端 (100% のときの px)、$R1 = 1 なら中央、0 なら左寄せ (左の余白 40px)。
  Function ${UN}OrbitLogo
    ${If} $OrbitDpi >= 192
      StrCpy $3 200
    ${ElseIf} $OrbitDpi >= 144
      StrCpy $3 150
    ${ElseIf} $OrbitDpi >= 120
      StrCpy $3 125
    ${Else}
      StrCpy $3 100
    ${EndIf}
    System::Call "user32::LoadImageW(p 0, w '$PLUGINSDIR\orbit-logo-$3.bmp', i 0, i 0, i 0, i 0x10) p .r2"
    ; 画像の大きさ (BITMAP の bmWidth / bmHeight)。部品は画像と同じ大きさで作る。
    ; 画像より大きい部品にすると、余った所が Windows の既定の色 (明るい灰色) で塗られて帯に見える。
    System::Call "*(i 0, i 0, i 0, i 0, i 0, p 0) p .r8"
    System::Call "gdi32::GetObjectW(p r2, i 24, p r8)"
    System::Call "*$8(i, i .r5, i .r7)"
    System::Free $8
    ${If} $R1 = 1
      !insertmacro ORBIT_PX $4 ${ORBIT_WIDTH}
      IntOp $4 $4 - $5
      IntOp $4 $4 / 2
    ${Else}
      !insertmacro ORBIT_PX $4 40
    ${EndIf}
    ; 高さ 72px (100% のとき) の枠の中で、縦の真ん中に置く。
    !insertmacro ORBIT_PX $6 $R0
    !insertmacro ORBIT_PX $9 72
    IntOp $9 $9 - $7
    IntOp $9 $9 / 2
    IntOp $6 $6 + $9
    ; WS_CHILD | WS_VISIBLE | SS_BITMAP
    System::Call "user32::CreateWindowExW(i 0, w 'STATIC', w '', i 0x5000000E, i r4, i r6, i r5, i r7, p $OrbitInner, p 0, p 0, p 0) p .r0"
    SetCtlColors $0 "" "${ORBIT_BG}"
    SendMessage $0 ${STM_SETIMAGE} 0 $2
  FunctionEnd

  ; インストール中 (アンインストール中) の画面: ロゴ、状態の文字、細いプログレスバーだけ。
  Function ${UN}OrbitInstFilesShow
    Call ${UN}OrbitCompactWindow
    FindWindow $OrbitInner "#32770" "" $HWNDPARENT
    Call ${UN}OrbitFillInner
    !insertmacro ORBIT_HIDE $OrbitInner 1016
    !insertmacro ORBIT_HIDE $OrbitInner 1027

    StrCpy $R0 82
    StrCpy $R1 1
    Call ${UN}OrbitLogo

    ; 状態の文字 (中央ぞろえ)
    GetDlgItem $0 $OrbitInner 1006
    ; 文字の種類 (スタイルの下位 5 ビット) を入れ替えて SS_CENTER にする。元は SS_LEFTNOWORDWRAP (0xC) なので、
    ; 1 を足すだけだと SS_OWNERDRAW (0xD) になり、文字がまったく描かれない。
    System::Call "user32::GetWindowLongW(p r0, i -16) i .r1"
    IntOp $1 $1 & 0xFFFFFFE0
    IntOp $1 $1 | 0x1
    System::Call "user32::SetWindowLongW(p r0, i -16, i r1)"
    SetCtlColors $0 "${ORBIT_SUBTEXT}" "${ORBIT_BG}"
    SendMessage $0 ${WM_SETFONT} $OrbitFont 1
    IntOp $1 ${ORBIT_WIDTH} - 48
    !insertmacro ORBIT_PLACE $0 24 176 $1 22

    ; プログレスバー: OS の見た目 (テーマ) を外して、ブランドの色の細い線にする。
    GetDlgItem $0 $OrbitInner 1004
    System::Call "uxtheme::SetWindowTheme(p r0, w '', w '')"
    System::Call "user32::GetWindowLongW(p r0, i -16) i .r1"
    IntOp $1 $1 & 0xFF7FFFFF
    System::Call "user32::SetWindowLongW(p r0, i -16, i r1)"
    System::Call "user32::SetWindowLongW(p r0, i -20, i 0)"
    SendMessage $0 ${PBM_SETBARCOLOR} 0 ${ORBIT_BAR}
    SendMessage $0 ${PBM_SETBKCOLOR} 0 ${ORBIT_BAR_TRACK}
    IntOp $1 ${ORBIT_WIDTH} - 220
    IntOp $1 $1 / 2
    !insertmacro ORBIT_PLACE $0 $1 214 220 4
    System::Call "user32::SetWindowPos(p r0, p 0, i 0, i 0, i 0, i 0, i 0x37)"
  FunctionEnd

  ; 失敗したときは、閉じるボタンだけを右下に出す。
  Function ${UN}OrbitShowCloseButton
    GetDlgItem $0 $HWNDPARENT 2
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(orbitClose)"
    IntOp $1 ${ORBIT_WIDTH} - 120
    IntOp $2 ${ORBIT_HEIGHT} - 48
    !insertmacro ORBIT_PLACE $0 $1 $2 100 30
    EnableWindow $0 1
    ShowWindow $0 ${SW_SHOW}
  FunctionEnd
!macroend

; ---- インストーラーだけの関数 --------------------------------------------------------------------
!macro ORBIT_INSTALLER_FUNCTIONS
  ; 旧名 (Orbit Mail) で入っていたら、その版のアンインストーラーで静かに取り除く。
  ; データ (%APPDATA%\jp.lunaproject.orbit など) は識別子が同じなので残り、ログインもそのまま使える。
  ; 自動更新 (/UPDATE) で呼ばれたときも同じように置き換え、ショートカットを作り直す。
  Function OrbitMigrateLegacy
    StrCpy $OrbitMigrated 0
    StrCpy $OrbitLegacyDesktop 0
    ReadRegStr $OrbitLegacyUninstaller SHCTX "${ORBIT_LEGACY_UNINSTKEY}" "UninstallString"
    ${If} $OrbitLegacyUninstaller == ""
      Return
    ${EndIf}
    ReadRegStr $OrbitLegacyDir SHCTX "${ORBIT_LEGACY_MANUKEY}\${ORBIT_LEGACY_NAME}" ""
    ${If} $OrbitLegacyDir == ""
      ; InstallLocation は "C:\…" のように引用符で囲まれている。
      ReadRegStr $OrbitLegacyDir SHCTX "${ORBIT_LEGACY_UNINSTKEY}" "InstallLocation"
      StrCpy $0 $OrbitLegacyDir 1
      ${If} $0 == '"'
        StrCpy $OrbitLegacyDir $OrbitLegacyDir "" 1
        StrCpy $OrbitLegacyDir $OrbitLegacyDir -1
      ${EndIf}
    ${EndIf}

    !insertmacro ORBIT_LOG "legacy: found $OrbitLegacyUninstaller dir=$OrbitLegacyDir"
    !insertmacro ORBIT_STATUS "$(orbitMigrating)"
    ${If} ${FileExists} "$DESKTOP\${ORBIT_LEGACY_NAME}.lnk"
      StrCpy $OrbitLegacyDesktop 1
    ${EndIf}
    ${If} $OrbitLegacyDir != ""
      !insertmacro CheckIfAppIsRunning "$OrbitLegacyDir\${MAINBINARYNAME}.exe" "${ORBIT_LEGACY_NAME}"
      ; その場で動かす (_?=) と、アンインストーラー自身とフォルダーは残るので、後で消す。
      ; ReadRegStr などが立てたエラーの印を消してから動かす (下で ExecWait の失敗を見分けるため)。
      ClearErrors
      ExecWait '$OrbitLegacyUninstaller /S _?=$OrbitLegacyDir' $0
    ${Else}
      ClearErrors
      ExecWait '$OrbitLegacyUninstaller /S' $0
    ${EndIf}
    ${If} ${Errors}
      StrCpy $0 2
    ${EndIf}
    ${If} $0 = 0
      ${If} $OrbitLegacyDir != ""
      ${AndIf} $OrbitLegacyDir != $INSTDIR
        Delete "$OrbitLegacyDir\uninstall.exe"
        RMDir "$OrbitLegacyDir"
      ${EndIf}
      StrCpy $OrbitMigrated 1
    ${Else}
      DetailPrint "Orbit Mail のアンインストーラーが失敗しました (終了コード $0)"
    ${EndIf}
    ; 旧名のインストール先とインストーラーの言語の記録。
    DeleteRegKey SHCTX "${ORBIT_LEGACY_MANUKEY}\${ORBIT_LEGACY_NAME}"
    DeleteRegKey /ifempty SHCTX "${ORBIT_LEGACY_MANUKEY}"
    DeleteRegKey HKCU "${ORBIT_LEGACY_MANUKEY}\${ORBIT_LEGACY_NAME}"
    DeleteRegKey /ifempty HKCU "${ORBIT_LEGACY_MANUKEY}"
    !insertmacro ORBIT_STATUS "$(orbitInstalling)"
  FunctionEnd

  ; MSI (WiX) 版の Orbit / Orbit Mail が入っていたら、先に取り除く (同じアプリが 2 つ入らないように)。
  Function OrbitRemoveWixInstall
    StrCpy $0 0
    wix_loop:
      EnumRegKey $1 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall" $0
      StrCmp $1 "" wix_done
      IntOp $0 $0 + 1
      ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$1" "DisplayName"
      ReadRegStr $R1 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$1" "Publisher"
      ${If} $R1 != "${MANUFACTURER}"
      ${AndIf} $R1 != "lunaproject"
        Goto wix_loop
      ${EndIf}
      ${If} $R0 != "${PRODUCTNAME}"
      ${AndIf} $R0 != "${ORBIT_LEGACY_NAME}"
        Goto wix_loop
      ${EndIf}
      ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$1" "UninstallString"
      ${StrCase} $R1 $R0 "L"
      ${StrLoc} $R2 $R1 "msiexec" ">"
      StrCmp $R2 0 0 wix_loop
      !insertmacro ORBIT_LOG "wix: removing $R0"
      !insertmacro ORBIT_STATUS "$(orbitMigrating)"
      ClearErrors
      ExecWait '$R0 /passive /norestart' $R3
      !insertmacro ORBIT_STATUS "$(orbitInstalling)"
      ; 取り除けなかった (管理者の確認を断った、など) ときは、同じ項目を何度も動かさないようにここでやめる。
      ${If} ${Errors}
      ${OrIf} $R3 <> 0
        DetailPrint "MSI 版を取り除けませんでした (終了コード $R3)"
        Goto wix_done
      ${EndIf}
      StrCpy $WixMode 1
      ; 消したので、一覧の数え方がずれる。最初から数え直す。
      StrCpy $0 0
      Goto wix_loop
    wix_done:
  FunctionEnd

  ; スタートメニューとデスクトップに、アプリごとのショートカットを作る。
  ; 自動更新 (/UPDATE) では作り直さない (消したショートカットが戻らないように)。
  ; ただし旧名や MSI 版から置き換えたときは、消えた分を作る。
  Function OrbitCreateShortcuts
    ${If} $NoShortcutMode = 1
      Return
    ${EndIf}
    ${If} $UpdateMode = 1
    ${AndIf} $OrbitMigrated <> 1
    ${AndIf} $WixMode <> 1
      Return
    ${EndIf}
    !insertmacro ORBIT_APPS ORBIT_CREATE_START_MENU
    ${If} $UpdateMode <> 1
    ${OrIf} $OrbitLegacyDesktop = 1
      !insertmacro ORBIT_APPS ORBIT_CREATE_DESKTOP
    ${EndIf}
  FunctionEnd
!macroend

; ---- アンインストーラーだけの関数 ----------------------------------------------------------------
!macro ORBIT_UNINSTALLER_FUNCTIONS
  ; 確認の画面: ロゴ、見出し、説明、データも消すかのチェック、ボタン 2 つ。
  Function un.OrbitConfirmCreate
    ${If} $PassiveMode = 1
      Abort
    ${EndIf}
    nsDialogs::Create 1018
    Pop $OrbitInner
    ${If} $OrbitInner == error
      Abort
    ${EndIf}
    Call un.OrbitCompactWindow
    Call un.OrbitFillInner

    StrCpy $R0 26
    StrCpy $R1 0
    Call un.OrbitLogo

    IntOp $1 ${ORBIT_WIDTH} - 80
    ${NSD_CreateLabel} 0 0 0 0 "$(orbitUninstallTitle)"
    Pop $0
    SetCtlColors $0 "${ORBIT_TEXT}" "${ORBIT_BG}"
    SendMessage $0 ${WM_SETFONT} $OrbitTitleFont 1
    !insertmacro ORBIT_PLACE $0 40 104 $1 28

    ${NSD_CreateLabel} 0 0 0 0 "$(orbitUninstallBody)"
    Pop $0
    SetCtlColors $0 "${ORBIT_SUBTEXT}" "${ORBIT_BG}"
    SendMessage $0 ${WM_SETFONT} $OrbitFont 1
    !insertmacro ORBIT_PLACE $0 40 136 $1 44

    ; チェックボックスの文字は、テーマが有効だと色を変えられないので、横に別のラベルを置く (押しても切り替わる)。
    ${NSD_CreateCheckbox} 0 0 0 0 ""
    Pop $DeleteAppDataCheckbox
    SetCtlColors $DeleteAppDataCheckbox "" "${ORBIT_BG}"
    !insertmacro ORBIT_PLACE $DeleteAppDataCheckbox 40 192 16 18
    IntOp $1 $1 - 24
    ${NSD_CreateLabel} 0 0 0 0 "$(orbitDeleteData)"
    Pop $0
    ; SS_NOTIFY (押されたことを知らせる)
    System::Call "user32::GetWindowLongW(p r0, i -16) i .r2"
    IntOp $2 $2 | 0x100
    System::Call "user32::SetWindowLongW(p r0, i -16, i r2)"
    SetCtlColors $0 "${ORBIT_SUBTEXT}" "${ORBIT_BG}"
    SendMessage $0 ${WM_SETFONT} $OrbitFont 1
    !insertmacro ORBIT_PLACE $0 64 192 $1 36
    ${NSD_OnClick} $0 un.OrbitToggleDeleteData

    ; ボタン (NSIS の「次へ」と「キャンセル」を使う)
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(orbitUninstallButton)"
    IntOp $1 ${ORBIT_WIDTH} - 160
    IntOp $2 ${ORBIT_HEIGHT} - 52
    !insertmacro ORBIT_PLACE $0 $1 $2 120 32
    ShowWindow $0 ${SW_SHOW}
    GetDlgItem $0 $HWNDPARENT 2
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(orbitCancel)"
    IntOp $1 $1 - 128
    !insertmacro ORBIT_PLACE $0 $1 $2 120 32
    ShowWindow $0 ${SW_SHOW}

    nsDialogs::Show
  FunctionEnd

  Function un.OrbitToggleDeleteData
    SendMessage $DeleteAppDataCheckbox ${BM_GETCHECK} 0 0 $0
    ${If} $0 = 1
      SendMessage $DeleteAppDataCheckbox ${BM_SETCHECK} 0 0
    ${Else}
      SendMessage $DeleteAppDataCheckbox ${BM_SETCHECK} 1 0
    ${EndIf}
  FunctionEnd

  Function un.OrbitConfirmLeave
    SendMessage $DeleteAppDataCheckbox ${BM_GETCHECK} 0 0 $DeleteAppDataCheckboxState
  FunctionEnd
!macroend

; ---- 既定のアプリ (メール・カレンダー) ------------------------------------------------------------
; Windows の「既定のアプリ」に Orbit を出し、メールのリンク (mailto:) とカレンダーのリンク (webcal: / webcals:)
; を開くアプリとして選べるようにする。Windows 10 以降は、アプリが自分で既定になることはできないので、
; ここでは候補として名乗り出るだけ (選ぶのは利用者。設定の「システム」から開ける。src/default_apps.rs)。
; Software\Classes\mailto そのものには書かない (ほかのアプリの登録を上書きし、消すときに壊すため)。
; 名前 (Orbit) は src/default_apps.rs の REGISTERED_APP_NAME と合わせる。MSI は windows/default-apps.wxs。
!define ORBIT_REGISTERED_NAME "Orbit"
!define ORBIT_MAILTO_PROGID "Orbit.mailto"
!define ORBIT_WEBCAL_PROGID "Orbit.webcal"

!macro ORBIT_REGISTER_PROGID PROGID TITLE ICON
  WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${TITLE}"
  WriteRegStr SHCTX "Software\Classes\${PROGID}" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" "$\"$INSTDIR\icons\${ICON}$\",0"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro ORBIT_LOG "install: registering default apps"
  !insertmacro ORBIT_REGISTER_PROGID "${ORBIT_MAILTO_PROGID}" "Orbit Mail" "orbit-mail.ico"
  !insertmacro ORBIT_REGISTER_PROGID "${ORBIT_WEBCAL_PROGID}" "Orbit Calendar" "orbit-calendar.ico"
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities" "ApplicationDescription" "メール・カレンダー・連絡先を、複数の端末でリアルタイムに同期する Orbit"
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities" "ApplicationIcon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities\URLAssociations" "mailto" "${ORBIT_MAILTO_PROGID}"
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities\URLAssociations" "webcal" "${ORBIT_WEBCAL_PROGID}"
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities\URLAssociations" "webcals" "${ORBIT_WEBCAL_PROGID}"
  WriteRegStr SHCTX "Software\RegisteredApplications" "${ORBIT_REGISTERED_NAME}" "${MANUPRODUCTKEY}\Capabilities"
  ; 関連付けが変わったことをエクスプローラーに知らせる (SHCNE_ASSOCCHANGED)。
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; 自動更新 (/UPDATE) では消さない (すぐ入れ直すので、選んだ既定のアプリをそのまま保つ)。
  ${If} $UpdateMode <> 1
    ; ウィジェットの登録と、ウィジェットへ渡したログインを消す (src/widgets.rs の unregister)。
    ${If} ${FileExists} "$INSTDIR\widgets\package\AppxManifest.xml"
      nsExec::Exec /TIMEOUT=30000 '"$INSTDIR\${MAINBINARYNAME}.exe" --unregister-widgets'
      Pop $R0
      !insertmacro ORBIT_LOG "uninstall: unregister widgets exit $R0"
    ${EndIf}
    DeleteRegValue SHCTX "Software\RegisteredApplications" "${ORBIT_REGISTERED_NAME}"
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}\Capabilities"
    DeleteRegKey SHCTX "Software\Classes\${ORBIT_MAILTO_PROGID}"
    DeleteRegKey SHCTX "Software\Classes\${ORBIT_WEBCAL_PROGID}"
    System::Call "shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)"
  ${EndIf}
!macroend
