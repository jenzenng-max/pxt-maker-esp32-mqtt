const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const worker=path.resolve(__dirname,'../.test-cache/pxtworker.js');
const compiler={console,setTimeout,clearTimeout,setInterval,clearInterval,TextEncoder,TextDecoder,Buffer}; compiler.self=compiler;
vm.runInNewContext(fs.readFileSync(process.env.PXT_WORKER||worker,'utf8'),compiler);
function setup(mode='success') {
    let now=0, jobs=[], clients=[], saved={}, state=[];
    const later=(fn,ms=1)=>jobs.push({fn,at:now+ms});
    function pause(ms){const end=now+ms; while(true){jobs.sort((a,b)=>a.at-b.at); if(!jobs.length||jobs[0].at>end)break;const j=jobs.shift();now=j.at;j.fn();}now=end;}
    const controller={isConnected:false,connectAP(ssid){this.isConnected=true;this.ssid=ssid;return true;},autoconnect(){},connect(){this.isConnected=true;this.ssid=Object.keys(saved)[0];return true;},disconnect(){this.isConnected=false;}};
    class Client {
        constructor(opt){this.opt=opt;this.status=0;this.handlers={};this.subs=[];this.sent=[];this.closes=0;clients.push(this);}
        on(e,h){(this.handlers[e]||= []).push(h);}
        emit(e,v){for(const h of this.handlers[e]||[])h(v);}
        get connected(){return this.status>=2;}
        connect(){this.status=1; if(mode==='late-ack'){later(()=>this.ack(),1001);pause(1100);} if(mode==='suspended'){pause(20);later(()=>this.ack());} if(mode==='success')later(()=>this.ack()); if(mode==='error')later(()=>this.emit('error','bad password'));}
        ack(){this.emit('connected');this.status=2;}
        disconnect(){this.closes++;this.status=0;this.emit('disconnected');}
        subscribe(t){this.subs.push(t);}
        publish(t,m,q,r){this.sent.push({t,m,q,r});}
    }
    const ctx={mqtt:{Client,Status:{Disconnected:0,Connecting:1,Connected:2,Sending:3}},ConsolePriority:{Silent:100,Debug:0},
        net:{instance:()=>({controller}),updateAccessPoint:(s,p)=>saved[s]=p,clearAccessPoint:s=>delete saved[s]},
        control:{millis:()=>now,runInParallel:h=>later(h),createBufferFromUTF8:s=>Buffer.from(s)},
        pause,pauseUntil:(p,ms)=>{const end=now+ms;while(!p()&&now<end)pause(Math.min(10,end-now));},console};
    vm.createContext(ctx);
    vm.runInContext(compiler.ts.transpile(fs.readFileSync(path.join(__dirname,'../main.ts'),'utf8'), {target: compiler.ts.ScriptTarget.ES2017}),ctx);
    const api=ctx.esp32iot;
    api.onConnectionChanged(s=>state.push(s));
    return {api,clients,controller,saved,state,pause,later,connect:()=>api.connectMQTT('broker.example.com',8883,'device-1','','',1)};
}
test('Wi-Fi reports result and can erase saved credentials',()=>{const h=setup();assert.equal(h.api.connectWiFi('lab','placeholder',5),true);assert.equal(h.api.wifiConnected(),true);h.api.forgetWiFi('lab');assert.equal(h.saved.lab,undefined);});
test('TLS connection succeeds only after MQTT acknowledgement',()=>{const h=setup();h.controller.isConnected=true;assert.equal(h.connect(),true);assert.equal(h.api.mqttConnected(),true);h.pause(2);assert.deepEqual(h.state,[true]);assert.equal(h.clients[0].opt.port,8883);});
test('unconnected Wi-Fi prevents MQTT allocation',()=>{const h=setup();assert.equal(h.connect(),false);assert.equal(h.clients.length,0);assert.match(h.api.lastError(),/Wi-Fi/);});
test('timeout closes client and suppresses late acknowledgement',()=>{const h=setup('timeout');h.controller.isConnected=true;assert.equal(h.connect(),false);const c=h.clients[0];assert.ok(c.closes);c.ack();h.pause(2);assert.equal(h.api.mqttConnected(),false);assert.deepEqual(h.state,[]);});
test('authentication error terminates connection without leaking server text',()=>{const h=setup('error');h.controller.isConnected=true;assert.equal(h.connect(),false);assert.doesNotMatch(h.api.lastError(),/bad password/);assert.ok(h.clients[0].closes);});
test('subscriptions before connect are deduplicated and retained for replacement client',()=>{const h=setup();h.api.subscribe('room/a');h.api.subscribe('room/a');h.controller.isConnected=true;h.connect();assert.deepEqual(h.clients[0].subs,['room/a']);h.connect();assert.deepEqual(h.clients[1].subs,['room/a']);});
test('exact topics and per-message callback values survive separate deliveries',()=>{const h=setup();const received=[];h.api.onMessage((t,m)=>received.push([t,m]));h.api.subscribe('room/a');h.controller.isConnected=true;h.connect();const c=h.clients[0];c.emit('receive',{topic:'room/ab',content:Buffer.from('wrong')});c.emit('receive',{topic:'room/a',content:Buffer.from('甲')});c.emit('receive',{topic:'room/a',content:Buffer.from('乙')});h.pause(5);assert.deepEqual(received,[['room/a','甲'],['room/a','乙']]);});
test('old client events cannot poison replacement client',()=>{const h=setup();h.controller.isConnected=true;h.connect();const old=h.clients[0];h.connect();old.emit('disconnected');old.emit('error','secret');h.pause(2);assert.equal(h.api.mqttConnected(),true);assert.equal(h.api.lastError(),'');});
test('disconnect stops retry and emits only one disconnected transition',()=>{const h=setup();h.controller.isConnected=true;h.connect();const c=h.clients[0];h.api.disconnectMQTT();h.api.disconnectMQTT();c.connect();h.pause(2);assert.equal(h.api.mqttConnected(),false);assert.deepEqual(h.state,[true,false]);});
test('publishing is guarded and preserves UTF-8 text and retain flag',()=>{const h=setup();assert.equal(h.api.publish('room/a','甲',false),false);h.controller.isConnected=true;h.connect();assert.equal(h.api.publish('room/a','甲',true),true);assert.deepEqual(h.clients[0].sent,[{t:'room/a',m:'甲',q:0,r:true}]);assert.equal(h.api.publish('room/+','x',false),false);assert.equal(h.api.publish('room/a','中'.repeat(400),false),false);});
test('invalid parameters never allocate a client',()=>{const h=setup();h.controller.isConnected=true;for(const [host,port,id] of [['',8883,'x'],['mqtt://host',8883,'x'],['host',1883,'x'],['host',8883,'']])assert.equal(h.api.connectMQTT(host,port,id,'','',1),false);assert.equal(h.clients.length,0);assert.equal(h.api.subscribe('room/#'),false);});
test('state events wait for upstream state mutation and suppress duplicates',()=>{const h=setup();h.controller.isConnected=true;h.connect();const c=h.clients[0];c.emit('disconnected');c.status=0;h.pause(2);c.emit('disconnected');h.pause(2);c.ack();h.pause(2);assert.deepEqual(h.state,[true,false,true]);});
test('Wi-Fi explicitly selects the requested SSID even with old saved networks',()=>{const h=setup();h.saved.old='old-placeholder';assert.equal(h.api.connectWiFi('new-lab','placeholder',5),true);assert.equal(h.controller.ssid,'new-lab');});
test('subscription count and UTF-8 bounds are enforced',()=>{const h=setup();for(let i=0;i<16;i++)assert.equal(h.api.subscribe('room/'+i),true);assert.equal(h.api.subscribe('room/0'),true);assert.equal(h.api.subscribe('room/16'),false);assert.equal(h.api.subscribe('中'.repeat(43)),false);});
test('invalid host syntax and non-finite timeout do not reach the network',()=>{const h=setup();h.controller.isConnected=true;for(const host of ['1.2.3.4','broker\n.example.com','-broker.example.com','broker..com'])assert.equal(h.api.connectMQTT(host,8883,'x','','',1),false);assert.equal(h.api.connectMQTT('broker.example.com',8883,'x','','',NaN),false);assert.equal(h.clients.length,0);});
test('manual disconnect while native connect is suspended defers disposal and blocks replacement',()=>{
    const h=setup('suspended');h.controller.isConnected=true;
    h.later(()=>{
        h.api.disconnectMQTT();
        assert.equal(h.clients[0].closes,0);
        assert.equal(h.connect(),false);
        assert.match(h.api.lastError(),/正在结束/);
        assert.equal(h.clients.length,1);
    },1);
    assert.equal(h.connect(),false);h.pause(2);
    assert.equal(h.api.mqttConnected(),false);assert.ok(h.clients[0].closes);
});
test('CONNACK past the initial deadline never emits a connected state',()=>{
    const h=setup('late-ack');h.controller.isConnected=true;
    assert.equal(h.connect(),false);h.pause(2);
    assert.deepEqual(h.state,[]);assert.equal(h.api.mqttConnected(),false);
});
test('manual cancellation of a pending connection records its cause',()=>{
    const h=setup('suspended');h.controller.isConnected=true;
    h.later(()=>h.api.disconnectMQTT(),1);
    assert.equal(h.connect(),false);assert.match(h.api.lastError(),/取消/);
});
test('cancellation after CONNACK but before the initial call accepts still records a cause',()=>{
    const h=setup();h.controller.isConnected=true;h.later(()=>h.api.disconnectMQTT(),2);
    assert.equal(h.connect(),false);assert.match(h.api.lastError(),/取消/);
});
