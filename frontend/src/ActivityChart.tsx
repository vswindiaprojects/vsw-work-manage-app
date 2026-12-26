import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type Point = { month: string; projects: number; tasks: number };

export default function ActivityChart({ data }: { data: Point[] }) {
  return <ResponsiveContainer width="100%" height="100%"><AreaChart data={data} margin={{ top: 12, right: 4, left: -23, bottom: 0 }}><defs><linearGradient id="projectFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#6057e8" stopOpacity={0.14} /><stop offset="95%" stopColor="#6057e8" stopOpacity={0} /></linearGradient></defs><CartesianGrid stroke="#eff0f5" vertical={false} /><XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: '#9698a6', fontSize: 11 }} dy={10} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#9698a6', fontSize: 11 }} ticks={[0, 20, 40, 60, 80]} /><Tooltip contentStyle={{ border: '1px solid #eeeef4', borderRadius: 12, boxShadow: '0 8px 24px #20234512' }} /><Area type="monotone" dataKey="projects" stroke="#6258e8" strokeWidth={2.5} fill="url(#projectFill)" /><Area type="monotone" dataKey="tasks" stroke="#80aaf7" strokeWidth={2} fill="transparent" /></AreaChart></ResponsiveContainer>;
}
