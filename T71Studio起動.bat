@echo off
rem T71 Studio launcher. Starts the local server and opens the browser.
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python が見つかりません。https://www.python.org/ から Python 3 をインストールしてください。
  pause
  exit /b 1
)
echo T71 Studio を起動します。このウィンドウは開いたままにしてください(閉じると終了します)。
python server.py %*
if errorlevel 1 pause
