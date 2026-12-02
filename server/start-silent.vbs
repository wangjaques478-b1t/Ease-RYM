' Start the RYM x NetEase bridge with no console window.
' Double-click this file, or let install-autostart.bat create a startup shortcut.
Option Explicit

Dim fso, shell, base, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

base = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = base

' 0 = hidden window, False = do not wait for it to finish
cmd = "cmd /c node server.js > bridge.log 2>&1"
shell.Run cmd, 0, False
