; ---------------------------------------------------------------------------------------------
; اختيار دور الجهاز وقت التثبيت.
;
; المثبّت بيسأل مرة واحدة: الجهاز ده رئيسي ولا فرعي؟
;   رئيسي: زي ما هو، قاعدة البيانات والخدمة بيتثبتوا على الجهاز ده.
;   فرعي: بناخد كود الاتصال من الجهاز الرئيسي (egsoft://connect?url=...&key=...)،
;          وبعد نسخ الملفات بنشيل مجلد قاعدة البيانات من مجلد التثبيت، فالجهاز يبقى خفيف
;          ومفيش عليه postgres ولا postgrest خالص.
;
; الاختيار بيتكتب في C:\ProgramData\EGSOFT\installer-device.ini، والبرنامج بيقراه أول تشغيل
; (src/main/installerDevice.ts). مفيش شاشة جوه البرنامج بتغيّر الدور ولا العنوان ولا المفتاح.
;
; الملف ده بيتضمن قبل MUI2 في السكربت اللي electron-builder بيبنيه، فمفيش أي ماكرو من MUI
; مستخدم هنا: عنوان الصفحة بيتكتب مباشرة في كنترولات الهيدر (1037 و 1038).
; ---------------------------------------------------------------------------------------------

!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"

!define EGSOFT_DEVICE_INI "$COMMONPROGRAMDATA\EGSOFT\installer-device.ini"
; علامة بيكتبها البرنامج نفسه كل تشغيل بالدور اللي شغال بيه، عشان الترقية تعرف تختار نفس الدور
; على الأجهزة اللي اتنصبت قبل ما يكون فيه ملف اختيار.
!define EGSOFT_ROLE_MARKER "$COMMONPROGRAMDATA\EGSOFT\device-role.ini"

Var EgsoftRoleMain
Var EgsoftRoleSub
Var EgsoftLinkInput
Var EgsoftRole
Var EgsoftLink

; صفحة بعد اختيار مجلد التثبيت.
!macro customPageAfterChangeDir
  Page custom EgsoftDevicePageCreate EgsoftDevicePageLeave
!macroend

Function EgsoftDevicePageCreate
  ; لو الجهاز متثبت قبل كده، بنقرا اختياره القديم: الترقية ما تغيّرش دور الجهاز من غير قصد.
  StrCpy $EgsoftRole "main"
  StrCpy $EgsoftLink ""
  ReadINIStr $0 "${EGSOFT_DEVICE_INI}" "device" "role"
  ${If} $0 == ""
    ; نسخة اتنصبت قبل التغيير ده: بناخد الدور اللي البرنامج شغال بيه دلوقتي.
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

  ; عنوان الصفحة في شريط الهيدر.
  GetDlgItem $0 $HWNDPARENT 1037
  SendMessage $0 ${WM_SETTEXT} 0 "STR:نوع الجهاز"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:الجهاز ده رئيسي ولا فرعي؟ الاختيار ده بيتحفظ في البرنامج ومش بيتغيّر من جواه بعد كده."

  StrCpy $6 "الجهاز ده رئيسي ولا فرعي؟ الاختيار بيتحدد هنا وقت التثبيت، عشان أي مستخدم للبرنامج ما يقدرش يغيّر نظام المحل من جواه."
  ${If} ${FileExists} "$INSTDIR\resources\app.asar"
    StrCpy $6 "$6 (ده تحديث لنسخة متثبتة قبل كده: راجع نوع الجهاز قبل ما تكمّل.)"
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 26u "$6"
  Pop $0

  ${NSD_CreateRadioButton} 0 32u 100% 14u "جهاز رئيسي (Main): قاعدة البيانات بتتثبت على الجهاز ده"
  Pop $EgsoftRoleMain
  ${NSD_CreateRadioButton} 0 50u 100% 14u "جهاز فرعي (Sub): بيتصل بالجهاز الرئيسي، ومن غير قاعدة بيانات على الجهاز ده"
  Pop $EgsoftRoleSub

  ${If} $EgsoftRole == "sub"
    ${NSD_Check} $EgsoftRoleSub
  ${Else}
    ${NSD_Check} $EgsoftRoleMain
  ${EndIf}

  ${NSD_CreateLabel} 0 76u 100% 12u "كود الاتصال من الجهاز الرئيسي (للجهاز الفرعي بس):"
  Pop $0
  ${NSD_CreateText} 0 90u 100% 14u "$EgsoftLink"
  Pop $EgsoftLinkInput
  ${NSD_CreateLabel} 0 108u 100% 30u "بتلاقيه في شاشة «إعدادات الجهاز ده» على الجهاز الرئيسي، وشكله: egsoft://connect?url=http://192.168.1.20:8000&key=..."
  Pop $0

  nsDialogs::Show
FunctionEnd

Function EgsoftDevicePageLeave
  ${NSD_GetState} $EgsoftRoleSub $0
  ${If} $0 == ${BST_CHECKED}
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
  ${EndIf}
FunctionEnd

!macro customInstall
  ; اختيار المثبّت بيتكتب في المكان اللي البرنامج بيقراه منه أول تشغيل.
  CreateDirectory "$COMMONPROGRAMDATA\EGSOFT"
  ClearErrors
  WriteINIStr "${EGSOFT_DEVICE_INI}" "device" "role" "$EgsoftRole"
  WriteINIStr "${EGSOFT_DEVICE_INI}" "device" "link" "$EgsoftLink"
  IfErrors 0 +2
    MessageBox MB_ICONEXCLAMATION|MB_OK "مش قادر أكتب اختيار الجهاز في C:\ProgramData\EGSOFT. شغّل التسطيب كمسؤول أو ظبط صلاحيات المجلد وبعدها أعد التسطيب — من غير الملف ده البرنامج مش هيعرف إذا كان الجهاز رئيسي ولا فرعي."

  ; جهاز فرعي: مفيش قاعدة بيانات على الجهاز خالص. بنشيل مجلد الباك اند اللي اتنسخ مع الملفات،
  ; فالجهاز بيبقى خفيف ومفيش عليه postgres ولا postgrest.
  ${If} $EgsoftRole == "sub"
    RMDir /r "$INSTDIR\resources\backend"
  ${EndIf}
!macroend
