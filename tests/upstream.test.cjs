const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const cache=path.resolve(__dirname,'../.test-cache');
const s={console,setTimeout,clearTimeout,setInterval,clearInterval,TextEncoder,TextDecoder,Buffer};s.self=s;
vm.runInNewContext(fs.readFileSync(path.join(cache,'pxtworker.js'),'utf8'),s);
const bundle=JSON.parse(fs.readFileSync(path.join(cache,'target.json')));
// Adapt the PXT Buffer methods used by the unmodified protocol implementation.
function pbuf(data) {
    const buf=Buffer.from(data);
    buf.concat=other=>pbuf(Buffer.concat([buf,other]));
    buf.slice=(offset,length)=>pbuf(buf.subarray(offset,length===undefined?buf.length:offset+length));
    buf.getNumber=(_format,offset)=>buf.readUInt16BE(offset);
    return buf;
}
function setup(code=0,retained=false) {
    let now=0,serial=0,jobs=[],cancelled=new Set(),sockets=[];
    const schedule=(fn,ms,repeat=0)=>{const id=++serial;jobs.push({id,fn,at:now+ms,repeat});return id;};
    const pause=ms=>{const end=now+ms;while(true){jobs.sort((a,b)=>a.at-b.at);const j=jobs[0];if(!j||j.at>end)break;jobs.shift();if(cancelled.has(j.id))continue;now=j.at;j.fn();if(j.repeat&&!cancelled.has(j.id))jobs.push({...j,at:now+j.repeat});}now=end;};
    const controller={isConnected:true};
    const network={controller,createSocket(host,port,secure){const sock={host,port,secure,frames:[],closed:false,
        onOpen(h){this.open=h;},onMessage(h){this.message=h;},onError(h){this.error=h;},onClose(h){this.closeHandler=h;},
        connect(){this.open();},send(data){this.frames.push(Buffer.from(data));if(data[0]===16)schedule(()=>this.message(pbuf([32,2,0,code])),1);if(data[0]===130&&retained){const topic=Buffer.from('room/a'),body=Buffer.from('保留');schedule(()=>this.message(pbuf([49,2+topic.length+body.length,0,topic.length,...topic,...body])),1);}},
        close(){this.closed=true;this.closeHandler();}};sockets.push(sock);return sock;}};
    const ctx={console:{add(){},log(){},error(){}},ConsolePriority:{Debug:0},net:{instance:()=>network},
        pins:{createBufferFromArray:a=>pbuf(a)},NumberFormat:{UInt16BE:1},
        control:{createBufferFromUTF8:t=>pbuf(Buffer.from(t)),createBuffer:n=>pbuf(Buffer.alloc(n)),millis:()=>now,runInParallel:h=>schedule(h,1)},
        setInterval:(h,ms)=>schedule(h,ms,ms),clearInterval:id=>cancelled.add(id),setTimeout:(h,ms)=>schedule(h,ms),
        pause,pauseUntil:(p,ms)=>{const end=now+ms;while(!p()&&now<end)pause(Math.min(10,end-now));}};
    vm.createContext(ctx);
    for(const source of [bundle.bundledpkgs.mqtt['mqtt.ts'],fs.readFileSync(path.join(__dirname,'../main.ts'),'utf8')])vm.runInContext(s.ts.transpile(source,{target:s.ts.ScriptTarget.ES2017}),ctx);
    return {api:ctx.esp32iot,sockets,pause,network,connect:()=>ctx.esp32iot.connectMQTT('broker.example.com',8883,'unique-device','','',2),ctx};
}
test('official MQTT library uses TLS and receives only exact subscribed UTF-8 messages',()=>{
    const h=setup(),got=[];h.api.onMessage((t,m)=>got.push([t,m]));h.api.subscribe('room/a');assert.equal(h.connect(),true);
    const sock=h.sockets[0];assert.equal(sock.secure,true);assert.equal(sock.port,8883);
    for(const [topic,text] of [['room/ab','wrong'],['room/a','你好']]){const msg=Buffer.from(text);sock.message(h.ctx.mqtt.Protocol.createPublishHeader(topic,msg.length,0,false).concat(msg));}
    h.pause(2);assert.deepEqual(got,[['room/a','你好']]);
});
test('official watchdog reconnects and replays a subscription exactly once',()=>{
    const h=setup();h.api.subscribe('room/a');h.api.subscribe('room/a');h.connect();h.sockets[0].close();h.pause(51000);
    assert.equal(h.sockets.length,2);assert.equal(h.api.mqttConnected(),true);
    for(const sock of h.sockets)assert.equal(sock.frames.filter(f=>f[0]===130).length,1);
});
test('manual stop prevents the official watchdog from reconnecting',()=>{
    const h=setup();h.connect();h.api.disconnectMQTT();h.pause(120000);assert.equal(h.sockets.length,1);assert.equal(h.sockets[0].closed,true);
});
test('upstream authentication refusal returns false and cancels retries',()=>{
    const h=setup(5);assert.equal(h.connect(),false);h.pause(120000);assert.equal(h.sockets.length,1);assert.equal(h.api.mqttConnected(),false);
});
test('publishing serializes real QoS 0 retained MQTT header and UTF-8 body',()=>{
    const h=setup();h.connect();assert.equal(h.api.publish('room/a','你好',true),true);
    const frames=h.sockets[0].frames;assert.equal(frames.at(-2)[0],49);assert.equal(frames.at(-1).toString(),'你好');
});
test('retained message received during initial subscription replay survives until connection is accepted',()=>{
    const h=setup(0,true),messages=[];h.api.onMessage((t,m)=>messages.push([t,m]));h.api.subscribe('room/a');
    assert.equal(h.connect(),true);h.pause(2);assert.deepEqual(messages,[['room/a','保留']]);
});
