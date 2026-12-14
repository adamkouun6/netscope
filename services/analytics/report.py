from pypdf import PdfReader
import sys,re,json,calendar
path,year,quarter=sys.argv[1:]
month=int(quarter)*3
end=f'{calendar.monthrange(int(year),month)[1]}.{month:02}.{year}'
text='\n'.join(p.extract_text() for p in PdfReader(path).pages)
if end not in text or 'Ukraine' not in text:
    raise ValueError('unexpected report')
rows=[]
for line in text.splitlines():
    match=re.fullmatch(r'(.+?)\s+(\d+[,.]?\d*)\s+(\d+[,.]?\d*)\s+(\d+[,.]?\d*)',line.strip())
    if match and not match[1].startswith(('All ISP','Market KPI')):
        stats=[float(x.replace(',','.')) for x in match.groups()[1:]]
        if all(0<x<10000 for x in stats):
            rows.append([match[1],*stats])
if not rows or len(rows)>50: raise ValueError('report rows')
print(json.dumps(rows))


