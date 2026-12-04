const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const rootDir=path.resolve(__dirname,'..'),cache=path.resolve(__dirname,'../.test-cache');
const s={console,setTimeout,clearTimeout,setInterval,clearInterval,TextEncoder,TextDecoder,Buffer,Promise,atob,btoa};s.self=s;
vm.runInNewContext(fs.readFileSync(path.join(cache,'pxtworker.js'),'utf8'),s);
const bundle=JSON.parse(fs.readFileSync(path.join(cache,'target.json')));s.pxt.setAppTarget(bundle);s.pxt.options={};
const project={'pxt.json':JSON.stringify({name:'ESP32 中文 MQTT 示例',dependencies:{'espressif-esp32-devkit-c':'*',mqtt:'*',net:'*'},files:['main.ts','main.blocks','custom.ts'],preferredEditor:'blocksprj'}),
    'main.ts':fs.readFileSync(path.join(rootDir,'test.ts'),'utf8'),'custom.ts':fs.readFileSync(path.join(rootDir,'main.ts'),'utf8')};
const host={readFile:(pkg,name)=>(pkg.id==='this'?project:bundle.bundledpkgs[pkg.id])?.[name],
    writeFile:(pkg,name,data)=>{(pkg.id==='this'?project:bundle.bundledpkgs[pkg.id])[name]=data;},
    getHexInfoAsync:async()=>null,cacheStoreAsync:async()=>{},cacheGetAsync:async()=>null,downloadPackageAsync:async()=>{}};
(async()=>{
    const pkg=new s.pxt.MainPackage(host);await pkg.loadAsync();
    const opts=await pkg.getCompileOptionsAsync({...pkg.getTargetOptions(),isNative:false});opts.ast=true;
    // Compile every exported function, including the advanced cleanup block.
    const main=opts.fileSystem['main.ts'];opts.fileSystem['main.ts']+='\nesp32iot.disconnectMQTT();esp32iot.forgetWiFi("lab");';
    const coverage=s.pxtc.compile(opts);assert.equal(coverage.success,true,JSON.stringify(coverage.diagnostics));
    opts.fileSystem['main.ts']=main;
    const result=s.pxtc.compile(opts);assert.equal(result.success,true,JSON.stringify(result.diagnostics));
    const apis=s.pxtc.getApiInfo(result.ast,opts.jres);
    const blocks=Object.values(apis.byQName).filter(a=>a.namespace==='esp32iot'&&a.attributes.blockId);
    assert.equal(blocks.length,11);assert.equal(new Set(blocks.map(b=>b.attributes.blockId)).size,11);
    assert.equal(apis.byQName.esp32iot.attributes.block,'ESP32 物联网');
    const dec=s.pxtc.decompile(result.ast,opts,'main.ts');assert.equal(dec.success,true,JSON.stringify(dec.diagnostics));
    project['main.blocks']=dec.outfiles['main.blocks'];assert.ok(!project['main.blocks'].match(/type="(?:typescript|ts_statement|ts_expression)"/));
    assert.ok(project['main.blocks'].includes('HANDLER_DRAG_PARAM_topic'));assert.ok(project['main.blocks'].includes('HANDLER_DRAG_PARAM_text'));
    fs.mkdirSync(path.join(rootDir,'examples'),{recursive:true});
    const packed={meta:{cloudId:s.pxt.CLOUD_ID+'maker',targetVersions:bundle.versions,editor:'blocksprj',name:'ESP32 中文 MQTT 示例'},source:JSON.stringify(project)};
    fs.writeFileSync(path.join(cache,'example.json'),JSON.stringify(packed));
    const compressed=require('node:child_process').spawnSync('python3', ['-c',
        'import sys,lzma;sys.stdout.buffer.write(lzma.compress(sys.stdin.buffer.read(),format=lzma.FORMAT_ALONE))'],
        {input:JSON.stringify(packed)});
    assert.equal(compressed.status,0,compressed.stderr.toString());
    fs.writeFileSync(path.join(rootDir,'examples/esp32-mqtt-zh.mkcd'),compressed.stdout);
    // Native compilation is checked separately; never substitute a fake firmware template.
    opts.target.isNative=true;
    const native=s.pxtc.compile(opts);
    const report={target:bundle.versions,compile:true,blocks:blocks.map(b=>({id:b.attributes.blockId,label:b.attributes.block})),
        decompile:true,greyBlocks:false,native:{success:native.success,diagnostics:native.diagnostics}};
    fs.writeFileSync(path.join(cache,'compile-report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report,null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
