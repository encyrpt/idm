@echo off
setlocal
set "NODE_EXE=C:\Users\murad\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"
cd /d "%~dp0"
"%NODE_EXE%" "%~dp0server.js"
