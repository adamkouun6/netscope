import {speedCommunity} from '@/lib/server/speed-community';
import {backbone} from '@/lib/server/backbone';
import {ids,nodes,endpoints} from '@/lib/nodes';
import {modes} from '@/lib/performance';
import { serviceMap } from '@/lib/server/service-map';
import {serviceSignals} from '@/lib/server/service-signals';
import {appHealth} from '@/lib/server/app-health';
import {snapshot} from '@/lib/server/geo-monitor';
import { complaints } from '@/lib/server/complaints';
import { incidentMap } from '@/lib/server/incident-map';
import { outages } from '@/lib/server/outages';
import { ApiFailure, bodyObject, clientIp, json, limited, nodeName, observed, publicIp } from '@/lib/server/base';
import { identity } from '@/lib/server/identity';
import { exposure } from '@/lib/server/exposure';
import { dnsLookup, dnsPropagation, emailAudit, whoisLookup } from '@/lib/server/lookup';
import { COMMON_PORTS, inspectSite, lookupHostSummary, networkCheck, scanSelfPorts } from '@/lib/server/network';
import { dnsChallenge, dnsObservation, dnsProbeEnabled } from '@/lib/server/privacy';
import { checkDnsbl, lookupMacVendor } from '@/lib/server/security';
import { allowTransfer, countUpload, downloadPayload, issueSpeedToken, speedBytes } from '@/lib/server/speed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Route = { params: Promise<{ tool: string }> };

const handleFailure = (error: unknown) => error instanceof ApiFailure
  ? json({ error: error.message }, error.status, error.status === 429 ? { 'Retry-After': '60' } : undefined)
  : json({ error: 'Джерело даних тимчасово недоступне. Спробуйте ще раз.' }, 502);

function probeHeaders(request: Request) {
  const origin = request.headers.get('origin');
  return origin && (process.env.DASHBOARD_ORIGINS || '').split(',').map((item) => item.trim()).includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : undefined;
}

function publicView(data:unknown,ttl:number){
  return json(data,200,{'Cache-Control':'public, max-age=0, s-maxage='+ttl+', stale-while-revalidate='+ttl});
}

// Short browser lifetime lets Chrome consume the preloaded response without
// revalidating it immediately. The edge still gets the existing 30-second TTL.
function reportView(data:unknown){
  return json(data,200,{'Cache-Control':'public, max-age=5, s-maxage=30'});
}

function labEnabled(request:Request){
  return process.env.NETSCOPE_LAB_ENABLED==='1' && process.env.NET_SCOPE_MODE!=='public'
    && request.headers.get('x-netscope-lab')==='1';
}

function validatePost(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') throw new ApiFailure(403, 'Запит має походити з діагностичної сторінки.');
}

export async function GET(request: Request, route: Route) {
  const { tool } = await route.params;
  if (['speed-session','download','upload'].includes(tool) && !labEnabled(request)) {
    return json({error:'Local measurements disabled'},404);
  }
  const query = new URL(request.url).searchParams;
  try {
    switch (tool) {
      case 'backbone':
        await limited(request,'backbone',60,1200);
        if(query.get('line')==='ukraine')return json(await backbone('ukraine'));
        return publicView(await backbone(query.get('line')??''),60);
      case 'speed-config':
        return json({version:1,engine:3,modes,nodes:ids.filter(id=>id!=='local'||labEnabled(request)).map(id=>({id,name:nodes[id],endpoints:endpoints(id)})),ranking:'/api/speed-community',units:{speed:'Mbps',latency:'ms',cap:'MiB'}});
      case 'speed-community': return publicView(await speedCommunity(request),30);
      case 'geo-availability':
        return reportView(await snapshot());
      case 'app-health':
        await limited(request,'app-health',30,600);
        return reportView(await appHealth());
      case 'service-signals':
        await limited(request,'service-signals',20,400);
        return reportView(await serviceSignals());
      case 'service-map':
        await limited(request,'service-map',20,400);
        return reportView(await serviceMap());
      case 'city-reports':
        await limited(request,'report-read',30,600);
        return json(await complaints());
      case 'incident-map': {
        await limited(request, 'incident-map', 30, 600);
        const layer=query.get('layer');
        if(layer!=='ukraine' && layer!=='world' && layer!=='attacks') return json({error:'Виберіть шар мапи.'},400);
        return publicView(await incidentMap(layer),60);
      }
      case 'outages':
        await limited(request, 'outages', 15, 400);
        return reportView(await outages());
      case 'identity':
        await limited(request, 'identity', 60, 1200);
        return json(await identity(request));
      case 'ip': {
        await limited(request, 'ip', 60, 1200);
        const ip = clientIp(request);
        const visible = publicIp(ip) ? ip : null;
        return json({ ip: visible, family: visible ? visible.includes(':') ? 6 : 4 : null, observedAt: observed() }, 200, probeHeaders(request));
      }
      case 'ip-lookup':
        await limited(request, 'ip-lookup', 20, 300);
        return json(await lookupHostSummary(query.get('target')));
      case 'dnsbl': {
        await limited(request, 'dnsbl', 10, 120);
        const target = query.get('ip') || (await identity(request)).ip;
        return json(await checkDnsbl(target));
      }
      case 'echo':
        await limited(request, 'echo', 180, 2400);
        return json({ node: nodeName(), at: observed() });
      case 'dns':
        await limited(request, 'dns', 16, 200);
        return json(await dnsLookup(query.get('name'), query.get('type')));
      case 'dns-propagation':
        await limited(request, 'dns-propagation', 10, 120);
        return json(await dnsPropagation(query.get('name'), query.get('type')));
      case 'email-audit':
        await limited(request, 'email-audit', 12, 150);
        return json(await emailAudit(query.get('name'), query.get('selector')));
      case 'whois':
      case 'rdap':
        await limited(request, 'whois', 12, 160);
        return json(await whoisLookup(query.get('name') || query.get('query')));
      case 'site-inspect':
        await limited(request, 'site-inspect', 10, 120);
        return json(await inspectSite(query.get('target')));
      case 'mac':
        await limited(request, 'mac', 20, 200);
        return json(await lookupMacVendor(query.get('address')));
      case 'options':
      case 'targets':
        return json({
          node: nodeName(),
          commonPorts: COMMON_PORTS,
          stun: process.env.WEBRTC_STUN_URL || 'stun:stun.l.google.com:19302',
          dnsProbe: dnsProbeEnabled(),
        });
      case 'dns-observation':
        await limited(request, 'dns-observation', 24, 300);
        return json(await dnsObservation(request, query.get('id')));
      case 'download':
        await allowTransfer(request, 'download');
        return downloadPayload(query.has('bytes')?Number(query.get('bytes')):undefined);
      default: return json({ error: 'Маршрут не знайдено.' }, 404);
    }
  } catch (error) { return handleFailure(error); }
}

export async function POST(request: Request, route: Route) {
  const { tool } = await route.params;
  if (['speed-session','download','upload'].includes(tool) && !labEnabled(request)) {
    return json({error:'Local measurements disabled'},404);
  }
  try {
    validatePost(request);
    switch (tool) {
      case 'speed-community': return json(await speedCommunity(request));
      case 'city-reports': return json(await complaints(request));
      case 'network': {
        await limited(request, 'network', 8, 90);
        const body = await bodyObject(request);
        const kind = typeof body.kind === 'string' ? body.kind : null;
        if (kind === 'ports-self') {
          return json(await scanSelfPorts(clientIp(request), body.ports));
        }
        const target = typeof body.target === 'string' ? body.target : null;
        return json(await networkCheck(kind, target, body.ports));
      }
      case 'speed-session':
        await limited(request, 'speed-session', 4, 40);
        return json({ token: issueSpeedToken(request), bytes: speedBytes, node: nodeName() });
      case 'upload':
        await allowTransfer(request, 'upload');
        return json({ bytes: await countUpload(request) });
      case 'exposure':
        // POST only: server.mjs rejects cross-site POSTs, so a third-party page cannot send a visitor's IP to Shodan.
        await limited(request, 'exposure', 10, 600, 600);
        return json(await exposure(clientIp(request)));
      case 'dns-challenge':
        await limited(request, 'dns-challenge', 4, 120);
        return json(await dnsChallenge(request));
      default: return json({ error: 'Маршрут не знайдено.' }, 404);
    }
  } catch (error) { return handleFailure(error); }
}



