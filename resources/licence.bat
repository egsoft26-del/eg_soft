@echo off
chcp 65001 >nul
setlocal enableextensions enabledelayedexpansion
title EG SOFT POS - Licence

rem ============================================================
rem  licence.bat - sets the licence period of EG SOFT POS.
rem
rem  This file is not part of the program and does not show up in
rem  any screen of it: it runs from the install folder, asks for the
rem  owner password, then for the first and last day of the period,
rem  and writes them into the local database with psql.
rem
rem  Every device has its own licence, so this sets the period of the
rem  device it runs on only. Other devices keep their own periods.
rem
rem  The password is checked by the program itself. It is typed into
rem  PowerShell as a secure string, passed to the program on stdin,
rem  and never written to this window, to a log or to a file.
rem ============================================================

set "HERE=%~dp0"
set "PSQL=%HERE%resources\backend\pgsql\bin\psql.exe"
set "APPEXE=%HERE%EG SOFT POS.exe"
set "PGHOST=127.0.0.1"
set "PGPORT=54329"
set "PGUSER=postgres"
set "PGDATABASE=egsoft"
set "OUT=%TEMP%\egsoft-licence-out.txt"

echo ============================================
echo    EG SOFT POS - Licence
echo ============================================
echo.

if not exist "%PSQL%" goto :no_database
if not exist "%APPEXE%" goto :no_device
echo [X] This device id could not be read, so the licence cannot be set here.
echo     Run this file on the device itself, on Windows, as an administrator.
goto :done

:no_program

rem This device's id: the same machine fingerprint the program uses.
set "DEVICE="
for /f "tokens=2*" %%A in ('reg query "HKLM\SOFTWARE\Microsoft\Cryptography" /v MachineGuid 2^>nul ^| findstr /i MachineGuid') do set "DEVICE=%%B"
if not defined DEVICE goto :no_device
echo(!DEVICE!| findstr /r /c:"^[0-9A-Za-z-][0-9A-Za-z-]*$" >nul
if errorlevel 1 goto :no_device
echo Device: !DEVICE!
echo.

rem The program runs the database, so the database has to be up.
"%PSQL%" -X -q -t -A -c "select 1" >nul 2>&1
if errorlevel 1 goto :no_server

echo Current licence:
"%PSQL%" -X -q -t -A -v VERBOSITY=terse -c "select case when (s->>'known')::boolean is not true then 'No licence is recorded on this device.' else 'Period ' || to_char((s->>'installed_on')::date, 'DD/MM/YYYY') || ' to ' || to_char((s->>'ends_on')::date, 'DD/MM/YYYY') || '   (' || case when (s->>'days_left')::int < 0 then 'expired ' || abs((s->>'days_left')::int) || ' day(s) ago' when (s->>'days_left')::int = 0 then 'last day' else (s->>'days_left') || ' day(s) left' end || ')' end from (select public.licence_state('!DEVICE!') as s) x;" > "%OUT%" 2>&1
if errorlevel 1 goto :old_database
type "%OUT%"
echo.

rem ---------- password ----------
echo Changing the licence needs the owner password.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; $secure = Read-Host -AsSecureString 'Owner password'; $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure); try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }; if ([string]::IsNullOrEmpty($plain)) { exit 1 }; $start = New-Object System.Diagnostics.ProcessStartInfo; $start.FileName = '%APPEXE%'; $start.Arguments = '--licence-check'; $start.UseShellExecute = $false; $start.RedirectStandardInput = $true; $start.CreateNoWindow = $true; $proc = [System.Diagnostics.Process]::Start($start); $proc.StandardInput.WriteLine($plain); $proc.StandardInput.Close(); $proc.WaitForExit(); exit $proc.ExitCode"
if errorlevel 1 goto :wrong_password
echo Password accepted.
echo.

rem ---------- new period ----------
set "START="
set /p "START=Start date DD/MM/YYYY, or press Enter for today: "
if not defined START for /f "usebackq delims=" %%D in (`powershell -NoProfile -Command "Get-Date -Format dd/MM/yyyy"`) do set "START=%%D"
echo(!START!| findstr /r /c:"^[0-9][0-9/.-]*$" >nul
if errorlevel 1 goto :bad_date

set "END="
set /p "END=End date DD/MM/YYYY, or number of days from the start: "
if not defined END goto :cancelled
echo(!END!| findstr /r /c:"^[0-9][0-9/.-]*$" >nul
if errorlevel 1 goto :bad_date
echo.

rem ---------- show the period before writing it ----------
"%PSQL%" -X -q -t -A -v VERBOSITY=terse -c "select 'New licence period: ' || (p->>'starts_label') || ' to ' || (p->>'ends_label') || '   (' || (p->>'days') || ' day(s))' from (select private.parse_licence_period('!START!', '!END!') as p) x;" > "%OUT%" 2>&1
if errorlevel 1 goto :bad_period
type "%OUT%"
echo.

set "ANSWER="
set /p "ANSWER=Apply this period? [Y/N]: "
if /i not "%ANSWER%"=="Y" goto :cancelled
echo.

rem ---------- write it ----------
"%PSQL%" -X -q -t -A -v VERBOSITY=terse -c "select 'Saved. Licence period ' || to_char((r->>'installed_on')::date, 'DD/MM/YYYY') || ' to ' || to_char((r->>'ends_on')::date, 'DD/MM/YYYY') || '   (' || case when (r->>'days_left')::int < 0 then 'expired' when (r->>'days_left')::int = 0 then 'last day' else (r->>'days_left') || ' day(s) left' end || ')' from (select private.set_licence_period('!DEVICE!', '!START!', '!END!') as r) x;" > "%OUT%" 2>&1
if errorlevel 1 goto :write_failed
type "%OUT%"
echo.
echo The program reads the new period by itself within a minute. No restart needed.
goto :done

:no_database
echo [X] The database files were not found next to the program.
echo     Run this file from the folder where EG SOFT POS.exe is installed.
goto :done

:no_device
echo [X] This device id could not be read, so the licence cannot be set here.
echo     Run this file on the device itself, on Windows, as an administrator.
goto :done

:no_program
echo [X] EG SOFT POS.exe was not found next to this file.
echo     Run this file from the folder where the program is installed.
goto :done

:no_server
echo [!] The database is not running right now.
echo     Open EG SOFT POS, leave it open, then run this file again.
echo     On a sub device the licence is set on the main device, not here.
goto :done

:old_database
echo [!] This database is older and has no licence table.
echo     Open EG SOFT POS once and let it finish updating itself, then try again.
goto :done

:wrong_password
echo.
echo [X] Wrong password. Nothing was changed.
goto :done

:bad_date
echo.
echo [X] The date has to be written as DD/MM/YYYY, for example 31/01/2027.
echo     Nothing was changed.
goto :done

:bad_period
type "%OUT%"
echo.
echo [X] That period was not accepted. Nothing was changed.
goto :done

:write_failed
type "%OUT%"
echo.
echo [X] The licence was not changed.
goto :done

:cancelled
echo.
echo Cancelled. Nothing was changed.

:done
if exist "%OUT%" del "%OUT%" >nul 2>&1
echo.
pause
endlocal
exit /b 0
