import { validateApplet } from "./generated/applet-validator.mjs";
import { CanvasInvalid } from "./canvas-entity-service.ts";

/** This is the existing native compiler and initial-render smoke-test, not JS evaluation. */
export class CanvasAppletInvalid extends CanvasInvalid {
  constructor(message:string) {
    super(message);
    this.name="CanvasAppletInvalid";
  }
}
export function assertAppletSource(source:string):void {
  const result=validateApplet(source);
  if(!result.ok)throw new CanvasAppletInvalid(
    ((result.line!==undefined ? result.line+":"+(result.column??0)+" " : "")+result.message).slice(0,600)
  );
}
