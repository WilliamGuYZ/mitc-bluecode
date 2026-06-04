; BlueCode 集成环境安装包 - Inno Setup 6 脚本
; 构建：双击 build.cmd 或 ISCC BluecodeEnv.iss
; 输出：..\dist\mitc-bluecode-windows-setup-<version>.exe
;
; 设计要点：
;   1. 单 exe 分发，内嵌 mitc-bluecode-env.exe（约 43 MB） + registry/recipes 资源。
;   2. 用户可选组件：核心环境（必选）+ 5 个 plugin + 3 个 skill（默认不勾选）。
;   3. 默认 PrivilegesRequired=lowest（per-user 安装），允许命令行 elevation 覆盖。
;   4. 安装阶段调用 mitc-bluecode-env.exe init 完成所有真实下载/安装/写注册表。
;   5. 卸载阶段调用 mitc-bluecode-env.exe uninstall --confirm --purge-data 清理。

#define MyAppName       "BlueCode 集成环境"
#define MyAppVersion    "1.5.11"
#define MyAppPublisher  "vivo"
#define MyAppURL        "https://aicode.vivo.xyz"
#include "..\build\preinstall-defaults.iss"
; 注：{app} 物理目录默认为 <非C盘>\.bluecode-manager，由 [Code] 段
; GetDefaultAppDir 在运行时决定，详见 DefaultDirName 注释与该函数实现。

[Setup]
AppId={{A8F41D0B-7E2F-4B1F-9F33-0BC6C0FE2F11}}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
; DefaultDirName 走代码：已装升级直接复用 ARP InstallLocation；新装走 PreferredDrive
; 落在非 C 盘（与 dataRoot/configDir 同盘策略对齐）。NextButtonClick 在 wpSelectDir
; 还会做一次硬校验，防止用户手动改回 C 盘。
DefaultDirName={code:GetDefaultAppDir}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
DisableReadyPage=no
DisableDirPage=no
; 砍掉默认欢迎页，让 Hub 选择页（动作中枢）成为用户看到的第一个界面。
DisableWelcomePage=yes
OutputBaseFilename=mitc-bluecode-windows-setup-{#MyAppVersion}
OutputDir=..\dist
Compression=lzma2/ultra
SolidCompression=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog commandline
WizardStyle=modern
WizardSizePercent=120,135
ShowLanguageDialog=auto
SetupLogging=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName={#MyAppName} {#MyAppVersion}
; 注：Inno 6.7.1 的 [Setup] Uninstallable 指令不支持 {code:...} 运行时判定，
; 所以 rollback / uninstall 分支跑到 ssInstall 时 Inno 仍会写一份新的 ARP +
; unins00X.exe；ExecUninstallAction 在紧接着的 CurStepChanged(ssInstall) 里
; 会同步把它们再删掉（详见 [Code] 段注释），最终结果与"从未写入"等价。

[Languages]
Name: "chinesesimp"; MessagesFile: "lang\ChineseSimplified.isl"
Name: "english";     MessagesFile: "compiler:Default.isl"

[Messages]
; Postscript shown on the final wizard page so users immediately see how to
; access the manual and how to roll back without hunting through docs.
chinesesimp.FinishedHeadingLabel=BlueCode 集成环境安装已完成
chinesesimp.FinishedLabelNoIcons=分发包已就位，启动命令 mitc-bluecode 可在新终端中使用。%n%n后续操作：%n  · 用户手册：安装目录下的 USER-GUIDE.md（分发 zip 内亦有同文件）%n  · 再次打开管理中心：重新运行本安装包，或安装目录下的 mitc-bluecode-env-manager.exe%n  · 暂停接管（保留插件数据）：GUI 在管理中心选「回滚环境」；CLI：mitc-bluecode-env.exe rollback --confirm%n  · 完全卸载：GUI 在管理中心选「完全卸载」，或 Windows「应用和功能」；CLI：mitc-bluecode-env.exe uninstall --confirm --purge-data
chinesesimp.FinishedLabel=分发包已就位，启动命令 mitc-bluecode 可在新终端中使用。%n%n后续操作：%n  · 用户手册：安装目录下的 USER-GUIDE.md（分发 zip 内亦有同文件）%n  · 再次打开管理中心：重新运行本安装包，或安装目录下的 mitc-bluecode-env-manager.exe%n  · 暂停接管（保留插件数据）：GUI 在管理中心选「回滚环境」；CLI：mitc-bluecode-env.exe rollback --confirm%n  · 完全卸载：GUI 在管理中心选「完全卸载」，或 Windows「应用和功能」；CLI：mitc-bluecode-env.exe uninstall --confirm --purge-data

[Types]
Name: "default";  Description: "默认安装（推荐）"
Name: "minimal";  Description: "仅核心环境"
Name: "custom";   Description: "自定义"; Flags: iscustom

[Components]
Name: "core";    Description: "BlueCode 核心环境（runtime + path-shim，必选）"; Types: default minimal custom; Flags: fixed

[Files]
; 1. 仅在 Hub 选了"安装/修复"时才复制本段所有文件；Rollback / Uninstall 分支
;    走 wpInstalling 但 [Files] 全部被 Check 跳过，几乎一闪而过。
; 2. registry/、recipes/、payloads/ 直接从仓库根拉，避免维护 dist/ 下的镜像副本。
; 3. 末尾用 external + {srcexe} 把 setup 自身复制成 mitc-bluecode-env-manager.exe，
;    让"BlueCode 集成环境"开始菜单快捷方式可以再次唤起 Hub。
Source: "..\dist\mitc-bluecode-env.exe"; DestDir: "{app}";          Flags: ignoreversion;                                  Check: HubActionIsInstall
Source: "..\build\registry\*";      DestDir: "{app}\registry"; Flags: ignoreversion recursesubdirs createallsubdirs;  Check: HubActionIsInstall
Source: "..\recipes\*";             DestDir: "{app}\recipes";  Flags: ignoreversion recursesubdirs createallsubdirs;  Check: HubActionIsInstall
Source: "..\payloads\*";            DestDir: "{app}\payloads"; Flags: ignoreversion recursesubdirs createallsubdirs;  Check: HubActionIsInstall
Source: "USER-GUIDE.md";            DestDir: "{app}";          Flags: ignoreversion;                                  Check: HubActionIsInstall
Source: "{srcexe}";                 DestDir: "{app}"; DestName: "mitc-bluecode-env-manager.exe"; Flags: external ignoreversion; Check: HubActionIsInstall

; CLI 兜底用副本：始终内嵌进 setup.exe，但用 dontcopy 阻止安装期解压。
; 仅在 Hub「卸载」分支走到、unins00x.exe 又找不到时，才通过
; ExtractTemporaryFile('mitc-bluecode-env-uninstall.exe') 抽到 {tmp} 调一次 uninstall。
; SolidCompression=yes 下与上面那条同二进制 → LZMA 流自动去重，体积增量接近 0。
Source: "..\dist\mitc-bluecode-env.exe"; DestDir: "{tmp}"; DestName: "mitc-bluecode-env-uninstall.exe"; Flags: dontcopy

[InstallDelete]
Type: files; Name: "{app}\bluecode-env.exe"
Type: files; Name: "{app}\bluecode-env-manager.exe"

[Icons]
; Hub 形态下，用户日常通过这一个入口完成所有管理动作（再次安装/修复 / 回滚 / 卸载）。
; 控制面板"程序与功能"卸载入口由 Inno 自动注册，仍然保留作为 Windows 标准路径。
; Check: HubActionIsInstall 防止 rollback / uninstall 分支也建快捷方式（指向不存在的 manager.exe 残留）。
Name: "{group}\{#MyAppName}"; Filename: "{app}\mitc-bluecode-env-manager.exe"; WorkingDir: "{app}"; Comment: "打开管理中心：安装 / 修复 / 回滚 / 卸载"; Check: HubActionIsInstall

[Code]
// 预装插件页配色（Inno TColor 用 BGR 排列）：
//   #EAB308 → $0008B3EA 黄色外框
//   #FEF9C3 → $00C3F9FE 浅黄填充
//   风险提示复用黄色轻提示色，避免误读成安装错误。
//   #2563EB → $00EB6325 链接蓝
//   #111827 → $00271811 标题黑
//   #374151 → $00514137 正文灰
const
  PreinstallColorIntroFrame = $0008B3EA;
  PreinstallColorIntroBg    = $00C3F9FE;
  PreinstallColorRiskFrame  = $0008B3EA;
  PreinstallColorRiskBg     = $00C3F9FE;
  PreinstallColorRiskText   = $000000FF;
  PreinstallColorLink       = $00EB6325;
  PreinstallColorTitle      = $00271811;
  PreinstallColorBody       = $00514137;
  PreinstallColorMutedFrame = $00C8C8C8;
  PreinstallColorMutedBg    = $00F5F5F5;
  GWL_STYLE = -16;
  WS_VSCROLL = $00200000;

function GetWindowLong(hWnd: Longint; nIndex: Integer): Longint;
  external 'GetWindowLongW@user32.dll stdcall';
function SetWindowLong(hWnd: Longint; nIndex: Integer; dwNewLong: Longint): Longint;
  external 'SetWindowLongW@user32.dll stdcall';

// 兜底剥离 pkg 内部 env：
//   PKG_EXECPATH / PKG_LAUNCHER_PATH 是 @yao-pkg/pkg 在 bootstrap 阶段用来识别
//   「当前进程是 pkg 打包 exe 还是被当成 Node 解释器调起」的开关。若 setup.exe
//   是由旧版 mitc-bluecode-env.exe（同样 pkg 打包）经自升级链路 spawn 出来，
//   这两个变量会被 setup 继承下来，再随 [Run] / RunInit 调起的 cmd 一路传给
//   新版 mitc-bluecode-env.exe init —— 后者 bootstrap 看到 PKG_EXECPATH=
//   'PKG_INVOKE_NODEJS' 就切到 Node 解释器模式，把 'init' 当 js 文件去 require，
//   报 "Cannot find module '<tmp>\\init'"。
//   - 这里走 ANSI 版（变量名/值都是 ASCII）。SetEnvironmentVariableA(name, '')
//     不会真把变量删除，但会让值变成空串；bootstrap 判断的是
//     `process.env.PKG_EXECPATH === 'PKG_INVOKE_NODEJS'`，空串 != 该 token，
//     因此走正常 snapshot 模式即可。
//   - 也是给 src/launch.mjs / src/upgrade.mjs 的 sanitizedEnv 多加一层兜底：
//     即使将来 CLI 端漏改，安装器层面也能切断污染链。
function SetEnvironmentVariableA(lpName, lpValue: AnsiString): Boolean;
  external 'SetEnvironmentVariableA@kernel32.dll stdcall';

procedure SanitizePkgBootstrapEnv();
begin
  SetEnvironmentVariableA('PKG_EXECPATH', '');
  SetEnvironmentVariableA('PKG_LAUNCHER_PATH', '');
end;

var
  AdvancedPage: TInputDirWizardPage;
  UseAdvancedCheckBox: TNewCheckBox;
  CmdLineConfigDir: String;
  CmdLineDataRoot: String;
  ProgressPage: TOutputProgressWizardPage;
  DetectPage: TWizardPage;
  DetectMemo: TNewMemo;
  ImportPage: TWizardPage;
  ImportMcpPage: TWizardPage;
  ImportExistingCheckBox: TNewCheckBox;
  ImportSkillList: TNewCheckListBox;
  ImportManagedSkillList: TNewCheckListBox;
  ImportAgentList: TNewCheckListBox;
  ImportMcpList: TNewCheckListBox;
  // ImportPluginMemo 仅展示历史检测到的 plugin，不允许勾选；安装阶段以本次预装清单为准，
  // 由后端 mergeBluecodeConfig + KNOWN_MANAGED_IDENTITIES 自动清理 bluecode.json 残留。
  ImportPluginMemo: TNewMemo;
  ImportSkillEntries: TStringList;
  ImportManagedSkillEntries: TStringList;
  ImportAgentEntries: TStringList;
  ImportMcpEntries: TStringList;
  ImportPluginEntries: TStringList;
  ImportSkillSelections: TStringList;
  ImportManagedSkillSelections: TStringList;
  ImportAgentSelections: TStringList;
  ImportMcpSelections: TStringList;
  ImportManifestPath: String;
  PreinstallPluginPage: TWizardPage;
  PreinstallPluginIntroFrame: TPanel;
  PreinstallPluginIntroPanel: TPanel;
  PreinstallPluginIntroLabel: TNewStaticText;
  PreinstallPluginList: TNewCheckListBox;
  PreinstallPluginDetailPanel: TPanel;
  PreinstallPluginDetailContentPanel: TPanel;
  PreinstallPluginDetailName: TNewStaticText;
  PreinstallPluginDetailSourceLabel: TNewStaticText;
  PreinstallPluginDetailSource: TNewStaticText;
  PreinstallPluginDetailDescLabel: TNewStaticText;
  PreinstallPluginDetailDesc: TNewStaticText;
  PreinstallPluginRiskFrame: TPanel;
  PreinstallPluginRiskPanel: TPanel;
  PreinstallPluginDetailRisk: TNewMemo;
  PreinstallPluginComponents: TStringList;
  PreinstallPluginDisplayNames: TStringList;
  PreinstallPluginDescriptions: TStringList;
  PreinstallPluginRisks: TStringList;
  PreinstallPluginSourceUrls: TStringList;
  PreinstallPluginChecks: TStringList;
  PreinstallSkillPage: TWizardPage;
  PreinstallSkillIntroFrame: TPanel;
  PreinstallSkillIntroPanel: TPanel;
  PreinstallSkillIntroLabel: TNewStaticText;
  PreinstallSkillList: TNewCheckListBox;
  PreinstallSkillDetailPanel: TPanel;
  PreinstallSkillDetailContentPanel: TPanel;
  PreinstallSkillDetailName: TNewStaticText;
  PreinstallSkillDetailSourceLabel: TNewStaticText;
  PreinstallSkillDetailSource: TNewStaticText;
  PreinstallSkillDetailDescLabel: TNewStaticText;
  PreinstallSkillDetailDesc: TNewStaticText;
  PreinstallSkillRiskFrame: TPanel;
  PreinstallSkillRiskPanel: TPanel;
  PreinstallSkillDetailRisk: TNewMemo;
  PreinstallSkillComponents: TStringList;
  PreinstallSkillDisplayNames: TStringList;
  PreinstallSkillDescriptions: TStringList;
  PreinstallSkillRisks: TStringList;
  PreinstallSkillSourceUrls: TStringList;
  PreinstallSkillChecks: TStringList;
  // 新增的"中量级"展示字段（B 方案）：版本/大小/分类/推荐标记/标签
  // tags 用 '|' 分隔多个值，渲染时拆开成 "tag1 · tag2 · tag3"
  PreinstallSkillVersions: TStringList;
  PreinstallSkillSizes: TStringList;
  PreinstallSkillCategories: TStringList;
  PreinstallSkillRecommended: TStringList;
  PreinstallSkillTags: TStringList;
  PreinstallSkillToolbar: TPanel;
  PreinstallSkillBtnSelectAll: TNewButton;
  PreinstallSkillBtnSelectNone: TNewButton;
  PreinstallSkillStatsLabel: TNewStaticText;
  // 详情面板新增字段
  PreinstallSkillDetailRecommendedTag: TNewStaticText;
  PreinstallSkillDetailVersionLabel: TNewStaticText;
  PreinstallSkillDetailVersion: TNewStaticText;
  PreinstallSkillDetailSizeLabel: TNewStaticText;
  PreinstallSkillDetailSize: TNewStaticText;
  PreinstallSkillDetailCategoryLabel: TNewStaticText;
  PreinstallSkillDetailCategory: TNewStaticText;
  PreinstallSkillDetailTagsLabel: TNewStaticText;
  PreinstallSkillDetailTags: TNewStaticText;

  // === Hub 中枢页相关全局变量 ===
  // 决定 [Files] / 各页 / CurStepChanged 的分支走向。
  // 取值：'install' | 'rollback' | 'uninstall'
  HubAction: String;
  HubPage: TWizardPage;
  HubInstallRadio:    TNewRadioButton;
  HubRollbackRadio:   TNewRadioButton;
  HubUninstallRadio:  TNewRadioButton;
  HubInstallDesc:     TNewStaticText;
  HubRollbackDesc:    TNewStaticText;
  HubUninstallDesc:   TNewStaticText;
  HubHintLabel:       TNewStaticText;
  IsAlreadyInstalled: Boolean;

  // === 安装模式（profile）相关 ===
  // 取值：'isolated' | 'default'。ProfilePage 让用户选；
  // 仅在 install 流程下生效（rollback/uninstall 沿用已装 profile）。
  ProfilePage: TWizardPage;
  HubProfileGroup: TNewStaticText;
  HubProfileReasonLabel: TNewStaticText;
  HubProfileIsolatedRadio: TNewRadioButton;
  HubProfileIsolatedDesc:  TNewStaticText;
  HubProfileDefaultRadio:  TNewRadioButton;
  HubProfileDefaultDesc:   TNewStaticText;
  // 已检测到的现有 install profile（'isolated' / 'default' / ''）。
  // 来自 install index 的 profile 字段；老用户（无字段但有 ARP）legacy-inference 为 isolated。
  ExistingInstallProfile: String;

  // Rollback / Uninstall 完成后展示的页面，仅这两条分支会显示
  DonePage: TWizardPage;
  DoneMemo: TNewMemo;

  // B1 策略：configDir / dataRoot 必须落在非 C 固定盘。
  // PreferredDrive 形如 'D:'、'E:' 等；机器只有 C 盘时为空字符串，
  // 此时 NextButtonClick / PrepareToInstall 会硬阻断 install 分支。
  PreferredDrive: String;

  // 跨模式自动卸载进度页：仅在 NextButtonClick(ProfilePage) 跨模式分支创建/绑定，
  // ExecUninstallAction 内看到非 nil 时启用异步 Exec + 轮询 progress-log 细粒度更新；
  // Hub "完全卸载" 路径下该变量保持 nil，ExecUninstallAction 走原同步 Exec 行为。
  // 跨模式分支用 try/finally 保证用完一定 Hide 并置 nil，避免错误弹框被进度页悬浮压住。
  CrossModeProgressPage: TOutputProgressWizardPage;

  // 异步 mitc-bluecode-env.exe uninstall 非 0 退出时，由 PersistAndLogStdoutOnFailure
  // 把 {tmp} 下原始 stdout/stderr 复制到 %USERPROFILE% 一个带时间戳的持久化文件，
  // 路径写入此全局变量，供 NextButtonClick 跨模式分支的失败弹框展示给用户截图发回。
  LastCrossModeStdoutPath: String;

const
  DRIVE_FIXED = 3;
  ATTR_DIRECTORY = $10;
  CP_UTF8 = 65001;

function GetDriveTypeWide(lpRootPathName: String): Cardinal;
  external 'GetDriveTypeW@kernel32.dll stdcall';

function MultiByteToWideChar(CodePage: Cardinal; dwFlags: Cardinal; lpMultiByteStr: AnsiString;
  cbMultiByte: Integer; lpWideCharStr: String; cchWideChar: Integer): Integer;
  external 'MultiByteToWideChar@kernel32.dll stdcall';

// 选第一个非 C 的固定盘（D..Z）。无可用盘则返回 ''。
function PickPreferredNonSystemDrive(): String;
var
  I: Integer;
  Root: String;
begin
  Result := '';
  for I := Ord('D') to Ord('Z') do
  begin
    Root := Chr(I) + ':\';
    if GetDriveTypeWide(Root) = DRIVE_FIXED then
    begin
      Result := Chr(I) + ':';
      Exit;
    end;
  end;
end;

// 路径是否落在 C 盘（含 'C:' 前缀的任何形态，不区分大小写）。
function IsCDrivePath(P: String): Boolean;
var
  T: String;
begin
  T := UpperCase(Trim(P));
  Result := (Length(T) >= 2) and (T[1] = 'C') and (T[2] = ':');
end;

// Read a single value from HKCU\Environment. Returns '<未设置>' when the key
// is missing so the Detect page can show "value will be created" rather than
// "value will change".
function ReadHkcuEnv(Name: String): String;
var
  Value: String;
begin
  if RegQueryStringValue(HKEY_CURRENT_USER, 'Environment', Name, Value) then
    Result := Value
  else
    Result := '<未设置>';
end;

function SplitTabs(Line: String): TArrayOfString;
var
  I, Count, Last: Integer;
begin
  Count := 0;
  SetArrayLength(Result, 0);
  Last := 1;
  for I := 1 to Length(Line) do
  begin
    if Line[I] = #9 then
    begin
      SetArrayLength(Result, Count + 1);
      Result[Count] := Copy(Line, Last, I - Last);
      Last := I + 1;
      Count := Count + 1;
    end;
  end;
  SetArrayLength(Result, Count + 1);
  Result[Count] := Copy(Line, Last, Length(Line) - Last + 1);
end;

function ReadLastProgressLine(LogPath: String): String;
var
  Lines: TArrayOfString;
  I: Integer;
begin
  Result := '';
  if not FileExists(LogPath) then Exit;
  if not LoadStringsFromFile(LogPath, Lines) then Exit;
  for I := GetArrayLength(Lines) - 1 downto 0 do
    if (Lines[I] <> '') and (Pos('PROGRESS', Lines[I]) = 1) then
    begin
      Result := Lines[I];
      Exit;
    end;
end;

function TranslateProgressLine(Line: String): String;
var
  Parts: TArrayOfString;
  StepId, Msg: String;
begin
  Result := Line;
  Parts := SplitTabs(Line);
  if GetArrayLength(Parts) < 4 then Exit;
  StepId := Parts[1];
  Msg := Parts[3];

  if StepId = 'prepare' then
    Result := '正在准备目录...'
  else if StepId = 'config' then
    Result := '正在合并 BlueCode 配置...'
  else if StepId = 'package' then
    Result := '正在更新依赖清单...'
  else if StepId = 'compat' then
    Result := '正在准备 OpenCode 兼容层...'
  else if StepId = 'runtime' then
    Result := '正在准备运行时（Node、Bun、BlueCode）...'
  else if StepId = 'runtime.node' then
  begin
    if Pos('Downloading', Msg) > 0 then
      Result := '正在下载 Node.js v22 LTS 运行时（约 30 MB）...'
    else
      Result := '正在检查 Node.js 运行时...';
  end
  else if StepId = 'runtime.bun' then
  begin
    if Pos('Downloading', Msg) > 0 then
      Result := '正在下载 Bun 运行时（约 30 MB）...'
    else
      Result := '正在检查 Bun 运行时...';
  end
  else if StepId = 'runtime.bluecode' then
  begin
    if Pos('Installing', Msg) > 0 then
      Result := '正在从企业 npm 源安装 BlueCode CLI（约 50 MB）...'
    else
      Result := '正在检查 BlueCode CLI...';
  end
  else if StepId = 'runtime.cache' then
    Result := '正在预热 BlueCode 插件缓存...'
  else if StepId = 'runtime.shim' then
    Result := '正在安装命令 shim (mitc-bluecode)...'
  else if StepId = 'install' then
    Result := '开始安装预置插件和 Skills...'
  else if Pos('install.', StepId) = 1 then
    Result := '正在安装 ' + Copy(StepId, 9, MaxInt) + '...'
  else if StepId = 'manifest' then
    Result := '正在写入安装清单...'
  else if StepId = 'report' then
    Result := '正在生成安装报告...'
  else if StepId = 'done' then
    Result := '初始化完成';
end;

function PopField(var Value: String): String; forward;

function GetSelectedComponentsCsv(): String;
var
  S, ComponentName: String;
  I: Integer;
begin
  S := '';
  if Assigned(PreinstallPluginComponents) then
  begin
    for I := 0 to PreinstallPluginComponents.Count - 1 do
    begin
      if Assigned(PreinstallPluginList)
         and (I < PreinstallPluginList.Items.Count)
         and PreinstallPluginList.Checked[I] then
      begin
        ComponentName := Trim(PreinstallPluginComponents[I]);
        if ComponentName <> '' then
          S := S + ',' + ComponentName;
      end;
    end;
  end;

  if Assigned(PreinstallSkillComponents) then
  begin
    for I := 0 to PreinstallSkillComponents.Count - 1 do
    begin
      if Assigned(PreinstallSkillList)
         and (I < PreinstallSkillList.Items.Count)
         and PreinstallSkillList.Checked[I] then
      begin
        ComponentName := Trim(PreinstallSkillComponents[I]);
        if ComponentName <> '' then
          S := S + ',' + ComponentName;
      end;
    end;
  end;

  if Length(S) > 0 then Delete(S, 1, 1);
  Result := S;
end;

procedure ParseCommandLine();
var
  I: Integer;
  Param, Upper: String;
begin
  CmdLineConfigDir := '';
  CmdLineDataRoot := '';
  for I := 1 to ParamCount do
  begin
    Param := ParamStr(I);
    Upper := Uppercase(Param);
    if Pos('/CONFIGDIR=', Upper) = 1 then
      CmdLineConfigDir := Copy(Param, Length('/CONFIGDIR=') + 1, MaxInt);
    if Pos('/DATAROOT=', Upper) = 1 then
      CmdLineDataRoot := Copy(Param, Length('/DATAROOT=') + 1, MaxInt);
  end;
end;

procedure RefreshAdvancedEnable();
var
  Enabled: Boolean;
  I: Integer;
begin
  if not Assigned(AdvancedPage) then Exit;
  Enabled := UseAdvancedCheckBox.Checked;
  // We Add() exactly 2 input dirs in InitializeWizard.
  for I := 0 to 1 do
  begin
    AdvancedPage.Edits[I].Enabled := Enabled;
    AdvancedPage.Buttons[I].Enabled := Enabled;
    AdvancedPage.PromptLabels[I].Enabled := Enabled;
  end;
end;

procedure UseAdvancedCheckBoxClick(Sender: TObject);
begin
  RefreshAdvancedEnable();
end;

procedure RefreshDetectMemo();
var
  S: String;
  PathLen: Integer;
  PathVal: String;
begin
  if not Assigned(DetectMemo) then Exit;

  S :=
    '以下显示的是你电脑「现在」的环境变量值，不是即将安装到的位置。' + #13#10 +
    '安装目标位于「高级设置」页（默认会落到非 C 盘）。' + #13#10 + #13#10 +
    '----------------------------------------------------------------' + #13#10 +
    '安装时会发生什么：' + #13#10 +
    '----------------------------------------------------------------' + #13#10 +
    '  1. 下方「现有值」会先备份到 <dataRoot>\pre-install-snapshot.json' + #13#10 +
    '     （首次写入后不再覆盖，可一键回滚）。' + #13#10 + #13#10 +
    '  2. 随后写入分发包管理的新值：新终端里 mitc-bluecode 与直接运行 bluecode' + #13#10 +
    '     都会继承同一套用户级变量，从而命中同一配置根（详见 USER-GUIDE.md「配置根命运」）。' + #13#10 +
    '     HOME 仅做 Windows 兼容性补缺：未设置时补为 %USERPROFILE%，已存在则保留不覆盖。' + #13#10 + #13#10 +
    '  3. 不适应想回滚原 BlueCode 环境：重新运行本安装包 → 首页「回滚环境」。' + #13#10 + #13#10 +
    '  4. 完全卸载：重新运行本安装包 → 首页「完全卸载」。' + #13#10 + #13#10 +
    '----------------------------------------------------------------' + #13#10 +
    '现有值（HOME 为补缺变量，已存在时不会被替换）：' + #13#10 +
    '----------------------------------------------------------------' + #13#10 +
    '  XDG_CONFIG_HOME       = ' + ReadHkcuEnv('XDG_CONFIG_HOME')     + #13#10 +
    '  XDG_CACHE_HOME        = ' + ReadHkcuEnv('XDG_CACHE_HOME')      + #13#10 +
    '  OPENCODE_CONFIG_DIR   = ' + ReadHkcuEnv('OPENCODE_CONFIG_DIR') + #13#10 +
    '  BLUECODE_CONFIG_DIR   = ' + ReadHkcuEnv('BLUECODE_CONFIG_DIR') + #13#10 +
    '  BLUECODE_ENV_HOME     = ' + ReadHkcuEnv('BLUECODE_ENV_HOME')   + #13#10 +
    '  HOME                  = ' + ReadHkcuEnv('HOME')                + #13#10;

  PathVal := ReadHkcuEnv('Path');
  if PathVal = '<未设置>' then
    PathLen := 0
  else
    PathLen := Length(PathVal);
  S := S +
    '  Path (user)           : 长度 ' + IntToStr(PathLen) + ' 字符' + #13#10;

  if PreferredDrive = '' then
    S := S + #13#10 +
      '----------------------------------------------------------------' + #13#10 +
      '! 未检测到非 C 盘的固定磁盘 !' + #13#10 +
      '本工具要求 configDir 与 dataRoot 必须位于非 C 盘，安装将无法继续。' + #13#10 +
      '请挂载或新增非 C 分区后重试。' + #13#10;

  DetectMemo.Text := S;
end;

procedure DetectPageActivate(Sender: TWizardPage);
begin
  RefreshDetectMemo();
end;

procedure CreateDetectPage();
begin
  DetectPage := CreateCustomPage(
    wpWelcome,
    '当前环境快照（安装前现状）',
    '展示当前用户级环境变量、安装会做什么，以及如何回滚 / 卸载');

  DetectMemo := TNewMemo.Create(DetectPage);
  DetectMemo.Parent := DetectPage.Surface;
  DetectMemo.Left := 0;
  DetectMemo.Top := 0;
  DetectMemo.Width := DetectPage.SurfaceWidth;
  DetectMemo.Height := DetectPage.SurfaceHeight;
  DetectMemo.ScrollBars := ssVertical;
  DetectMemo.ReadOnly := True;
  DetectMemo.Color := clWindow;
  DetectMemo.WordWrap := True;
  DetectMemo.Font.Name := 'Consolas';

  DetectPage.OnActivate := @DetectPageActivate;

  RefreshDetectMemo();
end;

function ReadManagedEnvOrEmpty(Name: String): String;
begin
  Result := Trim(ReadHkcuEnv(Name));
  if Result = '<未设置>' then
    Result := '';
end;

function IsMarkdownAgentFile(FileName: String): Boolean;
var
  Ext: String;
begin
  Ext := LowerCase(ExtractFileExt(FileName));
  Result := (Ext = '.md') or (Ext = '.markdown');
end;

function NormalizePathForCompare(Value: String): String;
begin
  Result := LowerCase(Trim(Value));
  while (Length(Result) > 0) and ((Result[Length(Result)] = '\') or (Result[Length(Result)] = '/')) do
    Delete(Result, Length(Result), 1);
end;

// ---------- wide-char 安全的字符串查找 helper ----------
// Inno Pascal Script 在 Unicode iss 里，Pos(SubStr, Str) 对含 BMP 非 ASCII 字符（中日韩
// 等）的 String 会按系统 ANSI 代码页（中文 Windows 上是 CP_936）的"字节位置"返回，
// 而 Copy/Delete 是 wide-char 位置语义。每多一个 2-byte ANSI 字（典型中文）在命中位
// 之前，Pos 返回值就比真实 wide-char 位置多 1，最终导致 Copy/Delete 多吞 N 个 wide
// char。任何"在可能含中文的串里找一个 ASCII 字符/子串、且把返回位置交给 Copy/Delete"
// 的场景都必须用下面的 helper，绝对不要用 Pos。
//
// 历史踩坑：导入页 MCP 列表里中文 MCP 名（如 cobra用例简化mcp）显示成
// cobra用例简化mcpC:\，根因就是 PopField 里的 Pos(#9, Value)。同类隐患还有 skill
// tags 拆分、PROGRESS 行解析、install-index JSON 解析等。
function FindWideChar(const Ch: Char; const S: String; StartPos: Integer): Integer;
var
  I: Integer;
begin
  Result := 0;
  if StartPos < 1 then StartPos := 1;
  for I := StartPos to Length(S) do
    if S[I] = Ch then
    begin
      Result := I;
      Exit;
    end;
end;

function FindWideSubstr(const Sub, S: String; StartPos: Integer): Integer;
var
  I, J, SubLen, SLen: Integer;
  Match: Boolean;
begin
  Result := 0;
  SubLen := Length(Sub);
  SLen := Length(S);
  if (SubLen = 0) or (SubLen > SLen) then Exit;
  if StartPos < 1 then StartPos := 1;
  for I := StartPos to SLen - SubLen + 1 do
  begin
    Match := True;
    for J := 1 to SubLen do
      if S[I + J - 1] <> Sub[J] then
      begin
        Match := False;
        Break;
      end;
    if Match then
    begin
      Result := I;
      Exit;
    end;
  end;
end;

function PopField(var Value: String): String;
var
  P: Integer;
begin
  // wide-char 安全：见 FindWideChar 函数顶部的注释
  P := FindWideChar(#9, Value, 1);
  if P = 0 then
  begin
    Result := Value;
    Value := '';
  end
  else
  begin
    Result := Copy(Value, 1, P - 1);
    Delete(Value, 1, P);
  end;
end;

function FindEntryByName(List: TStringList; const EntryName: String): Integer;
var
  I: Integer;
  Probe: String;
begin
  Result := -1;
  for I := 0 to List.Count - 1 do
  begin
    Probe := List[I];
    if SameText(PopField(Probe), EntryName) then
    begin
      Result := I;
      Exit;
    end;
  end;
end;

procedure SetSelectionValue(List: TStringList; const EntryName, Value: String);
var
  I: Integer;
begin
  I := FindEntryByName(List, EntryName);
  if I < 0 then
    List.Add(EntryName + #9 + Value)
  else
    List[I] := EntryName + #9 + Value;
end;

function GetSelectionValue(List: TStringList; const EntryName: String): String;
var
  I: Integer;
  Probe: String;
begin
  Result := '';
  I := FindEntryByName(List, EntryName);
  if I < 0 then Exit;
  Probe := List[I];
  PopField(Probe);
  Result := PopField(Probe);
end;

function IsAutoLoadedSkillRoot(Root, UserProfile: String): Boolean;
var
  NormalizedRoot, ClaudeRoot, AgentsRoot: String;
begin
  NormalizedRoot := NormalizePathForCompare(Root);
  ClaudeRoot := NormalizePathForCompare(UserProfile + '\.claude\skills');
  AgentsRoot := NormalizePathForCompare(UserProfile + '\.agents\skills');
  Result := (NormalizedRoot = ClaudeRoot) or (NormalizedRoot = AgentsRoot);
end;

function IsSelectedPreinstalledSkill(Name: String): Boolean; forward;

function IsSelectionEnabledForSkill(Name, State: String): Boolean;
begin
  Result := (State = 'manual') and not IsSelectedPreinstalledSkill(Name);
end;

procedure CaptureImportSelections();
var
  I: Integer;
  Line, Name, State: String;
begin
  if not Assigned(ImportSkillSelections) or not Assigned(ImportAgentSelections) or
     not Assigned(ImportMcpSelections) then Exit;
  if not Assigned(ImportSkillEntries) or not Assigned(ImportManagedSkillEntries) or
     not Assigned(ImportManagedSkillSelections) or
     not Assigned(ImportAgentEntries) or
     not Assigned(ImportMcpEntries) then Exit;
  if not Assigned(ImportSkillList) or not Assigned(ImportManagedSkillList) or
     not Assigned(ImportAgentList) or
     not Assigned(ImportMcpList) then Exit;

  ImportSkillSelections.Clear;
  ImportManagedSkillSelections.Clear;
  ImportAgentSelections.Clear;
  ImportMcpSelections.Clear;

  for I := 0 to ImportSkillEntries.Count - 1 do
  begin
    Line := ImportSkillEntries[I];
    Name := PopField(Line);
    State := PopField(Line);
    if IsSelectionEnabledForSkill(Name, State) then
      SetSelectionValue(ImportSkillSelections, Name, IntToStr(Integer(ImportSkillList.Checked[I])));
  end;

  for I := 0 to ImportManagedSkillEntries.Count - 1 do
  begin
    Line := ImportManagedSkillEntries[I];
    Name := PopField(Line);
    SetSelectionValue(ImportManagedSkillSelections, Name, IntToStr(Integer(ImportManagedSkillList.Checked[I])));
  end;

  for I := 0 to ImportAgentEntries.Count - 1 do
  begin
    Line := ImportAgentEntries[I];
    Name := PopField(Line);
    SetSelectionValue(ImportAgentSelections, Name, IntToStr(Integer(ImportAgentList.Checked[I])));
  end;

  for I := 0 to ImportMcpEntries.Count - 1 do
  begin
    Line := ImportMcpEntries[I];
    Name := PopField(Line);
    SetSelectionValue(ImportMcpSelections, Name, IntToStr(Integer(ImportMcpList.Checked[I])));
  end;

  // 历史 plugin 是纯展示，不收集任何 selection 状态。
end;

function SavedSelectionOrDefault(Selections: TStringList; const Name: String; DefaultValue: Boolean): Boolean;
var
  Saved: String;
begin
  Saved := GetSelectionValue(Selections, Name);
  if Saved = '' then
    Result := DefaultValue
  else
    Result := Saved = '1';
end;

function SkillDisplayGroup(Name, State: String): String;
begin
  if IsSelectedPreinstalledSkill(Name) then
    Result := '2'
  else if State = 'auto' then
    Result := '1'
  else
    Result := '0';
end;

procedure SortSkillEntriesForDisplay(List: TStringList);
var
  Sorted, Rebuilt: TStringList;
  I: Integer;
  Line, Name, State: String;
begin
  Sorted := TStringList.Create;
  Rebuilt := TStringList.Create;
  try
    for I := 0 to List.Count - 1 do
    begin
      Line := List[I];
      Name := PopField(Line);
      State := PopField(Line);
      Sorted.Add(SkillDisplayGroup(Name, State) + #9 + LowerCase(Name) + #9 + List[I]);
    end;
    Sorted.Sort;
    for I := 0 to Sorted.Count - 1 do
    begin
      Line := Sorted[I];
      PopField(Line);
      PopField(Line);
      Rebuilt.Add(Line);
    end;
    List.Assign(Rebuilt);
  finally
    Rebuilt.Free;
    Sorted.Free;
  end;
end;

procedure RemoveManagedConflictsFromImportSkills();
var
  I: Integer;
  Line, Name: String;
begin
  if not Assigned(ImportSkillEntries) or not Assigned(ImportManagedSkillEntries) then Exit;
  // 同名冲突时只保留右侧 managed，左侧原生/自动加载列表删除该项。
  for I := ImportSkillEntries.Count - 1 downto 0 do
  begin
    Line := ImportSkillEntries[I];
    Name := PopField(Line);
    if FindEntryByName(ImportManagedSkillEntries, Name) >= 0 then
      ImportSkillEntries.Delete(I);
  end;
end;

function SkipJsonWhitespace(const Text: String; Position: Integer): Integer;
begin
  Result := Position;
  while (Result <= Length(Text)) and (Text[Result] <= ' ') do
    Result := Result + 1;
end;

function Utf8AnsiToString(const Raw: AnsiString): String;
var
  Len: Integer;
begin
  if Length(Raw) = 0 then
  begin
    Result := '';
    Exit;
  end;

  Len := MultiByteToWideChar(CP_UTF8, 0, Raw, Length(Raw), '', 0);
  if Len <= 0 then
  begin
    Result := Raw;
    Exit;
  end;

  SetLength(Result, Len);
  MultiByteToWideChar(CP_UTF8, 0, Raw, Length(Raw), Result, Len);
  if (Length(Result) > 0) and (Ord(Result[1]) = $FEFF) then
  begin
    Delete(Result, 1, 1);
  end;
end;

function HexNibbleValue(Ch: Char): Integer;
begin
  if (Ch >= '0') and (Ch <= '9') then
    Result := Ord(Ch) - Ord('0')
  else if (Ch >= 'A') and (Ch <= 'F') then
    Result := 10 + Ord(Ch) - Ord('A')
  else if (Ch >= 'a') and (Ch <= 'f') then
    Result := 10 + Ord(Ch) - Ord('a')
  else
    Result := -1;
end;

function ReadJsonUnicodeEscape(const Text: String; var Position: Integer): String;
var
  I, Nibble, CodePoint: Integer;
begin
  Result := '';
  CodePoint := 0;
  if Position + 4 > Length(Text) then Exit;
  for I := 1 to 4 do
  begin
    Nibble := HexNibbleValue(Text[Position + I]);
    if Nibble < 0 then Exit;
    CodePoint := (CodePoint * 16) + Nibble;
  end;
  Position := Position + 4;
  Result := Chr(CodePoint);
end;

function ReadJsonStringToken(const Text: String; var Position: Integer): String;
var
  Ch, NextCh: Char;
begin
  Result := '';
  if (Position > Length(Text)) or (Text[Position] <> '"') then Exit;
  Position := Position + 1;
  while Position <= Length(Text) do
  begin
    Ch := Text[Position];
    if Ch = '\' then
    begin
      Position := Position + 1;
      if Position > Length(Text) then Break;
      NextCh := Text[Position];
      case NextCh of
        '"', '\', '/': Result := Result + NextCh;
        'b': Result := Result + #8;
        'f': Result := Result + #12;
        'n': Result := Result + #10;
        'r': Result := Result + #13;
        't': Result := Result + #9;
        'u': Result := Result + ReadJsonUnicodeEscape(Text, Position);
      else
        Result := Result + NextCh;
      end;
    end
    else if Ch = '"' then
    begin
      Position := Position + 1;
      Exit;
    end
    else
      Result := Result + Ch;
    Position := Position + 1;
  end;
end;

function FindRootPropertyValueStart(const Text, PropertyName: String; var ValuePos: Integer): Boolean;
var
  I, J, Depth: Integer;
  Token: String;
  Ch: Char;
begin
  Result := False;
  ValuePos := 0;
  I := 1;
  Depth := 0;
  while I <= Length(Text) do
  begin
    Ch := Text[I];
    if Ch = '"' then
    begin
      Token := ReadJsonStringToken(Text, I);
      if Depth = 1 then
      begin
        J := SkipJsonWhitespace(Text, I);
        if (J <= Length(Text)) and (Text[J] = ':') and (Token = PropertyName) then
        begin
          ValuePos := SkipJsonWhitespace(Text, J + 1);
          Result := ValuePos > 0;
          Exit;
        end;
        I := J;
      end;
      Continue;
    end;
    if (Ch = '{') or (Ch = '[') then
      Depth := Depth + 1
    else if (Ch = '}') or (Ch = ']') then
      Depth := Depth - 1;
    I := I + 1;
  end;
end;

function ExtractJsonObjectKeys(const Text, PropertyName, SourcePath, Kind: String;
  Lines, Names: TStringList): Integer;
var
  I, J, Depth, ValuePos: Integer;
  Token: String;
begin
  Result := 0;
  if not FindRootPropertyValueStart(Text, PropertyName, ValuePos) then Exit;
  if (ValuePos > Length(Text)) or (Text[ValuePos] <> '{') then Exit;

  I := ValuePos + 1;
  Depth := 1;
  while (I <= Length(Text)) and (Depth > 0) do
  begin
    if Text[I] = '"' then
    begin
      Token := ReadJsonStringToken(Text, I);
      if Depth = 1 then
      begin
        J := SkipJsonWhitespace(Text, I);
        if (J <= Length(Text)) and (Text[J] = ':') and (Names.IndexOf(Token) < 0) then
        begin
          Names.Add(Token);
          Lines.Add(Kind + #9 + Token + #9 + SourcePath);
          Result := Result + 1;
        end;
        I := J;
      end;
      Continue;
    end;
    if (Text[I] = '{') or (Text[I] = '[') then
      Depth := Depth + 1
    else if (Text[I] = '}') or (Text[I] = ']') then
      Depth := Depth - 1;
    I := I + 1;
  end;
end;

function ExtractJsonObjectKeysWithOrigin(const Text, PropertyName, SourcePath, Kind, OriginalKey: String;
  Lines, Names: TStringList): Integer;
var
  I, J, Depth, ValuePos: Integer;
  Token: String;
begin
  Result := 0;
  if not FindRootPropertyValueStart(Text, PropertyName, ValuePos) then Exit;
  if (ValuePos > Length(Text)) or (Text[ValuePos] <> '{') then Exit;

  I := ValuePos + 1;
  Depth := 1;
  while (I <= Length(Text)) and (Depth > 0) do
  begin
    if Text[I] = '"' then
    begin
      Token := ReadJsonStringToken(Text, I);
      if Depth = 1 then
      begin
        J := SkipJsonWhitespace(Text, I);
        if (J <= Length(Text)) and (Text[J] = ':') and (Names.IndexOf(Token) < 0) then
        begin
          Names.Add(Token);
          Lines.Add(Kind + #9 + Token + #9 + SourcePath + #9 + OriginalKey);
          Result := Result + 1;
        end;
        I := J;
      end;
      Continue;
    end;
    if (Text[I] = '{') or (Text[I] = '[') then
      Depth := Depth + 1
    else if (Text[I] = '}') or (Text[I] = ']') then
      Depth := Depth - 1;
    I := I + 1;
  end;
end;

function ExtractJsonStringArrayItems(const Text, PropertyName, SourcePath, Kind: String;
  Lines, Values: TStringList): Integer;
var
  I, Depth, ValuePos: Integer;
  Token: String;
begin
  Result := 0;
  if not FindRootPropertyValueStart(Text, PropertyName, ValuePos) then Exit;
  if (ValuePos > Length(Text)) or (Text[ValuePos] <> '[') then Exit;

  I := ValuePos + 1;
  Depth := 1;
  while (I <= Length(Text)) and (Depth > 0) do
  begin
    if Text[I] = '"' then
    begin
      Token := ReadJsonStringToken(Text, I);
      if (Depth = 1) and (Values.IndexOf(Token) < 0) then
      begin
        Values.Add(Token);
        Lines.Add(Kind + #9 + Token + #9 + SourcePath);
        Result := Result + 1;
      end;
      Continue;
    end;
    if (Text[I] = '{') or (Text[I] = '[') then
      Depth := Depth + 1
    else if (Text[I] = '}') or (Text[I] = ']') then
      Depth := Depth - 1;
    I := I + 1;
  end;
end;

procedure AppendUnique(List: TStringList; Value: String);
begin
  if (Value <> '') and (List.IndexOf(Value) < 0) then
    List.Add(Value);
end;

function IsSuperpowersSkillName(Name: String): Boolean;
begin
  Result :=
    SameText(Name, 'brainstorming') or
    SameText(Name, 'dispatching-parallel-agents') or
    SameText(Name, 'executing-plans') or
    SameText(Name, 'finishing-a-development-branch') or
    SameText(Name, 'receiving-code-review') or
    SameText(Name, 'requesting-code-review') or
    SameText(Name, 'subagent-driven-development') or
    SameText(Name, 'systematic-debugging') or
    SameText(Name, 'test-driven-development') or
    SameText(Name, 'using-git-worktrees') or
    SameText(Name, 'using-superpowers') or
    SameText(Name, 'verification-before-completion') or
    SameText(Name, 'writing-plans') or
    SameText(Name, 'writing-skills');
end;

function IsSelectedPreinstalledPluginIdentity(Identity: String): Boolean; forward;

function IsSelectedPreinstalledSkill(Name: String): Boolean;
var
  I: Integer;
  ComponentName: String;
begin
  Result := False;
  if Assigned(PreinstallSkillComponents) and Assigned(PreinstallSkillList) then
    for I := 0 to PreinstallSkillComponents.Count - 1 do
      if (I < PreinstallSkillList.Items.Count) and PreinstallSkillList.Checked[I] then
      begin
        ComponentName := Trim(PreinstallSkillComponents[I]);
        if SameText(ComponentName, Name) or
           (SameText(ComponentName, 'mitc-skillhub') and
            (SameText(Name, 'mitc-skillhub-cli') or SameText(Name, 'mitc-skillhub-cli-registry'))) then
        begin
          Result := True;
          Exit;
        end;
      end;
  if IsSelectedPreinstalledPluginIdentity('superpowers') and IsSuperpowersSkillName(Name) then
  begin
    Result := True;
    Exit;
  end;
end;

function PluginIdentity(Value: String): String;
var
  Lower, Base: String;
begin
  Lower := LowerCase(Trim(Value));
  if Pos('superpowers', Lower) > 0 then
    Result := 'superpowers'
  else if (Pos('oh-my-openagent', Lower) > 0) or (Pos('oh-my-opencode', Lower) > 0) or SameText(Lower, 'omo') then
    Result := 'omo'
  else if Pos('opencode-damage-control', Lower) > 0 then
    Result := 'opencode-damage-control'
  else if Pos('bluecode-guard', Lower) > 0 then
    Result := 'bluecode-guard'
  else if Pos('opencode-agent-memory', Lower) > 0 then
    Result := 'opencode-agent-memory'
  else if Pos('opencode-mem', Lower) > 0 then
    Result := 'opencode-mem'
  else
  begin
    Base := ExtractFileName(Lower);
    if Base <> '' then
      Result := ChangeFileExt(Base, '')
    else
      Result := Lower;
  end;
end;

function PluginDisplayName(Value: String): String;
var
  Trimmed, Base: String;
begin
  Trimmed := Trim(Value);
  Base := ExtractFileName(Trimmed);
  if Base <> '' then
    Result := ChangeFileExt(Base, '')
  else
    Result := Trimmed;
end;

function IsSelectedPreinstalledPluginIdentity(Identity: String): Boolean;
var
  I: Integer;
begin
  Result := False;
  if not Assigned(PreinstallPluginComponents) then Exit;

  for I := 0 to PreinstallPluginComponents.Count - 1 do
  begin
    if Assigned(PreinstallPluginList)
       and (I < PreinstallPluginList.Items.Count)
       and PreinstallPluginList.Checked[I] then
    begin
      if SameText(Identity, PreinstallPluginComponents[I]) then
      begin
        Result := True;
        Exit;
      end;
    end;
  end;
end;

procedure ScanSkillRoot(Root: String; Lines, FoundSkills: TStringList; State: String);
var
  FindRec: TFindRec;
  SkillDir, SkillName: String;
begin
  if Root = '' then Exit;
  if DirExists(Root) then
  begin
    if FindFirst(AddBackslash(Root) + '*', FindRec) then
    begin
      try
        repeat
          if (FindRec.Name <> '.') and (FindRec.Name <> '..')
             and ((FindRec.Attributes and ATTR_DIRECTORY) <> 0) then
          begin
            SkillDir := AddBackslash(Root) + FindRec.Name;
            if FileExists(AddBackslash(SkillDir) + 'SKILL.md') then
            begin
              SkillName := FindRec.Name;
              if FoundSkills.IndexOf(SkillName) < 0 then
              begin
                FoundSkills.Add(SkillName);
                if State = 'managed' then
                  Lines.Add('SKILL_MANAGED' + #9 + SkillName + #9 + SkillDir)
                else if State = 'auto' then
                  Lines.Add('SKILL_AUTO' + #9 + SkillName + #9 + SkillDir)
                else
                  Lines.Add('SKILL' + #9 + SkillName + #9 + SkillDir);
              end;
            end;
          end;
        until not FindNext(FindRec);
      finally
        FindClose(FindRec);
      end;
    end;
  end;
end;

procedure ScanAgentRoot(Root: String; Lines, FoundAgents: TStringList);
var
  FindRec: TFindRec;
  AgentName, AgentPath: String;
begin
  if Root = '' then Exit;
  if DirExists(Root) then
  begin
    if FindFirst(AddBackslash(Root) + '*', FindRec) then
    begin
      try
        repeat
          if (FindRec.Name <> '.') and (FindRec.Name <> '..')
             and ((FindRec.Attributes and ATTR_DIRECTORY) = 0)
             and IsMarkdownAgentFile(FindRec.Name) then
          begin
            AgentName := ChangeFileExt(FindRec.Name, '');
            AgentPath := AddBackslash(Root) + FindRec.Name;
            if FoundAgents.IndexOf(AgentName) < 0 then
            begin
              FoundAgents.Add(AgentName);
              Lines.Add('AGENT' + #9 + AgentName + #9 + AgentPath);
            end;
          end;
        until not FindNext(FindRec);
      finally
        FindClose(FindRec);
      end;
    end;
  end;
end;

procedure ScanBluecodeConfig(ConfigPath: String; Lines, FoundConfigAgents, FoundConfigMcps, FoundPlugins: TStringList);
var
  RawText: AnsiString;
  Text: String;
begin
  if ConfigPath = '' then Exit;
  if FileExists(ConfigPath) and LoadStringFromFile(ConfigPath, RawText) then
  begin
    Text := Utf8AnsiToString(RawText);
    ExtractJsonObjectKeys(Text, 'agent', ConfigPath, 'JSON_AGENT', Lines, FoundConfigAgents);
    ExtractJsonObjectKeysWithOrigin(Text, 'mcp', ConfigPath, 'JSON_MCP', 'mcp', Lines, FoundConfigMcps);
    ExtractJsonObjectKeysWithOrigin(Text, 'mcpServers', ConfigPath, 'JSON_MCP', 'mcpServers', Lines, FoundConfigMcps);
    ExtractJsonStringArrayItems(Text, 'plugin', ConfigPath, 'JSON_PLUGIN', Lines, FoundPlugins);
  end;
end;

procedure ScanImportCandidates(Lines: TStringList);
var
  SkillRoots, ManagedSkillRoots, AgentRoots, ConfigFiles, FoundSkills, FoundManagedSkills, FoundAgents, FoundConfigAgents, FoundConfigMcps, FoundPlugins: TStringList;
  I: Integer;
  UserProfile, OpencodeConfigDir, BluecodeConfigDir: String;
begin
  SkillRoots := TStringList.Create;
  ManagedSkillRoots := TStringList.Create;
  AgentRoots := TStringList.Create;
  ConfigFiles := TStringList.Create;
  FoundSkills := TStringList.Create;
  FoundManagedSkills := TStringList.Create;
  FoundAgents := TStringList.Create;
  FoundConfigAgents := TStringList.Create;
  FoundConfigMcps := TStringList.Create;
  FoundPlugins := TStringList.Create;
  try
    UserProfile := GetEnv('USERPROFILE');
    OpencodeConfigDir := ReadManagedEnvOrEmpty('OPENCODE_CONFIG_DIR');
    BluecodeConfigDir := ReadManagedEnvOrEmpty('BLUECODE_CONFIG_DIR');

    if OpencodeConfigDir <> '' then
    begin
      AppendUnique(ManagedSkillRoots, AddBackslash(OpencodeConfigDir) + 'skills');
      AppendUnique(AgentRoots, AddBackslash(OpencodeConfigDir) + 'agents');
      AppendUnique(AgentRoots, AddBackslash(OpencodeConfigDir) + 'agent');
      AppendUnique(ConfigFiles, AddBackslash(OpencodeConfigDir) + 'bluecode.json');
    end;
    if BluecodeConfigDir <> '' then
    begin
      AppendUnique(ManagedSkillRoots, AddBackslash(BluecodeConfigDir) + 'skills');
      AppendUnique(AgentRoots, AddBackslash(BluecodeConfigDir) + 'agents');
      AppendUnique(AgentRoots, AddBackslash(BluecodeConfigDir) + 'agent');
      AppendUnique(ConfigFiles, AddBackslash(BluecodeConfigDir) + 'bluecode.json');
    end;

    AppendUnique(SkillRoots, UserProfile + '\.config\opencode\skills');
    AppendUnique(SkillRoots, UserProfile + '\.config\bluecode\skills');
    AppendUnique(SkillRoots, UserProfile + '\.claude\skills');
    AppendUnique(SkillRoots, UserProfile + '\.agents\skills');

    AppendUnique(AgentRoots, UserProfile + '\.config\opencode\agents');
    AppendUnique(AgentRoots, UserProfile + '\.config\opencode\agent');
    AppendUnique(AgentRoots, UserProfile + '\.config\bluecode\agents');
    AppendUnique(AgentRoots, UserProfile + '\.config\bluecode\agent');
    AppendUnique(ConfigFiles, UserProfile + '\.config\opencode\bluecode.json');
    AppendUnique(ConfigFiles, UserProfile + '\.config\bluecode\bluecode.json');

    Lines.Add('VERSION' + #9 + '1');
    for I := 0 to ManagedSkillRoots.Count - 1 do
      ScanSkillRoot(ManagedSkillRoots[I], Lines, FoundManagedSkills, 'managed');
    for I := 0 to SkillRoots.Count - 1 do
      if IsAutoLoadedSkillRoot(SkillRoots[I], UserProfile) then
        ScanSkillRoot(SkillRoots[I], Lines, FoundSkills, 'auto')
      else
        ScanSkillRoot(SkillRoots[I], Lines, FoundSkills, 'manual');
    for I := 0 to AgentRoots.Count - 1 do
      ScanAgentRoot(AgentRoots[I], Lines, FoundAgents);
    for I := 0 to ConfigFiles.Count - 1 do
      ScanBluecodeConfig(ConfigFiles[I], Lines, FoundConfigAgents, FoundConfigMcps, FoundPlugins);
  finally
    FoundPlugins.Free;
    FoundConfigMcps.Free;
    FoundConfigAgents.Free;
    FoundAgents.Free;
    FoundManagedSkills.Free;
    FoundSkills.Free;
    ConfigFiles.Free;
    AgentRoots.Free;
    ManagedSkillRoots.Free;
    SkillRoots.Free;
  end;
end;

procedure RefreshImportEnable();
begin
  if not Assigned(ImportPage) then Exit;
  // ImportExistingCheckBox 只控制本页 Skills/Agents 的迁移开关；
  // MCP 在独立页面，始终可勾选，不应被本开关锁定。
  // ImportPluginMemo 是纯展示控件，不参与可用性切换。
  if Assigned(ImportSkillList) then
    ImportSkillList.Enabled := ImportExistingCheckBox.Checked;
  if Assigned(ImportManagedSkillList) then
    ImportManagedSkillList.Enabled := ImportExistingCheckBox.Checked;
  if Assigned(ImportAgentList) then
    ImportAgentList.Enabled := ImportExistingCheckBox.Checked;
  if Assigned(ImportMcpList) then
    ImportMcpList.Enabled := True;
end;

procedure ImportExistingCheckBoxClick(Sender: TObject);
begin
  RefreshImportEnable();
end;

procedure PopulateImportControls(Lines: TStringList);
var
  SeenAgents, SeenMcps, SeenPlugins: TStringList;
  I, ItemIndex: Integer;
  Line, Kind, Name, SourcePath, DisplayName, Identity, DisplayCaption, State, ExistingState, OriginalKey, Rest: String;
  DefaultChecked, Enabled: Boolean;
begin
  ImportSkillEntries.Clear;
  ImportManagedSkillEntries.Clear;
  ImportAgentEntries.Clear;
  ImportMcpEntries.Clear;
  ImportPluginEntries.Clear;
  ImportSkillList.Items.Clear;
  ImportManagedSkillList.Items.Clear;
  ImportAgentList.Items.Clear;
  ImportMcpList.Items.Clear;
  if Assigned(ImportPluginMemo) then
    ImportPluginMemo.Lines.Clear;

  SeenAgents := TStringList.Create;
  SeenMcps := TStringList.Create;
  SeenPlugins := TStringList.Create;
  try
    for I := 0 to Lines.Count - 1 do
    begin
      Line := Lines[I];
      Kind := PopField(Line);
      Name := PopField(Line);
      SourcePath := Line;

      if Kind = 'SKILL_MANAGED' then
      begin
        if FindEntryByName(ImportManagedSkillEntries, Name) < 0 then
          ImportManagedSkillEntries.Add(Name + #9 + 'managed' + #9 + SourcePath);
        Continue;
      end;

      if (Kind = 'SKILL') or (Kind = 'SKILL_AUTO') then
      begin
        if Kind = 'SKILL_AUTO' then
          State := 'auto'
        else
          State := 'manual';

        ItemIndex := FindEntryByName(ImportSkillEntries, Name);
        if ItemIndex < 0 then
          ImportSkillEntries.Add(Name + #9 + State + #9 + SourcePath)
        else
        begin
          ExistingState := ImportSkillEntries[ItemIndex];
          PopField(ExistingState);
          ExistingState := PopField(ExistingState);
          if (State = 'auto') and (ExistingState <> 'auto') then
            ImportSkillEntries[ItemIndex] := Name + #9 + State + #9 + SourcePath;
        end;
        Continue;
      end;

      if (Kind = 'AGENT') or (Kind = 'JSON_AGENT') then
      begin
        if SeenAgents.IndexOf(LowerCase(Name)) >= 0 then Continue;
        SeenAgents.Add(LowerCase(Name));
        ImportAgentEntries.Add(Name + #9 + Kind + #9 + SourcePath);
        Continue;
      end;

      if Kind = 'JSON_MCP' then
      begin
        Rest := SourcePath;
        SourcePath := PopField(Rest);
        OriginalKey := Rest;
        if SeenMcps.IndexOf(LowerCase(Name)) >= 0 then Continue;
        SeenMcps.Add(LowerCase(Name));
        ImportMcpEntries.Add(Name + #9 + SourcePath + #9 + OriginalKey);
        Continue;
      end;

      if Kind = 'JSON_PLUGIN' then
      begin
        Identity := PluginIdentity(Name);
        if Identity = '' then Continue;
        if IsSelectedPreinstalledPluginIdentity(Identity) then Continue;
        DisplayName := PluginDisplayName(Name);
        if DisplayName = '' then Continue;
        if SeenPlugins.IndexOf(LowerCase(DisplayName)) >= 0 then Continue;
        SeenPlugins.Add(LowerCase(DisplayName));
        ImportPluginEntries.Add(DisplayName + #9 + Name + #9 + SourcePath);
      end;
    end;

    RemoveManagedConflictsFromImportSkills();
    SortSkillEntriesForDisplay(ImportSkillEntries);
    SortSkillEntriesForDisplay(ImportManagedSkillEntries);
    ImportAgentEntries.Sort;
    ImportMcpEntries.Sort;
    ImportPluginEntries.Sort;

    for I := 0 to ImportSkillEntries.Count - 1 do
    begin
      Line := ImportSkillEntries[I];
      Name := PopField(Line);
      State := PopField(Line);
      SourcePath := Line;

      DisplayCaption := Name;
      if IsSelectedPreinstalledSkill(Name) then
        DisplayCaption := Name + '（已预装）'
      else if State = 'auto' then
        DisplayCaption := Name + '（自动加载）';

      Enabled := IsSelectionEnabledForSkill(Name, State);
      DefaultChecked := SavedSelectionOrDefault(ImportSkillSelections, Name, Enabled);

      ItemIndex := ImportSkillList.AddCheckBox(
        DisplayCaption,
        '',
        0,
        DefaultChecked,
        Enabled,
        False,
        False,
        nil
      );
      ImportSkillList.ItemEnabled[ItemIndex] := Enabled;
    end;

    for I := 0 to ImportManagedSkillEntries.Count - 1 do
    begin
      Line := ImportManagedSkillEntries[I];
      Name := PopField(Line);
      PopField(Line); // state
      SourcePath := Line;

      DefaultChecked := SavedSelectionOrDefault(ImportManagedSkillSelections, Name, True);
      ImportManagedSkillList.AddCheckBox(Name, '', 0, DefaultChecked, True, False, False, nil);
    end;

    for I := 0 to ImportAgentEntries.Count - 1 do
    begin
      Line := ImportAgentEntries[I];
      Name := PopField(Line);
      Kind := PopField(Line);
      SourcePath := Line;

      if Kind = 'JSON_AGENT' then
        DisplayCaption := Name + '（bluecode.json）'
      else
        DisplayCaption := Name;

      DefaultChecked := SavedSelectionOrDefault(ImportAgentSelections, Name, True);
      ImportAgentList.AddCheckBox(DisplayCaption, '', 0, DefaultChecked, True, False, False, nil);
    end;

    for I := 0 to ImportMcpEntries.Count - 1 do
    begin
      Line := ImportMcpEntries[I];
      Name := PopField(Line);
      SourcePath := PopField(Line);
      OriginalKey := Line;

      DisplayCaption := Name + '（' + OriginalKey + '）';
      DefaultChecked := SavedSelectionOrDefault(ImportMcpSelections, Name, True);
      ItemIndex := ImportMcpList.AddCheckBox(DisplayCaption, '', 0, DefaultChecked, True, False, False, nil);
      ImportMcpList.ItemEnabled[ItemIndex] := True;
    end;

    // 历史 plugin 仅展示：每行一个 DisplayName。安装阶段以本次预装清单为准，
    // 不在预装清单里的旧条目会由后端 mergeBluecodeConfig 自动清理。
    if Assigned(ImportPluginMemo) then
    begin
      for I := 0 to ImportPluginEntries.Count - 1 do
      begin
        Line := ImportPluginEntries[I];
        DisplayName := PopField(Line);
        ImportPluginMemo.Lines.Add('  · ' + DisplayName);
      end;
      if ImportPluginEntries.Count = 0 then
        ImportPluginMemo.Lines.Add('  （未在 bluecode.json 中检测到额外的历史 plugin）');
    end;
  finally
    SeenPlugins.Free;
    SeenMcps.Free;
    SeenAgents.Free;
  end;
end;

procedure SaveImportManifest();
var
  Lines: TStringList;
  I: Integer;
  Line, Name, Kind, SourcePath, OriginalKey: String;
  ManifestArr: TArrayOfString;
begin
  CaptureImportSelections();
  Lines := TStringList.Create;
  try
    if Assigned(ImportExistingCheckBox) and ImportExistingCheckBox.Checked then
      Lines.Add('ENABLED' + #9 + '1')
    else
      Lines.Add('ENABLED' + #9 + '0');

    // 左侧原生/自动加载 Skills：勾选=迁移；不勾选=不迁移，不删除源目录。
    // 右侧隔离/已接管 Skills：勾选=保留；不勾选=删除隔离路径下对应目录。
    // Agents 仍沿用勾选=迁移、不勾选=不迁移。
    if Assigned(ImportExistingCheckBox) and ImportExistingCheckBox.Checked then
    begin
      for I := 0 to ImportSkillEntries.Count - 1 do
        if ImportSkillList.Checked[I] and ImportSkillList.ItemEnabled[I] then
        begin
          Line := ImportSkillEntries[I];
          Name := PopField(Line);
          PopField(Line); // state
          Lines.Add('SKILL' + #9 + Name + #9 + Line);
        end;

      for I := 0 to ImportManagedSkillEntries.Count - 1 do
        if not ImportManagedSkillList.Checked[I] then
        begin
          Line := ImportManagedSkillEntries[I];
          Name := PopField(Line);
          PopField(Line); // state
          Lines.Add('REMOVE_SKILL' + #9 + Name + #9 + Line);
        end;

      for I := 0 to ImportAgentEntries.Count - 1 do
        if ImportAgentList.Checked[I] then
        begin
          Line := ImportAgentEntries[I];
          Name := PopField(Line);
          Kind := PopField(Line);
          Lines.Add(Kind + #9 + Name + #9 + Line);
        end;
    end;

    // MCP 始终独立写入，不受 Skills/Agents 总开关影响。
    // SKIP_MCP 记录用户主动取消勾选的 MCP 名称，供 CLI 端从目标 bluecode.json 中移除；
    // 仅在勾选=迁移语义下有效——如果 ImportMcpPage 被跳过（default profile），不会产生
    // 任何 SKIP_MCP 行，CLI 侧不做移除，避免误删非迁移源的 MCP。
    if Assigned(ImportMcpEntries) and Assigned(ImportMcpList) then
      for I := 0 to ImportMcpEntries.Count - 1 do
      begin
        Line := ImportMcpEntries[I];
        Name := PopField(Line);
        SourcePath := PopField(Line);
        OriginalKey := Line;
        if ImportMcpList.Checked[I] then
          Lines.Add('JSON_MCP' + #9 + Name + #9 + SourcePath + #9 + OriginalKey)
        else
          Lines.Add('SKIP_MCP' + #9 + Name);
      end;

    // Plugin 不写入 manifest：GUI 只展示历史 plugin 提醒，不参与去留决策；
    // 最终 bluecode.json 由后端按"本次预装清单"自动重建。

    ImportManifestPath := ExpandConstant('{tmp}\mitc-bluecode-import-manifest.tsv');
    // 必须按 UTF-8 无 BOM 写出：消费端 src/import-existing.mjs 用
    // fs.readFile(..., "utf8") 读取，TStringList.SaveToFile 默认走系统 ANSI
    // 代码页（中文 Windows 上是 CP_936），会把中文 MCP/Agent/Skill 名打成
    // U+FFFD 替换符，导致 collectConfigMcp/Agent 在源 JSON 里 lookup miss
    // 后被静默丢弃。WithoutBOM 是必须的：含 BOM 时第一行会带 U+FEFF 前缀，
    // String#trim 不会剥掉它，"ENABLED" 检测会失败。
    SetArrayLength(ManifestArr, Lines.Count);
    for I := 0 to Lines.Count - 1 do
      ManifestArr[I] := Lines[I];
    SaveStringsToUTF8FileWithoutBOM(ImportManifestPath, ManifestArr, False);
  finally
    Lines.Free;
  end;
end;

procedure ImportPageActivate(Sender: TWizardPage);
var
  Lines: TStringList;
begin
  CaptureImportSelections();
  Lines := TStringList.Create;
  try
    ScanImportCandidates(Lines);
    PopulateImportControls(Lines);
  finally
    Lines.Free;
  end;
  RefreshImportEnable();
  SaveImportManifest();
end;

procedure AddGeneratedPreinstallPlugin(const ComponentName, DisplayName, Description, RiskText, SourceUrl: String; DefaultChecked: Integer);
var
  SafeDisplayName, SafeDescription, SafeRisk, SafeSourceUrl, CheckedText: String;
begin
  if not Assigned(PreinstallPluginComponents) then Exit;
  SafeDisplayName := Trim(DisplayName);
  if SafeDisplayName = '' then SafeDisplayName := Trim(ComponentName);
  SafeDescription := Trim(Description);
  if SafeDescription = '' then SafeDescription := '无描述';
  SafeRisk := Trim(RiskText);
  SafeSourceUrl := Trim(SourceUrl);
  if DefaultChecked = 1 then CheckedText := '1' else CheckedText := '0';

  PreinstallPluginComponents.Add(Trim(ComponentName));
  PreinstallPluginDisplayNames.Add(SafeDisplayName);
  PreinstallPluginDescriptions.Add(SafeDescription);
  PreinstallPluginRisks.Add(SafeRisk);
  PreinstallPluginSourceUrls.Add(SafeSourceUrl);
  PreinstallPluginChecks.Add(CheckedText);
end;

procedure StableSwapStringLists(const Lists: array of TStringList; I, J: Integer);
var
  K: Integer;
  Tmp: String;
begin
  for K := 0 to GetArrayLength(Lists) - 1 do
  begin
    Tmp := Lists[K][I];
    Lists[K][I] := Lists[K][J];
    Lists[K][J] := Tmp;
  end;
end;

procedure SortPreinstallPluginsByRisk();
var
  I, J: Integer;
  Lists: array of TStringList;
begin
  if (not Assigned(PreinstallPluginComponents)) or (PreinstallPluginComponents.Count <= 1) then Exit;
  SetArrayLength(Lists, 6);
  Lists[0] := PreinstallPluginComponents;
  Lists[1] := PreinstallPluginDisplayNames;
  Lists[2] := PreinstallPluginDescriptions;
  Lists[3] := PreinstallPluginRisks;
  Lists[4] := PreinstallPluginSourceUrls;
  Lists[5] := PreinstallPluginChecks;
  // Insertion sort (stable): empty risk -> front, non-empty risk -> back
  for I := 1 to PreinstallPluginComponents.Count - 1 do
  begin
    J := I;
    while (J > 0) do
    begin
      if (Trim(PreinstallPluginRisks[J]) <> '') and (Trim(PreinstallPluginRisks[J - 1]) = '') then
      begin
        StableSwapStringLists(Lists, J, J - 1);
        J := J - 1;
      end
      else
        Break;
    end;
  end;
end;

procedure LoadGeneratedPreinstallPlugins();
begin
  if not Assigned(PreinstallPluginComponents) then Exit;
#include "..\build\preinstall-plugin-entries.iss"
end;

procedure AddGeneratedPreinstallSkill(
  const ComponentName, DisplayName, Description, RiskText, SourceUrl: String;
  DefaultChecked: Integer;
  const Version, Size, Category: String;
  Recommended: Integer;
  const TagsJoined: String);
var
  SafeDisplayName, SafeDescription, SafeRisk, SafeSourceUrl, CheckedText: String;
  SafeVersion, SafeSize, SafeCategory, SafeTags, RecommendedText: String;
begin
  if not Assigned(PreinstallSkillComponents) then Exit;
  SafeDisplayName := Trim(DisplayName);
  if SafeDisplayName = '' then SafeDisplayName := Trim(ComponentName);
  SafeDescription := Trim(Description);
  if SafeDescription = '' then SafeDescription := '无描述';
  SafeRisk := Trim(RiskText);
  SafeSourceUrl := Trim(SourceUrl);
  if DefaultChecked = 1 then CheckedText := '1' else CheckedText := '0';

  SafeVersion := Trim(Version);
  SafeSize := Trim(Size);
  SafeCategory := Trim(Category);
  SafeTags := Trim(TagsJoined);
  if Recommended = 1 then RecommendedText := '1' else RecommendedText := '0';

  PreinstallSkillComponents.Add(Trim(ComponentName));
  PreinstallSkillDisplayNames.Add(SafeDisplayName);
  PreinstallSkillDescriptions.Add(SafeDescription);
  PreinstallSkillRisks.Add(SafeRisk);
  PreinstallSkillSourceUrls.Add(SafeSourceUrl);
  PreinstallSkillChecks.Add(CheckedText);
  PreinstallSkillVersions.Add(SafeVersion);
  PreinstallSkillSizes.Add(SafeSize);
  PreinstallSkillCategories.Add(SafeCategory);
  PreinstallSkillRecommended.Add(RecommendedText);
  PreinstallSkillTags.Add(SafeTags);
end;

procedure LoadGeneratedPreinstallSkills();
begin
  if not Assigned(PreinstallSkillComponents) then Exit;
#include "..\build\preinstall-skill-entries.iss"
end;

// 单行截断（按字符数粗略截断；CJK 字符在 PascalScript 里也算 1 个长度）。
// 用于左列 Caption 拼接，防止 description 拖出列表宽度。
function TruncateForCaption(Text: String; MaxChars: Integer): String;
var
  T: String;
begin
  T := Trim(Text);
  if (MaxChars > 0) and (Length(T) > MaxChars) then
    Result := Copy(T, 1, MaxChars) + '…'
  else
    Result := T;
end;

// 把 PowerShell 端 join('|') 序列化的 tags 还原成 "tag1 · tag2 · tag3"。
// 空 tags 直接返回 ''，让上层隐藏整行。
function FormatSkillTagsDisplay(Raw: String): String;
var
  Trimmed, Token: String;
  P: Integer;
begin
  Result := '';
  Trimmed := Trim(Raw);
  if Trimmed = '' then Exit;
  repeat
    // wide-char 安全：skill tag 可能含中文，Pos 会按 CP_936 字节位置返回，必须用 FindWideChar
    P := FindWideChar('|', Trimmed, 1);
    if P = 0 then
    begin
      Token := Trim(Trimmed);
      Trimmed := '';
    end
    else
    begin
      Token := Trim(Copy(Trimmed, 1, P - 1));
      Delete(Trimmed, 1, P);
    end;
    if Token <> '' then
    begin
      if Result = '' then
        Result := Token
      else
        Result := Result + ' · ' + Token;
    end;
  until Trimmed = '';
end;

// 单行列表 Caption：name [推荐]?[<category>]?
// 列表仅保留名称和前缀标记，不展示概览段（描述/版本/大小）。
function BuildPreinstallSkillCaption(Index: Integer): String;
var
  Name, Category, Recommended: String;
  Caption, TagSeg: String;
begin
  Result := '';
  if (Index < 0) or (Index >= PreinstallSkillDisplayNames.Count) then Exit;

  Name := Trim(PreinstallSkillDisplayNames[Index]);
  Recommended := '0';
  if Index < PreinstallSkillRecommended.Count then
    Recommended := PreinstallSkillRecommended[Index];
  Category := '';
  if Index < PreinstallSkillCategories.Count then
    Category := Trim(PreinstallSkillCategories[Index]);
  Caption := Name;
  TagSeg := '';
  if Recommended = '1' then TagSeg := TagSeg + ' [推荐]';
  if Category <> '' then TagSeg := TagSeg + '[' + Category + ']';
  Caption := Caption + TagSeg;

  Result := Caption;
end;

procedure RefreshPreinstallSkillStats();
var
  I, Selected, Total: Integer;
begin
  if not Assigned(PreinstallSkillStatsLabel) then Exit;
  if not Assigned(PreinstallSkillList) then Exit;
  Total := PreinstallSkillList.Items.Count;
  Selected := 0;
  for I := 0 to Total - 1 do
    if PreinstallSkillList.Checked[I] then
      Selected := Selected + 1;
  PreinstallSkillStatsLabel.Caption := '已选 ' + IntToStr(Selected) + ' 个 / 共 ' + IntToStr(Total) + ' 项';
end;

procedure PreinstallSkillSelectAllClick(Sender: TObject);
var
  I: Integer;
begin
  if not Assigned(PreinstallSkillList) then Exit;
  for I := 0 to PreinstallSkillList.Items.Count - 1 do
    PreinstallSkillList.Checked[I] := True;
  RefreshPreinstallSkillStats();
end;

procedure PreinstallSkillSelectNoneClick(Sender: TObject);
var
  I: Integer;
begin
  if not Assigned(PreinstallSkillList) then Exit;
  for I := 0 to PreinstallSkillList.Items.Count - 1 do
    PreinstallSkillList.Checked[I] := False;
  RefreshPreinstallSkillStats();
end;

procedure UpdatePreinstallPluginSelectionStyles();
var
  I: Integer;
begin
  if not Assigned(PreinstallPluginList) then Exit;
  if not Assigned(PreinstallPluginRisks) then Exit;
  for I := 0 to PreinstallPluginList.Items.Count - 1 do
  begin
    if (I < PreinstallPluginRisks.Count) and (Trim(PreinstallPluginRisks[I]) <> '') then
      PreinstallPluginList.ItemFontStyle[I] := [fsBold]
    else
      PreinstallPluginList.ItemFontStyle[I] := [];
  end;
end;

procedure UpdatePreinstallSkillSelectionStyles();
var
  I: Integer;
begin
  if not Assigned(PreinstallSkillList) then Exit;
  for I := 0 to PreinstallSkillList.Items.Count - 1 do
    PreinstallSkillList.ItemFontStyle[I] := [];
end;

procedure ForceVerticalScrollbar(Handle: Longint);
var
  Style: Longint;
begin
  Style := GetWindowLong(Handle, GWL_STYLE);
  SetWindowLong(Handle, GWL_STYLE, Style or WS_VSCROLL);
end;

procedure SetPreinstallRiskState(HasRisk: Boolean);
begin
  if not Assigned(PreinstallPluginRiskFrame) then Exit;
  if HasRisk then
  begin
    PreinstallPluginRiskFrame.Color := PreinstallColorRiskFrame;
    PreinstallPluginRiskPanel.Color := PreinstallColorRiskBg;
    PreinstallPluginDetailRisk.Color := PreinstallColorRiskBg;
    PreinstallPluginDetailRisk.Font.Color := PreinstallColorRiskText;
    PreinstallPluginDetailRisk.Font.Style := [fsBold];
  end
  else
  begin
    PreinstallPluginRiskFrame.Color := PreinstallColorMutedFrame;
    PreinstallPluginRiskPanel.Color := PreinstallColorMutedBg;
    PreinstallPluginDetailRisk.Color := PreinstallColorMutedBg;
    PreinstallPluginDetailRisk.Font.Color := clGrayText;
    PreinstallPluginDetailRisk.Font.Style := [];
  end;
end;

procedure SetPreinstallSkillRiskState(HasRisk: Boolean);
begin
  if not Assigned(PreinstallSkillRiskFrame) then Exit;
  if HasRisk then
  begin
    PreinstallSkillRiskFrame.Color := PreinstallColorRiskFrame;
    PreinstallSkillRiskPanel.Color := PreinstallColorRiskBg;
    PreinstallSkillDetailRisk.Color := PreinstallColorRiskBg;
    PreinstallSkillDetailRisk.Font.Color := PreinstallColorRiskText;
  end
  else
  begin
    PreinstallSkillRiskFrame.Color := PreinstallColorMutedFrame;
    PreinstallSkillRiskPanel.Color := PreinstallColorMutedBg;
    PreinstallSkillDetailRisk.Color := PreinstallColorMutedBg;
    PreinstallSkillDetailRisk.Font.Color := clGrayText;
  end;
end;

procedure UpdatePreinstallPluginDetail(Index: Integer);
var
  RiskText, SourceUrl: String;
begin
  if not Assigned(PreinstallPluginDetailName) then Exit;
  if (Index < 0) or (not Assigned(PreinstallPluginComponents)) or (Index >= PreinstallPluginComponents.Count) then
  begin
    PreinstallPluginDetailName.Caption := '选择上方插件查看详情';
    if Assigned(PreinstallPluginDetailSourceLabel) then
      PreinstallPluginDetailSourceLabel.Visible := False;
    if Assigned(PreinstallPluginDetailSource) then
    begin
      PreinstallPluginDetailSource.Caption := '';
      PreinstallPluginDetailSource.Hint := '';
    end;
    if Assigned(PreinstallPluginDetailDescLabel) then
      PreinstallPluginDetailDescLabel.Visible := False;
    if Assigned(PreinstallPluginDetailDesc) then
      PreinstallPluginDetailDesc.Caption := '';
    if Assigned(PreinstallPluginRiskFrame) then
      PreinstallPluginRiskFrame.Visible := False;
    if Assigned(PreinstallPluginDetailRisk) then
      PreinstallPluginDetailRisk.Text := '';
    Exit;
  end;

  RiskText := Trim(PreinstallPluginRisks[Index]);
  SourceUrl := Trim(PreinstallPluginSourceUrls[Index]);
  PreinstallPluginDetailName.Caption := PreinstallPluginDisplayNames[Index];

  if SourceUrl = '' then
  begin
    PreinstallPluginDetailSourceLabel.Visible := False;
    PreinstallPluginDetailSource.Caption := '';
    PreinstallPluginDetailSource.Hint := '';
    PreinstallPluginDetailSource.Cursor := crDefault;
  end
  else
  begin
    PreinstallPluginDetailSourceLabel.Visible := True;
    PreinstallPluginDetailSource.Caption := SourceUrl;
    PreinstallPluginDetailSource.Hint := SourceUrl;
    PreinstallPluginDetailSource.Cursor := crHand;
  end;

  PreinstallPluginDetailDescLabel.Visible := True;
  PreinstallPluginDetailDesc.Caption := PreinstallPluginDescriptions[Index];
  PreinstallPluginDetailDesc.Hint := PreinstallPluginDescriptions[Index];

  PreinstallPluginRiskFrame.Visible := True;
  if RiskText = '' then
  begin
    SetPreinstallRiskState(False);
    PreinstallPluginDetailRisk.Text := '风险: 无';
    PreinstallPluginDetailRisk.Hint := '';
  end
  else
  begin
    SetPreinstallRiskState(True);
    PreinstallPluginDetailRisk.Text := '风险: ' + RiskText;
    PreinstallPluginDetailRisk.Hint := RiskText;
  end;
end;

procedure PreinstallPluginListClick(Sender: TObject);
begin
  if Assigned(PreinstallPluginList) then
  begin
    UpdatePreinstallPluginSelectionStyles();
    UpdatePreinstallPluginDetail(PreinstallPluginList.ItemIndex);
  end;
end;

procedure PreinstallPluginSourceClick(Sender: TObject);
var
  SourceUrl: String;
  ResultCode: Integer;
begin
  if (not Assigned(PreinstallPluginList)) or (not Assigned(PreinstallPluginSourceUrls)) then Exit;
  if (PreinstallPluginList.ItemIndex < 0) or (PreinstallPluginList.ItemIndex >= PreinstallPluginSourceUrls.Count) then Exit;
  SourceUrl := Trim(PreinstallPluginSourceUrls[PreinstallPluginList.ItemIndex]);
  if SourceUrl = '' then Exit;
  ShellExec('', SourceUrl, '', '', SW_SHOWNORMAL, ewNoWait, ResultCode);
end;

// 渲染顺序与图二保持一致：名称（粗体）+ [推荐]，再依次是版本/大小/分类/来源/描述/标签。
// 任何缺省字段对应字段值显示 '--'；标签为空则整行隐藏。
procedure UpdatePreinstallSkillDetail(Index: Integer);
var
  SourceUrl, Version, Size, Category, Description, TagsRaw, TagsDisplay, Recommended: String;
  ShowRecommended: Boolean;
begin
  if not Assigned(PreinstallSkillDetailName) then Exit;
  if (Index < 0) or (not Assigned(PreinstallSkillComponents)) or (Index >= PreinstallSkillComponents.Count) then
  begin
    PreinstallSkillDetailName.Caption := '选择左侧 skill 查看详情';
    if Assigned(PreinstallSkillDetailRecommendedTag) then
      PreinstallSkillDetailRecommendedTag.Visible := False;
    if Assigned(PreinstallSkillDetailVersionLabel) then
      PreinstallSkillDetailVersionLabel.Visible := False;
    if Assigned(PreinstallSkillDetailVersion) then
      PreinstallSkillDetailVersion.Caption := '';
    if Assigned(PreinstallSkillDetailSizeLabel) then
      PreinstallSkillDetailSizeLabel.Visible := False;
    if Assigned(PreinstallSkillDetailSize) then
      PreinstallSkillDetailSize.Caption := '';
    if Assigned(PreinstallSkillDetailCategoryLabel) then
      PreinstallSkillDetailCategoryLabel.Visible := False;
    if Assigned(PreinstallSkillDetailCategory) then
      PreinstallSkillDetailCategory.Caption := '';
    if Assigned(PreinstallSkillDetailSourceLabel) then
      PreinstallSkillDetailSourceLabel.Visible := False;
    if Assigned(PreinstallSkillDetailSource) then
    begin
      PreinstallSkillDetailSource.Caption := '';
      PreinstallSkillDetailSource.Hint := '';
    end;
    if Assigned(PreinstallSkillDetailDescLabel) then
      PreinstallSkillDetailDescLabel.Visible := False;
    if Assigned(PreinstallSkillDetailDesc) then
      PreinstallSkillDetailDesc.Caption := '';
    if Assigned(PreinstallSkillDetailTagsLabel) then
      PreinstallSkillDetailTagsLabel.Visible := False;
    if Assigned(PreinstallSkillDetailTags) then
    begin
      PreinstallSkillDetailTags.Visible := False;
      PreinstallSkillDetailTags.Caption := '';
    end;
    Exit;
  end;

  SourceUrl := Trim(PreinstallSkillSourceUrls[Index]);
  Version := '';
  if Index < PreinstallSkillVersions.Count then Version := Trim(PreinstallSkillVersions[Index]);
  Size := '';
  if Index < PreinstallSkillSizes.Count then Size := Trim(PreinstallSkillSizes[Index]);
  Category := '';
  if Index < PreinstallSkillCategories.Count then Category := Trim(PreinstallSkillCategories[Index]);
  Description := '';
  if Index < PreinstallSkillDescriptions.Count then Description := Trim(PreinstallSkillDescriptions[Index]);
  TagsRaw := '';
  if Index < PreinstallSkillTags.Count then TagsRaw := Trim(PreinstallSkillTags[Index]);
  Recommended := '0';
  if Index < PreinstallSkillRecommended.Count then Recommended := PreinstallSkillRecommended[Index];
  ShowRecommended := Recommended = '1';
  TagsDisplay := FormatSkillTagsDisplay(TagsRaw);

  PreinstallSkillDetailName.Caption := PreinstallSkillDisplayNames[Index];

  if Assigned(PreinstallSkillDetailRecommendedTag) then
  begin
    if ShowRecommended then
    begin
      PreinstallSkillDetailRecommendedTag.Caption := '[推荐]';
      PreinstallSkillDetailRecommendedTag.Visible := True;
    end
    else
    begin
      PreinstallSkillDetailRecommendedTag.Caption := '';
      PreinstallSkillDetailRecommendedTag.Visible := False;
    end;
  end;

  if Assigned(PreinstallSkillDetailVersionLabel) and Assigned(PreinstallSkillDetailVersion) then
  begin
    PreinstallSkillDetailVersionLabel.Visible := True;
    if Version = '' then
      PreinstallSkillDetailVersion.Caption := '--'
    else
      PreinstallSkillDetailVersion.Caption := 'v' + Version;
  end;

  if Assigned(PreinstallSkillDetailSizeLabel) and Assigned(PreinstallSkillDetailSize) then
  begin
    PreinstallSkillDetailSizeLabel.Visible := True;
    if Size = '' then
      PreinstallSkillDetailSize.Caption := '--'
    else
      PreinstallSkillDetailSize.Caption := Size;
  end;

  if Assigned(PreinstallSkillDetailCategoryLabel) and Assigned(PreinstallSkillDetailCategory) then
  begin
    PreinstallSkillDetailCategoryLabel.Visible := True;
    if Category = '' then
      PreinstallSkillDetailCategory.Caption := '--'
    else
      PreinstallSkillDetailCategory.Caption := Category;
  end;

  if SourceUrl = '' then
  begin
    PreinstallSkillDetailSourceLabel.Visible := True;
    PreinstallSkillDetailSource.Caption := '--';
    PreinstallSkillDetailSource.Hint := '';
    PreinstallSkillDetailSource.Cursor := crDefault;
    PreinstallSkillDetailSource.Font.Style := [];
    PreinstallSkillDetailSource.Font.Color := PreinstallColorBody;
  end
  else
  begin
    PreinstallSkillDetailSourceLabel.Visible := True;
    PreinstallSkillDetailSource.Caption := SourceUrl;
    PreinstallSkillDetailSource.Hint := SourceUrl;
    PreinstallSkillDetailSource.Cursor := crHand;
    PreinstallSkillDetailSource.Font.Style := [fsUnderline];
    PreinstallSkillDetailSource.Font.Color := PreinstallColorLink;
  end;

  PreinstallSkillDetailDescLabel.Visible := True;
  PreinstallSkillDetailDesc.Caption := Description;
  PreinstallSkillDetailDesc.Hint := Description;

  if Assigned(PreinstallSkillDetailTagsLabel) and Assigned(PreinstallSkillDetailTags) then
  begin
    if TagsDisplay = '' then
    begin
      PreinstallSkillDetailTagsLabel.Visible := False;
      PreinstallSkillDetailTags.Visible := False;
      PreinstallSkillDetailTags.Caption := '';
    end
    else
    begin
      PreinstallSkillDetailTagsLabel.Visible := True;
      PreinstallSkillDetailTags.Visible := True;
      PreinstallSkillDetailTags.Caption := TagsDisplay;
      PreinstallSkillDetailTags.Hint := TagsDisplay;
    end;
  end;
end;

procedure PreinstallSkillListClick(Sender: TObject);
begin
  if Assigned(PreinstallSkillList) then
  begin
    UpdatePreinstallSkillSelectionStyles();
    UpdatePreinstallSkillDetail(PreinstallSkillList.ItemIndex);
    RefreshPreinstallSkillStats();
  end;
end;

procedure PreinstallSkillSourceClick(Sender: TObject);
var
  SourceUrl: String;
  ResultCode: Integer;
begin
  if (not Assigned(PreinstallSkillList)) or (not Assigned(PreinstallSkillSourceUrls)) then Exit;
  if (PreinstallSkillList.ItemIndex < 0) or (PreinstallSkillList.ItemIndex >= PreinstallSkillSourceUrls.Count) then Exit;
  SourceUrl := Trim(PreinstallSkillSourceUrls[PreinstallSkillList.ItemIndex]);
  if SourceUrl = '' then Exit;
  ShellExec('', SourceUrl, '', '', SW_SHOWNORMAL, ewNoWait, ResultCode);
end;

procedure CreatePreinstallPluginPage();
var
  I, ItemIndex: Integer;
  ListWidth, ListHeight: Integer;
  IntroHeight, GapAfterIntro, GapBeforeDetail: Integer;
  DetailTop, DetailHeight, DetailInnerPadX, DetailInnerPadY: Integer;
  LabelWidth, ContentLeft, ContentWidth: Integer;
  NameHeight, RowHeight, RowGap, DescHeight: Integer;
  RiskFrameHeight, RiskFrameTop: Integer;
  CaptionText: String;
begin
  PreinstallPluginComponents := TStringList.Create;
  PreinstallPluginDisplayNames := TStringList.Create;
  PreinstallPluginDescriptions := TStringList.Create;
  PreinstallPluginRisks := TStringList.Create;
  PreinstallPluginSourceUrls := TStringList.Create;
  PreinstallPluginChecks := TStringList.Create;
  LoadGeneratedPreinstallPlugins();
  if PreinstallPluginComponents.Count = 0 then Exit;

  // 按风险排序：无风险在前，有风险在后（稳定排序，保持原始相对顺序）
  SortPreinstallPluginsByRisk();

  PreinstallPluginPage := CreateCustomPage(
    wpSelectDir,
    '选择预装 Plugins（可选）',
    '勾选要安装/保留的插件；未勾选项会从 bluecode.json 移除登记，不卸载全局 npm 包');

  // === 度量参数：集中调整以便后续微调 ===
  IntroHeight     := ScaleY(20);
  GapAfterIntro   := ScaleY(4);
  GapBeforeDetail := ScaleY(12);

  DetailInnerPadX := ScaleX(12);
  DetailInnerPadY := ScaleY(10);
  NameHeight      := ScaleY(18);
  RowHeight       := ScaleY(15);
  RowGap          := ScaleY(8);
  DescHeight      := ScaleY(30);
  RiskFrameHeight := ScaleY(72);
  LabelWidth      := ScaleX(40);

  // 详情区总高 = 上下内边距 + 名称行 + 行间距 + 来源行 + 行间距 + 描述行 + 行间距 + 风险卡
  DetailHeight :=
    DetailInnerPadY + NameHeight + RowGap + RowHeight + RowGap + DescHeight
    + RowGap + RiskFrameHeight + DetailInnerPadY;

  // ============================================================
  // 顶部说明：黑色粗体一行，引导用户阅读插件信息再勾选
  // ============================================================
  PreinstallPluginIntroFrame := TPanel.Create(PreinstallPluginPage);
  PreinstallPluginIntroFrame.Parent := PreinstallPluginPage.Surface;
  PreinstallPluginIntroFrame.Left := 0;
  PreinstallPluginIntroFrame.Top := 0;
  PreinstallPluginIntroFrame.Width := PreinstallPluginPage.SurfaceWidth;
  PreinstallPluginIntroFrame.Height := IntroHeight;
  PreinstallPluginIntroFrame.BevelOuter := bvNone;
  PreinstallPluginIntroFrame.BevelInner := bvNone;
  PreinstallPluginIntroFrame.BorderStyle := bsNone;
  PreinstallPluginIntroFrame.ParentBackground := True;

  PreinstallPluginIntroPanel := TPanel.Create(PreinstallPluginIntroFrame);
  PreinstallPluginIntroPanel.Parent := PreinstallPluginIntroFrame;
  PreinstallPluginIntroPanel.Left := 0;
  PreinstallPluginIntroPanel.Top := 0;
  PreinstallPluginIntroPanel.Width := PreinstallPluginIntroFrame.Width;
  PreinstallPluginIntroPanel.Height := PreinstallPluginIntroFrame.Height;
  PreinstallPluginIntroPanel.BevelOuter := bvNone;
  PreinstallPluginIntroPanel.BevelInner := bvNone;
  PreinstallPluginIntroPanel.BorderStyle := bsNone;
  PreinstallPluginIntroPanel.ParentBackground := True;

  PreinstallPluginIntroLabel := TNewStaticText.Create(PreinstallPluginIntroPanel);
  PreinstallPluginIntroLabel.Parent := PreinstallPluginIntroPanel;
  PreinstallPluginIntroLabel.Left := 0;
  PreinstallPluginIntroLabel.Width := PreinstallPluginIntroPanel.Width;
  PreinstallPluginIntroLabel.Height := ScaleY(16);
  PreinstallPluginIntroLabel.Top := (PreinstallPluginIntroPanel.Height - PreinstallPluginIntroLabel.Height) div 2;
  PreinstallPluginIntroLabel.AutoSize := False;
  PreinstallPluginIntroLabel.WordWrap := False;
  PreinstallPluginIntroLabel.ShowAccelChar := False;
  PreinstallPluginIntroLabel.Font.Style := [fsBold];
  PreinstallPluginIntroLabel.Font.Color := PreinstallColorTitle;
  PreinstallPluginIntroLabel.Caption := '请仔细阅读插件信息，尤其是风险描述，选择适合自己的插件';

  // ============================================================
  // 插件列表：白底 + bsSingle 灰边
  // ============================================================
  ListWidth := PreinstallPluginPage.SurfaceWidth;
  DetailTop := PreinstallPluginIntroFrame.Top + PreinstallPluginIntroFrame.Height + GapAfterIntro;
  ListHeight := PreinstallPluginPage.SurfaceHeight - DetailTop - GapBeforeDetail - DetailHeight;
  if ListHeight < ScaleY(100) then
    ListHeight := ScaleY(100);

  PreinstallPluginList := TNewCheckListBox.Create(PreinstallPluginPage);
  PreinstallPluginList.Parent := PreinstallPluginPage.Surface;
  PreinstallPluginList.Left := 0;
  PreinstallPluginList.Top := DetailTop;
  PreinstallPluginList.Width := ListWidth;
  PreinstallPluginList.Height := ListHeight;
  PreinstallPluginList.BorderStyle := bsSingle;
  PreinstallPluginList.ShowLines := False;
  PreinstallPluginList.MinItemHeight := ScaleY(24);
  PreinstallPluginList.OnClick := @PreinstallPluginListClick;
  PreinstallPluginList.OnClickCheck := @PreinstallPluginListClick;
  ForceVerticalScrollbar(PreinstallPluginList.Handle);

  for I := 0 to PreinstallPluginComponents.Count - 1 do
  begin
    CaptionText := PreinstallPluginDisplayNames[I];
    if (I < PreinstallPluginRisks.Count) and (Trim(PreinstallPluginRisks[I]) <> '') then
      CaptionText := '[!有风险] ' + CaptionText;
    ItemIndex := PreinstallPluginList.AddCheckBox(
      CaptionText,
      '',
      0,
      PreinstallPluginChecks[I] = '1',
      True,
      False,
      False,
      nil
    );
  end;

  // ============================================================
  // 详情卡：白底 + bsSingle 灰边
  // ============================================================
  PreinstallPluginDetailPanel := TPanel.Create(PreinstallPluginPage);
  PreinstallPluginDetailPanel.Parent := PreinstallPluginPage.Surface;
  PreinstallPluginDetailPanel.Left := 0;
  PreinstallPluginDetailPanel.Top := PreinstallPluginList.Top + PreinstallPluginList.Height + GapBeforeDetail;
  PreinstallPluginDetailPanel.Width := PreinstallPluginPage.SurfaceWidth;
  PreinstallPluginDetailPanel.Height := DetailHeight;
  PreinstallPluginDetailPanel.BevelOuter := bvNone;
  PreinstallPluginDetailPanel.BevelInner := bvNone;
  PreinstallPluginDetailPanel.BorderStyle := bsNone;
  PreinstallPluginDetailPanel.Color := clBtnShadow;

  PreinstallPluginDetailContentPanel := TPanel.Create(PreinstallPluginDetailPanel);
  PreinstallPluginDetailContentPanel.Parent := PreinstallPluginDetailPanel;
  PreinstallPluginDetailContentPanel.Left := 1;
  PreinstallPluginDetailContentPanel.Top := 1;
  PreinstallPluginDetailContentPanel.Width := PreinstallPluginDetailPanel.Width - 2;
  PreinstallPluginDetailContentPanel.Height := PreinstallPluginDetailPanel.Height - 2;
  PreinstallPluginDetailContentPanel.BevelOuter := bvNone;
  PreinstallPluginDetailContentPanel.BevelInner := bvNone;
  PreinstallPluginDetailContentPanel.BorderStyle := bsNone;
  PreinstallPluginDetailContentPanel.Color := clWindow;

  ContentLeft  := DetailInnerPadX + LabelWidth;
  ContentWidth := PreinstallPluginDetailContentPanel.Width - DetailInnerPadX - ContentLeft;

  // 名称行
  PreinstallPluginDetailName := TNewStaticText.Create(PreinstallPluginDetailContentPanel);
  PreinstallPluginDetailName.Parent := PreinstallPluginDetailContentPanel;
  PreinstallPluginDetailName.Left := DetailInnerPadX;
  PreinstallPluginDetailName.Top := DetailInnerPadY;
  PreinstallPluginDetailName.Width := PreinstallPluginDetailContentPanel.Width - 2 * DetailInnerPadX;
  PreinstallPluginDetailName.Height := NameHeight;
  PreinstallPluginDetailName.AutoSize := False;
  PreinstallPluginDetailName.Font.Style := [fsBold];
  PreinstallPluginDetailName.Font.Color := PreinstallColorTitle;
  PreinstallPluginDetailName.ShowAccelChar := False;

  // 来源行：'来源：' + 蓝色下划线 URL
  PreinstallPluginDetailSourceLabel := TNewStaticText.Create(PreinstallPluginDetailContentPanel);
  PreinstallPluginDetailSourceLabel.Parent := PreinstallPluginDetailContentPanel;
  PreinstallPluginDetailSourceLabel.Left := DetailInnerPadX;
  PreinstallPluginDetailSourceLabel.Top := PreinstallPluginDetailName.Top + PreinstallPluginDetailName.Height + RowGap;
  PreinstallPluginDetailSourceLabel.Width := LabelWidth;
  PreinstallPluginDetailSourceLabel.Height := RowHeight;
  PreinstallPluginDetailSourceLabel.AutoSize := False;
  PreinstallPluginDetailSourceLabel.Font.Color := PreinstallColorBody;
  PreinstallPluginDetailSourceLabel.ShowAccelChar := False;
  PreinstallPluginDetailSourceLabel.Caption := '来源：';

  PreinstallPluginDetailSource := TNewStaticText.Create(PreinstallPluginDetailContentPanel);
  PreinstallPluginDetailSource.Parent := PreinstallPluginDetailContentPanel;
  PreinstallPluginDetailSource.Left := ContentLeft;
  PreinstallPluginDetailSource.Top := PreinstallPluginDetailSourceLabel.Top;
  PreinstallPluginDetailSource.Width := ContentWidth;
  PreinstallPluginDetailSource.Height := RowHeight;
  PreinstallPluginDetailSource.AutoSize := False;
  PreinstallPluginDetailSource.Font.Color := PreinstallColorLink;
  PreinstallPluginDetailSource.Font.Style := [fsUnderline];
  PreinstallPluginDetailSource.ShowAccelChar := False;
  PreinstallPluginDetailSource.ShowHint := True;
  PreinstallPluginDetailSource.OnClick := @PreinstallPluginSourceClick;

  // 描述行：'描述：' + 正文（可换行）
  PreinstallPluginDetailDescLabel := TNewStaticText.Create(PreinstallPluginDetailContentPanel);
  PreinstallPluginDetailDescLabel.Parent := PreinstallPluginDetailContentPanel;
  PreinstallPluginDetailDescLabel.Left := DetailInnerPadX;
  PreinstallPluginDetailDescLabel.Top := PreinstallPluginDetailSourceLabel.Top + PreinstallPluginDetailSourceLabel.Height + RowGap;
  PreinstallPluginDetailDescLabel.Width := LabelWidth;
  PreinstallPluginDetailDescLabel.Height := RowHeight;
  PreinstallPluginDetailDescLabel.AutoSize := False;
  PreinstallPluginDetailDescLabel.Font.Style := [];
  PreinstallPluginDetailDescLabel.Font.Color := PreinstallColorTitle;
  PreinstallPluginDetailDescLabel.ShowAccelChar := False;
  PreinstallPluginDetailDescLabel.Caption := '描述：';

  PreinstallPluginDetailDesc := TNewStaticText.Create(PreinstallPluginDetailContentPanel);
  PreinstallPluginDetailDesc.Parent := PreinstallPluginDetailContentPanel;
  PreinstallPluginDetailDesc.Left := ContentLeft;
  PreinstallPluginDetailDesc.Top := PreinstallPluginDetailDescLabel.Top;
  PreinstallPluginDetailDesc.Width := ContentWidth;
  PreinstallPluginDetailDesc.Height := DescHeight;
  PreinstallPluginDetailDesc.AutoSize := False;
  PreinstallPluginDetailDesc.WordWrap := True;
  PreinstallPluginDetailDesc.Font.Color := PreinstallColorBody;
  PreinstallPluginDetailDesc.ShowAccelChar := False;
  PreinstallPluginDetailDesc.ShowHint := True;

  // 风险卡片：黄色外框 + 浅黄填充 + 黑色文字，作为轻提示而非错误态
  RiskFrameTop := PreinstallPluginDetailContentPanel.Height - DetailInnerPadY - RiskFrameHeight;
  PreinstallPluginRiskFrame := TPanel.Create(PreinstallPluginDetailContentPanel);
  PreinstallPluginRiskFrame.Parent := PreinstallPluginDetailContentPanel;
  PreinstallPluginRiskFrame.Left := DetailInnerPadX;
  PreinstallPluginRiskFrame.Top := RiskFrameTop;
  PreinstallPluginRiskFrame.Width := PreinstallPluginDetailContentPanel.Width - 2 * DetailInnerPadX;
  PreinstallPluginRiskFrame.Height := RiskFrameHeight;
  PreinstallPluginRiskFrame.BevelOuter := bvNone;
  PreinstallPluginRiskFrame.BevelInner := bvNone;
  PreinstallPluginRiskFrame.BorderStyle := bsNone;
  PreinstallPluginRiskFrame.Color := PreinstallColorRiskFrame;

  PreinstallPluginRiskPanel := TPanel.Create(PreinstallPluginRiskFrame);
  PreinstallPluginRiskPanel.Parent := PreinstallPluginRiskFrame;
  PreinstallPluginRiskPanel.Left := 1;
  PreinstallPluginRiskPanel.Top := 1;
  PreinstallPluginRiskPanel.Width := PreinstallPluginRiskFrame.Width - 2;
  PreinstallPluginRiskPanel.Height := PreinstallPluginRiskFrame.Height - 2;
  PreinstallPluginRiskPanel.BevelOuter := bvNone;
  PreinstallPluginRiskPanel.BevelInner := bvNone;
  PreinstallPluginRiskPanel.BorderStyle := bsNone;
  PreinstallPluginRiskPanel.Color := PreinstallColorRiskBg;

  PreinstallPluginDetailRisk := TNewMemo.Create(PreinstallPluginRiskPanel);
  PreinstallPluginDetailRisk.Parent := PreinstallPluginRiskPanel;
  PreinstallPluginDetailRisk.Left := ScaleX(10);
  PreinstallPluginDetailRisk.Top := ScaleY(6);
  PreinstallPluginDetailRisk.Width := PreinstallPluginRiskPanel.Width - ScaleX(20);
  PreinstallPluginDetailRisk.Height := PreinstallPluginRiskPanel.Height - ScaleY(12);
  PreinstallPluginDetailRisk.BorderStyle := bsNone;
  PreinstallPluginDetailRisk.Color := PreinstallColorRiskBg;
  PreinstallPluginDetailRisk.ReadOnly := True;
  PreinstallPluginDetailRisk.ScrollBars := ssVertical;
  PreinstallPluginDetailRisk.WordWrap := True;
  PreinstallPluginDetailRisk.Font.Color := PreinstallColorRiskText;
  PreinstallPluginDetailRisk.Font.Style := [];
  PreinstallPluginDetailRisk.ShowHint := True;

  if PreinstallPluginComponents.Count > 0 then
  begin
    PreinstallPluginList.ItemIndex := 0;
    UpdatePreinstallPluginSelectionStyles();
    UpdatePreinstallPluginDetail(0);
  end;
end;

function NativeSkillRootsDisplayText(): String;
begin
  // 路径展示用 ~ 代替 %USERPROFILE%，避免每行重复一长串用户主目录前缀。
  Result := '~\.config\{opencode,bluecode}\skills，~\.claude\skills，~\.agents\skills';
end;

function ManagedSkillRootsDisplayText(): String;
var
  OpencodeConfigDir, BluecodeConfigDir, BluecodeSkillRoot, OpencodeSkillRoot: String;
begin
  Result := '';
  OpencodeConfigDir := ReadManagedEnvOrEmpty('OPENCODE_CONFIG_DIR');
  BluecodeConfigDir := ReadManagedEnvOrEmpty('BLUECODE_CONFIG_DIR');
  if BluecodeConfigDir <> '' then
  begin
    BluecodeSkillRoot := AddBackslash(BluecodeConfigDir) + 'skills';
    Result := BluecodeSkillRoot;
  end;
  if OpencodeConfigDir <> '' then
  begin
    OpencodeSkillRoot := AddBackslash(OpencodeConfigDir) + 'skills';
    if (Result = '') or (NormalizePathForCompare(OpencodeSkillRoot) <> NormalizePathForCompare(BluecodeSkillRoot)) then
    begin
      if Result <> '' then Result := Result + '; ';
      Result := Result + OpencodeSkillRoot;
    end;
  end;
  if Result = '' then
    Result := '未检测到 BLUECODE_CONFIG_DIR / OPENCODE_CONFIG_DIR 指向的隔离 skills 路径';
end;

// ============================================================
// 方案 B 中量级布局：
//   [工具条 24px]  [全选] [全不选]                       已选 N 个 / 共 M 项
//   [6px 间距]
//   [左列 58% 列表]   [10px 间距]   [右详情 42% 面板]
// 保留：IntroFrame 隐藏 (Height=0)、ForceVerticalScrollbar、RiskFrame 隐藏
// ============================================================
procedure CreatePreinstallSkillPage();
var
  I, ItemIndex: Integer;
  ListWidth, DetailWidth, ListLeft, DetailLeft, ContentTop, ContentHeight: Integer;
  ToolbarHeight, ToolbarGap, ColumnGap: Integer;
  BtnTop, BtnHeight, BtnGap, BtnAllW, BtnNoneW, StatsW: Integer;
  DetailInnerPadX, DetailInnerPadY: Integer;
  LabelWidth, ContentLeft, ContentWidth: Integer;
  NameHeight, RowHeight, RowGap, DescHeight, TagsHeight: Integer;
  RiskFrameHeight, RiskFrameTop: Integer;
  CurY: Integer;
  CaptionText: String;
begin
  PreinstallSkillComponents := TStringList.Create;
  PreinstallSkillDisplayNames := TStringList.Create;
  PreinstallSkillDescriptions := TStringList.Create;
  PreinstallSkillRisks := TStringList.Create;
  PreinstallSkillSourceUrls := TStringList.Create;
  PreinstallSkillChecks := TStringList.Create;
  PreinstallSkillVersions := TStringList.Create;
  PreinstallSkillSizes := TStringList.Create;
  PreinstallSkillCategories := TStringList.Create;
  PreinstallSkillRecommended := TStringList.Create;
  PreinstallSkillTags := TStringList.Create;
  LoadGeneratedPreinstallSkills();
  if PreinstallSkillComponents.Count = 0 then Exit;

  PreinstallSkillPage := CreateCustomPage(
    PreinstallPluginPage.ID,
    '选择预装 Skills（可选）',
    '勾选要安装/保留的推荐 skills；默认不勾选，请按需选择');

  // === 度量参数：集中调整以便后续微调 ===
  ToolbarHeight   := ScaleY(24);
  ToolbarGap      := ScaleY(6);
  ColumnGap       := ScaleX(10);

  BtnHeight       := ScaleY(22);
  BtnGap          := ScaleX(6);
  BtnAllW         := ScaleX(64);
  BtnNoneW        := ScaleX(72);
  StatsW          := ScaleX(180);
  BtnTop          := (ToolbarHeight - BtnHeight) div 2;
  if BtnTop < 0 then BtnTop := 0;

  DetailInnerPadX := ScaleX(12);
  DetailInnerPadY := ScaleY(10);
  NameHeight      := ScaleY(20);
  RowHeight       := ScaleY(16);
  RowGap          := ScaleY(6);
  DescHeight      := ScaleY(56);
  TagsHeight      := ScaleY(16);
  RiskFrameHeight := 0;
  LabelWidth      := ScaleX(48);

  // 隐藏的 IntroFrame：保留属性占位，避免删除后 IsAssigned 检查死代码爆炸
  PreinstallSkillIntroFrame := TPanel.Create(PreinstallSkillPage);
  PreinstallSkillIntroFrame.Parent := PreinstallSkillPage.Surface;
  PreinstallSkillIntroFrame.Left := 0;
  PreinstallSkillIntroFrame.Top := 0;
  PreinstallSkillIntroFrame.Width := PreinstallSkillPage.SurfaceWidth;
  PreinstallSkillIntroFrame.Height := 0;
  PreinstallSkillIntroFrame.Visible := False;
  PreinstallSkillIntroFrame.BevelOuter := bvNone;
  PreinstallSkillIntroFrame.BevelInner := bvNone;
  PreinstallSkillIntroFrame.BorderStyle := bsNone;
  PreinstallSkillIntroFrame.Color := PreinstallColorIntroFrame;

  PreinstallSkillIntroPanel := TPanel.Create(PreinstallSkillIntroFrame);
  PreinstallSkillIntroPanel.Parent := PreinstallSkillIntroFrame;
  PreinstallSkillIntroPanel.Visible := False;

  PreinstallSkillIntroLabel := TNewStaticText.Create(PreinstallSkillIntroFrame);
  PreinstallSkillIntroLabel.Parent := PreinstallSkillIntroFrame;
  PreinstallSkillIntroLabel.Visible := False;
  PreinstallSkillIntroLabel.Caption := '';

  // ============================================================
  // 顶部工具条：2 个按钮 + 右上角统计
  // ============================================================
  PreinstallSkillToolbar := TPanel.Create(PreinstallSkillPage);
  PreinstallSkillToolbar.Parent := PreinstallSkillPage.Surface;
  PreinstallSkillToolbar.Left := 0;
  PreinstallSkillToolbar.Top := 0;
  PreinstallSkillToolbar.Width := PreinstallSkillPage.SurfaceWidth;
  PreinstallSkillToolbar.Height := ToolbarHeight;
  PreinstallSkillToolbar.BevelOuter := bvNone;
  PreinstallSkillToolbar.BevelInner := bvNone;
  PreinstallSkillToolbar.BorderStyle := bsNone;
  PreinstallSkillToolbar.ParentBackground := True;

  PreinstallSkillBtnSelectAll := TNewButton.Create(PreinstallSkillToolbar);
  PreinstallSkillBtnSelectAll.Parent := PreinstallSkillToolbar;
  PreinstallSkillBtnSelectAll.Left := 0;
  PreinstallSkillBtnSelectAll.Top := BtnTop;
  PreinstallSkillBtnSelectAll.Width := BtnAllW;
  PreinstallSkillBtnSelectAll.Height := BtnHeight;
  PreinstallSkillBtnSelectAll.Caption := '全选';
  PreinstallSkillBtnSelectAll.OnClick := @PreinstallSkillSelectAllClick;

  PreinstallSkillBtnSelectNone := TNewButton.Create(PreinstallSkillToolbar);
  PreinstallSkillBtnSelectNone.Parent := PreinstallSkillToolbar;
  PreinstallSkillBtnSelectNone.Left := PreinstallSkillBtnSelectAll.Left + PreinstallSkillBtnSelectAll.Width + BtnGap;
  PreinstallSkillBtnSelectNone.Top := BtnTop;
  PreinstallSkillBtnSelectNone.Width := BtnNoneW;
  PreinstallSkillBtnSelectNone.Height := BtnHeight;
  PreinstallSkillBtnSelectNone.Caption := '全不选';
  PreinstallSkillBtnSelectNone.OnClick := @PreinstallSkillSelectNoneClick;

  PreinstallSkillStatsLabel := TNewStaticText.Create(PreinstallSkillToolbar);
  PreinstallSkillStatsLabel.Parent := PreinstallSkillToolbar;
  PreinstallSkillStatsLabel.AutoSize := False;
  PreinstallSkillStatsLabel.Width := StatsW;
  PreinstallSkillStatsLabel.Height := ScaleY(16);
  PreinstallSkillStatsLabel.Left := PreinstallSkillToolbar.Width - PreinstallSkillStatsLabel.Width;
  PreinstallSkillStatsLabel.Top := (ToolbarHeight - PreinstallSkillStatsLabel.Height) div 2;
  PreinstallSkillStatsLabel.Font.Color := PreinstallColorBody;
  PreinstallSkillStatsLabel.ShowAccelChar := False;
  // TNewStaticText 在 PascalScript 中不暴露 Alignment 属性；用 Left + 固定 Width
  // 把整个 label 钉在工具条右上角，文字在该宽度内左对齐即可达成视觉右对齐效果。
  PreinstallSkillStatsLabel.Caption := '已选 0 个 / 共 0 项';

  // ============================================================
  // 主体：左列表 + 右详情
  // ============================================================
  ContentTop := PreinstallSkillToolbar.Top + PreinstallSkillToolbar.Height + ToolbarGap;
  ContentHeight := PreinstallSkillPage.SurfaceHeight - ContentTop;
  if ContentHeight < ScaleY(160) then ContentHeight := ScaleY(160);

  ListWidth := (PreinstallSkillPage.SurfaceWidth * 58) div 100;
  DetailWidth := PreinstallSkillPage.SurfaceWidth - ListWidth - ColumnGap;
  ListLeft := 0;
  DetailLeft := ListWidth + ColumnGap;

  PreinstallSkillList := TNewCheckListBox.Create(PreinstallSkillPage);
  PreinstallSkillList.Parent := PreinstallSkillPage.Surface;
  PreinstallSkillList.Left := ListLeft;
  PreinstallSkillList.Top := ContentTop;
  PreinstallSkillList.Width := ListWidth;
  PreinstallSkillList.Height := ContentHeight;
  PreinstallSkillList.BorderStyle := bsSingle;
  PreinstallSkillList.ShowLines := False;
  PreinstallSkillList.MinItemHeight := ScaleY(22);
  PreinstallSkillList.OnClick := @PreinstallSkillListClick;
  PreinstallSkillList.OnClickCheck := @PreinstallSkillListClick;
  ForceVerticalScrollbar(PreinstallSkillList.Handle);

  for I := 0 to PreinstallSkillComponents.Count - 1 do
  begin
    CaptionText := BuildPreinstallSkillCaption(I);
    ItemIndex := PreinstallSkillList.AddCheckBox(
      CaptionText,
      '',
      0,
      PreinstallSkillChecks[I] = '1',
      True,
      False,
      False,
      nil
    );
  end;

  // 右侧详情：无外边框 + 内白底
  PreinstallSkillDetailPanel := TPanel.Create(PreinstallSkillPage);
  PreinstallSkillDetailPanel.Parent := PreinstallSkillPage.Surface;
  PreinstallSkillDetailPanel.Left := DetailLeft;
  PreinstallSkillDetailPanel.Top := ContentTop;
  PreinstallSkillDetailPanel.Width := DetailWidth;
  PreinstallSkillDetailPanel.Height := ContentHeight;
  PreinstallSkillDetailPanel.BevelOuter := bvNone;
  PreinstallSkillDetailPanel.BevelInner := bvNone;
  PreinstallSkillDetailPanel.BorderStyle := bsNone;
  PreinstallSkillDetailPanel.Color := clBtnShadow;

  PreinstallSkillDetailContentPanel := TPanel.Create(PreinstallSkillDetailPanel);
  PreinstallSkillDetailContentPanel.Parent := PreinstallSkillDetailPanel;
  PreinstallSkillDetailContentPanel.Left := 1;
  PreinstallSkillDetailContentPanel.Top := 1;
  PreinstallSkillDetailContentPanel.Width := PreinstallSkillDetailPanel.Width - 2;
  PreinstallSkillDetailContentPanel.Height := PreinstallSkillDetailPanel.Height - 2;
  PreinstallSkillDetailContentPanel.BevelOuter := bvNone;
  PreinstallSkillDetailContentPanel.BevelInner := bvNone;
  PreinstallSkillDetailContentPanel.BorderStyle := bsNone;
  PreinstallSkillDetailContentPanel.Color := clWindow;

  ContentLeft  := DetailInnerPadX + LabelWidth;
  ContentWidth := PreinstallSkillDetailContentPanel.Width - DetailInnerPadX - ContentLeft;
  CurY := DetailInnerPadY;

  // 名称（粗体）+ [推荐] 灰色小标识
  PreinstallSkillDetailName := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailName.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailName.Left := DetailInnerPadX;
  PreinstallSkillDetailName.Top := CurY;
  PreinstallSkillDetailName.Width := PreinstallSkillDetailContentPanel.Width - 2 * DetailInnerPadX - ScaleX(50);
  PreinstallSkillDetailName.Height := NameHeight;
  PreinstallSkillDetailName.AutoSize := False;
  PreinstallSkillDetailName.Font.Style := [fsBold];
  PreinstallSkillDetailName.Font.Color := PreinstallColorTitle;
  PreinstallSkillDetailName.ShowAccelChar := False;

  PreinstallSkillDetailRecommendedTag := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailRecommendedTag.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailRecommendedTag.Left := PreinstallSkillDetailName.Left + PreinstallSkillDetailName.Width + ScaleX(4);
  PreinstallSkillDetailRecommendedTag.Top := CurY + ScaleY(2);
  PreinstallSkillDetailRecommendedTag.Width := ScaleX(44);
  PreinstallSkillDetailRecommendedTag.Height := RowHeight;
  PreinstallSkillDetailRecommendedTag.AutoSize := False;
  PreinstallSkillDetailRecommendedTag.Font.Color := PreinstallColorBody;
  PreinstallSkillDetailRecommendedTag.Font.Style := [];
  PreinstallSkillDetailRecommendedTag.ShowAccelChar := False;
  PreinstallSkillDetailRecommendedTag.Caption := '';
  PreinstallSkillDetailRecommendedTag.Visible := False;

  CurY := CurY + NameHeight + RowGap;

  // 版本行
  PreinstallSkillDetailVersionLabel := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailVersionLabel.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailVersionLabel.Left := DetailInnerPadX;
  PreinstallSkillDetailVersionLabel.Top := CurY;
  PreinstallSkillDetailVersionLabel.Width := LabelWidth;
  PreinstallSkillDetailVersionLabel.Height := RowHeight;
  PreinstallSkillDetailVersionLabel.AutoSize := False;
  PreinstallSkillDetailVersionLabel.Font.Color := PreinstallColorBody;
  PreinstallSkillDetailVersionLabel.ShowAccelChar := False;
  PreinstallSkillDetailVersionLabel.Caption := '版本：';

  PreinstallSkillDetailVersion := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailVersion.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailVersion.Left := ContentLeft;
  PreinstallSkillDetailVersion.Top := CurY;
  PreinstallSkillDetailVersion.Width := ContentWidth;
  PreinstallSkillDetailVersion.Height := RowHeight;
  PreinstallSkillDetailVersion.AutoSize := False;
  PreinstallSkillDetailVersion.Font.Color := PreinstallColorTitle;
  PreinstallSkillDetailVersion.ShowAccelChar := False;
  CurY := CurY + RowHeight + RowGap;

  // 大小行
  PreinstallSkillDetailSizeLabel := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailSizeLabel.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailSizeLabel.Left := DetailInnerPadX;
  PreinstallSkillDetailSizeLabel.Top := CurY;
  PreinstallSkillDetailSizeLabel.Width := LabelWidth;
  PreinstallSkillDetailSizeLabel.Height := RowHeight;
  PreinstallSkillDetailSizeLabel.AutoSize := False;
  PreinstallSkillDetailSizeLabel.Font.Color := PreinstallColorBody;
  PreinstallSkillDetailSizeLabel.ShowAccelChar := False;
  PreinstallSkillDetailSizeLabel.Caption := '大小：';

  PreinstallSkillDetailSize := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailSize.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailSize.Left := ContentLeft;
  PreinstallSkillDetailSize.Top := CurY;
  PreinstallSkillDetailSize.Width := ContentWidth;
  PreinstallSkillDetailSize.Height := RowHeight;
  PreinstallSkillDetailSize.AutoSize := False;
  PreinstallSkillDetailSize.Font.Color := PreinstallColorTitle;
  PreinstallSkillDetailSize.ShowAccelChar := False;
  CurY := CurY + RowHeight + RowGap;

  // 分类行
  PreinstallSkillDetailCategoryLabel := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailCategoryLabel.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailCategoryLabel.Left := DetailInnerPadX;
  PreinstallSkillDetailCategoryLabel.Top := CurY;
  PreinstallSkillDetailCategoryLabel.Width := LabelWidth;
  PreinstallSkillDetailCategoryLabel.Height := RowHeight;
  PreinstallSkillDetailCategoryLabel.AutoSize := False;
  PreinstallSkillDetailCategoryLabel.Font.Color := PreinstallColorBody;
  PreinstallSkillDetailCategoryLabel.ShowAccelChar := False;
  PreinstallSkillDetailCategoryLabel.Caption := '分类：';

  PreinstallSkillDetailCategory := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailCategory.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailCategory.Left := ContentLeft;
  PreinstallSkillDetailCategory.Top := CurY;
  PreinstallSkillDetailCategory.Width := ContentWidth;
  PreinstallSkillDetailCategory.Height := RowHeight;
  PreinstallSkillDetailCategory.AutoSize := False;
  PreinstallSkillDetailCategory.Font.Color := PreinstallColorTitle;
  PreinstallSkillDetailCategory.ShowAccelChar := False;
  CurY := CurY + RowHeight + RowGap;

  // 来源行：可点击链接（蓝色下划线）
  PreinstallSkillDetailSourceLabel := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailSourceLabel.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailSourceLabel.Left := DetailInnerPadX;
  PreinstallSkillDetailSourceLabel.Top := CurY;
  PreinstallSkillDetailSourceLabel.Width := LabelWidth;
  PreinstallSkillDetailSourceLabel.Height := RowHeight;
  PreinstallSkillDetailSourceLabel.AutoSize := False;
  PreinstallSkillDetailSourceLabel.Font.Color := PreinstallColorBody;
  PreinstallSkillDetailSourceLabel.ShowAccelChar := False;
  PreinstallSkillDetailSourceLabel.Caption := '来源：';

  PreinstallSkillDetailSource := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailSource.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailSource.Left := ContentLeft;
  PreinstallSkillDetailSource.Top := CurY;
  PreinstallSkillDetailSource.Width := ContentWidth;
  PreinstallSkillDetailSource.Height := RowHeight;
  PreinstallSkillDetailSource.AutoSize := False;
  PreinstallSkillDetailSource.Font.Color := PreinstallColorLink;
  PreinstallSkillDetailSource.Font.Style := [fsUnderline];
  PreinstallSkillDetailSource.ShowAccelChar := False;
  PreinstallSkillDetailSource.ShowHint := True;
  PreinstallSkillDetailSource.OnClick := @PreinstallSkillSourceClick;
  CurY := CurY + RowHeight + RowGap;

  // 描述行（多行 WordWrap）
  PreinstallSkillDetailDescLabel := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailDescLabel.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailDescLabel.Left := DetailInnerPadX;
  PreinstallSkillDetailDescLabel.Top := CurY;
  PreinstallSkillDetailDescLabel.Width := LabelWidth;
  PreinstallSkillDetailDescLabel.Height := RowHeight;
  PreinstallSkillDetailDescLabel.AutoSize := False;
  PreinstallSkillDetailDescLabel.Font.Style := [];
  PreinstallSkillDetailDescLabel.Font.Color := PreinstallColorBody;
  PreinstallSkillDetailDescLabel.ShowAccelChar := False;
  PreinstallSkillDetailDescLabel.Caption := '描述：';

  PreinstallSkillDetailDesc := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailDesc.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailDesc.Left := ContentLeft;
  PreinstallSkillDetailDesc.Top := CurY;
  PreinstallSkillDetailDesc.Width := ContentWidth;
  PreinstallSkillDetailDesc.Height := DescHeight;
  PreinstallSkillDetailDesc.AutoSize := False;
  PreinstallSkillDetailDesc.WordWrap := True;
  PreinstallSkillDetailDesc.Font.Color := PreinstallColorTitle;
  PreinstallSkillDetailDesc.ShowAccelChar := False;
  PreinstallSkillDetailDesc.ShowHint := True;
  CurY := CurY + DescHeight + RowGap;

  // 标签行（单行 · 分隔；缺省时整行隐藏）
  PreinstallSkillDetailTagsLabel := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailTagsLabel.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailTagsLabel.Left := DetailInnerPadX;
  PreinstallSkillDetailTagsLabel.Top := CurY;
  PreinstallSkillDetailTagsLabel.Width := LabelWidth;
  PreinstallSkillDetailTagsLabel.Height := TagsHeight;
  PreinstallSkillDetailTagsLabel.AutoSize := False;
  PreinstallSkillDetailTagsLabel.Font.Color := PreinstallColorBody;
  PreinstallSkillDetailTagsLabel.ShowAccelChar := False;
  PreinstallSkillDetailTagsLabel.Caption := '标签：';

  PreinstallSkillDetailTags := TNewStaticText.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillDetailTags.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillDetailTags.Left := ContentLeft;
  PreinstallSkillDetailTags.Top := CurY;
  PreinstallSkillDetailTags.Width := ContentWidth;
  PreinstallSkillDetailTags.Height := TagsHeight;
  PreinstallSkillDetailTags.AutoSize := False;
  PreinstallSkillDetailTags.WordWrap := False;
  PreinstallSkillDetailTags.Font.Color := PreinstallColorBody;
  PreinstallSkillDetailTags.ShowAccelChar := False;
  PreinstallSkillDetailTags.ShowHint := True;

  // 风险框：保留但隐藏（与历史改动一致），仅占位
  RiskFrameTop := PreinstallSkillDetailContentPanel.Height - DetailInnerPadY - RiskFrameHeight;
  PreinstallSkillRiskFrame := TPanel.Create(PreinstallSkillDetailContentPanel);
  PreinstallSkillRiskFrame.Parent := PreinstallSkillDetailContentPanel;
  PreinstallSkillRiskFrame.Left := DetailInnerPadX;
  PreinstallSkillRiskFrame.Top := RiskFrameTop;
  PreinstallSkillRiskFrame.Width := PreinstallSkillDetailContentPanel.Width - 2 * DetailInnerPadX;
  PreinstallSkillRiskFrame.Height := RiskFrameHeight;
  PreinstallSkillRiskFrame.BevelOuter := bvNone;
  PreinstallSkillRiskFrame.BevelInner := bvNone;
  PreinstallSkillRiskFrame.BorderStyle := bsNone;
  PreinstallSkillRiskFrame.Color := PreinstallColorRiskFrame;

  PreinstallSkillRiskPanel := TPanel.Create(PreinstallSkillRiskFrame);
  PreinstallSkillRiskPanel.Parent := PreinstallSkillRiskFrame;
  PreinstallSkillRiskPanel.Visible := False;

  PreinstallSkillDetailRisk := TNewMemo.Create(PreinstallSkillRiskFrame);
  PreinstallSkillDetailRisk.Parent := PreinstallSkillRiskFrame;
  PreinstallSkillDetailRisk.Visible := False;
  PreinstallSkillDetailRisk.ReadOnly := True;
  PreinstallSkillDetailRisk.ScrollBars := ssVertical;
  PreinstallSkillDetailRisk.WordWrap := True;
  PreinstallSkillRiskFrame.Visible := False;

  if PreinstallSkillComponents.Count > 0 then
  begin
    PreinstallSkillList.ItemIndex := 0;
    UpdatePreinstallSkillSelectionStyles();
    UpdatePreinstallSkillDetail(0);
  end;
  RefreshPreinstallSkillStats();
end;

procedure CreateImportPage();
var
  LabelTop, ListHeight, RemainingForLists, SectionGap, LabelOffset, SkillGap, SkillListWidth, ManagedSkillLeft: Integer;
  SkillsLabel, ManagedSkillsLabel, AgentsLabel, NoteLabel: TNewStaticText;
begin
  ImportPage := CreateCustomPage(
    wpSelectComponents,
    '导入本地已有 Skills / Agents（可选）',
    '按需迁移用户级 Skills / Agents；MCP 与 plugin 在下一页处理');

  ImportExistingCheckBox := TNewCheckBox.Create(ImportPage);
  ImportExistingCheckBox.Parent := ImportPage.Surface;
  ImportExistingCheckBox.Left := 0;
  ImportExistingCheckBox.Top := 0;
  ImportExistingCheckBox.Width := ImportPage.SurfaceWidth;
  ImportExistingCheckBox.Height := ScaleY(20);
  ImportExistingCheckBox.Caption := '启用本地 Skills / Agents 迁移（MCP 与 Plugin 在下一页独立选择）';
  ImportExistingCheckBox.Checked := True;
  ImportExistingCheckBox.OnClick := @ImportExistingCheckBoxClick;

  NoteLabel := TNewStaticText.Create(ImportPage);
  NoteLabel.Parent := ImportPage.Surface;
  NoteLabel.Left := 0;
  NoteLabel.Top := ImportExistingCheckBox.Top + ImportExistingCheckBox.Height + ScaleY(6);
  NoteLabel.Width := ImportPage.SurfaceWidth;
  NoteLabel.AutoSize := False;
  NoteLabel.Height := ScaleY(34);
  NoteLabel.WordWrap := True;
  // 路径用 ~ 缩写表示用户主目录；左/右栏语义在列表标题里已说明，此处仅列扫描位置。
  NoteLabel.Caption :=
    '原生：' + NativeSkillRootsDisplayText() + #13#10 +
    '隔离：' + ManagedSkillRootsDisplayText();

  LabelTop := NoteLabel.Top + NoteLabel.Height + ScaleY(4);
  LabelOffset := ScaleY(16);
  SectionGap := ScaleY(6);
  SkillGap := ScaleX(10);
  RemainingForLists :=
    ImportPage.SurfaceHeight - LabelTop - (LabelOffset * 2) - SectionGap;
  if RemainingForLists < ScaleY(180) then
    RemainingForLists := ScaleY(180);
  ListHeight := RemainingForLists div 2;
  SkillListWidth := (ImportPage.SurfaceWidth - SkillGap) div 2;
  ManagedSkillLeft := SkillListWidth + SkillGap;

  SkillsLabel := TNewStaticText.Create(ImportPage);
  SkillsLabel.Parent := ImportPage.Surface;
  SkillsLabel.Left := 0;
  SkillsLabel.Top := LabelTop;
  SkillsLabel.Caption := '原生/自动加载 skills（勾选=迁移，不删除源目录）';

  ManagedSkillsLabel := TNewStaticText.Create(ImportPage);
  ManagedSkillsLabel.Parent := ImportPage.Surface;
  ManagedSkillsLabel.Left := ManagedSkillLeft;
  ManagedSkillsLabel.Top := LabelTop;
  ManagedSkillsLabel.Caption := '隔离路径 skills（取消勾选=删除该目录）';

  ImportSkillList := TNewCheckListBox.Create(ImportPage);
  ImportSkillList.Parent := ImportPage.Surface;
  ImportSkillList.Left := 0;
  ImportSkillList.Top := SkillsLabel.Top + LabelOffset;
  ImportSkillList.Width := SkillListWidth;
  ImportSkillList.Height := ListHeight;
  ImportSkillList.BorderStyle := bsSingle;

  ImportManagedSkillList := TNewCheckListBox.Create(ImportPage);
  ImportManagedSkillList.Parent := ImportPage.Surface;
  ImportManagedSkillList.Left := ManagedSkillLeft;
  ImportManagedSkillList.Top := ImportSkillList.Top;
  ImportManagedSkillList.Width := ImportPage.SurfaceWidth - ManagedSkillLeft;
  ImportManagedSkillList.Height := ListHeight;
  ImportManagedSkillList.BorderStyle := bsSingle;

  AgentsLabel := TNewStaticText.Create(ImportPage);
  AgentsLabel.Parent := ImportPage.Surface;
  AgentsLabel.Left := 0;
  AgentsLabel.Top := ImportSkillList.Top + ImportSkillList.Height + SectionGap;
  AgentsLabel.Caption := '本地已有agents';

  ImportAgentList := TNewCheckListBox.Create(ImportPage);
  ImportAgentList.Parent := ImportPage.Surface;
  ImportAgentList.Left := 0;
  ImportAgentList.Top := AgentsLabel.Top + LabelOffset;
  ImportAgentList.Width := ImportPage.SurfaceWidth;
  ImportAgentList.Height := ListHeight;
  ImportAgentList.BorderStyle := bsSingle;

  ImportSkillEntries := TStringList.Create;
  ImportManagedSkillEntries := TStringList.Create;
  ImportAgentEntries := TStringList.Create;
  ImportMcpEntries := TStringList.Create;
  ImportPluginEntries := TStringList.Create;
  ImportSkillSelections := TStringList.Create;
  ImportManagedSkillSelections := TStringList.Create;
  ImportAgentSelections := TStringList.Create;
  ImportMcpSelections := TStringList.Create;

  ImportPage.OnActivate := @ImportPageActivate;
  RefreshImportEnable();
end;

procedure CreateImportMcpPage();
var
  LabelTop, LabelOffset, SectionGap, AvailableHeight, BoxHeight: Integer;
  McpsLabel, PluginsLabel, NoteLabel: TNewStaticText;
begin
  ImportMcpPage := CreateCustomPage(
    ImportPage.ID,
    '导入本地已有 MCP servers（可选）',
    'MCP servers 可按需迁移；plugin 仅展示，最终以本次预装清单为准');

  NoteLabel := TNewStaticText.Create(ImportMcpPage);
  NoteLabel.Parent := ImportMcpPage.Surface;
  NoteLabel.Left := 0;
  NoteLabel.Top := 0;
  NoteLabel.Width := ImportMcpPage.SurfaceWidth;
  NoteLabel.AutoSize := False;
  NoteLabel.Height := ScaleY(28);
  NoteLabel.WordWrap := True;
  NoteLabel.Caption := 'MCP 同时识别 mcp 与 mcpServers，后者会在安装阶段自动转换为 BlueCode 原生 mcp 形态。取消 MCP 勾选 = 从 bluecode.json 移除该 MCP。下方 Plugin 列表仅展示历史检测到的条目，最终 bluecode.json 以本次预装清单为准（未在清单内的历史项会被自动清理，npm 包不动）。';

  LabelOffset := ScaleY(16);
  SectionGap := ScaleY(10);
  LabelTop := NoteLabel.Top + NoteLabel.Height + ScaleY(8);

  McpsLabel := TNewStaticText.Create(ImportMcpPage);
  McpsLabel.Parent := ImportMcpPage.Surface;
  McpsLabel.Left := 0;
  McpsLabel.Top := LabelTop;
  McpsLabel.Caption := '本地已有MCP servers';

  AvailableHeight := ImportMcpPage.SurfaceHeight - (McpsLabel.Top + LabelOffset) - SectionGap - LabelOffset;
  BoxHeight := AvailableHeight div 2;

  ImportMcpList := TNewCheckListBox.Create(ImportMcpPage);
  ImportMcpList.Parent := ImportMcpPage.Surface;
  ImportMcpList.Left := 0;
  ImportMcpList.Top := McpsLabel.Top + LabelOffset;
  ImportMcpList.Width := ImportMcpPage.SurfaceWidth;
  ImportMcpList.Height := BoxHeight;
  ImportMcpList.BorderStyle := bsSingle;

  PluginsLabel := TNewStaticText.Create(ImportMcpPage);
  PluginsLabel.Parent := ImportMcpPage.Surface;
  PluginsLabel.Left := 0;
  PluginsLabel.Top := ImportMcpList.Top + ImportMcpList.Height + SectionGap;
  PluginsLabel.Caption := 'Plugins（仅展示，安装阶段以本次预装清单为准；未在清单的历史项会自动清理）';

  // ImportPluginMemo 是只读多行文本，纯展示用。安装阶段 plugin 决策完全由
  // 本次预装清单 + 后端 KNOWN_MANAGED_IDENTITIES 兜底决定，不读取本控件的状态。
  ImportPluginMemo := TNewMemo.Create(ImportMcpPage);
  ImportPluginMemo.Parent := ImportMcpPage.Surface;
  ImportPluginMemo.Left := 0;
  ImportPluginMemo.Top := PluginsLabel.Top + LabelOffset;
  ImportPluginMemo.Width := ImportMcpPage.SurfaceWidth;
  ImportPluginMemo.Height := BoxHeight;
  ImportPluginMemo.BorderStyle := bsSingle;
  ImportPluginMemo.ReadOnly := True;
  ImportPluginMemo.ScrollBars := ssVertical;

  ImportMcpPage.OnActivate := @ImportPageActivate;
  RefreshImportEnable();
end;

// 跨模式自动卸载会从 NextButtonClick 调用 ExecUninstallAction，需要 forward。
// IsCrossMode：
//   False（Hub 完全卸载）→ Residue 必须为空 + ToolOk = True 才算成功；残留会弹用户错误框。
//   True （Profile 页跨模式自动卸载）→ 只要 ToolOk = True 即视为成功；
//        Residue 非空只 Log 警告、不影响返回值，也不弹用户错误框（由调用方决定提示策略）。
//        此分支会读 CrossModeProgressPage 是否非 nil 决定走"异步 cmd + .exit + 轮询
//        progress-log"细粒度路径，或者退回原同步 Exec。
function ExecUninstallAction(IsCrossMode: Boolean): Boolean; forward;

// 跨模式进度页的轻量化更新 helper。CrossModeProgressPage = nil 时（Hub 完全卸载路径）整体 no-op。
// Sleep(50) 给 WizardForm.Update 时间把新状态绘到屏幕上，避免一连串 SetText 在 UI 上看不见。
procedure UpdateCrossModeProgress(Pos: Integer; const Msg: String);
begin
  if not Assigned(CrossModeProgressPage) then Exit;
  if (Pos >= 0) and (Pos <= 100) then
    CrossModeProgressPage.SetProgress(Pos, 100);
  CrossModeProgressPage.SetText(Msg, '');
  try
    WizardForm.Update;
  except
    // Update 在 progress page 还没 Show 时极少抛错；吞掉异常不影响阶段推进。
  end;
  Sleep(50);
end;

// 解析 src/progress.mjs 的 "PROGRESS\t<stepId>\t<current>/<total>\t<message>" 行格式。
// 用 #9 (Tab) 切分；TotalN <= 0 视作无效行；返回 True 时调用方可以放心用 CurrentN/TotalN/Msg。
// DONE / ERROR 行不在这里识别（轮询 loop 通过 .exit 文件感知进程结束，不依赖 DONE 行）。
function ParseProgressLine(const Line: String; var CurrentN, TotalN: Integer; var Msg: String): Boolean;
var
  Body, Cur, Tot: String;
  P, Q: Integer;
begin
  Result := False;
  CurrentN := 0;
  TotalN := 0;
  Msg := '';
  // 起始 token 必须是 "PROGRESS\t"（9 个字符：8 字母 + tab）
  if Length(Line) < 10 then Exit;
  if Copy(Line, 1, 9) <> 'PROGRESS' + #9 then Exit;
  Body := Copy(Line, 10, MaxInt);
  // Body: <stepId>\t<current>/<total>\t<message>
  // 用 FindWideChar：当前 stepId/数字段都是 ASCII，但 <message> 段允许中文，
  // 一旦未来 stepId 或进度字段格式演化引入非 ASCII，Pos 会按 CP_936 字节位
  // 返回错位结果，提前用 wide-char 安全 helper 杜绝此类回归。
  P := FindWideChar(#9, Body, 1);
  if P <= 0 then Exit;
  Body := Copy(Body, P + 1, MaxInt);
  // Body: <current>/<total>\t<message>
  P := FindWideChar(#9, Body, 1);
  if P <= 0 then Exit;
  Cur := Copy(Body, 1, P - 1);
  Msg := Copy(Body, P + 1, MaxInt);
  Q := FindWideChar('/', Cur, 1);
  if Q <= 0 then Exit;
  Tot := Copy(Cur, Q + 1, MaxInt);
  Cur := Copy(Cur, 1, Q - 1);
  CurrentN := StrToIntDef(Cur, 0);
  TotalN := StrToIntDef(Tot, 0);
  Result := (TotalN > 0);
end;

// 失败时把 {tmp}\bluecode-cross-uninstall.out 的内容压到 install log，并复制一份
// 到 <DataRoot>\reports\bluecode-cross-uninstall-stdout-<ts>.log（与 init/migration
// report 同住一处，便于 mitc-bluecode-env.exe diag 一次性打包）。DataRoot 缺失
// （ini 没读到）时兜底到 %USERPROFILE% 根目录；目录不存在用 ForceDirectories 创建。
// 路径写入全局 LastCrossModeStdoutPath，NextButtonClick 跨模式失败弹框会展示它。
procedure PersistAndLogStdoutOnFailure(const StdoutFilePath, DataRoot: String; ResultCode: Integer);
var
  Lines: TArrayOfString;
  I, N, Tail: Integer;
  TargetDir, PersistPath, TimeTag, UserHome: String;
begin
  LastCrossModeStdoutPath := '';
  if not FileExists(StdoutFilePath) then
  begin
    Log('[uninstall] async: stdout/stderr file not found at ' + StdoutFilePath);
    Exit;
  end;

  // 1) dump 到 install log：保留最后 60 行避免日志爆量；mitc-bluecode-env.exe
  //    uninstall --silent 失败时通常只在最后几十行抛 Error: ... + stack。
  if LoadStringsFromFile(StdoutFilePath, Lines) then
  begin
    N := GetArrayLength(Lines);
    Tail := 60;
    Log('[uninstall] async: child process exit=' + IntToStr(ResultCode) +
        '; dumping last ' + IntToStr(Tail) + ' line(s) of stdout/stderr (' +
        IntToStr(N) + ' total):');
    for I := N - Tail to N - 1 do
    begin
      if I < 0 then Continue;
      Log('[uninstall:stdout] ' + Lines[I]);
    end;
  end
  else
    Log('[uninstall] async: LoadStringsFromFile failed for ' + StdoutFilePath);

  // 2) 选目标目录：优先 <DataRoot>\reports\，与 init log / migration report 同住一处，
  //    用户截图发回时只需附带这一个目录，mitc-bluecode-env.exe diag 也会一并打包。
  //    DataRoot 缺失（legacy ini 没记录）或 ForceDirectories 失败时回退 %USERPROFILE%。
  TargetDir := '';
  if Trim(DataRoot) <> '' then
  begin
    TargetDir := AddBackslash(DataRoot) + 'reports';
    if not DirExists(TargetDir) then
    begin
      if not ForceDirectories(TargetDir) then
      begin
        Log('[uninstall] async: ForceDirectories failed for ' + TargetDir +
            '; falling back to %USERPROFILE%');
        TargetDir := '';
      end;
    end;
  end;
  if TargetDir = '' then
  begin
    UserHome := GetEnv('USERPROFILE');
    if UserHome <> '' then
      TargetDir := UserHome;
  end;
  if TargetDir = '' then
  begin
    Log('[uninstall] async: no writable directory found; skip persist copy');
    Exit;
  end;

  TimeTag := GetDateTimeString('yyyymmdd-hhnnss', '-', '-');
  PersistPath := AddBackslash(TargetDir) + 'bluecode-cross-uninstall-stdout-' +
                 TimeTag + '.log';
  if CopyFile(StdoutFilePath, PersistPath, False) then
  begin
    LastCrossModeStdoutPath := PersistPath;
    Log('[uninstall] async: persisted stdout copy at ' + PersistPath);
  end
  else
    Log('[uninstall] async: failed to persist stdout copy at ' + PersistPath);
end;

// 跨模式异步执行 mitc-bluecode-env.exe uninstall 并轮询 progress-log 文件、
// 把 stage-1 进度映射到 5..60 区间持续刷新到进度页。设计要点：
//
//  · 用 cmd /c 启动一个临时 .cmd 文件包裹 mitc-bluecode-env.exe，在主体后用
//    `echo %ERRORLEVEL%>"<ExitFile>"` 写一个 .exit 哨兵，主线程靠它判断子进程是否退出，
//    避免直接调 Win32 OpenProcess/GetExitCodeProcess（Inno PascalScript 调起来很重）。
//  · 进度数据由 mitc-bluecode-env.exe 自己通过 --progress-log "<LogFile>" 写文件，
//    主线程每 250ms 读 LogFile 尾行解析 PROGRESS\t...\t<cur>/<total>\t<msg>，
//    把 cur/total 映射成 progress page 上的百分比；UI 反馈完全不依赖 stdout 管道。
//  · 整个流程兜底超时 10 分钟（2400 * 250ms）。超时记 ToolOk=False 但不强杀子进程
//    （让它自己跑完，避免半成品残留更多东西）；setup 退出时 {tmp} 整目录会被清。
//
// 出参 ResultCode = mitc-bluecode-env.exe 的退出码；启动失败或超时时为 -1。
// 返回值：True = ResultCode 已被填入（不代表成功），False = cmd.exe 启动失败。
function RunUninstallToolAsyncWithProgress(const ExePath, Args, DataRoot: String; var ResultCode: Integer): Boolean;
var
  TmpDir, TmpCmdPath, LogFilePath, ExitFilePath, StdoutFilePath: String;
  CmdBody, CmdParams: String;
  PollCount, MaxPolls: Integer;
  StartedOk: Boolean;
  Lines: TArrayOfString;
  I: Integer;
  LastLine: String;
  CurrentN, TotalN: Integer;
  StepMsg: String;
  ScaledPos: Integer;
  ExitLines: TArrayOfString;
  ExitCodeStr: String;
  LastReportedPos: Integer;
begin
  Result := False;
  ResultCode := -1;
  TmpDir := AddBackslash(ExpandConstant('{tmp}'));
  TmpCmdPath     := TmpDir + 'bluecode-cross-uninstall.cmd';
  LogFilePath    := TmpDir + 'bluecode-cross-uninstall-progress.log';
  ExitFilePath   := TmpDir + 'bluecode-cross-uninstall.exit';
  StdoutFilePath := TmpDir + 'bluecode-cross-uninstall.out';

  // 提前清掉同名 stale 文件，避免上轮残留误判子进程已退出。
  DeleteFile(TmpCmdPath);
  DeleteFile(LogFilePath);
  DeleteFile(ExitFilePath);
  DeleteFile(StdoutFilePath);

  // .cmd 主体：先跑 mitc-bluecode-env.exe（带 progress flag 重定向到 LogFile），
  // 再把退出码写进 ExitFile。
  //
  // 历史踩坑：原来写成 `echo %ERRORLEVEL%>"<path>"`，当 %ERRORLEVEL% 展开成 0/1/2
  // 时 cmd 会把 `echo 0>"path"` 整体当作 file-descriptor 重定向（`0>`/`1>`/`2>` 都
  // 是合法 fd redirect 语法），结果 echo 不带参数 → 屏幕输出 `ECHO is OFF`，
  // ExitFile 写出 0 字节。Inno 读到空字符串 → StrToIntDef('', -1) = -1 → 误判
  // ResultCode 非 0 → 跨模式提示"卸载返回失败"假阳性。c:\Users\11084518.VIVO\
  // bluecode-cross-uninstall-stdout-20260518-140429.log 就是这个 case，工具实际
  // DONE 了但被当失败。
  //
  // 修法：先 `set "EC=%ERRORLEVEL%"` 把退出码搬到自定义变量，再用重定向前置形式
  // `>"path" echo %EC%` 写出，规避 `<num>>` 被解析为 fd redirect 的歧义。
  CmdBody :=
    '@echo off' + #13#10 +
    '"' + ExePath + '" ' + Args + ' --progress-format line --progress-log "' + LogFilePath +
    '" > "' + StdoutFilePath + '" 2>&1' + #13#10 +
    'set "EC=%ERRORLEVEL%"' + #13#10 +
    '>"' + ExitFilePath + '" echo %EC%' + #13#10;

  if not SaveStringToFile(TmpCmdPath, CmdBody, False) then
  begin
    Log('[uninstall] async: failed to write tmp cmd file ' + TmpCmdPath);
    Exit;
  end;

  // 用 ewNoWait 启动 cmd.exe 包裹，主线程立刻回来轮询 ExitFile。
  CmdParams := '/c call "' + TmpCmdPath + '"';
  Log('[uninstall] async exec: cmd ' + CmdParams);
  StartedOk := Exec(ExpandConstant('{cmd}'), CmdParams, '', SW_HIDE, ewNoWait, ResultCode);
  if not StartedOk then
  begin
    Log('[uninstall] async: cmd.exe failed to start (Win32 error). ResultCode=' + IntToStr(ResultCode));
    Exit;
  end;

  // 轮询：每 250ms 检查 .exit 文件 + 读 LogFile 尾行；最长 10 分钟超时兜底。
  PollCount := 0;
  MaxPolls := 10 * 60 * 4;
  LastReportedPos := 5;
  while not FileExists(ExitFilePath) do
  begin
    Sleep(250);
    Inc(PollCount);

    // 读 LogFile 尾行：最后一行 PROGRESS 决定 cur/total + msg。
    if FileExists(LogFilePath) and LoadStringsFromFile(LogFilePath, Lines) then
    begin
      LastLine := '';
      for I := GetArrayLength(Lines) - 1 downto 0 do
      begin
        if Trim(Lines[I]) <> '' then
        begin
          LastLine := Lines[I];
          break;
        end;
      end;
      if LastLine <> '' then
      begin
        if ParseProgressLine(LastLine, CurrentN, TotalN, StepMsg) then
        begin
          // 5..60 区间线性映射：5 + cur/total * 55；防止溢出 60 截断。
          ScaledPos := 5 + (CurrentN * 55) div TotalN;
          if ScaledPos > 60 then ScaledPos := 60;
          if ScaledPos < 5 then ScaledPos := 5;
          if ScaledPos < LastReportedPos then ScaledPos := LastReportedPos;
          LastReportedPos := ScaledPos;
          UpdateCrossModeProgress(ScaledPos,
            '正在执行卸载主流程：' + StepMsg + ' (' + IntToStr(CurrentN) + '/' + IntToStr(TotalN) + ')');
        end;
      end;
    end
    else if Assigned(CrossModeProgressPage) then
    begin
      // log 还没出来：让 UI 知道仍在运行，避免假死感。
      try
        WizardForm.Update;
      except
      end;
    end;

    if PollCount > MaxPolls then
    begin
      Log('[uninstall] async: timeout after ~' + IntToStr(MaxPolls * 250 div 1000) + 's; abandoning wait');
      Result := True;
      ResultCode := -1;
      Exit;
    end;
  end;

  // .exit 文件出现 ⇒ 子进程已退出；读 exit code（文件首行 = %ERRORLEVEL%）。
  // 兜底：若 ExitFile 0 字节 / 全是空白 / 含非数字（典型异常：echo 行被 cmd 解析
  // 为 fd redirect 时输出空文件，见上方 CmdBody 注释），保守判 -1 让上层走失败
  // 分支并 dump stdout 给人复盘，但**同时打 Log 把空读视作"协议异常"以便诊断**。
  Result := True;
  ResultCode := -1;
  if LoadStringsFromFile(ExitFilePath, ExitLines) and (GetArrayLength(ExitLines) > 0) then
  begin
    ExitCodeStr := Trim(ExitLines[0]);
    if ExitCodeStr = '' then
      Log('[uninstall] async: exit file existed but is empty/blank; treating as ResultCode=-1 (cmd echo redirect anomaly?)')
    else
      ResultCode := StrToIntDef(ExitCodeStr, -1);
  end
  else
    Log('[uninstall] async: failed to read exit file ' + ExitFilePath + '; treating as ResultCode=-1');

  // 失败时把 stdout/stderr 完整内容 dump 进 install log 并持久化一份到
  // <DataRoot>\reports\（与 init log / migration report 同住一处；
  // DataRoot 空时兜底 %USERPROFILE%），否则下一行 DeleteFile 把 {tmp} 里那份原始
  // .out 清掉就没法事后定位了。成功路径不动，避免日志爆量。
  if ResultCode <> 0 then
    PersistAndLogStdoutOnFailure(StdoutFilePath, DataRoot, ResultCode);

  // 临时文件清理：失败也无所谓，setup 退出时 {tmp} 整目录会被自动清。
  DeleteFile(LogFilePath);
  DeleteFile(ExitFilePath);
  DeleteFile(StdoutFilePath);
  DeleteFile(TmpCmdPath);
end;

function ConfirmUncheckedSkillRemovals(): Boolean;
var
  I, Count: Integer;
  Line, Name, State, MessageText: String;
begin
  Result := True;
  if not Assigned(ImportExistingCheckBox) or not ImportExistingCheckBox.Checked then Exit;
  if not Assigned(ImportSkillEntries) or not Assigned(ImportSkillList) then Exit;

  Count := 0;
  MessageText := '';
  for I := 0 to ImportSkillEntries.Count - 1 do
  begin
    if ImportSkillList.ItemEnabled[I] and not ImportSkillList.Checked[I] then
    begin
      Line := ImportSkillEntries[I];
      Name := PopField(Line);
      State := PopField(Line);
      Count := Count + 1;
      MessageText := MessageText + '  · ' + Name + #13#10;
    end;
  end;
  if Count = 0 then Exit;

  Result := MsgBox(
    '以下历史 Skill 未勾选，将从对应 skills 目录中删除：' + #13#10 + #13#10 +
    MessageText + #13#10 +
    '选择「是」继续删除；选择「否」返回并重新勾选。',
    mbConfirmation,
    MB_YESNO or MB_DEFBUTTON2) = IDYES;
end;

// === Hub action check functions（[Files] 的 Check 参数会引用这些） ===
function HubActionIsInstall(): Boolean;
begin
  Result := HubAction = 'install';
end;

function HubActionIsRollback(): Boolean;
begin
  Result := HubAction = 'rollback';
end;

function HubActionIsUninstall(): Boolean;
begin
  Result := HubAction = 'uninstall';
end;

// 返回用户在 Hub 页选定的安装模式：'default' 或 'isolated'。
// 默认：Windows 上没选过时回 'isolated'（与 CLI 端 getDefaultProfile() 一致，
// 保留 v1.2.x 老用户的默认行为）。Hub UI 实际默认勾选哪个由 CreateHubPage 决定。
function GetSelectedProfile(): String;
begin
  if Assigned(HubProfileDefaultRadio) and HubProfileDefaultRadio.Checked then
    Result := 'default'
  else
    Result := 'isolated';
end;

function SelectedProfileIsDefault(): Boolean;
begin
  Result := GetSelectedProfile() = 'default';
end;

// 判断"是否已经装过分发包"，决定 Hub 上"回滚 / 卸载"是否可用。
//
// 单一信号：Inno Setup 在 ARP（"添加/删除程序"）注册的 _is1 卸载入口。
//
// 为什么不再看 manifest.json / BLUECODE_ENV_HOME：
//  - manifest.json 是弱信号，旧版本 dataRoot 没被 --purge-data 完整清理时会留孤儿；
//  - BLUECODE_ENV_HOME 在 snapshot-restore 卸载时会被还原到用户原始值（设计上要
//    保护用户原本可能存在的 bluecode 配置），单看它会把用户原生 bluecode 的家
//    误判为分发包资产；
//  - ARP 由 Inno 严格管理：装上写、unins000.exe 跑完就删，单一真相源；
//  - Hub 是 GUI 安装包入口，"回滚 / 卸载"两个动作天然依赖 unins000.exe（=ARP）；
//    CLI-only 装的用户不会进 Hub，跟这条策略不冲突。
//
// 读 %USERPROFILE%\.mitc-bluecode-install.json 中的 profile 字段。
// 文件不存在 / 字段缺失 / 解析失败 → 返回 ''（让 DetectInstallation 走 legacy-inference）。
// 简单 string search 就够，install index 文件结构稳定且不深嵌套。
function ReadInstallIndexProfile(): String;
var
  IndexPath: String;
  Lines: TArrayOfString;
  I, At: Integer;
  L, V: String;
begin
  Result := '';
  IndexPath := AddBackslash(GetEnv('USERPROFILE')) + '.mitc-bluecode-install.json';
  if not FileExists(IndexPath) then Exit;
  if not LoadStringsFromFile(IndexPath, Lines) then Exit;
  for I := 0 to GetArrayLength(Lines) - 1 do
  begin
    L := Lines[I];
    // wide-char 安全：install-index JSON 当前由我们自己写出只含 ASCII，但保留
    // 防御性使用 FindWideSubstr/FindWideChar，未来若 JSON 字段含中文路径或
    // profile 名也不会因为 Pos 走 CP_936 字节位置而错位。
    At := FindWideSubstr('"profile"', L, 1);
    if At <= 0 then Continue;
    L := Copy(L, At + Length('"profile"'), MaxInt);
    At := FindWideChar(':', L, 1);
    if At <= 0 then Exit;
    L := Copy(L, At + 1, MaxInt);
    At := FindWideChar('"', L, 1);
    if At <= 0 then Exit;
    L := Copy(L, At + 1, MaxInt);
    At := FindWideChar('"', L, 1);
    if At <= 0 then Exit;
    V := Copy(L, 1, At - 1);
    if (V = 'isolated') or (V = 'default') then
      Result := V;
    Exit;
  end;
end;

function InstallIndexExists(): Boolean;
var
  IndexPath: String;
begin
  IndexPath := AddBackslash(GetEnv('USERPROFILE')) + '.mitc-bluecode-install.json';
  Result := FileExists(IndexPath);
end;

function LegacyManifestCandidateExists(): Boolean;
var
  Home: String;
begin
  Home := GetEnv('USERPROFILE');
  Result :=
    FileExists(AddBackslash(Home) + '.bluecode-env\manifest.json') or
    FileExists(AddBackslash(Home) + 'mitc-bluecode\.bluecode-env\manifest.json') or
    FileExists(AddBackslash(Home) + '.mitc-bluecode\env\manifest.json');
end;

// 注意：本工程历史 ISS 把 AppId 写成 `{{A8F41D0B-...}}`（末尾两个 `}`）。
// Inno 中 `{{` 转义为字面 `{` 但 `}` 不需要转义，因此最终生成的 ARP 子键名末尾
// 是 **两个 `}`**——这里必须按真实键名匹配，不能少。
procedure DetectInstallation();
var
  ArpKey: String;
begin
  ArpKey := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{A8F41D0B-7E2F-4B1F-9F33-0BC6C0FE2F11}}_is1';
  IsAlreadyInstalled :=
    RegKeyExists(HKEY_LOCAL_MACHINE, ArpKey) or
    RegKeyExists(HKEY_CURRENT_USER, ArpKey) or
    InstallIndexExists() or
    LegacyManifestCandidateExists();
  // 读 install index 拿到现存 profile；legacy-inference：ARP 在但 index 缺 profile
  // 字段（v1.2.x 之前的安装）→ 推断为 isolated。这与 paths.mjs readIndexedInstall
  // 的推断逻辑保持一致，确保 GUI 与 CLI 对老用户的判定不矛盾。
  ExistingInstallProfile := ReadInstallIndexProfile();
  if IsAlreadyInstalled and (ExistingInstallProfile = '') then
    ExistingInstallProfile := 'isolated';
  Log('[detect] IsAlreadyInstalled=' + IntToStr(Integer(IsAlreadyInstalled)) +
      '  ExistingInstallProfile=' + ExistingInstallProfile);
end;

function GetEnvProfile(): String;
var
  V: String;
begin
  V := GetEnv('MITC_BLUECODE_PROFILE');
  if (V = 'isolated') or (V = 'default') then
    Result := V
  else
    Result := '';
end;

function ProfileDisplayName(Profile: String): String;
begin
  if Profile = 'default' then
    Result := '默认路径模式（default）'
  else
    Result := '隔离路径模式（isolated）';
end;

procedure SetProfileRadio(Profile: String);
begin
  if not Assigned(HubProfileIsolatedRadio) or not Assigned(HubProfileDefaultRadio) then Exit;
  if Profile = 'default' then
  begin
    HubProfileDefaultRadio.Checked := True;
    HubProfileIsolatedRadio.Checked := False;
  end
  else
  begin
    HubProfileIsolatedRadio.Checked := True;
    HubProfileDefaultRadio.Checked := False;
  end;
end;

// PreserveUserSelection = True：跨模式自动卸载结束后调用——用户已在 Profile 页手动
// 选好 radio 并点了"下一步"，此时再调用本过程刷新检测态，绝对不能把 radio 改回
// SetInitialProfileSelection 的"推荐值"（否则 isolated→default 跨模式卸载完成后
// radio 会被改回 isolated，导致安装走错模式）。这种调用只更新 ReasonLabel 文案，
// 不触碰 radio。
//
// PreserveUserSelection = False（默认/初始化调用）：保持原有语义，按 install 索引 /
// 环境变量 / 平台默认依次选 radio + 写 ReasonLabel。
procedure SetInitialProfileSelection(PreserveUserSelection: Boolean);
var
  EnvProfile: String;
begin
  if not Assigned(HubProfileReasonLabel) then Exit;

  if PreserveUserSelection then
  begin
    HubProfileReasonLabel.Caption :=
      '已自动卸载之前的不同模式，本次将安装为 ' +
      ProfileDisplayName(GetSelectedProfile()) + '。';
    Exit;
  end;

  if ExistingInstallProfile <> '' then
  begin
    SetProfileRadio(ExistingInstallProfile);
    HubProfileReasonLabel.Caption :=
      '默认选择原因：基于已有安装记录选择，检测到当前已安装为 ' +
      ProfileDisplayName(ExistingInstallProfile) + '，本次默认沿用该模式。';
    Exit;
  end;

  EnvProfile := GetEnvProfile();
  if EnvProfile <> '' then
  begin
    SetProfileRadio(EnvProfile);
    HubProfileReasonLabel.Caption :=
      '默认选择原因：基于环境变量 MITC_BLUECODE_PROFILE=' + EnvProfile +
      ' 选择 ' + ProfileDisplayName(EnvProfile) + '。';
    Exit;
  end;

  SetProfileRadio('isolated');
  HubProfileReasonLabel.Caption :=
    '默认选择原因：未检测到已有安装，也没有环境变量覆盖；Windows 默认使用 ' +
    ProfileDisplayName('isolated') + '。';
end;

procedure HubRadioClick(Sender: TObject);
begin
  // 切换 Radio 不需要立即响应；NextButtonClick 时再统一固化 HubAction。
end;

procedure ProfileRadioClick(Sender: TObject);
begin
  if not Assigned(HubProfileReasonLabel) then Exit;
  HubProfileReasonLabel.Caption :=
    '你已手动选择：' + ProfileDisplayName(GetSelectedProfile()) + '。';
end;

procedure CreateHubPage();
var
  Y: Integer;
begin
  HubPage := CreateCustomPage(
    wpWelcome,
    'BlueCode 集成环境管理',
    '请选择要执行的操作');

  Y := 0;

  HubInstallRadio := TNewRadioButton.Create(HubPage);
  HubInstallRadio.Parent := HubPage.Surface;
  HubInstallRadio.Left := 0;
  HubInstallRadio.Top := Y;
  HubInstallRadio.Width := HubPage.SurfaceWidth;
  HubInstallRadio.Height := ScaleY(20);
  HubInstallRadio.Caption := '安装 / 修复';
  HubInstallRadio.Checked := True;
  HubInstallRadio.OnClick := @HubRadioClick;
  Y := Y + HubInstallRadio.Height;

  HubInstallDesc := TNewStaticText.Create(HubPage);
  HubInstallDesc.Parent := HubPage.Surface;
  HubInstallDesc.Left := ScaleX(24);
  HubInstallDesc.Top := Y;
  HubInstallDesc.Width := HubPage.SurfaceWidth - ScaleX(24);
  HubInstallDesc.AutoSize := False;
  HubInstallDesc.Height := ScaleY(28);
  HubInstallDesc.WordWrap := True;
  HubInstallDesc.Caption := '首次安装或修复已有环境，预装插件与 Skills，并写入启动命令 mitc-bluecode。';
  Y := Y + HubInstallDesc.Height + ScaleY(12);

  HubRollbackRadio := TNewRadioButton.Create(HubPage);
  HubRollbackRadio.Parent := HubPage.Surface;
  HubRollbackRadio.Left := 0;
  HubRollbackRadio.Top := Y;
  HubRollbackRadio.Width := HubPage.SurfaceWidth;
  HubRollbackRadio.Height := ScaleY(20);
  HubRollbackRadio.Caption := '回滚环境（保留插件数据）';
  HubRollbackRadio.OnClick := @HubRadioClick;
  Y := Y + HubRollbackRadio.Height;

  HubRollbackDesc := TNewStaticText.Create(HubPage);
  HubRollbackDesc.Parent := HubPage.Surface;
  HubRollbackDesc.Left := ScaleX(24);
  HubRollbackDesc.Top := Y;
  HubRollbackDesc.Width := HubPage.SurfaceWidth - ScaleX(24);
  HubRollbackDesc.AutoSize := False;
  HubRollbackDesc.Height := ScaleY(32);
  HubRollbackDesc.WordWrap := True;
  HubRollbackDesc.Caption := '撤回本工具接管的环境变量和启动入口，保留插件、Skill 与运行数据。';
  Y := Y + HubRollbackDesc.Height + ScaleY(12);

  HubUninstallRadio := TNewRadioButton.Create(HubPage);
  HubUninstallRadio.Parent := HubPage.Surface;
  HubUninstallRadio.Left := 0;
  HubUninstallRadio.Top := Y;
  HubUninstallRadio.Width := HubPage.SurfaceWidth;
  HubUninstallRadio.Height := ScaleY(20);
  HubUninstallRadio.Caption := '完全卸载';
  HubUninstallRadio.OnClick := @HubRadioClick;
  Y := Y + HubUninstallRadio.Height;

  HubUninstallDesc := TNewStaticText.Create(HubPage);
  HubUninstallDesc.Parent := HubPage.Surface;
  HubUninstallDesc.Left := ScaleX(24);
  HubUninstallDesc.Top := Y;
  HubUninstallDesc.Width := HubPage.SurfaceWidth - ScaleX(24);
  HubUninstallDesc.AutoSize := False;
  HubUninstallDesc.Height := ScaleY(32);
  HubUninstallDesc.WordWrap := True;
  HubUninstallDesc.Caption := '清理本工具托管的环境、插件、Skills 与运行数据。';
  Y := Y + HubUninstallDesc.Height + ScaleY(12);

  HubHintLabel := TNewStaticText.Create(HubPage);
  HubHintLabel.Parent := HubPage.Surface;
  HubHintLabel.Left := 0;
  HubHintLabel.Top := Y;
  HubHintLabel.Width := HubPage.SurfaceWidth;
  HubHintLabel.AutoSize := False;
  HubHintLabel.Height := ScaleY(20);
  HubHintLabel.WordWrap := True;
  HubHintLabel.Font.Color := clGrayText;
  HubHintLabel.Caption := '';
end;

procedure CreateProfilePage();
var
  Y: Integer;
begin
  ProfilePage := CreateCustomPage(
    HubPage.ID,
    '选择安装模式',
    '仅安装 / 修复时需要选择；回滚和卸载会沿用已安装模式');

  Y := 0;

  HubProfileGroup := TNewStaticText.Create(ProfilePage);
  HubProfileGroup.Parent := ProfilePage.Surface;
  HubProfileGroup.Left := 0;
  HubProfileGroup.Top := Y;
  HubProfileGroup.Width := ProfilePage.SurfaceWidth;
  HubProfileGroup.Height := ScaleY(20);
  HubProfileGroup.Font.Style := [fsBold];
  HubProfileGroup.Caption := '安装模式';
  Y := Y + HubProfileGroup.Height + ScaleY(6);

  HubProfileReasonLabel := TNewStaticText.Create(ProfilePage);
  HubProfileReasonLabel.Parent := ProfilePage.Surface;
  HubProfileReasonLabel.Left := 0;
  HubProfileReasonLabel.Top := Y;
  HubProfileReasonLabel.Width := ProfilePage.SurfaceWidth;
  HubProfileReasonLabel.AutoSize := False;
  HubProfileReasonLabel.Height := ScaleY(42);
  HubProfileReasonLabel.WordWrap := True;
  HubProfileReasonLabel.Font.Color := clGrayText;
  Y := Y + HubProfileReasonLabel.Height + ScaleY(12);

  HubProfileIsolatedRadio := TNewRadioButton.Create(ProfilePage);
  HubProfileIsolatedRadio.Parent := ProfilePage.Surface;
  HubProfileIsolatedRadio.Left := 0;
  HubProfileIsolatedRadio.Top := Y;
  HubProfileIsolatedRadio.Width := ProfilePage.SurfaceWidth;
  HubProfileIsolatedRadio.Height := ScaleY(20);
  HubProfileIsolatedRadio.Caption := '推荐：隔离路径模式（isolated）';
  HubProfileIsolatedRadio.OnClick := @ProfileRadioClick;
  Y := Y + HubProfileIsolatedRadio.Height;

  HubProfileIsolatedDesc := TNewStaticText.Create(ProfilePage);
  HubProfileIsolatedDesc.Parent := ProfilePage.Surface;
  HubProfileIsolatedDesc.Left := ScaleX(24);
  HubProfileIsolatedDesc.Top := Y;
  HubProfileIsolatedDesc.Width := ProfilePage.SurfaceWidth - ScaleX(24);
  HubProfileIsolatedDesc.AutoSize := False;
  HubProfileIsolatedDesc.Height := ScaleY(40);
  HubProfileIsolatedDesc.WordWrap := True;
  HubProfileIsolatedDesc.Caption := '配置和运行数据放在 mitc-bluecode 目录，由安装器完整托管；适合公司内部分发和可控卸载。';
  Y := Y + HubProfileIsolatedDesc.Height + ScaleY(12);

  HubProfileDefaultRadio := TNewRadioButton.Create(ProfilePage);
  HubProfileDefaultRadio.Parent := ProfilePage.Surface;
  HubProfileDefaultRadio.Left := 0;
  HubProfileDefaultRadio.Top := Y;
  HubProfileDefaultRadio.Width := ProfilePage.SurfaceWidth;
  HubProfileDefaultRadio.Height := ScaleY(20);
  HubProfileDefaultRadio.Caption := '默认路径模式（default，与 BlueCode 官方路径一致）';
  HubProfileDefaultRadio.OnClick := @ProfileRadioClick;
  Y := Y + HubProfileDefaultRadio.Height;

  HubProfileDefaultDesc := TNewStaticText.Create(ProfilePage);
  HubProfileDefaultDesc.Parent := ProfilePage.Surface;
  HubProfileDefaultDesc.Left := ScaleX(24);
  HubProfileDefaultDesc.Top := Y;
  HubProfileDefaultDesc.Width := ProfilePage.SurfaceWidth - ScaleX(24);
  HubProfileDefaultDesc.AutoSize := False;
  HubProfileDefaultDesc.Height := ScaleY(54);
  HubProfileDefaultDesc.WordWrap := True;
  HubProfileDefaultDesc.Caption := '使用 BlueCode 官方默认路径（%USERPROFILE%\.config\bluecode / %USERPROFILE%\.cache\bluecode），'
    + '适合已经在使用原生 BlueCode 配置的用户。';
  Y := Y + HubProfileDefaultDesc.Height;

  // Profile 页初始化：按 install 索引 / 环境变量 / 平台默认依次选 radio。
  SetInitialProfileSelection(False);
end;

procedure CreateDonePage();
begin
  // DonePage 放在 wpInstalling 之后；ShouldSkipPage 决定它仅在
  // rollback / uninstall 分支显示，install 分支走 Inno 默认 wpFinished。
  DonePage := CreateCustomPage(wpInstalling, '操作已完成', '');

  DoneMemo := TNewMemo.Create(DonePage);
  DoneMemo.Parent := DonePage.Surface;
  DoneMemo.Left := 0;
  DoneMemo.Top := 0;
  DoneMemo.Width := DonePage.SurfaceWidth;
  DoneMemo.Height := DonePage.SurfaceHeight;
  DoneMemo.ScrollBars := ssVertical;
  DoneMemo.ReadOnly := True;
  DoneMemo.Color := clWindow;
  DoneMemo.WordWrap := True;
  DoneMemo.Font.Name := 'Microsoft YaHei UI';
end;

// InitializeSetup 在 setup 进程最早期触发——比 InitializeWizard 更早，
// 也比 [Setup] DefaultDirName={code:GetDefaultAppDir} 的求值更早。
// PreferredDrive 必须在这里完成赋值，否则 GetDefaultAppDir 会拿到空串
// 并回落到 {autopf}（即 C 盘 %LOCALAPPDATA%\Programs），表象就是
// "明明禁了 C 盘，{app} 默认还是 C 盘"——这是历史回归 bug 的根因。
function InitializeSetup(): Boolean;
begin
  // 必须放在所有 Exec/Spawn 之前的最早期：清掉 pkg 内部 env，避免
  // setup 把父进程的 PKG_EXECPATH 透传给 [Run] 段 / RunInit 调起的子进程。
  // 详见 SanitizePkgBootstrapEnv 注释。
  SanitizePkgBootstrapEnv();
  PreferredDrive := PickPreferredNonSystemDrive();
  Result := True;
end;

procedure InitializeWizard();
var
  FirstTop: Integer;
  DefConfig, DefData: String;
  I: Integer;
begin
  ParseCommandLine();

  // 默认动作：安装。CI 静默安装时（WizardSilent=true）也走这条分支。
  HubAction := 'install';
  DetectInstallation();

  // wpReady 准备页摘要可能很长（预装插件 + 预装 Skills + 4 个 import 子段 + 必选
  // 核心组件），显式锁定 ReadyMemo 的滚动 / 换行行为，避免不同 Inno 版本默认值
  // 飘移时把长内容截掉。WordWrap=True 让长行自动换行，ScrollBars=ssVertical 让
  // 内容超出可视高度时显示垂直滚动条；ReadOnly 默认就是 True，不再单独设置。
  if Assigned(WizardForm) and Assigned(WizardForm.ReadyMemo) then
  begin
    WizardForm.ReadyMemo.ScrollBars := ssVertical;
    WizardForm.ReadyMemo.WordWrap   := True;
  end;

  // PreferredDrive 已在 InitializeSetup 完成；这里只做幂等兜底，
  // 防止极端宿主调度顺序差异。
  if PreferredDrive = '' then
    PreferredDrive := PickPreferredNonSystemDrive();

  CreateHubPage();
  CreateProfilePage();
  CreateDetectPage();
  CreateDonePage();
  CreatePreinstallPluginPage();
  CreatePreinstallSkillPage();
  CreateImportPage();
  CreateImportMcpPage();

  if PreferredDrive <> '' then
  begin
    // 三个目录全部收编到 <PreferredDrive>\mitc-bluecode\ 下，与启动命令名
    // mitc-bluecode 对齐；Explorer 默认隐藏内层 .xxx 目录，唯一可见的
    // 父目录命名清晰可发现，避免根目录漂着 3 个相似 .xxx 文件夹。
    DefConfig := PreferredDrive + '\mitc-bluecode\.config\bluecode';
    DefData   := PreferredDrive + '\mitc-bluecode\.bluecode-env';
  end
  else
  begin
    // 仅 C 盘机器：填入占位默认值，但 NextButtonClick / PrepareToInstall 会拦截。
    DefConfig := GetEnv('USERPROFILE') + '\mitc-bluecode\.config\bluecode';
    DefData   := GetEnv('USERPROFILE') + '\mitc-bluecode\.bluecode-env';
  end;

  AdvancedPage := CreateInputDirPage(
    ImportMcpPage.ID,
    '高级设置（可选）',
    '指定 BlueCode 配置目录与数据目录',
    '本工具不允许将 BlueCode 配置目录与数据目录放在 C 盘。' + #13#10 +
    '默认会写入到检测到的第一个非 C 固定盘；如需指定其他路径，请勾选下方复选框（仍需为非 C 盘）。',
    False,
    '');
  AdvancedPage.Add('BlueCode 配置目录 (configDir) — 含 bluecode.json、plugin/、skills/、command/');
  AdvancedPage.Add('BlueCode 数据目录 (dataRoot) — 含 runtimes/、cache/、manifest.json、reports/');
  AdvancedPage.Values[0] := DefConfig;
  AdvancedPage.Values[1] := DefData;

  UseAdvancedCheckBox := TNewCheckBox.Create(AdvancedPage);
  UseAdvancedCheckBox.Parent := AdvancedPage.Surface;
  UseAdvancedCheckBox.Top := ScaleY(0);
  UseAdvancedCheckBox.Left := 0;
  UseAdvancedCheckBox.Width := AdvancedPage.SurfaceWidth;
  UseAdvancedCheckBox.Height := ScaleY(20);
  UseAdvancedCheckBox.Caption := '自定义 BlueCode 配置目录与数据目录（必须为非 C 盘）';
  UseAdvancedCheckBox.Checked := False;
  UseAdvancedCheckBox.OnClick := @UseAdvancedCheckBoxClick;

  // Push the auto-created prompt labels and edits below the checkbox.
  FirstTop := UseAdvancedCheckBox.Top + UseAdvancedCheckBox.Height + ScaleY(16);
  for I := 0 to 1 do
  begin
    AdvancedPage.PromptLabels[I].Top := FirstTop;
    AdvancedPage.Edits[I].Top := FirstTop + AdvancedPage.PromptLabels[I].Height + ScaleY(4);
    AdvancedPage.Buttons[I].Top := AdvancedPage.Edits[I].Top;
    FirstTop := AdvancedPage.Edits[I].Top + AdvancedPage.Edits[I].Height + ScaleY(20);
  end;

  RefreshAdvancedEnable();
end;

function GetEffectiveConfigDir(): String;
begin
  // CmdLineConfigDir 永远优先（CI / 自动化注入）。
  if CmdLineConfigDir <> '' then
  begin
    Result := CmdLineConfigDir;
    Exit;
  end;
  // default profile：锚定 BlueCode 原生路径 %USERPROFILE%\.config\bluecode。
  // 不读 AdvancedPage、不读 PreferredDrive——default 模式的语义就是"用 BlueCode 标准路径"。
  if SelectedProfileIsDefault() then
  begin
    Result := AddBackslash(GetEnv('USERPROFILE')) + '.config\bluecode';
    Exit;
  end;
  // isolated profile：沿用 v1.2.x 现有逻辑（高级勾选 > PreferredDrive > {app} 兜底）。
  if Assigned(UseAdvancedCheckBox) and UseAdvancedCheckBox.Checked then
    Result := AdvancedPage.Values[0]
  else if PreferredDrive <> '' then
    Result := PreferredDrive + '\mitc-bluecode\.config\bluecode'
  else
    Result := ExpandConstant('{app}\config\bluecode');
end;

function GetEffectiveDataRoot(): String;
begin
  if CmdLineDataRoot <> '' then
  begin
    Result := CmdLineDataRoot;
    Exit;
  end;
  if SelectedProfileIsDefault() then
  begin
    Result := AddBackslash(GetEnv('USERPROFILE')) + '.bluecode-env';
    Exit;
  end;
  if Assigned(UseAdvancedCheckBox) and UseAdvancedCheckBox.Checked then
    Result := AdvancedPage.Values[1]
  else if PreferredDrive <> '' then
    Result := PreferredDrive + '\mitc-bluecode\.bluecode-env'
  else
    Result := ExpandConstant('{app}\data');
end;

// 静默安装兜底：NextButtonClick 在 WizardSilent 下不会逐页触发，
// 由 PrepareToInstall 再校验一次禁 C 盘策略；非空字符串会被 Inno 当成错误并中止安装。
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  C, D: String;
begin
  Result := '';
  if HubAction <> 'install' then Exit;

  // default profile：放开 C 盘禁令——BlueCode 原生路径就在 %USERPROFILE%（C 盘）下，
  // 这是模式语义本身的诉求；环境变量走 first-write-wins 也不会覆盖用户既有配置。
  if SelectedProfileIsDefault() then Exit;

  // isolated profile：沿用 v1.2.x C 盘禁令（强制非 C 盘，确保隔离与配置一致性）。
  if PreferredDrive = '' then
  begin
    Result := '未检测到非 C 盘的固定磁盘。隔离路径模式要求 configDir 与 dataRoot' + #13#10 +
              '必须位于非 C 盘，无法继续安装。请挂载或新增非 C 分区后重试，或在 Hub 页改选"默认路径模式"。';
    Exit;
  end;

  C := Trim(GetEffectiveConfigDir());
  D := Trim(GetEffectiveDataRoot());
  if IsCDrivePath(C) then
  begin
    Result := '隔离路径模式下 configDir 不能位于 C 盘：' + C;
    Exit;
  end;
  if IsCDrivePath(D) then
  begin
    Result := '隔离路径模式下 dataRoot 不能位于 C 盘：' + D;
    Exit;
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  C, D: String;
  CrossModeStdoutHint: String;
begin
  Result := True;

  // ===== Hub 页：固化 HubAction =====
  if Assigned(HubPage) and (CurPageID = HubPage.ID) then
  begin
    if HubInstallRadio.Checked then
      HubAction := 'install'
    else if HubRollbackRadio.Checked then
    begin
      if not IsAlreadyInstalled then
      begin
        MsgBox('尚未检测到 BlueCode 集成环境，"回滚"不可用。请先选择"安装/修复"。',
               mbError, MB_OK);
        Result := False;
        Exit;
      end;
      HubAction := 'rollback';
    end
    else if HubUninstallRadio.Checked then
    begin
      if not IsAlreadyInstalled then
      begin
        MsgBox('尚未检测到 BlueCode 集成环境，"完全卸载"不可用。请先选择"安装/修复"。',
               mbError, MB_OK);
        Result := False;
        Exit;
      end;
      // 与控制面板"卸载"保持等价的二次确认；明示"会保留"清单 + 路径边界，
      // 避免用户误以为"裸 BlueCode 默认路径下的资产也保留"或反之。
      if MsgBox('确认要完全卸载 BlueCode 集成环境吗？' + #13#10 + #13#10 +
                '会删除（位于 mitc-bluecode 安装/数据目录下）：' + #13#10 +
                '  · 托管的插件、Skill、运行时（dataRoot 整目录）' + #13#10 +
                '  · bluecode.json 中我们登记的 plugin 项（仅这一字段，文件本身保留）' + #13#10 +
                '  · 用户级环境变量恢复到首装前' + #13#10 + #13#10 +
                '会保留（位于 mitc-bluecode 配置目录 configDir 下）：' + #13#10 +
                '  · BlueCode 会话历史、插件 memory 等用户态数据' + #13#10 +
                '  · 你导入的 Skill、自定义 agent' + #13#10 +
                '  · bluecode.json（agent 段等保留）、oh-my-openagent.json' + #13#10 + #13#10 +
                '注：上述保留内容只在重装 mitc-bluecode 并指向同一 configDir 时才会被自动复用；' + #13#10 +
                '若改用裸 BlueCode（默认路径 %USERPROFILE%\.config\bluecode\）则看不到。',
                mbConfirmation, MB_YESNO or MB_DEFBUTTON2) <> IDYES then
      begin
        Result := False;
        Exit;
      end;
      HubAction := 'uninstall';
    end;
    Exit;
  end;

  // ===== Profile 页：仅安装/修复分支选择模式，并在这里处理跨模式自动卸载 =====
  if Assigned(ProfilePage) and (CurPageID = ProfilePage.ID) and (HubAction = 'install') then
  begin
    // 跨模式自动引导：已装 profile 与目标 profile 不一致时弹 confirm，
    // 同意则就地调 ExecUninstallAction(IsCrossMode=True) 跑完整卸载（含
    // mitc-bluecode-env.exe 内部的 default/isolated 分支卸载、ARP 清理、
    // InstalledDir 清理），卸载完成后让流程自然进入 install 分支重装。
    // 拒绝则留在 Profile 页。
    //
    // 与"Hub 完全卸载"的关键差异（IsCrossMode 语义）：跨模式只是为了让新模式
    // 重装能干净接管，残留几个文件（mitc-bluecode-env.exe 自身、setup log、
    // 被 Windows 句柄延迟释放的日志）不应该把用户压回 Profile 页——只看
    // ToolOk（mitc-bluecode-env.exe uninstall 是否退出 0）；ToolOk 都失败才
    // 弹"是否仍要继续"的明确二次确认。
    if IsAlreadyInstalled and (ExistingInstallProfile <> '')
       and (ExistingInstallProfile <> GetSelectedProfile()) then
    begin
      if MsgBox(
        '检测到已装 BlueCode 集成环境的安装模式与本次选择不同：' + #13#10 + #13#10 +
        '  · 已装模式：' + ExistingInstallProfile + #13#10 +
        '  · 本次模式：' + GetSelectedProfile() + #13#10 + #13#10 +
        '继续操作前需要先卸载现有安装。' + #13#10 +
        '是否自动执行卸载然后继续安装？',
        mbConfirmation, MB_YESNO or MB_DEFBUTTON2) <> IDYES then
      begin
        Result := False;
        Exit;
      end;
      // 整段跨模式分支统一兜底：任何漏网的 ExpandConstant('{app}')、注册表权限不足、
      // 文件被独占等异常如果未捕获，Inno 会直接弹英文 Runtime error 砸到用户脸上。
      // 这里把异常完整记到 install log，再用业务语义的 MsgBox 让用户决定继续与否。
      //
      // 进度页生命周期：
      //   · CreateOutputProgressPage / Show 在 try 之前一次创建，挂到 CrossModeProgressPage
      //     全局变量，ExecUninstallAction 内部会读这个变量决定走"异步 cmd + 轮询 log"路径。
      //   · 不论成功 / ToolOk=False / 异常，都用 try/finally 保证 Hide + 置 nil，
      //     避免错误 MsgBox 被半透明进度页悬浮压住、看不清。
      //   · 阶段 4（DetectInstallation + SetInitialProfileSelection）放在调用 ExecUninstallAction
      //     之后，由本分支自己驱动进度从 80 → 90 → 100；ExecUninstallAction 内只负责阶段 1-3。
      CrossModeProgressPage := CreateOutputProgressPage(
        '正在卸载现有安装',
        '切换安装模式需要先卸载当前安装，请稍候…');
      CrossModeProgressPage.SetText('准备卸载…', '');
      CrossModeProgressPage.SetProgress(0, 100);
      CrossModeProgressPage.Show;
      try
        WizardForm.Update;
      except
      end;
      try
        try
          Log('[cross-mode] auto-uninstall begin (existing=' + ExistingInstallProfile +
              ', target=' + GetSelectedProfile() + ')');
          if not ExecUninstallAction(True) then
          begin
            // 走到这里意味着 ToolOk = False（mitc-bluecode-env.exe uninstall 非 0 退出
            // 或根本起不来），不再是单纯的"残留几个文件"。先 Hide 进度页避免 MsgBox 被
            // 它压住，然后给用户明确的二次确认。
            Log('[cross-mode] auto-uninstall reported ToolOk=False');
            CrossModeProgressPage.Hide;
            // 把子进程 stdout 持久化路径也展示给用户，便于截图反馈到维护者；
            // LastCrossModeStdoutPath 在 PersistAndLogStdoutOnFailure 里被赋值，
            // 失败但 stdout 缺失（极少数情况）时回退到提示 setup 日志路径。
            CrossModeStdoutHint := LastCrossModeStdoutPath;
            if CrossModeStdoutHint = '' then
              CrossModeStdoutHint := '(未生成)';
            if MsgBox(
              '自动卸载未完成：mitc-bluecode-env.exe 卸载返回失败。' + #13#10 + #13#10 +
              '是否仍要继续安装？（不推荐）' + #13#10 + #13#10 +
              '诊断信息：' + #13#10 +
              '  · 卸载子进程输出：' + CrossModeStdoutHint + #13#10 +
              '  · 安装器日志：' + ExpandConstant('{log}') + #13#10 + #13#10 +
              '建议先把上面两份文件发给维护者排查后再决定是否继续。',
              mbConfirmation, MB_YESNO or MB_DEFBUTTON2) <> IDYES then
            begin
              Log('[cross-mode] user chose to stay on Profile page after ToolOk failure');
              Result := False;
              Exit;
            end;
            Log('[cross-mode] user chose to continue install despite ToolOk failure');
            // 用户强行继续：刷新检测态，让 install 分支自我修复；
            // 用 PreserveUserSelection=True 保住用户已经手动选的 radio。
            DetectInstallation();
            SetInitialProfileSelection(True);
            Exit;
          end;
          Log('[cross-mode] auto-uninstall done');
          // 阶段 4：刷新检测态（DetectInstallation + SetInitialProfileSelection）。
          // 关键：用 PreserveUserSelection=True，否则 DetectInstallation 把
          // ExistingInstallProfile 清空后，SetInitialProfileSelection 会按
          // env / 平台默认重置 radio，覆盖用户刚才手动选好的目标 profile。
          UpdateCrossModeProgress(90, '刷新检测态…');
          DetectInstallation();
          SetInitialProfileSelection(True);
          UpdateCrossModeProgress(100, '完成');
          // 多停一拍，避免 100% 一闪而过、用户来不及看到完成态。
          Sleep(200);
        except
          Log('[cross-mode] NextButtonClick raised: ' + GetExceptionMessage);
          // 异常路径：先 Hide 进度页，再弹错误确认框。
          if Assigned(CrossModeProgressPage) then
            CrossModeProgressPage.Hide;
          if MsgBox(
            '跨模式自动卸载过程中发生异常。' + #13#10 + #13#10 +
            '是否仍要继续安装？（不推荐）' + #13#10 + #13#10 +
            '继续后安装路径会尝试自我修复；建议先把同目录下 setup 日志（' +
            ExpandConstant('{log}') + '）发给维护者排查。',
            mbError, MB_YESNO or MB_DEFBUTTON2) <> IDYES then
          begin
            Result := False;
            Exit;
          end;
          // 异常后用户强行继续：尽力刷新一次检测态（再失败也吞掉，已经走到 fallback 路径）。
          try
            DetectInstallation();
            SetInitialProfileSelection(True);
          except
            Log('[cross-mode] post-exception refresh raised: ' + GetExceptionMessage);
          end;
        end;
      finally
        // try/finally 兜底：进度页一定要 Hide + 置 nil，让 ExecUninstallAction 下一次
        // 被 Hub "完全卸载"路径调用时不会误用这条已经废弃的引用。
        if Assigned(CrossModeProgressPage) then
        begin
          CrossModeProgressPage.Hide;
          CrossModeProgressPage := nil;
        end;
      end;
    end;
    Exit;
  end;

  // ===== Detect 页：仅 C 盘机器硬阻断 install（仅 isolated 模式）=====
  // default 模式下 BlueCode 原生路径就在 %USERPROFILE% 下，C 盘禁令不适用。
  if Assigned(DetectPage) and (CurPageID = DetectPage.ID)
     and (HubAction = 'install') and (not SelectedProfileIsDefault()) and (PreferredDrive = '') then
  begin
    MsgBox('未检测到非 C 盘的固定磁盘。' + #13#10 + #13#10 +
           '隔离路径模式要求 BlueCode 的 configDir 与 dataRoot 必须位于非 C 盘。' + #13#10 +
           '安装无法继续。请挂载或新增非 C 分区后重试，或在 Hub 页改选"默认路径模式"。', mbError, MB_OK);
    Result := False;
    Exit;
  end;

  // ===== wpSelectDir：{app} 也禁 C 盘（仅 isolated 模式）=====
  // default 模式下安装目录可以在 C 盘（与 BlueCode 原生路径模式整体一致）。
  if (CurPageID = wpSelectDir) and (HubAction = 'install') and (not SelectedProfileIsDefault()) then
  begin
    if IsCDrivePath(WizardForm.DirEdit.Text) then
    begin
      if PreferredDrive <> '' then
        MsgBox('隔离路径模式下安装目录不能位于 C 盘（系统盘）。' + #13#10 + #13#10 +
               '请改到其他盘符，例如：' + PreferredDrive + '\mitc-bluecode\.bluecode-manager' + #13#10 +
               '当前值：' + WizardForm.DirEdit.Text,
               mbError, MB_OK)
      else
        MsgBox('隔离路径模式下安装目录不能位于 C 盘，但本机未检测到其他固定盘符。' + #13#10 +
               '请挂载或新增非 C 分区后重试，或回 Hub 页改选"默认路径模式"。' + #13#10 +
               '当前值：' + WizardForm.DirEdit.Text,
               mbError, MB_OK);
      Result := False;
      Exit;
    end;
  end;

  if Assigned(ImportPage) and (CurPageID = ImportPage.ID) and (HubAction = 'install') then
  begin
    if not ConfirmUncheckedSkillRemovals() then
    begin
      Result := False;
      Exit;
    end;
  end;

  // ImportMcpPage 上 Plugin 是纯展示，不需要二次确认；MCP 取消勾选时也只是不写入 manifest，
  // 不涉及破坏性操作，因此本页 NextButton 无额外校验逻辑。

  // ===== AdvancedPage：仅 isolated 模式做"非空 / 不重复 / 非 C 盘"校验 =====
  // default 模式下 AdvancedPage 已被 ShouldSkipPage 跳过，理论上不会走到这里；
  // 这里加一道保险：即便走到，也直接放行（GetEffective* 在 default 模式下返回固定值）。
  if not Assigned(AdvancedPage) then Exit;
  if CurPageID <> AdvancedPage.ID then Exit;
  if SelectedProfileIsDefault() then Exit;

  // 生效值由 GetEffective* 决定（命令行 > 高级勾选值 > PreferredDrive 默认 > {app} 兜底）。
  // 这里统一对生效值校验，避免"用户不勾选高级 → 回落到 C 盘"的漏洞。
  C := Trim(GetEffectiveConfigDir());
  D := Trim(GetEffectiveDataRoot());
  if (C = '') or (D = '') then
  begin
    MsgBox('请填写配置目录和数据目录。', mbError, MB_OK);
    Result := False;
    Exit;
  end;
  if SameText(C, D) then
  begin
    MsgBox('配置目录与数据目录不能相同。', mbError, MB_OK);
    Result := False;
    Exit;
  end;
  if IsCDrivePath(C) then
  begin
    MsgBox('configDir 不能位于 C 盘，请改到其他盘符。' + #13#10 +
           '当前值：' + C, mbError, MB_OK);
    Result := False;
    Exit;
  end;
  if IsCDrivePath(D) then
  begin
    MsgBox('dataRoot 不能位于 C 盘，请改到其他盘符。' + #13#10 +
           '当前值：' + D, mbError, MB_OK);
    Result := False;
    Exit;
  end;
end;

// ============================================================================
// wpReady 准备页摘要：把自定义页（Profile / Preinstall Plugins / Preinstall
// Skills / Import Existing）上的用户勾选拼进准备页。Inno 默认的 MemoComponentsInfo
// 只能看到 [Components] 段那一项"BlueCode 核心环境（必选）"，对自定义页选择一
// 无所知，导致用户在最后一步看不到自己即将装的插件 / Skill / 要迁移的 native
// skill / 要保留的 managed skill / agents / MCP。
// ============================================================================
function ReadyMemoFormatCheckListSection(const Title, Space, NewLine: String;
  List: TNewCheckListBox; DisplayNames: TStringList): String;
var
  I, Total: Integer;
  Body, Caption: String;
begin
  Result := '';
  if (not Assigned(List)) or (not Assigned(DisplayNames)) then Exit;
  Body := '';
  Total := 0;
  for I := 0 to List.Items.Count - 1 do
  begin
    if List.Checked[I] then
    begin
      Inc(Total);
      if I < DisplayNames.Count then
        Caption := DisplayNames[I]
      else
        Caption := List.Items[I];
      Body := Body + Space + Space + '• ' + Caption + NewLine;
    end;
  end;
  if Total = 0 then
    Body := Space + Space + '（未选择任何项）' + NewLine;
  Result := Space + Title + '（' + IntToStr(Total) + ' 项）：' + NewLine + Body;
end;

function ReadyMemoFormatImportListSection(const Label_, Space, NewLine: String;
  List: TNewCheckListBox; Entries: TStringList): String;
var
  I, N: Integer;
  Body, Line, Name: String;
begin
  Body := '';
  N := 0;
  if Assigned(List) and Assigned(Entries) then
  begin
    for I := 0 to Entries.Count - 1 do
    begin
      if (I < List.Items.Count) and List.Checked[I] then
      begin
        Inc(N);
        Line := Entries[I];
        Name := PopField(Line);
        Body := Body + Space + Space + Space + '• ' + Name + NewLine;
      end;
    end;
  end;
  Result := Space + Space + '· ' + Label_ + '：' + IntToStr(N) + ' 项' + NewLine + Body;
end;

function ReadyMemoBuildProfileSection(const Space, NewLine: String): String;
var
  Profile, Caption: String;
begin
  Profile := GetSelectedProfile();
  if Profile = 'default' then
    Caption := '默认路径模式（default）—— 使用 BlueCode 原生 ~\.config\bluecode'
  else
    Caption := '隔离路径模式（isolated）—— 配置/数据放在独立目录，与原生 BlueCode 互不打扰';
  Result := Space + '安装模式：' + NewLine + Space + Space + Caption + NewLine;
end;

function ReadyMemoBuildImportSection(const Space, NewLine: String): String;
var
  S: String;
begin
  Result := '';
  // default 模式下 ShouldSkipPage 会跳过 ImportPage / ImportMcpPage（line 4294 注释），
  // 用户根本没机会勾选任何东西。ImportExistingCheckBox.Checked 默认为 True 只是初始
  // 控件状态，这里如果照常显示"已启用 / 0 项"会让用户以为本次安装会跑导入流程，
  // 实际上 SaveImportManifest 不会写、init 也不会读，对用户是误导。直接换成
  // 一行说明，把"为什么默认模式没有导入"讲清楚。
  if SelectedProfileIsDefault() then
  begin
    Result := Space + '导入历史 BlueCode 资源：默认模式下不参与（configDir 与 BlueCode 原生路径同源，不做迁移）' + NewLine;
    Exit;
  end;
  if (not Assigned(ImportExistingCheckBox)) or (not ImportExistingCheckBox.Checked) then
  begin
    Result := Space + '导入历史 BlueCode 资源：未启用' + NewLine;
    Exit;
  end;
  S := Space + '导入历史 BlueCode 资源：已启用' + NewLine;
  S := S + ReadyMemoFormatImportListSection('原生/自动加载 skills（勾选=迁移，不删源目录）',
                                            Space, NewLine, ImportSkillList, ImportSkillEntries);
  S := S + ReadyMemoFormatImportListSection('隔离路径 skills（取消勾选=删除该目录）',
                                            Space, NewLine, ImportManagedSkillList, ImportManagedSkillEntries);
  S := S + ReadyMemoFormatImportListSection('Agents（保留）',
                                            Space, NewLine, ImportAgentList, ImportAgentEntries);
  S := S + ReadyMemoFormatImportListSection('MCP 服务（保留）',
                                            Space, NewLine, ImportMcpList, ImportMcpEntries);
  Result := S;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo,
  MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  S: String;
begin
  // 保留 Inno 默认提供的 Dir/Type/Components 段（目标位置、安装类型、必选核心组件），
  // 紧接着追加我们自己的预装与导入选择段。Group / Tasks 段当前未使用，但保留拼接
  // 让以后加 [Tasks] 段时不需要再改这里。
  S := '';
  if MemoDirInfo <> '' then S := S + MemoDirInfo + NewLine + NewLine;
  if MemoTypeInfo <> '' then S := S + MemoTypeInfo + NewLine + NewLine;
  if MemoComponentsInfo <> '' then S := S + MemoComponentsInfo + NewLine + NewLine;

  // 安装模式紧跟在组件之后、预装清单之前——这条最关键，default vs isolated
  // 决定了 ImportPage 是否出现、AdvancedPage 是否出现、configDir/dataRoot 是否
  // 落到隔离目录。用户一眼能看到选了哪个 profile，避免下面"导入未参与"被误读
  // 成 bug。
  S := S + ReadyMemoBuildProfileSection(Space, NewLine) + NewLine;

  S := S + ReadyMemoFormatCheckListSection('预装插件', Space, NewLine,
                                           PreinstallPluginList, PreinstallPluginDisplayNames) + NewLine;
  S := S + ReadyMemoFormatCheckListSection('预装 Skills', Space, NewLine,
                                           PreinstallSkillList, PreinstallSkillDisplayNames) + NewLine;
  S := S + ReadyMemoBuildImportSection(Space, NewLine) + NewLine;

  if MemoGroupInfo <> '' then S := S + MemoGroupInfo + NewLine + NewLine;
  if MemoTasksInfo <> '' then S := S + MemoTasksInfo + NewLine + NewLine;

  Result := S;
end;

// rollback / uninstall 分支跳过所有"安装专用"页（License / Detect / Components /
// Advanced / Ready）；install 分支跳过 DonePage；rollback/uninstall 跳过 wpFinished。
function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;

  // 静默安装：跳过 Hub，强制走 install 分支（CI 兼容）
  if Assigned(HubPage) and (PageID = HubPage.ID) and WizardSilent then
  begin
    HubAction := 'install';
    Result := True;
    Exit;
  end;
  if Assigned(ProfilePage) and (PageID = ProfilePage.ID) and WizardSilent then
  begin
    HubAction := 'install';
    Result := True;
    Exit;
  end;
  if Assigned(PreinstallPluginPage) and (PageID = PreinstallPluginPage.ID) and WizardSilent then
  begin
    HubAction := 'install';
    Result := True;
    Exit;
  end;
  if Assigned(PreinstallSkillPage) and (PageID = PreinstallSkillPage.ID) and WizardSilent then
  begin
    HubAction := 'install';
    Result := True;
    Exit;
  end;

  // 组件页现在只剩固定 core；plugin / skill 已拆到专属选择页，这里没有可操作项。
  if (HubAction = 'install') and (PageID = wpSelectComponents) then
  begin
    Result := True;
    Exit;
  end;

  // 安装模式页只服务 install 分支；回滚/卸载沿用已有安装记录中的 profile。
  if Assigned(ProfilePage) and (PageID = ProfilePage.ID) and (HubAction <> 'install') then
  begin
    Result := True;
    Exit;
  end;

  // default profile：不允许用户改 configDir/dataRoot（这是模式语义本身的诉求），
  // 整个 AdvancedPage 没有意义，直接跳过。
  if (HubAction = 'install') and SelectedProfileIsDefault()
     and Assigned(AdvancedPage) and (PageID = AdvancedPage.ID) then
  begin
    Result := True;
    Exit;
  end;

  // default profile：configDir 即 BlueCode 原生路径，扫到的"已有配置"本身就属于
  // BlueCode 自己，让 mitc 把它们当作迁移源回写到同一目录会破坏最小侵入语义。
  // 直接跳过 ImportPage / ImportMcpPage；RunInit 中也会一并跳过 SaveImportManifest。
  // 同理，default profile 下 {app} 路径也不需要用户手动选，直接用默认值。
  if (HubAction = 'install') and SelectedProfileIsDefault() then
  begin
    if (PageID = wpSelectDir) then
    begin
      Result := True;
      Exit;
    end;
    if Assigned(ImportPage) and (PageID = ImportPage.ID) then
    begin
      Result := True;
      Exit;
    end;
    if Assigned(ImportMcpPage) and (PageID = ImportMcpPage.ID) then
    begin
      Result := True;
      Exit;
    end;
  end;

  if HubAction <> 'install' then
  begin
    if Assigned(DetectPage) and (PageID = DetectPage.ID) then
    begin
      Result := True;
      Exit;
    end;
    if (PageID = wpLicense) or (PageID = wpInfoBefore) or (PageID = wpUserInfo)
       or (PageID = wpSelectDir) or (PageID = wpSelectComponents)
       or (PageID = wpSelectTasks) or (PageID = wpReady) then
    begin
      Result := True;
      Exit;
    end;
    if Assigned(AdvancedPage) and (PageID = AdvancedPage.ID) then
    begin
      Result := True;
      Exit;
    end;
    if Assigned(PreinstallPluginPage) and (PageID = PreinstallPluginPage.ID) then
    begin
      Result := True;
      Exit;
    end;
    if Assigned(PreinstallSkillPage) and (PageID = PreinstallSkillPage.ID) then
    begin
      Result := True;
      Exit;
    end;
    if Assigned(ImportPage) and (PageID = ImportPage.ID) then
    begin
      Result := True;
      Exit;
    end;
    if Assigned(ImportMcpPage) and (PageID = ImportMcpPage.ID) then
    begin
      Result := True;
      Exit;
    end;
    if PageID = wpFinished then
    begin
      Result := True;
      Exit;
    end;
  end
  else
  begin
    // install 分支不需要 DonePage（用 Inno 的 wpFinished）
    if Assigned(DonePage) and (PageID = DonePage.ID) then
    begin
      Result := True;
      Exit;
    end;
  end;
end;

// 切换到 Hub / Done 页时刷新动态文案 / 控件状态。
procedure CurPageChanged(CurPageID: Integer);
begin
  if Assigned(HubPage) and (CurPageID = HubPage.ID) then
  begin
    HubRollbackRadio.Enabled  := IsAlreadyInstalled;
    HubUninstallRadio.Enabled := IsAlreadyInstalled;
    HubRollbackDesc.Enabled   := IsAlreadyInstalled;
    HubUninstallDesc.Enabled  := IsAlreadyInstalled;
    if IsAlreadyInstalled then
      HubHintLabel.Caption := '已检测到 BlueCode 集成环境，三个动作均可用。'
    else
      HubHintLabel.Caption := '未检测到已安装的 BlueCode 集成环境，仅"安装/修复"可用。';
  end;

  if Assigned(DonePage) and (CurPageID = DonePage.ID) then
  begin
    if HubAction = 'rollback' then
      DoneMemo.Text :=
        '回滚已完成。' + #13#10 + #13#10 +
        '已恢复：' + #13#10 +
        '  · 用户级的 5 个环境变量（XDG_*、OPENCODE_CONFIG_DIR、' + #13#10 +
        '    BLUECODE_CONFIG_DIR、BLUECODE_ENV_HOME）与本工具补齐的 HOME' + #13#10 +
        '  · 用户 PATH（移除 mitc-bluecode 启动 shim）' + #13#10 + #13#10 +
        '已保留：' + #13#10 +
        '  · 所有托管插件、Skill、运行时数据（位于 dataRoot）' + #13#10 + #13#10 +
        '后续如想再次启用接管：' + #13#10 +
        '  · 重新运行本安装包，或安装目录下的 mitc-bluecode-env-manager.exe → 选「安装/修复」' + #13#10 + #13#10 +
        '提示：请打开新终端使环境变量变化对所有进程生效。'
    else if HubAction = 'uninstall' then
      DoneMemo.Text :=
        '卸载已完成。' + #13#10 + #13#10 +
        '已移除（位于 mitc-bluecode 安装/数据目录下）：' + #13#10 +
        '  · 托管的插件、Skill、运行时（dataRoot 整目录）' + #13#10 +
        '  · bluecode.json 中我们登记的 plugin 项（仅这一字段，文件本身保留）' + #13#10 +
        '  · mitc-bluecode 启动 shim' + #13#10 + #13#10 +
        '已恢复：' + #13#10 +
        '  · 用户级的 5 个环境变量与本工具补齐的 HOME 到首装前的状态' + #13#10 +
        '  · 用户 PATH 到首装前的状态' + #13#10 + #13#10 +
        '已保留（位于 mitc-bluecode 配置目录 configDir 下）：' + #13#10 +
        '  · BlueCode 会话历史、插件 memory 等用户态数据' + #13#10 +
        '  · 你导入的 Skill、自定义 agent' + #13#10 +
        '  · bluecode.json（agent 段等保留）、oh-my-openagent.json' + #13#10 + #13#10 +
        '复用规则：' + #13#10 +
        '  · 重装 mitc-bluecode 并指向同一 configDir 时，上述保留内容自动可用；' + #13#10 +
        '  · 改用裸 BlueCode（默认路径 %USERPROFILE%\.config\bluecode\）则看不到，' + #13#10 +
        '    那条路径下的资产 mitc-bluecode 全程未触碰，原样保留。' + #13#10 + #13#10 +
        '提示：' + #13#10 +
        '  · 请打开新终端使环境变量变化对所有进程生效。' + #13#10 +
        '  · dataRoot 中如有文件被进程占用未清理干净的残留（如 runtimes\node\），' + #13#10 +
        '    可在所有 BlueCode 相关进程退出后手动删除。' + #13#10 +
        '  · 如需彻底删除上述"保留"内容，请手动清理 configDir 目录。';

    // DonePage 是结束页：把"上一步""取消"隐藏，"下一步"改为"关闭"
    WizardForm.BackButton.Visible := False;
    WizardForm.CancelButton.Visible := False;
    WizardForm.NextButton.Caption := '关闭';
  end;
end;

procedure SaveInstallConfig();
var
  IniPath: String;
begin
  IniPath := ExpandConstant('{app}\install-config.ini');
  SetIniString('paths', 'configDir', GetEffectiveConfigDir(), IniPath);
  SetIniString('paths', 'dataRoot',  GetEffectiveDataRoot(), IniPath);
  // profile 必须随 ini 落盘，卸载/回滚分支无法重新走 Hub 选模式，依赖这条记录
  // 决定 mitc-bluecode-env.exe 的 --profile 实参，避免 default install 被错走
  // isolated 卸载分支误删 ~/.config/bluecode 等用户级路径。
  SetIniString('paths', 'profile',   GetSelectedProfile(), IniPath);
end;

// 解析"已装实例的 profile"，三个卸载/回滚链路共用：
//   1) install-config.ini 中的 paths/profile 字段（v1.3.x 以上首装时会写入）
//   2) ~/.mitc-bluecode-install.json 中的 profile 字段（CLI 写入的 install index）
//   3) 以上都缺失 → legacy-inference: 推断为 isolated（v1.2.x 之前唯一形态）
// 返回值固定是 'isolated' 或 'default'，永远不为空，调用方可以无脑追加到 Args。
function ResolveExistingInstallProfile(IniPath: String): String;
var
  V: String;
begin
  Result := '';
  if FileExists(IniPath) then
  begin
    V := GetIniString('paths', 'profile', '', IniPath);
    if (V = 'isolated') or (V = 'default') then
    begin
      Result := V;
      Exit;
    end;
  end;
  V := ReadInstallIndexProfile();
  if (V = 'isolated') or (V = 'default') then
  begin
    Result := V;
    Exit;
  end;
  Result := 'isolated';
end;

procedure RunInit();
var
  ExePath, ConfigDir, DataRoot, Components, Args, LogHint: String;
  ProgLog, ExitMarker, RunnerLog, BatPath: String;
  ExitStr: AnsiString;
  BatLines: TArrayOfString;
  ResultCode: Integer;
  Ok: Boolean;
  LastShown, RawLine, Translated: String;
begin
  ExePath    := ExpandConstant('{app}\mitc-bluecode-env.exe');
  ConfigDir  := GetEffectiveConfigDir();
  DataRoot   := GetEffectiveDataRoot();
  Components := GetSelectedComponentsCsv();
  ProgLog    := ExpandConstant('{tmp}\bluecode-progress.log');
  ExitMarker := ExpandConstant('{tmp}\bluecode-exit.txt');
  RunnerLog  := ExpandConstant('{tmp}\bluecode-runner.log');
  BatPath    := ExpandConstant('{tmp}\bluecode-runner.cmd');

  DeleteFile(ProgLog);
  DeleteFile(ExitMarker);
  DeleteFile(RunnerLog);
  // default profile 下 ImportPage/ImportMcpPage 已被 ShouldSkipPage 跳过：
  // 此时 ImportSkillEntries / ImportAgentList 等都没被填充，但 ImportExistingCheckBox
  // 仍默认 Checked = True，照常调 SaveImportManifest 会写出一个 ENABLED=1 的空清单
  // 并把它通过 --import-manifest 传给 CLI，让 importExistingItems 在 BlueCode 原生
  // configDir 上空跑一圈，违背 default 模式"完全不接管原生路径"的语义。
  // 这里直接整体跳过 SaveImportManifest，ImportManifestPath 保持空串，后面拼 Args
  // 时也就不会追加 --import-manifest。
  if not SelectedProfileIsDefault() then
    SaveImportManifest();

  // --profile 必须显式传：CLI 端 cli.mjs 收到后会作为路径解析的权威决策；
  // 与 GUI 的"安装模式"区选择保持一致。
  Args := 'init --profile ' + GetSelectedProfile() + ' --data-root "' + DataRoot + '" --config-dir "' + ConfigDir + '"';
  if Components <> '' then
    Args := Args + ' --components "' + Components + '"';
  if ImportManifestPath <> '' then
    Args := Args + ' --import-manifest "' + ImportManifestPath + '"';
  Args := Args + ' --progress-format line --silent --progress-log "' + ProgLog + '"';
  Args := Args + ' --exit-marker "' + ExitMarker + '"';

  // 用 tmp .cmd 包裹 init。mitc-bluecode-env 正常路径会写 ExitMarker；
  // 若 exe 启动失败/秒退/在 JS finally 前崩溃，则由 .cmd 兜底写 ERRORLEVEL，
  // 避免 GUI 永久停在"正在准备 BlueCode 集成环境..."。
  SetArrayLength(BatLines, 4);
  BatLines[0] := '@echo off';
  BatLines[1] := '"' + ExePath + '" ' + Args + ' > "' + RunnerLog + '" 2>&1';
  BatLines[2] := 'set EXITCODE=%ERRORLEVEL%';
  BatLines[3] := 'if not exist "' + ExitMarker + '" > "' + ExitMarker + '" echo %EXITCODE%';
  SaveStringsToFile(BatPath, BatLines, False);

  ProgressPage := CreateOutputProgressPage(
    '安装 BlueCode 集成环境',
    '正在下载并安装运行时、插件与 Skills，首次约 5-10 分钟，请保持网络可达。');
  ProgressPage.Show();
  try
    ProgressPage.SetText('正在准备 BlueCode 集成环境...', '');
    ProgressPage.SetProgress(0, 0);

    Ok := Exec('cmd.exe', '/d /s /c "' + BatPath + '"', ExpandConstant('{tmp}'), SW_HIDE, ewNoWait, ResultCode);
    if not Ok then
    begin
      ProgressPage.Hide();
      MsgBox('启动 cmd.exe 失败：' + SysErrorMessage(ResultCode), mbError, MB_OK);
      Abort();
    end;

    LastShown := '';
    while not FileExists(ExitMarker) do
    begin
      Sleep(300);
      RawLine := ReadLastProgressLine(ProgLog);
      if (RawLine <> '') and (RawLine <> LastShown) then
      begin
        LastShown  := RawLine;
        Translated := TranslateProgressLine(RawLine);
        ProgressPage.SetText(Translated, RawLine);
      end;
    end;

    // 读取 mitc-bluecode-env 自写的退出码（单行 0 或 1）
    ResultCode := 1;
    if LoadStringFromFile(ExitMarker, ExitStr) then
      ResultCode := StrToIntDef(Trim(ExitStr), 1);
  finally
    ProgressPage.Hide();
  end;

  if ResultCode <> 0 then
  begin
    LogHint := AddBackslash(DataRoot) + 'reports\';
    MsgBox('BlueCode 环境初始化失败（退出码 ' + IntToStr(ResultCode) + '）。' + #13#10 + #13#10 +
           '常见原因：' + #13#10 +
           '  1. 网络不可达（需访问 nodejs.org / oven-sh / npm.vmic.xyz / mitc-skillhub.vmic.xyz / github.com）。' + #13#10 +
           '  2. 杀毒软件拦截了 node/bun/bluecode 执行。' + #13#10 +
           '  3. 已存在残留环境，请先用"卸载"再重装。' + #13#10 + #13#10 +
           '诊断日志：' + #13#10 +
           '  • 进度日志：' + ProgLog + #13#10 +
           '  • runner 日志：' + RunnerLog + #13#10 +
           '  • 安装报告目录：' + LogHint + #13#10 +
           '  • 详细 init log：' + LogHint + 'init-<timestamp>.log（最近一份）' + #13#10 + #13#10 +
           '提交反馈时请运行：mitc-bluecode-env.exe diag --output <桌面路径>\bluecode-diag.zip' + #13#10 +
           '把生成的 zip 一并发送，加快定位。', mbError, MB_OK);
    Abort();
  end;
end;

// rollback：调 {app}\mitc-bluecode-env.exe rollback --confirm
// 路径优先用 {app}\install-config.ini（首装时由 SaveInstallConfig 写入）；
// 找不到 ini 时回退到默认 {app}\config + {app}\data，mitc-bluecode-env 内部仍会
// 走 HKCU 环境变量解析兜底，行为与裸跑 rollback 等价。
procedure ExecRollbackAction();
var
  ExePath, IniPath, ConfigDir, DataRoot, Profile, Args: String;
  ResultCode: Integer;
  Ok: Boolean;
begin
  ExePath := ExpandConstant('{app}\mitc-bluecode-env.exe');
  if not FileExists(ExePath) then
  begin
    MsgBox('未找到 ' + ExePath + '，无法执行回滚。请先重新安装。', mbError, MB_OK);
    Abort();
  end;
  IniPath := ExpandConstant('{app}\install-config.ini');
  ConfigDir := '';
  DataRoot := '';
  if FileExists(IniPath) then
  begin
    ConfigDir := GetIniString('paths', 'configDir', '', IniPath);
    DataRoot  := GetIniString('paths', 'dataRoot',  '', IniPath);
  end;
  Profile := ResolveExistingInstallProfile(IniPath);
  Args := 'rollback --profile ' + Profile + ' --confirm';
  if DataRoot <> '' then
    Args := Args + ' --data-root "' + DataRoot + '"';
  if ConfigDir <> '' then
    Args := Args + ' --config-dir "' + ConfigDir + '"';
  Ok := Exec(ExePath, Args, ExpandConstant('{app}'),
             SW_HIDE, ewWaitUntilTerminated, ResultCode);
  if (not Ok) or (ResultCode <> 0) then
  begin
    MsgBox('回滚执行失败（退出码 ' + IntToStr(ResultCode) + '）。' + #13#10 +
           '可手工跑：mitc-bluecode-env.exe rollback --confirm 查看错误信息。',
           mbError, MB_OK);
    Abort();
  end;
end;

// 从 ARP 卸载注册表读取真正的已装目录，避免依赖 ExpandConstant('{app}')
// —— 当 Hub 选了"卸载"时 wpSelectDir 已被 ShouldSkipPage 跳过，{app} 不一定
// 指向用户当年自定义的已装位置（比如 G 盘）。
function ResolveInstalledAppDir(): String;
var
  ArpKey, V: String;
begin
  Result := '';
  // Inno Setup PascalScript 不支持局部 const，统一用 var 内联。
  // per-user 与 admin 两种安装模式的 ARP 子键路径其实一致，差别在 HKCU vs HKLM。
  // 末尾两个 `}` 是历史 AppId={{...}} 写法的真实落地结果，跟 DetectInstallation 保持一致。
  ArpKey := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{A8F41D0B-7E2F-4B1F-9F33-0BC6C0FE2F11}}_is1';

  if RegQueryStringValue(HKEY_CURRENT_USER, ArpKey, 'InstallLocation', V) and (Trim(V) <> '') then
    Result := V
  else if RegQueryStringValue(HKEY_CURRENT_USER, ArpKey, 'Inno Setup: App Path', V) and (Trim(V) <> '') then
    Result := V
  else if RegQueryStringValue(HKEY_LOCAL_MACHINE, ArpKey, 'InstallLocation', V) and (Trim(V) <> '') then
    Result := V
  else if RegQueryStringValue(HKEY_LOCAL_MACHINE, ArpKey, 'Inno Setup: App Path', V) and (Trim(V) <> '') then
    Result := V;
end;

// 在 {app} 尚未初始化（例如 Profile 页跨模式自动卸载）时，提供安装目录回退值。
// 优先读向导当前目录输入，避免任何 ExpandConstant('{app}') 调用。
function ResolveWizardAppDirFallback(): String;
begin
  Result := '';
  if Assigned(WizardForm) and Assigned(WizardForm.DirEdit) then
    Result := Trim(WizardForm.DirEdit.Text);
  if Result = '' then
    Result := Trim(WizardDirValue);
  if Result = '' then
  begin
    if PreferredDrive <> '' then
      Result := PreferredDrive + '\mitc-bluecode\.bluecode-manager'
    else
      Result := ExpandConstant('{autopf}\mitc-bluecode\.bluecode-manager');
  end;
end;

// 提供给 [Setup] DefaultDirName={code:GetDefaultAppDir} 的解析函数。
//
// 求值时机：向导表单初始化阶段，**早于 InitializeWizard**。这一时序坑曾经
// 导致 PreferredDrive 还是空串、{app} 默认回落到 C 盘——所以本函数必须
// 自给自足：先看 InitializeSetup 写入的全局值，仍为空时再就地重算一次，
// 把"PreferredDrive 还没赋值"的窗口期彻底兜住。
//
// 优先级（从高到低）：
//   1) ARP InstallLocation / Inno Setup: App Path（已装升级，必须复用旧位置，
//      否则会在新位置另起一份残留）
//   2) <Drive>\mitc-bluecode\.bluecode-manager（新装：与 dataRoot/configDir
//      共享同一 mitc-bluecode 父目录，Explorer 唯一可见的可发现入口）
//   3) {autopf}\mitc-bluecode\.bluecode-manager 兜底（仅 C 盘机器；
//      NextButtonClick + 首页 Detect 已经会硬阻断 install 走到这里）
//
// 三个目录角色对照表（统一收编到 <Drive>\mitc-bluecode\ 下）：
//   mitc-bluecode\.bluecode-manager\ = {app}     本工具自身（CLI + registry + recipes）
//   mitc-bluecode\.bluecode-env\     = dataRoot  运行时数据
//   mitc-bluecode\.config\bluecode\  = configDir BlueCode 配置
//
// 形参 Param 是 Inno {code:Func|Param} 的扩展位，本函数不需要，留空即可。
function GetDefaultAppDir(Param: String): String;
var
  Existing, Drive: String;
begin
  Existing := ResolveInstalledAppDir();
  if Existing <> '' then
  begin
    Result := Existing;
    Exit;
  end;
  Drive := PreferredDrive;
  if Drive = '' then
    Drive := PickPreferredNonSystemDrive();
  if Drive <> '' then
  begin
    Result := Drive + '\mitc-bluecode\.bluecode-manager';
    Exit;
  end;
  Result := ExpandConstant('{autopf}\mitc-bluecode\.bluecode-manager');
end;

// 在已装目录下逐个尝试 unins000.exe / unins001.exe / ... / unins099.exe，
// 找到最早存在的那个返回。重装时 Inno 会递增编号，要兼容这个语义。
function FindUninstaller(InstalledDir: String): String;
var
  Candidate: String;
  I: Integer;
begin
  Result := '';
  if InstalledDir = '' then Exit;
  for I := 0 to 99 do
  begin
    if I < 10 then
      Candidate := AddBackslash(InstalledDir) + 'unins00' + IntToStr(I) + '.exe'
    else
      Candidate := AddBackslash(InstalledDir) + 'unins0'  + IntToStr(I) + '.exe';
    if FileExists(Candidate) then
    begin
      Result := Candidate;
      Exit;
    end;
  end;
end;

// uninstall：自包含实现，不再依赖 unins00X.exe。
//
// 旧设计的致命缺陷（详见提交记录）：旧路径调 Exec(unins00X.exe, '/VERYSILENT')，
// Inno 的 unins 进程会 fork 到 %TEMP% 后 detach，父 setup 拿不到真实结束时机；
// 更糟的是当时 [Setup] 没加 Uninstallable={code:...}，每次走 Hub 卸载分支
// setup 都会重新写一份 unins00X.exe + ARP key（"越卸越脏"）。
//
// 新设计：
//   1) 取得已装目录 (ARP InstallLocation 或向导目录 fallback；不依赖 {app})
//   2) 读 install-config.ini 拿 dataRoot / configDir
//   3) 同步调 mitc-bluecode-env.exe uninstall ... --confirm --purge-data --silent
//      （mitc-bluecode-env.exe 是普通进程，ewWaitUntilTerminated 拿到的就是真实结束）
//      mitc-bluecode-env.exe 不在已装目录时，从 setup 内嵌资源抽出来调
//   4) 显式删 ARP key（HKCU + HKLM 双删，匹配真实键名末尾两个 `}}`）
//   5) 显式删已装目录里的所有分发包资产 + RemoveDir
//   6) 显式删 Start Menu 快捷方式目录
function ExecUninstallAction(IsCrossMode: Boolean): Boolean;
var
  InstalledDir, ExePath, TmpExe, IniPath, ConfigDir, DataRoot, Profile, Args: String;
  StartMenuDir: String;
  ResultCode: Integer;
  ArpKey: String;
  Residue: String;
  Idx: Integer;
  Names: array[0..9] of String;
  ToolOk: Boolean;
begin
  Result := False;
  ToolOk := True;
  Log('[uninstall] === ExecUninstallAction begin (HubAction=' + HubAction +
      ', IsCrossMode=' + IntToStr(Integer(IsCrossMode)) + ') ===');

  // 整段卸载流程统一兜底：跨模式自动卸载是从 NextButtonClick(ProfilePage) 触发的，
  // 此时 {app} / wizard 状态都还没初始化完，任何漏网的 ExpandConstant('{app}')、
  // 缺失文件、注册表权限不足等异常如果未捕获，Inno 会直接弹英文 Runtime error
  // 砸到用户脸上，且 setup 进程状态不可恢复。这里宁可吞回 False、把异常文本
  // 写进 install log，由调用方决定是停在 Profile 页还是 abort，避免裸弹框。
  // 注意：这里不要 swallow 异常细节，GetExceptionMessage 必须落到 log。
  try

  // ----- 1) 取得已装目录 -----
  // 入口处一次性解析出已装目录（ARP InstallLocation 优先；兜底从向导 DirEdit /
  // PreferredDrive 推），后续整段函数体复用 InstalledDir，不再调 ExpandConstant('{app}')，
  // 这样 ProfilePage 阶段（{app} 未初始化）也能安全跑完整个清理流程。
  InstalledDir := ResolveInstalledAppDir();
  if InstalledDir = '' then
    InstalledDir := ResolveWizardAppDirFallback();
  InstalledDir := AddBackslash(InstalledDir);
  InstalledDir := Copy(InstalledDir, 1, Length(InstalledDir) - 1);
  // 上面这两行是为了把 ARP InstallLocation 里可能存在的 trailing slash 标准化成无尾斜杠。
  Log('[uninstall] InstalledDir=' + InstalledDir);

  // ----- 2) 读 install-config.ini -----
  IniPath := AddBackslash(InstalledDir) + 'install-config.ini';
  ConfigDir := '';
  DataRoot := '';
  if FileExists(IniPath) then
  begin
    ConfigDir := GetIniString('paths', 'configDir', '', IniPath);
    DataRoot  := GetIniString('paths', 'dataRoot',  '', IniPath);
    Log('[uninstall] ini found: configDir=' + ConfigDir + '  dataRoot=' + DataRoot);
  end
  else
    Log('[uninstall] ini NOT found at ' + IniPath + ' (will rely on env-derived paths in mitc-bluecode-env.exe)');
  // profile 通过 ResolveExistingInstallProfile 拿，覆盖 ini 缺失字段（旧 GUI 没写）
  // 与 install index 缺字段（v1.2.x 之前）两种情况：default install 必须显式
  // 走 default 分支卸载，否则会触碰 ~/.config/bluecode 等共享路径。
  Profile := ResolveExistingInstallProfile(IniPath);
  Log('[uninstall] resolved profile=' + Profile);

  // ----- 3) 调 mitc-bluecode-env.exe uninstall（同步） -----
  ExePath := AddBackslash(InstalledDir) + 'mitc-bluecode-env.exe';
  if not FileExists(ExePath) then
  begin
    // mitc-bluecode-env.exe 不在已装目录（Uninstallable=no 分支下 [Files] 不复制；
    // 或之前的 setup 残留只剩 unins 文件）→ 用内嵌的兜底
    Log('[uninstall] mitc-bluecode-env.exe missing in InstalledDir, extracting embedded copy');
    ExtractTemporaryFile('mitc-bluecode-env-uninstall.exe');
    TmpExe := ExpandConstant('{tmp}\mitc-bluecode-env-uninstall.exe');
    if FileExists(TmpExe) then
      ExePath := TmpExe
    else
    begin
      ExePath := '';
      Log('[uninstall] embedded mitc-bluecode-env-uninstall.exe extraction FAILED, env-vars cleanup will be skipped');
      ToolOk := False;
    end;
  end;

  // 阶段 1 进度起点：仅当跨模式分支挂了 CrossModeProgressPage 时实际生效。
  UpdateCrossModeProgress(5, '正在执行卸载主流程（mitc-bluecode-env.exe uninstall）…');

  if ExePath <> '' then
  begin
    if (ConfigDir <> '') and (DataRoot <> '') then
      Args := 'uninstall --profile ' + Profile +
              ' --data-root "' + DataRoot + '" --config-dir "' + ConfigDir +
              '" --confirm --purge-data --silent'
    else
      // ini 缺失 → mitc-bluecode-env.exe 内部走 paths.mjs 默认逻辑（读 BLUECODE_ENV_HOME 等 env 推导）
      Args := 'uninstall --profile ' + Profile + ' --confirm --purge-data --silent';
    Log('[uninstall] Exec: "' + ExePath + '" ' + Args);
    ResultCode := -1;
    if Assigned(CrossModeProgressPage) then
    begin
      // 跨模式分支：异步 cmd 包裹 + .exit 哨兵 + 轮询 progress-log 细粒度刷新阶段 1 进度。
      // 进程退出后由 helper 写回 ResultCode；启动失败时 ToolOk=False。
      if RunUninstallToolAsyncWithProgress(ExePath, Args, DataRoot, ResultCode) then
      begin
        Log('[uninstall] mitc-bluecode-env.exe exited with code=' + IntToStr(ResultCode));
        if ResultCode <> 0 then
          ToolOk := False;
      end
      else
      begin
        Log('[uninstall] async helper failed to start cmd.exe; falling through with ToolOk=False');
        ToolOk := False;
      end;
    end
    else
    begin
      // 非跨模式（Hub 完全卸载 / ssPostInstall.uninstall 路径）：保持原同步行为，
      // 由 Inno 自带的 install progress 页给整体反馈，不需要自己开进度页。
      if Exec(ExePath, Args, '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
      begin
        Log('[uninstall] mitc-bluecode-env.exe exited with code=' + IntToStr(ResultCode));
        if ResultCode <> 0 then
          ToolOk := False;
      end
      else
      begin
        Log('[uninstall] Exec call FAILED to start (Win32 error). ResultCode=' + IntToStr(ResultCode));
        ToolOk := False;
      end;
    end;
    // 即便 mitc-bluecode-env.exe 失败也继续往下清 ARP / InstalledDir / Start Menu，
    // 否则一次失败会让残留无限累积。
  end;

  // 阶段 1 完成、阶段 2 开始：进度跳到 65%。
  UpdateCrossModeProgress(65, '清理 ARP 注册表项（HKCU + HKLM）…');

  // ----- 4) 显式删 ARP key（HKCU 优先；HKLM 兜底，无权限时静默失败） -----
  ArpKey := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{A8F41D0B-7E2F-4B1F-9F33-0BC6C0FE2F11}}_is1';
  Log('[uninstall] Deleting ARP key (HKCU): ' + ArpKey);
  if RegDeleteKeyIncludingSubkeys(HKEY_CURRENT_USER, ArpKey) then
    Log('[uninstall] HKCU ARP delete OK')
  else
    Log('[uninstall] HKCU ARP delete returned False (may not exist or no perm)');
  if RegDeleteKeyIncludingSubkeys(HKEY_LOCAL_MACHINE, ArpKey) then
    Log('[uninstall] HKLM ARP delete OK')
  else
    Log('[uninstall] HKLM ARP delete returned False (may not exist or no perm)');

  // 阶段 2 完成、阶段 3 开始：进度跳到 80%。
  UpdateCrossModeProgress(80, '清理安装目录与开始菜单残留…');

  // ----- 5) 显式删已装目录资产 -----
  // 只删本工具自己写过的文件 / 子目录，不递归 InstalledDir 全部内容（用户可能放了别的）。
  Names[0] := 'mitc-bluecode-env.exe';
  Names[1] := 'mitc-bluecode-env-manager.exe';
  Names[2] := 'install-config.ini';
  Names[3] := 'USER-GUIDE.md';
  Names[4] := 'unins000.exe';
  Names[5] := 'unins000.dat';
  Names[6] := 'unins001.exe';
  Names[7] := 'unins001.dat';
  Names[8] := 'bluecode-env.exe';
  Names[9] := 'bluecode-env-manager.exe';
  for Idx := 0 to 9 do
  begin
    if FileExists(AddBackslash(InstalledDir) + Names[Idx]) then
    begin
      if DeleteFile(AddBackslash(InstalledDir) + Names[Idx]) then
        Log('[uninstall] Deleted ' + Names[Idx])
      else
        Log('[uninstall] FAILED to delete ' + Names[Idx] + ' (likely in-use)');
    end;
  end;
  DelTree(AddBackslash(InstalledDir) + 'registry', True, True, True);
  DelTree(AddBackslash(InstalledDir) + 'recipes',  True, True, True);
  // InstalledDir 本身：只在空了之后删（RemoveDir 要求空目录）
  if RemoveDir(InstalledDir) then
    Log('[uninstall] Removed InstalledDir ' + InstalledDir)
  else
    Log('[uninstall] InstalledDir NOT removed (still contains files or in-use): ' + InstalledDir);

  // ----- 6) Start Menu 快捷方式目录 -----
  // {group} 在跨模式自动卸载阶段（ProfilePage NextButtonClick 触发，wizard 还没
  // 进入真正的 install 阶段）尚未初始化，直接 ExpandConstant 会抛 Inno 的
  // "An attempt was made to expand the 'group' constant before it was initialized"
  // 内部错误。Setup Log 2026-05-18 #009.txt 就栽在这里：mitc-bluecode-env.exe
  // exit=0、ARP/资产删除全 OK，但这行抛异常被外层 try/except 兜走，最后
  // Result:=False，跨模式弹"卸载返回失败"假阳性。
  //
  // 修法：包 try/except，未初始化或其他展开失败时静默跳过——跨模式自动卸载本来
  // 也还没新建任何 Start Menu 项；旧装的快捷方式由它自己的 unins000.exe / 本函数
  // 前面的资产删除负责。Hub 卸载路径（IsCrossMode=False）走的是 ssPostInstall 后，
  // {group} 已初始化，正常 expand 一定不会抛。
  StartMenuDir := '';
  try
    StartMenuDir := ExpandConstant('{group}');
  except
    Log('[uninstall] {group} not initialized yet (cross-mode auto-uninstall before install phase); skipping Start Menu cleanup');
    StartMenuDir := '';
  end;
  if (StartMenuDir <> '') and DirExists(StartMenuDir) then
  begin
    if DelTree(StartMenuDir, True, True, True) then
      Log('[uninstall] Removed Start Menu group: ' + StartMenuDir)
    else
      Log('[uninstall] FAILED to remove Start Menu group: ' + StartMenuDir);
  end;

  // ----- 7) 自检：把残留物列出来；如果还有，明确弹错（不再"假装成功"） -----
  Residue := '';
  if RegKeyExists(HKEY_CURRENT_USER, ArpKey) then
    Residue := Residue + '  • ARP(HKCU): ' + ArpKey + #13#10;
  if RegKeyExists(HKEY_LOCAL_MACHINE, ArpKey) then
    Residue := Residue + '  • ARP(HKLM): ' + ArpKey + #13#10;
  if FileExists(AddBackslash(InstalledDir) + 'unins000.exe') then
    Residue := Residue + '  • ' + AddBackslash(InstalledDir) + 'unins000.exe' + #13#10;
  if FileExists(AddBackslash(InstalledDir) + 'unins001.exe') then
    Residue := Residue + '  • ' + AddBackslash(InstalledDir) + 'unins001.exe' + #13#10;
  if DirExists(InstalledDir) then
    Residue := Residue + '  • ' + InstalledDir + ' (目录仍存在)' + #13#10;

  if Residue <> '' then
  begin
    Log('[uninstall] *** RESIDUE DETECTED ***' + #13#10 + Residue);
    if IsCrossMode then
      // 跨模式自动卸载：残留几个文件（典型如运行中的 mitc-bluecode-env.exe 自身、
      // setup log、被句柄延迟释放的 log 文件）不应阻断向导，install 路径会自我修复。
      // 这里只记日志，不弹用户错误框，也不影响 Result。
      Log('[uninstall] cross-mode: tolerating residue, install pipeline will self-heal')
    else
      MsgBox(
        '卸载未完全成功，以下残留物未能清除：' + #13#10 + #13#10 +
        Residue + #13#10 +
        '请手动删除上述项；或把同目录下 setup 日志（' + ExpandConstant('{log}') +
        '）发给维护者排查。',
        mbError, MB_OK);
  end
  else if not ToolOk then
  begin
    Log('[uninstall] mitc-bluecode-env cleanup failed but no ARP/dir residue detected');
    if IsCrossMode then
      // 跨模式：把 ToolOk=False 的用户提示让给调用方（NextButtonClick）统一弹"是否
      // 仍要继续安装"对话框，避免双重弹框；这里只打日志。
      Log('[uninstall] cross-mode: ToolOk=False, caller will prompt continue/stay')
    else
      MsgBox(
        '卸载主流程未完全成功：mitc-bluecode-env.exe 清理返回失败。' + #13#10 + #13#10 +
        '安装器已继续清理 ARP / 安装目录 / 开始菜单残留，但不建议直接继续跨模式安装。' + #13#10 +
        '请把同目录下 setup 日志（' + ExpandConstant('{log}') + '）发给维护者排查。',
        mbError, MB_OK);
  end
  else
    Log('[uninstall] === ExecUninstallAction end: clean ===');

  // Hub 完全卸载：保持严格语义——Residue 必须为空 + ToolOk = True 才算成功。
  // 跨模式自动卸载：只要 ToolOk = True 即视为成功；Residue 非空被容忍。
  if IsCrossMode then
    Result := ToolOk
  else
    Result := (Residue = '') and ToolOk;

  except
    // 任何未捕获异常（典型例子：早于 wpReady 触达的 ExpandConstant('{app}') /
    // 注册表权限不足 / 文件被独占）都不要冒泡成 Inno 默认的英文 Runtime error 弹框；
    // 把异常文本完整记到 install log 后返回 False，由调用方（ProfilePage 自动
    // 卸载入口或 ssPostInstall.uninstall 入口）决定是停在原页还是 Abort()。
    Log('[uninstall] ExecUninstallAction raised: ' + GetExceptionMessage);
    Result := False;
    Exit;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  // ssInstall: Inno 文档原文 "Sent just before Setup begins installation"——
  // 在 Inno 写 ARP / unins00X / [Files] 之前触发。rollback 放这里没问题，因为
  // rollback 不需要清理 ARP（它要保留 ARP 让用户日后还能"安装/修复"接管）。
  if CurStep = ssInstall then
  begin
    if HubAction = 'rollback' then
      ExecRollbackAction();
  end;
  // ssPostInstall: "Sent just after Setup successfully installs files"——
  // Inno 已经写完 ARP + unins00X 之后才触发。uninstall 必须放这里才能命中并删掉。
  // install 分支也在这里跑 init（不变）。
  if CurStep = ssPostInstall then
  begin
    if HubAction = 'install' then
    begin
      SaveInstallConfig();
      RunInit();
    end
    else if HubAction = 'uninstall' then
    begin
      // Hub "完全卸载"分支：严格模式（IsCrossMode=False），任何残留都视作失败。
      if not ExecUninstallAction(False) then
        Abort();
    end;
  end;
end;

procedure RunUninstall();
var
  ExePath, ConfigDir, DataRoot, IniPath, Profile, Args: String;
  ResultCode: Integer;
begin
  ExePath := ExpandConstant('{app}\mitc-bluecode-env.exe');
  if not FileExists(ExePath) then Exit;
  IniPath := ExpandConstant('{app}\install-config.ini');
  if FileExists(IniPath) then
  begin
    ConfigDir := GetIniString('paths', 'configDir', ExpandConstant('{app}\config\bluecode'), IniPath);
    DataRoot  := GetIniString('paths', 'dataRoot',  ExpandConstant('{app}\data'),            IniPath);
  end
  else
  begin
    ConfigDir := ExpandConstant('{app}\config\bluecode');
    DataRoot  := ExpandConstant('{app}\data');
  end;
  Profile := ResolveExistingInstallProfile(IniPath);
  Args := 'uninstall --profile ' + Profile +
          ' --data-root "' + DataRoot + '" --config-dir "' + ConfigDir +
          '" --confirm --purge-data --silent';
  Exec(ExePath, Args, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
    RunUninstall();
end;

[UninstallDelete]
Type: files;          Name: "{app}\install-config.ini"
Type: files;          Name: "{app}\USER-GUIDE.md"
Type: filesandordirs; Name: "{app}\registry"
Type: filesandordirs; Name: "{app}\recipes"
; The default {app}\config and {app}\data branches are only present when the
; user did NOT enable the advanced page; if they DID, those paths live elsewhere
; and mitc-bluecode-env.exe uninstall --purge-data will have already removed them.
Type: filesandordirs; Name: "{app}\config"
Type: filesandordirs; Name: "{app}\data"
