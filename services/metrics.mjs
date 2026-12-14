import {createServer} from 'node:http';
export function formatMetrics(s){
 const series={requests_total:s.total,errors_total:s.errors,active:s.active,cpu_percent:s.cpu,rss_mib:s.rss,loop_p95_ms:s.lag};
 const lines=[];
 for(const [key,value] of Object.entries(series)){
   const name='netscope_'+key;
   lines.push('# TYPE '+name+(key.endsWith('_total')?' counter':' gauge'),name+' '+value);
 }
 lines.push('# TYPE netscope_response_ms gauge');
 for(const key of ['p50','p95','p99']) lines.push('netscope_response_ms{percentile="'+key+'"} '+s[key]);
 return lines.join('\n')+'\n';
}
export function exporter(metrics,host,port=9091){
 return createServer({headersTimeout:5000,requestTimeout:10000},(req,res)=>{
   if(req.url!=='/metrics'||req.method!=='GET'){res.writeHead(404);res.end();return}
   res.writeHead(200,{'Content-Type':'text/plain; version=0.0.4; charset=utf-8','Cache-Control':'no-store'});
   res.end(formatMetrics(metrics.snapshot()));
 }).listen(port,host);
}
