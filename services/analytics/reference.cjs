const fs=require('fs'),{domainToUnicode}=require('url');
const read=k=>fs.readFileSync('test-results/stat-'+k,'utf8');
const out=(name,val)=>{console.log(name,val.length,val[0]);fs.mkdirSync('public/analytics',{recursive:true});fs.writeFileSync('public/analytics/'+name+'.json',JSON.stringify(val))};
const clean=s=>s.replace(/<[^>]*>/g,'').replaceAll('&amp;','&').replaceAll('&#39;',"'").replaceAll('&nbsp;',' ').replace(/\s+/g,' ').trim();
for(const k of ['content_management','web_hosting','email_server','dns_server','top_level_domain']){
const data=[];
for(const row of read(k).split('<tr><th><a href=').slice(1)){
const title=row.match(/^"https:\/\/w3techs.com\/technologies\/details\/[^"]+">([^<]+)<\/a>/)?.[1];
const vals=Array.from(row.matchAll(/<td>(less than )?([\d.]+)%<\/table>/g),m=>m[1]?'<0,1':+m[2]);
if(title&&vals.length)data.push([clean(title),...vals.slice(0,k==='content_management'?2:1)]);
}
out(k,data.slice(0,100))
}
const zones=read('zones').split('<tbody>')[1].split('</tbody>')[0].split('</tr>').map(row=>row.split('</td>').map(clean)).filter(a=>a[1]==='Active').map(([n,,t,o])=>[n,({'Country Code':'Національна','Generic':'Загальна','Sponsored':'Спонсорована','Infrastructure':'Інфраструктура','Generic Restricted':'Обмежена'})[t]||t,o]);
out('zones',zones);
const asns=JSON.parse(read('asn')).data.countries[0],names=new Map(read('names').split('\n').map(s=>[+s.split(' ')[0],s.slice(s.indexOf(' ')+1).replace(/, [A-Z]{2}$/,'').trim()]));
const data=['routed','non_routed'].flatMap(k=>Array.from(asns[k].matchAll(/AsnSingle\((\d+)\)/g),m=>['AS'+m[1],names.get(+m[1])||'—',k==='routed'?'Так':'Ні']));
console.log(asns.stats,data.length);
out('asn',data.sort((a,b)=>Number(a[0].slice(2))-Number(b[0].slice(2))));
const stat={},labels=new Intl.DisplayNames('uk',{type:'region'});
for(const l of read('atlas').split('\n')){
const [,cc,kind,,v,,status]=l.split('|');
if(!/^[A-Z]{2}$/.test(cc)||['ZZ','EU','AP'].includes(cc)||!['assigned','allocated'].includes(status))continue;
const a=stat[cc]??=[labels.of(cc)+' · '+cc,0,0,0];
if(kind==='asn')a[1]+=+v;
if(kind==='ipv4')a[2]+=+v;
if(kind==='ipv6')a[3]++;
}
out('atlas',Object.values(stat).sort((a,b)=>b[1]-a[1]));
console.log(stat.UA);

