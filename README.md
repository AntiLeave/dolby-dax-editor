# Dolby DAX Editor

纯 Web 的 Dolby DAX 调音文件（`dax-default.xml` 等 `format_version 3.x` 文件）批量编辑器，使用 **Vue 3 + TypeScript + Vite** 构建，无可执行后端，构建产物可直接静态部署。

核心工作流：打开 DAX 文件 → 编辑基准调音（如 `speaker_landscape`）的字段 → 为若干字段设置变换规律 → 自动生成 `speaker_landscape_1` 到 `speaker_landscape_15`，并实时预览、校验和导出完整 XML。

## 功能特性

- **浏览器内文件读写**
  - Chrome / Edge 等 Chromium 浏览器（HTTPS 或 localhost）通过 File System Access API 打开、保存、另存为；首次保存选择位置后，后续可直接写回原文件。
  - 其他浏览器自动降级为 `<input type="file">` 打开、Blob 下载保存，功能不受影响。
  - 支持拖放 `.xml` / `.dax` 文件到窗口中；按 `Ctrl+O` 打开、`Ctrl+S` 保存、`Ctrl+Shift+S` 另存为。
  - 有未保存修改时，关闭/刷新页面会触发浏览器离开确认。
- **基准调音编辑**
  - 自动发现文件中的基准调音（`speaker_landscape`、`speaker_portrait`、`headphone`、`unknown` 等）。
  - 按频段表 / 参数分组编辑 `<tuning>` 下所有可编辑字段，支持数值、数组（逗号分隔）与布尔开关。
- **两种变换规律**
  - **数字 = 每级步进**：`值 = base + Δ × (level − 7)`，中心 L7 恒等于基准。
  - **函数 = 每级直接求值**：可访问 `base`、`level`、`offset`、`center`，频段字段还可使用 `frequency`（Hz）与 `bandIndex`，并支持 `clamp` / `round` / `lerp` / `interp` 辅助函数，直接计算 1–15 每一级的值（包括 L7）。
- **批量应用规则**：勾选字段后批量应用，或按预设范围（全部字段、全部数值字段、全部开关、优化频段左+右全部增益、优化频段左/右增益、调节器低/高阈值、低音增益等）一键设置 / 清除。
- **导入并保留已有 1–15 级数据**：打开文件时会读取 `name_1 … name_15` 中已有的字段值，按级别导入到草稿；预览、级别总览和频率曲线直接显示这些导入值。未设置规则的字段在保存时保留导入值（包括原文件中缺失字段的结构），设置规则后由规则覆盖，清除规则后恢复导入值。
- **1–15 级系列生成**：中心为 **L7**（不是 L8）；数值步进规则下 `speaker_landscape_7` 与 `speaker_landscape` 一致。系列按原有顺序（示例文件为 `_15 … _1`）重写，设备 ID 由模板生成（示例默认 `speaker_{level}`）。
- **单位、换算与范围提示**：依据《杜比 DAX 逆向全集》为数值字段标注单位、物理值换算与限幅 / 建议范围（`1/16 dB`、Hz、ms、度、FFT bin、Q15 等）；结构化数组可展开查看逐项单位与限幅。
- **频率响应曲线**：「频率曲线」页用 SVG 绘制 `audio-optimizer-bands` 的 20 频段增益曲线，横轴为音频常用的对数频率刻度（20 Hz–20 kHz），纵轴为 dB（原始值 ÷ 16）；同时绘制全部 15 级曲线并高亮当前预览级别，支持左/右/双声道切换、悬停查看各频段数值、点击级别图例切换当前高亮。
- **实时级别预览**：侧栏级别网格切换 L1–L15，字段表实时显示当前级别结果；「级别总览」以矩阵对比 1–15 级全部生效字段。
- **无损 XML 输出**：自研轻量 XML AST 解析 / 序列化，保留未编辑节点、属性引号、缩进、注释与换行；「XML 输出」页展示保存时将写入的完整内容并做格式校验。
- **规则随文件保存**：保存时会把各调音的变换规则、设备 ID 模板与系列生成开关以 XML 注释（Base64 JSON）嵌入文件；下次打开自动恢复规则，可继续编辑。文件没有规则且均为默认设置时不写入注释。
- **校验与保护**：非法数值、规则语法 / 运行错误、设备 ID 模板重复等问题会在字段与右侧面板即时提示并阻止保存；保存成功后以新文件内容作为内存基准。
- **直接进入编辑**：无独立介绍/起始页，启动后自动载入内置示例 `dax-default.xml` 并直接进入编辑器，可通过顶部「打开」切换到自己的 DAX 文件。

## 变换规律语法

DAX 中 1–15 级的中心为 **7**，因此偏移量为 `offset = level - 7`（L1 为 −6，L15 为 +8）。

### 1. 数字：每级步进 Δ

在规则输入框中填写一个数字，例如 `-5`：

```text
value(level) = base + (-5) × (level - 7)
```

- L7 永远等于基准值（未设规则或数字规则都是如此）。
- 数组字段（逗号分隔）会对每个元素应用相同步进。
- 布尔 / 文本字段不支持数字步进，请使用函数表达式。

### 2. 函数：每级直接求值

填写表达式或箭头函数，例如：

```js
base - (level - 7) * 5
clamp(base - (level - 7) * 8, -240, 240)
level < 7 ? base + (7 - level) * 10 : base - (level - 7) * 5
(base, level, offset) => round(base * (1 + offset * 0.04), 0)
level => level <= 5                       // 布尔开关，L1–L5 为 true，其余为 false
```

可用变量与辅助函数：

| 名称 | 说明 |
| --- | --- |
| `base` | 字段的基准值：数字 / 布尔 / 数组（数组字段为 `number[]`） |
| `level` | 当前级别，1–15 |
| `offset` | `level - 7` |
| `center` | 中心级别，恒为 `7` |
| `frequency` | 当前频段频率（Hz），仅 `audio-optimizer-bands` / `regulator-tuning` 频段字段可用；其余字段为 `0` |
| `bandIndex` | 当前频段下标（0 起），非频段字段为 `-1` |
| `clamp(x, a, b)` | 将数值限制在 `[a, b]` |
| `round(x, d)` | 四舍五入到 `d` 位小数 |
| `lerp(a, b, t)` | 在 `a`、`b` 之间按 `t` 线性插值 |
| `interp(x, points, logX?)` | 按 `[[x, y], ...]` 点表分段线性插值（两端夹紧）；`logX = true` 时按对数 x 插值 |

箭头函数参数按名称映射：`(base, level, offset, frequency, bandIndex) => ...` 或 `level => ...`；也支持带语句块的箭头函数，例如 `(base, level, offset, frequency) => { const k = ...; return base - offset * k; }`。

注意事项：

- **数组字段**：`base` 为数组，需返回等长数组，例如（仅首项变化）：
  ```js
  base.map((v, i) => i === 0 ? v - (level - 7) * 6 : v)
  ```
  返回单个数值时会广播到数组的所有元素。
- **布尔字段**：返回 `true` / `false`（或字符串 `"true"` / `"false"`）。
- **中心级 L7**：函数会直接作用于 L7。如果函数让 L7 与基准不同，界面与 XML 输出页会给出提示（`_7` 将不再等于基准）；如果严格要求 `speaker_landscape_7 == speaker_landscape`，请让函数在 `level === 7` 时返回 `base`，或改用数字步进。
- **未设置规则的字段**：在生成的 1–15 级中沿用基准值。启用系列生成后，保存会用「基准 + 规则」完整重写该调音的 `_1 … _15`。
- 数值结果最多保留 6 位小数；推荐使用 `round()` 明确取整。

### 3. 等响曲线：一条规则适配全部频段

`audio-optimizer-bands` 的 20 个频段（左右声道共 40 个字段）可以共用同一条规则，通过 `frequency` 按频率插值出每级补偿权重 `k`，再用 `interp` 做对数频率插值：

```js
frequency > 0 ? base + (7 - level) * interp(frequency, [[47,20],[141,16],[234,13],[328,10],[469,8],[656,6],[844,4],[1031,0],[3000,0],[3750,1],[4688,2],[5813,3],[7125,4],[9000,5],[11250,6],[13875,5],[19688,3]], true) : base
```

操作步骤：

1. 右侧「批量应用规则」作用范围选择 **优化频段 · 左+右全部增益**（40 个字段）。
2. 填入上面这条规则并点击应用。
3. L7 等于基准；L1 按各频段权重提升（`+6k` 原始值），L15 按权重衰减（`-8k` 原始值）。想整体加强或减弱，只需缩放点表中的 `k`；若 L15 才是低音量，把 `(7 - level)` 改成 `(level - 7)`。
4. 想只在低级别提升、L7 及以上保持基准，用 `Math.max(0, 7 - level)` 代替 `(7 - level)`。

其他按频段加权的写法：

```js
// 仅按频率分段（不插值）：500 Hz 以下每级 +10，500–4000 Hz 不动，以上每级 -4
base + (7 - level) * (frequency < 500 ? 10 : frequency < 4000 ? 0 : -4)

// 用 bandIndex 控制前 5 个低频段
base + (7 - level) * (bandIndex >= 0 && bandIndex < 5 ? 8 : 0)
```

## 单位、换算与范围

字段的单位与范围来自 `杜比dax逆向全集.md`（见 `src/core/units.ts`）：

- 输入与规则仍填写 XML 原始整数，界面在字段旁标注单位、范围，并在基准值 / 结果下方显示物理值换算。
- **dB 类字段**：`1/16 dB`，`实际 dB = 原始值 ÷ 16`。例如 `gain_left = 50` 显示为 `+3.13 dB`。
- **其他单位**：Hz（频率）、ms（`bass-mbdrc-tuning` 时间常数）、度（虚拟扬声器角度）、FFT bin（虚拟化起始 bin）、Q15（`32767 ≈ 1.0`，用于混音矩阵系数与复数均衡器系数）、模式 / 枚举 / 标志等。
- **限幅（硬约束）**：来自固件限幅或文档明确约束（如优化频段增益 `±480`、`harmgains [-2080, 480]`、`hybgains [-480, 480]`、`subgains [-480, 96]`、`bass-mbdrc-tuning` 的 `8 频带 × 10 字段` 逐项限幅、压缩器各分量的已记录限幅、渲染配置枚举 `0~3` 等）。
- **建议范围**：来自文档调参建议（如 `bass-enhancer-boost ≤ 96`、`bass-enhancer-cutoff-frequency 80~120 Hz`、`speaker-angle 10~30°`、齿音抑制量 `-512~0` 等），仅作提示。
- **超限提示**：基准值或规则结果超出硬限幅时，字段、结果单元格、右侧提示与 XML 输出页会显示琥珀色 `!` 提示与具体超出项；**仅提示，不阻止保存**（固件可能自行限幅，也便于诊断旧文件）。
- **结构化数组**：`bass-mbdrc-tuning`、`virtual-bass-compressor-tuning`、`advanced-*-virtualizer-rendering-config`、`mix_matrix/element` 可展开「分量单位与限幅」查看每一项/每组的单位与范围。例如 `bass-mbdrc-tuning` 按每 10 项循环展示 8 个频带的 10 个字段定义。
- 逆向文档未给出范围的字段显示「范围未限定」，无明确单位的字段回退显示「原始值」。

## 导入与保留已有 1–15 级数据

- 导入文件时，编辑器会把基准调音与 `name_1 … name_15` 中已有的字段值逐项对比：凡与基准不同的值都会作为该级别的导入值保存到草稿（例如示例文件中 `_1` 的 `gain_left` 为 `140`，而基准为 `50`）。
- **取值优先级**：字段设置了变换规则 → 规则计算值；未设规则 → 该级别的导入值（若有）；否则 → 基准值。
- **导入值标记**：字段旁显示 `导入 N 级` 标签，级别总览中对应单元格带虚线下划线；点击标签或右侧「清除全部」可清除导入值（有确认弹窗），清除后未设规则的级别改为跟随基准。
- **结构保留**：原文件中某些级别缺失的字段（如示例 `_6 … _14` 缺少 `regulator-speaker-dist-enable` 等 5 个字段）在未设置对应规则时保持缺失；一旦为这些字段设置规则，会补全到所有级别。
- 因此，打开示例文件不做任何修改直接保存，输出与原始 `dax-default.xml` 逐字节一致，不会丢失之前改好的 1–15 级内容。

## 规则持久化（随文件保存）

保存后的 XML 顶部会带有一条注释：

```xml
<!--dolby-dax-editor-meta:BASE64...-->
```

- 注释内容为 Base64 编码的 JSON，记录每个调音的 `ruleInputs`（变换规则）、`enabled`（系列生成开关）与 `deviceIdTemplate`（设备 ID 模板）。
- 注释会被 Dolby 解析器忽略，不影响调音文件本身；Base64 可避免函数表达式中 `--` 等字符与 XML 注释语法冲突。
- 重新打开文件时会自动读取并恢复规则、模板与生成开关；恢复后的界面提示会显示「已恢复 N 条规则」。
- 基准值与各级数值仍直接保存在 `<tuning>` 中；导入值、缺失字段等仍按 XML 实际内容重新推导，因此规则与数值始终一致。
- 清除全部规则并恢复默认设置后再次保存，注释会被移除；没有任何规则/自定义设置的文件保存结果与原始内容一致。

## 系列生成与设备 ID

- 每个基准调音独立维护草稿、规则和生成设置。
- 打开的文件中若已存在 `name_1 … name_15`，该调音默认启用「系列生成」；否则默认关闭，可在左侧「系列生成」中开启。
- 设备 ID 模板占位符：
  - `{level}`：当前级别，如 `7`
  - `{base}`：基准调音名，如 `speaker_landscape`
  - `{prefix}`：基准调音名第一个 `_` 之前的部分，如 `speaker`
  - `{name}`：系列调音名，如 `speaker_landscape_7`
- 示例文件会自动推断出 `speaker_{level}`；默认模板无法唯一区分各级或包含非法字符时会阻止保存。
- 生成的每个系列调音保留基准的 `<data>` 结构，`<device_id>` 被替换为单个条目，端点端口沿用基准调音中与基准同名的 `device_id`（若不存在则使用最后一个 `device_id` 或按 `endpoint_type` 推断）。
- 关闭「系列生成」时只更新基准调音，文件中已有的 `_1 … _15` 保持上一次保存的内容不变。

## 文件保存方式

| 浏览器能力 | 打开 | 保存 / 另存为 |
| --- | --- | --- |
| 支持 File System Access API（Chrome / Edge 等，HTTPS 或 localhost） | 系统文件选择器 | 首次选择保存位置并写入；之后保存直接写回同一文件 |
| 不支持（如 Firefox、Safari 或非安全上下文） | `<input type="file">` 选择 | 触发浏览器下载 XML 文件 |

- 通过拖放或示例载入的文件没有关联的文件句柄，首次保存时会弹出保存位置选择（或下载）。
- 保存前若存在规则 / 基准值 / 设备 ID 模板错误，会阻止写入并提示具体字段。
- 保存成功后，编辑器会把刚保存的内容作为新的内存基准，后续关闭系列生成时保留的也是上次保存的系列内容。

## 开发与构建

需要 Node.js（建议 20+，本项目在 Node 26 下开发）与 pnpm。

```bash
pnpm install
pnpm dev        # 启动 Vite 开发服务器（默认 http://localhost:5173，启动后直接进入编辑器）
pnpm test       # 运行核心 XML / 规则 / 生成逻辑单元测试（Node 内置测试运行器）
pnpm build      # vue-tsc 类型检查 + 生产构建（输出到 dist/）
pnpm preview    # 本地预览生产构建
```

部署时把 `dist/` 目录放到任意静态站点即可；若需要直接写回本地文件，请使用 HTTPS（或 localhost），因为 File System Access API 仅在安全上下文可用。

## 项目结构

```text
src/
  App.vue                  应用壳、文件流程、草稿状态与快捷键
  main.ts                  应用入口
  style.css                主题变量与公共控件样式
  vite-env.d.ts            File System Access API 类型声明
  core/
    xml.ts                 保格式 XML 解析器 / 序列化器
    dax.ts                 字段抽取、规则引擎（frequency/bandIndex/interp）、系列生成与校验
    units.ts               逆向文档中的单位、换算、限幅与逐项数组元数据
    chart.ts               频率曲线数学：对数频率轴、dB 轴刻度
    editorMeta.ts          规则/模板/开关的 XML 注释持久化与恢复
    labels.ts              中文字段名与分组元数据
    snapshot.ts            草稿快照（脏状态检测）
  components/
    Sidebar.vue            调音列表、级别网格、系列生成设置
    FieldEditor.vue        频段表与字段规则编辑
    FrequencyChart.vue     audio-optimizer-bands 对数频率响应曲线（全级别 + 当前高亮）
    RuleInput.vue          数字 / 函数智能规则输入框
    RulePanel.vue          公式说明、批量规则、已设规则与语法示例
    LevelPreview.vue       L1–L15 结果矩阵
    XmlPreview.vue         完整 XML 输出预览与复制 / 保存
    ConfirmDialog.vue      应用内确认弹窗
    CheckBox.vue / Icon.vue / ToastHost.vue
  services/file.ts         浏览器文件访问（File System Access API + 降级）
  assets/dax-default.xml   内置示例（来自 Mi17Audio 的 dax-default.xml）
tests/core.test.ts         核心逻辑测试（解析往返、步进 / 函数 / 数组 / 布尔、单位 / 限幅、频率轴刻度、生成、错误校验等）
```

## 已知边界

- 编辑对象是 `<device_data>` 下的 `<tuning>` 节点；`<preset>`、`<profile>`、`<authorized_technologies>` 等其余节点在输出中逐字保留。
- 函数通过 `new Function` 在浏览器本地求值；如果静态站点配置了严格 CSP，需要允许 `'unsafe-eval'`（或自行替换表达式求值实现）。
- 设备 ID 与调音命名遵循 `name_1 … name_15` 约定；数值步进公式固定以 L7 为中心。
