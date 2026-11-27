import { z } from 'zod';
import { HttpError } from './auth';

export async function jsonBody(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    throw new HttpError(415,'invalid_content_type','Use application/json.');
  const reader = request.body?.getReader();
  if (!reader) return {};
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > 131072) {
      await reader.cancel();
      throw new HttpError(413,'payload_limit','Corpo excede 128 KiB.');
    }
    body += decoder.decode(chunk.value,{stream:true});
  }
  body += decoder.decode();
  try { return JSON.parse(body) as unknown; }
  catch { throw new HttpError(422,'invalid_json','JSON inválido.'); }
}

export function result<T>(value: {data:T|null;error:{code:string}|null}) {
  if (!value.error) return value.data;
  const code = value.error.code;
  if (code === 'PGRST116') throw new HttpError(404,'not_found','Registro indisponível.');
  if (code === '42501') throw new HttpError(403,'forbidden','Operação não autorizada.');
  if (code === '23505' || code === '40001' || code === 'P0001') throw new HttpError(409,'conflict','Registro duplicado ou pré-condição operacional pendente.');
  if (['23503','23514','22001','22P02','22023'].includes(code)) throw new HttpError(422,'invalid_data','Dados ou referência inválidos.');
  throw new HttpError(503,'database_error','Operação indisponível.');
}

export function failure(error: unknown, traceId: string) {
  if (error instanceof z.ZodError) return Response.json({
    code:'invalid_data',message:'Confira os campos informados.',traceId,
    fields:error.issues.map(i=>({field:i.path.join('.'),message:i.message})),
  },{status:422});
  if (error instanceof HttpError) return Response.json({code:error.code,message:error.message,traceId},{status:error.status});
  return Response.json({code:'unexpected',message:'Operação indisponível.',traceId},{status:500});
}
