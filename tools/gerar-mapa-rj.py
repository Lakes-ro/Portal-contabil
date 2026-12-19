import json, math, sys
from shapely.geometry import shape, Polygon, MultiPolygon
from shapely.ops import unary_union
from shapely import make_valid
def fix(g):
    g=make_valid(g)
    ps=[p for p in getattr(g,'geoms',[g]) if isinstance(p,(Polygon,MultiPolygon))]
    return unary_union(ps)
d=json.load(open(sys.argv[1])); out=sys.argv[2]
feats=[(f['properties']['name'], fix(shape(f['geometry']))) for f in d['features']]
state=unary_union([g for _,g in feats]).buffer(0)
minx,miny,maxx,maxy=state.bounds
k=math.cos(math.radians((miny+maxy)/2))
W=1000; pad=30
sx=(W-2*pad)/((maxx-minx)*k); H=int((maxy-miny)*sx+2*pad)+40
def P(lon,lat): return (pad+(lon-minx)*k*sx, pad+(maxy-lat)*sx)
def path(g,tol=0.004):
    g=g.simplify(tol,preserve_topology=True)
    polys=[g] if isinstance(g,Polygon) else list(getattr(g,'geoms',[]))
    s=[]
    for p in polys:
        if not isinstance(p,Polygon) or p.area<1e-6: continue
        for ring in [p.exterior]+list(p.interiors):
            pts=[P(x,y) for x,y in ring.coords]
            s.append('M'+' '.join(f'{x:.1f},{y:.1f}' for x,y in pts[:-1])+'Z')
    return ''.join(s)
HL={'Campos dos Goytacazes':'campos','Macaé':'macae','Itaboraí':'itaborai','São Gonçalo':'sao-goncalo','Niterói':'niteroi'}
cities=[ # id, nome, lat, lon, qtd, dx, dy, anchor
 ('campos','Campos dos Goytacazes',-21.7610,-41.3220,2, -16,-30,'end'),
 ('macae','Macaé',-22.3800,-41.8000,1, 14,6,'start'),
 ('itaborai','Itaboraí',-22.7470,-42.8590,1, 8,-22,'start'),
 ('sao-goncalo','São Gonçalo',-22.8330,-43.0300,1, -14,-28,'end'),
 ('niteroi','Niterói',-22.8800,-43.0900,1, 0,22,'middle'),
]
LOC={'campos':'Aporte Store no Colégio Adventista Prof. Enoch Cardinot (Parque Rosário) e Aporte Store perto da Igreja Adventista Central (Centro)',
 'macae':'Aporte Store no Colégio Adventista de Macaé (Granja dos Cavaleiros)',
 'itaborai':'Aporte Store no Colégio Adventista de Itaboraí (Centro)',
 'sao-goncalo':'Aporte Store no Colégio Adventista de São Gonçalo (Colubandê)',
 'niteroi':'Aporte Store no Colégio Adventista de Niterói (Fonseca)'}
o=[]
o.append(f'''<?xml version="1.0" encoding="UTF-8"?>
<!-- Mapa do estado do Rio de Janeiro com as lojas Aporte Store (ARF).
     Posições aproximadas pelo bairro de cada colégio.
     Pode ser aberto e editado no Inkscape. Mantenha os ids das camadas e dos grupos "loja-*":
     o sistema usa esses ids para deixar cada marcador clicável.
     Base: limites municipais IBGE (via github.com/tbrugz/geodata-br), simplificados. -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
     viewBox="0 0 {W} {H}" width="{W}" height="{H}" id="mapa-rj" font-family="Inter, Segoe UI, Arial, sans-serif">
  <title>Lojas Aporte Store no estado do Rio de Janeiro</title>
  <rect id="mar" width="{W}" height="{H}" fill="#e8f1fb"/>
  <g id="camada-municipios" inkscape:groupmode="layer" inkscape:label="Municípios" fill="#f8fafc" stroke="#cbd5e1" stroke-width="0.6" stroke-linejoin="round">''')
for n,g in feats:
    if n in HL: continue
    o.append(f'    <path d="{path(g)}"><title>{n}</title></path>')
o.append('  </g>')
o.append('  <g id="camada-cidades-lojas" inkscape:groupmode="layer" inkscape:label="Cidades com loja" fill="#bfdbfe" stroke="#3b82f6" stroke-width="0.8" stroke-linejoin="round">')
for n,g in feats:
    if n in HL: o.append(f'    <path id="mun-{HL[n]}" d="{path(g)}"><title>{n}</title></path>')
o.append('  </g>')
o.append(f'  <path id="contorno-estado" d="{path(state,0.003)}" fill="none" stroke="#1e3a8a" stroke-width="1.6" stroke-linejoin="round"/>')
# capital ref
cx,cy=P(-43.1729,-22.9068)
o.append(f'''  <g id="camada-referencias" inkscape:groupmode="layer" inkscape:label="Referências" font-size="13" fill="#64748b">
    <circle cx="{cx:.1f}" cy="{cy:.1f}" r="3" fill="#64748b"/><text x="{cx-8:.1f}" y="{cy+4:.1f}" text-anchor="end" font-size="12">Rio de Janeiro</text>
    <text x="{P(-42.2,-23.25)[0]:.1f}" y="{P(-42.2,-23.25)[1]:.1f}" font-size="18" font-style="italic" fill="#93c5fd" letter-spacing="4">OCEANO ATLÂNTICO</text>
    <text x="{P(-44.2,-21.55)[0]:.1f}" y="{P(-44.2,-21.55)[1]:.1f}" font-size="15" fill="#94a3b8" letter-spacing="3">MG</text>
    <text x="{P(-41.35,-21.0)[0]:.1f}" y="{P(-41.35,-21.0)[1]:.1f}" font-size="15" fill="#94a3b8" letter-spacing="3">ES</text>
  </g>''')
o.append('  <g id="camada-lojas" inkscape:groupmode="layer" inkscape:label="Lojas">')
for cid,nome,lat,lon,q,dx,dy,anc in cities:
    x,y=P(lon,lat)
    lbl='' if cid in ('sao-goncalo','niteroi') else f'{nome}' + (f' · {q} lojas' if q>1 else '')
    o.append(f'''    <g id="loja-{cid}" class="loja-pin" transform="translate({x:.1f},{y:.1f})">
      <title>{nome}: {LOC[cid]}</title>
      <path d="M0,0 C-3,-8 -11,-12 -11,-21 A11,11 0 1 1 11,-21 C11,-12 3,-8 0,0Z" fill="#dc2626" stroke="#fff" stroke-width="2"/>
      <text x="0" y="-16.5" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">{q}</text>
      <text x="{dx}" y="{dy}" text-anchor="{anc}" font-size="16" font-weight="700" fill="#0f172a" stroke="#fff" stroke-width="4" paint-order="stroke" stroke-linejoin="round">{lbl}</text>
    </g>''')
o.append('  </g>')
# ---- inset metro
from shapely.geometry import box
bx=(-43.20,-22.98,-42.70,-22.60)
IW=360; ix0,iy0=pad,pad
ik=k; isx=IW/((bx[2]-bx[0])*ik); IH=(bx[3]-bx[1])*isx
def Q(lon,lat): return (ix0+(lon-bx[0])*ik*isx, iy0+(bx[3]-lat)*isx)
def qpath(g):
    g=g.intersection(box(*bx))
    polys=[g] if isinstance(g,Polygon) else [p for p in getattr(g,'geoms',[]) if isinstance(p,Polygon)]
    s2=[]
    for p in polys:
        if p.area<1e-7: continue
        for ring in [p.exterior]+list(p.interiors):
            pts=[Q(x,y) for x,y in ring.simplify(0.0008).coords] if False else [Q(x,y) for x,y in ring.coords]
            s2.append('M'+' '.join(f'{x:.1f},{y:.1f}' for x,y in pts[:-1])+'Z')
    return ''.join(s2)
# rectangle on main map
a=P(bx[0],bx[3]); b2=P(bx[2],bx[1])
o.append(f'  <rect id="area-detalhe" x="{a[0]:.1f}" y="{a[1]:.1f}" width="{b2[0]-a[0]:.1f}" height="{b2[1]-a[1]:.1f}" fill="none" stroke="#1e3a8a" stroke-width="1.2" stroke-dasharray="4 3"/>')
o.append(f'  <line x1="{a[0]:.1f}" y1="{a[1]:.1f}" x2="{ix0:.1f}" y2="{iy0+IH:.1f}" stroke="#1e3a8a" stroke-width="0.8" stroke-dasharray="4 3"/>')
o.append(f'  <line x1="{b2[0]:.1f}" y1="{a[1]:.1f}" x2="{ix0+IW:.1f}" y2="{iy0+IH:.1f}" stroke="#1e3a8a" stroke-width="0.8" stroke-dasharray="4 3"/>')
o.append(f'  <g id="camada-detalhe" inkscape:groupmode="layer" inkscape:label="Detalhe Niterói / São Gonçalo / Itaboraí">')
o.append(f'    <rect x="{ix0}" y="{iy0}" width="{IW}" height="{IH:.1f}" fill="#e8f1fb" stroke="#1e3a8a" stroke-width="1.5" rx="6"/>')
for n,g in feats:
    if not g.intersects(box(*bx)): continue
    hl=n in HL
    o.append(f'    <path d="{qpath(g.simplify(0.0012,preserve_topology=True))}" fill="{"#bfdbfe" if hl else "#f8fafc"}" stroke="{"#3b82f6" if hl else "#cbd5e1"}" stroke-width="0.8"><title>{n}</title></path>')
rx,ry=Q(-43.1729,-22.9068)
o.append(f'    <circle cx="{rx:.1f}" cy="{ry:.1f}" r="3" fill="#64748b"/><text x="{rx+6:.1f}" y="{ry+16:.1f}" font-size="12" fill="#64748b">Rio de Janeiro</text>')
o.append(f'    <text x="{ix0+10}" y="{iy0+20}" font-size="12" font-weight="700" fill="#1e3a8a">Detalhe · Niterói, São Gonçalo e Itaboraí</text>')
for cid,nome,lat,lon,q,dx,dy,anc in cities:
    if cid not in ('niteroi','sao-goncalo','itaborai'): continue
    x,y=Q(lon,lat)
    off={'niteroi':(14,-4,'start'),'sao-goncalo':(14,-14,'start'),'itaborai':(14,-14,'start')}[cid]
    o.append(f'''    <g id="loja-{cid}-detalhe" class="loja-pin" transform="translate({x:.1f},{y:.1f})">
      <title>{nome}: {LOC[cid]}</title>
      <path d="M0,0 C-3,-8 -11,-12 -11,-21 A11,11 0 1 1 11,-21 C11,-12 3,-8 0,0Z" fill="#dc2626" stroke="#fff" stroke-width="2"/>
      <text x="0" y="-16.5" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">{q}</text>
      <text x="{off[0]}" y="{off[1]}" text-anchor="{off[2]}" font-size="16" font-weight="700" fill="#0f172a" stroke="#fff" stroke-width="4" paint-order="stroke" stroke-linejoin="round">{nome}</text>
    </g>''')
o.append('  </g>')
o.append(f'  <text id="legenda" x="{pad}" y="{H-14}" font-size="13" fill="#475569">● 6 lojas Aporte Store nos Colégios Adventistas · Campos (2), Macaé, Itaboraí, São Gonçalo e Niterói</text>')
o.append('</svg>\n')
open(out,'w').write('\n'.join(o))
print(W,H)
