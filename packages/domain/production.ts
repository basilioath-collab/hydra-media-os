import { z } from 'zod';

const text = z.string().trim().min(1).max(3000);
const key = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const keys = z.array(key).max(80);
const list = z.array(text).max(30);
const url = z.url().max(1000).refine(value => {
  const link = new URL(value);
  return link.protocol === 'https:' && !link.username && !link.password && !link.search && !link.hash &&
    !/(^|\.)(youtube\.com|youtu\.be|googlevideo\.com)$/i.test(link.hostname);
},'Informe uma URL HTTPS canônica de fonte independente.');
export const agent = z.enum(['strategy','research','script','fact_check','storyboard']);
export type Agent = z.infer<typeof agent>;
export const schemas = {
  strategy: z.strictObject({angle:text,audience_question:text,novelty:text,outline:list,risks:list,missing_inputs:list}),
  research: z.strictObject({
    summary:text,gaps:list, sources:z.array(z.strictObject({
      key,url,title:text,publisher:text,accessed_at:z.iso.date(),locator:text,evidence_summary:text,rights_notes:text,primary:z.boolean(),
    })).max(35),
    claims:z.array(z.strictObject({key,text,materiality:z.enum(['material','context']),source_keys:keys})).max(80),
  }),
  script: z.strictObject({
    hook:text, sections:z.array(z.strictObject({heading:text,narration:text,claim_keys:keys})).min(1).max(35),
    ending:text, unresolved_claims:keys,
  }),
  fact_check: z.strictObject({
    findings:z.array(z.strictObject({claim_key:key,verdict:z.enum(['supported','contradicted','uncertain']),
      evidence_locator:text,reason:text,severity:z.enum(['material','context']),fix:z.string().max(3000)})).max(80),
    overall_verdict:z.enum(['supported','contradicted','uncertain']),gaps:list,
  }),
  storyboard: z.strictObject({
    scenes:z.array(z.strictObject({
      id:key,start_sec:z.number().int().min(0).max(1800),duration_sec:z.number().int().min(1).max(180),
      narration:text,visual_type:text,visual_brief:text,claim_keys:keys,asset_requirements:text,
      license_status:z.enum(['original_planned','permission_required','public_domain_to_confirm','licensed_to_confirm']),
    })).min(1).max(120),
    estimated_duration:z.number().int().min(1).max(1800),
  }),
};
export function validateArtifact(kind: Agent, value: unknown) {
  if (kind === 'research') {
    const data = schemas.research.parse(value);
    const sources = new Set(data.sources.map(item => item.key));
    if (sources.size !== data.sources.length || new Set(data.claims.map(item=>item.key)).size !== data.claims.length ||
        data.claims.some(item=>item.source_keys.some(id=>!sources.has(id)))) throw new Error('invalid_research_links');
    return data;
  }
  if (kind === 'script') {
    const data = schemas.script.parse(value);
    const word_count = [data.hook,...data.sections.map(section=>section.narration),data.ending]
      .join(' ').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
    return {...data,word_count};
  }
  if (kind === 'fact_check') {
    const data = schemas.fact_check.parse(value);
    if (new Set(data.findings.map(item=>item.claim_key)).size !== data.findings.length) throw new Error('duplicate_findings');
    return data;
  }
  if (kind === 'storyboard') {
    const data = schemas.storyboard.parse(value);
    let elapsed = 0;
    for (const scene of data.scenes) {
      if (scene.start_sec !== elapsed) throw new Error('invalid_timeline');
      elapsed += scene.duration_sec;
    }
    if (elapsed!==data.estimated_duration || new Set(data.scenes.map(scene=>scene.id)).size!==data.scenes.length)
      throw new Error('invalid_timeline');
    return data;
  }
  return schemas.strategy.parse(value);
}

export const searchInput = z.object({
  q:z.string().trim().min(3).max(150),regionCode:z.string().regex(/^[A-Z]{2}$/).optional(),
  relevanceLanguage:z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/).optional(),previous_run:z.uuid().optional(),
}).strict();
export const competitorInput = z.object({
  identifier:z.string().regex(/^(UC[A-Za-z0-9_-]{22}|@[^\s/]{1,100})$/u),
  segment:z.enum(['business','infrastructure']),note:z.string().max(2000).default(''),
  channel_id:z.uuid().nullable().optional(),
}).strict();
