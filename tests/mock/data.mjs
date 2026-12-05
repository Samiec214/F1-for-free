// Syntetyczne dane w formacie Ergast/Jolpica – tylko do testów, nie są to prawdziwe wyniki.
// Synthetic Ergast-shaped data for UI testing only.
const teams = [
  ['mclaren','McLaren'],['ferrari','Ferrari'],['red_bull','Red Bull'],['mercedes','Mercedes'],['aston_martin','Aston Martin'],
  ['alpine','Alpine F1 Team'],['williams','Williams'],['rb','RB F1 Team'],['sauber','Sauber'],['haas','Haas F1 Team'],
]
const names = [['Lando','Norris','NOR','4','British'],['Oscar','Piastri','PIA','81','Australian'],['Charles','Leclerc','LEC','16','Monegasque'],['Lewis','Hamilton','HAM','44','British'],
['Max','Verstappen','VER','1','Dutch'],['Yuki','Tsunoda','TSU','22','Japanese'],['George','Russell','RUS','63','British'],['Kimi','Antonelli','ANT','12','Italian'],
['Fernando','Alonso','ALO','14','Spanish'],['Lance','Stroll','STR','18','Canadian'],['Pierre','Gasly','GAS','10','French'],['Franco','Colapinto','COL','43','Argentine'],
['Alexander','Albon','ALB','23','Thai'],['Carlos','Sainz','SAI','55','Spanish'],['Liam','Lawson','LAW','30','New Zealander'],['Isack','Hadjar','HAD','6','French'],
['Nico','Hulkenberg','HUL','27','German'],['Gabriel','Bortoleto','BOR','5','Brazilian'],['Esteban','Ocon','OCO','31','French'],['Oliver','Bearman','BEA','87','British']]
export const drivers = names.map(([g,f,c,n,nat]) => ({driverId: f.toLowerCase(), permanentNumber:n, code:c, givenName:g, familyName:f, dateOfBirth:'2000-05-10', nationality:nat, url:`http://en.wikipedia.org/wiki/${g}_${f}`}))
const teamOf = (i) => ({constructorId: teams[Math.floor(i/2)][0], name: teams[Math.floor(i/2)][1], nationality:'British'})
const circuits = [['bahrain','Bahrain','Sakhir','Bahrain'],['jeddah','Saudi Arabian','Jeddah','Saudi Arabia'],['albert_park','Australian','Melbourne','Australia'],['suzuka','Japanese','Suzuka','Japan'],['monaco','Monaco','Monte-Carlo','Monaco'],['silverstone','British','Silverstone','UK'],['monza','Italian','Monza','Italy'],['interlagos','São Paulo','São Paulo','Brazil'],['vegas','Las Vegas','Las Vegas','USA'],['losail','Qatar','Lusail','Qatar'],['yas_marina','Abu Dhabi','Abu Dhabi','UAE']]
const COORDS = {"bahrain": [26.0322, 50.5141], "jeddah": [21.6389, 39.1027], "albert_park": [-37.8459, 144.9704], "suzuka": [34.8446, 136.5328], "monaco": [43.7372, 7.4253], "silverstone": [52.0718, -1.0164], "monza": [45.6234, 9.2865], "interlagos": [-23.701, -46.698], "vegas": [36.1164, -115.1657], "losail": [25.4917, 51.4543], "yas_marina": [24.4694, 54.6056]}
const PTS = [25,18,15,12,10,8,6,4,2,1]
let seed = 7; const rnd = () => (seed = (seed*16807)%2147483647)/2147483647
export function schedule(season){
  const start = new Date(`${season}-03-02T15:00:00Z`).getTime()
  return circuits.map((c,i)=>{
    const d = new Date(start + i*24*86400e3)
    const ds = (o)=> new Date(d.getTime()+o*86400e3).toISOString().slice(0,10)
    const r = {season:String(season), round:String(i+1), raceName:`${c[1]} Grand Prix`, Circuit:{circuitId:c[0], circuitName:`${c[2]} Circuit`, Location:{lat:String(COORDS[c[0]][0]),long:String(COORDS[c[0]][1]),locality:c[2],country:c[3]}},
      date: ds(0), time:'14:00:00Z', FirstPractice:{date:ds(-2),time:'11:30:00Z'}, Qualifying:{date:ds(-1),time:'15:00:00Z'}}
    if (i%3===1){ r.SprintQualifying={date:ds(-2),time:'15:30:00Z'}; r.Sprint={date:ds(-1),time:'10:30:00Z'} } else { r.SecondPractice={date:ds(-2),time:'15:00:00Z'}; r.ThirdPractice={date:ds(-1),time:'11:30:00Z'} }
    return r
  })
}
const orderFor = (s,round)=>{ seed = Number(s)*100+Number(round); return drivers.map((d,i)=>({i, k: i + rnd()*8})).sort((a,b)=>a.k-b.k).map(x=>x.i) }
export function results(season, round, sprint=false){
  const ord = orderFor(season, round)
  const grid = [...ord].sort(()=>rnd()-0.5)
  return ord.map((di,p)=>{
    const out = p===19 || p===18
    return {number:drivers[di].permanentNumber, position:String(p+1), positionText: out?'R':String(p+1), points:String(out?0:(sprint?[8,7,6,5,4,3,2,1][p]??0:PTS[p]??0)),
      Driver:drivers[di], Constructor:teamOf(di), grid:String(grid.indexOf(di)+1), laps: out? '23':'57', status: out?'Engine': p>14?'+1 Lap':'Finished',
      Time: p<=14&&!out ? {time: p===0?'1:32:14.321':`+${(p*3.2).toFixed(3)}`} : undefined,
      FastestLap: sprint?undefined:{rank:String(p===3?1:p+2), lap:'44', Time:{time:`1:3${p%10}.${100+p}`}}}
  })
}
export function laps(season, round){
  const ord = orderFor(season, round)
  const pace = Object.fromEntries(ord.map((di,p)=>[drivers[di].driverId, 92 + p*0.06]))
  const cum = Object.fromEntries(drivers.map(d=>[d.driverId,0]))
  const L=[]
  for(let n=1;n<=57;n++){
    const rows=[]
    for(const d of drivers){
      const p = ord.indexOf(drivers.indexOf(d))
      if((p===19||p===18) && n>23) continue
      let t = pace[d.driverId] + rnd()*0.9 + (n===1?6:0) + ((n===18+p%5||n===38+p%3)?21:0)
      cum[d.driverId]+=t; rows.push({driverId:d.driverId, t, c:cum[d.driverId]})
    }
    rows.sort((a,b)=>a.c-b.c)
    L.push({number:String(n), Timings: rows.map((r,i)=>({driverId:r.driverId, position:String(i+1), time:`1:${(r.t-60).toFixed(3).padStart(6,'0')}`}))})
  }
  return L
}
export function pitstops(season, round){
  const ord = orderFor(season, round)
  return drivers.flatMap((d)=>{ const p = ord.indexOf(drivers.indexOf(d)); return [{driverId:d.driverId, lap:String(18+p%5), stop:'1', time:'14:30:00', duration:'22.4'},{driverId:d.driverId, lap:String(38+p%3), stop:'2', time:'15:00:00', duration:'23.1'}].filter(x=>!((p>=18)&&Number(x.lap)>23)) })
}
