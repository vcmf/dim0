import { generateUuid } from "@/lib/common"
import { currentJazzIdentity } from "@/features/board/jazz/jazz-auth-client"
import { loadJazzCanvas, writeJazzDocument } from "@/features/board/jazz/jazz-canvas-api"
import type { ParseClient } from "../engine/doc-parse"

/** Parsed uploads and text files share the server's canonical native chunker.
 * Do not create a speculative canvas node: the authoritative Jazz live query
 * delivers it only after document metadata and chunks have committed together.
 */
export async function ingestJazzDocument(options: {
  boardId: string; rootId: string | null; file: File; position: {x:number;y:number};
  parser: ParseClient | null; confirmReplace: (title:string) => boolean | Promise<boolean>;
}) {
  const {boardId,rootId,file,position,parser,confirmReplace}=options
  const identity=await currentJazzIdentity()
  if(!identity)throw new Error("Sign in to upload a shared document")
  if(file.size>5*1024*1024)throw new Error("Document must be under 5 MB")
  const snapshot=await loadJazzCanvas(boardId)
  if(snapshot.role==="viewer")throw new Error("Document upload requires edit permission")
  const existing=snapshot.entities.find(entity=>{
    const label=entity.payload.label
    return entity.kind==="node" && entity.payload.type==="document" &&
      typeof label==="object" && label!==null && "markdown" in label && label.markdown===file.name
  })
  if(existing&&!(await confirmReplace(file.name)))return null
  let parsed:{markdown:string;pages:number}
  if(/\.(md|markdown|txt)$/i.test(file.name))parsed={markdown:await file.text(),pages:1}
  else if(/\.pdf$/i.test(file.name)||file.type==="application/pdf"){
    if(!parser)throw new Error("Configure the existing document parser (Mistral) to upload PDFs")
    parsed=await parser.parse(file)
  }else throw new Error("Upload a PDF, Markdown or text file")
  if(!parsed.markdown.trim())throw new Error("No readable text found")
  if(parsed.markdown.length>200000||parsed.pages<1||parsed.pages>30)
    throw new Error("Document must have at most 30 pages and 200,000 extracted characters")
  const current=await currentJazzIdentity()
  if(current?.id!==identity.id||current.accountId!==identity.accountId)throw new Error("Account changed during upload")
  return writeJazzDocument(boardId,{
    id:existing?.id??generateUuid(),expected_version:existing?.version??0,request_id:generateUuid(),
    title:file.name,markdown:parsed.markdown,pages:parsed.pages,
    ...(!existing?{...position,parent_id:rootId}:{}),
  })
}
