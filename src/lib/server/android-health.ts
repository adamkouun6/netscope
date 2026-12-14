import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdir,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {androidApps,type AndroidReport,type MobileStatus} from '../app-health';

const execute=promisify(execFile);
async function adb(...args:string[]){
 const {stdout}=await execute('adb',['-s','emulator-5584',...args],{windowsHide:true,timeout:18000,maxBuffer:2048*1024});
 return stdout.trim();
}
export function screenStatus(pkg:string,activities:string,xml:string):MobileStatus{
 const active=activities.split('\n').find(line=>line.includes('topResumedActivity=')||line.includes('mResumedActivity:'));
 if(active?.includes('permissioncontroller/'))return 'blocked';
 if(!active?.includes(' '+pkg+'/')||!xml.includes('package="'+pkg+'"'))return 'unknown';
 if(pkg==='com.google.android.youtube'&&!xml.includes(pkg+':id/pivot_bar'))return 'unknown';
 if(pkg===androidApps.YouTube&&xml.includes('text="AndroidDevelopers" resource-id="'+pkg+':id/search_query"')
    &&xml.includes(pkg+':id/results')&&xml.includes(pkg+':id/thumbnail_layout'))return 'search';
 return 'opened';
}
async function verify(){
 const name=await adb('emu','avd','name');
 if(name.split(/\r?\n/)[0].trim()!=='NetScopeCheck'||await adb('shell','getprop','sys.boot_completed')!=='1')throw Error('Dedicated emulator not ready');
}
export async function androidPass(){
 await verify();
 const version=await adb('shell','getprop','ro.build.version.release');
 const apps:AndroidReport['apps']={};
 const list=await adb('shell','pm','list','packages');
 const installed=new Set(list.split(/\r?\n/).map(s=>s.trim()));
 if(!installed.has('package:android'))throw Error('Package list unavailable');
 for(const [name,pkg] of Object.entries(androidApps)){
   if(!installed.has('package:'+pkg)){apps[name]='missing';continue}
   await verify();
   apps[name]='unknown';
   try{
     const intent=pkg===androidApps.YouTube?['android.intent.action.SEARCH','-e','query','AndroidDevelopers']:
       ['android.intent.action.MAIN','-c','android.intent.category.LAUNCHER'];
     const start=await adb('shell','am','start','-W','-a',...intent,'-p',pkg);
     if(!/Status: ok/.test(start))continue;
     await delay(4500);
     const active=await adb('shell','dumpsys','activity','activities');
     const xml=await adb('exec-out','uiautomator','dump','/dev/tty');
     apps[name]=screenStatus(pkg,active,xml);
   }catch{/* A failed observation does not prove an outage. */}
   finally{
     await verify();
     await adb('shell','input','keyevent','HOME');
   }
 }
 const report:AndroidReport={apps,at:Date.now(),version};
 const folder=join(process.cwd(),'data','geo-monitor');
 await mkdir(folder,{recursive:true});
 const path=join(folder,'android.json');
 await writeFile(path+'.tmp',JSON.stringify(report));
 await rename(path+'.tmp',path);
 return report;
}
export function startAndroid(){
 async function tick(){
   try{await androidPass()}catch{console.warn('NetScopeCheck Android unavailable')}
   setTimeout(tick,960000).unref();
 }
 void tick();
}
