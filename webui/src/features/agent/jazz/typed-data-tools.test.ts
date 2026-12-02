import { describe, expect, it, vi } from "vitest"
import { disabledTypedData, jazzTypedDataTools, parseAssistantViewLink } from "./typed-data-tools"

const boardId="00000000-0000-4000-8000-000000000001"
const datasetId="00000000-0000-4000-8000-000000000002"
const viewId="00000000-0000-4000-8000-000000000003"
const caps={profile:"qa-typed" as const,tableCreate:true,rowCreate:true,patchMode:"qa" as const,sharedView:true}

describe("typed assistant profile and credential boundary",()=>{
  it("does not discover disabled tools or expose write tools to viewers",()=>{
    expect(jazzTypedDataTools(boardId,disabledTypedData,true,()=>{})).toEqual([])
    expect(jazzTypedDataTools(boardId,caps,false,()=>{}).map(t=>t.name)).toEqual(["read_typed_view"])
    expect(jazzTypedDataTools(boardId,caps,true,()=>{}).map(t=>t.name).sort()).toEqual(["add_text_row","create_table","patch_typed_record","read_typed_view"])
    expect(jazzTypedDataTools(boardId,{...caps,profile:"persistent-text",rowCreate:false},true,()=>{}).map(t=>t.name)).not.toContain("add_text_row")
  })
  it("rejects foreign links and tokens in model arguments",()=>{
    const token="a".repeat(43)
    const link=location.origin+"/shared-view/"+boardId+"/"+datasetId+"/"+viewId+"#share="+token
    const credential=parseAssistantViewLink(link,boardId)
    expect(credential?.shareToken).toBe(token)
    expect(parseAssistantViewLink("https://example.com"+new URL(link).pathname+"#share="+token,boardId)).toBeUndefined()
    expect(parseAssistantViewLink(link,datasetId)).toBeUndefined()
    const tool=jazzTypedDataTools(boardId,caps,false,vi.fn(),credential)[0]
    const input={dataset_id:datasetId,view_id:viewId,page_size:1}
    expect(tool.parameters.safeParse(input).success).toBe(true)
    expect(tool.parameters.safeParse({...input,share_token:token}).success).toBe(false)
  })
})
