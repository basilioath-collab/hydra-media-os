const date=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
export const time=(value:unknown)=>value ? date.format(new Date(String(value))) : '—';
export const money=(value:unknown)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value??0)/100);
export function Table({headers,rows}:{headers:string[];rows:React.ReactNode[][]}) {
  if(!rows.length) return <p className="muted">Nenhum registro encontrado.</p>;
  return <div className="table-scroll"><table><thead><tr>{headers.map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>;
}
export function Panel({name,children}:{name:string;children:React.ReactNode}) {
  return <details className="panel"><summary>{name}</summary>{children}</details>;
}
