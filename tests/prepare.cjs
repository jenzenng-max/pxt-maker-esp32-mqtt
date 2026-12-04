// Download only official, pinned MakeCode resources; no npm dependencies or install scripts.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm');
const cache=path.resolve(__dirname,'../.test-cache');
const lockPath=path.join(__dirname,'resources.json');
const locked=fs.existsSync(lockPath)?JSON.parse(fs.readFileSync(lockPath,'utf8')):null;
const resources={
 'pxtworker.js':'https://cdn.makecode.com/commit/087336b66c30a76b403d68ee39b3694dd6c17c45/pxtworker.js',
 'target.js':'https://cdn.makecode.com/blob/f9bf8f486b8035214b0f3a3e052ee2985c2c6558/target.js'
};
(async()=>{fs.mkdirSync(cache,{recursive:true});const hashes={};for(const [name,url] of Object.entries(resources)){
    const response=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error(`${response.status}: ${url}`);
    const data=Buffer.from(await response.arrayBuffer());
    const sha256=crypto.createHash('sha256').update(data).digest('hex');
    if(locked && locked[name]?.sha256!==sha256)throw Error('Official resource hash changed: '+name);
    fs.writeFileSync(path.join(cache,name),data);
    hashes[name]={url,sha256};
}const ctx={};vm.runInNewContext(fs.readFileSync(path.join(cache,'target.js'),'utf8'),ctx);
fs.writeFileSync(path.join(cache,'target.json'),JSON.stringify(ctx.pxtTargetBundle));
fs.writeFileSync(path.join(cache,'resources.json'),JSON.stringify(hashes,null,2));console.log(ctx.pxtTargetBundle.versions);
})().catch(e=>{console.error(e.message);process.exitCode=1;});
