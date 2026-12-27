; ---------------------------------------------------------------------------------------------
; اختيار دور الجهاز وقت التثبيت، وبيانات الفرع.
;
; المثبّت بيسأل مرة واحدة: الجهاز ده رئيسي ولا فرعي؟
;   رئيسي: زي ما هو، قاعدة البيانات والخدمة بيتثبتوا على الجهاز ده، وبيسأل كمان عن اسم الفرع
;          وعملته (أي كود عملة بيكتبه، زي EGP أو AED) عشان أول تشغيل يرفع بيانات الفرع من غير ما حد يكتبهم تاني.
;   فرعي: بناخد كود الاتصال من الجهاز الرئيسي (egsoft://connect?url=...&key=...&branch=...&currency=...)،
;          واسم الفرع والعملة بييجوا جوه الكود نفسه، وبعد نسخ الملفات بنشيل مجلد قاعدة البيانات
;          من مجلد التثبيت، فالجهاز يبقى خفيف ومفيش عليه postgres ولا postgrest خالص.
;
; الاختيار بيتكتب في C:\ProgramData\EGSOFT\installer-device.ini، والبرنامج بيقراه أول تشغيل
; (src/main/installerDevice.ts). مفيش شاشة جوه البرنامج بتغيّر الدور ولا العنوان ولا المفتاح
; ولا اسم الفرع ولا عملته.
;
; الملف ده بيتضمن قبل MUI2 في السكربت اللي electron-builder بيبنيه، فمفيش أي ماكرو من MUI
; مستخدم هنا: عنوان الصفحة بيتكتب مباشرة في كنترولات الهيدر (1037 و 1038).
; ---------------------------------------------------------------------------------------------

!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"

!define EGSOFT_DIR "$EgsoftDataDir\EGSOFT"
!define EGSOFT_DEVICE_INI "$EgsoftDataDir\EGSOFT\installer-device.ini"
; علامة بيكتبها البرنامج نفسه كل تشغيل بالدور اللي شغال بيه، عشان الترقية تعرف تختار نفس الدور
; على الأجهزة اللي اتنصبت قبل ما يكون فيه ملف اختيار.
!define EGSOFT_ROLE_MARKER "$EgsoftDataDir\EGSOFT\device-role.ini"

; الصفحة ومتغيّراتها ودوالها بتتبني في مثبّت البرنامج بس. بناء إلغاء التثبيت بيستخدم نفس الملف
; من غير ما يركّب الصفحة، فأي حاجة هنا بتتبقى كود ميت وNSIS بيحذّر منها (6010 و6001).
!ifndef BUILD_UNINSTALLER

; مجلد البيانات المشترك. NSIS 3.0.4 (اللي electron-builder بيستخدمه) ماعندهوش ثابت ليه،
; فبنقراه من متغير البيئة — وهو نفس المجلد اللي البرنامج بيقراه (dataPath.ts).
Var EgsoftDataDir

Function EgsoftDataDirInit
  ReadEnvStr $EgsoftDataDir "PROGRAMDATA"
  ${If} $EgsoftDataDir == ""
    StrCpy $EgsoftDataDir "C:\ProgramData"
  ${EndIf}
FunctionEnd

Var EgsoftRoleMain
Var EgsoftRoleSub
Var EgsoftLinkLabel
Var EgsoftLinkInput
Var EgsoftBranchLabel
Var EgsoftBranchInput
Var EgsoftCurrencyLabel
Var EgsoftCurrencyInput
Var EgsoftRole
Var EgsoftLink
Var EgsoftBranch
Var EgsoftCurrency

; صفحة بعد اختيار مجلد التثبيت.
!macro customPageAfterChangeDir
  Page custom EgsoftDevicePageCreate EgsoftDevicePageLeave
!macroend

; كل دور بيشوف خاناته هو بس، والباقي بيتشال من الصفحة خالص (مش بيتعطّل):
; الرئيسي: اسم الفرع وكود العملة. الفرعي: كود الاتصال. عشان الصفحة تفضل قصيرة ومفيش حاجة زيادة.
Function EgsoftRoleChanged
  ${NSD_GetState} $EgsoftRoleSub $0
  ${If} $0 == ${BST_CHECKED}
    ShowWindow $EgsoftBranchLabel ${SW_HIDE}
    ShowWindow $EgsoftBranchInput ${SW_HIDE}
    ShowWindow $EgsoftCurrencyLabel ${SW_HIDE}
    ShowWindow $EgsoftCurrencyInput ${SW_HIDE}
    ShowWindow $EgsoftLinkLabel ${SW_SHOW}
    ShowWindow $EgsoftLinkInput ${SW_SHOW}
  ${Else}
    ShowWindow $EgsoftBranchLabel ${SW_SHOW}
    ShowWindow $EgsoftBranchInput ${SW_SHOW}
    ShowWindow $EgsoftCurrencyLabel ${SW_SHOW}
    ShowWindow $EgsoftCurrencyInput ${SW_SHOW}
    ShowWindow $EgsoftLinkLabel ${SW_HIDE}
    ShowWindow $EgsoftLinkInput ${SW_HIDE}
  ${EndIf}
FunctionEnd

; كود العملة بقى خانة كتابة مش اختيار من قائمة، فبنطبّعه قبل ما يتخزن:
; بنشيل المسافات من الطرفين، وبنحوّل الحروف الإنجليزية لكبيرة، والفاضي يبقى EGP.
; نفس اللي البرنامج بيعمله في src/main/installerDevice.ts، عشان اللي يتكتب هنا
; يتقرا هناك بنفس الشكل (والبرنامج بيستخدم EGP لو الكود مش حروف إنجليزي).
Function EgsoftCurrencyNormalize
  ${Do}
    StrCpy $6 $EgsoftCurrency 1
    ${If} $6 == " "
      StrCpy $EgsoftCurrency $EgsoftCurrency "" 1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
  ${Do}
    StrCpy $6 $EgsoftCurrency "" -1
    ${If} $6 == " "
      StrCpy $EgsoftCurrency $EgsoftCurrency -1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}

  ; NSIS ما عندوش دالة تحويل لحروف كبيرة، فبنحوّل الحروف واحد واحد.
  StrCpy $7 ""
  StrCpy $8 0
  egsoft_currency_upper_loop:
    StrCpy $6 $EgsoftCurrency 1 $8
    ${If} $6 == ""
      Goto egsoft_currency_upper_done
    ${EndIf}
    ${If} $6 == "a"
      StrCpy $6 "A"
    ${ElseIf} $6 == "b"
      StrCpy $6 "B"
    ${ElseIf} $6 == "c"
      StrCpy $6 "C"
    ${ElseIf} $6 == "d"
      StrCpy $6 "D"
    ${ElseIf} $6 == "e"
      StrCpy $6 "E"
    ${ElseIf} $6 == "f"
      StrCpy $6 "F"
    ${ElseIf} $6 == "g"
      StrCpy $6 "G"
    ${ElseIf} $6 == "h"
      StrCpy $6 "H"
    ${ElseIf} $6 == "i"
      StrCpy $6 "I"
    ${ElseIf} $6 == "j"
      StrCpy $6 "J"
    ${ElseIf} $6 == "k"
      StrCpy $6 "K"
    ${ElseIf} $6 == "l"
      StrCpy $6 "L"
    ${ElseIf} $6 == "m"
      StrCpy $6 "M"
    ${ElseIf} $6 == "n"
      StrCpy $6 "N"
    ${ElseIf} $6 == "o"
      StrCpy $6 "O"
    ${ElseIf} $6 == "p"
      StrCpy $6 "P"
    ${ElseIf} $6 == "q"
      StrCpy $6 "Q"
    ${ElseIf} $6 == "r"
      StrCpy $6 "R"
    ${ElseIf} $6 == "s"
      StrCpy $6 "S"
    ${ElseIf} $6 == "t"
      StrCpy $6 "T"
    ${ElseIf} $6 == "u"
      StrCpy $6 "U"
    ${ElseIf} $6 == "v"
      StrCpy $6 "V"
    ${ElseIf} $6 == "w"
      StrCpy $6 "W"
    ${ElseIf} $6 == "x"
      StrCpy $6 "X"
    ${ElseIf} $6 == "y"
      StrCpy $6 "Y"
    ${ElseIf} $6 == "z"
      StrCpy $6 "Z"
    ${EndIf}
    StrCpy $7 "$7$6"
    IntOp $8 $8 + 1
    Goto egsoft_currency_upper_loop
  egsoft_currency_upper_done:
    StrCpy $EgsoftCurrency "$7"
    ${If} $EgsoftCurrency == ""
      StrCpy $EgsoftCurrency "EGP"
    ${EndIf}
FunctionEnd

Function EgsoftDevicePageCreate
  Call EgsoftDataDirInit
  ; لو الجهاز متثبت قبل كده، بنقرا اختياره القديم: الترقية ما تغيّرش دور الجهاز من غير قصد.
  StrCpy $EgsoftRole "main"
  StrCpy $EgsoftLink ""
  StrCpy $EgsoftBranch ""
  StrCpy $EgsoftCurrency "EGP"
  ReadINIStr $0 "${EGSOFT_DEVICE_INI}" "device" "role"
  ${If} $0 == ""
    ; نسخة اتنصبت قبل التغيير ده: بناخد الدور اللي البرنامج شغال بيه دلوقتي.
    ReadINIStr $0 "${EGSOFT_ROLE_MARKER}" "device" "role"
  ${EndIf}
  ${If} $0 == "sub"
    StrCpy $EgsoftRole "sub"
    ReadINIStr $EgsoftLink "${EGSOFT_DEVICE_INI}" "device" "link"
  ${Else}
    ReadINIStr $EgsoftBranch "${EGSOFT_DEVICE_INI}" "device" "branchName"
    ReadINIStr $1 "${EGSOFT_DEVICE_INI}" "device" "currency"
    ${If} $1 != ""
      StrCpy $EgsoftCurrency $1
    ${EndIf}
  ${EndIf}
  ; الكود المحفوظ من تثبيت قديم بيتطبّع بنفس طريقة الخانة: حروف كبيرة، من غير مسافات.
  Call EgsoftCurrencyNormalize

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ; عنوان الصفحة في شريط الهيدر، والسؤال نفسه تحته مباشرة. مفيش شرح زيادة على الصفحة.
  GetDlgItem $0 $HWNDPARENT 1037
  SendMessage $0 ${WM_SETTEXT} 0 "STR:نوع الجهاز"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:الجهاز ده رئيسي ولا فرعي؟"

  ${NSD_CreateRadioButton} 0 0 100% 12u "جهاز رئيسي (Main)"
  Pop $EgsoftRoleMain
  ${NSD_CreateRadioButton} 0 16u 100% 12u "جهاز فرعي (Sub)"
  Pop $EgsoftRoleSub

  ${If} $EgsoftRole == "sub"
    ${NSD_Check} $EgsoftRoleSub
  ${Else}
    ${NSD_Check} $EgsoftRoleMain
  ${EndIf}

  ; خانات الجهاز الرئيسي. نفس المكان اللي فيه خانة الاتصال، فأي دور بياخد نفس المساحة من غير فراغ.
  ${NSD_CreateLabel} 0 40u 100% 10u "اسم الفرع"
  Pop $EgsoftBranchLabel
  ${NSD_CreateText} 0 50u 100% 12u "$EgsoftBranch"
  Pop $EgsoftBranchInput
  ${NSD_CreateLabel} 0 68u 100% 10u "كود العملة"
  Pop $EgsoftCurrencyLabel
  ; قائمة قابلة للكتابة (CBS_DROPDOWN): فيها الأكواد الشائعة، والمستخدم بيكتب أي كود تاني بنفسه.
  ${NSD_CreateComboBox} 0 78u 100% 90u
  Pop $EgsoftCurrencyInput
  ${NSD_CB_AddString} $EgsoftCurrencyInput "EGP"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "SAR"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "AED"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "USD"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "EUR"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "KWD"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "QAR"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "JOD"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "MAD"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "DZD"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "TND"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "LYD"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "IQD"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "OMR"
  ${NSD_CB_AddString} $EgsoftCurrencyInput "BHD"
  ; بنكتب الكود المحفوظ في الخانة زي ما هو، حتى لو مش من الأكواد اللي في القائمة.
  ${NSD_SetText} $EgsoftCurrencyInput "$EgsoftCurrency"

  ; خانة الجهاز الفرعي بس: كود الاتصال من الجهاز الرئيسي.
  ${NSD_CreateLabel} 0 40u 100% 10u "كود الاتصال من الجهاز الرئيسي"
  Pop $EgsoftLinkLabel
  ${NSD_CreateText} 0 50u 100% 12u "$EgsoftLink"
  Pop $EgsoftLinkInput

  ${NSD_OnClick} $EgsoftRoleMain EgsoftRoleChanged
  ${NSD_OnClick} $EgsoftRoleSub EgsoftRoleChanged
  Call EgsoftRoleChanged

  nsDialogs::Show
FunctionEnd

Function EgsoftDevicePageLeave
  ${NSD_GetState} $EgsoftRoleSub $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $EgsoftRole "sub"
    ${NSD_GetText} $EgsoftLinkInput $EgsoftLink
    StrCpy $EgsoftBranch ""
    StrCpy $EgsoftCurrency ""

    ; بنشيل المسافات اللي بتيجي مع اللصق.
    ${Do}
      StrCpy $1 $EgsoftLink 1
      ${If} $1 == " "
        StrCpy $EgsoftLink $EgsoftLink "" 1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${Do}
      StrCpy $1 $EgsoftLink "" -1
      ${If} $1 == " "
        StrCpy $EgsoftLink $EgsoftLink -1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Loop}

    ${If} $EgsoftLink == ""
      MessageBox MB_ICONEXCLAMATION|MB_OK "الجهاز ده فرعي، فلازم تلصق كود الاتصال من الجهاز الرئيسي. لو الجهاز رئيسي، اختار «جهاز رئيسي»."
      Abort
    ${EndIf}

    ; الشكل: egsoft://connect?url=http://HOST:8000&key=...
    ; العنوان هو أول حاجة بعد علامة الاستفهام (البرنامج بيبنيه كده دايمًا).
    StrCpy $1 $EgsoftLink 21
    ${If} $1 != "egsoft://connect?url="
      MessageBox MB_ICONEXCLAMATION|MB_OK "الكود لازم يبدأ بـ egsoft://connect?url=http://...&key=... — انسخه من شاشة «إعدادات الجهاز ده» على الجهاز الرئيسي زي ما هو."
      Abort
    ${EndIf}

    StrCpy $2 $EgsoftLink "" 21
    ${If} $2 == ""
      MessageBox MB_ICONEXCLAMATION|MB_OK "الكود ناقص: مفيش عنوان للجهاز الرئيسي بعد url=."
      Abort
    ${EndIf}

    ; العنوان لازم يبقى http (مكتوب زي ما هو أو مشفّر %3A%2F%2F).
    StrCpy $3 $2 4
    ${If} $3 != "http"
      MessageBox MB_ICONEXCLAMATION|MB_OK "عنوان الجهاز الرئيسي لازم يبدأ بـ http:// — راجع الكود اللي نسخته."
      Abort
    ${EndIf}

    ; بندور على &key= في باقي الكود، والمفتاح لازم يكون بعده حاجة.
    StrCpy $3 $2
    StrCpy $4 0
    ${Do}
      StrCpy $5 $3 5
      ${If} $5 == "&key="
        StrCpy $4 1
        StrCpy $3 $3 "" 5
        ${ExitDo}
      ${EndIf}
      StrCpy $3 $3 "" 1
      ${If} $3 == ""
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${If} $4 == 0
      MessageBox MB_ICONEXCLAMATION|MB_OK "الكود ناقص: مفيش مفتاح اتصال (&key=) جواه. انسخ الكود كامل من الجهاز الرئيسي."
      Abort
    ${EndIf}
    ${If} $3 == ""
      MessageBox MB_ICONEXCLAMATION|MB_OK "مفتاح الاتصال في الكود فاضي. انسخ الكود كامل من الجهاز الرئيسي."
      Abort
    ${EndIf}
  ${Else}
    StrCpy $EgsoftRole "main"
    StrCpy $EgsoftLink ""

    ; اسم الفرع مطلوب على الجهاز الرئيسي: الرفع للوحة بيستخدمه، والبرنامج مش هيسأل عنه تاني.
    ${NSD_GetText} $EgsoftBranchInput $EgsoftBranch
    ${Do}
      StrCpy $1 $EgsoftBranch 1
      ${If} $1 == " "
        StrCpy $EgsoftBranch $EgsoftBranch "" 1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${Do}
      StrCpy $1 $EgsoftBranch "" -1
      ${If} $1 == " "
        StrCpy $EgsoftBranch $EgsoftBranch -1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${If} $EgsoftBranch == ""
      MessageBox MB_ICONEXCLAMATION|MB_OK "اكتب اسم الفرع (زي «الفرع الرئيسي»). الاسم ده بيظهر على لوحة المالك، ومش هيتسأل تاني من جوه البرنامج."
      Abort
    ${EndIf}

    ; الخانة قابلة للكتابة: بنشيل المسافات وبنحوّل الحروف لكبيرة، والفاضي يبقى EGP.
    ${NSD_GetText} $EgsoftCurrencyInput $EgsoftCurrency
    Call EgsoftCurrencyNormalize
  ${EndIf}
FunctionEnd

; ---------------------------------------------------------------------------------------------
; جدار الحماية على الجهاز الرئيسي: بوابة التطبيق بتسمع على المنفذ 8000، والأجهزة الفرعية بتوصل
; عليها من الشبكة المحلية. ويندوز بيمنع الاتصال ده لحد ما قاعدة دخول تتضاف، فالجهاز الفرعي بيقول
; «تعذر تحميل قاعدة المستخدمين» وهو شغال تمام.
;
; القاعدة على الشبكة المحلية بس (بروفايل private وعناوين LocalSubnet)، ومفيش أي قفل للجدار ولا
; فتح للمنفذ على الإنترنت. لو القاعدة موجودة بالفعل مفيش طلب صلاحية ولا رسالة.
; البرنامج بيعمل نفس الحاجة أول تشغيل (src/main/firewall.ts) لو المثبّت مالوش صلاحية.
; ---------------------------------------------------------------------------------------------
Function EgsoftEnsureFirewallRule
  nsExec::ExecToStack 'netsh advfirewall firewall show rule name=EGSOFT-POS-Branch-TCP-8000'
  Pop $0
  ${If} $0 == 0
    Return
  ${EndIf}

  ; الملف المساعد: القاعدتين في طلب صلاحية واحد.
  ClearErrors
  FileOpen $9 "$TEMP\egsoft-firewall.cmd" w
  IfErrors egsoft_firewall_end
  FileWrite $9 '@echo off$\r$\n'
  FileWrite $9 'chcp 65001 >nul$\r$\n'
  FileWrite $9 'netsh advfirewall firewall add rule name=EGSOFT-POS-Branch-TCP-8000 dir=in action=allow protocol=TCP localport=8000 profile=private remoteip=localsubnet enable=yes$\r$\n'
  FileWrite $9 'netsh advfirewall firewall add rule name=EGSOFT-POS-Branch-Program dir=in action=allow program="$INSTDIR\${PRODUCT_FILENAME}.exe" profile=private remoteip=localsubnet enable=yes$\r$\n'
  FileClose $9

  ; الأول من غير طلب صلاحية: المثبّت اللي اتشغل كمسؤول بيضيفها على طول.
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name=EGSOFT-POS-Branch-TCP-8000 dir=in action=allow protocol=TCP localport=8000 profile=private remoteip=localsubnet enable=yes'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name=EGSOFT-POS-Branch-Program dir=in action=allow program="$INSTDIR\${PRODUCT_FILENAME}.exe" profile=private remoteip=localsubnet enable=yes'

  nsExec::ExecToStack 'netsh advfirewall firewall show rule name=EGSOFT-POS-Branch-TCP-8000'
  Pop $0
  ${If} $0 == 0
    Delete "$TEMP\egsoft-firewall.cmd"
    Return
  ${EndIf}

  ; المثبّت مش مسؤول: طلب صلاحية واحد للملف المساعد. لو المستخدم رفض، التسطيب بيكمل عادي
  ; والبرنامج بيحاول تاني أول تشغيل.
  ExecShell "runas" "$TEMP\egsoft-firewall.cmd" "" SW_HIDE
  egsoft_firewall_end:
FunctionEnd

!macro customInstall
  ; اختيار المثبّت بيتكتب في المكان اللي البرنامج بيقراه منه أول تشغيل.
  ; الملف UTF-16LE مع BOM، عشان اسم الفرع بالعربي يتقرا صح، وReadINIStr بيقراه عادي في الترقية.
  Call EgsoftDataDirInit
  CreateDirectory "${EGSOFT_DIR}"
  ClearErrors
  FileOpen $0 "${EGSOFT_DEVICE_INI}" w
  IfErrors egsoft_ini_failed
  FileWriteByte $0 255
  FileWriteByte $0 254
  FileWriteUTF16LE $0 "[device]$\r$\n"
  FileWriteUTF16LE $0 "role=$EgsoftRole$\r$\n"
  FileWriteUTF16LE $0 "link=$EgsoftLink$\r$\n"
  FileWriteUTF16LE $0 "branchName=$EgsoftBranch$\r$\n"
  FileWriteUTF16LE $0 "currency=$EgsoftCurrency$\r$\n"
  FileClose $0
  Goto egsoft_ini_done
  egsoft_ini_failed:
    MessageBox MB_ICONEXCLAMATION|MB_OK "مش قادر أكتب اختيار الجهاز في مجلد ProgramData. شغّل التسطيب كمسؤول أو ظبط صلاحيات المجلد وبعدها أعد التسطيب — من غير الملف ده البرنامج مش هيعرف إذا كان الجهاز رئيسي ولا فرعي."
  egsoft_ini_done:

  ; جهاز فرعي: مفيش قاعدة بيانات على الجهاز خالص. بنشيل مجلد الباك اند اللي اتنسخ مع الملفات،
  ; فالجهاز بيبقى خفيف ومفيش عليه postgres ولا postgrest.
  ${If} $EgsoftRole == "sub"
    RMDir /r "$INSTDIR\resources\backend"
  ${EndIf}

  ; الجهاز الرئيسي بس هو اللي بيستقبل اتصال الأجهزة الفرعية على المنفذ 8000.
  ${If} $EgsoftRole == "main"
    Call EgsoftEnsureFirewallRule
  ${EndIf}
!macroend

!endif

; ---------------------------------------------------------------------------------------------
; قاعدة البيانات بتفضل شغالة بعد ما البرنامج يقفل، فملفاتها (postgres.exe و postgrest.exe)
; بتكون مقفولة على ويندوز. قبل ما المثبّت يستبدل الملفات، بنقفل الخدمة إغلاق نظيف.
; البيانات نفسها مش بتتمسح: القاعدة بتقوم تاني لوحدها مع الويندوز أو مع أول فتحة للبرنامج.
; ---------------------------------------------------------------------------------------------
!macro customInit
  ReadEnvStr $0 "PROGRAMDATA"
  ${If} $0 == ""
    StrCpy $0 "C:\ProgramData"
  ${EndIf}
  nsExec::ExecToLog '"$INSTDIR\resources\backend\pgsql\bin\pg_ctl.exe" -D "$0\EGSOFT\backend\pgdata" -m fast -w -t 30 stop'
  nsExec::ExecToLog 'taskkill /IM postgrest.exe /F'
!macroend

; ---------------------------------------------------------------------------------------------
; إلغاء التثبيت: بنشيل مهمة تشغيل قاعدة البيانات مع الويندوز، وبنقفل بوستجريس اللي سايبينه شغال.
; بيانات المحل نفسها (مجلد pgdata في ProgramData) مش بتتمسح: بتفضل زي ما هي لو البرنامج رجع اتثبت.
; ---------------------------------------------------------------------------------------------
!macro customUnInstall
  ReadEnvStr $0 "PROGRAMDATA"
  ${If} $0 == ""
    StrCpy $0 "C:\ProgramData"
  ${EndIf}
  nsExec::ExecToLog 'schtasks /Delete /TN "EGSOFT Database" /F'
  ; مهمة البوابة (بتفضل شغالة بعد قفل البرنامج) وقواعد جدار الحماية اللي اتضافت معاها
  nsExec::ExecToLog 'schtasks /Delete /TN "EGSOFT Gateway" /F'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name=EGSOFT-POS-Branch-TCP-8000'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name=EGSOFT-POS-Branch-Program'
  nsExec::ExecToLog 'taskkill /IM postgrest.exe /F'
  nsExec::ExecToLog '"$INSTDIR\resources\backend\pgsql\bin\pg_ctl.exe" -D "$0\EGSOFT\backend\pgdata" -m fast -w -t 30 stop'
!macroend
