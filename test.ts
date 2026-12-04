// 无真实凭据的完整示例；导入后替换占位符。
esp32iot.onMessage(function (topic, text) {
    console.log(topic + ": " + text);
});
esp32iot.onConnectionChanged(function (state) {
    if (state) {
        console.log("MQTT 已连接");
    } else {
        console.log("MQTT 已断开");
    }
});
if (!esp32iot.subscribe("lab/esp32/command")) {
    console.log(esp32iot.lastError());
}
if (esp32iot.connectWiFi("YOUR_WIFI", "YOUR_WIFI_PASSWORD", 30)) {
    if (!esp32iot.connectMQTT("broker.example.com", 8883, "esp32-001", "YOUR_USER", "YOUR_MQTT_PASSWORD", 30)) {
        console.log(esp32iot.lastError());
    }
} else {
    console.log(esp32iot.lastError());
}
loops.forever(function () {
    if (esp32iot.wifiConnected() && esp32iot.mqttConnected()) {
        if (!esp32iot.publish("lab/esp32/status", "你好", false)) {
            console.log(esp32iot.lastError());
        }
    }
    pause(5000);
});
