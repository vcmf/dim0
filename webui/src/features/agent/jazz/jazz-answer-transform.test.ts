import {describe,it,expect} from "vitest"
import {validateAnswerDiagram} from "./jazz-answer-transform"

const nodes=[{id:"a",title:"A",markdown:"A"},{id:"b",title:"B",markdown:"B"},{id:"c",title:"C",markdown:"C"}]
const link=(source:string,target:string)=>({source,target,label:"relates"})
describe("answer diagram plan",()=>{
  it("accepts a connected rooted tree",()=>expect(()=>validateAnswerDiagram({nodes,links:[link("a","b"),link("a","c")]},"Mapify")).not.toThrow())
  it("rejects foreign node links",()=>expect(()=>validateAnswerDiagram({nodes,links:[link("a","b"),link("b","existing")]},"Schemify")).toThrow())
  it("rejects disconnected plans",()=>expect(()=>validateAnswerDiagram({nodes,links:[link("a","b")]},"Schemify")).toThrow())
  it("accepts schema cycles but rejects them for mind maps",()=>{
    const plan={nodes,links:[link("a","b"),link("b","c"),link("c","a")]}
    expect(()=>validateAnswerDiagram(plan,"Schemify")).not.toThrow()
    expect(()=>validateAnswerDiagram(plan,"Mapify")).toThrow()
  })
})
