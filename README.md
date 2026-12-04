# ESP32 物联网：中文 Wi-Fi / MQTT TLS 积木

面向 **maker.makecode.com + Espressif ESP32 DevKit-C** 的实验版扩展。复用官方 MQTT 库，提供 11 个中文积木；默认连接 **TLS 8883**。支持连接、状态、发布、精确主题订阅、消息事件、断线重连和主动断开。

已通过软件测试、实际 Maker 编辑器积木显示和代码往返转换；ESP32 编译下载已验证。**尚未完成实板联网验证**，请先用一块板做实验，再考虑批量使用。

## 现在就试

1. 打开 <https://maker.makecode.com/>。
2. 首页选择 **Import / 导入 → Import File / 导入文件**，选择本目录的 [`examples/esp32-mqtt-zh.mkcd`](examples/esp32-mqtt-zh.mkcd)，再点 **Go ahead!**。也可将文件拖入编辑器。
3. 该示例已经选择 ESP32 DevKit-C，并内置扩展代码。工具箱中应出现 **ESP32 物联网**。
4. 在“当开始时”中填入自己的 2.4 GHz Wi-Fi 名称、密码和 MQTT **域名**、用户名、密码。端口保留 **8883**。客户端 ID 每块板使用不同值，例如 `esp32-001`、`esp32-002`。
5. 保留示例中的 `lab/esp32/command` 订阅；它每 5 秒向 `lab/esp32/status` 发布“你好”。用另一个 MQTT 客户端给 command 主题发送文本，接收事件会把主题和文本写入控制台。
6. 模拟器用于查看程序和积木，不能证明真实 Wi-Fi / TLS 已通。实际连网需要下载到板上。

`.mkcd` 是可编辑的完整示例项目，扩展源码位于项目的 `custom.ts`。可以重复导入这份文件创建新的物联网作品，无需先发布 GitHub。

## 积木的使用方式

| 积木 | 结果或含义 |
| --- | --- |
| 连接 Wi-Fi 名称 / 密码 / 等待秒数 | 返回真/假，成功后开启官方 Wi-Fi 自动重连 |
| Wi-Fi 已连接？ | 当前网络状态 |
| 连接 MQTT TLS 域名 / 端口 / 客户端 ID / 用户名 / 密码 / 等待秒数 | 收到 Broker 连接确认才返回真 |
| MQTT 已连接？ | 同时要求 Wi-Fi 和 MQTT 已连接 |
| 发布 MQTT 主题 / 文本 / 保留消息 | QoS 0；真表示已提交发送，**不等于 Broker 已确认接收** |
| 订阅 MQTT 主题 | 登记一个精确主题；可在连接前登记，重复调用不累积 |
| 当收到 MQTT 消息（topic、text） | topic 是主题，text 是本条消息的 UTF-8 文本，可拖入事件内部使用 |
| 当 MQTT 连接状态改变（state） | state 为真表示已连接，为假表示已断开；可直接放进“如果”条件 |
| 断开 MQTT | 停止本次连接和自动重试；保留主题清单，供下一次显式连接使用 |
| 最近一次网络错误 | 读取失败诊断；连接、发布、订阅操作会更新它 |
| 忘记 Wi-Fi（更多中） | 断开 MQTT 和 Wi-Fi，清除指定名称的已保存 Wi-Fi 凭据 |

连接、订阅、发布是六边形的**布尔结果积木**，放进“如果”条件中检查结果；示例已经展示用法。先注册两个事件，再执行连接流程。不要在“重复执行”中不断调用连接或注册事件。

## TLS Broker 要求与范围

- 使用 MQTT over TLS，默认端口 8883。其他 TLS 端口可填写；1883 被明确拒绝。
- 填写服务器域名，例如你自己的 `mqtt.example.com`，不填写 `mqtt://`、`mqtts://`、路径或数字 IP 地址。
- 服务器证书须能由 ESP32 官方运行时的证书信任链验证。没有绕过证书检查或上传自签名 CA 的积木。
- 使用局域网 Home Assistant / Mosquitto 时，必须另行配置可验证证书的 TLS 监听；只开明文 1883 不满足条件。
- 用户名、密码可留空，取决于 Broker 配置。用户名最多 128 UTF-8 字节、密码最多 256 字节，客户端 ID 最多 128 字节。
- 第一版为一个客户端、QoS 0、最多 16 个精确订阅主题。初始连接期间最多暂存 16 条消息；超过该数量会返回失败，建议改为连接成功后再订阅。主题最多 128 UTF-8 字节；文本最多 1024 字节，中文通常占多个字节。
- 不支持 `+` / `#` 通配符、取消订阅、QoS 1/2、WebSocket、二进制消息或多个 Broker 并行连接。
- 官方 MQTT 本身仍是 beta，重试检测周期约 50 秒，不能据此保证立即恢复或不丢消息。更换 Broker 会沿用已登记的主题；需要另一组主题时重新启动项目。

## 超时和凭据

等待秒数接受 1–120 秒。MQTT 连接预算覆盖 TLS 和 MQTT 确认；底层同步 TLS 调用不能在任意时刻强制中断，原生调用可能额外等待约 30 秒。Wi-Fi 原生连接也可能晚于短等待值返回。超时返回失败后会停止本次 MQTT 重试；不要把参数理解为硬实时期限。

主动断开若碰上正在进行的原生 TLS 连接，会先使本客户端失效，待原生调用退出再释放资源。在此期间新的连接会返回“上一次 TLS 连接正在结束”，稍后再试即可。

Wi-Fi 密码会由官方 `net.updateAccessPoint` 存入设备设置，关闭浏览器不会清除；“忘记 Wi-Fi”仅清除填写的名称。源项目和编译产物也可能包含填写的 Wi-Fi / MQTT 密码，分享前请恢复占位符并重新导出。扩展不打印这些密码。

## 通过 GitHub URL 安装

扩展仓库：<https://github.com/jenzenng-max/pxt-maker-esp32-mqtt>。

1. 在 Maker 中新建项目，选择 **Espressif ESP32 DevKit-C**。
2. 打开“扩展”，粘贴上面的完整仓库 URL 并搜索。
3. 选择扩展卡片；如出现第三方扩展提示，核对仓库所有者为 `jenzenng-max`。
4. 添加后工具箱中应出现 **ESP32 物联网**。

仓库首个版本为 `v0.1.0`，这是实验版；尚未提交官方扩展搜索上架审批，建议通过完整 URL 安装。
扩展不会自动更换板卡，安装前务必选择 ESP32 DevKit-C。实板联网验证仍待完成。

## 开发与复现

测试使用 Node.js 20+ 和 Python 3，仅下载固定版本的官方编译资源，无 npm 安装依赖。以下命令从本扩展仓库根目录运行：

```sh
node tests/prepare.cjs
node --test tests/*.test.cjs
node tests/compile.cjs
```

第一条需联网，资源缓存在仓库的 `.test-cache/`。编译脚本验证所有公开函数、11 个积木元数据及示例反编译，不允许灰色代码块，并重新生成 `.mkcd`。本地没有下载完整原生固件模板，因此脚本中的 native 检查会报告 9043；**在线编辑器的实际 ESP32 编译下载另行验证**，不能把模拟器编译当成固件编译。

测试分别使用确定性网络替身和线上 Maker 内置的原版 MQTT 协议库；没有连接真实 Broker。这些测试不替代板上的无线、TLS、内存和长时稳定性验证。

详细版本、证据和未完成项见 [VALIDATION.md](VALIDATION.md)。

## 实现依据

使用 [`//% block` 与事件参数注解](https://makecode.com/defining-blocks) 暴露中文工具箱；依赖 [`mqtt.Client`](https://github.com/microsoft/pxt-common-packages/blob/master/libs/mqtt/mqtt.ts) 与 [ESP32 网络驱动](https://github.com/microsoft/pxt-common-packages/blob/master/libs/wifi---esp32/controller.ts)。主题在统一接收事件中精确过滤，避免官方按主题回调的前缀匹配行为。

扩展代码使用 MIT 许可证；官方库通过依赖加载，不在本目录复制分发，遵循各自的许可证。

for PXT/maker
