const fs=require('node:fs');
const {merge}=require('./merge.mjs');
const file='public/analytics/speed.json';
const [quarter,suffix='']=process.argv.slice(2);
if(!/^20\d\d-Q[1-4]$/.test(quarter)||!/^\d*$/.test(suffix))throw Error('Specify YYYY-Q1 through YYYY-Q4 and optional numeric file suffix');
const data=JSON.parse(fs.readFileSync(file,'utf8'));
const updated=merge(data,'test-results',suffix,quarter);
fs.writeFileSync(file+'.tmp',JSON.stringify(updated));
fs.renameSync(file+'.tmp',file);
