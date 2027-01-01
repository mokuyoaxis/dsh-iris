# Core Workbench Quickstart · 从零启动工作台

This guide walks through setting up the **Iris 0.4.101** standalone Core workbench from scratch. If you are using DSH or the standalone CLI instead, see the [DSH User Guide](../user_guide.md) or [Headless CLI](HEADLESS_CLI.md); if you are upgrading from an older release, check the [0.4 upgrade guide](UPGRADING_0.4.md) (or [0.3 upgrade guide](UPGRADING_0.3.md)) first.

> [!NOTE]
> Choose a **new private directory** under your home folder on a filesystem that supports hard links (on Termux/PRoot, use the Linux home directory rather than Android shared storage). Existing workspaces are never modified or migrated automatically.

<a id="install-iris"></a>

## Install Iris · 安装 Iris

**Node.js ≥22.1.0** · 以下命令适用于该版本发布后。在项目目录安装 Iris。使用源码仓库时，改用 `npm ci`，并把下文的 `npx dsh-iris` 换成 `node bin/dsh-iris.js`。

Once the version is published, install Iris in your project directory. In a source checkout, use `npm ci` instead and replace `npx dsh-iris` below with `node bin/dsh-iris.js`.

```bash
npm install @mokuyoaxis/dsh-iris@0.4.101
```

<a id="local-crop"></a>

## Crop and export a PNG locally · 本地裁剪与出件

[安装 Iris](#install-iris) 后，只需准备一张本地图片，无需 API Key，也不调用模型。完成出件后就可以停在这里。若要配置模型或连接 Agent，可直接跳到[新建工作区](#model-workspace)。

After [installing Iris](#install-iris), you only need one local image. No API key or model calls are needed. For model generation or MCP, skip to [Start a new workspace](#model-workspace).

**1. 创建一次工作区 · Create the workspace once**

在 Bash 中运行下面的命令，记下打印的目录。请使用支持硬链接的文件系统。在 Termux/PRoot 中请用 Linux 主目录。

Run these commands in Bash and save the printed directory path.

```bash
IRIS_LOCAL=$(mktemp -d "$HOME/iris-local.XXXXXXXX") &&
  printf '%s\n' "$IRIS_LOCAL" &&
  mkdir "$IRIS_LOCAL/in" "$IRIS_LOCAL/out" &&
  npx dsh-iris flow init --data-root "$IRIS_LOCAL/core" &&
  npx dsh-iris execution init --vision --data-root "$IRIS_LOCAL/core"
```

把一张不超过 20 MiB 的静态 PNG、JPEG 或 WebP 复制到该目录的 `in` 顶层。首次尝试建议只放一张图，方便在裁剪时识别。

Copy one static PNG, JPEG or WebP (up to 20 MiB) directly into the `in` folder. Keep the same terminal open for the next step.

**2. 启动工作台 · Start the workbench**

初始化成功后在同一终端启动。`--vision` 初始化 v5 工作区。这里只开启本地写入，原图留在收件目录，工作区记录保存在 `core`，登录信息单独存放在 `auth`。

Start in the same terminal. This command enables local writes and leaves model execution disabled. Iris reads from `in`, keeps workspace data in `core` and stores login settings in `auth`.

```bash
npx dsh-iris web serve \
  --data-root "${IRIS_LOCAL:?Set IRIS_LOCAL to your workspace path}/core" --auth-store "$IRIS_LOCAL/auth" \
  --allow-local-writes --inbox-dir "$IRIS_LOCAL/in" --outbox-dir "$IRIS_LOCAL/out"
```

**3. 裁剪并导出 · Crop and export**

| 工作台操作 | Walkthrough |
| --- | --- |
| 打开终端输出的 `loginUrl`，首次使用时设置工作台口令。 | Open the printed `loginUrl` and set your workspace password. |
| 在 **总览 → 收件目录安全入库** 找到图片。如果启动后才放入图片，点 **刷新目录**。 | Find the image in the inbox on the overview page. Refresh the inbox if you added the image after startup. |
| 点 **导入到裁剪**，工作台会打开 **本地工具 → 任意裁剪** 并选中这张图，保留当前创作草稿。 | Click **导入到裁剪** to open the crop tool with the image selected. Your current creative draft stays intact. |
| 将宽度 W 调成原图宽度的一半（取整数，最小为 1），确认预览后点 **按选区裁剪（零计费）**。 | Halve the width in pixels, check the preview and save the crop. |
| 点 **查看血缘** 核对来源。点 **导出到出件目录**，保留建议的 `.png` 文件名，再点 **确认落盘到出件目录**。 | Check the source, open the outbox export form and confirm the suggested PNG filename. |

> **0.4.0** 仍需先点 **导入并创作**，再打开 **本地工具 → 任意裁剪**，选中刚导入的图片。若列表里没有新图，点 **刷新作品目录**。
> In **0.4.0**, choose **导入并创作**, then open the crop tool in Local Tools and select the imported image. Refresh the list if needed.

看到「已安全落盘」后，在 `out` 中打开 PNG。若有同名文件，换一个以 `.png` 结尾的新文件名即可，无需重新裁剪。**下载裁剪 PNG** 则使用浏览器的下载位置。

Open the exported PNG in `out`. If the name already exists, choose another `.png` name. Browser downloads go to your browser’s download location.

按 `Ctrl+C` 停止服务。下次在终端将 `IRIS_LOCAL` 设为之前记下的完整路径，只重跑第 2 步，使用新打印的地址登录。

Stop with `Ctrl+C`. To resume, set `IRIS_LOCAL` to the saved path, repeat step 2 only and open the newly printed address.

<a id="model-workspace"></a>

## Start a new workspace · 新建工作区

Use this separate setup for model generation, provider management and MCP connections.

```bash
IRIS_PREVIEW="$HOME/.iris/preview"
mkdir -p "$IRIS_PREVIEW"

npx dsh-iris flow init --data-root "$IRIS_PREVIEW/core"
npx dsh-iris execution init --vision --data-root "$IRIS_PREVIEW/core"
npx dsh-iris config init --provider-config "$IRIS_PREVIEW/providers.json"

npx dsh-iris web serve \
  --data-root "$IRIS_PREVIEW/core" \
  --auth-store "$IRIS_PREVIEW/auth" \
  --provider-config "$IRIS_PREVIEW/providers.json" \
  --allow-provider-management --allow-execution --allow-selection \
  --connection-store "$IRIS_PREVIEW/connections" \
  --allow-connection-management --allow-mcp \
  --port 3182
```

`execution init --vision` creates a **v5** execution root with image, speech, transcription, music (`music/v0`, 0.3.3), video (`t2v` / `i2v` / `s2v`, 0.3.3), vision, OCR, visual grounding (`locate`), and multimodal summarize flows ready (without calling any provider). Each flag on `web serve` grants a clear, opt-in capability:

| Switch | What it enables |
|---|---|
| `--allow-provider-management` | Edit media services, models, and function pools in the UI |
| `--allow-execution` | Local imports, Run creation, and media execution |
| `--allow-selection` | Save an image selection on a completed Run |
| `--allow-connection-management` | Create, edit, revoke, and delete MCP client grants |
| `--allow-mcp` | Expose the `/mcp` Streamable HTTP endpoint alongside stdio |

The server binds to `127.0.0.1` and stays in the foreground (stop it cleanly with `Ctrl+C`). Only one execution writer may own a given data root at a time. Optional flags such as `--inbox-dir` (read-only inbox for ≤20 MiB static images and, on v3+ roots, audio), `--outbox-dir` (controlled writable outbox directory for Web inline export and authorized MCP `outbox` clients; requires local writes and same-directory hard-link support), and `--browser-executable` (explicit headless Chromium path for Web Local Tools HTML screenshots and MCP `html-render`) remain disabled unless passed explicitly. To launch a read-only gallery instead, omit the write and management flags—see the [Core Web reference](LOCAL_WEB.md).

> [!TIP]
> If a read-only MCP connection needs to look up or recover historical Operations, keep the Core execution service running—read grants on the connection authorize access, while the execution service provides the lookup routes. See [Core operation recovery](CORE_SERVICE.md#接收查询与停止).

## Sign in · 登录

Open the printed **`loginUrl`** once in your browser to set your workspace access password. After setup, bookmark and use the regular `origin` URL—remembered devices stay signed in across page refreshes and normal restarts.

To retrieve a fresh login URL or reset your password without restarting the running server:

```bash
# Retrieve login address
npx dsh-iris web login \
  --data-root "$HOME/.iris/preview/core" \
  --auth-store "$HOME/.iris/preview/auth"

# Reset password and revoke active browser sessions (keeps works and MCP grants)
npx dsh-iris web password reset \
  --data-root "$HOME/.iris/preview/core" \
  --auth-store "$HOME/.iris/preview/auth"
```

Workspace passwords, provider API keys, and MCP connection credentials are stored and managed separately—see [login and recovery](WORKBENCH_LOGIN.md).

## Make the first work · 生成第一件作品

1. **Add a provider**: Open **模型服务 → 添加服务**, pick the documented protocol, enter your Base URL and API key (or choose no-auth for local endpoints), and save.
2. **Approve models**: Under **模型与用途**, sync the model directory or enter model IDs manually, check their intended capabilities, and save.
3. **Choose a pool policy**: Under **功能模型池**, set each capability to automatic, a manually ordered list, or disabled. Automatic pools select confirmed, healthy models in stable order.
4. **Generate**: Open **创作 → 生成图片**, select a configured model, enter your prompt, and click **开始生成**.

Browsing pages, inspecting the health spectrum, and syncing model catalogs are all read-only—billable requests happen only when you explicitly start generation. For ComfyUI setups, import an **API-format workflow** with mapped prompt/output nodes; see [ComfyUI workflows](IMAGE_GENERATION.md#comfyui-入口). For full provider and pool details, see [providers, pools, and health](PROVIDER_SETTINGS.md).

## Connect an Agent · 连接客户端

1. **Create a connection**: Open **客户端 → 新建连接**, name the client, select the media groups it needs (for example `image-edit`, `image-generate`, `vision`, or `ocr`), and choose scopes: **读取** (`read`), **导入与创建** (`create`), **执行流程** (`execute`), and optionally **停止等待** (`stop`).
2. **Export MCP config**: Under **接入配置**, check whether the Agent runs on the same machine as Core, choose **stdio** or **HTTP** (loopback `/mcp`), and merge the generated snippet into your client's MCP configuration. Keep Core running while clients connect, and keep exported configs private.
3. **Install the connection Skill (optional)**: Download the generated **连接专属 Skill** bundle—it documents only the tools granted to that connection without embedding credentials—and install it explicitly:

```bash
npx dsh-iris skills install \
  --bundle /absolute/path/to/iris-skill.json \
  --directory /absolute/path/to/client-skills
```

4. **Verify**: Reconnect your MCP client, refresh the workbench to view the recorded handshake, and test with a clear prompt:

```text
Use only this Iris MCP connection. Read the actual configured image models,
then generate one pale-purple iris flower with an explicitly permitted model.
Keep the original request UUIDs and inspect the original receipt until complete.
Read back the resulting artifact. Report its Run ID, artifact ID and actual status.
If acceptance or the result is unknown, inspect it; do not submit again automatically.
```

For setup prompts you can hand directly to an Agent, see the [Agent Core guide](AGENT_CORE_QUICKSTART.md). For transport specs, presets, and `mcp check`, see [MCP](MCP.md).

## Optional plugins and recovery · 可选插件与恢复

Optional plugins are loaded explicitly via a startup selection file—follow [plugin startup](PLUGIN_STARTUP.md) to try the bundled [contact sheet](CONTACT_SHEET.md) plugin and grant its business operation to a connection.

When restarting normally (`Ctrl+C` followed by the same `web serve` command), Core preserves all Runs, Tasks, Operations, and artifacts without re-submitting anything. If a process terminated uncleanly and left a stale writer lease, inspect the lease owner with `doctor` before performing an explicit recovery—see [Core lifecycle](CORE_SERVICE.md) and [request recovery](WEB_RECOVERY.md).
