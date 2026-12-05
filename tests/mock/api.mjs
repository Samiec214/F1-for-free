// Udaje API Jolpica: zamienia adres zapytania na odpowiedź z danych testowych.
import * as M from './data.mjs'
const SEASON = 2025
const wrap = (o, total=1, extra={}) => ({MRData:{limit:'100',offset:'0',total:String(total),...extra, ...o}})
function paginate(rows, limit, offset){ return rows.slice(offset, offset+limit) }
export function handle(urlStr){
  const u = new URL(urlStr); const limit=Number(u.searchParams.get('limit')??30); const offset=Number(u.searchParams.get('offset')??0)
  let p = u.pathname.replace('/ergast/f1','').replace('.json','')
  p = p.replace('/current', '/'+SEASON)
  const seg = p.split('/').filter(Boolean)
  const sched = (s)=>M.schedule(s)
  const done = (s)=> sched(s).filter(r=> new Date(r.date) < new Date('2025-12-05'))
  const standings = (s, upto) => {
    const tally = {}; const ct = {}
    for(const r of done(s).filter(r=>!upto||Number(r.round)<=upto)){ for(const x of [...M.results(s,r.round), ...(r.Sprint?M.results(s,r.round,true):[])]){ const t=tally[x.Driver.driverId]??={Driver:x.Driver,Constructors:[x.Constructor],points:0,wins:0}; t.points+=Number(x.points); if(x.position==='1'&&x.laps==='57'&&!r._s) t.wins++; const c=ct[x.Constructor.constructorId]??={Constructor:x.Constructor,points:0,wins:0}; c.points+=Number(x.points)} }
    const D = Object.values(tally).sort((a,b)=>b.points-a.points).map((t,i)=>({...t, position:String(i+1), positionText:String(i+1), points:String(t.points), wins:String(t.wins)}))
    const C = Object.values(ct).sort((a,b)=>b.points-a.points).map((t,i)=>({...t, position:String(i+1), positionText:String(i+1), points:String(t.points), wins:String(t.wins)}))
    return {D,C}
  }
  if (seg[0]==='seasons') return wrap({SeasonTable:{Seasons: Array.from({length:76},(_,i)=>({season:String(1950+i)}))}},76)
  if (seg[0]==='drivers'){
    const d = M.drivers.find(x=>x.driverId===seg[1])
    if (seg.length===2) return wrap({DriverTable:{Drivers:[d]}})
    if (seg[2]==='driverStandings') return wrap({StandingsTable:{StandingsLists:[2023,2024,2025].map(s=>({season:String(s),round:'11',DriverStandings:[standings(s).D.find(x=>x.Driver.driverId===d.driverId)]}))}},3)
    if (seg[2]==='results'){ const rows=[]; for(const s of [2023,2024,2025]) for(const r of done(s)) rows.push({...r, Results:[M.results(s,r.round).find(x=>x.Driver.driverId===d.driverId)]}); const pg = paginate(rows,limit,offset); return wrap({RaceTable:{Races:pg}}, rows.length) }
  }
  const s = seg[0]
  if (seg.length===1) return wrap({RaceTable:{Races:sched(s)}}, 11)
  if (seg[1]==='driverStandings') return wrap({StandingsTable:{StandingsLists:[{season:s,round:String(done(s).length),DriverStandings:standings(s).D}]}})
  if (seg[1]==='constructorStandings') return wrap({StandingsTable:{StandingsLists:[{season:s,round:String(done(s).length),ConstructorStandings:standings(s).C}]}})
  if (seg[1]==='drivers') return wrap({DriverTable:{Drivers:M.drivers}})
  if (seg[1]==='results' || seg[1]==='sprint'){
    const sp = seg[1]==='sprint'; const rows=[]
    for (const r of done(s)) { if(sp && !r.Sprint) continue; for(const x of M.results(s,r.round,sp)) rows.push([r,x]) }
    const pg = paginate(rows,limit,offset); const races=[]
    for(const [r,x] of pg){ let last=races.at(-1); if(!last||last.round!==r.round){ last={...r,[sp?'SprintResults':'Results']:[]}; races.push(last)} last[sp?'SprintResults':'Results'].push(x) }
    return wrap({RaceTable:{Races:races}}, rows.length)
  }
  if (seg[1]==='last') { const r=done(s).at(-1); return wrap({RaceTable:{Races:[{...r,Results:M.results(s,r.round)}]}}) }
  const round = seg[1]; const race = sched(s).find(r=>r.round===round)
  const isDone = done(s).some(r=>r.round===round)
  if (seg[2]==='results') return wrap({RaceTable:{Races: isDone?[{...race,Results:M.results(s,round)}]:[]}})
  if (seg[2]==='sprint') return wrap({RaceTable:{Races: isDone&&race.Sprint?[{...race,SprintResults:M.results(s,round,true)}]:[]}})
  if (seg[2]==='qualifying') return wrap({RaceTable:{Races: isDone?[{...race,QualifyingResults:M.results(s,round).map((x,i)=>({number:x.number,position:String(i+1),Driver:x.Driver,Constructor:x.Constructor,Q1:`1:3${1+(i%3)}.${200+i}`,Q2:i<15?`1:30.${300+i}`:undefined,Q3:i<10?`1:29.${400+i}`:undefined}))}]:[]}})
  if (seg[2]==='laps'){ const L=M.laps(s,round); const rows=L.flatMap(l=>l.Timings.map(t=>[l.number,t])); const pg=paginate(rows,limit,offset); const laps=[]; for(const [n,t] of pg){ let last=laps.at(-1); if(!last||last.number!==n){last={number:n,Timings:[]};laps.push(last)} last.Timings.push(t)} return wrap({RaceTable:{Races:[{...race,Laps:laps}]}}, rows.length) }
  if (seg[2]==='pitstops'){ const rows=M.pitstops(s,round); return wrap({RaceTable:{Races:[{...race,PitStops:paginate(rows,limit,offset)}]}}, rows.length) }
  return wrap({}, 0)
}
