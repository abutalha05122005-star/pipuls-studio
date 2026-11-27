Option Explicit

Dim fso, shell, scriptDir, batPath
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
batPath = fso.BuildPath(scriptDir, "Launch-PiPulse.bat")

shell.CurrentDirectory = scriptDir
shell.Run """" & batPath & """", 0, False

Set shell = Nothing
Set fso = Nothing
