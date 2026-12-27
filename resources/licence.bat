@echo off
chcp 65001 >nul
setlocal enableextensions enabledelayedexpansion
title ترخيص EG SOFT POS
set "PGCLIENTENCODING=UTF8"

rem ============================================================
rem  licence.bat — تحديد تاريخ نهاية ترخيص البرنامج.
rem  الملف ده مش جزء من البرنامج ومش ظاهر جوه الشاشات: بيتشغل من مجلد التنصيب،
rem  بيسأل عن التاريخ، وبيكتبه في قاعدة البيانات المحلية عن طريق psql اللي جاي مع البرنامج.
rem  البرنامج بيقرا التاريخ ده لوحده، وقاعدة البيانات بترفض أي أوردر جديد أو إقفال
rem  بالسداد بعد التاريخ.
rem ============================================================

set "HERE=%~dp0"
set "PSQL=%HERE%resources\backend\pgsql\bin\psql.exe"
set "PGHOST=127.0.0.1"
set "PGPORT=54329"
set "PGUSER=postgres"
set "PGDATABASE=egsoft"

echo ============================================
echo    ترخيص برنامج EG SOFT POS
echo ============================================
echo.

if not exist "%PSQL%" (
  echo [X] مش لاقي قاعدة البيانات جنب البرنامج.
  echo     شغّل الملف ده من مجلد تنصيب البرنامج نفسه، جنب ملف EG SOFT POS.exe.
  goto :done
)

rem البرنامج لازم يكون شغال، لأنه هو اللي بيشغّل قاعدة البيانات على الجهاز الرئيسي.
"%PSQL%" -t -A -c "select 1" >nul 2>&1
if errorlevel 1 (
  echo [!] قاعدة البيانات مش شغالة دلوقتي.
  echo     افتح برنامج EG SOFT POS وسيبه مفتوح، وبعدين شغّل الملف ده تاني.
  echo     لو الجهاز ده جهاز فرعي، الترخيص بيتظبط على الجهاز الرئيسي مش هنا.
  goto :done
)

echo الحالة الحالية:
"%PSQL%" -t -A -c "select case when count(*) = 0 then 'مفيش ترخيص مسجل على الجهاز.' when max(ends_on) < current_date then 'نهاية الترخيص: ' || max(ends_on) || '   (منتهي من ' || (current_date - max(ends_on)) || ' يوم)' else 'نهاية الترخيص: ' || max(ends_on) || '   (باقي ' || (max(ends_on) - current_date) || ' يوم)' end from public.app_licence where id;" 2>nul
if errorlevel 1 (
  echo [!] قاعدة البيانات قديمة ومفيش فيها جدول الترخيص. افتح البرنامج مرة كاملة وهو بيحدّث نفسه، وبعدين جرّب تاني.
  goto :done
)
echo.

set "ENDS="
set /p "ENDS=اكتب تاريخ نهاية الترخيص (سنة-شهر-يوم، مثال 2027-01-31): "
if not defined ENDS goto :cancelled

rem بنقبل الشرطة والسلاش والمسافات الزايدة، عشان الكتابة تبقى سهلة.
set "ENDS=!ENDS: =!"
set "ENDS=!ENDS:/=-!"

echo(!ENDS!| findstr /r /c:"^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$" >nul
if errorlevel 1 (
  echo.
  echo [X] التاريخ لازم يكون بالشكل ده: 2027-01-31
  goto :done
)

echo.
echo بنكتب التاريخ في قاعدة البيانات...
"%PSQL%" -v ON_ERROR_STOP=1 -t -A -c "select 'تم. الترخيص ساري لحد ' || (r->>'ends_on') || ' — باقي ' || (r->>'days_left') || ' يوم.' from (select private.set_licence_end(date '!ENDS!') as r) s;" 
if errorlevel 1 (
  echo.
  echo [X] ماقدرتش أكتب التاريخ. راجع الرسالة اللي فوق.
  goto :done
)

echo.
echo البرنامج بيقرا التاريخ الجديد على طول من غير ما تقفله، والأوردرات بترجع تشتغل في نفس اللحظة.
goto :done

:cancelled
echo.
echo اتلغى، ومفيش أي حاجة اتغيرت.

:done
echo.
pause
endlocal
