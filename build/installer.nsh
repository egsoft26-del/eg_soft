; ---------------------------------------------------------------------------------------------
; التسطيب على خطوتين (وتلاتة على الجهاز الرئيسي): كود التثبيت، ونوع الجهاز، وشريط التقدم.
;
; 1) كود التثبيت: أول صفحة، وخانة نجوم. الكود هو نفسه باسورد اللايسنس، ولو غلط التسطيب مش بيكمل.
;    بيتأكد منه قبل ما أي ملف يتنسخ، وبيتكتب إثبات في install-code.ini عشان البرنامج يفتح من
;    غير ما يسأل تاني (src/main/installProof.ts و installGate.ts).
;
; 2) نوع الجهاز: رئيسي فيه قاعدة البيانات، ولا فرعي بيتصل بجهاز رئيسي بكود الاتصال
;    (ده كود اتصال أجهزة على الشبكة المحلية، مش كود مطعم ولا فرع).
;    الرئيسي بس هو اللي بيتسأل بعدها عن اسم المطعم واسم الفرع/المكان وكود العملة.
;    الفرعي ما بيتسألش عن أي حاجة تانية: اسم الفرع والعملة جايين جوّه كود الاتصال من
;    الجهاز الرئيسي، واسم المطعم بيقراه من قاعدة الرئيسي أول ما يتصل.
;
; مفيش أي كود بيتكتب هنا: كود المطعم وكود الفرع بيتولدوا أوتوماتيك على الجهاز
; (كود الفرع من رقم الجهاز نفسه، وكود المطعم من الموقع وقت التسجيل)، وتلاقيهم
; في «إعدادات الجهاز» جوه البرنامج عشان تربط الفرع بحسابك على موقع المالك.
;
; 3) شريط التقدم: بيعرض الخطوات بالعربي وهي بتتنفّذ (بيحفظ البيانات، بيجهّز الجهاز، بيفتح المنفذ).
;    تجهيز قاعدة البيانات نفسها بيحصل أول ما البرنامج يفتح، وشاشته بتعرض خطواته هناك.
;
; البيانات بتتكتب في C:\ProgramData\EGSOFT\installer-device.ini، والبرنامج بيقراها أول تشغيل
; (src/main/installerDevice.ts). مفيش شاشة جوه البرنامج بتغيّر الدور ولا العنوان ولا المفتاح
; ولا اسم المطعم ولا اسم الفرع ولا عملته.
;
; الملف ده بيتضمن قبل MUI2 في السكربت اللي electron-builder بيبنيه، فمفيش أي ماكرو من MUI
; مستخدم هنا: عنوان الصفحة بيتكتب مباشرة في كنترولات الهيدر (1037 و 1038).
; ---------------------------------------------------------------------------------------------

!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"

; شريط التقدم: بيتعرض بالتفاصيل مفتوحة، وكل خطوة بتتكتب بالعربي قبل ما تتنفّذ
; (customInstall تحت). شكل الشريط ملوّن زي برامج التسطيب المعروفة.
ShowInstDetails show
!define MUI_INSTFILESPAGE_PROGRESSBAR colored

!define EGSOFT_DIR "$EgsoftDataDir\EGSOFT"
!define EGSOFT_DEVICE_INI "$EgsoftDataDir\EGSOFT\installer-device.ini"
; علامة بيكتبها البرنامج نفسه كل تشغيل بالدور اللي شغال بيه، عشان الترقية تعرف تختار نفس الدور
; على الأجهزة اللي اتنصبت قبل ما يكون فيه ملف اختيار.
!define EGSOFT_ROLE_MARKER "$EgsoftDataDir\EGSOFT\device-role.ini"
; إثبات كود التثبيت. المثبّت بيكتبه بعد ما يتأكد إن الكود صح، والبرنامج بيقراه عشان
; يعرف إن التسطيب ده حصل بالكود الصح (src/main/installProof.ts).
!define EGSOFT_CODE_INI "$EgsoftDataDir\EGSOFT\install-code.ini"
; مشروع الموقع (Supabase) اللي الفرع ده بيرفع عليه. المثبّت بيسأل عنه في صفحة،
; وبيتكتب في نفس الملف اللي connect-site.bat وشاشة «إعدادات الجهاز» بيكتبوه،
; فالتلاتة ما يختلفوش أبدًا (src/main/siteConfig.ts).
!define EGSOFT_SITE_INI "$EgsoftDataDir\EGSOFT\site.ini"
; المشروع الحالي: بيتعرض في الصفحة جاهز، ولو صاحب المحل ما غيّرش حاجة الفرع بيمشي عليه.
!define EGSOFT_SITE_URL_DEFAULT "https://xwvkjeplbxwmgecxzhaj.supabase.co"
!define EGSOFT_SITE_KEY_DEFAULT "sb_publishable_8aHsd5DnAks7qAY-aLQfzw_GsNS0f2x"

; الصفحة ومتغيّراتها ودوالها بتتبني في مثبّت البرنامج بس. بناء إلغاء التثبيت بيستخدم نفس الملف
; من غير ما يركّب الصفحة، فأي حاجة هنا بتتبقى كود ميت وNSIS بيحذّر منها (6010 و6001).
!ifndef BUILD_UNINSTALLER

; مجلد البيانات المشترك. NSIS 3.0.4 (اللي electron-builder بيستخدمه) ماعندهوش ثابت ليه،
; فبنقراه من متغير البيئة — وهو نفس المجلد اللي البرنامج بيقراه (dataPath.ts).
Var EgsoftDataDir
Var EgsoftCodeLabel
Var EgsoftCodeInput
Var EgsoftCodeHint
Var EgsoftCode
Var EgsoftProof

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
; بيانات المطعم والفرع اللي بتتسأل هنا مرة واحدة ومش بتتغيّر من جوه البرنامج بعد كده.
Var EgsoftRestaurantLabel
Var EgsoftRestaurantInput
Var EgsoftRestaurant

; ---------------------------------------------------------------------------------------------
; كود التثبيت: أول صفحة في المثبّت.
;
; الكود هو نفسه باسورد اللايسنس (نفس الهاش اللي في src/main/licence-password.ts)، وبيتأكد
; منه هنا قبل ما أي ملف يتنسخ، فاللي معاه ملف المثبّت ما يقدرش يسطّب من غيره. الخانة بتعرض
; نجوم مش الكود نفسه، عشان الناس اللي واقفة جنب اللي بيسطّب.
;
; التحقق بيتم بـPowerShell بنفس الملح وعدد اللفات (PBKDF2-SHA256)، والكود بيتنقل لـPowerShell
; في متغير بيئة مش على سطر الأوامر عشان محدش يقراه من قائمة العمليات. الكود نفسه مش بيتكتب
; في أي ملف: اللي بيتكتب هو الإثبات بس (HMAC من الهاش).
;
; لو PowerShell مش قادر يشتغل على الجهاز، التسطيب بيكمل من غير إثبات، والبرنامج بيسأل عن
; الكود تاني أول ما يفتح (src/main/installGate.ts) — يعني القفل ما بيتفتحش في أي حالة.
;
; لو الجهاز اتسطّب قبل كده بالكود الصح، الإثبات موجود والصفحة بتتخطى (الترقية مش بتسأل).
; ---------------------------------------------------------------------------------------------

!macro customWelcomePage
  Page custom EgsoftInstallCodePageCreate EgsoftInstallCodePageLeave
!macroend

; هل في إثبات موجود من تسطيب سابق؟ $0 = 1 لو أيوة.
Function EgsoftInstallCodeAccepted
  StrCpy $0 0
  ClearErrors
  ReadINIStr $1 "${EGSOFT_CODE_INI}" "install" "proof"
  ${If} $1 != ""
    StrCpy $0 1
  ${EndIf}
FunctionEnd

Function EgsoftInstallCodePageCreate
  Call EgsoftDataDirInit
  Call EgsoftInstallCodeAccepted
  ${If} $0 == 1
    Abort
  ${EndIf}

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  GetDlgItem $0 $HWNDPARENT 1037
  SendMessage $0 ${WM_SETTEXT} 0 "STR:كود التثبيت"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:اكتب كود التثبيت عشان التسطيب يكمل"

  ${NSD_CreateLabel} 0 0 100% 20u "كود التثبيت هو نفسه باسورد اللايسنس بتاعك. من غيره التسطيب مش هيكمل."
  Pop $EgsoftCodeLabel

  ; خانة كلمة سر: الحروف بتظهر نجوم، واللي بيتكتب مش بيتعرض على الشاشة.
  ${NSD_CreatePassword} 0 26u 100% 13u ""
  Pop $EgsoftCodeInput

  ${NSD_CreateLabel} 0 44u 100% 20u "الكود بيتأكد منه قبل ما أي ملف يتنسخ، ومش بيتحفظ في أي ملف على الجهاز."
  Pop $EgsoftCodeHint

  ${NSD_SetFocus} $EgsoftCodeInput
  nsDialogs::Show
FunctionEnd

Function EgsoftInstallCodePageLeave
  ${NSD_GetText} $EgsoftCodeInput $EgsoftCode

  ; بنشيل المسافات اللي بتيجي مع اللصق.
  ${Do}
    StrCpy $1 $EgsoftCode 1
    ${If} $1 == " "
      StrCpy $EgsoftCode $EgsoftCode "" 1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
  ${Do}
    StrCpy $1 $EgsoftCode "" -1
    ${If} $1 == " "
      StrCpy $EgsoftCode $EgsoftCode -1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}

  ${If} $EgsoftCode == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "اكتب كود التثبيت. من غير الكود التسطيب مش هيكمل."
    Abort
  ${EndIf}

  StrCpy $EgsoftProof ""
  Call EgsoftCheckInstallCode
  ${If} $0 == 1
    StrCpy $EgsoftCode ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "كود التثبيت غلط. التسطيب مش هيكمل بالكود ده — راجع الكود واكتبه تاني."
    Abort
  ${ElseIf} $0 == 2
    MessageBox MB_ICONINFORMATION|MB_OK "مش قادر أتأكد من الكود على الجهاز ده دلوقتي. التسطيب هيكمل، والبرنامج هيطلب الكود تاني أول ما يفتح."
  ${EndIf}
FunctionEnd

; بيتأكد من الكود بنفس حساب البرنامج بالظبط (PBKDF2-SHA256، 210000 لفة، 32 بايت).
; $0 = 0 الكود صح والإثبات في $EgsoftProof، 1 الكود غلط، 2 مش قادر يتأكد.
Function EgsoftCheckInstallCode
  StrCpy $EgsoftProof ""
  StrCpy $0 2

  ; علامة التنصيص بتكسر تمرير القيمة لـSystem، وفي الحالة دي بنكمّل من غير تحقق
  ; (البرنامج هيسأل عن الكود أول ما يفتح).
  StrCpy $2 '"'
  StrCpy $3 0
  egsoft_code_scan:
    StrCpy $4 $EgsoftCode 1 $3
    ${If} $4 == ""
      Goto egsoft_code_scanned
    ${EndIf}
    ${If} $4 == $2
      Goto egsoft_code_done
    ${EndIf}
    IntOp $3 $3 + 1
    Goto egsoft_code_scan
  egsoft_code_scanned:

  ; سكربت PowerShell بيتكتب في TEMP وبيتشال بعد الاستخدام. مفيش أي سر جواه: ملح وهاش بس.
  ClearErrors
  FileOpen $9 "$TEMP\egsoft-install-code.ps1" w
  IfErrors egsoft_code_done
  FileWrite $9 "$$ErrorActionPreference = 'Stop'$\r$\n"
  FileWrite $9 "$$code = $$env:EGSOFT_INSTALL_CODE$\r$\n"
  FileWrite $9 "if ([string]::IsNullOrEmpty($$code)) { exit 2 }$\r$\n"
  FileWrite $9 "$$saltHex = 'e1350cc8e89c4f4c4b08a5ece62211a9'$\r$\n"
  FileWrite $9 "$$hashHex = '8deb9988d47cb7a876ba422557b0f311c54aca213e2aa23a78ddfde0c2b485df'$\r$\n"
  FileWrite $9 "try {$\r$\n"
  FileWrite $9 "  $$salt = [byte[]]::new(16)$\r$\n"
  FileWrite $9 "  for ($$i = 0; $$i -lt 16; $$i++) { $$salt[$$i] = [Convert]::ToByte($$saltHex.Substring($$i * 2, 2), 16) }$\r$\n"
  FileWrite $9 "  $$kdf = [System.Security.Cryptography.Rfc2898DeriveBytes]::new($$code, $$salt, 210000, [System.Security.Cryptography.HashAlgorithmName]::SHA256)$\r$\n"
  FileWrite $9 "  $$key = $$kdf.GetBytes(32)$\r$\n"
  FileWrite $9 "  $$hex = ($$key | ForEach-Object { $$_.ToString('x2') }) -join ''$\r$\n"
  FileWrite $9 "  if ($$hex -ne $$hashHex) { exit 1 }$\r$\n"
  FileWrite $9 "  $$hmac = [System.Security.Cryptography.HMACSHA256]::new($$key)$\r$\n"
  FileWrite $9 "  $$proof = ($$hmac.ComputeHash([System.Text.Encoding]::UTF8.GetBytes('egsoft-install-v1')) | ForEach-Object { $$_.ToString('x2') }) -join ''$\r$\n"
  FileWrite $9 "  [Console]::Out.Write($$proof)$\r$\n"
  FileWrite $9 "  exit 0$\r$\n"
  FileWrite $9 "} catch {$\r$\n"
  FileWrite $9 "  exit 2$\r$\n"
  FileWrite $9 "}$\r$\n"
  FileClose $9

  ; الكود في متغير بيئة، مش على سطر الأوامر: قائمة العمليات بتاعة ويندوز بتعرض الأوامر لكل حد.
  System::Call 'kernel32::SetEnvironmentVariable(t "EGSOFT_INSTALL_CODE", t "$EgsoftCode")'
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$TEMP\egsoft-install-code.ps1"'
  Pop $0
  Pop $1
  Delete "$TEMP\egsoft-install-code.ps1"
  System::Call 'kernel32::SetEnvironmentVariable(t "EGSOFT_INSTALL_CODE", t "")'

  ${If} $0 == 0
    StrCpy $EgsoftProof $1
    ; بنشيل أي سطر جديد أو مسافة في آخر المخرجات
    egsoft_code_trim:
      StrCpy $2 $EgsoftProof "" -1
      StrCmp $2 "$\r" egsoft_code_trim_cut
      StrCmp $2 "$\n" egsoft_code_trim_cut
      StrCmp $2 " " egsoft_code_trim_cut
      Goto egsoft_code_trim_done
    egsoft_code_trim_cut:
      StrCpy $EgsoftProof $EgsoftProof -1
      Goto egsoft_code_trim
    egsoft_code_trim_done:
    StrLen $2 $EgsoftProof
    ${If} $2 == 64
      StrCpy $0 0
    ${Else}
      StrCpy $EgsoftProof ""
      StrCpy $0 2
    ${EndIf}
  ${ElseIf} $0 == 1
    StrCpy $0 1
  ${Else}
    StrCpy $0 2
  ${EndIf}
  egsoft_code_done:
FunctionEnd

; صفحة بعد اختيار مجلد التثبيت.
!macro customPageAfterChangeDir
  ; ثلاث خطوات: نوع الجهاز، بيانات المطعم والفرع، والمشروع اللي الفرع بيرفع عليه.
  ; الأكواد مش بتتكتب في أي واحدة منهم.
  Page custom EgsoftRolePageCreate EgsoftRolePageLeave
  Page custom EgsoftDevicePageCreate EgsoftDevicePageLeave
  Page custom EgsoftSitePageCreate EgsoftSitePageLeave
!macroend

; ---------------------------------------------------------------------------------------------
; الصفحة الأولى بعد كود التثبيت: نوع الجهاز.
; أساسي: قاعدة البيانات والخدمة على الجهاز ده. فرعي: بيتصل بجهاز أساسي بكود الاتصال.
; كود الاتصال ده كود اتصال أجهزة على الشبكة المحلية، مش كود مطعم ولا كود فرع.
; ---------------------------------------------------------------------------------------------

; الفرعي بس هو اللي بيشوف خانة كود الاتصال.
Function EgsoftRoleChanged
  ${NSD_GetState} $EgsoftRoleSub $0
  ${If} $0 == ${BST_CHECKED}
    ShowWindow $EgsoftLinkLabel ${SW_SHOW}
    ShowWindow $EgsoftLinkInput ${SW_SHOW}
  ${Else}
    ShowWindow $EgsoftLinkLabel ${SW_HIDE}
    ShowWindow $EgsoftLinkInput ${SW_HIDE}
  ${EndIf}
FunctionEnd

Function EgsoftRolePageCreate
  Call EgsoftDataDirInit
  ; لو الجهاز متثبت قبل كده، بنقرا اختياره القديم: الترقية ما تغيّرش دور الجهاز من غير قصد.
  StrCpy $EgsoftRole "main"
  StrCpy $EgsoftLink ""
  ReadINIStr $0 "${EGSOFT_DEVICE_INI}" "device" "role"
  ${If} $0 == ""
    ReadINIStr $0 "${EGSOFT_ROLE_MARKER}" "device" "role"
  ${EndIf}
  ${If} $0 == "sub"
    StrCpy $EgsoftRole "sub"
    ReadINIStr $EgsoftLink "${EGSOFT_DEVICE_INI}" "device" "link"
  ${EndIf}

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  GetDlgItem $0 $HWNDPARENT 1037
  SendMessage $0 ${WM_SETTEXT} 0 "STR:نوع الجهاز"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:الجهاز ده أساسي ولا فرعي؟"

  ${NSD_CreateRadioButton} 0 0 100% 12u "جهاز أساسي (قاعدة البيانات على الجهاز ده)"
  Pop $EgsoftRoleMain
  ${NSD_CreateRadioButton} 0 16u 100% 12u "جهاز فرعي (بيتصل بجهاز أساسي)"
  Pop $EgsoftRoleSub
  ${If} $EgsoftRole == "sub"
    ${NSD_Check} $EgsoftRoleSub
  ${Else}
    ${NSD_Check} $EgsoftRoleMain
  ${EndIf}

  ${NSD_CreateLabel} 0 44u 100% 10u "كود الاتصال من الجهاز الأساسي"
  Pop $EgsoftLinkLabel
  ${NSD_CreateText} 0 54u 100% 12u "$EgsoftLink"
  Pop $EgsoftLinkInput

  ${NSD_OnClick} $EgsoftRoleMain EgsoftRoleChanged
  ${NSD_OnClick} $EgsoftRoleSub EgsoftRoleChanged
  Call EgsoftRoleChanged

  nsDialogs::Show
FunctionEnd

Function EgsoftRolePageLeave
  ${NSD_GetState} $EgsoftRoleSub $0
  ${If} $0 != ${BST_CHECKED}
    StrCpy $EgsoftRole "main"
    StrCpy $EgsoftLink ""
    Return
  ${EndIf}

  StrCpy $EgsoftRole "sub"
  ${NSD_GetText} $EgsoftLinkInput $EgsoftLink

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
    MessageBox MB_ICONEXCLAMATION|MB_OK "الجهاز ده فرعي، فلازم تلصق كود الاتصال من الجهاز الأساسي. لو الجهاز ده أساسي، اختار «جهاز أساسي»."
    Abort
  ${EndIf}

  ; الشكل: egsoft://connect?url=http://HOST:8000&key=...
  StrCpy $1 $EgsoftLink 21
  ${If} $1 != "egsoft://connect?url="
    MessageBox MB_ICONEXCLAMATION|MB_OK "الكود لازم يبدأ بـ egsoft://connect?url=http://...&key=... — انسخه من شاشة «إعدادات الجهاز» على الجهاز الأساسي زي ما هو."
    Abort
  ${EndIf}

  StrCpy $2 $EgsoftLink "" 21
  ${If} $2 == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "الكود ناقص: مفيش عنوان للجهاز الأساسي بعد url=."
    Abort
  ${EndIf}

  StrCpy $3 $2 4
  ${If} $3 != "http"
    MessageBox MB_ICONEXCLAMATION|MB_OK "عنوان الجهاز الأساسي لازم يبدأ بـ http:// — راجع الكود اللي نسخته."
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
    MessageBox MB_ICONEXCLAMATION|MB_OK "الكود ناقص: مفيش مفتاح اتصال (&key=) جواه. انسخ الكود كامل من الجهاز الأساسي."
    Abort
  ${EndIf}
  ${If} $3 == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "مفتاح الاتصال في الكود فاضي. انسخ الكود كامل من الجهاز الأساسي."
    Abort
  ${EndIf}
FunctionEnd

; كود العملة: خانة كتابة مش اختيار من قائمة، فبنطبّعه قبل ما يتخزن:
; بنشيل المسافات من الطرفين، وبنحوّل الحروف الإنجليزية لكبيرة، والفاضي يبقى EGP.
; نفس اللي البرنامج بيعمله في src/main/installerDevice.ts.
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

; ---------------------------------------------------------------------------------------------
; الصفحة التانية: بيانات المطعم والفرع.
; اسم المطعم وكود العملة على الجهاز الأساسي بس (الفرعي مالوش قاعدة بيانات ولا فواتير).
; اسم الفرع/المكان في الحالتين. مفيش أي كود بيتكتب: كود المطعم وكود الفرع بيتولدوا أوتوماتيك.
; ---------------------------------------------------------------------------------------------

; الفرعي بيشوف خانة اسم الفرع بس.
Function EgsoftDeviceFieldsChanged
  ${If} $EgsoftRole == "sub"
    ShowWindow $EgsoftRestaurantLabel ${SW_HIDE}
    ShowWindow $EgsoftRestaurantInput ${SW_HIDE}
    ShowWindow $EgsoftCurrencyLabel ${SW_HIDE}
    ShowWindow $EgsoftCurrencyInput ${SW_HIDE}
  ${Else}
    ShowWindow $EgsoftRestaurantLabel ${SW_SHOW}
    ShowWindow $EgsoftRestaurantInput ${SW_SHOW}
    ShowWindow $EgsoftCurrencyLabel ${SW_SHOW}
    ShowWindow $EgsoftCurrencyInput ${SW_SHOW}
  ${EndIf}
FunctionEnd

Function EgsoftDevicePageCreate
  Call EgsoftDataDirInit
  StrCpy $EgsoftRestaurant ""
  StrCpy $EgsoftBranch ""
  StrCpy $EgsoftCurrency ""
  ; الفرعي ما بيسألش عن أي حاجة غير كود التثبيت وكود الاتصال: اسم المطعم واسم الفرع والعملة
  ; بياخدهم من الجهاز الرئيسي (اسم الفرع والعملة جوّه كود الاتصال، واسم المطعم من قاعدة
  ; الرئيسي أول ما يتصل). فالصفحة دي بتتقفل للفرعي قبل ما تترسم.
  ${If} $EgsoftRole == "sub"
    ; ترقية لجهاز فرعي متسطب قبل التغيير ده: بنحتفظ باللي اتكتب وقتها بدل ما نمسحه.
    ReadINIStr $EgsoftBranch "${EGSOFT_DEVICE_INI}" "device" "branchName"
    ReadINIStr $1 "${EGSOFT_DEVICE_INI}" "device" "currency"
    ${If} $1 != ""
      StrCpy $EgsoftCurrency $1
    ${EndIf}
    Abort
  ${EndIf}
  ReadINIStr $EgsoftRestaurant "${EGSOFT_DEVICE_INI}" "device" "restaurantName"
  ReadINIStr $EgsoftBranch "${EGSOFT_DEVICE_INI}" "device" "branchName"
  ReadINIStr $1 "${EGSOFT_DEVICE_INI}" "device" "currency"
  ${If} $1 != ""
    StrCpy $EgsoftCurrency $1
  ${EndIf}
  ${If} $EgsoftCurrency == ""
    StrCpy $EgsoftCurrency "EGP"
  ${EndIf}
  ; الكود المحفوظ من تثبيت قديم بيتطبّع بنفس طريقة الخانة: حروف كبيرة، من غير مسافات.
  Call EgsoftCurrencyNormalize

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  GetDlgItem $0 $HWNDPARENT 1037
  SendMessage $0 ${WM_SETTEXT} 0 "STR:بيانات المطعم والفرع"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:اسم المطعم والفرع بيتكتبوا هنا مرة واحدة. الأكواد بتتولد أوتوماتيك."

  ${NSD_CreateLabel} 0 0 100% 10u "اسم المطعم"
  Pop $EgsoftRestaurantLabel
  ${NSD_CreateText} 0 10u 100% 12u "$EgsoftRestaurant"
  Pop $EgsoftRestaurantInput

  ${NSD_CreateLabel} 0 28u 100% 10u "كود العملة"
  Pop $EgsoftCurrencyLabel
  ${NSD_CreateComboBox} 0 38u 100% 90u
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
  ${NSD_SetText} $EgsoftCurrencyInput "$EgsoftCurrency"

  ${NSD_CreateLabel} 0 58u 100% 10u "اسم الفرع / المكان"
  Pop $EgsoftBranchLabel
  ${NSD_CreateText} 0 68u 100% 12u "$EgsoftBranch"
  Pop $EgsoftBranchInput

  Call EgsoftDeviceFieldsChanged

  nsDialogs::Show
FunctionEnd

Function EgsoftDevicePageLeave
  ; الصفحة دي للجهاز الرئيسي بس (الفرعي بيتخطاها في EgsoftDevicePageCreate).
  ; اسم المطعم: بيتحفظ في قاعدة البيانات أول تشغيل، ومفيش شاشة جوه البرنامج بتغيّره.
  ${NSD_GetText} $EgsoftRestaurantInput $EgsoftRestaurant
    ${Do}
      StrCpy $1 $EgsoftRestaurant 1
      ${If} $1 == " "
        StrCpy $EgsoftRestaurant $EgsoftRestaurant "" 1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${Do}
      StrCpy $1 $EgsoftRestaurant "" -1
      ${If} $1 == " "
        StrCpy $EgsoftRestaurant $EgsoftRestaurant -1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${If} $EgsoftRestaurant == ""
      MessageBox MB_ICONEXCLAMATION|MB_OK "اكتب اسم المطعم. الاسم ده بيظهر على عنوان البرنامج وعلى فاتورة العميل، ومش هيتسأل تاني من جوه البرنامج."
      Abort
    ${EndIf}

  ; الخانة قابلة للكتابة: بنشيل المسافات وبنحوّل الحروف لكبيرة، والفاضي يبقى EGP.
  ${NSD_GetText} $EgsoftCurrencyInput $EgsoftCurrency
  Call EgsoftCurrencyNormalize

  ; اسم الفرع / المكان: بيتسأل هنا على الجهاز الرئيسي بس، وهو آخر حاجة بتتسأل.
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
    MessageBox MB_ICONEXCLAMATION|MB_OK "اكتب اسم الفرع / المكان (زي «الفرع الرئيسي»). الاسم ده بيظهر على لوحة المالك، ومش هيتسأل تاني من جوه البرنامج."
    Abort
  ${EndIf}
FunctionEnd

; ---------------------------------------------------------------------------------------------
; جدار الحماية على الجهاز الرئيسي: بوابة التطبيق بتسمع على المنفذ 8000، والأجهزة الفرعية بتوصل
; عليها من الشبكة المحلية. ويندوز بيمنع الاتصال ده لحد ما قاعدة دخول تتضاف، فالجهاز الفرعي بيقول
; «تعذر تحميل قاعدة المستخدمين» وهو شغال تمام.
;
; القاعدة على الشبكة المحلية بس (عناوين LocalSubnet)، ومفيش أي قفل للجدار ولا فتح للمنفذ على
; الإنترنت. المثبّت بيعملها لوحده وهو شغال كمسؤول، من غير أي خطوة على صاحب المحل.
; البرنامج بيعمل نفس الحاجة أول تشغيل (src/main/firewall.ts) لو المثبّت مالوش صلاحية.
; ---------------------------------------------------------------------------------------------
Function EgsoftEnsureFirewallRule
  ; القاعدة كانت بتتضاف على بروفايل private بس. ويندوز بيعتبر شبكة المحل الجديدة «عامة» كتير،
  ; والقاعدة ما بتطبقش عليها، فالمنفذ يبقى مقفول والأجهزة الفرعية ما توصلش. وكمان قاعدة «منع»
  ; للبرنامج بتتعمل لما حد يلغي سؤال الفايروول، وهي بتغلب أي قاعدة سماح.
  ; عشان كده: بنشيل قواعدنا القديمة، بنضيف على كل البروفايلات (لسه على الشبكة المحلية بس)،
  ; وبنقفل أي قاعدة منع على البرنامج. كله من الملفات المساعدة، من غير أي خطوة على صاحب المحل.
  ClearErrors

  ; سكربت PowerShell لقواعد المنع (netsh ما بيعرفش يدوّر بالبرنامج).
  FileOpen $8 "$TEMP\egsoft-firewall.ps1" w
  IfErrors egsoft_firewall_end
  FileWrite $8 '$$ErrorActionPreference = "SilentlyContinue"$\r$\n'
  FileWrite $8 '$$exe = "$INSTDIR\${PRODUCT_FILENAME}.exe"$\r$\n'
  FileWrite $8 'Get-NetFirewallRule -Direction Inbound -Action Block -Enabled True | ForEach-Object {$\r$\n'
  FileWrite $8 '  $$a = $$_ | Get-NetFirewallApplicationFilter$\r$\n'
  FileWrite $8 '  if ($$a -and $$a.Program -and ($$a.Program -ieq $$exe)) { Disable-NetFirewallRule -Name $$_.Name }$\r$\n'
  FileWrite $8 '}$\r$\n'
  FileClose $8

  FileOpen $9 "$TEMP\egsoft-firewall.cmd" w
  IfErrors egsoft_firewall_end
  FileWrite $9 '@echo off$\r$\n'
  FileWrite $9 'chcp 65001 >nul$\r$\n'
  FileWrite $9 'netsh advfirewall firewall delete rule name=EGSOFT-POS-Branch-TCP-8000$\r$\n'
  FileWrite $9 'netsh advfirewall firewall delete rule name=EGSOFT-POS-Branch-Program$\r$\n'
  FileWrite $9 'netsh advfirewall firewall add rule name=EGSOFT-POS-Branch-TCP-8000 dir=in action=allow protocol=TCP localport=8000 profile=any remoteip=localsubnet,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 enable=yes$\r$\n'
  FileWrite $9 'netsh advfirewall firewall add rule name=EGSOFT-POS-Branch-Program dir=in action=allow program="$INSTDIR\${PRODUCT_FILENAME}.exe" profile=any remoteip=localsubnet,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 enable=yes$\r$\n'
  FileWrite $9 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%TEMP%\egsoft-firewall.ps1"$\r$\n'
  FileClose $9

  ; المثبّت شغال كمسؤول في الحالة العادية، فالملف بيتنفذ على طول من غير أي طلب صلاحية.
  nsExec::ExecToLog '"$TEMP\egsoft-firewall.cmd"'

  nsExec::ExecToStack 'netsh advfirewall firewall show rule name=EGSOFT-POS-Branch-TCP-8000'
  Pop $0
  ${If} $0 == 0
    Delete "$TEMP\egsoft-firewall.cmd"
    Delete "$TEMP\egsoft-firewall.ps1"
    Return
  ${EndIf}

  ; المثبّت مش مسؤول: طلب صلاحية واحد للملف المساعد. لو المستخدم رفض، التسطيب بيكمل عادي
  ; والبرنامج بيحاول تاني أول تشغيل لوحده.
  ExecShell "runas" "$TEMP\egsoft-firewall.cmd" "" SW_HIDE
  egsoft_firewall_end:
FunctionEnd

; ---------------------------------------------------------------------------------------------
; صفحة مشروع الموقع: الفرع ده بيرفع بياناته على مشروع Supabase واحد.
;
; كل فروع المحل ممكن تبقى على نفس المشروع، أو كل فرع على مشروعه لوحده — الاختيار هنا.
; الخانتين بيتعرضوا جاهزين بالمشروع الحالي، فلو مش عايز تغيّر حاجة كمّل على طول.
;
; اللي بيتكتب: C:\ProgramData\EGSOFT\site.ini — نفس الملف اللي connect-site.bat وشاشة
; «إعدادات الجهاز» جوه البرنامج بيكتبوه (src/main/siteConfig.ts). مسح الخانتين معناه
; «سيب المشروع الافتراضي اللي جوه النسخة»، والملف بيتشال ساعتها.
;
; الصفحة دي ما بتوقفش التسطيب أبدًا: أي قيمة ناقصة أو شكلها غلط بتترفض بخانتها بس.
; ---------------------------------------------------------------------------------------------

Var EgsoftSiteUrlLabel
Var EgsoftSiteUrlInput
Var EgsoftSiteKeyLabel
Var EgsoftSiteKeyInput
Var EgsoftSiteHint
Var EgsoftSiteUrl
Var EgsoftSiteKey

; بيشيل المسافات من أول وآخر النص (لصق من المتصفح بيجيب مسافات كتير).
Function EgsoftTrimSite
  ; $0 = النص، بيرجع من غير مسافات في الطرفين
  ${Do}
    StrCpy $1 $0 1
    ${If} $1 == " "
      StrCpy $0 $0 "" 1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
  ${Do}
    StrCpy $1 $0 "" -1
    ${If} $1 == " "
      StrCpy $0 $0 -1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
FunctionEnd

Function EgsoftSitePageCreate
  Call EgsoftDataDirInit
  ; المشروع المحفوظ من تسطيب سابق (ترقية): بنعرضه هو، وإلا المشروع الافتراضي.
  StrCpy $EgsoftSiteUrl ""
  StrCpy $EgsoftSiteKey ""
  ReadINIStr $0 "${EGSOFT_SITE_INI}" "site" "url"
  ${If} $0 != ""
    StrCpy $EgsoftSiteUrl $0
  ${EndIf}
  ReadINIStr $0 "${EGSOFT_SITE_INI}" "site" "key"
  ${If} $0 != ""
    StrCpy $EgsoftSiteKey $0
  ${EndIf}
  ${If} $EgsoftSiteUrl == ""
    StrCpy $EgsoftSiteUrl "${EGSOFT_SITE_URL_DEFAULT}"
  ${EndIf}
  ${If} $EgsoftSiteKey == ""
    StrCpy $EgsoftSiteKey "${EGSOFT_SITE_KEY_DEFAULT}"
  ${EndIf}

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  GetDlgItem $0 $HWNDPARENT 1037
  SendMessage $0 ${WM_SETTEXT} 0 "STR:مشروع الموقع"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:الفرع ده بيرفع بياناته على مشروع Supabase واحد. سيبها زي ما هي لو كل الفروع على نفس المشروع."

  ${NSD_CreateLabel} 0 0 100% 20u "رابط المشروع (Project URL). لو الفرع ده على مشروع لوحده، غيّر الرابط والمفتاح. مسح الخانتين معناه استخدام المشروع الافتراضي."
  Pop $EgsoftSiteUrlLabel

  ${NSD_CreateText} 0 22u 100% 12u "$EgsoftSiteUrl"
  Pop $EgsoftSiteUrlInput

  ${NSD_CreateLabel} 0 42u 100% 10u "المفتاح المنشور (publishable key)"
  Pop $EgsoftSiteKeyLabel

  ${NSD_CreateText} 0 52u 100% 12u "$EgsoftSiteKey"
  Pop $EgsoftSiteKeyInput

  ${NSD_CreateLabel} 0 72u 100% 24u "المفتاح ده هو المفتاح المنشور بس (sb_publishable_... أو anon). مفتاح الخدمة (service_role) مش بيستخدمه البرنامج. تقدر تغيّر المشروع بعد التسطيب من ملف connect-site.bat اللي جنب البرنامج."
  Pop $EgsoftSiteHint

  nsDialogs::Show
FunctionEnd

Function EgsoftSitePageLeave
  ${NSD_GetText} $EgsoftSiteUrlInput $EgsoftSiteUrl
  ${NSD_GetText} $EgsoftSiteKeyInput $EgsoftSiteKey

  ; مسافات اللصق بتتشال من الطرفين.
  StrCpy $0 $EgsoftSiteUrl
  Call EgsoftTrimSite
  StrCpy $EgsoftSiteUrl $0
  StrCpy $0 $EgsoftSiteKey
  Call EgsoftTrimSite
  StrCpy $EgsoftSiteKey $0

  ; مسح الخانتين = المشروع الافتراضي اللي جوه النسخة، ومفيش ملف بيتكتب.
  ${If} $EgsoftSiteUrl == ""
  ${AndIf} $EgsoftSiteKey == ""
    Delete "${EGSOFT_SITE_INI}"
    Return
  ${EndIf}

  ; https:// بتتضاف لو ناقصة، والسلاش في الآخر بيتشال.
  StrCpy $1 $EgsoftSiteUrl 4
  ${If} $1 != "http"
    StrCpy $EgsoftSiteUrl "https://$EgsoftSiteUrl"
  ${EndIf}
  ${Do}
    StrCpy $1 $EgsoftSiteUrl "" -1
    ${If} $1 == "/"
      StrCpy $EgsoftSiteUrl $EgsoftSiteUrl -1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}

  ; فحص بسيط للشكل: رابط فيه نقطة، ومفتاح طويل بما يكفي.
  StrCpy $1 $EgsoftSiteUrl 8
  ${If} $1 != "https://"
  ${AndIf} $1 != "http:///"
    ${If} $1 != "http:// "
      StrCpy $2 $EgsoftSiteUrl 7
      ${If} $2 != "http://"
        MessageBox MB_OK|MB_ICONEXCLAMATION "الرابط لازم يبدأ بـ https:// ويكون عنوان مشروع زي https://abcdefgh.supabase.co"
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}

  StrLen $1 $EgsoftSiteKey
  ${If} $1 < 20
    MessageBox MB_OK|MB_ICONEXCLAMATION "المفتاح المنشور ناقص. الصقه كامل من Project Settings > API keys، أو امسح الخانتين لاستخدام المشروع الافتراضي."
    Abort
  ${EndIf}

  CreateDirectory "${EGSOFT_DIR}"
  Delete "${EGSOFT_SITE_INI}"
  WriteINIStr "${EGSOFT_SITE_INI}" "site" "url" "$EgsoftSiteUrl"
  WriteINIStr "${EGSOFT_SITE_INI}" "site" "key" "$EgsoftSiteKey"
FunctionEnd

!macro customInstall
  ; خطوات التسطيب بالعربي في شريط التقدم، خطوة ورا خطوة، زي برامج التسطيب المعروفة.
  SetDetailsPrint both
  DetailPrint "بيحفظ بيانات المطعم والفرع..."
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
  FileWriteUTF16LE $0 "restaurantName=$EgsoftRestaurant$\r$\n"
  FileClose $0
  Goto egsoft_ini_done
  egsoft_ini_failed:
    MessageBox MB_ICONEXCLAMATION|MB_OK "مش قادر أكتب اختيار الجهاز في مجلد ProgramData. شغّل التسطيب كمسؤول أو ظبط صلاحيات المجلد وبعدها أعد التسطيب — من غير الملف ده البرنامج مش هيعرف إذا كان الجهاز رئيسي ولا فرعي."
  egsoft_ini_done:

  ; إثبات كود التثبيت: بيتكتب بس لو الكود اتأكد منه في الصفحة الأولى. البرنامج بيقراه
  ; أول ما يفتح، ولو مش موجود بيسأل عن الكود تاني (src/main/installProof.ts).
  ${If} $EgsoftProof != ""
    ClearErrors
    FileOpen $0 "${EGSOFT_CODE_INI}" w
    IfErrors egsoft_code_ini_failed
    FileWriteByte $0 255
    FileWriteByte $0 254
    FileWriteUTF16LE $0 "[install]$\r$\n"
    FileWriteUTF16LE $0 "proof=$EgsoftProof$\r$\n"
    FileClose $0
    Goto egsoft_code_ini_done
    egsoft_code_ini_failed:
      MessageBox MB_ICONINFORMATION|MB_OK "الكود اتأكد منه، بس مش قادر أكتب ملف الإثبات في مجلد ProgramData. البرنامج هيسأل عن كود التثبيت أول ما يفتح."
    egsoft_code_ini_done:
  ${EndIf}

  ; جهاز فرعي: مفيش قاعدة بيانات على الجهاز خالص. بنشيل مجلد الباك اند اللي اتنسخ مع الملفات،
  ; فالجهاز بيبقى خفيف ومفيش عليه postgres ولا postgrest.
  ${If} $EgsoftRole == "sub"
    DetailPrint "بيجهّز الجهاز كفرع: بيشيل قاعدة البيانات المحلية..."
    RMDir /r "$INSTDIR\resources\backend"
  ${EndIf}

  ; الجهاز الرئيسي بس هو اللي بيستقبل اتصال الأجهزة الفرعية على المنفذ 8000.
  ${If} $EgsoftRole == "main"
    DetailPrint "بيفتح المنفذ 8000 للأجهزة الفرعية على الشبكة المحلية..."
    Call EgsoftEnsureFirewallRule
  ${EndIf}

  ; قاعدة البيانات نفسها بتتجهّز أول ما البرنامج يفتح، والشاشة بتوريه الخطوات هناك
  ; (بيجهّز قاعدة البيانات، بيشغّل الخدمة، بيرفع بيانات الفرع).
  DetailPrint "خلصت خطوات التسطيب. البرنامج هيكمّل تجهيز قاعدة البيانات أول ما يفتح."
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
