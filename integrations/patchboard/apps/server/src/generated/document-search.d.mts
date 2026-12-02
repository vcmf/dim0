export function chunkMarkdown(markdown:string):{index:number;text:string}[];
export type ChunkDoc={chunkId:string;docId:string;docTitle:string;text:string};
export class DocChunkIndex {
  rebuild(chunks:ChunkDoc[]):Promise<void>;
  query(term:string,limit?:number):Promise<ChunkDoc[]>;
  count():number;
}
