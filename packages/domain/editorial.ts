import { z } from 'zod';
import { parse } from 'csv-parse/sync';

export const uuid = z.uuid();
const cents = z.number().int().min(0).max(100_000_000);
export const channel = z.object({
  slug: z.string().max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  name: z.string().trim().min(1).max(120), niche: z.string().trim().min(1).max(200),
  audience: z.string().max(500).optional(), language: z.string().max(20).default('en-US'),
  editorial_profile: z.record(z.string().max(50), z.string().max(1000)).optional(),
  active: z.boolean().optional(), monthly_cap_cents: cents.nullable().optional(), pilot_cap_cents: cents.optional(),
}).strict();
export const topic = z.object({
  channel_id: uuid, code: z.string().regex(/^[A-Z0-9-]{1,40}$/),
  title: z.string().trim().min(1).max(250), angle: z.string().max(3000).optional(),
  category: z.string().max(100).optional(), tags: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
  priority: z.number().int().min(0).max(10).default(0), pilot: z.boolean().optional(),
}).strict();
export const weights = { demand: 25, opportunity: 20, longevity: 15, sources: 15, visual: 10, commercial: 10, originality: 5 } as const;
const criteria = z.enum(['demand','opportunity','longevity','sources','visual','commercial','originality']);
export const assessment = z.object({
  manual_scores: z.record(criteria,z.number().min(0).max(10).multipleOf(0.1)),
  justifications: z.record(criteria,z.string().trim().min(1).max(1000)),
}).strict();
export function score(scores: z.infer<typeof assessment>['manual_scores']) {
  return Object.entries(weights).reduce((total, [key, weight]) => total + weight * Math.round(scores[key as keyof typeof weights] * 10), 0) / 100;
}
export function importedTopics(csv: string, channelId: string) {
  const rows: Record<string, string>[] = parse(csv, { columns: true, bom: true, skip_empty_lines: true, max_record_size: 4096 });
  if (!rows.length || rows.length > 200) throw new Error('CSV deve ter 1 a 200 linhas');
  const result = rows.map(row => topic.parse({ ...row, channel_id: channelId, priority: Number(row.priority || 0) }));
  if (new Set(result.map(row => row.code)).size !== result.length) throw new Error('Códigos duplicados no CSV');
  return result;
}
