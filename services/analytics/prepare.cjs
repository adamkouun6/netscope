const fs=require('node:fs');
const w=require('world-atlas/countries-50m.json');
const g=require('topojson-client').feature(w,w.objects.countries).features;
const c=require('world-countries');
fs.mkdirSync('test-results',{recursive:true});
fs.writeFileSync('test-results/globe.json',JSON.stringify(g.map(f=>[c.find(i=>i.ccn3===f.id)?.cca2,f.geometry]).filter(([id])=>id)));
fs.writeFileSync('test-results/cities.json',JSON.stringify(require('../../src/lib/service-data.ts').cities));

