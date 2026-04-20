# ACGDB OpenList Player Scripts

这个目录放的是 ACGDB/OpenList 外部播放器辅助脚本，用来把站点原本的 `/d/...` 播放链接替换成 `/api/fs/get` 返回的 `raw_url`，再推给本地播放器。

## 文件说明

- `acgdb-potplayer-fix.user.js`
  - 电脑端 PotPlayer 用。
  - 详情页会修正原来的 PotPlayer 图标。
  - 文件夹页会给每个媒体文件行加一个 `Pot` 快捷按钮。

- `acgdb-mobile-mix.user.js`
  - 手机端用，支持 VLC 和 MX Player。
  - 详情页会修正原来的 VLC、MX Player、MX Player Pro 图标。
  - 文件夹页会给每个媒体文件行加 `VLC` 和 `MX` 快捷按钮。

- `acgdb-page-dump.user.js`
  - 调试/抓页面结构用。
  - 会导出页面 DOM、链接、接口返回、资源请求等 JSON。
  - 平时播放不需要安装。

- `acgdb-dump-*.json`
  - 抓取出来的分析样例。
  - 不是油猴脚本，不需要安装。

## 安装方式

电脑端：

1. 安装 Tampermonkey/Violentmonkey。
2. 新建脚本。
3. 粘贴对应 `.user.js` 内容。
4. 保存后刷新 ACGDB 页面。

手机端：

1. 使用支持用户脚本的浏览器，例如 Kiwi Browser + Tampermonkey。
2. 安装 `acgdb-mobile-mix.user.js`。
3. 打开 ACGDB 页面，进入文件夹页或详情页。
4. 点击 `VLC` / `MX` 按钮，或点击站点原有播放器图标。

也可以在电脑目录启动临时 HTTP 服务后用手机安装：

```powershell
cd C:\Users\Tyr.Eamon\Desktop\acgdb-link
python -m http.server 8123
```

然后手机访问：

```text
http://电脑局域网IP:8123/acgdb-mobile-mix.user.js
```

## 工作原理

脚本不会写死某个视频链接，而是动态取当前文件的真实播放地址：

```text
当前文件路径
=> POST /api/fs/get
=> 读取 data.raw_url
=> 生成播放器 intent/protocol 链接
=> 拉起 PotPlayer / VLC / MX Player
```

原始站点按钮通常是：

```text
https://acgdb.de/d/...?...sign=...
```

脚本会改用：

```text
https://proxy.acgdb.de/...?...sign=...
```

`proxy.acgdb.de` 可能再跳转到实际 CDN 节点，例如：

```text
https://034560.xyz/...
https://900066.xyz/...
```

## 重要注意

`sign` 会绑定生成时的出口 IP。如果浏览器和播放器出口 IP 不一致，会报：

```json
{"code":401,"message":"ip mismatch"}
```

解决方法：

- 浏览器和播放器都走同一个代理/VPN。
- 或者浏览器和播放器都不走代理/VPN。
- 修改代理规则时，把这些域名放到同一个策略里：

```text
acgdb.de
proxy.acgdb.de
034560.xyz
900066.xyz
```

改完代理后需要刷新 ACGDB 页面，让脚本重新生成新的 `sign`。

## 常见使用

电脑 PotPlayer：

```text
安装 acgdb-potplayer-fix.user.js
打开 ACGDB 文件夹页
点击每行右侧 Pot
```

手机 VLC/MX：

```text
安装 acgdb-mobile-mix.user.js
打开 ACGDB 文件夹页
点击每行右侧 VLC 或 MX
```

详情页：

```text
打开单个 .mp4 详情页
直接点击页面原有 PotPlayer / VLC / MX 图标
```
