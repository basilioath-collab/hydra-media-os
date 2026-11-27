import { z } from 'zod';

export class ProviderError extends Error {
  constructor(public code: string, public retryable = false, public uncertain = false) { super(code); }
}
const channelId = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/);
const videoId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const count = z.string().regex(/^\d+$/).nullish().transform(value => value ?? null);
const snippets = z.object({title:z.string(),publishedAt:z.string().optional()});
const channelRow = z.object({
  id:channelId,snippet:snippets,contentDetails:z.object({relatedPlaylists:z.object({uploads:z.string().optional()})}).optional(),
  statistics:z.object({subscriberCount:count,viewCount:count,videoCount:count,hiddenSubscriberCount:z.boolean().optional()}).optional(),
});
const videoRow = z.object({id:videoId,snippet:snippets,statistics:z.object({viewCount:count,likeCount:count}).optional()});
const page = <T extends z.ZodType>(item:T) => z.object({items:z.array(item).max(50),nextPageToken:z.string().max(500).optional()});
const api = 'https://www.googleapis.com/youtube/v3/';
export const channelUrl = (id: string) => `https://www.youtube.com/channel/${channelId.parse(id)}`;
export const youtubeQueries = {
  business:['business model documentary','hidden economics','corporate failures','consumer business documentary','airline economics','retail economics','franchise business models','industrial economics','subscription business models','commercial real estate documentary'],
  infrastructure:['industrial documentary','infrastructure explained','engineering systems','logistics explained','construction failures','water infrastructure engineering','power grids explained','rail engineering documentary','port logistics explained','underground construction documentary'],
};

export class YouTube {
  constructor(private key: string, private fetcher: typeof fetch = fetch) {}
  private async get<T extends z.ZodType>(endpoint: string, args: Record<string,string>, schema:T): Promise<z.output<T>> {
    const url = new URL(endpoint,api);
    url.search = new URLSearchParams(args).toString();
    let response;
    try {
      response = await this.fetcher(url,{headers:{'x-goog-api-key':this.key},redirect:'error',signal:AbortSignal.timeout(12_000)});
    } catch { throw new ProviderError('youtube_network',true); }
    if (!response.ok) {
      if (response.status===403) throw new ProviderError('youtube_forbidden_or_quota');
      throw new ProviderError(`youtube_${response.status}`,response.status===429 || response.status>=500);
    }
    try {
      const reader = response.body?.getReader();
      if (!reader) throw new Error();
      let size=0; let body='';
      const decoder=new TextDecoder();
      for (;;) {
        const chunk=await reader.read();
        if (chunk.done) break;
        size+=chunk.value.byteLength;
        if (size>1_000_000) {await reader.cancel(); throw new Error();}
        body+=decoder.decode(chunk.value,{stream:true});
      }
      return schema.parse(JSON.parse(body+decoder.decode()));
    } catch { throw new ProviderError('youtube_invalid_response'); }
  }
  async search(query:{q:string;regionCode?:string;relevanceLanguage?:string;pageToken?:string}) {
    const data=await this.get('search',{part:'snippet',type:'channel',maxResults:'25',fields:'nextPageToken,items(id/channelId,snippet/title)',
      ...Object.fromEntries(Object.entries(query).filter((entry):entry is [string,string]=>typeof entry[1]==='string'))},
    page(z.object({id:z.object({channelId}),snippet:z.object({title:z.string()})})));
    return {items:data.items.map(row=>({id:row.id.channelId,title:row.snippet.title,url:channelUrl(row.id.channelId)})),nextPageToken:data.nextPageToken};
  }
  async resolve(identifier:string) {
    const lookup: Record<string,string> = identifier.startsWith('@') ? {forHandle:z.string().regex(/^@[^\s/]{1,100}$/u).parse(identifier)} : {id:channelId.parse(identifier)};
    const data=await this.get('channels',{part:'snippet,contentDetails,statistics',
      fields:'items(id,snippet(title,publishedAt),contentDetails/relatedPlaylists/uploads,statistics)',...lookup},page(channelRow));
    const row=data.items[0];
    if (!row) throw new ProviderError('youtube_channel_not_found');
    return {id:row.id,url:channelUrl(row.id),title:row.snippet.title,publishedAt:row.snippet.publishedAt ?? null,
      playlist:row.contentDetails?.relatedPlaylists.uploads,
      subscribers:row.statistics?.hiddenSubscriberCount ? null : row.statistics?.subscriberCount ?? null,
      views:row.statistics?.viewCount ?? null, videos:row.statistics?.videoCount ?? null};
  }
  async uploads(playlistId:string, beforeVideos:()=>Promise<void>) {
    const playlist=await this.get('playlistItems',{part:'contentDetails',playlistId,maxResults:'12',fields:'items(contentDetails/videoId)'},
      page(z.object({contentDetails:z.object({videoId})})));
    if (!playlist.items.length) return [];
    await beforeVideos();
    const data=await this.get('videos',{part:'snippet,statistics',id:playlist.items.map(i=>i.contentDetails.videoId).join(','),
      fields:'items(id,snippet(title,publishedAt),statistics(viewCount,likeCount))'},page(videoRow));
    return data.items.map(row=>({id:row.id,title:row.snippet.title,publishedAt:row.snippet.publishedAt ?? null,
      url:`https://www.youtube.com/watch?v=${row.id}`,views:row.statistics?.viewCount ?? null,likes:row.statistics?.likeCount ?? null,format:'unknown'}));
  }
}
