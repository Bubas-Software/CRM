export const platforms = ['Instagram', 'TikTok', 'YouTube'];
export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo'}).format(new Date());
export const shiftDay = (day, days) => new Date(Date.parse(day + 'T00:00Z') + days * 86400000).toISOString().slice(0, 10);
export const shiftMonth = (month, step) => {
  const date = new Date(month + '-01T00:00Z');
  date.setUTCMonth(date.getUTCMonth() + step);
  return date.toISOString().slice(0, 7);
};
export const monday = day => shiftDay(day, -((new Date(day + 'T00:00Z').getUTCDay() + 6) % 7));
export const complete = item => ['Publicado','Em análise'].includes(item.P);
export const closedTask = item => ['Aprovado','Concluído','Publicado'].includes(item.I);
export const openLead = item => !['Ganho','Perdido'].includes(item.I);
export function deadline(day) {
  const now = today();
  return !day ? 'Sem prazo' : day < now ? 'Atrasado' : day === now ? 'Vence hoje' : day <= shiftDay(now,2) ? 'Prazo próximo' : 'No prazo';
}
export const cents = value => {
  const [whole, fraction = ''] = (value || '0').replace(',', '.').split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
};
export const currency = amount => {
  const sign = amount < 0n ? '−' : '';
  const absolute = amount < 0n ? -amount : amount;
  return sign + 'R$ ' + (absolute / 100n).toLocaleString('pt-BR') + ',' + String(absolute % 100n).padStart(2,'0');
};
export const integer = new Intl.NumberFormat('pt-BR');
export const percent = new Intl.NumberFormat('pt-BR', {style:'percent',maximumFractionDigits:1});
export const ratio = (a,b) => a == null || !b ? null : a / b;
export const show = (value, format = integer) => value == null ? '—' : format.format(value);
export const number = value => value == null || value === '' ? null : Number(value.replace(',','.'));
export const sum = (rows, key) => {
  const values = rows.map(row => number(row[key])).filter(value => value != null);
  return values.length ? values.reduce((a,b) => a+b,0) : null;
};
export function performance(rows, platform) {
  const views = sum(rows,'E'), reach = sum(rows,'F'), clicks = sum(rows,'M');
  const followers = sum(rows,'L'), leads = sum(rows,'N');
  const interactions = sum(rows.flatMap(row => ['G','H','I','J'].map(key => ({value:row[key]}))), 'value');
  const denominator = platform === 'YouTube' ? views : reach;
  const retention = rows.map(row => number(row.K)).filter(value => value != null);
  return {views, reach, clicks, followers, leads, interactions, engagement:ratio(interactions,denominator),
    retention:ratio(retention.reduce((a,b)=>a+b,0),retention.length*100), ctr:ratio(clicks,denominator),
    clickLead:ratio(leads,clicks), perThousand:ratio(followers == null ? null : followers*1000,denominator),
    secondary:platform === 'YouTube' ? ratio(views,reach) : ratio(sum(rows.flatMap(row => [{value:row.I},{value:row.J}]),'value'),reach)};
}
export function summarize(data, start, end, month) {
  const inRange = date => !!date && date >= start && date <= end;
  const posts = data.calendar.filter(row => inRange(row.A) && row.P && row.P !== 'Backlog');
  const published = posts.filter(complete);
  const leads = data.leads.filter(row => inRange(row.A));
  const won = data.leads.filter(row => inRange(row.M));
  const active = data.leads.filter(row => row.M && row.M <= end && (!row.P || row.P > end));
  const media = data.performance.filter(row => inRange(row.A));
  const goal = data.goals.find(row => row.month === month) || {};
  const lastGoal = month && data.goals.find(row => row.month === shiftMonth(month,-1)) || {};
  const channels = platforms.map((platform,i) => {
    const rows = media.filter(row => row.Z === platform);
    const current = number(goal['f'+(62+i)]), previous = number(lastGoal['f'+(62+i)]);
    const growth = current == null || previous == null ? null : current - previous;
    return {platform, count:rows.length, current, growth, growthRate:ratio(growth,previous), ...performance(rows, platform)};
  });
  const metrics = [published.length, ratio(published.length,posts.length), ...channels.map(c=>c.current),
    sum(media,'F'),sum(media,'E'),leads.length,leads.filter(row=>row.H==='Qualificado').length,
    data.leads.filter(row=>inRange(row.J)).length,data.leads.filter(row=>inRange(row.K)).length,
    won.length,active.reduce((total,row)=>total+cents(row.O),0n),data.leads.filter(row=>inRange(row.P)).length];
  return {posts,published,leads,won,channels,metrics,goal,media,late:posts.filter(row=>!complete(row) && row.A<today()).length};
}
