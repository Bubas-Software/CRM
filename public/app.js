import {platforms,today,shiftDay,shiftMonth,monday,complete,closedTask,openLead,deadline,cents,currency,integer,percent,ratio,show,number,performance,summarize} from './metrics.js';

const pages = {
  overview:['Visão geral','overview-grid'],
  leads:['Funil comercial','sales-funnel','Novo lead'],
  calendar:['Calendário editorial','editorial-calendar','Nova publicação'],
  production:['Produção','production-board','Nova tarefa'],
  performance:['Performance','performance-chart','Registrar métricas'],
  goals:['Metas mensais','goal-target'],
  weekly:['Relatório semanal','weekly-report'],
  access:['Acessos','team-access']
};
const main = document.querySelector('main'), nav = document.querySelector('nav'), sidebarToggle = document.querySelector('#sidebar-toggle'), mobileNavToggle = document.querySelector('#mobile-nav-toggle');
const dialog = document.querySelector('#editor'), detailsDialog = document.querySelector('#record-details');
const detailsContent = document.querySelector('#record-details-content');
const form = document.querySelector('#record-form'), notice = document.querySelector('#notice');
const monthNow = today().slice(0,7);
let month = monthNow, week = monday(today()), filter = '', search = '', leadView = 'board', productionView = 'list', productionPage = 1, records = [], editing;
const productionPageSize = 6;
let appReady = false, noticeTimer, authUser = null, authMode = 'login', activationToken = '';
let accessRequests = [], users = [], inviteLink = '', authFeedback = '';
const sidebarPreference = 'gestivo-sidebar-collapsed';
let sidebarCollapsed = false;
try { sidebarCollapsed = localStorage.getItem(sidebarPreference) === '1'; } catch {}
const {fields,slots} = await fetch('/schema.json').then(response => response.json());
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dayLabel = date => date ? new Intl.DateTimeFormat('pt-BR',{timeZone:'UTC'}).format(new Date(date+'T00:00Z')) : '—';
const page = () => {const key = location.hash.slice(1); return Object.hasOwn(pages,key) ? key : 'overview';};
const group = kind => records.filter(r=>r.kind===kind);
const data = () => Object.fromEntries(Object.keys(fields).map(kind=>[kind,group(kind).map(r=>r.data)]));
const badge = (value, tone='') => value ? '<span class="badge '+tone+'">'+esc(value)+'</span>' : '—';
const tone = value => ['Atrasado','Perdido'].includes(value) ? 'red' : ['Vence hoje','Prazo próximo','Em teste','Em revisão'].includes(value) ? 'amber' : ['Ganho','Publicado','Concluído','Aprovado','Qualificado'].includes(value) ? 'green' : '';
const status = value => badge(value,tone(value));
const icon = (name,size=20) => '<svg class="ui-icon" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/icons/sprite.svg#'+esc(name)+'"></use></svg>';
const empty = (title, description, action='') => '<div class="empty"><span aria-hidden="true">'+icon('empty-inbox',48)+'</span><strong>'+esc(title)+'</strong><p>'+esc(description)+'</p>'+action+'</div>';
const button = (label, action, primary=false, iconName='') => '<button type="button" class="'+(primary?'primary':'button')+(iconName?' has-icon':'')+'" data-action="'+esc(action)+'">'+(iconName?icon(iconName,16):'')+esc(label)+'</button>';
const editButton = (id, label='Editar') => button(label,'edit:'+id,false,'edit-record');
const section = (title, subtitle, content, extra='') => '<section class="panel"><div class="panel-head"><div><h2>'+esc(title)+'</h2>'+(subtitle?'<p>'+esc(subtitle)+'</p>':'')+'</div>'+extra+'</div>'+content+'</section>';
const table = (headers, rows, fallback='', options={}) => {
  if (!rows.length) return fallback;
  const mobileCards=Boolean(options.mobileCards), wide=!mobileCards&&headers.length>6;
  const classes=['table-wrap',mobileCards?'is-card-table':'',wide?'is-wide-table':''].filter(Boolean).join(' ');
  const region=wide?' role="region" tabindex="0" aria-label="Tabela com rolagem horizontal; deslize para ver todas as colunas"':'';
  const hint=wide?'<p class="table-scroll-hint" aria-hidden="true">Deslize para ver todas as colunas</p>':'';
  return '<div class="'+classes+'"'+region+'>'+hint+'<table><thead><tr>'+headers.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map((c,index)=>'<td data-label="'+esc(headers[index])+'">'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
};
const metricIcons = {'Publicações realizadas':'editorial-calendar','Leads gerados':'contacts','Novas assinaturas':'subscription','Receita recorrente':'recurring-revenue','Pendentes':'follow-up-clock','Em produção':'production-board','Execução':'completed-check','Em aberto':'contacts','Em teste':'follow-up-clock','Ganhos':'completed-check','Follow-ups vencidos':'follow-up-clock','Planejadas':'editorial-calendar','Realizadas':'completed-check','Em atraso':'follow-up-clock','Tarefas abertas':'production-board','Vencem hoje':'follow-up-clock','Concluídas':'completed-check','Visualizações':'views','Alcance / impressões':'reach','Interações':'interactions','Leads atribuídos':'contacts','Publicações':'editorial-calendar','Leads':'contacts','Assinaturas':'subscription'};
const cards = items => '<div class="metrics">'+items.map(([label,value,note])=>'<article class="metric"><div class="metric-top"><span>'+esc(label)+'</span><b aria-hidden="true">'+icon(metricIcons[label] || 'overview-grid',20)+'</b></div><strong>'+esc(value)+'</strong><small>'+esc(note || '')+'</small></article>').join('')+'</div>';
const monthControl = '<label class="period">Mês de referência <input aria-label="Mês de referência" type="month" id="month"></label>';
const optionsFor = (kind,key) => fields[kind].find(f=>f.key===key).options;
const formatMoney = value => value ? currency(cents(value)) : '—';
const safe = value => esc(value || '—');
const range = (all,value) => summarize(all,value+'-01',shiftDay(shiftMonth(value,1)+'-01',-1),value);
const isFiltered = r => Object.values(r.data).some(value=>value.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
const toneBadge = value => status(value);

function syncSidebar() {
  document.body.classList.toggle('sidebar-collapsed', sidebarCollapsed);
  const label = sidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral';
  sidebarToggle.setAttribute('aria-expanded',String(!sidebarCollapsed));
  sidebarToggle.setAttribute('aria-label',label);
  sidebarToggle.title = label;
  nav.querySelectorAll('a').forEach(link=>{
    const name=link.querySelector('.nav-label')?.textContent.trim();
    if (sidebarCollapsed && name) link.title=name;
    else link.removeAttribute('title');
  });
  syncMobileNavigation();
}
function syncMobileNavigation() {
  const expanded=document.body.classList.contains('mobile-nav-open');
  mobileNavToggle.setAttribute('aria-expanded',String(expanded));
  mobileNavToggle.setAttribute('aria-label',expanded?'Fechar navegação':'Abrir navegação');
}

function graph(rows) {
  const max = Math.max(1,...rows.map(row=>row[1]));
  return '<div class="bars">'+rows.map(([label,value])=>'<div><span>'+esc(label)+'</span><progress max="'+max+'" value="'+value+'" aria-label="'+esc(label)+'"></progress><b>'+show(value)+'</b></div>').join('')+'</div>';
}
function audience(channels) {
  return table(['Plataforma','Seguidores','Variação','Alcance / impressões','Visualizações','Interações','Engajamento','Cliques','Leads','Posts','Via posts'],channels.map(c=>[
    '<strong>'+esc(c.platform)+'</strong>',show(c.current),show(c.growth)+(c.growthRate!=null?' ('+show(c.growthRate,percent)+')':''),show(c.reach),show(c.views),show(c.interactions),show(c.engagement,percent),show(c.clicks),show(c.leads),show(c.count),show(c.followers)
  ]));
}
function overview(all) {
  const s = range(all,month), m = s.metrics;
  const followups = group('leads').filter(r=>openLead(r.data)&&r.data.L).sort((a,b)=>a.data.L.localeCompare(b.data.L)).slice(0,5);
  const tasks = all.production.filter(r=>!closedTask(r));
  return '<section class="hero"><div><h2>Marketing e vendas</h2></div><div class="hero-mark" aria-hidden="true"></div><a class="hero-action" href="#leads">Abrir funil</a></section>'+
    cards([
      ['Publicações realizadas',show(m[0]),s.late+' em atraso'],
      ['Leads gerados',show(m[7]),m[8]+' qualificados no mês'],
      ['Novas assinaturas',show(m[11]),m[10]+' testes iniciados'],
      ['Receita recorrente',currency(m[12]),m[13]+' cancelamentos no mês']
    ])+
    '<div class="columns">'+section('Etapas comerciais','',graph([['Leads gerados',m[7]],['Qualificados',m[8]],['Demonstrações',m[9]],['Testes iniciados',m[10]],['Assinaturas',m[11]]]),'<a href="#leads">Ver funil</a>')+
    section('Próximos contatos','',followups.length?table(['Lead','Data','Situação'],followups.map(r=>[editButton(r.id,r.data.B),dayLabel(r.data.L),status(deadline(r.data.L))]),'',{mobileCards:true}):empty('Nenhum follow-up agendado','Defina a data de acompanhamento ao cadastrar um lead.','<a href="#leads">Abrir funil</a>'))+'</div>'+
    section('Audiência por plataforma','',audience(s.channels))+
    '<div class="columns">'+section('Execução editorial','',cards([['Pendentes',s.posts.length-m[0]],['Em produção',all.calendar.filter(r=>['Em produção','Em revisão'].includes(r.P)).length],['Execução',show(m[1],percent)]]))+
    section('Produção por etapa','Todo o calendário',graph(optionsFor('production','A').map(stage=>[stage,tasks.filter(t=>t.A===stage).length])))+'</div>';
}
function toolbar(kind,key,label,extra='') {
  return '<div class="toolbar"><input type="search" id="search" aria-label="Buscar registros" placeholder="Buscar registros…" value="'+esc(search)+'"><select id="filter" aria-label="'+esc(label)+'"><option value="">'+esc(label)+'</option>'+optionsFor(kind,key).map(v=>'<option '+(v===filter?'selected ':'')+'>'+esc(v)+'</option>').join('')+'</select>'+extra+'</div>';
}
function leadAnalytics(all) {
  const breakdown = (key, title) => {
    const names = [...new Set(all.leads.map(r=>r[key]).filter(Boolean))];
    return section(title,'Todos os leads',table(['Categoria','Leads','Assinaturas','Conversão'],names.map(name=>{
      const subset = all.leads.filter(r=>r[key]===name), won = subset.filter(r=>r.M).length;
      return [esc(name),show(subset.length),show(won),show(ratio(won,subset.length),percent)];
    }),empty('Sem registros','A análise aparece conforme os leads são cadastrados.'),{mobileCards:true}));
  };
  return '<div class="columns">'+breakdown('E','Conversão por canal')+breakdown('G','Dificuldades mais citadas')+'</div>'+
    section('Motivos de perda','',graph([...new Set(all.leads.filter(r=>r.I==='Perdido').map(r=>r.N).filter(Boolean))].map(v=>[v,all.leads.filter(r=>r.I==='Perdido'&&r.N===v).length])));
}
function leads(all) {
  const stages=optionsFor('leads','I');
  const rows=group('leads').filter(r=>isFiltered(r) && (!filter || r.data.I===filter));
  const controls=toolbar('leads','I','Todos os status','<div class="switch">'+button('Quadro','board',leadView==='board','board-view')+button('Lista','list',leadView==='list','list-view')+'</div>');
  const board='<div class="board">'+stages.filter(stage=>!filter||stage===filter).map(stage=>{
    const items=rows.filter(r=>r.data.I===stage);
    return '<section class="lane'+(items.length?'':' is-empty')+'"><h2>'+status(stage)+' <small>'+items.length+'</small></h2>'+items.map(r=>'<article class="lead-card">'+editButton(r.id,r.data.B)+'<p>'+safe(r.data.C || r.data.E)+'</p><small>'+formatMoney(r.data.O)+'</small>'+(r.data.L&&openLead(r.data)?'<p>'+status(deadline(r.data.L))+' <small>'+dayLabel(r.data.L)+'</small></p>':'')+'</article>').join('')+(items.length?'':'<p class="lane-empty">Sem oportunidades</p>')+'</section>';
  }).join('')+'</div>';
  return cards([['Em aberto',all.leads.filter(openLead).length],['Em teste',all.leads.filter(r=>r.I==='Em teste').length],
    ['Ganhos',all.leads.filter(r=>r.M).length],['Follow-ups vencidos',all.leads.filter(r=>openLead(r)&&r.L&&r.L<today()).length]])+controls+
    (leadView==='board'?board:section('Oportunidades',rows.length+' registros',table(['Lead','Canal','Status','Qualificação','Follow-up','Mensalidade','Ação'],rows.map(({id,data:r})=>[safe(r.B),safe(r.E),status(r.I),status(r.H),dayLabel(r.L),formatMoney(r.O),editButton(id)]),empty('Nenhum lead encontrado','Cadastre um lead ou ajuste a busca.',button('Novo lead','new',true,'add-record')),{mobileCards:true})))+
    '<div class="columns">'+section('Conversão por etapa','',table(['Etapa','Registros','% dos leads'],[
      ['Leads registrados',all.leads.length],['Qualificados',all.leads.filter(r=>r.H==='Qualificado').length],['Demonstrações',all.leads.filter(r=>r.J).length],['Testes',all.leads.filter(r=>r.K).length],['Assinaturas',all.leads.filter(r=>r.M).length]
    ].map(([name,count])=>[name,show(count),show(ratio(count,all.leads.length),percent)]),'',{mobileCards:true}))+'</div>'+leadAnalytics(all);
}
function calendar(all) {
  const s=range(all,month);
  const rows=group('calendar').filter(r=>r.data.A.startsWith(month) && isFiltered(r) && (!filter||r.data.P===filter)).sort((a,b)=>a.data.A.localeCompare(b.data.A));
  const presets=slots.filter(day=>day.startsWith(month)&&!all.calendar.some(r=>r.A===day));
  return cards([['Planejadas',s.posts.length],['Realizadas',s.published.length],['Pendentes',s.posts.length-s.published.length],['Em atraso',s.late]])+
    toolbar('calendar','P','Todos os status')+section('Agenda editorial','',table(['Data','Tema','Plataforma','Responsável','Status','Situação','Ação'],
    rows.map(({id,data:r})=>[dayLabel(r.A),safe(r.D),safe(r.C),safe(r.M),status(r.P),status(complete(r)?'Publicado':r.P==='Backlog'?'Backlog':deadline(r.A)),editButton(id)]),
    empty('Nenhuma publicação encontrada','Cadastre uma publicação ou escolha uma das datas da planilha.',button('Nova publicação','new',true,'add-record')),{mobileCards:true}))+
    (presets.length?section('Datas do planejamento original','Selecione uma data para adicionar uma publicação.','<div class="slots">'+presets.map(day=>button(dayLabel(day),'date:'+day)).join('')+'</div>'):'');
}
function productionViewToggle() {
  return '<div class="switch production-view-switch" role="group" aria-label="Formato de visualização da produção">'+
    [['list','Lista','list-view'],['calendar','Calendário','editorial-calendar']].map(([value,label,iconName])=>
      '<button type="button" class="'+(productionView===value?'primary':'button')+' has-icon" data-action="production-view:'+value+'" aria-pressed="'+(productionView===value)+'">'+icon(iconName,16)+esc(label)+'</button>'
    ).join('')+'</div>';
}
function taskDates(record) {
  const {F:start,G:due}=record.data;
  if (start&&due&&start!==due) return [{date:start,label:'Início'},{date:due,label:'Prazo'}];
  const date=due||start;
  return date?[{date,label:start&&due?'Início e prazo':due?'Prazo':'Início'}]:[];
}
function monthTitle(value) {
  const [year,number]=value.split('-').map(Number);
  const label=new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(year,number-1,1)));
  return label.replace(/^\p{L}/u,character=>character.toLocaleUpperCase('pt-BR'));
}
function productionTaskTone(record) {
  if (closedTask(record.data)) return 'is-complete';
  if (record.data.H==='Alta') return 'is-high-priority';
  if (['Em produção','Em revisão'].includes(record.data.I)) return 'is-active';
  return '';
}
function productionCalendar(rows) {
  const [year,number]=month.split('-').map(Number);
  const count=new Date(Date.UTC(year,number,0)).getUTCDate();
  const firstOffset=(new Date(Date.UTC(year,number-1,1)).getUTCDay()+6)%7;
  const weekdays=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
  const dated=rows.filter(record=>taskDates(record).some(point=>point.date.startsWith(month)));
  const unscheduled=rows.filter(record=>!record.data.G&&!record.data.F);
  const byDate=new Map();
  for (const record of dated) {
    for (const point of taskDates(record)) {
      if (!point.date.startsWith(month)) continue;
      if (!byDate.has(point.date)) byDate.set(point.date,[]);
      byDate.get(point.date).push({record,milestone:point.label});
    }
  }
  const spacers=Array.from({length:firstOffset},()=>'<div class="production-day-spacer" aria-hidden="true"></div>').join('');
  const days=Array.from({length:count},(_,index)=>{
    const date=month+'-'+String(index+1).padStart(2,'0');
    const items=(byDate.get(date)||[]).map(({record,milestone})=>{
      const {A,B,E,G,H,I}=record.data;
      const due=G?dayLabel(G):'Sem prazo';
      return '<button type="button" class="production-event '+productionTaskTone(record)+'" data-action="task-detail:'+esc(record.id)+'" aria-label="Abrir tarefa: '+esc(B)+'; '+esc(milestone)+'; prazo '+esc(due)+'">'+
        '<strong>'+esc(B||'Tarefa sem título')+'</strong><span>'+esc(A||'Sem etapa')+(E?' · '+esc(E):'')+'</span><small>'+esc(milestone)+(I?' · '+esc(I):'')+(H?' · '+esc(H):'')+'</small></button>';
    }).join('');
    const dayItems=byDate.get(date)||[],dayNumber=String(index+1).padStart(2,'0');
    return '<article class="production-day'+(date===today()?' is-today':'')+(dayItems.length?' has-events':'')+'" aria-label="'+esc(weekdays[(firstOffset+index)%7]+' '+dayLabel(date))+'"><div class="production-day-head"><time datetime="'+date+'"><span class="production-day-weekday">'+weekdays[(firstOffset+index)%7]+'</span><span class="production-day-number">'+dayNumber+'</span></time><span>'+((byDate.get(date)||[]).length||'')+'</span></div><div class="production-day-items">'+items+'</div></article>';
  }).join('');
  const used=(firstOffset+count)%7;
  const trailing=used?Array.from({length:7-used},()=>'<div class="production-day-spacer" aria-hidden="true"></div>').join(''):'';
  const monthNavigation='<div class="production-month-nav"><button type="button" class="button" data-action="production-month:-1" aria-label="Mês anterior">‹</button><button type="button" class="button" data-action="production-month:today">Hoje</button><button type="button" class="button" data-action="production-month:1" aria-label="Próximo mês">›</button></div>';
  const calendarMarkup='<div class="production-calendar-wrap"><div class="production-weekdays">'+weekdays.map(day=>'<span>'+day+'</span>').join('')+'</div><div class="production-calendar-grid">'+spacers+days+trailing+'</div></div>'+
    (dated.length?'':'<p class="calendar-note">Nenhuma tarefa com início ou prazo neste mês.</p>');
  const noDateMarkup=unscheduled.length?section('Sem data definida',unscheduled.length+' tarefas',
    '<div class="unscheduled-tasks">'+unscheduled.map(record=>'<button type="button" class="unscheduled-task" data-action="task-detail:'+esc(record.id)+'"><strong>'+esc(record.data.B||'Tarefa sem título')+'</strong><span>'+esc(record.data.A||'Sem etapa')+' · '+esc(record.data.I||'Sem status')+'</span></button>').join('')+'</div>'):'';
  return section('Calendário de produção',monthTitle(month),calendarMarkup,monthNavigation)+noDateMarkup;
}
function productionList(rows) {
  if (!rows.length) return empty('Nenhuma tarefa encontrada','Adicione uma pauta, roteiro ou outra tarefa de produção.',button('Nova tarefa','new',true,'add-record'));
  const headers=['Tarefa','Etapa','Responsável','Prazo','Prioridade','Status','Situação','Ação'];
  return '<div class="table-wrap is-card-table production-list"><table><thead><tr>'+headers.map(label=>'<th scope="col">'+label+'</th>').join('')+'</tr></thead><tbody>'+rows.map(({id,data:record})=>
    '<tr class="production-row" data-action="task-detail:'+esc(id)+'"><td data-label="Tarefa"><button type="button" class="task-title-button" data-action="task-detail:'+esc(id)+'">'+safe(record.B)+'</button></td><td data-label="Etapa">'+safe(record.A)+'</td><td data-label="Responsável">'+safe(record.E)+'</td><td data-label="Prazo">'+dayLabel(record.G)+'</td><td data-label="Prioridade">'+safe(record.H)+'</td><td data-label="Status">'+status(record.I)+'</td><td data-label="Situação">'+status(closedTask(record)?'Concluído':deadline(record.G))+'</td><td data-label="Ação">'+editButton(id)+'</td></tr>'
  ).join('')+'</tbody></table></div>';
}
function productionPagination(total) {
  const pageCount=Math.ceil(total/productionPageSize);
  if (pageCount<2) return '';
  const first=(productionPage-1)*productionPageSize+1,last=Math.min(productionPage*productionPageSize,total);
  return '<div class="production-pagination" role="group" aria-label="Paginação da lista de produção">'+
    '<button type="button" class="button" data-action="production-page:'+Math.max(1,productionPage-1)+'" aria-label="Página anterior"'+(productionPage===1?' disabled':'')+'>‹ <span>Anterior</span></button>'+
    '<p id="production-pagination-status" role="status" aria-live="polite" tabindex="-1">'+first+'–'+last+' de '+total+' tarefas · Página '+productionPage+' de '+pageCount+'</p>'+
    '<button type="button" class="button" data-action="production-page:'+Math.min(pageCount,productionPage+1)+'" aria-label="Próxima página"'+(productionPage===pageCount?' disabled':'')+'><span>Próxima</span> ›</button></div>';
}
function production(all) {
  const rows=group('production').filter(r=>isFiltered(r) && (!filter||r.data.A===filter)).sort((a,b)=>(a.data.G||'9999').localeCompare(b.data.G||'9999'));
  const pageCount=Math.max(1,Math.ceil(rows.length/productionPageSize));
  productionPage=Math.min(productionPage,pageCount);
  const pageRows=rows.slice((productionPage-1)*productionPageSize,productionPage*productionPageSize);
  const opened=all.production.filter(r=>!closedTask(r));
  return cards([['Tarefas abertas',opened.length],['Em atraso',opened.filter(r=>r.G&&r.G<today()).length],['Vencem hoje',opened.filter(r=>r.G===today()).length],['Concluídas',all.production.length-opened.length]])+
    toolbar('production','A','Todas as etapas',productionViewToggle())+
    (productionView==='calendar'?productionCalendar(rows):section('Tarefas de produção',rows.length+' registros',productionList(pageRows)+productionPagination(rows.length)));
}
function media() {
  const rows=group('performance').filter(r=>r.data.A.startsWith(month)&&isFiltered(r)&&(!filter||r.data.Z===filter));
  const totals=performance(rows.map(r=>r.data),filter);
  return cards([['Visualizações',show(totals.views)],['Alcance / impressões',show(totals.reach)],['Interações',show(totals.interactions)],['Leads atribuídos',show(totals.leads)]])+
    toolbar('performance','Z','Todas as plataformas')+section('Desempenho dos conteúdos','',table(['Data','Conteúdo','Plataforma','Views','Alcance / impr.','Interações','Engajamento','Retenção','CTR','Cliques → leads','Seguidores / mil','Ação'],
    rows.map(({id,data:r})=>{const m=performance([r],r.Z);return [dayLabel(r.A),safe(r.B),safe(r.Z),show(m.views),show(m.reach),show(m.interactions),show(m.engagement,percent),show(m.retention,percent),show(m.ctr,percent),show(m.clickLead,percent),show(m.perThousand),editButton(id)];}),
    empty('Sem métricas para este período','Registre os números de um conteúdo publicado.',button('Registrar métricas','new',true,'add-record'))))+
    section('Totais por plataforma','',table(['Plataforma','Seguidores via posts','Engajamento','CTR','Cliques → leads','Retenção média','Compart. + salv. / alcance ou views / impressões'],platforms.filter(p=>!filter||p===filter).map(p=>{
      const m=performance(rows.filter(r=>r.data.Z===p).map(r=>r.data),p);
      return [esc(p),show(m.followers),show(m.engagement,percent),show(m.ctr,percent),show(m.clickLead,percent),show(m.retention,percent),show(m.secondary,percent)];
    }),'',{mobileCards:true}));
}
function goals(all) {
  const current=range(all,month), last=range(all,shiftMonth(month,-1));
  const configured=group('goals').find(r=>r.data.month===month);
  const rows=fields.goals.slice(1,15).map((field,i)=>{
    const money=field.type==='money', percentage=field.type==='percent';
    const format=val=>val==null?'—':money?currency(val):show(val,percentage?percent:integer);
    const raw=current.goal[field.key], goal=raw==null?null:money?cents(raw):number(raw)/(percentage?100:1);
    const value=month>monthNow?null:current.metrics[i], previous=shiftMonth(month,-1)>monthNow?null:last.metrics[i];
    const gap=value==null||goal==null?null:value-goal;
    const achievement=gap==null?null:i===13?value<=goal?1:ratio(goal,value):ratio(Number(value),Number(goal));
    const evolution=value==null||previous==null?null:ratio(Number(value-previous),Number(previous));
    return [esc(field.label),format(goal),format(value),format(gap),achievement==null?'—':badge(show(achievement,percent),achievement>=1?'green':achievement>=0.7?'amber':'red'),format(previous),show(evolution,percent)];
  });
  return section('Meta × resultado','',table(['Indicador','Meta','Resultado','Diferença','Atingimento','Mês anterior','Evolução'],rows,'',{mobileCards:true}),
    button(configured?'Editar metas e seguidores':'Definir metas e seguidores',configured?'edit:'+configured.id:'new',true,configured?'edit-record':'add-record'));
}
function weekly(all) {
  const end=shiftDay(week,6), s=summarize(all,week,end), m=s.metrics, isFuture=week>today();
  const r=group('weekly').find(entry=>entry.data.A===week);
  return cards([['Publicações',isFuture?'—':m[0]],['Visualizações',isFuture?'—':show(m[6])],['Leads',isFuture?'—':m[7],isFuture?'':m[8]+' qualificados'],['Assinaturas',isFuture?'—':m[11],isFuture?'':m[10]+' testes iniciados']])+
    section('Conteúdos publicados','',table(['Data','Tema','Plataforma'],(isFuture?[]:s.published).map(item=>[dayLabel(item.A),safe(item.D),safe(item.C)]),empty('Sem publicações registradas','Os itens publicados no calendário aparecem aqui.'),{mobileCards:true}))+
    section('Seguidores via posts','',table(['Plataforma','Seguidores / inscritos'],s.channels.map(c=>[esc(c.platform),isFuture?'—':show(c.followers)]),'',{mobileCards:true}))+
    section('Análise da semana','',r?'<dl class="notes">'+fields.weekly.slice(1).map(f=>'<div><dt>'+esc(f.label)+'</dt><dd>'+safe(r.data[f.key])+'</dd></div>').join('')+'</dl>':empty('Análise ainda não preenchida','Adicione as conclusões da reunião semanal.'),button(r?'Editar análise':'Preencher análise',r?'edit:'+r.id:'new',true,r?'edit-record':'add-record'));
}
const views={overview,leads,calendar,production,performance:media,goals,weekly};
function renderAuth() {
  document.body.classList.add('is-public');
  document.title=(authMode==='activate'?'Ativar acesso':authMode==='request'?'Solicitar acesso':'Entrar')+' · Gestivo';
  const activating=authMode==='activate';
  const requesting=authMode==='request';
  const title=activating?'Ativar seu acesso':requesting?'Solicite acesso ao Gestivo':'Entrar no Gestivo';
  const description=activating?'Crie uma senha para entrar no espaço da equipe.':'';
  const inputs=activating
    ? '<label for="auth-password">Nova senha<input id="auth-password" name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label><label for="auth-confirm">Repita a senha<input id="auth-confirm" name="confirm" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>'
    : requesting
      ? '<label for="auth-name">Seu nome<input id="auth-name" name="name" autocomplete="name" maxlength="150" required></label><label for="auth-email">E-mail de trabalho<input id="auth-email" name="email" type="email" autocomplete="email" maxlength="254" required></label>'
      : '<label for="auth-email">E-mail<input id="auth-email" name="email" type="email" autocomplete="username" maxlength="254" required></label><label for="auth-password">Senha<input id="auth-password" name="password" type="password" autocomplete="current-password" maxlength="128" required></label>';
  const submit=activating?'Definir senha':requesting?'Enviar pedido':'Entrar';
  const links=activating
    ? '<button type="button" class="auth-link" data-auth-mode="request">Solicitar acesso</button>'
    : requesting
      ? '<span>Já tem acesso?</span><button type="button" class="auth-link" data-auth-mode="login">Entrar</button>'
      : '<span>Ainda não tem acesso?</span><button type="button" class="auth-link" data-auth-mode="request">Solicitar acesso</button>';
  document.querySelector('#breadcrumb').textContent='Área restrita';
  main.innerHTML='<section class="auth-wrap"><div class="auth-card"><img src="/logo-dark.png" alt="Gestivo" class="auth-logo"><h1>'+title+'</h1>'+(description?'<p class="auth-description">'+description+'</p>':'')+'<form id="public-auth" class="auth-form">'+inputs+'<p id="auth-feedback" role="alert">'+esc(authFeedback)+'</p><button type="submit" class="primary auth-submit">'+submit+'</button></form><div class="auth-foot">'+links+'</div></div><p class="auth-note">Acesso destinado à equipe Gestivo</p></section>';
  document.querySelector('#auth-password')?.focus();
}

function adminAccess() {
  const pending=accessRequests.filter(request=>request.status==='pending');
  const requestRows=pending.map(request=>[
    esc(request.name),esc(request.email),dayLabel(String(request.created_at).slice(0,10)),
    '<div class="access-actions">'+button('Aprovar','approve:'+request.id,true,'approve-request')+button('Recusar','reject:'+request.id,false,'reject-request')+'</div>'
  ]);
  const usersRows=users.map(account=>[
    esc(account.name),esc(account.email),status(account.role==='admin'?'Administrador':'Membro'),
    status(account.status==='active'?'Ativo':account.status==='invited'?'Aguardando ativação':'Suspenso'),
    account.status==='invited'?button('Gerar novo convite','resend:'+account.id,false,'copy-link'):account.role==='member'&&account.status==='active'?button('Suspender','disable:'+account.id):account.role==='member'&&account.status==='disabled'?button('Reativar acesso','enable:'+account.id):'—'
  ]);
  const link=inviteLink?'<div class="invite-link"><strong>Convite pronto para compartilhar</strong><p>Envie este link por um canal combinado. Ele expira em 24 horas e só pode ser usado uma vez.</p><input id="activation-link" readonly aria-label="Link de ativação" value="'+esc(inviteLink)+'">'+button('Copiar link','copy-invite',true,'copy-link')+'</div>':'';
  return link+section('Pedidos pendentes',pending.length+' pendentes',table(['Pessoa','E-mail','Solicitado','Ação'],requestRows,empty('Nenhum pedido pendente','Novas solicitações aparecerão nesta lista.'),{mobileCards:true}))+
    section('Acesso à equipe',users.length+' contas',table(['Pessoa','E-mail','Perfil','Acesso','Ação'],usersRows,empty('Nenhuma conta cadastrada','O administrador inicial aparece após a configuração do banco.'),{mobileCards:true}));
}

function render() {
  if (!authUser) return renderAuth();
  document.body.classList.remove('is-public');
  let key=page();
  if (key==='access'&&authUser.role!=='admin') key='overview';
  const [title,,action]=pages[key];
  const links=keys=>keys.map(k=>'<a '+(k===key?'aria-current="page" ':'')+'href="#'+k+'"><span class="nav-icon" aria-hidden="true">'+icon(pages[k][1],20)+'</span><span class="nav-label">'+pages[k][0]+'</span></a>').join('');
  nav.innerHTML='<div class="nav-group">'+links(['overview','leads'])+'</div><div class="nav-group">'+links(['calendar','production','performance'])+'</div><div class="nav-group">'+links(['goals','weekly'])+'</div>'+(authUser.role==='admin'?'<div class="nav-group">'+links(['access'])+'</div>':'');
  syncSidebar();
  document.querySelector('#breadcrumb').textContent='Workspace  /  '+title;
  document.title=title+' · Gestivo';
  document.querySelector('.topbar').innerHTML='<div id="breadcrumb">Workspace  /  '+esc(title)+'</div><div class="account"><span>'+esc(authUser.name)+' <small>'+(authUser.role==='admin'?'Administrador':'Equipe')+'</small></span>'+button('Sair','logout',false,'sign-out')+'</div>';
  const control=['overview','calendar','performance','goals'].includes(key)||(key==='production'&&productionView==='calendar')?monthControl:key==='weekly'?'<label class="period">Semana de <input id="week" type="date" value="'+week+'"></label>':'';
  main.innerHTML='<div class="page-head"><div><h1>'+title+'</h1></div><div class="page-actions">'+control+(action?button(action,'new',true,'add-record'):'')+'</div></div>'+(key==='access'?adminAccess():views[key](data()));
  if (control.includes('id="month"')) document.querySelector('#month').value=month;
}
function announce(message) {
  notice.textContent=message;
  clearTimeout(noticeTimer);
  noticeTimer=setTimeout(()=>{notice.textContent='';},4500);
}
function openEditor(kind, record, overrides={}) {
  const defaults={
    leads:{A:today(),H:'A qualificar',I:'Novo'},
    calendar:{A:month===monthNow?today():month+'-01',P:'Planejado'},
    production:{I:'Backlog'}, performance:{A:month===monthNow?today():month+'-01',Z:filter},
    goals:{month}, weekly:{A:week}
  };
  editing={kind,id:record?.id};
  const values={...defaults[kind],...record?.data,...overrides};
  const title=kind==='goals'?'Metas e seguidores':kind==='weekly'?'Análise semanal':record?(kind==='production'?'Editar tarefa':'Editar registro'):(pages[kind][2]||'Novo registro');
  form.innerHTML='<header><div><h2 id="dialog-title">'+esc(title)+'</h2><p>Campos com * são obrigatórios.</p></div>'+button('Fechar','close')+'</header><div class="form-grid">'+fields[kind].map(field=>{
    const {key,label,type,required,options,closed}=field;
    const value=values[key]||'', requiredAttr=required?' required':'';
    const name=' id="field-'+key+'" name="'+key+'"'+requiredAttr;
    let input;
    if (closed) input='<select'+name+'><option value="">Selecione</option>'+options.map(option=>'<option '+(option===value?'selected ':'')+'>'+esc(option)+'</option>').join('')+'</select>';
    else if (type==='textarea') input='<textarea'+name+' maxlength="4000" rows="3">'+esc(value)+'</textarea>';
    else {
      const inputType={date:'date',month:'month',number:'number',url:'url'}[type]||'text';
      const decimal=['money','percent'].includes(type);
      input='<input type="'+inputType+'"'+name+(decimal?' inputmode="decimal" placeholder="0,00"':'')+(type==='number'?' min="0" step="1" max="999999999999"':'')+
        (options?' list="options-'+key+'"':'')+' value="'+esc(value)+'">'+(options?'<datalist id="options-'+key+'">'+options.map(v=>'<option value="'+esc(v)+'"></option>').join('')+'</datalist>':'');
    }
    return '<label '+(type==='textarea'?'class="wide" ':'')+'for="field-'+key+'">'+esc(label)+(required?' *':'')+input+'</label>';
  }).join('')+'</div><footer><p id="form-error" role="alert"></p><div>'+(record?button('Arquivar','archive',false,'archive-record'):'')+'<button type="submit" class="primary">Salvar registro</button></div></footer>';
  dialog.showModal();
}
function openTaskDetail(id) {
  const record=records.find(item=>item.id===id&&item.kind==='production');
  if (!record) return;
  const task=record.data;
  const briefing=task.M||task.L||'';
  const detail=(label,value)=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value||'—')+'</dd></div>';
  detailsContent.innerHTML='<header><div><p class="task-detail-kicker">Produção · '+esc(task.A||'Tarefa')+'</p><h2 id="record-details-title">'+esc(task.B||'Tarefa sem título')+'</h2><p>'+esc(task.C||'Sem conteúdo relacionado')+'</p></div>'+button('Fechar','close-details')+'</header><div class="task-detail-body">'+
    '<div class="task-detail-badges">'+status(task.I||'Sem status')+status(task.H||'Sem prioridade')+status(task.G?deadline(task.G):'Sem prazo')+'</div>'+
    '<section class="task-briefing"><h3>Briefing / roteiro</h3><p>'+(briefing?esc(briefing):'Nenhum briefing registrado. Use “Editar tarefa” para adicionar contexto, roteiro ou instruções.')+'</p></section>'+
    '<section class="task-detail-section"><h3>Detalhes da tarefa</h3><dl class="task-detail-grid">'+detail('Etapa',task.A)+detail('Conteúdo relacionado',task.C)+detail('Plataforma',task.D)+detail('Responsável',task.E)+detail('Início',task.F?dayLabel(task.F):'—')+detail('Prazo',task.G?dayLabel(task.G):'—')+detail('Dependências',task.J)+detail('Critério de conclusão',task.K)+(task.M?detail('Observações',task.L):'')+'</dl></section>'+
    '<footer><button type="button" class="primary has-icon" data-action="task-edit:'+esc(record.id)+'">'+icon('edit-record',16)+'Editar tarefa</button></footer></div>';
  detailsDialog.showModal();
}
async function api(path,options={}) {
  const method=(options.method||'GET').toUpperCase();
  const headers={...options.headers};
  const mutation=['POST','PUT','PATCH','DELETE'].includes(method);
  let body=options.body;
  if (mutation) {
    headers['X-Requested-With']='GestivoCRM';
    headers['Content-Type']='application/json';
    if (!body) body='{}';
  }
  const response=await fetch(path.startsWith('/api/')?path:'/api/records'+path,{...options,method,headers,body,credentials:'same-origin'});
  const value=await response.json();
  if (!response.ok) throw new Error(value.error || 'Falha de conexão.');
  return value;
}
async function loadRecords() {
  records=await api('/api/records');
}
async function loadAdminAccess() {
  if (authUser?.role!=='admin') return;
  [accessRequests,users]=await Promise.all([api('/api/admin/requests'),api('/api/admin/users')]);
}
async function submitAuth(event) {
  event.preventDefault();
  const authForm=event.target;
  const submit=authForm.querySelector('[type="submit"]');
  const values=Object.fromEntries(new FormData(authForm));
  submit.disabled=true;
  authFeedback='';
  try {
    if (authMode==='login') {
      const result=await api('/api/auth/login',{method:'POST',body:JSON.stringify({email:values.email,password:values.password})});
      authUser=result.user;
      await loadRecords();
      appReady=true;
      history.replaceState(null,'','#overview');
      await showPage();
    } else if (authMode==='request') {
      const result=await api('/api/auth/request-access',{method:'POST',body:JSON.stringify({name:values.name,email:values.email})});
      authFeedback=result.message;
      renderAuth();
    } else {
      if (values.password!==values.confirm) throw new Error('As senhas informadas não coincidem.');
      await api('/api/auth/activate',{method:'POST',body:JSON.stringify({token:activationToken,password:values.password})});
      await api('/api/auth/logout',{method:'POST',body:'{}'});
      activationToken='';
      authMode='login';
      authFeedback='A senha foi criada. Entre com seu e-mail e a nova senha.';
      history.replaceState(null,'','#login');
      renderAuth();
    }
  } catch(error) {
    authFeedback=error.message;
    renderAuth();
  } finally {
    if (submit.isConnected) submit.disabled=false;
  }
}
async function showPage() {
  if (!authUser) return renderAuth();
  if (page()==='access'&&authUser.role==='admin') {
    try { await loadAdminAccess(); }
    catch(error) { announce(error.message); }
  }
  render();
}
async function startFromCurrentUrl() {
  const activation=location.hash.match(/^#activate=([A-Za-z0-9_-]{1,100})$/u);
  if (activation) {
    activationToken=activation[1];
    authUser=null;
    appReady=false;
    authMode='activate';
    renderAuth();
    return;
  }
  try {
    const session=await api('/api/auth/me');
    if (!session.authenticated) {
      authUser=null;
      appReady=false;
      authMode='login';
      return renderAuth();
    }
    authUser=session.user;
    await loadRecords();
    appReady=true;
    await showPage();
  } catch {
    main.innerHTML=empty('Não foi possível conectar','Confira a conexão com o serviço e recarregue a página.');
  }
}
async function save(event) {
  event.preventDefault();
  const {kind,id}=editing;
  const submit=form.querySelector('[type="submit"]');
  submit.disabled=true;
  try {
    const record=await api('/'+kind+(id?'/'+id:''),{
      method:id?'PUT':'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    records=[record,...records.filter(r=>r.id!==record.id)];
    if (kind==='goals') month=record.data.month;
    if (kind==='weekly') week=record.data.A;
    if (['calendar','performance'].includes(kind)) month=record.data.A.slice(0,7);
    dialog.close();
    render();
    announce('Registro salvo.');
  } catch(error) {
    form.querySelector('#form-error').textContent=error.message;
  } finally {
    submit.disabled=false;
  }
}
form.addEventListener('submit',save);
detailsDialog.addEventListener('click',event=>{ if (event.target===detailsDialog) detailsDialog.close(); });
main.addEventListener('submit',event=>{
  if (event.target.id==='public-auth') submitAuth(event);
});
document.addEventListener('click',async event=>{
  if (event.target.closest('#mobile-nav-toggle')) {
    document.body.classList.toggle('mobile-nav-open');
    syncMobileNavigation();
    return;
  }
  if (event.target.closest('#sidebar-toggle')) {
    sidebarCollapsed=!sidebarCollapsed;
    try { localStorage.setItem(sidebarPreference,sidebarCollapsed?'1':'0'); } catch {}
    syncSidebar();
    return;
  }
  const authTarget=event.target.closest('[data-auth-mode]');
  if (authTarget) {
    authMode=authTarget.dataset.authMode;
    authFeedback='';
    history.replaceState(null,'','#'+authMode);
    renderAuth();
    return;
  }
  const target=event.target.closest('[data-action]');
  if (!target || !appReady) return;
  const [action,value]=target.dataset.action.split(':');
  if (action==='logout') {
    target.disabled=true;
    try { await api('/api/auth/logout',{method:'POST',body:'{}'}); }
    catch(error) { announce(error.message); target.disabled=false; return; }
    {
      authUser=null;
      records=[];
      appReady=false;
      authMode='login';
      authFeedback='';
      history.replaceState(null,'','#login');
      renderAuth();
    }
    return;
  }
  if (action==='copy-invite') {
    const input=document.querySelector('#activation-link');
    try { await navigator.clipboard.writeText(input.value); announce('Link copiado.'); }
    catch { input.select(); announce('Selecione e copie o link.'); }
    return;
  }
  if (['approve','reject','disable','enable','resend'].includes(action)&&authUser?.role==='admin') {
    target.disabled=true;
    try {
      if (action==='approve'||action==='reject') {
        const result=await api('/api/admin/requests/'+value+'/'+action,{method:'POST',body:'{}'});
        inviteLink=result.activationToken?location.origin+'/#activate='+result.activationToken:'';
      } else if (action==='resend') {
        const result=await api('/api/admin/users/'+value+'/resend',{method:'POST',body:'{}'});
        inviteLink=location.origin+'/#activate='+result.activationToken;
      } else {
        await api('/api/admin/users/'+value+'/'+action,{method:'POST',body:'{}'});
      }
      await loadAdminAccess();
      render();
      announce(action==='reject'?'Pedido recusado.':action==='disable'?'Acesso suspenso.':action==='enable'?'Acesso liberado.':action==='approve'?'Acesso aprovado. Compartilhe o link de ativação.':'Novo link de ativação criado.');
    } catch(error) { announce(error.message); target.disabled=false; }
    return;
  }
  if (action==='new') openEditor(page());
  if (action==='date') openEditor('calendar',null,{A:value});
  if (action==='task-detail') openTaskDetail(value);
  if (action==='task-edit') {
    const record=records.find(item=>item.id===value&&item.kind==='production');
    detailsDialog.close();
    if (record) openEditor('production',record);
  }
  if (action==='edit') {
    const record=records.find(r=>r.id===value);
    if (record) openEditor(record.kind,record);
  }
  if (action==='close') dialog.close();
  if (action==='close-details') detailsDialog.close();
  if (action==='board'||action==='list') { leadView=action; render(); }
  if (action==='production-view') { productionView=value; render(); }
  if (action==='production-page') {
    productionPage=Number(value);
    render();
    document.querySelector('#production-pagination-status')?.focus({preventScroll:true});
  }
  if (action==='archive' && confirm('Arquivar este registro? Ele sairá das listas e dos indicadores.')) {
    const {kind,id}=editing;
    target.disabled=true;
    try {
      await api('/'+kind+'/'+id,{method:'DELETE'});
      records=records.filter(r=>r.id!==id);
      dialog.close();
      render();
      announce('Registro arquivado.');
    } catch(error) { form.querySelector('#form-error').textContent=error.message; }
    finally { target.disabled=false; }
  }
  if (action==='production-month') {
    month=value==='today'?monthNow:shiftMonth(month,Number(value));
    render();
  }
});
main.addEventListener('change',event=>{
  const {id,value}=event.target;
  if (id==='month' && /^\d{4}-\d{2}$/.test(value)) month=value;
  if (id==='week' && value) week=monday(value);
  if (id==='filter') { filter=value; if (page()==='production') productionPage=1; }
  if (['month','week','filter'].includes(id)) { render(); document.getElementById(id)?.focus(); }
});
main.addEventListener('input',event=>{
  if (event.target.id!=='search') return;
  search=event.target.value;
  if (page()==='production') productionPage=1;
  render();
  document.querySelector('#search').focus();
});
window.addEventListener('hashchange',async()=>{
  document.body.classList.remove('mobile-nav-open');
  syncMobileNavigation();
  filter='';search='';productionPage=1;
  if (location.hash.startsWith('#activate=')) {
    const activation=location.hash.match(/^#activate=([A-Za-z0-9_-]{1,100})$/u);
    activationToken=activation?.[1]||'';
    authUser=null;
    appReady=false;
    authMode='activate';
    return renderAuth();
  }
  if (!appReady) return renderAuth();
  await showPage();
  main.focus();
});
await startFromCurrentUrl();
