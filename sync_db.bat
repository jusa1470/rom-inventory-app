
@echo off
setlocal
cd /d "%~dp0"

:menu
cls
echo ================================
echo       INVENTORY DB SYNC
echo ================================
echo.
echo 1. Update local DB from inventory.sql
echo 2. Dump local DB to inventory.sql
echo 3. Exit
echo.
set /p choice="Select an option: "

if "%choice%"=="1" goto restore
if "%choice%"=="2" goto dump
if "%choice%"=="3" exit /b
goto menu

:restore
echo.
echo Restoring local database...

if not exist inventory.sql (
    echo ERROR: inventory.sql not found.
    pause
    goto menu
)

if exist inventory.db (
    copy /y inventory.db inventory_backup.db >nul
    del /f inventory.db
)

if exist inventory.db (
    echo ERROR: Could not delete inventory.db.
    pause
    goto menu
)

sqlite3 inventory.db < inventory.sql

if errorlevel 1 (
    echo ERROR: Restore failed.
    del /f inventory.db
    if exist inventory_backup.db (
        copy /y inventory_backup.db inventory.db >nul
    )
    pause
    goto menu
)

echo Database successfully restored!
pause
goto menu

:dump
echo.
echo Exporting local database...

if not exist inventory.db (
    echo ERROR: inventory.db not found.
    pause
    goto menu
)

sqlite3 inventory.db ".dump" > inventory.sql

if errorlevel 1 (
    echo ERROR: Dump failed.
    pause
    goto menu
)

echo inventory.sql successfully updated!
echo Remember to commit inventory.sql to Git.
pause
goto menu
