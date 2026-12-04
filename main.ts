/** ESP32 DevKit-C 的 Wi-Fi 与 MQTT over TLS。 */
//% color=#007A78 weight=90 icon="\uf1eb" block="ESP32 物联网"
//% groups='["Wi-Fi", "MQTT", "事件", "状态"]'
namespace esp32iot {
    // The upstream watchdog calls these virtual methods too. Do not free a
    // native TLS socket while its synchronous connect fiber is suspended.
    class ManagedClient extends mqtt.Client {
        stopped: boolean;
        opening: boolean;
        accepted: boolean;
        constructor(options: mqtt.IConnectionOptions) {
            super(options);
            this.stopped = false;
            this.opening = false;
            this.accepted = false;
        }
        connect() {
            if (this.stopped || this.opening) return;
            this.opening = true;
            try {
                super.connect();
            } finally {
                this.opening = false;
                if (this.stopped) super.disconnect();
            }
        }
        disconnect() {
            if (!this.opening) super.disconnect();
        }
        // A watchdog retry invokes disconnect then connect; it must be able
        // to reconnect unless the wrapper explicitly stopped this client.
        stop() {
            this.stopped = true;
            if (!this.opening) super.disconnect();
        }
    }

    let client: ManagedClient;
    let retiring: ManagedClient;
    let errorText = "";
    let reportedConnected = false;
    let topics: string[] = [];
    let messageHandlers: ((topic: string, text: string) => void)[] = [];
    let stateHandlers: ((state: boolean) => void)[] = [];

    function fail(message: string): boolean {
        errorText = message;
        return false;
    }

    function controller(): net.Controller {
        const network = net.instance();
        return network ? network.controller : null;
    }

    function timeoutMS(seconds: number): number {
        if (seconds != seconds || seconds < 1 || seconds > 120) return 0;
        return Math.floor(seconds * 1000);
    }

    function validHost(host: string): boolean {
        if (!host || host.length > 253) return false;
        const allowed = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-";
        let hasLetter = false;
        for (const label of host.split(".")) {
            if (!label || label.length > 63 || label.charAt(0) == "-"
                || label.charAt(label.length - 1) == "-") return false;
            for (let i = 0; i < label.length; i++) {
                const index = allowed.indexOf(label.charAt(i));
                if (index < 0) return false;
                if (index < 52) hasLetter = true;
            }
        }
        return hasLetter;
    }

    function validTopic(topic: string): boolean {
        return !!topic && topic.indexOf("+") < 0 && topic.indexOf("#") < 0
            && topic.indexOf("\u0000") < 0
            && control.createBufferFromUTF8(topic).length <= 128;
    }

    function report(connected: boolean) {
        if (reportedConnected == connected) return;
        reportedConnected = connected;
        const state = connected;
        for (const handler of stateHandlers) {
            control.runInParallel(() => handler(state));
        }
    }

    /** 连接 2.4 GHz Wi-Fi。凭据保存在设备设置中。等待时间为 1–120 秒，原生 Wi-Fi 调用可能延迟返回。 */
    //% blockId=maker_wifi_connect block="连接 Wi-Fi 名称 $ssid 密码 $password 等待 $seconds 秒"
    //% group="Wi-Fi" weight=100 ssid.defl="YOUR_WIFI" password.defl="YOUR_PASSWORD"
    //% seconds.defl=30 seconds.min=1 seconds.max=120 inlineInputMode=external
    export function connectWiFi(ssid: string, password: string, seconds: number = 30): boolean {
        errorText = "";
        const wait = timeoutMS(seconds);
        if (!wait || !ssid || ssid.indexOf("\u0000") >= 0
            || control.createBufferFromUTF8(ssid).length > 32)
            return fail("Wi-Fi 名称或等待时间无效");
        const c = controller();
        if (!c) return fail("未找到 ESP32 Wi-Fi 驱动，请选择 ESP32 DevKit-C");
        stopMQTT();
        c.disconnect();
        net.updateAccessPoint(ssid, password);
        const deadline = control.millis() + wait;
        try {
            if (c.connectAP(ssid, password) && c.ssid == ssid && control.millis() <= deadline) {
                c.autoconnect();
                return true;
            }
            c.disconnect();
        } catch (e) {
            c.disconnect();
        }
        return fail("Wi-Fi 连接失败或超时，请检查名称、密码和 2.4 GHz 网络");
    }

    /** Wi-Fi 当前是否已获得连接。 */
    //% blockId=maker_wifi_connected block="Wi-Fi 已连接？" group="Wi-Fi" weight=90
    export function wifiConnected(): boolean {
        const c = controller();
        return !!c && c.isConnected;
    }

    /** 删除指定名称的已保存 Wi-Fi 凭据，并断开网络。 */
    //% blockId=maker_wifi_forget block="忘记 Wi-Fi $ssid" group="Wi-Fi" advanced=true
    export function forgetWiFi(ssid: string) {
        stopMQTT();
        const c = controller();
        if (c) c.disconnect();
        net.clearAccessPoint(ssid);
    }

    /** 连接 MQTT TLS，使用服务器域名和可信证书。默认 8883，禁止明文端口 1883。
     * 原生 TLS 调用最多可能额外等待约 30 秒；返回失败后不会继续本次重试。
     */
    //% blockId=maker_mqtt_connect block="连接 MQTT TLS 域名 $host 端口 $port 客户端 ID $clientId 用户名 $username 密码 $password 等待 $seconds 秒"
    //% group="MQTT" weight=100 inlineInputMode=external
    //% host.defl="broker.example.com" port.defl=8883 port.min=1 port.max=65535
    //% clientId.defl="esp32-001" username.defl="" password.defl=""
    //% seconds.defl=30 seconds.min=1 seconds.max=120
    export function connectMQTT(host: string, port: number = 8883, clientId: string = "esp32-001",
        username: string = "", password: string = "", seconds: number = 30): boolean {
        errorText = "";
        const wait = timeoutMS(seconds);
        if (!wait || !validHost(host)
            || port < 1 || port > 65535 || port != Math.floor(port) || port == 1883
            || !clientId || clientId.indexOf("\u0000") >= 0
            || control.createBufferFromUTF8(clientId).length > 128
            || control.createBufferFromUTF8(username).length > 128
            || control.createBufferFromUTF8(password).length > 256)
            return fail("MQTT 参数无效：请填写域名、TLS 端口和客户端 ID");
        if (!wifiConnected()) return fail("请先连接 Wi-Fi");
        if (retiring && retiring.opening) return fail("上一次 TLS 连接正在结束，请稍后重试");
        stopMQTT();
        if (retiring && retiring.opening) return fail("上一次 TLS 连接正在结束，请稍后重试");
        const c = new ManagedClient({ host: host, port: port, clientId: clientId,
            username: username, password: password });
        // Do not echo upstream diagnostic strings containing user input.
        c.logPriority = 100;
        client = c;
        let rejected = false;
        let pendingTopics: string[] = [];
        let pendingTexts: string[] = [];
        c.on("connected", () => {
            // Upstream emits before setting Status.Connected.
            control.runInParallel(() => {
                if (c.accepted && client == c && !c.stopped && c.connected) {
                    errorText = "";
                    report(true);
                }
            });
        });
        c.on("disconnected", () => {
            if (c.accepted && client == c) report(false);
        });
        c.on("error", () => {
            if (client != c) return;
            errorText = "MQTT 连接或通信失败，请检查 TLS 证书、网络和账号";
            if (!c.accepted) rejected = true;
        });
        c.on("receive", (value) => {
            if (client != c || c.stopped) return;
            const msg = value as mqtt.IMessage;
            if (!msg || topics.indexOf(msg.topic) < 0 || !msg.content || msg.content.length > 1024) return;
            const topic = msg.topic;
            const text = msg.content.toString();
            if (!c.accepted) {
                if (pendingTopics.length >= 16) {
                    rejected = true;
                    errorText = "MQTT 初始消息超过 16 条，请连接成功后再订阅";
                } else {
                    pendingTopics.push(topic);
                    pendingTexts.push(text);
                }
                return;
            }
            deliver(c, topic, text);
        });
        for (const topic of topics) c.subscribe(topic);
        const deadline = control.millis() + wait;
        try {
            c.connect();
            const remaining = deadline - control.millis();
            if (remaining > 0) pauseUntil(() => client != c || c.connected || rejected, remaining);
            if (client == c && c.connected && !rejected && control.millis() <= deadline) {
                c.accepted = true;
                report(true);
                for (let i = 0; i < pendingTopics.length; i++) {
                    deliver(c, pendingTopics[i], pendingTexts[i]);
                }
                pendingTopics = [];
                pendingTexts = [];
                errorText = "";
                return true;
            }
        } catch (e) {
            if (client == c) errorText = "MQTT TLS 连接失败";
        }
        if (client == c) {
            stopMQTT();
            if (!errorText) errorText = "MQTT 连接超时，已停止本次连接";
        }
        return false;
    }

    /** 是否已收到 Broker 的 MQTT 连接确认。 */
    //% blockId=maker_mqtt_connected block="MQTT 已连接？" group="MQTT" weight=90
    export function mqttConnected(): boolean {
        return !!client && client.accepted && !client.stopped && client.connected && wifiConnected();
    }

    /** 发布 UTF-8 文本（最多 1024 字节），QoS 0。成功表示已提交发送，不表示 Broker 确认。 */
    //% blockId=maker_mqtt_publish block="发布 MQTT 主题 $topic 文本 $text 保留消息 $retained"
    //% group="MQTT" weight=80 topic.defl="lab/esp32/status" text.defl="你好" retained.defl=false
    export function publish(topic: string, text: string, retained: boolean = false): boolean {
        errorText = "";
        if (!validTopic(topic)) return fail("主题必须为 1–128 字节的精确主题，不含 + 或 #");
        if (control.createBufferFromUTF8(text).length > 1024) return fail("消息超过 1024 字节");
        if (!mqttConnected()) return fail("MQTT 尚未连接，消息未发送");
        try {
            client.publish(topic, text, 0, retained);
            return true;
        } catch (e) {
            return fail("MQTT 发送失败");
        }
    }

    /** 登记精确主题（最多 16 个），可在连接前调用。重复主题只订阅一次。 */
    //% blockId=maker_mqtt_subscribe block="订阅 MQTT 主题 $topic" group="MQTT" weight=70
    //% topic.defl="lab/esp32/command"
    export function subscribe(topic: string): boolean {
        errorText = "";
        if (!validTopic(topic)) return fail("订阅只支持 1–128 字节的精确主题，不含 + 或 #");
        if (topics.indexOf(topic) >= 0) return true;
        if (topics.length >= 16) return fail("最多订阅 16 个主题");
        // No upstream per-topic handler: upstream prefix matching is broader
        // than an MQTT exact topic. Filter the receive event above instead.
        try {
            if (client) client.subscribe(topic);
        } catch (e) {
            return fail("MQTT 订阅发送失败，请重新连接后再试");
        }
        topics.push(topic);
        return true;
    }

    function deliver(c: ManagedClient, topic: string, text: string) {
        for (const handler of messageHandlers) {
            control.runInParallel(() => {
                if (client == c && !c.stopped) handler(topic, text);
            });
        }
    }

    /** 收到已订阅主题的文本时执行，参数属于本条消息。请在启动时注册。 */
    //% blockId=maker_mqtt_on_message block="当收到 MQTT 消息"
    //% group="事件" weight=100 draggableParameters=reporter
    export function onMessage(handler: (topic: string, text: string) => void) {
        messageHandlers.push(handler);
    }

    /** 连接状态改变时执行。state 为真表示已连接，为假表示已断开。 */
    //% blockId=maker_mqtt_on_state block="当 MQTT 连接状态改变"
    //% group="事件" weight=90 draggableParameters=reporter
    export function onConnectionChanged(handler: (state: boolean) => void) {
        stateHandlers.push(handler);
    }

    /** 主动停止连接和重试；保留已登记主题，供下一次显式连接使用。 */
    //% blockId=maker_mqtt_disconnect block="断开 MQTT" group="MQTT" weight=60
    export function disconnectMQTT() {
        const cancelled = !!client && !client.accepted;
        stopMQTT();
        if (cancelled) errorText = "MQTT 连接已取消";
    }

    function stopMQTT() {
        const c = client;
        client = null;
        if (c) {
            retiring = c;
            c.stop();
        }
        report(false);
    }

    /** 连接、订阅、发布更新诊断；查询及已连接时的断开保留诊断。 */
    //% blockId=maker_mqtt_last_error block="最近一次网络错误" group="状态" weight=100
    export function lastError(): string {
        return errorText;
    }
}
