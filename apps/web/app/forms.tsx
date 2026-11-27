'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export type Field={name:string;label:string;type?:'text'|'email'|'password'|'number'|'textarea'|'json'|'checkbox'|'select';value?:string|number|boolean;options?:[string,string][];required?:boolean};
export function Form({endpoint,method='POST',fields=[],data={},label,confirmation,next}:{
  endpoint:string;method?:string;fields?:Field[];data?:Record<string,unknown>;label:string;confirmation?:string;next?:string;
}) {
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [operation,setOperation]=useState<string>();
  const router=useRouter();
  async function send(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (confirmation && !window.confirm(confirmation))) return;
    const fieldsData=new FormData(event.currentTarget);
    const body={...data};
    const operationKey=operation ?? crypto.randomUUID();
    setOperation(operationKey);
    setBusy(true);
    setNotice('');
    try {
      for (const field of fields) {
        const raw=String(fieldsData.get(field.name)??'');
        const [group, child]=field.name.split('.');
        const destination=child ? (body[group] ??= {}) as Record<string,unknown> : body;
        const fieldName=child ?? group;
        if (field.type==='checkbox') destination[fieldName]=fieldsData.has(field.name);
        else if (field.type==='number') {if(raw!=='') destination[fieldName]=Number(raw);}
        else if (field.type==='json') {if(raw!=='') destination[fieldName]=JSON.parse(raw);}
        else if (raw!=='' || field.value!==undefined) destination[fieldName]=raw;
      }
      const response=await fetch(endpoint,{method,headers:{'Content-Type':'application/json','Idempotency-Key':operationKey},body:JSON.stringify(body)});
      const payload=await response.json();
      if (!response.ok) {
        const issue=payload.fields?.[0];
        setNotice([payload.message,issue?issue.field+' · '+issue.message:null,payload.traceId?'Referência '+payload.traceId:null].filter(Boolean).join(' '));
        if (response.status<500) setOperation(undefined);
        return;
      }
      setOperation(undefined);
      setNotice(response.status===202?'Solicitação enfileirada.':'Operação concluída.');
      if (next) router.push(next);
      else if (endpoint==='/api/market/search' && payload.data?.entity_id) router.push('/market?run='+payload.data.entity_id);
      router.refresh();
    } catch(error) {
      setNotice(error instanceof SyntaxError?'Confira o JSON dos campos estruturados.':'Falha de comunicação. Tente novamente.');
    } finally {setBusy(false);}
  }
  return <form className="form" onSubmit={send}>
    {fields.map(field=><label key={field.name}>{field.label}
      {field.type==='textarea'||field.type==='json' ? <textarea name={field.name} defaultValue={String(field.value??'')} required={field.required}/> :
       field.type==='select' ? <select name={field.name} defaultValue={String(field.value??'')} required={field.required}>
         <option value="">Selecione</option>{field.options?.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select> :
       field.type==='checkbox' ? <input type="checkbox" name={field.name} defaultChecked={Boolean(field.value)}/> :
       <input name={field.name} type={field.type??'text'} step={field.type==='number'?'any':undefined} defaultValue={String(field.value??'')} required={field.required}
        autoComplete={field.type==='password'?'current-password':field.type==='email'?'email':undefined}/>}
    </label>)}
    <button className="btn" disabled={busy} type="submit">{busy?'Aguarde…':label}</button>
    <span className="status" role="status">{notice}</span>
  </form>;
}

export function Refresh() {
  const router=useRouter();
  return <button className="btn" onClick={()=>router.refresh()}>Atualizar</button>;
}
