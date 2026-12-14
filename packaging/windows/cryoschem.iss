; CryoSchem Windows installer (Inno Setup 6). Built by scripts/package-app.ts, which passes:
;   /DAppVersion=1.2.3  /DRoot=<repo root>  /DOutDir=<output folder>
; Asks for: install folder, desktop shortcut, datasheets folder. Per-user install by default (no admin rights);
; the first page offers "all users" too. The datasheets folder goes into cryoschem.config.json in the app's data
; folder, found exactly as server/standalone.ts (dataRootFor) finds it:
;   - the install folder, if it already holds a datasheets\ folder or cryoschem.config.json ("portable");
;   - otherwise %USERPROFILE%\Documents\CryoSchem, or %USERPROFILE%\CryoSchem when there is no Documents folder.
; Silent install: /VERYSILENT [/CURRENTUSER] [/DIR="<folder>"] [/TASKS=desktopicon] [/DATASHEETS="<folder>"].
; Uninstalling removes the program only, never the data folder or the datasheets.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef Root
  #define Root "..\.."
#endif
#ifndef OutDir
  #define OutDir Root + "\release"
#endif

[Setup]
AppId={{6E0A54B1-3C1F-4C55-9E36-2B7C1D5A8F42}
AppName=CryoSchem
AppVersion={#AppVersion}
AppVerName=CryoSchem {#AppVersion}
AppPublisher=CryoSchem contributors
AppPublisherURL=https://aleaj.github.io/cryoschem/
AppSupportURL=https://github.com/aleaj/cryoschem/issues
AppUpdatesURL=https://github.com/aleaj/cryoschem/releases
DefaultDirName={autopf}\CryoSchem
DisableDirPage=no
DisableProgramGroupPage=yes
DefaultGroupName=CryoSchem
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
LicenseFile={#Root}\LICENSE
SetupIconFile={#Root}\build\icons\cryoschem.ico
WizardSmallImageFile={#Root}\build\icons\wizard-small-55.bmp,{#Root}\build\icons\wizard-small-69.bmp,{#Root}\build\icons\wizard-small-83.bmp,{#Root}\build\icons\wizard-small-110.bmp,{#Root}\build\icons\wizard-small-138.bmp
WizardImageFile={#Root}\build\icons\wizard-164.bmp,{#Root}\build\icons\wizard-205.bmp,{#Root}\build\icons\wizard-246.bmp,{#Root}\build\icons\wizard-328.bmp,{#Root}\build\icons\wizard-410.bmp
WizardStyle=modern
UninstallDisplayIcon={app}\cryoschem.exe
UninstallDisplayName=CryoSchem
OutputDir={#OutDir}
OutputBaseFilename=CryoSchem-Setup-windows-x64
Compression=lzma2/max
SolidCompression=yes
CloseApplications=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#Root}\release\cryoschem-windows-x64.exe"; DestDir: "{app}"; DestName: "cryoschem.exe"; Flags: ignoreversion
Source: "{#Root}\build\icons\cryoschem.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Root}\LICENSE"; DestDir: "{app}"; DestName: "LICENSE.txt"; Flags: ignoreversion
Source: "{#Root}\THIRD-PARTY-NOTICES.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\CryoSchem"; Filename: "{app}\cryoschem.exe"; IconFilename: "{app}\cryoschem.ico"; Comment: "Dilution-refrigerator wiring diagrams"
Name: "{autodesktop}\CryoSchem"; Filename: "{app}\cryoschem.exe"; IconFilename: "{app}\cryoschem.ico"; Comment: "Dilution-refrigerator wiring diagrams"; Tasks: desktopicon

[Run]
Filename: "{app}\cryoschem.exe"; Description: "Start CryoSchem now"; Flags: nowait postinstall skipifsilent

[Code]
const
  ConfigName = 'cryoschem.config.json';

var
  DatasheetsPage: TInputDirWizardPage;

{ Data folder as server/standalone.ts dataRootFor() picks it. }
function DataRoot(): String;
var
  Home: String;
begin
  if WizardForm <> nil then
  begin
    if DirExists(AddBackslash(WizardDirValue) + 'datasheets') or FileExists(AddBackslash(WizardDirValue) + ConfigName) then
    begin
      Result := RemoveBackslash(WizardDirValue);
      exit;
    end;
  end;
  Home := GetEnv('USERPROFILE');
  if DirExists(Home + '\Documents') then Result := Home + '\Documents\CryoSchem'
  else Result := Home + '\CryoSchem';
end;

{ The "datasheetsFolder" value of an existing config file, or '' (minimal JSON string reading: \\ and \" only). }
function ConfiguredFolder(Path: String): String;
var
  Raw: AnsiString;
  S: String;
  P: Integer;
  Esc: Boolean;
begin
  Result := '';
  if not LoadStringFromFile(Path, Raw) then exit;
  S := UTF8Decode(Raw);
  P := Pos('"datasheetsFolder"', S);
  if P = 0 then exit;
  S := Copy(S, P + Length('"datasheetsFolder"'), MaxInt);
  P := Pos('"', S);
  if P = 0 then exit;
  S := Copy(S, P + 1, MaxInt);
  Esc := False;
  for P := 1 to Length(S) do
  begin
    if Esc then begin Result := Result + S[P]; Esc := False; end
    else if S[P] = '\' then Esc := True
    else if S[P] = '"' then exit
    else Result := Result + S[P];
  end;
  Result := '';
end;

function JsonEscape(S: String): String;
begin
  StringChangeEx(S, '\', '\\', True);
  StringChangeEx(S, '"', '\"', True);
  Result := S;
end;

procedure InitializeWizard;
begin
  DatasheetsPage := CreateInputDirPage(wpSelectTasks,
    'Datasheets folder', 'Where should CryoSchem keep the PDF datasheets and manuals you attach?',
    'Attached PDFs are copied into this folder. It can be on a shared lab drive so colleagues see the same files.' + #13#10 +
    'You can change it later in the app (Datasheets… button).' + #13#10#13#10 +
    'Folder:', False, 'datasheets');
  DatasheetsPage.Add('');
end;

{ Proposed datasheets folder: /DATASHEETS="<folder>" on the command line, else the one in an existing config file,
  else <data folder>\datasheets. }
function DefaultDatasheets(): String;
begin
  Result := ExpandConstant('{param:DATASHEETS|}');
  if Result = '' then Result := ConfiguredFolder(DataRoot() + '\' + ConfigName);
  if Result = '' then Result := DataRoot() + '\datasheets';
end;

function ChosenDatasheets(): String;
begin
  Result := RemoveBackslash(Trim(DatasheetsPage.Values[0]));
  if Result = '' then Result := RemoveBackslash(DefaultDatasheets());
end;

{ A config file is written only if the user picked another folder than the app's default, or one exists already. }
function WillWriteConfig(): Boolean;
begin
  Result := FileExists(DataRoot() + '\' + ConfigName) or (CompareText(ChosenDatasheets(), DataRoot() + '\datasheets') <> 0);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  { Fill in the default once the install folder is known (it decides the data folder). }
  if (CurPageID = DatasheetsPage.ID) and (DatasheetsPage.Values[0] = '') then
    DatasheetsPage.Values[0] := DefaultDatasheets();
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if CurPageID = DatasheetsPage.ID then
  begin
    if (Length(DatasheetsPage.Values[0]) < 3) or ((Copy(DatasheetsPage.Values[0], 2, 2) <> ':\') and (Copy(DatasheetsPage.Values[0], 1, 2) <> '\\')) then
    begin
      MsgBox('Enter a full path, e.g. D:\lab\datasheets or \\server\share\datasheets.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
begin
  Result := MemoDirInfo + NewLine + NewLine;
  if MemoTasksInfo <> '' then Result := Result + MemoTasksInfo + NewLine + NewLine;
  Result := Result + 'Datasheets folder:' + NewLine + Space + ChosenDatasheets();
  if WillWriteConfig() then Result := Result + NewLine + NewLine + 'Saved in:' + NewLine + Space + DataRoot() + '\' + ConfigName;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Root, Folder: String;
  WriteIt: Boolean;
  Lines: TArrayOfString;
begin
  if CurStep <> ssPostInstall then exit;
  Root := DataRoot();
  Folder := ChosenDatasheets();
  WriteIt := WillWriteConfig();
  Log('Data folder: ' + Root + '; datasheets folder: ' + Folder + '; write config: ' + IntToStr(Ord(WriteIt)));
  ForceDirectories(Root);
  if not ForceDirectories(Folder) then
    MsgBox('Could not create ' + Folder + '. You can choose another folder in the app (Datasheets… button).', mbInformation, MB_OK);
  { Keep the app's default (no config file) unless the user picked another folder or a config file already exists.
    The config file only holds datasheetsFolder (server/config.ts), so it is rewritten whole. }
  if WriteIt then
  begin
    SetArrayLength(Lines, 3);
    Lines[0] := '{';
    Lines[1] := '  "datasheetsFolder": "' + JsonEscape(Folder) + '"';
    Lines[2] := '}';
    Log('Writing ' + Root + '\' + ConfigName);
    if not SaveStringsToUTF8FileWithoutBOM(Root + '\' + ConfigName, Lines, False) then
      MsgBox('Could not write ' + Root + '\' + ConfigName + '. You can set the folder in the app (Datasheets… button).', mbInformation, MB_OK);
  end;
end;
