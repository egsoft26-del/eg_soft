; ---------------------------------------------------------------------------------------------
; التسطيب على ثلاث خطوات: كود التثبيت، بيانات المطعم والفرع، وبعدها شريط التقدم.
;
; 1) كود التثبيت: أول صفحة، وخانة نجوم. الكود هو نفسه باسورد اللايسنس، ولو غلط التسطيب مش بيكمل.
;    بيتأكد منه قبل ما أي ملف يتنسخ، وبيتكتب إثبات في install-code.ini عشان البرنامج يفتح من
;    غير ما يسأل تاني (src/main/installProof.ts و installGate.ts).
;
; 2) بيانات المطعم والفرع: بتتسأل مرة واحدة هنا ومش بتتغيّر من جوه البرنامج بعد كده.
;      مطعم جديد (الجهاز الرئيسي): اسم المطعم، اسم الفرع/المكان، كود الفرع، كود العملة
;          (أي كود بيكتبه، زي EGP أو AED).
;      كود الفرع بيتولد في الصفحة نفسها أول ما تفتح، وبيتعرض للقراءة بس: مفيش حد بيكتبه بإيده،
;      واللي بيظهر على الشاشة هو نفسه اللي بيتحفظ في installer-device.ini.
;      فرع تابع لمطعم موجود: كود المطعم اللي الفرع تابع له، وكود الاتصال من الجهاز الرئيسي
;          (egsoft://connect?url=...&key=...)، ومعاهم اسم الفرع وكود الفرع. وبعد نسخ الملفات
;          بنشيل مجلد قاعدة البيانات من مجلد التثبيت، فالجهاز يبقى خفيف ومفيش عليه postgres
;          ولا postgrest خالص.
;
; 3) شريط التقدم: بيعرض الخطوات بالعربي وهي بتتنفّذ (بيحفظ البيانات، بيجهّز الجهاز، بيفتح المنفذ).
;    تجهيز قاعدة البيانات نفسها بيحصل أول ما البرنامج يفتح، وشاشته بتعرض خطواته هناك.
;
; البيانات بتتكتب في C:\ProgramData\EGSOFT\installer-device.ini، والبرنامج بيقراها أول تشغيل
; (src/main/installerDevice.ts). مفيش شاشة جوه البرنامج بتغيّر الدور ولا العنوان ولا المفتاح
; ولا اسم المطعم ولا اسم الفرع ولا كوده ولا عملته.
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

; EM_SETREADONLY: بتخلّي خانة الكتابة للقراءة بس (WinMessages.nsh مش بيجيبه في كل نسخة).
!define EGSOFT_EM_SETREADONLY 0x00CF

!define EGSOFT_DIR "$EgsoftDataDir\EGSOFT"
!define EGSOFT_DEVICE_INI "$EgsoftDataDir\EGSOFT\installer-device.ini"
; علامة بيكتبها البرنامج نفسه كل تشغيل بالدور اللي شغال بيه، عشان الترقية تعرف تختار نفس الدور
; على الأجهزة اللي اتنصبت قبل ما يكون فيه ملف اختيار.
!define EGSOFT_ROLE_MARKER "$EgsoftDataDir\EGSOFT\device-role.ini"
; إثبات كود التثبيت. المثبّت بيكتبه بعد ما يتأكد إن الكود صح، والبرنامج بيقراه عشان
; يعرف إن التسطيب ده حصل بالكود الصح (src/main/installProof.ts).
!define EGSOFT_CODE_INI "$EgsoftDataDir\EGSOFT\install-code.ini"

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
Var EgsoftBranchCodeLabel
Var EgsoftBranchCodeInput
Var EgsoftBranchCode
; كود الفرع بيتحسب قبل ما الصفحة تتعرض، فمحتاج متغيرات مساعدة للحساب.
Var EgsoftHexMap
Var EgsoftHexOut
Var EgsoftRandByte
Var EgsoftRandomOk
Var EgsoftByte1
Var EgsoftByte2
Var EgsoftByte3
Var EgsoftByte4
; كود المطعم: الفرع التابع لمطعم موجود بيدخله عشان يتسجل تحت المطعم الصح على الموقع.
Var EgsoftShopCodeLabel
Var EgsoftShopCodeInput
Var EgsoftShopCode
Var EgsoftSetupMode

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
  Page custom EgsoftDevicePageCreate EgsoftDevicePageLeave
!macroend

; كل اختيار بيشوف خاناته هو بس، والباقي بيتشال من الصفحة خالص (مش بيتعطّل):
; مطعم جديد: اسم المطعم وكود العملة. فرع تابع لمطعم موجود: كود الاتصال.
; اسم الفرع بيتسأل في الحالتين، وكود الفرع بيتولد لوحده وبيتعرض للقراءة بس في الحالتين،
; فالصفحة تفضل قصيرة ومفيش خانة زيادة.
Function EgsoftRoleChanged
  ${NSD_GetState} $EgsoftRoleSub $0
  ${If} $0 == ${BST_CHECKED}
    ShowWindow $EgsoftRestaurantLabel ${SW_HIDE}
    ShowWindow $EgsoftRestaurantInput ${SW_HIDE}
    ShowWindow $EgsoftShopCodeLabel ${SW_SHOW}
    ShowWindow $EgsoftShopCodeInput ${SW_SHOW}
    ShowWindow $EgsoftCurrencyLabel ${SW_HIDE}
    ShowWindow $EgsoftCurrencyInput ${SW_HIDE}
    ShowWindow $EgsoftLinkLabel ${SW_SHOW}
    ShowWindow $EgsoftLinkInput ${SW_SHOW}
  ${Else}
    ShowWindow $EgsoftRestaurantLabel ${SW_SHOW}
    ShowWindow $EgsoftRestaurantInput ${SW_SHOW}
    ShowWindow $EgsoftShopCodeLabel ${SW_HIDE}
    ShowWindow $EgsoftShopCodeInput ${SW_HIDE}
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

; ---------------------------------------------------------------------------------------------
; كود الفرع: بيتولد أول ما صفحة بيانات المطعم والفرع تفتح، فالخانة ما تفضلش فاضية أبدًا واللي
; بيتعرض على الشاشة هو نفسه اللي بيتحفظ في installer-device.ini. الشكل زي القديم: BR-XXXXXXXX.
;
; مفيش نت: الكود بيتولد من الجهاز نفسه.
;
; الترقية: لو installer-device.ini فيه كود فرع من تسطيب قديم، مش بنولّد واحد جديد — الفرع ممكن
; يكون اتسجل على الموقع بالكود ده، وتغييره بيلخبطه مع فرع تاني.
; ---------------------------------------------------------------------------------------------

; بيحوّل بايت واحد ($EgsoftRandByte) لحرفين hex وبيضيفهم في آخر $EgsoftHexOut.
Function EgsoftBranchCodeHexAppend
  StrCpy $2 $EgsoftRandByte
  IntOp $3 $2 / 16
  IntOp $2 $2 % 16
  StrCpy $4 $EgsoftHexMap 1 $3
  StrCpy $5 $EgsoftHexMap 1 $2
  StrCpy $EgsoftHexOut "$EgsoftHexOut$4$5"
FunctionEnd

; المصدر الأول: أربعة بايت من مولّد الأرقام العشوائية اللي جوه ويندوز (advapi32!SystemFunction036).
; مفيش ملفات ولا PowerShell. لو فشل، بنجيب GUID من PowerShell. ولو ده كمان فشل، بنكمّل من عدّاد
; التشغيل ورقم العملية. التلاتة بيكتبوا 8 خانات hex، فالخانة ما تفضلش فاضية في أي حالة.
Function EgsoftBranchCodeFromSystem
  StrCpy $EgsoftHexOut ""
  StrCpy $EgsoftRandomOk 0

  System::Alloc 4
  Pop $3
  ${If} $3 != 0
    System::Call 'advapi32::SystemFunction036(p r3, i 4)i .r4'
    ${If} $4 == 1
      System::Call '*$3(&i1 .r5, &i1 .r6, &i1 .r7, &i1 .r8)'
      StrCpy $EgsoftByte1 $5
      StrCpy $EgsoftByte2 $6
      StrCpy $EgsoftByte3 $7
      StrCpy $EgsoftByte4 $8
      StrCpy $EgsoftRandomOk 1
    ${EndIf}
    System::Free $3
  ${EndIf}

  ${If} $EgsoftRandomOk == 1
    StrCpy $EgsoftRandByte $EgsoftByte1
    Call EgsoftBranchCodeHexAppend
    StrCpy $EgsoftRandByte $EgsoftByte2
    Call EgsoftBranchCodeHexAppend
    StrCpy $EgsoftRandByte $EgsoftByte3
    Call EgsoftBranchCodeHexAppend
    StrCpy $EgsoftRandByte $EgsoftByte4
    Call EgsoftBranchCodeHexAppend
  ${EndIf}
FunctionEnd

Function EgsoftBranchCodeFromPowerShell
  StrCpy $EgsoftHexOut ""

  ClearErrors
  FileOpen $9 "$TEMP\egsoft-branch-code.ps1" w
  IfErrors egsoft_branch_code_ps_done
  FileWrite $9 "$$ErrorActionPreference = 'Stop'$\r$\n"
  FileWrite $9 "try {$\r$\n"
  FileWrite $9 "  [Console]::Out.Write([guid]::NewGuid().ToString('N').Substring(0, 8).ToUpper())$\r$\n"
  FileWrite $9 "} catch {$\r$\n"
  FileWrite $9 "  exit 2$\r$\n"
  FileWrite $9 "}$\r$\n"
  FileClose $9

  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$TEMP\egsoft-branch-code.ps1"'
  Pop $0
  Pop $1
  Delete "$TEMP\egsoft-branch-code.ps1"
  ${If} $0 != 0
    Goto egsoft_branch_code_ps_done
  ${EndIf}

  ; بنشيل أي سطر جديد أو مسافة في آخر المخرجات.
  egsoft_branch_code_ps_trim:
    StrCpy $2 $1 "" -1
    StrCmp $2 "$\r" egsoft_branch_code_ps_cut
    StrCmp $2 "$\n" egsoft_branch_code_ps_cut
    StrCmp $2 " " egsoft_branch_code_ps_cut
    Goto egsoft_branch_code_ps_trimmed
  egsoft_branch_code_ps_cut:
    StrCpy $1 $1 -1
    Goto egsoft_branch_code_ps_trim
  egsoft_branch_code_ps_trimmed:
  StrLen $2 $1
  ${If} $2 == 8
    StrCpy $EgsoftHexOut $1
  ${EndIf}

  egsoft_branch_code_ps_done:
FunctionEnd

Function EgsoftBranchCodeFromClock
  StrCpy $EgsoftHexOut ""
  ; عدّاد التشغيل XOR رقم العملية: بيختلف مع كل تسطيب، وبيتكتب 8 خانات hex.
  System::Call 'kernel32::GetTickCount()i .r6'
  System::Call 'kernel32::GetCurrentProcessId()i .r7'
  IntOp $6 $6 ^ $7
  StrCpy $9 8
  egsoft_branch_code_clock_loop:
    IntOp $3 $6 & 15
    StrCpy $4 $EgsoftHexMap 1 $3
    StrCpy $EgsoftHexOut "$4$EgsoftHexOut"
    IntOp $6 $6 >> 4
    IntOp $9 $9 - 1
    ${If} $9 > 0
      Goto egsoft_branch_code_clock_loop
    ${EndIf}
FunctionEnd

Function EgsoftBranchCodeGenerate
  ; الصفحة بتستدعي الدالة دي وهي محتفظة بالدور في $0، فبنرجّعه زي ما كان.
  Push $0
  Push $1
  StrCpy $EgsoftBranchCode ""
  StrCpy $EgsoftHexMap "0123456789ABCDEF"
  StrCpy $EgsoftHexOut ""

  ; PowerShell الأول لأنه مستخدم بالفعل في نفس المثبّت (كود التثبيت) ومخرجه مضمون الشكل،
  ; وبعده مولّد ويندوز نفسه، وبعده عدّاد التشغيل.
  Call EgsoftBranchCodeFromPowerShell
  ${If} $EgsoftHexOut == ""
    Call EgsoftBranchCodeFromSystem
  ${EndIf}
  ${If} $EgsoftHexOut == ""
    Call EgsoftBranchCodeFromClock
  ${EndIf}

  StrLen $1 $EgsoftHexOut
  ${If} $1 == 8
    StrCpy $EgsoftBranchCode "BR-$EgsoftHexOut"
  ${EndIf}
  Pop $1
  Pop $0
FunctionEnd

Function EgsoftDevicePageCreate
  Call EgsoftDataDirInit
  ; لو الجهاز متثبت قبل كده، بنقرا اختياره القديم: الترقية ما تغيّرش دور الجهاز من غير قصد.
  StrCpy $EgsoftRole "main"
  StrCpy $EgsoftLink ""
  StrCpy $EgsoftBranch ""
  StrCpy $EgsoftCurrency "EGP"
  StrCpy $EgsoftRestaurant ""
  StrCpy $EgsoftBranchCode ""
  StrCpy $EgsoftShopCode ""
  ReadINIStr $0 "${EGSOFT_DEVICE_INI}" "device" "role"
  ${If} $0 == ""
    ; نسخة اتنصبت قبل التغيير ده: بناخد الدور اللي البرنامج شغال بيه دلوقتي.
    ReadINIStr $0 "${EGSOFT_ROLE_MARKER}" "device" "role"
  ${EndIf}
  ReadINIStr $EgsoftRestaurant "${EGSOFT_DEVICE_INI}" "device" "restaurantName"
  ReadINIStr $EgsoftBranchCode "${EGSOFT_DEVICE_INI}" "device" "branchCode"
  ; مفيش كود محفوظ من تسطيب قديم؟ يبقى بيتولد هنا قبل ما الصفحة تتعرض، والخانة بتفتح مليانة.
  ${If} $EgsoftBranchCode == ""
    Call EgsoftBranchCodeGenerate
  ${EndIf}
  ReadINIStr $EgsoftShopCode "${EGSOFT_DEVICE_INI}" "device" "restaurantCode"
  ${If} $0 == "sub"
    StrCpy $EgsoftRole "sub"
    ReadINIStr $EgsoftLink "${EGSOFT_DEVICE_INI}" "device" "link"
    ReadINIStr $EgsoftBranch "${EGSOFT_DEVICE_INI}" "device" "branchName"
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
  SendMessage $0 ${WM_SETTEXT} 0 "STR:بيانات المطعم والفرع"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:البيانات دي بتتكتب هنا مرة واحدة ومش بتتغيّر من جوه البرنامج."

  ${NSD_CreateRadioButton} 0 0 100% 12u "مطعم جديد (قاعدة البيانات على الجهاز ده)"
  Pop $EgsoftRoleMain
  ${NSD_CreateRadioButton} 0 16u 100% 12u "فرع تابع لمطعم موجود (بيتصل بالجهاز الرئيسي)"
  Pop $EgsoftRoleSub

  ${If} $EgsoftRole == "sub"
    ${NSD_Check} $EgsoftRoleSub
  ${Else}
    ${NSD_Check} $EgsoftRoleMain
  ${EndIf}

  ; اسم المطعم: على «مطعم جديد» بس، لأن الفرع مالوش قاعدة بيانات ولا فواتير على الجهاز.
  ${NSD_CreateLabel} 0 36u 100% 10u "اسم المطعم"
  Pop $EgsoftRestaurantLabel
  ${NSD_CreateText} 0 46u 100% 12u "$EgsoftRestaurant"
  Pop $EgsoftRestaurantInput

  ; نفس المكان بالظبط، للفرع التابع لمطعم موجود: كود المطعم اللي الفرع تابع له.
  ; الاتنين مش بيظهروا مع بعض أبدًا (EgsoftRoleChanged بتبدّل بينهم).
  ${NSD_CreateLabel} 0 36u 100% 10u "كود المطعم اللي الفرع تابع له"
  Pop $EgsoftShopCodeLabel
  ${NSD_CreateText} 0 46u 100% 12u "$EgsoftShopCode"
  Pop $EgsoftShopCodeInput

  ; اسم الفرع/المكان وكود الفرع: في الحالتين، جنب بعض عشان الصفحة تفضل قصيرة.
  ${NSD_CreateLabel} 0 62u 48% 10u "اسم الفرع / المكان"
  Pop $EgsoftBranchLabel
  ${NSD_CreateText} 0 72u 48% 12u "$EgsoftBranch"
  Pop $EgsoftBranchInput
  ${NSD_CreateLabel} 52% 62u 48% 10u "كود الفرع (بيتولد تلقائي)"
  Pop $EgsoftBranchCodeLabel
  ${NSD_CreateText} 52% 72u 48% 12u "$EgsoftBranchCode"
  Pop $EgsoftBranchCodeInput
  ; للقراءة بس: الكود بيتولد فوق ومش بيتكتب بإيد، فاللي بيتعرض هو اللي هيتحفظ.
  SendMessage $EgsoftBranchCodeInput ${EGSOFT_EM_SETREADONLY} 1 0

  ${NSD_CreateLabel} 0 88u 100% 10u "كود العملة"
  Pop $EgsoftCurrencyLabel
  ; قائمة قابلة للكتابة (CBS_DROPDOWN): فيها الأكواد الشائعة، والمستخدم بيكتب أي كود تاني بنفسه.
  ${NSD_CreateComboBox} 0 98u 100% 90u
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
  ${NSD_CreateLabel} 0 88u 100% 10u "كود الاتصال من الجهاز الرئيسي"
  Pop $EgsoftLinkLabel
  ${NSD_CreateText} 0 98u 100% 12u "$EgsoftLink"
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
    StrCpy $EgsoftSetupMode "branch"
    ${NSD_GetText} $EgsoftLinkInput $EgsoftLink
    StrCpy $EgsoftRestaurant ""
    StrCpy $EgsoftCurrency ""

    ; كود المطعم: الفرع بيتسجل تحت المطعم اللي صاحبه معاه الكود ده، فلازم يتكتب هنا.
    ${NSD_GetText} $EgsoftShopCodeInput $EgsoftShopCode
    ${Do}
      StrCpy $1 $EgsoftShopCode 1
      ${If} $1 == " "
        StrCpy $EgsoftShopCode $EgsoftShopCode "" 1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${Do}
      StrCpy $1 $EgsoftShopCode "" -1
      ${If} $1 == " "
        StrCpy $EgsoftShopCode $EgsoftShopCode -1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${If} $EgsoftShopCode == ""
      MessageBox MB_ICONEXCLAMATION|MB_OK "اكتب كود المطعم اللي الفرع تابع له (الكود اللي صاحب المطعم بيدخل بيه على موقع المالك)."
      Abort
    ${EndIf}
    StrLen $1 $EgsoftShopCode
    ${If} $1 < 3
      MessageBox MB_ICONEXCLAMATION|MB_OK "كود المطعم قصير أوي: 3 حروف على الأقل."
      Abort
    ${EndIf}
    ${If} $1 > 32
      MessageBox MB_ICONEXCLAMATION|MB_OK "كود المطعم طويل أوي: 32 حرف كحد أقصى."
      Abort
    ${EndIf}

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
      MessageBox MB_ICONEXCLAMATION|MB_OK "الجهاز ده فرع، فلازم تلصق كود الاتصال من الجهاز الرئيسي. لو المطعم جديد، اختار «مطعم جديد»."
      Abort
    ${EndIf}

    ; الشكل: egsoft://connect?url=http://HOST:8000&key=...
    ; العنوان هو أول حاجة بعد علامة الاستفهام (البرنامج بيبنيه كده دايمًا).
    StrCpy $1 $EgsoftLink 21
    ${If} $1 != "egsoft://connect?url="
      MessageBox MB_ICONEXCLAMATION|MB_OK "الكود لازم يبدأ بـ egsoft://connect?url=http://...&key=... — انسخه من شاشة «إعدادات الجهاز» على الجهاز الرئيسي زي ما هو."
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
    StrCpy $EgsoftSetupMode "new"
    StrCpy $EgsoftLink ""
    ; مطعم جديد: كود المطعم بيتعمل على الموقع وقت التسجيل، فمفيش كود بيتكتب هنا.
    StrCpy $EgsoftShopCode ""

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
  ${EndIf}

  ; اسم الفرع وكود الفرع: في الحالتين. الاتنين بيتحفظوا هنا ومش بيتغيّروا من جوه البرنامج.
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

  ; كود الفرع: بيتقرا من الخانة (اللي بتعرض الكود اللي اتولد فوق) وبيتشال منه المسافات بس،
  ; والحروف الكبيرة البرنامج بيعملها لما يقراه.
  ${NSD_GetText} $EgsoftBranchCodeInput $EgsoftBranchCode
  ${Do}
    StrCpy $1 $EgsoftBranchCode 1
    ${If} $1 == " "
      StrCpy $EgsoftBranchCode $EgsoftBranchCode "" 1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
  ${Do}
    StrCpy $1 $EgsoftBranchCode "" -1
    ${If} $1 == " "
      StrCpy $EgsoftBranchCode $EgsoftBranchCode -1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
  StrLen $1 $EgsoftBranchCode
  ${If} $1 == 0
    MessageBox MB_ICONEXCLAMATION|MB_OK "كود الفرع مش اتولد. اقفل التسطيب وافتحه تاني — الكود بيتولد لوحده ومش بيتكتب بإيد."
    Abort
  ${EndIf}
  ${If} $1 < 3
    MessageBox MB_ICONEXCLAMATION|MB_OK "كود الفرع قصير أوي: 3 حروف على الأقل."
    Abort
  ${EndIf}
  ${If} $1 > 24
    MessageBox MB_ICONEXCLAMATION|MB_OK "كود الفرع طويل أوي: 24 حرف كحد أقصى."
    Abort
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
  FileWriteUTF16LE $0 "branchCode=$EgsoftBranchCode$\r$\n"
  FileWriteUTF16LE $0 "restaurantCode=$EgsoftShopCode$\r$\n"
  FileWriteUTF16LE $0 "setupMode=$EgsoftSetupMode$\r$\n"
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
