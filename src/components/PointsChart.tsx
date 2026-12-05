import { useState } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Series } from '../lib/progression'

export default function PointsChart({ rows, series }: { rows: Record<string, number | string>[]; series: Series[] }) {
  const [hover, setHover] = useState<string | null>(null)
  const seen = new Map<string, number>()
  const styled = series.map((s) => {
    const n = seen.get(s.color) ?? 0
    seen.set(s.color, n + 1)
    return { ...s, dash: n > 0 ? '6 4' : undefined }
  })

  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height={380}>
        <LineChart data={rows} margin={{ top: 10, right: 16, bottom: 0, left: -10 }}>
          <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
          <XAxis dataKey="round" stroke="#7d828c" tickLine={false} fontSize={12} tickFormatter={(r) => `R${r}`} />
          <YAxis stroke="#7d828c" tickLine={false} axisLine={false} fontSize={12} />
          <Tooltip
            contentStyle={{ background: '#15161c', border: '1px solid #2a2c35', borderRadius: 10 }}
            labelStyle={{ color: '#fff', fontWeight: 700 }}
            labelFormatter={(r, p) => `R${r} · ${p?.[0]?.payload?.label ?? ''}`}
            itemSorter={(i) => -Number(i.value)}
          />
          {styled.map((s) => (
            <Line
              key={s.id}
              type="monotone"
              dataKey={s.id}
              name={s.name}
              stroke={s.color}
              strokeDasharray={s.dash}
              strokeWidth={hover === s.id ? 4 : 2.2}
              strokeOpacity={hover && hover !== s.id ? 0.2 : 1}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      <div className="legend">
        {styled.map((s) => (
          <button
            key={s.id}
            onMouseEnter={() => setHover(s.id)}
            onMouseLeave={() => setHover(null)}
            onClick={() => setHover((h) => (h === s.id ? null : s.id))}
            className={hover === s.id ? 'active' : ''}
          >
            <i style={{ background: s.color, opacity: s.dash ? 0.6 : 1 }} />
            {s.name}
          </button>
        ))}
      </div>
    </div>
  )
}
