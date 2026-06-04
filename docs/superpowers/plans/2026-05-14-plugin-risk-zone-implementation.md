# Plugin Risk Zone Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在安装向导中新增“风险插件独立多选区”，让风险插件选择与风险信息就近展示，同时保持现有安装参数链路兼容。

**Architecture:** 保留 `WizardForm.ComponentsList` 作为唯一真相源；新增风险区 `TNewCheckListBox` 作为风险插件专用交互入口。风险区初始化时从组件状态读取，交互后回写组件状态，下游 `GetSelectedComponentsCsv()` 与安装流程保持不变。

**Tech Stack:** Inno Setup PascalScript (`installer-gui/BluecodeEnv.iss`)

---

### Task 1: 风险插件数据模型与控件骨架

**Files:**
- Modify: `installer-gui/BluecodeEnv.iss`

- [ ] **Step 1: 添加风险区相关全局变量与风险文案函数**

```pascal
var
  RiskPluginList: TNewCheckListBox;
  RiskPluginEntries: TStringList;

function RiskPluginCaption(ComponentName: String): String;
begin
  if SameText(ComponentName, 'plugins\opencodedamagecontrol') then
    Result := 'opencode-damage-control | 风险等级: 高 | 可能影响既有环境行为'
  else if SameText(ComponentName, 'plugins\bluecodeguard') then
    Result := 'bluecode-guard | 风险等级: 中 | 会增加额外安全拦截'
  else
    Result := '';
end;
```

- [ ] **Step 2: 添加风险组件识别函数**

```pascal
function IsRiskPluginComponent(ComponentName: String): Boolean;
begin
  Result :=
    SameText(ComponentName, 'plugins\opencodedamagecontrol') or
    SameText(ComponentName, 'plugins\bluecodeguard');
end;
```

- [ ] **Step 3: 运行编译前静态检查**

Run: `rg "RiskPluginList|RiskPluginEntries|IsRiskPluginComponent|RiskPluginCaption" installer-gui/BluecodeEnv.iss`  
Expected: 新符号已出现，且命名一致。

### Task 2: 风险区渲染与状态同步

**Files:**
- Modify: `installer-gui/BluecodeEnv.iss`

- [ ] **Step 1: 用新函数替换旧风险标签创建逻辑**

```pascal
procedure CreateRiskPluginPanel();
var
  I: Integer;
  ComponentName, Caption: String;
begin
  RiskPluginEntries := TStringList.Create;
  RiskPluginList := TNewCheckListBox.Create(WizardForm.SelectComponentsPage);
  RiskPluginList.Parent := WizardForm.SelectComponentsPage;
  RiskPluginList.Left := WizardForm.ComponentsList.Left;
  RiskPluginList.Top := WizardForm.ComponentsList.Top + WizardForm.ComponentsList.Height + ScaleY(6);
  RiskPluginList.Width := WizardForm.ComponentsList.Width;
  RiskPluginList.Height := ScaleY(86);
  RiskPluginList.BorderStyle := bsSingle;
  RiskPluginList.ShowLines := False;

  for I := 0 to WizardForm.ComponentsList.Items.Count - 1 do
  begin
    ComponentName := WizardForm.ComponentsList.ItemSubItem[I];
    if IsRiskPluginComponent(ComponentName) then
    begin
      Caption := RiskPluginCaption(ComponentName);
      if Caption <> '' then
      begin
        RiskPluginEntries.Add(ComponentName);
        RiskPluginList.AddCheckBox(Caption, '', 0,
          WizardForm.ComponentsList.Checked[I], True, False, False, nil);
      end;
    end;
  end;
end;
```

- [ ] **Step 2: 添加风险区到组件树的同步函数**

```pascal
procedure SyncRiskPanelToComponents();
var
  I, J: Integer;
  ComponentName: String;
begin
  if not Assigned(RiskPluginList) or not Assigned(RiskPluginEntries) then Exit;
  for I := 0 to RiskPluginEntries.Count - 1 do
  begin
    ComponentName := RiskPluginEntries[I];
    for J := 0 to WizardForm.ComponentsList.Items.Count - 1 do
      if SameText(WizardForm.ComponentsList.ItemSubItem[J], ComponentName) then
      begin
        WizardForm.ComponentsList.Checked[J] := RiskPluginList.Checked[I];
        Break;
      end;
  end;
end;
```

- [ ] **Step 3: 在离开组件页时执行同步**

Run: 在 `NextButtonClick` 的 `wpSelectComponents` 分支调用 `SyncRiskPanelToComponents();`  
Expected: 组件状态与风险区一致。

### Task 3: 生命周期挂接与回归验证

**Files:**
- Modify: `installer-gui/BluecodeEnv.iss`

- [ ] **Step 1: 初始化阶段挂接新面板创建**

```pascal
procedure InitializeWizard();
begin
  ...
  CreateRiskPluginPanel();
  ...
end;
```

- [ ] **Step 2: 清理旧的 `CreateComponentRiskLabel` 调用与无用变量**

Run: `rg "CreateComponentRiskLabel|ComponentRiskLabel" installer-gui/BluecodeEnv.iss`  
Expected: 仅保留需要的定义；旧风险标签逻辑被移除。

- [ ] **Step 3: 执行验证**

Run: `installer-gui/build.cmd`  
Expected: Inno 编译成功；安装器可打开组件页并显示风险区。

- [ ] **Step 4: 冒烟检查选择结果**

Run: 手工在向导中勾选/取消风险项后继续安装，检查 `GetSelectedComponentsCsv()` 下游行为（日志中的 `--components`）  
Expected: 风险区勾选变化反映到最终组件参数。
