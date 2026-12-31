import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type Point = { month: string; projects: number; tasks: number };

export default function ActivityChart({ data, connected = false }: { data: Point[]; connected?: boolean }) {
  if (!connected || !data.length) {
    return (
      <div
        className="chart-empty"
        role="status"
        style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', color: '#9293a0', fontSize: 11, textAlign: 'center' }}
      >
        {connected ? 'No project or task activity recorded for this period.' : 'Sign in to load live project activity.'}
      </div>
    );
  }

  const maxValue = data.reduce((maximum, point) => Math.max(maximum, point.projects, point.tasks), 0);
  const tickStep = Math.max(1, Math.ceil(maxValue / 4));
  const yTicks = Array.from({ length: 5 }, (_, index) => index * tickStep);

  return (
    <div style={{ width: '100%', height: '100%' }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 12, right: 12, left: -18, bottom: 0 }}>
          <defs>
            <linearGradient id="projectFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6057e8" stopOpacity={0.22} />
              <stop offset="95%" stopColor="#6057e8" stopOpacity={0.01} />
            </linearGradient>
            <linearGradient id="taskFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#60a5fa" stopOpacity={0.2} />
              <stop offset="95%" stopColor="#60a5fa" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#eff0f5" vertical={false} />
          <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: '#9698a6', fontSize: 10 }} dy={10} interval={data.length > 16 ? 2 : 0} />
          <YAxis axisLine={false} tickLine={false} tick={{ fill: '#9698a6', fontSize: 10 }} domain={[0, yTicks[4]]} ticks={yTicks} allowDecimals={false} />
          <Tooltip
            contentStyle={{ border: '1px solid #eeeef4', borderRadius: 12, boxShadow: '0 8px 24px #20234512', fontSize: 12 }}
          />
          <Area
            type="monotone"
            dataKey="projects"
            name="Projects"
            stroke="#6258e8"
            strokeWidth={2.5}
            fill="url(#projectFill)"
            isAnimationActive
            animationBegin={0}
            animationDuration={1200}
            animationEasing="ease-out"
            dot={{ r: 3, fill: '#ffffff', stroke: '#6258e8', strokeWidth: 1.8 }}
            activeDot={{ r: 5, fill: '#6258e8', stroke: '#ffffff', strokeWidth: 2 }}
          />
          <Area
            type="monotone"
            dataKey="tasks"
            name="Tasks completed"
            stroke="#3b82f6"
            strokeWidth={2.5}
            fill="url(#taskFill)"
            isAnimationActive
            animationBegin={150}
            animationDuration={1200}
            animationEasing="ease-out"
            dot={{ r: 2.5, fill: '#ffffff', stroke: '#3b82f6', strokeWidth: 1.6 }}
            activeDot={{ r: 5, fill: '#3b82f6', stroke: '#ffffff', strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
