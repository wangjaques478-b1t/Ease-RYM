' Create a .lnk shortcut. Kept ASCII-only on purpose: the paths are passed in
' as command line arguments so that non-ASCII folder names (e.g. Chinese paths)
' survive, instead of being baked into this file's own encoding.
Option Explicit

Dim shell, fso, serverDir, lnkPath, sc

If WScript.Arguments.Count < 2 Then
  WScript.Echo "usage: create-shortcut.vbs <serverDir> <lnkPath>"
  WScript.Quit 1
End If

serverDir = WScript.Arguments(0)
lnkPath = WScript.Arguments(1)

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

Set sc = shell.CreateShortcut(lnkPath)
sc.TargetPath = shell.ExpandEnvironmentStrings("%WINDIR%") & "\System32\wscript.exe"
sc.Arguments = """" & fso.BuildPath(serverDir, "start-silent.vbs") & """"
sc.WorkingDirectory = serverDir
sc.Description = "RYM x NetEase bridge"
sc.Save

If fso.FileExists(lnkPath) Then
  WScript.Echo "Shortcut created: " & lnkPath
  WScript.Quit 0
Else
  WScript.Echo "Shortcut was not created."
  WScript.Quit 1
End If
